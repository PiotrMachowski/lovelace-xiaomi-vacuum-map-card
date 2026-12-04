import { describe, expect, it, vi } from "vitest";

import {
    unchangedTitle,
    ACTIVITY_BUSY_DELAY_MS,
    ACTIVITY_NO_ANSWER_MS,
    ACTIVITY_SUCCESS_MS,
    DROPDOWN_HOLD_MS,
} from "../../src/card/control-activity";
import { setPresetIndex } from "../../src/card/presets";
import { createContext } from "../../src/card/selection";
import type { MapModeConfig, XiaomiVacuumMapCardConfig } from "../../src/types/types";
import type { XiaomiVacuumMapCard } from "../../src/xiaomi-vacuum-map-card";
import type { CardHandle, MockHass } from "../harness";
import {
    fixtureConfig,
    fixtureHass,
    loadSyntheticFixture,
    mountCard,
    settle,
    useHarnessClock,
    withState,
} from "../harness";

/**
 * Every control changes state while its service call is out and when it is answered (AGENTS.md,
 * "Feedback on the card"), with the run button's care. Before this, a tap on an icon, a tile, the
 * preset's name, a `run_immediately` map tap or a `state_entity` toggle changed nothing until Home
 * Assistant's state did, if it ever did: the maintainer's "you are just spinning the icon" was the
 * refresh control; these controls did not even spin.
 *
 * - Busy shows only when the call is still out 300 ms after it went (instant calls stay instant).
 * - An accepted call shows an icon-only check on the success fill for 2 s (the run button's).
 * - A call still out after 15 s (a script runs until it ends) frees its control and says it is still
 *   running; its late answer is still shown.
 * - An entity service whose every target was unavailable or gone says nothing changed, not done.
 */

const START_ICON = {
    icon: "mdi:play",
    icon_id: "start",
    tooltip: "Start",
    tap_action: { action: "call-service", service: "vacuum.start", service_data: { entity_id: "[[entity_id]]" } },
};

const LOCATE_ICON = {
    icon: "mdi:map-marker",
    icon_id: "locate",
    tooltip: "Locate",
    tap_action: { action: "call-service", service: "script.locate_vacuum", service_data: {} },
};

const MORE_INFO_ICON = {
    icon: "mdi:information",
    icon_id: "info",
    tooltip: "Info",
    tap_action: { action: "more-info" },
};

const FAN_MENU = {
    type: "menu",
    menu_id: "fan",
    icon_id: "fan",
    entity: "vacuum.roborock_s7",
    attribute: "fan_speed",
    available_values_attribute: "fan_speed_list",
    current_value_attribute: "fan_speed",
    icon: "mdi:fan",
    icon_mapping: {
        Silent: "mdi:fan-speed-1",
        Balanced: "mdi:fan-speed-2",
        Turbo: "mdi:fan-speed-3",
        Max: "mdi:fan-plus",
    },
    tap_action: {
        action: "call-service",
        service: "vacuum.set_fan_speed",
        service_data: { entity_id: "[[entity_id]]", fan_speed: "[[value]]" },
    },
};

const FILTER_TILE = {
    tile_id: "filter",
    entity: "sensor.roborock_s7_battery",
    label: "Filter left",
    icon: "mdi:air-filter",
    tap_action: {
        action: "call-service",
        service: "vacuum.send_command",
        service_data: { entity_id: "[[entity_id]]", command: "reset_consumable" },
    },
};

const ROOM_MODE = {
    name: "Rooms",
    icon: "mdi:floor-plan",
    selection_type: "ROOM",
    max_selections: 5,
    repeats_type: "NONE",
    service_call_schema: {
        service: "vacuum.send_command",
        service_data: { entity_id: "[[entity_id]]", command: "app_segment_clean", params: "[[selection]]" },
    },
} as const;

const IMMEDIATE_ROOM_MODE = { ...ROOM_MODE, name: "Clean at once", run_immediately: true } as const;

