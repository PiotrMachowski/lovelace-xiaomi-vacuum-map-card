import { describe, expect, it, vi } from "vitest";

import type { ActionableObjectConfig, MapModeConfig, XiaomiVacuumMapCardConfig } from "../../src/types/types";
import { setPresetIndex } from "../../src/card/presets";
import { runSelection as run } from "../../src/card/run";
import { ACTION_REFUSAL_MS } from "../../src/card/action-feedback";
import { createContext } from "../../src/card/selection";
import { handleActionWithConfig } from "../../src/card/actions";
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
    cardMessage,
} from "../harness";

/**
 * Every service call the card makes must either succeed or tell the user it failed. Before this,
 * the run button cleared the selection before Home Assistant answered (a rejected call lost it), and
 * preset activation, a state-entity toggle and an icon or tile `call-service` action sent the call
 * without listening for the answer, so a rejection was only an unhandled promise in the console.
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

interface Mounted {
    card: CardHandle;
    hass: MockHass;
}

async function mount(
    overrides: Partial<XiaomiVacuumMapCardConfig> = {},
    modes: unknown[] = [ROOM_MODE],
): Promise<Mounted> {
    useHarnessClock();
    const fixture = loadSyntheticFixture();
    let hass = fixtureHass(fixture);
    hass = withState(hass, "input_boolean.kitchen_point", { state: "off" }).hass;
    const config: XiaomiVacuumMapCardConfig = {
        ...fixtureConfig(fixture),
        map_modes: modes as unknown as MapModeConfig[],
        tiles: [],
        icons: [],
        persist_map_view: false,
        ...(overrides.additional_presets ? { preset_name: "First" } : {}),
        ...overrides,
    };
    const card = await mountCard(config, hass);
    await card.fireMapLoad();
    return { card, hass };
}

async function clickRoom(card: CardHandle, id: string): Promise<void> {
    const polygon = card.shadowRoot.querySelector(`.room-${id}-wrapper .room-outline`);
    if (!polygon) throw new Error(`room ${id} has no clickable outline`);
    polygon.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element);
}

async function runSelection(card: CardHandle): Promise<void> {
    const button = card.shadowRoot.querySelector(".map-actions-item.main");
    if (!button) throw new Error("the card has no run button");
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element, 400);
}

function selectedIds(card: CardHandle): string[] {
    return (card.element as unknown as { selectedRooms: Array<{ toVacuum(): unknown }> }).selectedRooms.map(room =>
        String(room.toVacuum()),
    );
}

/** Home Assistant rejects a service call with an error object, not an `Error`. */
const HA_REJECTION = { code: "invalid_format", message: "required key not provided @ data['segments']" };

describe("the run button", () => {
    it("keeps the selection and reports the error when Home Assistant rejects the call", async () => {
        const { card, hass } = await mount();
        vi.mocked(hass.callService).mockRejectedValue(HA_REJECTION);
        await clickRoom(card, "1");

        await runSelection(card);

        expect(hass.callService).toHaveBeenCalledTimes(1);
        expect(cardMessage(card)).toEqual({
            place: "run",
            tone: "failure",
            title: "Couldn't send",
            reason: HA_REJECTION.message,
        });
        expect(cardMessage(card)?.tone).toBe("failure");
        expect(selectedIds(card)).toEqual(["1"]);
    });

    it("reports a call that throws before returning a promise", async () => {
        const { card, hass } = await mount();
        vi.mocked(hass.callService).mockImplementation(() => {
            throw new Error("connection lost");
        });
        await clickRoom(card, "1");

        await runSelection(card);

        expect(cardMessage(card)).toEqual({
            place: "run",
            tone: "failure",
            title: "Couldn't send",
            reason: "connection lost",
        });
        expect(selectedIds(card)).toEqual(["1"]);
    });

    it("clears the selection only after Home Assistant accepted the call", async () => {
        const { card, hass } = await mount();
        await clickRoom(card, "1");

        await runSelection(card);

        expect(cardMessage(card)?.tone).toBe("success");
        expect(selectedIds(card)).toEqual([]);
        expect(vi.mocked(hass.callService).mock.calls[0].slice(0, 3)).toEqual([
            "vacuum",
            "send_command",
            { entity_id: "vacuum.roborock_s7", command: "app_segment_clean", params: ["1"] },
        ]);
    });
});

/**
 * Home Assistant skips an `unavailable` entity on a service call without an error, so a run sent to
 * an offline vacuum (a dead battery after a failed dock) "succeeded": the card reported success,
 * cleared the selection and showed a run that never started.
 */
