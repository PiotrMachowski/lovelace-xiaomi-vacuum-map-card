import { expect, test, type Page } from "@playwright/test";

import type { XiaomiVacuumMapCardConfig } from "../../src/types/types";

/**
 * Where the card says what came of an action (`src/card/action-feedback.ts`), in Chromium and
 * WebKit, by the pixels. The run button's pill and an icon's bubble float in one layer of the card,
 * placed by script against their control, so the proof is where they are painted:
 *
 * - every message lies inside the card and never on the map, so it never covers the map's own
 *   controls (the lock, the zoom group), at phone widths, rotated, right to left and in the narrow
 *   horizontal layout, closed and with its reason open;
 * - the run button's hint leaves the mode's name readable: the name says what to select;
 * - an icon's bubble never covers the icon it is about;
 * - hiding a message changes the pixels inside its own box.
 *
 * Before these, the only proof of placement was a throwaway capture: an opened run failure covered
 * the zoom group and the whole mode row at 390 px, the hint hid the mode's name, and an opened bubble
 * measured with its earlier position was placed below its icon and cut off by the card. No
 * baselines are taken.
 */

const CARD = "better-xiaomi-vacuum-map-card";

const LONG_REASON =
    "The vacuum is returning to its dock and ignores commands until it has docked. Try again once it is back on its dock.";

interface HarnessWindow {
    visualHarness: {
        ready: boolean;
        hass: Record<string, unknown> & { callService: (...args: unknown[]) => Promise<unknown> };
        mount: (config: XiaomiVacuumMapCardConfig) => Promise<boolean>;
    };
}

interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** The states a message passes through, as the card shows them. */
const STATES = ["run hint", "run failure", "run failure open", "icon failure", "icon failure open"] as const;
type State = (typeof STATES)[number];

interface Variant {
    name: string;
    width: number;
    rtl?: boolean;
    options?: Partial<XiaomiVacuumMapCardConfig>;
    /** Zone mode first: its add-a-zone button shares the run button's row. */
    zone?: boolean;
    /** A warning shown on the card. */
    warning?: boolean;
    /**
     * The run row is the last row of its region (the card's, or the narrow horizontal column's
     * visible part): nothing below it to open over.
     */
    lastRow?: boolean;
    /** The states this variant shows (all by default). */
    states?: readonly State[];
}

const ZONE_FIRST = { map_modes: [{ template: "vacuum_clean_zone" }, { template: "vacuum_clean_segment" }] };
const PATH_FIRST = { map_modes: [{ template: "vacuum_follow_path" }, { template: "vacuum_clean_segment" }] };
const RUN_STATES = ["run hint", "run failure", "run failure open"] as const;

const VARIANTS: Variant[] = [
    { name: "320 px", width: 320 },
    { name: "390 px", width: 390 },
    { name: "390 px rotated", width: 390, options: { map_rotation: 90 } },
    { name: "390 px right to left", width: 390, rtl: true },
    { name: "390 px with a title", width: 390, options: { title: "Ground floor" } },
    { name: "390 px with one mode", width: 390, options: { map_modes: [{ template: "vacuum_clean_segment" }] } },
    { name: "narrow horizontal", width: 460, lastRow: true, options: { layout: "horizontal" } },
    {
        name: "narrow horizontal with a warning",
        width: 460,
        lastRow: true,
        options: { layout: "horizontal" },
        warning: true,
    },
    { name: "800 px", width: 800 },
    { name: "320 px in zone mode", width: 320, zone: true, options: ZONE_FIRST, states: RUN_STATES },
    { name: "390 px in zone mode", width: 390, zone: true, options: ZONE_FIRST, states: RUN_STATES },
    {
        name: "390 px in zone mode right to left",
        width: 390,
        zone: true,
        rtl: true,
        options: ZONE_FIRST,
        states: RUN_STATES,
    },
    // The run row is the card's last row: nothing below it to open over.
    {
        name: "320 px in zone mode with no icons or tiles",
        width: 320,
        zone: true,
        lastRow: true,
        options: { ...ZONE_FIRST, icons: [], tiles: [] },
        states: RUN_STATES,
    },
    // Path mode's undo and clear share the run row; in the narrow column the action list wraps.
    { name: "320 px in path mode", width: 320, options: PATH_FIRST, states: ["run hint"] },
    {
        name: "narrow horizontal in path mode",
        width: 460,
        lastRow: true,
        options: { ...PATH_FIRST, layout: "horizontal" },
        states: ["run hint"],
    },
];

