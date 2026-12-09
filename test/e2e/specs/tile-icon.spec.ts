import type { Page } from "@playwright/test";
import { PNG } from "pngjs";

import { card, expect, openDashboard, shot, test, waitForCard, type CardHandle } from "./helpers";

/**
 * A tile without a configured `icon`, whose entity has no `icon` attribute, shows the icon Home
 * Assistant itself shows for that entity: its domain and state icon, as HA's own tile and entity
 * cards draw it. `ha-state-icon` only computes that icon from `hass` and `stateObj`; before the fix
 * the card passed neither (it set a `state` property the element does not have), and the tile drew
 * an empty 0×0 icon (seen on this "renames" dashboard).
 *
 * A tile that configures an icon must look exactly as before: the same glyph a plain `ha-icon` draws.
 *
 * Proven by what is painted: the glyph Home Assistant resolves inside the tile's icon, compared with
 * the glyph HA's own element draws for the same entity on the same page, and the icon's pixels.
 * This spec also runs in the `webkit` project.
 */

const VACUUM = "vacuum.fake_vacuum";
const CONFIGURED_ICON = "mdi:robot-vacuum-variant";

/**
 * The SVG path of the first `ha-svg-icon` inside `root`, through every shadow root. It runs in the
 * page, so it is installed there once (`installGlyphReader`) and called by name.
 */
async function installGlyphReader(page: Page): Promise<void> {
    await page.evaluate(() => {
        (window as any).__glyphOf = (root: Element): string | null => {
            const stack: Element[] = [root];
            while (stack.length) {
                const node = stack.pop()!;
                if (node.tagName === "HA-SVG-ICON") {
                    return (node as any).path || node.shadowRoot?.querySelector("path")?.getAttribute("d") || null;
                }
                if (node.shadowRoot) stack.push(...Array.from(node.shadowRoot.children));
                stack.push(...Array.from(node.children));
            }
            return null;
        };
    });
}

/** The glyph painted in a tile's icon. */
function tileGlyph(target: CardHandle, tileId: string): Promise<string | null> {
    return target.evaluate((element, tileId) => {
        const icon = element.shadowRoot?.querySelector(`.tile-${tileId}-wrapper ha-state-icon`);
        return icon ? (window as any).__glyphOf(icon) : null;
    }, tileId);
}

/**
 * The glyph Home Assistant's own element draws on this page: `ha-state-icon` with the frontend's
 * `hass` and the entity, or a plain `ha-icon` for a named icon.
 */
async function referenceGlyph(page: Page, reference: { entityId?: string; icon?: string }): Promise<string | null> {
    return page.evaluate(async reference => {
        const hass = (document.querySelector("home-assistant") as any).hass;
        const element = document.createElement(reference.entityId ? "ha-state-icon" : "ha-icon") as any;
        if (reference.entityId) {
            element.hass = hass;
            element.stateObj = hass.states[reference.entityId];
        } else {
            element.icon = reference.icon;
        }
        document.body.appendChild(element);
        try {
            for (let attempt = 0; attempt < 100; attempt++) {
                const glyph = (window as any).__glyphOf(element);
                if (glyph) return glyph as string;
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            return null;
        } finally {
            element.remove();
        }
    }, reference);
}

/** Pixels of the tile's icon that differ clearly from the tile's background around it. */
async function inkPixels(page: Page, tileId: string): Promise<{ width: number; height: number; ink: number }> {
    const box = page.locator(`.tile-${tileId}-wrapper .tile-icon`);
    const png = PNG.sync.read(await box.screenshot());
    // The tile's own background: the icon wrapper's corner, outside the 24 px glyph.
    const background = [png.data[0], png.data[1], png.data[2]];
    let ink = 0;
    for (let i = 0; i < png.data.length; i += 4) {
        const distance =
            Math.abs(png.data[i] - background[0]) +
            Math.abs(png.data[i + 1] - background[1]) +
            Math.abs(png.data[i + 2] - background[2]);
        if (distance > 90) ink++;
    }
    return { width: png.width, height: png.height, ink };
}

test.describe("tile icons", () => {
    test.beforeEach(async ({ loggedIn: page }) => {
        await openDashboard(page, "/e2e-renames/renames");
        await waitForCard(page);
        await installGlyphReader(page);
    });

    test("a tile without an icon shows Home Assistant's icon for its entity", async ({ loggedIn: page }, info) => {
        const target = await card(page);
        const expected = await referenceGlyph(page, { entityId: VACUUM });
        expect(expected, "Home Assistant's own state icon for the fake vacuum").toBeTruthy();

        await expect.poll(() => tileGlyph(target, "renamed")).toBe(expected);
        // The icon takes the same box as a configured tile icon, where it was 0×0 before.
        const box = await page.locator(".tile-renamed-wrapper ha-state-icon").boundingBox();
        const configured = await page.locator(".tile-configured_icon-wrapper ha-state-icon").boundingBox();
        expect(box?.width).toBeGreaterThan(0);
        expect(box?.width).toBe(configured?.width);
        expect(box?.height).toBe(configured?.height);
        const painted = await inkPixels(page, "renamed");
        expect(painted.ink, `painted icon pixels in ${JSON.stringify(painted)}`).toBeGreaterThan(40);
        await shot(page, `tile-icon-default-${info.project.name}`);
    });

    test("a configured tile icon looks exactly as before", async ({ loggedIn: page }) => {
        const target = await card(page);
        const expected = await referenceGlyph(page, { icon: CONFIGURED_ICON });
        expect(expected, `the glyph a plain ha-icon draws for ${CONFIGURED_ICON}`).toBeTruthy();
        // The entity's own state icon is a different glyph, so this proves the configured one wins.
        expect(expected).not.toBe(await referenceGlyph(page, { entityId: VACUUM }));

        await expect.poll(() => tileGlyph(target, "configured_icon")).toBe(expected);
        const painted = await inkPixels(page, "configured_icon");
        expect(painted.ink, `painted icon pixels in ${JSON.stringify(painted)}`).toBeGreaterThan(40);
    });
});
