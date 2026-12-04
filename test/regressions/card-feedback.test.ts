import { describe, expect, it, vi } from "vitest";

import { ACTION_FAILURE_MS, ACTION_REFUSAL_MS } from "../../src/card/action-feedback";
import { RUN_FEEDBACK_MS } from "../../src/card/run";
import { setPresetIndex } from "../../src/card/presets";
import { createContext } from "../../src/card/selection";
import { EVENT_SERVICE_CALL, EVENT_SERVICE_CALL_GET } from "../../src/const";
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
 * Every result of a card action is shown on the card, at the control that started it (AGENTS.md,
 * "Feedback on the card"), never in Home Assistant's window notification, which is easy to miss on a
 * tall dashboard or a phone. Before this, the run button showed only a cross and every refusal's and
 * failure's words went to the snackbar at the bottom of the window, as did the failures of icon,
 * tile, preset and map-object service calls and a failed generation of the preset's icons and tiles.
 *
 * - The run button grows into a pill with the words (neutral for "nothing selected", the failure
 *   colour for a refusal or failure), the reason one tap away.
 * - A tap on the map (`run_immediately`, a `state_entity` toggle) answers in a pill on the map, and
 *   so does a preset's activation (the preset switches the map; above the map is only its row).
 * - An icon, a tile and the preset name turn the failure colour themselves; an icon or tile says why
 *   in a bubble anchored to it. Nothing covers them, and no message covers the map's controls.
 * - A failed generation is a warning on the card until a generation succeeds.
 */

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

const TEMPLATED_ROOM_MODE = {
    ...ROOM_MODE,
    service_call_schema: {
        service: "vacuum.send_command",
        evaluate_data_as_template: true,
        service_data: {
            entity_id: "[[entity_id]]",
            command: "app_segment_clean",
            params: "{{ [[selection]] | length }}",
        },
    },
} as const;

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

const START_ICON = {
    icon: "mdi:play",
    icon_id: "start",
    tooltip: "Start",
    tap_action: { action: "call-service", service: "vacuum.start", service_data: { entity_id: "[[entity_id]]" } },
};

const FILTER_TILE = {
    tile_id: "filter",
    entity: "sensor.roborock_s7_battery",
    label: "Filter left",
    tap_action: {
        action: "call-service",
        service: "vacuum.reset_filter",
        service_data: { entity_id: "[[entity_id]]" },
    },
};

const HA_REJECTION = { code: "home_assistant_error", message: "The vacuum is returning to its dock" };

interface Mounted {
    card: CardHandle;
    hass: MockHass;
    /** Every `hass-notification` the card dispatched: there must be none. */
    notifications: unknown[];
}

async function mount(
    overrides: Partial<XiaomiVacuumMapCardConfig> = {},
    modes: unknown[] = [ROOM_MODE],
    hassChange?: (hass: MockHass) => MockHass,
): Promise<Mounted> {
    useHarnessClock();
    const fixture = loadSyntheticFixture();
    let hass = fixtureHass(fixture);
    hass = withState(hass, "input_boolean.kitchen_point", { state: "off" }).hass;
    if (hassChange) hass = hassChange(hass);
    const config: XiaomiVacuumMapCardConfig = {
        ...fixtureConfig(fixture),
        map_modes: modes as unknown as MapModeConfig[],
        tiles: [],
        icons: [],
        persist_map_view: false,
        ...overrides,
    };
    const card = await mountCard(config, hass);
    const notifications: unknown[] = [];
    card.element.addEventListener("hass-notification", event => notifications.push((event as CustomEvent).detail));
    await card.fireMapLoad();
    return { card, hass, notifications };
}

const element = (card: CardHandle): XiaomiVacuumMapCard => card.element as unknown as XiaomiVacuumMapCard;
const query = (card: CardHandle, selector: string): HTMLElement | null =>
    card.shadowRoot.querySelector<HTMLElement>(selector);
const runButton = (card: CardHandle): HTMLElement => query(card, ".map-actions-item.main")!;
const runIcon = (card: CardHandle): string | null =>
    runButton(card).querySelector(".run-icon")?.getAttribute("icon") ?? null;