const SWITCH_POINT_MODE = {
    name: "Points",
    icon: "mdi:map-marker",
    selection_type: "PREDEFINED_POINT",
    service_call_schema: {
        service: "vacuum.send_command",
        service_data: { entity_id: "[[entity_id]]", command: "goto", params: "[[selection]]" },
    },
    predefined_selections: [
        {
            id: "kitchen",
            position: [25500, 25500],
            state_entity: "input_boolean.kitchen_point",
            icon: { name: "mdi:map-marker", x: 25500, y: 25500 },
        },
    ],
} as const;

const HA_REJECTION = { code: "home_assistant_error", message: "The vacuum is returning to its dock" };

interface Pending {
    resolve: () => void;
    reject: (error: unknown) => void;
}

interface Mounted {
    card: CardHandle;
    hass: MockHass;
    /** The calls still out, oldest first, when `slow` is set. */
    pending: Pending[];
    notifications: unknown[];
}

async function mount(
    overrides: Partial<XiaomiVacuumMapCardConfig> = {},
    options: { modes?: unknown[]; slow?: boolean; hassChange?: (hass: MockHass) => MockHass } = {},
): Promise<Mounted> {
    useHarnessClock();
    const fixture = loadSyntheticFixture();
    let hass = fixtureHass(fixture);
    hass = withState(hass, "input_boolean.kitchen_point", { state: "off" }).hass;
    if (options.hassChange) hass = options.hassChange(hass);
    const pending: Pending[] = [];
    if (options.slow) {
        hass.callService = vi.fn(
            () => new Promise<void>((resolve, reject) => pending.push({ resolve, reject })),
        ) as never;
    }
    const config: XiaomiVacuumMapCardConfig = {
        ...fixtureConfig(fixture),
        map_modes: (options.modes ?? [ROOM_MODE]) as unknown as MapModeConfig[],
        tiles: [],
        icons: [],
        persist_map_view: false,
        ...overrides,
    };
    const card = await mountCard(config, hass);
    const notifications: unknown[] = [];
    card.element.addEventListener("hass-notification", event => notifications.push((event as CustomEvent).detail));
    await card.fireMapLoad();
    return { card, hass, pending, notifications };
}

const element = (card: CardHandle): XiaomiVacuumMapCard => card.element as unknown as XiaomiVacuumMapCard;
const query = (card: CardHandle, selector: string): HTMLElement | null =>
    card.shadowRoot.querySelector<HTMLElement>(selector);
const text = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const spoken = (card: CardHandle): string => text(query(card, ".action-feedback-status"));
const icon = (card: CardHandle, selector = ".single-icon"): HTMLElement => query(card, selector)!;
const glyph = (node: Element | null): string | null => node?.querySelector("ha-icon")?.getAttribute("icon") ?? null;
const bubble = (card: CardHandle): HTMLElement | null => query(card, ".anchored-feedback");
const mapPill = (card: CardHandle): HTMLElement | null => query(card, ".map-feedback");

async function tap(card: CardHandle, target: Element): Promise<void> {
    target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element, 0);
}

/** Lets `ms` pass and the card and its controls render what it brought. */
async function wait(card: CardHandle, ms: number): Promise<void> {
    await settle(card.element, ms);
    await settle(card.element, 0);
}

async function clickRoom(card: CardHandle, id: string): Promise<void> {
    const polygon = card.shadowRoot.querySelector(`.room-${id}-wrapper .room-outline`);
    if (!polygon) throw new Error(`room ${id} has no clickable outline`);
    polygon.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    polygon.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element, 0);
}

