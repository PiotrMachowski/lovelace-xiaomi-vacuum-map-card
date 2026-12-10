import { beforeEach, describe, expect, it } from "vitest";

import { Tile } from "../../src/components/tile";
import { SingleIcon } from "../../src/components/single-icon";
import { DropdownIcon } from "../../src/components/dropdown-icon";
import type { XiaomiVacuumMapCardConfig } from "../../src/types/types";
import { fixtureConfig, fixtureHass, loadSyntheticFixture, mountCard, useHarnessClock } from "../harness";

// Mount on the harness clock: the mount helpers then advance fake timers instead of sleeping.
beforeEach(() => {
    useHarnessClock();
});

/**
 * Issue #156: users style one tile or icon (a battery tile green while charging) through card-mod.
 * Before this they had to target internal class names, which were undocumented and could change.
 * The card now exposes a documented contract:
 *
 * - `data-tile-id` / `data-entity` on a tile, `data-icon-id` on an icon (and on each entry of an
 *   icon menu), `data-menu-id` on an icon menu's trigger; an attribute is absent when its id is,
 *   never the text "undefined";
 * - per-control CSS variables (`--map-card-tile-*`, `--map-card-icon-*`) resolved in the controls'
 *   own rules, so they work card-wide and on one control; the default look stays the same.
 *
 * The pixels (one control recoloured, the feedback states still winning) are proven in Chromium and
 * WebKit by `test/visual/control-styling.spec.ts`.
 */

const START_ICON = {
    icon: "mdi:play",
    icon_id: "start",
    tooltip: "Start",
    tap_action: { action: "call-service", service: "vacuum.start", service_data: {} },
};

const NO_ID_ICON = {
    icon: "mdi:home",
    tooltip: "Home",
    tap_action: { action: "call-service", service: "vacuum.return_to_base", service_data: {} },
};

const FAN_MENU = {
    type: "menu",
    menu_id: "fan",
    icon_id: "fan",
    entity: "vacuum.roborock_s7",
    available_values_attribute: "fan_speed_list",
    current_value_attribute: "fan_speed",
    icon: "mdi:fan",
    tap_action: {
        action: "call-service",
        service: "vacuum.set_fan_speed",
        service_data: { entity_id: "[[entity_id]]", fan_speed: "[[value]]" },
    },
};

const BATTERY_TILE = {
    tile_id: "battery",
    entity: "sensor.roborock_s7_battery",
    label: "Battery",
    icon: "mdi:battery",
};

const NO_ID_TILE = { label: "Plain", internal_variable: "nothing", icon: "mdi:information" };

function config(options: Partial<XiaomiVacuumMapCardConfig>): XiaomiVacuumMapCardConfig {
    return { ...fixtureConfig(loadSyntheticFixture()), ...options } as XiaomiVacuumMapCardConfig;
}

async function mount(options: Partial<XiaomiVacuumMapCardConfig>, inEditorPreview = false) {
    const hass = fixtureHass(loadSyntheticFixture());
    return mountCard(config(options), hass, { inEditorPreview });
}