function config(options: Partial<XiaomiVacuumMapCardConfig> = {}): XiaomiVacuumMapCardConfig {
    return {
        type: "custom:better-xiaomi-vacuum-map-card",
        entity: "vacuum.roborock_s7",
        map_source: { camera: "camera.apartment_map", refresh_button: false },
        calibration_source: { camera: true },
        vacuum_platform: "Xiaomi Miio",
        map_modes: [{ template: "vacuum_clean_segment" }, { template: "vacuum_clean_zone" }],
        tiles: [],
        icons: [
            {
                icon: "mdi:play",
                tooltip: "Start",
                tap_action: { action: "call-service", service: "vacuum.start", service_data: {} },
            },
        ],
        persist_map_view: false,
        ...options,
    } as XiaomiVacuumMapCardConfig;
}

async function mount(page: Page, variant: Variant): Promise<void> {
    await page.setViewportSize({ width: Math.max(800, variant.width + 40), height: 1400 });
    await page.goto("/");
    await page.waitForFunction(() => (window as unknown as HarnessWindow).visualHarness?.ready);
    await page.evaluate(width => {
        (document.getElementById("card-root") as HTMLElement).style.width = `${width}px`;
    }, variant.width);
    await page.evaluate(
        input => (window as unknown as HarnessWindow).visualHarness.mount(input),
        config(variant.options),
    );
    await expect(page.locator(CARD)).toBeVisible();
    if (variant.rtl) {
        await page.locator(CARD).evaluate((card: HTMLElement) => card.setAttribute("dir", "rtl"));
    }
    if (variant.warning) {
        await page.locator(CARD).evaluate((card: Element) => {
            (card as unknown as { generationFailed: boolean }).generationFailed = true;
        });
        await expect.poll(() => boxOf(page, ".generation-warning")).not.toBeNull();
    }
    // Messages stay until they are taken away, so a screenshot never races their way back to rest.
    await page.locator(CARD).evaluate((card: Element) => {
        (card as unknown as { actionFeedback: { durations: Record<string, number> } }).actionFeedback.durations = {
            result: 1e9,
            failure: 1e9,
            resume: 1e9,
        };
    });
    await page.waitForTimeout(200);
}

/**
 * Puts the card into a state through the controls themselves: a tap on Run with nothing selected,
 * and a tap on Run or the icon whose service call Home Assistant rejects. A tap on the message
 * opens its reason.
 */