describe("an icon says it is working and that it worked", () => {
    it("stays at rest for an instant answer, then shows the check on the success fill for 2 s", async () => {
        const { card, hass, notifications } = await mount({ icons: [START_ICON] as never });
        await tap(card, icon(card));
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
        expect(icon(card).classList.contains("activity-busy")).toBe(false);
        expect(icon(card).classList.contains("activity-success")).toBe(true);
        expect(glyph(icon(card))).toBe("mdi:check");
        expect(spoken(card)).toBe("Start: done");
        expect(notifications).toEqual([]);

        await wait(card, ACTIVITY_SUCCESS_MS + 50);
        expect(icon(card).classList.contains("activity-success")).toBe(false);
        expect(glyph(icon(card))).toBe("mdi:play");
    });

    it("shows an hourglass instead of a still spinner when the user asked for reduced motion", async () => {
        const matchMedia = vi
            .spyOn(window, "matchMedia")
            .mockImplementation(
                query => ({ matches: query.includes("prefers-reduced-motion"), media: query }) as MediaQueryList,
            );
        try {
            const { card } = await mount({ icons: [START_ICON] as never }, { slow: true });
            await tap(card, icon(card));
            await wait(card, ACTIVITY_BUSY_DELAY_MS + 50);
            expect(icon(card).classList.contains("activity-busy")).toBe(true);
            expect(glyph(icon(card))).toBe("mdi:timer-sand");
        } finally {
            matchMedia.mockRestore();
        }
    });

    it("shows the spinner only once the call has been out for 300 ms, without changing its name", async () => {
        const { card, pending } = await mount({ icons: [START_ICON] as never }, { slow: true });
        await tap(card, icon(card));
        await wait(card, ACTIVITY_BUSY_DELAY_MS - 50);
        expect(icon(card).classList.contains("activity-busy")).toBe(false);
        expect(glyph(icon(card))).toBe("mdi:play");

        await wait(card, 60);
        expect(icon(card).classList.contains("activity-busy")).toBe(true);
        expect(glyph(icon(card))).toBe("mdi:loading");
        expect(icon(card).getAttribute("aria-busy")).toBe("true");
        expect(spoken(card)).toBe("Start: working…");

        pending[0].resolve();
        await wait(card, 0);
        expect(icon(card).classList.contains("activity-busy")).toBe(false);
        expect(glyph(icon(card))).toBe("mdi:check");
        expect(icon(card).getAttribute("aria-busy")).toBe("false");
        expect(spoken(card)).toBe("Start: done");
    });

    it("ignores a second tap while the call is out, so Start is never sent twice", async () => {
        const { card, hass } = await mount({ icons: [START_ICON] as never }, { slow: true });
        await tap(card, icon(card));
        await tap(card, icon(card));
        await wait(card, ACTIVITY_BUSY_DELAY_MS + 50);
        await tap(card, icon(card));
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
    });

    it("lets several controls work at once", async () => {
        const { card, pending } = await mount({ icons: [START_ICON, LOCATE_ICON] as never }, { slow: true });
        const [start, locate] = card.shadowRoot.querySelectorAll<HTMLElement>(".single-icon");
        await tap(card, start);
        await tap(card, locate);
        await wait(card, ACTIVITY_BUSY_DELAY_MS + 50);
        const icons = card.shadowRoot.querySelectorAll<HTMLElement>(".single-icon");
        expect([...icons].map(i => i.classList.contains("activity-busy"))).toEqual([true, true]);
        pending[1].resolve();
        await wait(card, 0);
        const after = card.shadowRoot.querySelectorAll<HTMLElement>(".single-icon");
        expect([...after].map(glyph)).toEqual(["mdi:loading", "mdi:check"]);
    });

    it("turns a failure into the failure colour and its words, never a check", async () => {
        const { card, pending } = await mount({ icons: [START_ICON] as never }, { slow: true });
        await tap(card, icon(card));
        await wait(card, ACTIVITY_BUSY_DELAY_MS + 50);
        pending[0].reject(HA_REJECTION);
        await wait(card, 0);
        expect(icon(card).classList.contains("activity-busy")).toBe(false);
        expect(icon(card).classList.contains("activity-success")).toBe(false);
        expect(icon(card).classList.contains("feedback-failure")).toBe(true);
        expect(text(bubble(card)?.querySelector(".feedback-title"))).toBe("Couldn't run Start");
    });

    it("frees a control whose call is still out after 15 s, and shows the late answer when it comes", async () => {
        const { card, hass, pending } = await mount({ icons: [START_ICON] as never }, { slow: true });
        await tap(card, icon(card));
        await wait(card, ACTIVITY_NO_ANSWER_MS + 50);
        expect(icon(card).classList.contains("activity-busy")).toBe(false);
        // Named on screen: the control is free again, so the words say which tap is still out. It
        // may stay a while, so it is a line in the card's flow right under the icons' row, never a
        // bubble over the rows around it.
        expect(bubble(card)).toBeNull();
        const line = query(card, ".inline-feedback");
        expect(text(line?.querySelector(".feedback-title"))).toBe("Start: still waiting for Home Assistant");
        expect(line!.closest(".inline-feedback-row")!.previousElementSibling?.tagName).toBe(
            "BETTER-XVMC-ICONS-WRAPPER",
        );
        expect(line!.classList.contains("feedback-tone-neutral")).toBe(true);
        expect(line!.querySelector(".feedback-trailing")).toBeNull();
        expect(icon(card).classList.contains("feedback-failure")).toBe(false);
        expect(spoken(card)).toBe("Start: still waiting for Home Assistant");

        // The late success is shown: the script finished.
        pending[0].resolve();
        await wait(card, 0);
        expect(icon(card).classList.contains("activity-success")).toBe(true);
        expect(spoken(card)).toBe("Start: done");

        // The control acts again.
        await wait(card, ACTIVITY_SUCCESS_MS + 50);
        await tap(card, icon(card));
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(2);
    });

    it("says a script is still running, not that Home Assistant is stuck, at the 15 s bound", async () => {
        const PREPARE = {
            icon: "mdi:script",
            icon_id: "prepare",
            tooltip: "Prepare",
            tap_action: { action: "call-service", service: "script.prepare_ground_floor" },
        };
        const { card } = await mount({ icons: [PREPARE] as never }, { slow: true });
        await tap(card, icon(card));
        await wait(card, ACTIVITY_NO_ANSWER_MS + 50);
        expect(text(query(card, ".inline-feedback")?.querySelector(".feedback-title"))).toBe(
            "Prepare: still running in Home Assistant",
        );
        expect(spoken(card)).toBe("Prepare: still running in Home Assistant");
    });

    it("accepts a tap again once its call is still out at 15 s", async () => {
        const { card, hass } = await mount({ icons: [START_ICON] as never }, { slow: true });
        await tap(card, icon(card));
        await wait(card, ACTIVITY_NO_ANSWER_MS + 50);
        // The first tap on a control showing a message takes the message away; the next acts.
        await tap(card, icon(card));
        await tap(card, icon(card));
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(2);
    });

    it("says nothing changed when every target was unavailable, instead of a check", async () => {
        const { card, hass } = await mount(
            { icons: [START_ICON] as never },
            { hassChange: h => withState(h, "vacuum.roborock_s7", { state: "unavailable" }).hass },
        );
        await tap(card, icon(card));
        // The call is sent as before: a service may act on an unavailable entity.
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
        expect(icon(card).classList.contains("activity-success")).toBe(false);
        expect(text(bubble(card)?.querySelector(".feedback-title"))).toBe("Roborock S7 unavailable, nothing changed");
        expect(bubble(card)!.classList.contains("feedback-tone-neutral")).toBe(true);
    });

    it("keeps the check for a homeassistant service on an unavailable entity, which acts on it", async () => {
        const UPDATE = {
            icon: "mdi:refresh",
            icon_id: "update",
            tooltip: "Update",
            tap_action: {
                action: "call-service",
                service: "homeassistant.update_entity",
                service_data: { entity_id: "[[entity_id]]" },
            },
        };
        const { card, hass } = await mount(
            { icons: [UPDATE] as never },
            { hassChange: h => withState(h, "vacuum.roborock_s7", { state: "unavailable" }).hass },
        );
        await tap(card, icon(card));
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
        expect(icon(card).classList.contains("activity-success")).toBe(true);
        expect(bubble(card)).toBeNull();
    });

    it("still acts on a hold while the tap's call is out", async () => {
        const HOLD_INFO = { ...START_ICON, entity: "vacuum.roborock_s7", hold_action: { action: "more-info" } };
        const { card } = await mount({ icons: [HOLD_INFO] as never }, { slow: true });
        const moreInfo: unknown[] = [];
        card.element.addEventListener("hass-more-info", e => moreInfo.push(e));
        await tap(card, icon(card));
        icon(card).dispatchEvent(new CustomEvent("action", { detail: { action: "hold" } }));
        await settle(card.element, 0);
        expect(moreInfo).toHaveLength(1);
    });

    it("still sends a call that targets no entity (a script)", async () => {
        const { card, hass } = await mount(
            { icons: [LOCATE_ICON] as never },
            { hassChange: h => withState(h, "vacuum.roborock_s7", { state: "unavailable" }).hass },
        );
        await tap(card, icon(card));
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
        expect(icon(card).classList.contains("activity-success")).toBe(true);
    });

    it("leaves a more-info icon alone: the dialog is its result", async () => {
        const { card } = await mount({ icons: [MORE_INFO_ICON] as never });
        await tap(card, icon(card));
        await wait(card, ACTIVITY_BUSY_DELAY_MS + 50);
        expect(icon(card).classList.contains("activity-busy")).toBe(false);
        expect(icon(card).classList.contains("activity-success")).toBe(false);
    });

    it("moves the focus to the icon in its place when the icon set changes under it", async () => {
        const PAUSE = { ...START_ICON, icon: "mdi:pause", icon_id: "pause", tooltip: "Pause" };
        const { card } = await mount({
            icons: [
                { ...START_ICON, conditions: [{ entity: "vacuum.roborock_s7", value: "docked" }] },
                { ...PAUSE, conditions: [{ entity: "vacuum.roborock_s7", value_not: "docked" }] },
            ] as never,
        });
        icon(card).focus();
        await tap(card, icon(card));
        await card.updateHass(withState(card.hass, "vacuum.roborock_s7", { state: "cleaning" }).hass);
        await wait(card, 0);
        const focused = card.shadowRoot.activeElement;
        expect(focused?.classList.contains("single-icon")).toBe(true);
        expect(glyph(focused)).toBe("mdi:pause");
        expect(spoken(card)).toBe("Start: done");
    });
});

