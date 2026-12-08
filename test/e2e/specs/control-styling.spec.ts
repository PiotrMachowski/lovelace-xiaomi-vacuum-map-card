import { PNG } from "pngjs";

import { card, expect, openDashboard, shot, test, waitForCard, wsSend, type CardHandle } from "./helpers";

/**
 * Styling one tile (issue #156) in the real Home Assistant frontend, in Chromium and WebKit. The
 * visual suite proves the card's own rules with stub icons; here the icon is Home Assistant's own
 * `ha-state-icon` (inside it `ha-icon` and `ha-svg-icon`, each with a shadow root), which could
 * colour itself from the entity's state. A card-mod style on the generated `filter_left` tile's
 * `data-tile-id` must reach its glyph's pixels, and leave the next tile's glyph as it was.
 */

const GREEN: [number, number, number] = [0, 160, 0];

/** The tiles' entities get a registry icon for the test, so each tile draws a glyph. */
const ICONS: Record<string, string> = {
    "sensor.fake_vacuum_filter": "mdi:air-filter",
    "vacuum.fake_vacuum": "mdi:robot-vacuum",
};

test.beforeEach(async () => {
    for (const [entity_id, icon] of Object.entries(ICONS)) {
        await wsSend("config/entity_registry/update", { entity_id, icon });
    }
});

test.afterEach(async () => {
    for (const entity_id of Object.keys(ICONS)) {
        await wsSend("config/entity_registry/update", { entity_id, icon: null });
    }
});

async function iconShot(page: import("@playwright/test").Page, target: CardHandle, tile: string): Promise<PNG> {
    const box = await target.evaluate((element: Element, id: string) => {
        const icon = element.shadowRoot!.querySelector(`[data-tile-id="${id}"] .tile-icon ha-state-icon`);
        if (!icon) return null;
        const rect = icon.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return null;
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }, tile);
    expect(box, `${tile}'s icon is drawn`).not.toBeNull();
    return PNG.sync.read(await page.screenshot({ clip: box!, animations: "disabled" }));
}

function greenPixels(png: PNG): number {
    let count = 0;
    for (let i = 0; i < png.data.length; i += 4) {
        if (
            Math.abs(png.data[i] - GREEN[0]) <= 30 &&
            Math.abs(png.data[i + 1] - GREEN[1]) <= 30 &&
            Math.abs(png.data[i + 2] - GREEN[2]) <= 30
        )
            count++;
    }
    return count;
}

test("a card-mod style on a tile's data-tile-id colours Home Assistant's own icon", async ({ loggedIn: page }) => {
    await openDashboard(page, "/e2e-renames/renames");
    await waitForCard(page);
    const target = await card(page);
    // Wait until both tiles draw their registry icon.
    await expect
        .poll(() =>
            target.evaluate(
                (element: Element) =>
                    [...element.shadowRoot!.querySelectorAll(".tile-icon ha-state-icon")].filter(
                        icon => icon.getBoundingClientRect().width > 0,
                    ).length,
            ),
        )
        .toBeGreaterThanOrEqual(2);
    const tiles = await target.evaluate((element: Element) =>
        [...element.shadowRoot!.querySelectorAll("better-xvmc-tile")].map(tile => ({
            id: tile.getAttribute("data-tile-id"),
            entity: tile.getAttribute("data-entity"),
            icon: !!tile.querySelector(".tile-icon ha-state-icon"),
        })),
    );
    expect(tiles.find(tile => tile.id === "filter_left")?.entity).toMatch(/^sensor\./);
    const other = tiles.find(tile => tile.id && tile.id !== "filter_left" && tile.icon)?.id;
    expect(other, "another tile with an icon").toBeTruthy();

    const before = await iconShot(page, target, other!);
    expect(greenPixels(await iconShot(page, target, "filter_left")), "not green before").toBe(0);

    await target.evaluate(
        (element: Element, green: string) => {
            const style = document.createElement("style");
            style.textContent = `[data-tile-id="filter_left"] { --map-card-tile-icon-color: ${green}; }`;
            element.shadowRoot!.querySelector("ha-card")!.appendChild(style);
        },
        `rgb(${GREEN.join(", ")})`,
    );

    await expect.poll(async () => greenPixels(await iconShot(page, target, "filter_left"))).toBeGreaterThan(20);
    const after = await iconShot(page, target, other!);
    expect(Buffer.compare(before.data, after.data), "the other tile's icon is unchanged").toBe(0);
    await shot(page, "control-styling-green-filter-tile");
});

/**
 * `color_rules` (#156) in the real frontend: a rule's Home Assistant colour name (`green`) is the
 * theme's `--green-color`, which only Home Assistant's own theme defines, and `above` reads a real
 * sensor's state. The generated `filter_left` tile is coloured through `replace_config`.
 */
test("a tile's color_rules paint Home Assistant's own icon in the theme's green", async ({ loggedIn: page }) => {
    await openDashboard(page, "/e2e-renames/renames");
    await waitForCard(page);
    const target = await card(page);
    const entity = await target.evaluate((element: Element) =>
        element.shadowRoot!.querySelector('[data-tile-id="filter_left"]')?.getAttribute("data-entity"),
    );
    expect(entity).toMatch(/^sensor\./);
    const theme = await target.evaluate((element: Element) =>
        getComputedStyle(element.shadowRoot!.querySelector("ha-card")!).getPropertyValue("--green-color").trim(),
    );
    expect(theme, "Home Assistant's theme defines --green-color").not.toBe("");
    const themeRgb = await page.evaluate(colour => {
        const probe = document.createElement("div");
        probe.style.color = colour;
        document.body.appendChild(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number) as [number, number, number];
    }, theme);

    await target.evaluate((element: any, sensor: string) => {
        element.setConfig({
            ...element.config,
            tiles: [
                ...(element.config.tiles ?? []),
                {
                    tile_id: "filter_left",
                    replace_config: true,
                    color_rules: [{ conditions: [{ entity: sensor, above: -1000000 }], icon_color: "green" }],
                },
            ],
        });
    }, entity!);

    const themed = (png: PNG) => {
        let count = 0;
        for (let i = 0; i < png.data.length; i += 4) {
            if (
                Math.abs(png.data[i] - themeRgb[0]) <= 30 &&
                Math.abs(png.data[i + 1] - themeRgb[1]) <= 30 &&
                Math.abs(png.data[i + 2] - themeRgb[2]) <= 30
            )
                count++;
        }
        return count;
    };
    await expect
        .poll(async () => themed(await iconShot(page, target, "filter_left")), { timeout: 15_000 })
        .toBeGreaterThan(20);
    await shot(page, "control-styling-color-rules-filter-tile");
});
