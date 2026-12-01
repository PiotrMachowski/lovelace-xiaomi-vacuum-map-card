import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { HassEntity } from "home-assistant-js-websocket";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_ROOM_RUN_STORE_KEY } from "../../src/const";
import { loadActiveRoomRun } from "../../src/model/active-room-run";
import { addRectangle } from "../../src/card/selection";
import type { MapModeConfig, XiaomiVacuumMapCardConfig } from "../../src/types/types";
import type { CardHandle } from "../harness";
import {
    fixtureConfig,
    fixtureStates,
    loadSyntheticFixture,
    mockHass,
    mountCard,
    settle,
    useHarnessClock,
    withState,
} from "../harness";

/**
 * After a zone run starts, the map shows the zones that were sent, and only them: a plain outline
 * with its label, without the handles and controls of an editable zone.
 *
 * The run cleared the selection (`clean_selection_on_start`), and the fresh selection placed the
 * fork's default zone at once, so the map showed an editable zone, with its delete, resize and
 * rotate controls, next to the area the vacuum was actually cleaning. The suite proved the default
 * zone after a run and never asked what the map shows while the run is in progress, the way it does
 * for room runs. A started zone run now lives in the same per-vacuum, per-map, per-mode run record
 * as a room run, follows its lifecycle (shown until the vacuum is done, locked while it works) and
 * holds the default zone back until it is over.
 */

const APARTMENT = join(__dirname, "..", "fixtures", "apartment");
const CAMERA = JSON.parse(readFileSync(join(APARTMENT, "camera.json"), "utf8")) as HassEntity;

const SERVICE_CALL = {
    service: "vacuum.send_command",
    service_data: { entity_id: "[[entity_id]]", command: "zoned_cleanup", params: "[[selection]]" },
};

function zoneMode(selectionType = "MANUAL_RECTANGLE", name = "Zone"): MapModeConfig {
    return {
        name,
        icon: "mdi:select-drag",
        selection_type: selectionType,
        repeats_type: "NONE",
        max_selections: 5,
        service_call_schema: SERVICE_CALL,
    } as MapModeConfig;
}

const bundle = loadSyntheticFixture();
const VACUUM = fixtureConfig(bundle).entity;

function cardConfig(modes: MapModeConfig[], extra: Partial<XiaomiVacuumMapCardConfig> = {}): XiaomiVacuumMapCardConfig {
    return {
        ...fixtureConfig(bundle),
        map_source: { camera: CAMERA.entity_id },
        map_modes: modes,
        tiles: [],
        icons: [],
        persist_map_view: false,
        ...extra,
    } as XiaomiVacuumMapCardConfig;
}

function hass(state = "docked") {
    const base = mockHass({
        states: { ...fixtureStates(bundle), [CAMERA.entity_id]: CAMERA },
        entities: bundle.registry,
    });
    return withState(base, VACUUM, { state }).hass;
}

async function mount(modes: MapModeConfig[] = [zoneMode()], extra: Partial<XiaomiVacuumMapCardConfig> = {}) {
    useHarnessClock();
    const card = await mountCard(cardConfig(modes, extra), hass());
    await card.fireMapLoad({ width: 760, height: 520 });
    await settle(card.element);
    return card;
}

interface Internals {
    selectedManualRectangles: Array<{ toVacuum(): number[] }>;
}

const editableZones = (card: CardHandle): Element[] =>
    Array.from(card.shadowRoot.querySelectorAll(".manual-rectangle-wrapper"));
const runZones = (card: CardHandle): Element[] =>
    Array.from(card.shadowRoot.querySelectorAll(".active-run-zone-wrapper"));
const controls = (card: CardHandle): Element[] =>
    Array.from(
        card.shadowRoot.querySelectorAll(
            ".manual-rectangle-delete-circle, .manual-rectangle-resize-circle, .manual-rectangle-rotate-circle, .draggable",
        ),
    );

async function run(card: CardHandle): Promise<void> {
    const button = card.shadowRoot.querySelector(".map-actions-item.main");
    if (!button) throw new Error("the card has no run button");
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element, 400);
}

async function plus(card: CardHandle): Promise<void> {
    const button = card.shadowRoot.querySelector(".map-actions-item:has(ha-icon[icon='mdi:plus'])");
    if (!button) throw new Error("the card has no + control");
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element);
}

async function setVacuumState(card: CardHandle, state: string): Promise<void> {
    await card.updateHass(withState(card.hass, VACUUM, { state }).hass);
    await settle(card.element);
}

function sentZones(card: CardHandle): number[][] {
    const calls = vi.mocked(card.hass.callService).mock.calls.filter(call => call[1] === "send_command");
    return JSON.parse(JSON.stringify(calls.at(-1)?.[2]?.params ?? []));
}