const text = (node: Element | null | undefined): string => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const runPill = (card: CardHandle): HTMLElement | null => query(card, ".run-feedback");
const mapPill = (card: CardHandle): HTMLElement | null => query(card, ".map-feedback");
const bubble = (card: CardHandle): HTMLElement | null => query(card, ".anchored-feedback");
/** What the card's live region says: what a screen reader hears. */
const spoken = (card: CardHandle): string => text(query(card, ".action-feedback-status"));

async function clickRoom(card: CardHandle, id: string): Promise<void> {
    const polygon = card.shadowRoot.querySelector(`.room-${id}-wrapper .room-outline`);
    if (!polygon) throw new Error(`room ${id} has no clickable outline`);
    // A real tap starts with a pointerdown, which takes away a message the tap is not on.
    polygon.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    polygon.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element);
}

/** Taps the run button and waits past the double-tap window. */
async function tapRun(card: CardHandle): Promise<void> {
    runButton(card).dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element, 400);
}

async function click(card: CardHandle, target: Element): Promise<void> {
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element);
}

describe("the run button says why a run was refused, on itself", () => {
    it("asks for a selection in a neutral pill, not a red cross, and goes back to rest", async () => {
        const { card, hass, notifications } = await mount();
        await tapRun(card);

        expect(vi.mocked(hass.callService)).not.toHaveBeenCalled();
        expect(notifications).toEqual([]);
        expect(text(runPill(card)?.querySelector(".feedback-title"))).toBe("Select something on the map first");
        expect(runPill(card)!.classList.contains("feedback-tone-neutral")).toBe(true);
        expect(runPill(card)!.querySelector(".feedback-trailing")).toBeNull();
        expect(runButton(card).classList.contains("run-failure")).toBe(false);
        expect(runIcon(card)).toBe("mdi:information-outline");
        expect(spoken(card)).toBe("Select something on the map first");
        expect(runButton(card).getAttribute("aria-label")).toBe("Select something on the map first");

        await vi.advanceTimersByTimeAsync(ACTION_REFUSAL_MS);
        await settle(card.element, 0);
        expect(runPill(card)).toBeNull();
        expect(runIcon(card)).toBe("mdi:play");
    });

    it("says the vacuum is unavailable and nothing was sent", async () => {
        const { card, hass, notifications } = await mount(
            {},
            [ROOM_MODE],
            h => withState(h, "vacuum.roborock_s7", { state: "unavailable" }).hass,
        );
        await clickRoom(card, "1");
        await tapRun(card);

        expect(vi.mocked(hass.callService)).not.toHaveBeenCalled();
        expect(notifications).toEqual([]);
        expect(text(runPill(card)?.querySelector(".feedback-title"))).toBe("Vacuum unavailable, nothing sent");
        expect(runPill(card)!.classList.contains("feedback-tone-failure")).toBe(true);
        expect(runIcon(card)).toBe("mdi:close");
    });

    it("says it couldn't send, with Home Assistant's reason one tap away, for 10 s", async () => {
        const { card, hass, notifications } = await mount();
        vi.mocked(hass.callService).mockRejectedValue(HA_REJECTION);
        await clickRoom(card, "1");
        await tapRun(card);
        await settle(card.element);

        expect(notifications).toEqual([]);
        const pill = runPill(card)!;
        expect(text(pill.querySelector(".feedback-title"))).toBe("Couldn't send");
        expect(pill.querySelector(".feedback-reason")).toBeNull();
        expect(pill.querySelector(".feedback-trailing")).not.toBeNull();
        expect(spoken(card)).toBe("Couldn't send: The vacuum is returning to its dock");
        expect(runIcon(card)).toBe("mdi:close");

        await click(card, pill);
        expect(text(runPill(card)!.querySelector(".feedback-reason"))).toBe("The vacuum is returning to its dock");
        // Open, it stays until dismissed.
        await vi.advanceTimersByTimeAsync(ACTION_FAILURE_MS * 2);
        expect(runPill(card)).not.toBeNull();
        await click(card, runPill(card)!);
        expect(runPill(card)).toBeNull();
        // A tap on a message never repeats the run.
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
    });

    it("keeps a failure with a reason for 10 s, then goes back to the play icon", async () => {
        const { card, hass } = await mount();
        vi.mocked(hass.callService).mockRejectedValue(HA_REJECTION);
        await clickRoom(card, "1");
        await tapRun(card);
        await settle(card.element);
        expect(runPill(card)).not.toBeNull();
        await vi.advanceTimersByTimeAsync(ACTION_FAILURE_MS - 1000);
        expect(runPill(card)).not.toBeNull();
        expect(runIcon(card)).toBe("mdi:close");
        await vi.advanceTimersByTimeAsync(1500);
        await settle(card.element, 0);
        expect(runPill(card)).toBeNull();
        expect(runIcon(card)).toBe("mdi:play");
    });

    it("says a template that cannot be rendered couldn't be sent, with the error", async () => {
        const { card, hass, notifications } = await mount({}, [TEMPLATED_ROOM_MODE]);
        vi.mocked(hass.connection.subscribeMessage).mockRejectedValue(new Error("UndefinedError: 'x' is undefined"));
        await clickRoom(card, "1");
        await tapRun(card);
        await settle(card.element);

        expect(notifications).toEqual([]);
        expect(vi.mocked(hass.callService)).not.toHaveBeenCalled();
        expect(text(runPill(card)?.querySelector(".feedback-title"))).toBe("Couldn't send");
        expect(spoken(card)).toContain("UndefinedError");
    });

    it("ignores a second tap while the call is out, silently: the spinner already says it", async () => {
        let resolve!: () => void;
        const { card, hass, notifications } = await mount({}, [ROOM_MODE], h => {
            h.callService = vi.fn(() => new Promise<void>(r => (resolve = r))) as never;
            return h;
        });
        await clickRoom(card, "1");
        await tapRun(card);
        expect(runIcon(card)).toBe("mdi:loading");
        await tapRun(card);

        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
        expect(runPill(card)).toBeNull();
        expect(notifications).toEqual([]);
        expect(runButton(card).getAttribute("aria-busy")).toBe("true");
        expect(runButton(card).getAttribute("aria-label")).toBe("Sending…");

        resolve();
        await settle(card.element);
        expect(runIcon(card)).toBe("mdi:check");
        await vi.advanceTimersByTimeAsync(RUN_FEEDBACK_MS);
        await settle(card.element, 0);
        expect(runIcon(card)).toBe("mdi:play");
    });

    it("keeps the success state icon-only, and a run that goes through replaces a refusal", async () => {
        const { card } = await mount();
        await tapRun(card);
        expect(runPill(card)).not.toBeNull();
        await clickRoom(card, "1");
        await tapRun(card);
        await settle(card.element);
        expect(runPill(card)).toBeNull();
        expect(runIcon(card)).toBe("mdi:check");
        expect(runButton(card).classList.contains("run-success")).toBe(true);
    });
});