describe("the run button with an unavailable vacuum", () => {
    async function goOffline(m: Mounted, state = "unavailable"): Promise<void> {
        await m.card.updateHass(withState(m.card.hass, "vacuum.roborock_s7", { state }).hass);
    }

    it("sends nothing, reports it and keeps the selection", async () => {
        const m = await mount();
        await clickRoom(m.card, "1");
        await goOffline(m);

        await runSelection(m.card);

        expect(m.card.hass.callService).not.toHaveBeenCalled();
        expect(cardMessage(m.card)).toEqual({
            place: "run",
            tone: "failure",
            title: "Vacuum unavailable, nothing sent",
        });
        expect(selectedIds(m.card)).toEqual(["1"]);
        expect((m.card.element as unknown as XiaomiVacuumMapCard).activeRoomRun).toBeUndefined();
    });

    it("refuses a run_immediately selection too", async () => {
        const { state_entity: _, ...plainPoint } = SWITCH_POINT_MODE.predefined_selections[0];
        const m = await mount({}, [
            { ...SWITCH_POINT_MODE, run_immediately: true, predefined_selections: [plainPoint] },
        ]);
        await goOffline(m);

        const icon = m.card.shadowRoot.querySelector(".predefined-point-icon-wrapper");
        if (!icon) throw new Error("the point has no icon to tap");
        icon.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
        await settle(m.card.element, 400);

        expect(m.card.hass.callService).not.toHaveBeenCalled();
        // A run_immediately mode has no run button: the map's pill says it.
        expect(cardMessage(m.card)).toEqual({
            place: "map",
            tone: "failure",
            title: "Vacuum unavailable, nothing sent",
        });
    });

    it("still sends to a vacuum whose state is unknown", async () => {
        const m = await mount();
        await clickRoom(m.card, "1");
        await goOffline(m, "unknown");

        await runSelection(m.card);

        expect(m.card.hass.callService).toHaveBeenCalledTimes(1);
        expect(cardMessage(m.card)).toMatchObject({ place: "run", tone: "success" });
    });

    it("sends again once the vacuum is back", async () => {
        const m = await mount();
        await clickRoom(m.card, "1");
        await goOffline(m);
        await runSelection(m.card);
        await goOffline(m, "docked");
        // The refusal is said on the run button for a moment; a tap on it meanwhile would only
        // take it away, so the user taps once it has gone.
        await vi.advanceTimersByTimeAsync(ACTION_REFUSAL_MS);

        await runSelection(m.card);

        expect(m.card.hass.callService).toHaveBeenCalledTimes(1);
        expect(selectedIds(m.card)).toEqual([]);
    });
});

describe("fire-and-forget service calls", () => {
    it("reports a failed preset activation", async () => {
        const { card, hass } = await mount({
            additional_presets: [
                {
                    ...fixtureConfig(loadSyntheticFixture()),
                    preset_name: "Second",
                    map_modes: [ROOM_MODE as unknown as MapModeConfig],
                    tiles: [],
                    icons: [],
                    activate_on_switch: true,
                    activate: { service: "script.turn_on", service_data: { entity_id: "script.prepare" } },
                },
            ],
        });
        vi.mocked(hass.callService).mockRejectedValue({
            code: "not_found",
            message: "Service script.turn_on not found",
        });

        setPresetIndex(card.element as unknown as XiaomiVacuumMapCard, 1, true);
        await settle(card.element, 300);

        expect(hass.callService).toHaveBeenCalledWith(
            "script",
            "turn_on",
            { entity_id: "script.prepare" },
            undefined,
            false,
        );
        expect(cardMessage(card)).toEqual({
            place: "control",
            tone: "failure",
            title: "Couldn't activate Second",
            reason: "Service script.turn_on not found",
        });
    });

    it("reports a failed toggle of a selection's state entity", async () => {
        const { card, hass } = await mount({}, [SWITCH_POINT_MODE]);
        vi.mocked(hass.callService).mockRejectedValue({ code: "not_found", message: "Entity not found" });

        const context = createContext(card.element as unknown as XiaomiVacuumMapCard);
        context.toggleEntity("input_boolean.kitchen_point");
        await settle(card.element);

        expect(hass.callService).toHaveBeenCalledWith(
            "homeassistant",
            "toggle",
            { entity_id: "input_boolean.kitchen_point" },
            undefined,
            false,
        );
        expect(cardMessage(card)).toEqual({
            place: "map",
            tone: "failure",
            title: "Couldn't change the selection",
            reason: "Entity not found",
        });
    });

    it.each([
        [
            "call-service",
            { action: "call-service", service: "vacuum.start", service_data: { entity_id: "[[entity_id]]" } },
        ],
        [
            "perform-action",
            { action: "perform-action", perform_action: "vacuum.start", data: { entity_id: "[[entity_id]]" } },
        ],
    ])("sends an icon's %s action and reports a rejection", async (_name, tapAction) => {
        // The icon is on the card: its failure is said on it (a message whose control is gone goes).
        const { card, hass } = await mount({ icons: [{ icon: "mdi:play", tap_action: tapAction }] as never });
        vi.mocked(hass.callService).mockRejectedValue({ code: "home_assistant_error", message: "Vacuum is offline" });

        handleActionWithConfig(
            card.element as unknown as XiaomiVacuumMapCard,
            { icon: "mdi:play", tap_action: tapAction } as unknown as ActionableObjectConfig,
            "tap",
        );
        await settle(card.element);

        expect(vi.mocked(hass.callService).mock.calls[0].slice(0, 3)).toEqual([
            "vacuum",
            "start",
            { entity_id: "vacuum.roborock_s7" },
        ]);
        expect(cardMessage(card)).toEqual({
            place: "control",
            tone: "failure",
            title: "Couldn't run that",
            reason: "Vacuum is offline",
        });
    });
});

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

