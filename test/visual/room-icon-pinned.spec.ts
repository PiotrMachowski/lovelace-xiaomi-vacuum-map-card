import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import type { MapModeConfig, XiaomiVacuumMapCardConfig } from "../../src/types/types";

/**
 * `icon.pinned` (#136) on the realistic floor plan, in Chromium and WebKit.
 *
 * The corridor (Korytarz, 13) is L-shaped; the card puts its configured icon on the room's detected
 * centre and ignores the icon's `x`/`y`. Pinned, the icon must be drawn at its configured point (the
 * corridor's leg, `icon-points.json`) at any zoom and rotation, with the name 35 screen pixels below
 * it, and it must be *painted* there: WebKit paints foreignObject HTML away from its layout box when it
 * is placed the wrong way, so the proof is pixels - hiding the icon changes the pixels at its box, and
 * on the unpinned card the icon paints nothing there. No baselines are taken.
 */

const CARD = "better-xiaomi-vacuum-map-card";
const CORRIDOR = "13";
const POINTS = JSON.parse(
    readFileSync(join(__dirname, "..", "fixtures", "apartment", "icon-points.json"), "utf8"),
) as Record<string, { image: [number, number]; vacuum: [number, number] }>;
const PIN = POINTS[CORRIDOR];

interface HarnessWindow {
    visualHarness: {
        ready: boolean;
        mount: (config: XiaomiVacuumMapCardConfig) => Promise<boolean>;
        setZoom: (scale: number, anchor?: { x: number; y: number }) => Promise<unknown>;
        roomAnchor: (roomId: string) => { x: number; y: number };
        selectedRoomIds: () => string[];
    };
}

interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

function config(rotation: number, pinned: boolean, names = true): XiaomiVacuumMapCardConfig {
    return {
        type: "custom:better-xiaomi-vacuum-map-card",
        entity: "vacuum.roborock_s7",
        map_source: { camera: "camera.apartment_map", ...(names ? {} : { room_labels: false }) },
        calibration_source: { camera: true },
        vacuum_platform: "Xiaomi Miio",
        map_modes: [
            {
                template: "vacuum_clean_segment",
                cleaning_order: true,
                max_selections: 10,
                predefined_selections: [
                    {
                        id: Number(CORRIDOR),
                        icon: { name: "mdi:fridge", x: PIN.vacuum[0], y: PIN.vacuum[1], ...(pinned ? { pinned } : {}) },
                    },
                ],
            } as MapModeConfig,
        ],
        map_rotation: rotation,
        tiles: [],
        icons: [],
        persist_map_view: false,
    } as XiaomiVacuumMapCardConfig;
}

async function mount(page: Page, cardConfig: XiaomiVacuumMapCardConfig, zoom: number): Promise<void> {
    await page.goto("/");
    await page.waitForFunction(() => (window as unknown as HarnessWindow).visualHarness?.ready);
    await page.evaluate(() => {
        (document.getElementById("card-root") as HTMLElement).style.width = "400px";
    });
    await page.evaluate(input => (window as unknown as HarnessWindow).visualHarness.mount(input), cardConfig);
    await expect(page.locator(CARD)).toBeVisible();
    await expect.poll(() => page.locator(CARD).locator(".room-wrapper").count(), { message: "rooms detected" }).toBe(9);
    if (zoom !== 1) {
        const anchor = await page.evaluate(
            id => (window as unknown as HarnessWindow).visualHarness.roomAnchor(id),
            CORRIDOR,
        );
        await page.evaluate(
            input => (window as unknown as HarnessWindow).visualHarness.setZoom(input.zoom, input.anchor),
            { zoom, anchor },
        );
    }
    await page.waitForTimeout(400);
}

const ICON = `.room-label-layer.room-${CORRIDOR}-wrapper .room-icon-wrapper`;
const PILL = `.room-label-layer.room-${CORRIDOR}-wrapper .room-pill`;

function box(page: Page, selector: string): Promise<Box> {
    return page.locator(CARD).evaluate((card: Element, s: string) => {
        const element = card.shadowRoot!.querySelector(s);
        if (!element) throw new Error(`${s} is not rendered`);
        const r = element.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
    }, selector);
}

const centre = (b: Box): [number, number] => [b.x + b.width / 2, b.y + b.height / 2];

/** Where an image pixel's centre lands on screen, from the map image's painted rectangle. */
function screenPoint(page: Page, [px, py]: [number, number], rotation: number): Promise<[number, number]> {
    return page.locator(CARD).evaluate(
        (card: Element, input: { px: number; py: number; rotation: number }) => {
            const rect = (card.shadowRoot!.getElementById("map-image") as HTMLElement).getBoundingClientRect();
            const source = card.shadowRoot!.getElementById("map-image-source") as HTMLImageElement;
            const u = input.px / source.naturalWidth;
            const v = input.py / source.naturalHeight;
            if (input.rotation === 90) return [rect.left + (1 - v) * rect.width, rect.top + u * rect.height];
            return [rect.left + u * rect.width, rect.top + v * rect.height];
        },
        { px, py, rotation },
    ) as Promise<[number, number]>;
}