describe("a tap on the control that failed never repeats it", () => {
    it("a tap on the failed run button opens the reason instead of sending again", async () => {
        const { card, hass } = await mount();
        vi.mocked(hass.callService).mockRejectedValue(HA_REJECTION);
        await clickRoom(card, "1");
        await tapRun(card);
        await settle(card.element);
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);

        runButton(card).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
        await tapRun(card);
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
        expect(text(runPill(card)?.querySelector(".feedback-reason"))).toBe("The vacuum is returning to its dock");
    });

    it("a tap on the failed icon opens the reason instead of calling again, and a later success clears it", async () => {
        const { card, hass } = await mount({ icons: [START_ICON] as never });
        vi.mocked(hass.callService).mockRejectedValueOnce(HA_REJECTION);
        const tapIcon = async (): Promise<void> => {
            const icon = query(card, ".single-icon")!;
            icon.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
            icon.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
            await settle(card.element, 400);
        };
        await tapIcon();
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
        await tapIcon();
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
        expect(text(bubble(card)?.querySelector(".feedback-reason"))).toBe("The vacuum is returning to its dock");
        await tapIcon();
        expect(bubble(card)).toBeNull();
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
        // At rest, the icon acts again; accepted, nothing is left on it.
        await tapIcon();
        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(2);
        expect(query(card, ".single-icon")!.classList.contains("feedback-failure")).toBe(false);
    });
});

