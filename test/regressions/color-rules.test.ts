import { beforeEach, describe, expect, it } from "vitest";

import { validateConfig } from "../../src/config-validators";
import { normalizeConfig } from "../../src/config-normalization";
import { getWatchedEntities } from "../../src/utils";
import type { XiaomiVacuumMapCardConfig } from "../../src/types/types";
import {
    fixtureConfig,
    fixtureHass,
    loadSyntheticFixture,
    mountCard,
    withState,
    type MockHass,
    settle,
    useHarnessClock,
} from "../harness";

// Mount on the harness clock: the mount helpers then advance fake timers instead of sleeping.
beforeEach(() => {
    useHarnessClock();
});

/**
 * Issue #156: a battery tile green while the vacuum charges, red below 20 %, without card-mod.
 * `color_rules` on a tile or an icon: the first rule whose conditions are all met sets its colours
 * as the control's documented CSS variables, inline on the element with the `data-*` hook; a
 * variable the rule leaves out is removed again. Home Assistant's colour names (`green`) are its
 * theme variables, as in its tile card; anything else is CSS as written.
 *
 * The pixels (the rule's colours painted, the feedback states still winning over them) are proven
 * in Chromium and WebKit by `test/visual/color-rules.spec.ts`.
 */

const VACUUM = "vacuum.roborock_s7";
const BATTERY = "sensor.roborock_s7_battery";

const BATTERY_TILE = {
    tile_id: "battery",
    entity: BATTERY,
    label: "Battery",
    icon: "mdi:battery",
    color_rules: [
        {
            conditions: [{ entity: VACUUM, attribute: "status", value: "Charging" }],
            icon_color: "green",
            value_color: "green",
        },
        { conditions: [{ entity: BATTERY, below: 20 }], icon_color: "var(--error-color)", title_color: "#d32f2f" },
    ],
};

const START_ICON = {
    icon: "mdi:play",
    icon_id: "start",
    tooltip: "Start",
    tap_action: { action: "call-service", service: "vacuum.start", service_data: {} },
    color_rules: [{ conditions: [{ entity: VACUUM, value: "docked" }], background_color: "primary", color: "white" }],
};

const FAN_MENU = {
    type: "menu",
    menu_id: "fan",
    icon_id: "fan",
    entity: VACUUM,
    available_values_attribute: "fan_speed_list",
    current_value_attribute: "fan_speed",
    icon: "mdi:fan",
    tap_action: {
        action: "call-service",
        service: "vacuum.set_fan_speed",
        service_data: { entity_id: "[[entity_id]]", fan_speed: "[[value]]" },
    },
    color_rules: [
        { conditions: [{ entity: VACUUM, attribute: "fan_speed", value: "Max" }], color: "red" },
        { color: "teal" },
    ],
};

function config(options: Partial<XiaomiVacuumMapCardConfig>): XiaomiVacuumMapCardConfig {
    return { ...fixtureConfig(loadSyntheticFixture()), ...options } as XiaomiVacuumMapCardConfig;
}

function vacuumWith(hass: MockHass, patch: Record<string, unknown>, state?: string): MockHass {
    const previous = hass.states[VACUUM];
    return withState(hass, VACUUM, {
        state: state ?? previous.state,
        attributes: { ...previous.attributes, ...patch },
    }).hass;
}

function variables(element: Element | null): Record<string, string> {
    const style = (element as HTMLElement).style;
    const result: Record<string, string> = {};
    for (let i = 0; i < style.length; i++) {
        const name = style.item(i);
        if (name.startsWith("--map-card-")) result[name] = style.getPropertyValue(name).trim();
    }
    return result;
}

const tile = (card: { shadowRoot: ShadowRoot }, id: string) =>
    card.shadowRoot.querySelector(`better-xvmc-tile[data-tile-id="${id}"]`);