describe("a dropdown icon shows the value that was chosen, never a check", () => {
    const trigger = (card: CardHandle): HTMLElement => query(card, ".dropdown-icon .dropdown-menu-button-button")!;
    const choose = async (card: CardHandle, index: number): Promise<void> => {
        (query(card, "better-xvmc-dropdown-menu") as unknown as { setValue: (i: number) => void }).setValue(index);
        await settle(card.element, 0);
    };

    it("holds the chosen value until the vacuum reports it", async () => {
        const { card, pending } = await mount({ icons: [FAN_MENU] as never }, { slow: true });
        expect(glyph(trigger(card))).toBe("mdi:fan-speed-2");
        await choose(card, 2);
        await wait(card, ACTIVITY_BUSY_DELAY_MS + 50);
        expect(glyph(trigger(card))).toBe("mdi:loading");
        pending[0].resolve();
        await wait(card, 0);
        expect(glyph(trigger(card))).toBe("mdi:fan-speed-3");
        expect(query(card, ".dropdown-icon")!.classList.contains("activity-success")).toBe(true);
        expect(card.shadowRoot.querySelector('.dropdown-icon ha-icon[icon="mdi:check"]')).toBeNull();

        // The success fill goes after 2 s, the chosen value stays while the vacuum has not said so.
        await wait(card, ACTIVITY_SUCCESS_MS + 50);
        expect(query(card, ".dropdown-icon")!.classList.contains("activity-success")).toBe(false);
        expect(glyph(trigger(card))).toBe("mdi:fan-speed-3");
        await card.updateHass(
            withState(card.hass, "vacuum.roborock_s7", {
                attributes: { ...card.hass.states["vacuum.roborock_s7"].attributes, fan_speed: "Turbo" },
            }).hass,
        );
        await wait(card, 0);
        expect(glyph(trigger(card))).toBe("mdi:fan-speed-3");
    });

    it("follows the vacuum again once 5 s passed without it reporting the chosen value", async () => {
        const { card } = await mount({ icons: [FAN_MENU] as never });
        await choose(card, 2);
        await wait(card, 0);
        expect(glyph(trigger(card))).toBe("mdi:fan-speed-3");
        await wait(card, DROPDOWN_HOLD_MS + 50);
        expect(glyph(trigger(card))).toBe("mdi:fan-speed-2");
    });
});