async function showState(page: Page, state: State, zone = false): Promise<void> {
    if (state !== "run hint") {
        await page.evaluate(reason => {
            (window as unknown as HarnessWindow).visualHarness.hass.callService = () =>
                Promise.reject({ code: "home_assistant_error", message: reason });
        }, LONG_REASON);
    }
    const control = state.startsWith("icon") ? ".single-icon" : ".map-actions-item.main";
    // The control is in view when it is tapped: the horizontal layout's column scrolls, and a scroll
    // takes a floating message away, so it is done first.
    await page.locator(CARD).evaluate((card: Element, sel: string) => {
        card.shadowRoot!.querySelector(sel)!.scrollIntoView({ block: "nearest" });
    }, control);
    await page.waitForTimeout(300);
    await page.locator(CARD).evaluate(
        (card: Element, input: { state: string; zone: boolean }) => {
            const root = card.shadowRoot!;
            const tap = (element: Element | null) =>
                element!.dispatchEvent(new CustomEvent("action", { detail: { action: "tap" } }));
            if (input.state.startsWith("icon")) {
                tap(root.querySelector(".single-icon"));
                return;
            }
            if (input.state === "run hint" && input.zone) {
                // Zone mode starts with a default zone; the user deleted it.
                (card as unknown as { selectedManualRectangles: unknown[] }).selectedManualRectangles = [];
            }
            if (input.state !== "run hint") {
                // A room selected, or a zone added, so the run is sent and rejected.
                if (input.zone) (root.querySelector(".map-actions-item:not(.main)") as HTMLElement).click();
                else (card as unknown as { selectableRooms: Array<{ click(): void }> }).selectableRooms[0].click();
            }
            tap(root.querySelector(".map-actions-item.main"));
        },
        { state, zone },
    );
    await expect
        .poll(() => boxOf(page, ".floating-feedback"), { message: `${state}: the message is drawn` })
        .not.toBeNull();
    if (state.endsWith("open")) {
        await page.locator(CARD).evaluate((card: Element) => {
            (card.shadowRoot!.querySelector(".floating-feedback") as HTMLElement).click();
        });
        await expect
            .poll(() => boxOf(page, ".floating-feedback .feedback-reason"), { message: `${state}: the reason opens` })
            .not.toBeNull();
    }
    await expect
        .poll(() =>
            page
                .locator(CARD)
                .evaluate(
                    (card: Element) =>
                        (card.shadowRoot!.querySelector(".floating-feedback") as HTMLElement | null)?.style.visibility,
                ),
        )
        .toBe("visible");
    await page.waitForTimeout(300);
}

async function boxOf(page: Page, selector: string): Promise<Box | null> {
    return page.locator(CARD).evaluate((card: Element, sel: string) => {
        const element = card.shadowRoot!.querySelector(sel);
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return null;
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }, selector);
}

async function boxesOf(page: Page, selector: string): Promise<Box[]> {
    return page.locator(CARD).evaluate((card: Element, sel: string) => {
        return [...card.shadowRoot!.querySelectorAll(sel)].map(element => {
            const rect = element.getBoundingClientRect();
            return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        });
    }, selector);
}

function clipOf(box: Box): Box {
    return { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width), height: Math.ceil(box.height) };
}

