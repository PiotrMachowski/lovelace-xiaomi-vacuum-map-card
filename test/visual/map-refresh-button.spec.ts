import { expect, test, type Page } from "@playwright/test";

import type { XiaomiVacuumMapCardConfig } from "../../src/types/types";

/**
 * The map refresh control (`map_source.refresh_button`) in Chromium and WebKit, on the apartment
 * plan whose camera is made a map extractor's, with its "Force map update" button on the camera's
 * device. The control is HTML in the map overlay beside the lock, so the proof is its pixels:
 * hiding it changes the pixels inside its own box, it never covers the lock or the zoom group, and
 * it stays inside the map at phone and desktop widths, in both layouts, zoomed and rotated, and
 * while the map is locked. A disabled button (absent from `hass.entities` and `hass.states`, an
 * admin viewing) paints nothing beside the lock, exactly as `refresh_button: false`. No baselines
 * are taken.
 */

const CARD = "better-xiaomi-vacuum-map-card";
const CAMERA = "camera.apartment_map";
const BUTTON = "button.extractor_force_map_update";
const DEVICE = "device-extractor";

interface HarnessWindow {
    visualHarness: {
        ready: boolean;
        hass: Record<string, unknown> & {
            entities: Record<string, Record<string, unknown>>;
            states: Record<string, unknown>;
            callWS: (message: Record<string, unknown>) => Promise<unknown>;
        };
        mount: (config: XiaomiVacuumMapCardConfig) => Promise<boolean>;
        setZoom: (scale: number, anchor?: { x: number; y: number }) => Promise<unknown>;
    };
}

interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

function config(options: Partial<XiaomiVacuumMapCardConfig> = {}): XiaomiVacuumMapCardConfig {
    return {
        type: "custom:better-xiaomi-vacuum-map-card",
        entity: "vacuum.roborock_s7",
        map_source: { camera: CAMERA },
        calibration_source: { camera: true },
        vacuum_platform: "Xiaomi Miio",
        map_modes: [{ template: "vacuum_clean_segment" }],
        tiles: [],
        icons: [],
        persist_map_view: false,
        ...options,
    } as XiaomiVacuumMapCardConfig;
}

/**
 * Makes the apartment camera an extractor's, with its force_update button enabled, or disabled
 * (absent from `hass.entities` and `hass.states`; `search/related` would still report it, as the
 * real Home Assistant does with `include_disabled_entities`).
 */
async function mount(
    page: Page,
    cardConfig: XiaomiVacuumMapCardConfig,
    options: { width?: number; disabled?: boolean } = {},
): Promise<void> {
    await page.goto("/");
    await page.waitForFunction(() => (window as unknown as HarnessWindow).visualHarness?.ready);
    await page.evaluate(
        ({ width, disabled, camera, button, device }) => {
            (document.getElementById("card-root") as HTMLElement).style.width = `${width}px`;
            const hass = (window as unknown as HarnessWindow).visualHarness.hass;
            const buttonEntry = {
                entity_id: button,
                device_id: device,
                platform: "xiaomi_cloud_map_extractor",
                translation_key: "force_update",
                entity_category: "diagnostic",
                hidden: true,
            };
            hass.user = { is_admin: true };
            hass.entities = {
                ...hass.entities,
                [camera]: { ...hass.entities[camera], device_id: device, platform: "xiaomi_cloud_map_extractor" },
                ...(disabled ? {} : { [button]: buttonEntry }),
            };
            hass.states = {
                ...hass.states,
                ...(disabled
                    ? {}
                    : {
                          [button]: {
                              entity_id: button,
                              state: "unknown",
                              attributes: {},
                              last_changed: "2026-11-01T09:00:00.000Z",
                              last_updated: "2026-11-01T09:00:00.000Z",
                          },
                      }),
            };
            const callWS = hass.callWS;
            hass.callWS = async (message: Record<string, unknown>) => {
                if (message.type === "search/related") {
                    return { entity: [camera, button] };
                }
                if (message.type === "config/entity_registry/get_entries") {
                    return { [button]: { ...buttonEntry, disabled_by: "integration" } };
                }
                return callWS(message);
            };
        },
        { width: options.width ?? 400, disabled: !!options.disabled, camera: CAMERA, button: BUTTON, device: DEVICE },
    );
    await page.evaluate(input => (window as unknown as HarnessWindow).visualHarness.mount(input), cardConfig);
    await expect(page.locator(CARD)).toBeVisible();
    if (!options.disabled && cardConfig.map_source?.refresh_button !== false) {
        await expect.poll(() => controlBox(page), { message: "the refresh control is drawn" }).not.toBeNull();
    }
    await page.waitForTimeout(200);
}

async function boxOf(page: Page, selector: string): Promise<Box | null> {
    return page.locator(CARD).evaluate((card: Element, sel: string) => {
        const element = card.shadowRoot!.querySelector(sel);
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }, selector);
}

const controlBox = (page: Page): Promise<Box | null> => boxOf(page, ".map-refresh-button");

function clipOf(box: Box): Box {
    return { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width), height: Math.ceil(box.height) };
}