describe("a tile says it is working and that it worked", () => {
    const tile = (card: CardHandle): HTMLElement => query(card, "better-xvmc-tile")!;
    it("says it is still waiting in a line under the tiles' row, not over the controls", async () => {
        const { card } = await mount({ tiles: [FILTER_TILE] as never }, { slow: true });
        await tap(card, query(card, "better-xvmc-tile > div")!);
        await wait(card, ACTIVITY_NO_ANSWER_MS + 50);
        expect(bubble(card)).toBeNull();
        const line = query(card, ".inline-feedback");
        expect(text(line?.querySelector(".feedback-title"))).toMatch(
            /: still (waiting for|running in) Home Assistant$/,
        );
        expect(line!.closest(".inline-feedback-row")!.previousElementSibling?.tagName).toBe(
            "BETTER-XVMC-TILES-WRAPPER",
        );
    });

    it("spins in its icon's place past 300 ms and rings in the success colour with a check", async () => {
        const { card, pending } = await mount({ tiles: [FILTER_TILE] as never }, { slow: true });
        await tap(card, query(card, "better-xvmc-tile > div")!);
        await wait(card, ACTIVITY_BUSY_DELAY_MS + 50);
        expect(tile(card).classList.contains("activity-busy")).toBe(true);
        expect(tile(card).querySelector(".tile-activity ha-icon")?.getAttribute("icon")).toBe("mdi:loading");
        expect(tile(card).querySelector("[aria-busy]")?.getAttribute("aria-busy")).toBe("true");
        expect(spoken(card)).toBe("Filter left: working…");
        pending[0].resolve();
        await wait(card, 0);
        expect(tile(card).classList.contains("activity-success")).toBe(true);
        expect(tile(card).querySelector(".tile-activity ha-icon")?.getAttribute("icon")).toBe("mdi:check");
        await wait(card, ACTIVITY_SUCCESS_MS + 50);
        expect(tile(card).classList.contains("activity-success")).toBe(false);
        expect(tile(card).querySelector(".tile-activity")).toBeNull();
    });
});