describe("stable styling hooks (#156)", () => {
    it("marks a tile with its tile_id and entity, and leaves out what it has not", async () => {
        const card = await mount({ tiles: [BATTERY_TILE, NO_ID_TILE] as never, icons: [] });
        const tiles = [...card.shadowRoot.querySelectorAll("better-xvmc-tile")];
        expect(tiles).toHaveLength(2);
        expect(tiles[0].getAttribute("data-tile-id")).toBe("battery");
        expect(tiles[0].getAttribute("data-entity")).toBe("sensor.roborock_s7_battery");
        expect(tiles[1].hasAttribute("data-tile-id")).toBe(false);
        expect(tiles[1].hasAttribute("data-entity")).toBe(false);
        // The existing class stays for card-mod snippets that already use it.
        expect(tiles[0].classList.contains("tile-battery-wrapper")).toBe(true);
        await card.cleanup();
    });

    it("drops a tile's attributes when a new config no longer sets them", async () => {
        const card = await mount({ tiles: [BATTERY_TILE] as never, icons: [] });
        card.element.setConfig(config({ tiles: [NO_ID_TILE] as never, icons: [] }));
        await card.updateHass(card.hass);
        const tile = card.shadowRoot.querySelector("better-xvmc-tile")!;
        expect(tile.hasAttribute("data-tile-id")).toBe(false);
        expect(tile.hasAttribute("data-entity")).toBe(false);
        await card.cleanup();
    });

    it("marks a single icon's button with its icon_id, and only when it has one", async () => {
        const card = await mount({ icons: [START_ICON, NO_ID_ICON] as never, tiles: [] });
        const buttons = [...card.shadowRoot.querySelectorAll(".single-icon")];
        expect(buttons).toHaveLength(2);
        expect(buttons[0].getAttribute("data-icon-id")).toBe("start");
        expect(buttons[1].hasAttribute("data-icon-id")).toBe(false);
        await card.cleanup();
    });

    it("marks a menu's trigger with its menu_id and each entry with its icon_id", async () => {
        const card = await mount({ icons: [FAN_MENU] as never, tiles: [] });
        const trigger = card.shadowRoot.querySelector(".dropdown-icon .dropdown-menu-button-button")!;
        expect(trigger.getAttribute("data-menu-id")).toBe("fan");
        const entries = [...card.shadowRoot.querySelectorAll(".dropdown-icon .dropdown-list-item")];
        expect(entries.map(e => e.getAttribute("data-icon-id"))).toEqual([
            "fan_silent",
            "fan_balanced",
            "fan_turbo",
            "fan_max",
        ]);
        // The existing class stays.
        expect(card.shadowRoot.querySelector(".icon-menu-fan")).not.toBeNull();
        await card.cleanup();
    });

    it("never exposes an icon_id built from a menu that has none", async () => {
        const { icon_id: _unused, ...menu } = FAN_MENU;
        const card = await mount({ icons: [menu] as never, tiles: [] });
        const entries = [...card.shadowRoot.querySelectorAll(".dropdown-icon .dropdown-list-item")];
        expect(entries).toHaveLength(4);
        for (const entry of entries) expect(entry.hasAttribute("data-icon-id")).toBe(false);
        expect(card.shadowRoot.innerHTML).not.toContain("undefined_");
        await card.cleanup();
    });

    it("shows the ids in the card editor's preview, and no 'undefined' when one is not set", async () => {
        const card = await mount(
            { tiles: [BATTERY_TILE, NO_ID_TILE] as never, icons: [START_ICON, NO_ID_ICON] as never },
            true,
        );
        const titles = [...card.shadowRoot.querySelectorAll<HTMLElement>("better-xvmc-tile > div, .single-icon")].map(
            e => e.title,
        );
        expect(titles).toContain("tile_id: battery");
        expect(titles).toContain("icon_id: start");
        for (const title of titles) expect(title).not.toContain("undefined");
        await card.cleanup();
    });
});

describe("per-control CSS variables (#156)", () => {
    const text = (styles: unknown) => String((styles as { cssText: string }).cssText).replace(/\s+/g, " ");

    it("resolves the tile variables in the tile's own rules, over the current colours", () => {
        const css = text(Tile.styles);
        expect(css).toContain(
            "background-color: var(--map-card-tile-background-color, var(--map-card-internal-tertiary-color))",
        );
        expect(css).toContain("color: var(--map-card-tile-color, var(--map-card-internal-tertiary-text-color))");
        expect(css).toContain("color: var(--map-card-tile-title-color, currentColor)");
        expect(css).toContain("color: var(--map-card-tile-icon-color, currentColor)");
        expect(css).toContain("color: var(--map-card-tile-value-color, currentColor)");
    });

    it("resolves the icon variables on single icons and menu triggers", () => {
        const single = text(SingleIcon.styles);
        expect(single).toContain("background-color: var(--map-card-icon-background-color, transparent)");
        expect(single).toContain("color: var(--map-card-icon-color, currentColor)");
        const menu = text(DropdownIcon.styles);
        expect(menu).toContain("background-color: var(--map-card-icon-background-color, transparent)");
        expect(menu).toContain("color: var(--map-card-icon-color, currentColor)");
    });
});