describe("light dismiss", () => {
    it("a pointerdown elsewhere on the card or Esc takes a message away", async () => {
        const { card } = await mount();
        await tapRun(card);
        expect(runPill(card)).not.toBeNull();
        query(card, "#map-zoomer")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
        await settle(card.element, 0);
        expect(runPill(card)).toBeNull();

        await tapRun(card);
        expect(runPill(card)).not.toBeNull();
        query(card, "ha-card")!.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
        );
        await settle(card.element, 0);
        expect(runPill(card)).toBeNull();
    });
});

describe("a tap on the map answers on the map", () => {
    it("a run_immediately run that fails says so in the map's pill", async () => {
        const { card, hass, notifications } = await mount({}, [IMMEDIATE_ROOM_MODE]);
        vi.mocked(hass.callService).mockRejectedValue(HA_REJECTION);
        await clickRoom(card, "1");
        await settle(card.element);

        expect(vi.mocked(hass.callService)).toHaveBeenCalledTimes(1);
        expect(notifications).toEqual([]);
        expect(text(mapPill(card)?.querySelector(".feedback-title"))).toBe("Couldn't send");
        expect(mapPill(card)!.classList.contains("feedback-tone-failure")).toBe(true);
        expect(spoken(card)).toBe("Couldn't send: The vacuum is returning to its dock");
        expect(mapPill(card)!.closest("#map-zoomer-overlay")).not.toBeNull();
    });

    it("a run_immediately tap on an unavailable vacuum says so in the map's pill", async () => {
        const { card, hass, notifications } = await mount(
            {},
            [IMMEDIATE_ROOM_MODE],
            h => withState(h, "vacuum.roborock_s7", { state: "unavailable" }).hass,
        );
        await clickRoom(card, "1");
        await settle(card.element);
        expect(vi.mocked(hass.callService)).not.toHaveBeenCalled();
        expect(notifications).toEqual([]);
        expect(text(mapPill(card)?.querySelector(".feedback-title"))).toBe("Vacuum unavailable, nothing sent");
    });

    it("a failed toggle of a selection's state entity says so in the map's pill", async () => {
        const { card, hass, notifications } = await mount({}, [SWITCH_POINT_MODE]);
        vi.mocked(hass.callService).mockRejectedValue({ code: "not_found", message: "Entity not found" });
        createContext(element(card)).toggleEntity("input_boolean.kitchen_point");
        await settle(card.element);

        expect(notifications).toEqual([]);
        expect(text(mapPill(card)?.querySelector(".feedback-title"))).toBe("Couldn't change the selection");
        expect(spoken(card)).toBe("Couldn't change the selection: Entity not found");
    });
});