describe("color_rules on a tile (#156)", () => {
    it("colours the tile by its first matching rule, with Home Assistant's colour names", async () => {
        // The fixture's vacuum reports status Charging.
        const card = await mountCard(
            config({ tiles: [BATTERY_TILE] as never, icons: [] }),
            fixtureHass(loadSyntheticFixture()),
        );
        expect(variables(tile(card, "battery"))).toEqual({
            "--map-card-tile-icon-color": "var(--green-color)",
            "--map-card-tile-value-color": "var(--green-color)",
        });
        await card.cleanup();
    });

    it("follows the entities: another rule matches, and what it leaves out is removed", async () => {
        const card = await mountCard(
            config({ tiles: [BATTERY_TILE] as never, icons: [] }),
            fixtureHass(loadSyntheticFixture()),
        );
        let hass = vacuumWith(card.hass, { status: "Cleaning" }, "cleaning");
        hass = withState(hass, BATTERY, { state: "15" }).hass;
        await card.updateHass(hass);
        expect(variables(tile(card, "battery"))).toEqual({
            "--map-card-tile-icon-color": "var(--error-color)",
            "--map-card-tile-title-color": "#d32f2f",
        });
        // No rule matches: no colour of its own, the theme's (or card-mod's) shows again.
        await card.updateHass(withState(hass, BATTERY, { state: "60" }).hass);
        expect(variables(tile(card, "battery"))).toEqual({});
        await card.cleanup();
    });

    it("leaves other inline styles on the tile alone", async () => {
        const card = await mountCard(
            config({ tiles: [BATTERY_TILE] as never, icons: [] }),
            fixtureHass(loadSyntheticFixture()),
        );
        const element = tile(card, "battery") as HTMLElement;
        element.style.setProperty("margin-top", "3px");
        element.style.setProperty("--some-other-variable", "1");
        await card.updateHass(vacuumWith(card.hass, { status: "Cleaning" }, "cleaning"));
        expect(variables(element)).toEqual({});
        expect(element.style.getPropertyValue("margin-top")).toBe("3px");
        expect(element.style.getPropertyValue("--some-other-variable")).toBe("1");
        await card.cleanup();
    });

    it("takes a rule without conditions as the fallback", async () => {
        const fallback = { ...BATTERY_TILE, color_rules: [...BATTERY_TILE.color_rules, { background_color: "amber" }] };
        const card = await mountCard(
            config({ tiles: [fallback] as never, icons: [] }),
            fixtureHass(loadSyntheticFixture()),
        );
        await card.updateHass(vacuumWith(card.hass, { status: "Cleaning" }, "cleaning"));
        expect(variables(tile(card, "battery"))).toEqual({ "--map-card-tile-background-color": "var(--amber-color)" });
        await card.cleanup();
    });

    it("colours a generated tile through replace_config", async () => {
        const override = {
            tile_id: "battery_level",
            replace_config: true,
            color_rules: [
                { conditions: [{ entity: VACUUM, attribute: "battery_level", above: 90 }], value_color: "green" },
            ],
        };
        const card = await mountCard(
            config({ append_tiles: true, tiles: [override] as never } as never),
            fixtureHass(loadSyntheticFixture()),
        );
        // The generated tiles arrive once the entity registry has answered.
        await settle(undefined, 50);
        await card.updateHass(card.hass);
        expect(variables(tile(card, "battery_level"))).toEqual({ "--map-card-tile-value-color": "var(--green-color)" });
        // The generated tile still shows its value.
        expect(tile(card, "battery_level")?.querySelector(".tile-value")?.textContent).toContain("100");
        await card.cleanup();
    });

    it("re-renders when an entity only a rule reads changes", async () => {
        const DOCK = "binary_sensor.dock_dustbin_full";
        const base = withState(fixtureHass(loadSyntheticFixture()), DOCK, { state: "off" }).hass;
        const plain = {
            tile_id: "plain",
            label: "Plain",
            internal_variable: "nothing",
            color_rules: [{ conditions: [{ entity: DOCK, value: "on" }], background_color: "red" }],
        };
        const cfg = config({ tiles: [plain] as never, icons: [] });
        expect(getWatchedEntities(cfg)).toContain(DOCK);
        const card = await mountCard(cfg, base);
        expect(variables(tile(card, "plain"))).toEqual({});
        await card.updateHass(withState(card.hass, DOCK, { state: "on" }).hass);
        expect(variables(tile(card, "plain"))).toEqual({ "--map-card-tile-background-color": "var(--red-color)" });
        await card.cleanup();
    });
});