describe("the preset's activation says it is working and that it worked", () => {
    it("spins after the name past 300 ms, then a check after it for 2 s", async () => {
        const base = fixtureConfig(loadSyntheticFixture());
        const { card, pending } = await mount(
            {
                preset_name: "First",
                additional_presets: [
                    {
                        ...base,
                        preset_name: "Second",
                        map_modes: [ROOM_MODE as unknown as MapModeConfig],
                        tiles: [],
                        icons: [],
                        activate_on_switch: true,
                        activate: { service: "script.turn_on", service_data: { entity_id: "script.prepare" } },
                    },
                ],
            },
            { slow: true, hassChange: h => withState(h, "script.prepare", { state: "off" }).hass },
        );
        setPresetIndex(element(card), 1, true);
        await wait(card, ACTIVITY_BUSY_DELAY_MS + 50);
        const label = (): HTMLElement => query(card, ".preset-label-wrapper")!;
        expect(label().querySelector(".preset-activity ha-icon")?.getAttribute("icon")).toBe("mdi:loading");
        expect(spoken(card)).toBe("Second: working…");
        pending[0].resolve();
        await wait(card, 0);
        expect(label().querySelector(".preset-activity ha-icon")?.getAttribute("icon")).toBe("mdi:check");
        expect(label().classList.contains("activity-success")).toBe(true);
        expect(text(query(card, ".preset-label"))).toBe("Second");
        await wait(card, ACTIVITY_SUCCESS_MS + 50);
        expect(label().querySelector(".preset-activity")).toBeNull();
    });
});