/** The middle of a box, without the edge its shadow and antialiasing reach. */
function core(b: Box): Box {
    return { x: b.x + b.width * 0.25, y: b.y + b.height * 0.25, width: b.width * 0.5, height: b.height * 0.5 };
}

/** Whether hiding the element at `selector` changes the pixels inside `area`. */
async function hidingChanges(page: Page, selector: string, area: Box): Promise<boolean> {
    const viewport = page.viewportSize()!;
    const clip = {
        x: Math.max(0, Math.floor(area.x)),
        y: Math.max(0, Math.floor(area.y)),
        width: Math.ceil(area.width),
        height: Math.ceil(area.height),
    };
    expect(clip.x + clip.width <= viewport.width && clip.y + clip.height <= viewport.height, "on screen").toBe(true);
    const toggle = (hidden: boolean) =>
        page.locator(CARD).evaluate(
            (card: Element, input: { selector: string; hidden: boolean }) => {
                (card.shadowRoot!.querySelector(input.selector) as HTMLElement).style.visibility = input.hidden
                    ? "hidden"
                    : "";
            },
            { selector, hidden },
        );
    const shown = await page.screenshot({ clip, animations: "disabled" });
    await toggle(true);
    const hidden = await page.screenshot({ clip, animations: "disabled" });
    await toggle(false);
    return !shown.equals(hidden);
}

for (const zoom of [1, 2.5] as const) {
    for (const rotation of [0, 90] as const) {
        test(`a pinned room icon is painted at its configured point, its name under it, at zoom ${zoom} and rotation ${rotation}`, async ({
            page,
        }) => {
            const expected = await (async () => {
                await mount(page, config(rotation, false), zoom);
                return screenPoint(page, PIN.image, rotation);
            })();
            // Unpinned (today's behaviour), the icon sits on the detected centre, far from the point.
            const plainIcon = await box(page, ICON);
            const [px, py] = centre(plainIcon);
            expect(Math.hypot(px - expected[0], py - expected[1]), "unpinned icon away from the point").toBeGreaterThan(
                plainIcon.width,
            );

            await mount(page, config(rotation, true), zoom);
            const icon = await box(page, ICON);
            const [ix, iy] = centre(icon);
            expect(ix).toBeCloseTo(expected[0], 0);
            expect(iy).toBeCloseTo(expected[1], 0);
            expect(await hidingChanges(page, ICON, icon), "icon painted at its pinned point").toBe(true);
            // Nothing of the icon is painted at the centre it used to take.
            expect(await hidingChanges(page, ICON, core(plainIcon)), "icon gone from the centre").toBe(false);

            // The name hangs 35 screen pixels below the icon at every rotation, and is painted there.
            const pill = await box(page, PILL);
            const [nx, ny] = centre(pill);
            expect(nx).toBeCloseTo(ix, 0);
            expect(ny - iy).toBeCloseTo(35, 0);
            expect(await hidingChanges(page, PILL, pill), "name painted under the icon").toBe(true);

            // A tap on the icon selects the corridor.
            await page.mouse.click(ix, iy);
            await expect
                .poll(() => page.evaluate(() => (window as unknown as HarnessWindow).visualHarness.selectedRoomIds()))
                .toEqual([CORRIDOR]);
        });
    }
}

for (const rotation of [0, 90] as const) {
    test(`without names, a selected pinned icon carries its order badge at its corner at rotation ${rotation}`, async ({
        page,
    }) => {
        await mount(page, config(rotation, true, false), 1);
        const icon = await box(page, ICON);
        const [ix, iy] = centre(icon);
        const expected = await screenPoint(page, PIN.image, rotation);
        expect(ix).toBeCloseTo(expected[0], 0);
        expect(iy).toBeCloseTo(expected[1], 0);
        await page.mouse.click(ix, iy);
        await expect
            .poll(() => page.evaluate(() => (window as unknown as HarnessWindow).visualHarness.selectedRoomIds()))
            .toEqual([CORRIDOR]);
        await page.waitForTimeout(200);
        const badge = await box(page, PILL);
        const [bx, by] = centre(badge);
        // Up and to the right of the icon's centre, on screen.
        expect(bx).toBeGreaterThan(ix);
        expect(by).toBeLessThan(iy);
        expect(await hidingChanges(page, PILL, badge), "badge painted at the icon's corner").toBe(true);
        expect(await hidingChanges(page, ICON, await box(page, ICON)), "selected icon painted").toBe(true);
    });
}