describe("color_rules on an icon (#156)", () => {
    it("colours a single icon's button", async () => {
        const card = await mountCard(
            config({ icons: [START_ICON] as never, tiles: [] }),
            fixtureHass(loadSyntheticFixture()),
        );
        const button = card.shadowRoot.querySelector('.single-icon[data-icon-id="start"]');
        expect(variables(button)).toEqual({
            "--map-card-icon-background-color": "var(--primary-color)",
            "--map-card-icon-color": "var(--white-color)",
        });
        await card.updateHass(vacuumWith(card.hass, {}, "cleaning"));
        expect(variables(card.shadowRoot.querySelector('.single-icon[data-icon-id="start"]'))).toEqual({});
        await card.cleanup();
    });

    it("colours a menu's button by its rules, following the menu's value", async () => {
        const card = await mountCard(
            config({ icons: [FAN_MENU] as never, tiles: [] }),
            fixtureHass(loadSyntheticFixture()),
        );
        const trigger = () => card.shadowRoot.querySelector('.dropdown-menu-button-button[data-menu-id="fan"]');
        expect(variables(trigger())).toEqual({ "--map-card-icon-color": "var(--teal-color)" });
        await card.updateHass(vacuumWith(card.hass, { fan_speed: "Max" }));
        expect(variables(trigger())).toEqual({ "--map-card-icon-color": "var(--red-color)" });
        // The open list's entries keep their own look.
        for (const entry of card.shadowRoot.querySelectorAll(".dropdown-list-item"))
            expect(variables(entry)).toEqual({});
        await card.cleanup();
    });

    it("colours a hand-written menu by its active entry's rules", async () => {
        const entry = (value: string, color: string) => ({
            icon: "mdi:fan",
            icon_id: `fan_${value.toLowerCase()}`,
            menu_id: "manual",
            label: value,
            conditions: [{ entity: VACUUM, attribute: "fan_speed", value }],
            color_rules: [{ color }],
            tap_action: { action: "none" },
        });
        const icons = [entry("Balanced", "blue"), entry("Max", "deep-orange")];
        const card = await mountCard(config({ icons: icons as never, tiles: [] }), fixtureHass(loadSyntheticFixture()));
        const trigger = () => card.shadowRoot.querySelector('.dropdown-menu-button-button[data-menu-id="manual"]');
        expect(variables(trigger())).toEqual({ "--map-card-icon-color": "var(--blue-color)" });
        await card.updateHass(vacuumWith(card.hass, { fan_speed: "Max" }));
        expect(variables(trigger())).toEqual({ "--map-card-icon-color": "var(--deep-orange-color)" });
        await card.cleanup();
    });
});

describe("color_rules validation (#156)", () => {
    const errors = (options: Partial<XiaomiVacuumMapCardConfig>) =>
        validateConfig(normalizeConfig(config(options))).join(" | ");

    it("accepts the documented shapes", () => {
        expect(errors({ tiles: [BATTERY_TILE] as never, icons: [START_ICON, FAN_MENU] as never })).toBe("");
    });

    it("reports an unknown key, and a tile's key on an icon", () => {
        expect(errors({ tiles: [{ ...BATTERY_TILE, color_rules: [{ text_color: "red" }] }] as never })).toContain(
            "tiles.color_rules.text_color",
        );
        expect(errors({ icons: [{ ...START_ICON, color_rules: [{ icon_color: "red" }] }] as never })).toContain(
            "icons.color_rules.icon_color",
        );
    });

    it("reports a colour that is not text, and a list or rule of the wrong shape", () => {
        expect(errors({ tiles: [{ ...BATTERY_TILE, color_rules: [{ color: 5 }] }] as never })).toContain(
            "tiles.color_rules.color",
        );
        expect(errors({ tiles: [{ ...BATTERY_TILE, color_rules: [{ color: "   " }] }] as never })).toContain(
            "tiles.color_rules.color",
        );
        expect(errors({ tiles: [{ ...BATTERY_TILE, color_rules: { color: "red" } }] as never })).toContain(
            "tiles.color_rules",
        );
        expect(errors({ tiles: [{ ...BATTERY_TILE, color_rules: ["red"] }] as never })).toContain("tiles.color_rules");
    });

    it("reports above and below that are not numbers, in rules and in visibility conditions", () => {
        expect(
            errors({
                tiles: [
                    {
                        ...BATTERY_TILE,
                        color_rules: [{ conditions: [{ entity: BATTERY, below: "20" }], color: "red" }],
                    },
                ] as never,
            }),
        ).toContain("tiles.color_rules.conditions.below");
        expect(
            errors({ tiles: [{ ...BATTERY_TILE, conditions: [{ entity: BATTERY, above: "x" }] }] as never }),
        ).toContain("tiles.conditions.above");
        expect(errors({ tiles: [{ ...BATTERY_TILE, conditions: [{ entity: BATTERY, above: 5 }] }] as never })).toBe("");
    });
});