afterEach(() => window.localStorage.removeItem(ACTIVE_ROOM_RUN_STORE_KEY));

describe("a started zone run on the map", () => {
    for (const selectionType of ["MANUAL_RECTANGLE", "MANUAL_ROTATABLE_RECTANGLE"]) {
        it(`${selectionType}: shows only the sent zones, without an editable zone or its controls`, async () => {
            const card = await mount([zoneMode(selectionType)]);
            addRectangle(card.element);
            await settle(card.element);
            const drawn = (card.element as unknown as Internals).selectedManualRectangles.map(r => r.toVacuum());
            expect(drawn).toHaveLength(2);

            await run(card);
            expect(sentZones(card)).toEqual(drawn);

            expect(editableZones(card), "no editable zone after the run").toHaveLength(0);
            expect(controls(card), "no handles or controls after the run").toHaveLength(0);
            expect(runZones(card), "the run's zones are drawn").toHaveLength(2);
            for (const zone of runZones(card)) {
                expect(zone.querySelector("polygon.active-run-zone")?.getAttribute("points")).toBeTruthy();
            }
            expect(loadActiveRoomRun(VACUUM)?.zones).toHaveLength(2);
        });
    }

    it("stays while the vacuum works, then gives the map back its default zone when it is done", async () => {
        const card = await mount();
        await run(card);
        await setVacuumState(card, "cleaning");
        expect(runZones(card)).toHaveLength(1);
        expect(editableZones(card)).toHaveLength(0);
        await setVacuumState(card, "returning");
        expect(runZones(card)).toHaveLength(1);

        await setVacuumState(card, "docked");
        expect(runZones(card)).toHaveLength(0);
        expect(editableZones(card), "a fresh selection starts from one default zone").toHaveLength(1);
        expect(loadActiveRoomRun(VACUUM)).toBeUndefined();
    });

    it("refuses + while the vacuum works through the run, as a room tap is refused", async () => {
        const card = await mount();
        await run(card);
        await setVacuumState(card, "cleaning");
        await plus(card);
        expect(editableZones(card)).toHaveLength(0);
        expect(runZones(card)).toHaveLength(1);
    });

    for (const state of ["pending start", "paused"]) {
        it(`+ replaces the shown run with a new zone while the run is ${state}`, async () => {
            const card = await mount();
            await run(card);
            if (state === "paused") {
                await setVacuumState(card, "cleaning");
                await setVacuumState(card, "paused");
            }
            await plus(card);
            expect(runZones(card)).toHaveLength(0);
            expect(editableZones(card)).toHaveLength(1);
            expect(loadActiveRoomRun(VACUUM)).toBeUndefined();
        });
    }

    it("is restored after a reload while the vacuum works", async () => {
        const card = await mount();
        await run(card);
        await setVacuumState(card, "cleaning");
        card.element.remove();

        useHarnessClock();
        const reloaded = await mountCard(cardConfig([zoneMode()]), hass("cleaning"));
        await reloaded.fireMapLoad({ width: 760, height: 520 });
        await settle(reloaded.element);
        expect(runZones(reloaded)).toHaveLength(1);
        expect(editableZones(reloaded)).toHaveLength(0);
    });

    it("belongs to its own mode: another zone mode and a switch back keep it apart", async () => {
        const other = { ...zoneMode("MANUAL_RECTANGLE", "Other"), service_call_schema: { service: "script.zone" } };
        const card = await mount([zoneMode(), other as MapModeConfig]);
        await run(card);
        await setVacuumState(card, "cleaning");

        const element = card.element as unknown as { _handleLovelaceDomEvent(event: Event): Promise<void> };
        const setMode = async (index: number): Promise<void> => {
            await element._handleLovelaceDomEvent(
                new CustomEvent("ll-custom", {
                    detail: {
                        xiaomi_vacuum_map_card: { action_handler_id: "this", action: "map_mode.set", data: { index } },
                    },
                }),
            );
            await settle(card.element);
        };
        await setMode(1);
        expect(runZones(card)).toHaveLength(0);
        expect(editableZones(card)).toHaveLength(1);
        await setMode(0);
        expect(runZones(card)).toHaveLength(1);
        expect(editableZones(card)).toHaveLength(0);
    });

    it("with clean_selection_on_start off, keeps the user's editable zones and draws no run on top", async () => {
        const card = await mount([zoneMode()], { clean_selection_on_start: false });
        await run(card);
        expect(editableZones(card)).toHaveLength(1);
        expect(runZones(card)).toHaveLength(0);
    });
});