describe("a tap on the map says it is working in the map's pill", () => {
    it("a run_immediately tap says 'Sending…' past 300 ms, then 'Sent' with the check", async () => {
        const { card, pending } = await mount({}, { modes: [IMMEDIATE_ROOM_MODE], slow: true });
        await clickRoom(card, "1");
        await wait(card, ACTIVITY_BUSY_DELAY_MS - 50);
        expect(mapPill(card)).toBeNull();
        await wait(card, 60);
        expect(text(mapPill(card)?.querySelector(".feedback-title"))).toBe("Sending…");
        expect(mapPill(card)!.classList.contains("feedback-tone-busy")).toBe(true);
        pending[0].resolve();
        await wait(card, 0);
        expect(mapPill(card)!.classList.contains("feedback-tone-success")).toBe(true);
        expect(text(mapPill(card)?.querySelector(".feedback-title"))).toBe("Sent");
        expect(glyph(mapPill(card))).toBe("mdi:check");
        await wait(card, ACTIVITY_SUCCESS_MS + 50);
        expect(mapPill(card)).toBeNull();
    });

    it("a state_entity toggle shows an icon-only spinner past 300 ms and no check", async () => {
        const { card, pending } = await mount({}, { modes: [SWITCH_POINT_MODE], slow: true });
        createContext(element(card)).toggleEntity("input_boolean.kitchen_point");
        await wait(card, ACTIVITY_BUSY_DELAY_MS + 50);
        expect(mapPill(card)!.classList.contains("feedback-tone-busy")).toBe(true);
        expect(mapPill(card)!.querySelector(".feedback-title")).toBeNull();
        pending[0].resolve();
        await wait(card, 0);
        expect(mapPill(card)).toBeNull();
    });

    it("a failed state_entity toggle gives the selection back to the entity's state", async () => {
        const { card, hass } = await mount({}, { modes: [SWITCH_POINT_MODE] });
        vi.mocked(hass.callService).mockRejectedValue({ code: "not_found", message: "Entity not found" });
        const point = element(card).selectablePredefinedPoints[0] as unknown as { _toggleSelected: () => void };
        point._toggleSelected();
        await wait(card, 0);
        expect(text(mapPill(card)?.querySelector(".feedback-title"))).toBe("Couldn't change the selection");
        expect(element(card).selectablePredefinedPoints[0].selected).toBe(false);
    });

    it("a state_entity toggle of an unavailable entity flips nothing, sends nothing and says so", async () => {
        const { card, hass } = await mount(
            {},
            {
                modes: [SWITCH_POINT_MODE],
                hassChange: h => withState(h, "input_boolean.kitchen_point", { state: "unavailable" }).hass,
            },
        );
        const point = element(card).selectablePredefinedPoints[0] as unknown as {
            _toggleSelected: () => void;
            selected: boolean;
        };
        point._toggleSelected();
        await wait(card, 0);
        expect(point.selected).toBe(false);
        expect(vi.mocked(hass.callService)).not.toHaveBeenCalled();
        expect(text(mapPill(card)?.querySelector(".feedback-title"))).toBe(
            "input_boolean.kitchen_point unavailable, nothing changed",
        );
    });
});