describe("one run at a time", () => {
    it("ignores a second tap while a templated run is still rendering; the spinner says so", async () => {
        const { card, hass } = await mount({}, [TEMPLATED_ROOM_MODE]);
        // Home Assistant answers the render only when the test says so, like a slow websocket.
        const pendingRenders: Array<() => void> = [];
        vi.mocked(hass.connection.subscribeMessage).mockImplementation((async (
            callback: (msg: Record<string, unknown>) => void,
            message: { template: string },
        ) => {
            pendingRenders.push(() => callback({ result: JSON.parse(message.template.replace(/\{\{[^}]*\}\}/, "1")) }));
            return () => undefined;
        }) as never);
        await clickRoom(card, "1");

        const first = run(card.element as unknown as XiaomiVacuumMapCard, false);
        const second = run(card.element as unknown as XiaomiVacuumMapCard, false);
        await settle(card.element);
        // The first run renders, sends and finishes before the second render arrives.
        pendingRenders[0]?.();
        await first;
        pendingRenders[1]?.();
        await second;
        await settle(card.element);

        expect(hass.callService).toHaveBeenCalledTimes(1);
        // No words for the ignored tap: the spinning run button already said a run was out, and
        // the first run's check is what the button shows.
        expect(cardMessage(card)).toMatchObject({ place: "run", tone: "success" });
    });

    it("does not block a debug run, which sends nothing", async () => {
        const { card, hass } = await mount();
        const alert = vi.spyOn(window, "alert").mockImplementation(() => undefined);
        await clickRoom(card, "1");

        await Promise.all([
            run(card.element as unknown as XiaomiVacuumMapCard, true),
            run(card.element as unknown as XiaomiVacuumMapCard, true),
        ]);

        expect(alert).toHaveBeenCalledTimes(2);
        expect(hass.callService).not.toHaveBeenCalled();
    });
});

describe("one notification per failure", () => {
    it("asks Home Assistant not to show its own notification, so a rejection is reported once", async () => {
        const { card, hass } = await mount();
        await clickRoom(card, "1");

        await runSelection(card);

        expect((vi.mocked(hass.callService).mock.calls[0] as unknown[])[4]).toBe(false);
    });

    it("shows Home Assistant's translated exception message when there is one", async () => {
        const { card, hass } = await mount();
        const rejection = {
            code: "home_assistant_error",
            message: "raw message",
            translation_domain: "vacuum",
            translation_key: "offline",
            translation_placeholders: { name: "Robot" },
        };
        vi.mocked(hass.callService).mockRejectedValue(rejection);
        (hass as unknown as { loadBackendTranslation: unknown }).loadBackendTranslation = vi.fn(
            async () => (key: string, placeholders: Record<string, string>) =>
                key === "component.vacuum.exceptions.offline.message" ? `${placeholders.name} is offline` : "",
        );
        await clickRoom(card, "1");

        await runSelection(card);

        expect(cardMessage(card)).toEqual({
            place: "run",
            tone: "failure",
            title: "Couldn't send",
            reason: "Robot is offline",
        });
    });
});