/** Hiding the element must change the pixels inside its own box. */
async function expectPaintedInPlace(page: Page, selector: string, label: string): Promise<void> {
    const box = await boxOf(page, selector);
    expect(box, `${label}: ${selector} is rendered`).not.toBeNull();
    const clip = clipOf(box!);
    const shown = await page.screenshot({ clip, animations: "disabled" });
    await page.locator(CARD).evaluate((card: Element, sel: string) => {
        (card.shadowRoot!.querySelector(sel) as HTMLElement).style.opacity = "0";
    }, selector);
    const hidden = await page.screenshot({ clip, animations: "disabled" });
    await page.locator(CARD).evaluate((card: Element, sel: string) => {
        (card.shadowRoot!.querySelector(sel) as HTMLElement).style.opacity = "";
    }, selector);
    expect(shown.equals(hidden), `${label}: ${selector} is painted where its layout box is`).toBe(false);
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

for (const variant of VARIANTS) {
    for (const state of variant.states ?? STATES) {
        test(`the ${state} is painted clear of the map and its control at ${variant.name}`, async ({ page }) => {
            await mount(page, variant);
            await showState(page, state, variant.zone);
            const label = `${state} at ${variant.name}`;
            const message = (await boxOf(page, ".floating-feedback"))!;
            const card = (await boxOf(page, "ha-card"))!;
            const map = (await boxOf(page, ".map-wrapper"))!;
            expect(inside(message, card), `${label}: inside the card`).toBe(true);
            // Clear of the map is clear of all its controls: the lock, the zoom group, its pill.
            expect(overlaps(message, map), `${label}: clear of the map`).toBe(false);
            if (variant.warning) {
                const warning = (await boxOf(page, ".generation-warning"))!;
                expect(overlaps(message, warning), `${label}: clear of the warning`).toBe(false);
            }
            if (state.startsWith("run")) {
                // The mode row stays readable: the pill never covers the mode's name nor rises
                // above the run button.
                const run = (await boxOf(page, ".map-actions-item.main"))!;
                expect(message.y, `${label}: not above the run button`).toBeGreaterThanOrEqual(run.y - 0.5);
                const mode = await boxOf(page, ".map-controls .dropdown-menu-button-text");
                if (variant.options?.map_modes?.length !== 1) {
                    expect(mode, `${label}: the mode's name is drawn`).not.toBeNull();
                }
                if (mode) expect(overlaps(message, mode), `${label}: the mode's name stays readable`).toBe(false);
                if (!variant.lastRow) {
                    // With room below the row, the mode's buttons (add a zone, undo, clear, the
                    // repeats) stay reachable too.
                    for (const button of await boxesOf(page, ".map-controls .map-actions-item:not(.main)")) {
                        expect(overlaps(message, button), `${label}: the mode's buttons stay uncovered`).toBe(false);
                    }
                } else {
                    // On the last row it may cover them, but it still reads: a line high, its words
                    // whole when closed.
                    expect(message.height, `${label}: a line high`).toBeGreaterThanOrEqual(48);
                    if (!state.endsWith("open")) {
                        const title = (await boxOf(page, ".floating-feedback .feedback-title"))!;
                        expect(inside(title, message), `${label}: its words are whole`).toBe(true);
                    }
                }
            }
            if (state.startsWith("icon")) {
                const icon = (await boxOf(page, ".feedback-anchor"))!;
                expect(overlaps(message, icon), `${label}: the icon stays uncovered`).toBe(false);
            }
            await expectPaintedInPlace(page, ".floating-feedback", label);
            await expectPaintedInPlace(page, ".floating-feedback .feedback-title", `${label}, its words`);
        });
    }
}

test("a failed preset activation marks the preset name and says why in the map's pill", async ({ page }) => {
    const variant: Variant = {
        name: "presets",
        width: 390,
        options: {
            preset_name: "Ground floor",
            additional_presets: [
                {
                    ...config(),
                    preset_name: "First floor",
                    activate_on_switch: true,
                    activate: { service: "script.turn_on", service_data: { entity_id: "script.first_floor" } },
                },
            ],
        } as Partial<XiaomiVacuumMapCardConfig>,
    };
    await mount(page, variant);
    await page.evaluate(reason => {
        (window as unknown as HarnessWindow).visualHarness.hass.callService = () =>
            Promise.reject({ code: "home_assistant_error", message: reason });
    }, LONG_REASON);
    await page.locator(CARD).evaluate((card: Element) => {
        const arrows = card.shadowRoot!.querySelectorAll("better-xvmc-preset-selector .preset-selector-icon-wrapper");
        (arrows[1] as HTMLElement).click();
    });
    await expect.poll(() => boxOf(page, ".map-feedback")).not.toBeNull();
    await page.waitForTimeout(300);
    expect(await boxOf(page, ".floating-feedback"), "no bubble over the map").toBeNull();
    const pill = (await boxOf(page, ".map-feedback"))!;
    const map = (await boxOf(page, ".map-wrapper"))!;
    expect(inside(pill, map), "the pill is in the map's corner").toBe(true);
    expect(overlaps(pill, (await boxOf(page, ".map-zoom-icons"))!), "clear of the zoom group").toBe(false);
    expect(overlaps(pill, (await boxOf(page, ".map-overlay-top-right > ha-icon"))!), "clear of the lock").toBe(false);
    expect(
        await page
            .locator(CARD)
            .evaluate((card: Element) =>
                card.shadowRoot!.querySelector(".preset-label-wrapper")!.classList.contains("feedback-failure"),
            ),
        "the preset name is marked",
    ).toBe(true);
    await expectPaintedInPlace(page, ".map-feedback", "the preset's pill");
    await expectPaintedInPlace(page, ".preset-label-wrapper", "the marked preset name");
});