describe("which accepted calls changed nothing", () => {
    async function offline(): Promise<XiaomiVacuumMapCard> {
        const { card } = await mount(
            {},
            {
                hassChange: h =>
                    withState(withState(h, "vacuum.roborock_s7", { state: "unavailable" }).hass, "vacuum.second", {
                        state: "unavailable",
                        attributes: { friendly_name: "Second" },
                    }).hass,
            },
        );
        return element(card);
    }

    it("an entity service whose every target is unavailable or gone", async () => {
        const card = await offline();
        expect(unchangedTitle(card, "vacuum", { entity_id: "vacuum.roborock_s7" })).toBe(
            "Roborock S7 unavailable, nothing changed",
        );
        expect(unchangedTitle(card, "vacuum", {}, { entity_id: ["vacuum.roborock_s7", "vacuum.second"] })).toBe(
            "Roborock S7 unavailable, nothing changed",
        );
        // Home Assistant accepts a comma-separated string, as templates often produce.
        expect(unchangedTitle(card, "vacuum", { entity_id: "vacuum.roborock_s7, vacuum.second" })).toBe(
            "Roborock S7 unavailable, nothing changed",
        );
        expect(unchangedTitle(card, "vacuum", { entity_id: "vacuum.gone" })).toBe(
            "vacuum.gone not found, nothing changed",
        );
    });

    it("never a call that may have acted", async () => {
        const card = await offline();
        // One available target.
        expect(unchangedTitle(card, "sensor", { entity_id: "sensor.roborock_s7_battery" })).toBeUndefined();
        expect(
            unchangedTitle(card, "vacuum", { entity_id: "vacuum.roborock_s7, sensor.roborock_s7_battery" }),
        ).toBeUndefined();
        // An area, device, floor or label target: Home Assistant acts on whatever is there.
        for (const key of ["area_id", "device_id", "floor_id", "label_id"]) {
            expect(unchangedTitle(card, "vacuum", {}, { entity_id: "vacuum.roborock_s7", [key]: "kitchen" })).toBe(
                undefined,
            );
            expect(unchangedTitle(card, "vacuum", { entity_id: "vacuum.roborock_s7", [key]: "kitchen" })).toBe(
                undefined,
            );
        }
        // `all` and `none` are no entities.
        expect(unchangedTitle(card, "vacuum", { entity_id: "all" })).toBeUndefined();
        expect(unchangedTitle(card, "vacuum", { entity_id: "none" })).toBeUndefined();
        // `homeassistant.*` acts on an unavailable entity (update_entity revives it).
        expect(unchangedTitle(card, "homeassistant", { entity_id: "vacuum.roborock_s7" })).toBeUndefined();
        // Another domain's service (an integration's, a script's) may read the id for itself.
        expect(unchangedTitle(card, "xiaomi_miio", { entity_id: "vacuum.roborock_s7" })).toBeUndefined();
        // No target at all.
        expect(unchangedTitle(card, "script", {})).toBeUndefined();
        // A template that rendered into something that is no entity id.
        expect(unchangedTitle(card, "vacuum", { entity_id: 7 as never })).toBeUndefined();
    });

    it("a toggle action decides on its configured entity, whatever service is sent for it", async () => {
        const card = await offline();
        expect(
            unchangedTitle(card, "homeassistant", { entity_id: "vacuum.roborock_s7" }, {}, "vacuum.roborock_s7"),
        ).toBe("Roborock S7 unavailable, nothing changed");
        expect(
            unchangedTitle(
                card,
                "homeassistant",
                { entity_id: "sensor.roborock_s7_battery" },
                {},
                "sensor.roborock_s7_battery",
            ),
        ).toBeUndefined();
    });
});