/** Hiding the element must change the pixels inside its own box. */
async function expectPaintedInPlace(page: Page, selector: string, label: string): Promise<Buffer> {
    const box = await boxOf(page, selector);
    expect(box, `${label}: ${selector} is rendered`).not.toBeNull();
    const clip = clipOf(box!);
    const viewport = page.viewportSize()!;
    expect(clip.width * clip.height, `${label}: has a size`).toBeGreaterThan(0);
    expect(clip.x >= 0 && clip.y >= 0, `${label}: on screen`).toBe(true);
    expect(
        clip.x + clip.width <= viewport.width && clip.y + clip.height <= viewport.height,
        `${label}: on screen`,
    ).toBe(true);
    const shown = await page.screenshot({ clip, animations: "disabled" });
    await page.locator(CARD).evaluate((card: Element, sel: string) => {
        (card.shadowRoot!.querySelector(sel) as HTMLElement).style.visibility = "hidden";
    }, selector);
    const hidden = await page.screenshot({ clip, animations: "disabled" });
    await page.locator(CARD).evaluate((card: Element, sel: string) => {
        (card.shadowRoot!.querySelector(sel) as HTMLElement).style.visibility = "";
    }, selector);
    expect(shown.equals(hidden), `${label}: ${selector} is painted where its layout box is`).toBe(false);
    return shown;
}

function overlaps(a: Box, b: Box): boolean {
    return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function inside(inner: Box, outer: Box): boolean {
    return (
        inner.x >= outer.x - 0.5 &&
        inner.y >= outer.y - 0.5 &&
        inner.x + inner.width <= outer.x + outer.width + 0.5 &&
        inner.y + inner.height <= outer.y + outer.height + 0.5
    );
}

/** The control sits left of the lock, on the map, clear of the lock and the zoom group. */
async function expectPlacedBesideTheLock(page: Page, label: string): Promise<void> {
    const control = (await controlBox(page))!;
    const lock = (await boxOf(page, ".map-overlay-top-right > ha-icon"))!;
    const zoom = (await boxOf(page, ".map-zoom-icons"))!;
    const map = (await boxOf(page, "#map-zoomer"))!;
    expect(overlaps(control, lock), `${label}: clear of the lock`).toBe(false);
    expect(overlaps(control, zoom), `${label}: clear of the zoom group`).toBe(false);
    expect(control.x + control.width <= lock.x + 0.5, `${label}: left of the lock`).toBe(true);
    expect(Math.abs(control.y - lock.y), `${label}: on the lock's row`).toBeLessThanOrEqual(0.5);
    expect(inside(control, map), `${label}: inside the map`).toBe(true);
    await expectPaintedInPlace(page, ".map-refresh-button", label);
    await expectPaintedInPlace(page, ".map-overlay-top-right > ha-icon", `${label}, the lock`);
}

for (const rotation of [0, 90]) {
    for (const zoom of [1, 2.5]) {
        test(`the refresh control is painted beside the lock at zoom ${zoom} and rotation ${rotation}`, async ({
            page,
        }) => {
            await mount(page, config({ map_rotation: rotation }));
            if (zoom !== 1) {
                await page.evaluate(z => (window as unknown as HarnessWindow).visualHarness.setZoom(z), zoom);
                await page.waitForTimeout(400);
            }
            await expectPlacedBesideTheLock(page, `zoom ${zoom}, rotation ${rotation}`);
        });
    }
}

for (const [layout, width] of [
    ["vertical", 320],
    ["vertical", 800],
    ["horizontal", 360],
    ["horizontal", 800],
] as const) {
    test(`the refresh control fits the ${layout} layout at ${width} px`, async ({ page }) => {
        await mount(page, config({ layout }), { width });
        await expectPlacedBesideTheLock(page, `${layout} ${width} px`);
    });
}

test("the refresh control stays painted on a locked map, where the zoom group is hidden", async ({ page }) => {
    await mount(page, config({ map_locked: true }));
    const control = (await controlBox(page))!;
    const lock = (await boxOf(page, ".map-overlay-top-right > ha-icon"))!;
    expect(overlaps(control, lock)).toBe(false);
    await expectPaintedInPlace(page, ".map-refresh-button", "locked map");
});

test("a disabled button paints nothing beside the lock: no set-up control or hint", async ({ page }) => {
    // The region left of the lock, where the control is drawn when the button is enabled.
    await mount(page, config());
    const region = clipOf((await controlBox(page))!);
    const ready = await page.screenshot({ clip: region, animations: "disabled" });

    await mount(page, config(), { disabled: true });
    await page.waitForTimeout(300);
    expect(await controlBox(page), "no control element is rendered").toBeNull();
    const disabled = await page.screenshot({ clip: region, animations: "disabled" });

    await mount(page, config({ map_source: { camera: CAMERA, refresh_button: false } }));
    const hidden = await page.screenshot({ clip: region, animations: "disabled" });

    expect(disabled.equals(hidden), "a disabled button paints exactly what refresh_button: false paints").toBe(true);
    expect(disabled.equals(ready), "the region would show the control if one were drawn").toBe(false);
});
