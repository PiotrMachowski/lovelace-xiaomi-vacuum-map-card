import { expect, test, type Page } from "@playwright/test";

import type { MapModeConfig, XiaomiVacuumMapCardConfig } from "../../src/types/types";

/**
 * After Start in a zone mode the map shows the sent zone, and only it: no editable zone and none of
 * its controls. Runs in Chromium and WebKit on the realistic floor plan, at zoom 1 and 2.5 and
 * rotation 0 and 90, and proves it by pixels, without baselines:
 *
 * - before Start the delete and resize controls paint at the zone's corners (hiding them changes the
 *   pixels there), so the check that follows can see them;
 * - after Start nothing of the overlay paints at those corners except the outline: with the run's
 *   outline hidden, the corner pixels equal the pixels with the whole overlay hidden. Before the fix
 *   a new default zone was placed at the same spot, with its controls on the same corners;
 * - the run's zone is painted (hiding its outline changes the pixels inside it), and so is its label
 *   pill (WebKit paints foreignObject HTML away from its box when it is placed the wrong way).
 */

const CARD = "better-xiaomi-vacuum-map-card";

interface HarnessWindow {
    visualHarness: {
        ready: boolean;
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

function config(selectionType: string, rotation: number): XiaomiVacuumMapCardConfig {
    return {
        type: "custom:better-xiaomi-vacuum-map-card",
        entity: "vacuum.roborock_s7",
        map_source: { camera: "camera.apartment_map" },
        calibration_source: { camera: true },
        vacuum_platform: "Xiaomi Miio",
        map_modes: [
            {
                name: "Zone",
                icon: "mdi:select-drag",
                selection_type: selectionType,
                repeats_type: "NONE",
                max_selections: 5,
                service_call_schema: { service: "vacuum.send_command", service_data: { params: "[[selection]]" } },
            } as unknown as MapModeConfig,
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
    await expect(page.locator(CARD).locator(".manual-rectangle-wrapper")).toHaveCount(1);
    if (zoom !== 1) {
        // A zone a third of the map is larger than the viewport at 2.5: shrink it to half with a
        // real drag of its resize handle, then zoom in on it, so its corners stay on screen.
        const zone = (await page.locator(CARD).locator("polygon.manual-rectangle").boundingBox())!;
        const handle = (await page.locator(CARD).locator(".manual-rectangle-resize-circle").boundingBox())!;
        const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
        const to = {
            x: from.x + (zone.x + zone.width / 2 - from.x) / 2,
            y: from.y + (zone.y + zone.height / 2 - from.y) / 2,
        };
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 6 });
        await page.mouse.up();
        // Zoomed in on the zone, so its corners and their controls stay on screen.
        const anchor = await page.locator(CARD).evaluate((card: Element) => {
            const polygon = card.shadowRoot!.querySelector("polygon.manual-rectangle") as SVGPolygonElement;
            const content = card.shadowRoot!.getElementById("map-zoomer-content") as HTMLElement;
            const points = Array.from(polygon.points);
            const x = points.reduce((sum, p) => sum + p.x, 0) / points.length;
            const y = points.reduce((sum, p) => sum + p.y, 0) / points.length;
            return { x: x / content.offsetWidth, y: y / content.offsetHeight };
        });
        await page.evaluate(
            input => (window as unknown as HarnessWindow).visualHarness.setZoom(input.zoom, input.anchor),
            { zoom, anchor },
        );
    }
    await page.waitForTimeout(400);
}

function box(page: Page, selector: string): Promise<Box> {
    return page.locator(CARD).evaluate((card: Element, s: string) => {
        const element = card.shadowRoot!.querySelector(s);
        if (!element) throw new Error(`${s} is not rendered`);
        const r = element.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
    }, selector);
}

function clipOf(page: Page, area: Box) {
    const viewport = page.viewportSize()!;
    const clip = {
        x: Math.max(0, Math.floor(area.x)),
        y: Math.max(0, Math.floor(area.y)),
        width: Math.ceil(area.width),
        height: Math.ceil(area.height),
    };
    expect(clip.x + clip.width <= viewport.width && clip.y + clip.height <= viewport.height, "on screen").toBe(true);
    return clip;
}

/** Sets `visibility` on every element matching `selector` in the card. */
function setHidden(page: Page, selector: string, hidden: boolean): Promise<void> {
    return page.locator(CARD).evaluate(
        (card: Element, input: { selector: string; hidden: boolean }) => {
            for (const element of card.shadowRoot!.querySelectorAll(input.selector))
                (element as HTMLElement).style.visibility = input.hidden ? "hidden" : "";
        },
        { selector, hidden },
    );
}

/** Whether hiding the elements at `selector` changes the pixels inside `area`. */
async function hidingChanges(page: Page, selector: string, area: Box): Promise<boolean> {
    const clip = clipOf(page, area);
    const shown = await page.screenshot({ clip, animations: "disabled" });
    await setHidden(page, selector, true);
    const hidden = await page.screenshot({ clip, animations: "disabled" });
    await setHidden(page, selector, false);
    return !shown.equals(hidden);
}

/** The middle of a box, without the edge its antialiasing reaches. */
function core(b: Box, keep = 0.5): Box {
    const m = (1 - keep) / 2;
    return { x: b.x + b.width * m, y: b.y + b.height * m, width: b.width * keep, height: b.height * keep };
}

for (const selectionType of ["MANUAL_RECTANGLE", "MANUAL_ROTATABLE_RECTANGLE"]) {
    for (const zoom of [1, 2.5] as const) {
        for (const rotation of [0, 90] as const) {
            test(`${selectionType}: after Start only the run's zone is painted, without controls, at zoom ${zoom} and rotation ${rotation}`, async ({
                page,
            }) => {
                await mount(page, config(selectionType, rotation), zoom);
                const card = page.locator(CARD);

                // Before Start: the editable zone's controls paint at its corners.
                const controls = [".manual-rectangle-delete-circle", ".manual-rectangle-resize-circle"];
                if (selectionType === "MANUAL_ROTATABLE_RECTANGLE") controls.push(".manual-rectangle-rotate-circle");
                // Zoomed in, a corner can fall outside the map's visible box, where nothing paints;
                // only the controls inside it are compared, and at least one must be.
                const view = await box(page, "#map-zoomer");
                // The part of a box inside the map's visible box, if at least 6 px each way.
                const visible = (b: Box): Box | undefined => {
                    const x = Math.max(b.x, view.x);
                    const y = Math.max(b.y, view.y);
                    const width = Math.min(b.x + b.width, view.x + view.width) - x;
                    const height = Math.min(b.y + b.height, view.y + view.height) - y;
                    return width >= 6 && height >= 6 ? { x, y, width, height } : undefined;
                };
                const checked: string[] = [];
                const corners: Box[] = [];
                for (const control of controls) {
                    const area = visible(await box(page, control));
                    if (!area) continue;
                    expect(await hidingChanges(page, control, area), `${control} paints before Start`).toBe(true);
                    checked.push(control);
                    corners.push(area);
                }
                expect(checked.length, "controls on screen before Start").toBeGreaterThanOrEqual(1);

                await card.locator(".map-actions-item.main").click();
                await expect(card.locator(".active-run-zone-wrapper")).toHaveCount(1);
                await page.waitForTimeout(300);

                // No editable zone, no handle and no control in the DOM.
                await expect(card.locator(".manual-rectangle-wrapper")).toHaveCount(0);
                await expect(
                    card.locator(
                        ".manual-rectangle-delete-circle, .manual-rectangle-resize-circle, .manual-rectangle-rotate-circle, .draggable",
                    ),
                ).toHaveCount(0);

                // Nor in the pixels: with the run's outline and halo hidden, the corners show exactly
                // what they show with the whole overlay hidden.
                await setHidden(page, ".active-run-zone-wrapper polygon", true);
                for (const [index, corner] of corners.entries()) {
                    const clip = clipOf(page, corner);
                    const overlay = await page.screenshot({ clip, animations: "disabled" });
                    await setHidden(page, "#svg-wrapper", true);
                    const bare = await page.screenshot({ clip, animations: "disabled" });
                    await setHidden(page, "#svg-wrapper", false);
                    expect(overlay.equals(bare), `nothing paints where ${checked[index]} was`).toBe(true);
                }
                await setHidden(page, ".active-run-zone-wrapper polygon", false);

                // The run's zone is painted inside its outline; an opaque fill makes every pixel count.
                await card.evaluate((element: Element) => {
                    const polygon = element.shadowRoot!.querySelector("polygon.active-run-zone") as SVGElement;
                    polygon.style.setProperty("fill", "rgb(255, 0, 255)", "important");
                    polygon.style.setProperty("fill-opacity", "1", "important");
                });
                const zone = await box(page, "polygon.active-run-zone");
                expect(zone.width).toBeGreaterThan(20);
                expect(zone.height).toBeGreaterThan(20);
                const inside = { x: zone.x + zone.width * 0.25, y: zone.y + zone.height * 0.7, width: 5, height: 5 };
                expect(await hidingChanges(page, "polygon.active-run-zone", inside), "run zone painted").toBe(true);

                // Its label pill is painted where it is laid out.
                const pill = await box(page, ".active-run-zone-wrapper .room-pill");
                expect(
                    await hidingChanges(page, ".active-run-zone-wrapper .room-pill", core(pill)),
                    "label painted",
                ).toBe(true);
                expect(pill.x + pill.width / 2).toBeGreaterThan(zone.x);
                expect(pill.x + pill.width / 2).toBeLessThan(zone.x + zone.width);
            });
        }
    }
}