describe("icons, tiles and the preset name say why on themselves, uncovered", () => {
    it("a failed icon action marks the icon and says why in a bubble anchored to it", async () => {
        const { card, hass, notifications } = await mount({ icons: [START_ICON] as never });
        vi.mocked(hass.callService).mockRejectedValue(HA_REJECTION);
        const icon = query(card, ".single-icon")!;
        icon.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
        await settle(card.element, 400);

        expect(notifications).toEqual([]);
        expect(query(card, ".single-icon")!.classList.contains("feedback-failure")).toBe(true);
        expect(text(bubble(card)?.querySelector(".feedback-title"))).toBe("Couldn't run Start");
        expect(spoken(card)).toBe("Couldn't run Start: The vacuum is returning to its dock");
        // Nothing is drawn over the icons row: the bubble lives outside it.
        expect(bubble(card)!.closest(".icons-list")).toBeNull();

        await vi.advanceTimersByTimeAsync(ACTION_FAILURE_MS + 100);
        await settle(card.element, 0);
        expect(bubble(card)).toBeNull();
        expect(query(card, ".single-icon")!.classList.contains("feedback-failure")).toBe(false);
    });

    it("an icon without a tooltip says it couldn't run that", async () => {
        const { card, hass } = await mount({ icons: [{ ...START_ICON, tooltip: undefined }] as never });
        vi.mocked(hass.callService).mockRejectedValue(HA_REJECTION);
        query(card, ".single-icon")!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
        await settle(card.element, 400);
        expect(text(bubble(card)?.querySelector(".feedback-title"))).toBe("Couldn't run that");
    });

    it("a failed tile action marks the tile and says why in a bubble anchored to it", async () => {
        const { card, hass, notifications } = await mount({ tiles: [FILTER_TILE] as never });
        vi.mocked(hass.callService).mockRejectedValue(HA_REJECTION);
        const tile = query(card, "better-xvmc-tile > div")!;
        tile.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
        await settle(card.element, 400);

        expect(notifications).toEqual([]);
        expect(query(card, "better-xvmc-tile")!.classList.contains("feedback-failure")).toBe(true);
        expect(text(bubble(card)?.querySelector(".feedback-title"))).toBe("Couldn't run Filter left");
    });

    it("a failed preset activation marks the preset name and says so in the map's pill", async () => {
        const base = fixtureConfig(loadSyntheticFixture());
        const { card, hass, notifications } = await mount({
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
        });
        vi.mocked(hass.callService).mockRejectedValue({ code: "not_found", message: "Service not found" });
        setPresetIndex(element(card), 1, true);
        await settle(card.element, 300);

        expect(notifications).toEqual([]);
        expect(bubble(card)).toBeNull();
        expect(text(query(card, ".map-feedback .feedback-title"))).toBe("Couldn't activate Second");
        expect(query(card, ".preset-label-wrapper")!.classList.contains("feedback-failure")).toBe(true);
        expect(spoken(card)).toBe("Couldn't activate Second: Service not found");
        // The preset's name stays visible.
        expect(text(query(card, ".preset-label"))).toBe("Second");
    });
});

describe("a failed generation of the preset's icons and tiles", () => {
    it("is a warning on the card until a generation succeeds", async () => {
        const base = fixtureConfig(loadSyntheticFixture());
        const { card, notifications } = await mount({
            preset_name: "First",
            additional_presets: [
                { ...base, preset_name: "Second", map_modes: [ROOM_MODE as never], tiles: [], icons: [] },
            ],
        });
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const generate = vi
            .spyOn(element(card), "_getIconsAndTiles")
            .mockRejectedValueOnce(new Error("generator failed"));

        setPresetIndex(element(card), 1, true);
        await settle(card.element, 300);
        expect(notifications).toEqual([]);
        expect(text(query(card, ".generation-warning"))).toBe(
            "Could not load the generated tiles and icons; they will return on the next update",
        );

        generate.mockRestore();
        setPresetIndex(element(card), 0, true);
        await settle(card.element, 300);
        expect(query(card, ".generation-warning")).toBeNull();
        consoleError.mockRestore();
    });
});

describe("the editor's copy-service-call request", () => {
    it("answers the editor with the refusal instead of a notification", async () => {
        const { card, notifications } = await mount();
        element(card).isInEditor = true;
        window.addEventListener(EVENT_SERVICE_CALL_GET, element(card)._serviceCallGetListener);
        const answers: Array<{ serviceCall?: string; error?: string }> = [];
        const listener = (event: Event) => answers.push(event as never);
        window.addEventListener(EVENT_SERVICE_CALL, listener);
        window.dispatchEvent(new Event(EVENT_SERVICE_CALL_GET));
        await settle(card.element);
        window.removeEventListener(EVENT_SERVICE_CALL, listener);
        window.removeEventListener(EVENT_SERVICE_CALL_GET, element(card)._serviceCallGetListener);

        expect(notifications).toEqual([]);
        expect(answers).toHaveLength(1);
        expect(answers[0].serviceCall).toBeUndefined();
        expect(answers[0].error).toBe("Select something on the map first");
        expect(runPill(card)).toBeNull();
    });
});

describe("no card message goes to Home Assistant's notification", () => {
    it("the card no longer has a toast", async () => {
        const { card } = await mount();
        expect((card.element as unknown as Record<string, unknown>)._showToast).toBeUndefined();
        expect(query(card, "#map-card-toast")).toBeNull();
    });
});
