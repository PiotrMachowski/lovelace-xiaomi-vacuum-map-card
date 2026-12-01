import { ACTIVE_ROOM_RUN_STORE_KEY } from "../const";
import {
    ACTIVE_ROOM_RUN_CHANGED_EVENT,
    ActiveRoomRun,
    ActiveRunZone,
    advanceActiveRoomRun,
    clearActiveRoomRunIf,
    expectedVacuumState,
    isActiveRoomRunLocked,
    isActiveRoomRunOnMap,
    loadActiveRoomRun,
    nextActiveRoomRunDeadline,
    roomRunModeKey,
    saveActiveRoomRun,
} from "../model/active-room-run";
import { MapMode } from "../model/map_mode/map-mode";
import { SelectionType } from "../model/map_mode/selection-type";
import type { CardPresetConfig } from "../types/types";
import type { HomeAssistantFixed } from "../types/fixes";
import type { XiaomiVacuumMapCard } from "../xiaomi-vacuum-map-card";
import { getCameraReportedMapId } from "./map-view";

const modeKeys = new WeakMap<MapMode, string>();

/**
 * What a run's ids mean is decided by the mode's selection type and service call, so those make up
 * its identity; the name and icon do not.
 */
export function getRoomRunModeKey(mode: MapMode): string {
    let key = modeKeys.get(mode);
    if (key === undefined) {
        key = roomRunModeKey([mode.selectionType, mode.idType, mode.serviceCallSchema.config]);
        modeKeys.set(mode, key);
    }
    return key;
}

/**
 * The map the current preset shows: its source (camera entity, else image URL), and the map id the
 * camera reports, if any. Only the source is configuration; presets and cards showing the same
 * camera show the same map, so they share its run, and a camera that switches between the maps of
 * a multi-map vacuum tells them apart by its map id attribute.
 */
function getShownMap(card: XiaomiVacuumMapCard): { map: string; mapId: string | undefined } {
    const source = card._getCurrentPreset()?.map_source;
    const camera = source?.camera;
    return {
        map: roomRunModeKey(camera ? ["camera", camera] : ["image", source?.image ?? ""]),
        mapId: camera ? getCameraReportedMapId(card._hass?.states[camera]?.attributes) : undefined,
    };
}

/**
 * The run in progress for the current vacuum, if it belongs to the map and mode shown: a room run in
 * its ROOM mode, a zone run (one with `zones`) in its zone mode.
 */
function getShownRun(card: XiaomiVacuumMapCard): ActiveRoomRun | undefined {
    const run = card.activeRoomRun;
    const mode = card._getCurrentMode();
    if (!run || !mode) return undefined;
    if (run.zones !== undefined) {
        // Zone runs always carry their mode: they were never stored without one.
        if (!mode.isManualRectangleSelection() || run.mode !== getRoomRunModeKey(mode)) return undefined;
    } else {
        if (mode.selectionType !== SelectionType.ROOM) return undefined;
        if (run.mode !== undefined && run.mode !== getRoomRunModeKey(mode)) return undefined;
    }
    if (run.entity !== card._getCurrentPreset()?.entity) return undefined;
    const { map, mapId } = getShownMap(card);
    return isActiveRoomRunOnMap(run, map, mapId) ? run : undefined;
}

/** The room run in progress for the current vacuum, while its ROOM mode is shown. */
function getShownRoomRun(card: XiaomiVacuumMapCard): ActiveRoomRun | undefined {
    const run = getShownRun(card);
    return run?.zones === undefined ? run : undefined;
}

/** The zones of the run in progress for the current vacuum, while its zone mode is shown. */
export function getActiveRunZones(card: XiaomiVacuumMapCard): ActiveRunZone[] {
    return getShownRun(card)?.zones ?? [];
}

/** True while a new zone is refused because the vacuum is working through the shown zone run. */
export function isActiveZoneRunShownLocked(card: XiaomiVacuumMapCard): boolean {
    const run = getShownRun(card);
    if (run?.zones === undefined) return false;
    return isActiveRoomRunLocked(run, card._hass?.states[run.entity]?.state);
}

/** The order of the run in progress for the current vacuum, while its ROOM mode is shown. */
export function getActiveRoomOrder(card: XiaomiVacuumMapCard): string[] {
    return getShownRoomRun(card)?.roomIds ?? [];
}

/** True while room taps are refused because the vacuum is working through the shown run. */
export function isActiveRoomRunShownLocked(card: XiaomiVacuumMapCard): boolean {
    const run = getShownRoomRun(card);
    return isActiveRoomRunLocked(run, run ? card._hass?.states[run.entity]?.state : undefined);
}

/** Forgets the run on the map (room or zone), when the user starts a new selection instead. */
export function dismissActiveRoomRun(card: XiaomiVacuumMapCard): void {
    const run = getShownRun(card);
    if (!run) return;
    card.activeRoomRun = undefined;
    clearActiveRoomRunIf(run.entity, run);
    card.requestUpdate();
}

/**
 * The run a room service call is about to start, taken just before the call is sent: its start
 * time, and the vacuum's state and `last_changed` as shown then. A fast integration can report
 * `cleaning` before Home Assistant answers the call, so a baseline taken after the answer would
 * mistake the real start for the state shown at Start.
 */
export function prepareActiveRoomRun(
    card: XiaomiVacuumMapCard,
    entity: string,
    roomIds: string[],
    mode: MapMode,
    zones?: ActiveRunZone[],
): ActiveRoomRun {
    const stateObj = card._hass?.states[entity];
    const { map, mapId } = getShownMap(card);
    return {
        entity,
        roomIds,
        ...(zones !== undefined ? { zones } : {}),
        startedAt: Date.now(),
        seenActive: false,
        mode: getRoomRunModeKey(mode),
        map,
        ...(mapId !== undefined ? { mapId } : {}),
        reportedState: stateObj?.state,
        reportedChangedAt: stateObj?.last_changed,
    };
}

/**
 * Stores a run once Home Assistant accepted its service call, so every card and tab shows it. A
 * call that fails stores nothing; the selection was never cleared (see `runSelection`).
 */
export function startActiveRoomRun(card: XiaomiVacuumMapCard, run: ActiveRoomRun): void {
    saveActiveRoomRun(run.entity, run);
    advanceCardActiveRun(card);
}

/**
 * The hass object the icons' conditions read. While a started run is not yet reported (a polling
 * integration lags ~30 s), the vacuum reads as the state it is about to report, so the play icon
 * does not offer `vacuum.start`, a full clean, for a job that is already starting. The same holds
 * while the run button's call is still in flight. Tiles keep
 * showing the real state.
 */
export function getIconHass(card: XiaomiVacuumMapCard, preset: CardPresetConfig): HomeAssistantFixed {
    const stateObj = card.hass?.states[preset.entity];
    if (!stateObj) return card.hass;
    // While the run button's call waits for Home Assistant's answer nothing is stored yet, but the
    // start is just as pending: a slow integration answers only after the device replied.
    const pending: ActiveRoomRun | undefined = card.serviceCallInFlight
        ? { entity: preset.entity, roomIds: [], startedAt: Date.now(), seenActive: false }
        : card.activeRoomRun;
    if (!pending || pending.entity !== preset.entity) return card.hass;
    const expected = expectedVacuumState(pending, stateObj.state, stateObj.last_changed);
    if (expected === undefined || expected === stateObj.state) return card.hass;
    return { ...card.hass, states: { ...card.hass.states, [preset.entity]: { ...stateObj, state: expected } } };
}

function clearTimer(card: XiaomiVacuumMapCard): void {
    if (card.activeRoomRunTimer !== undefined) window.clearTimeout(card.activeRoomRunTimer);
    card.activeRoomRunTimer = undefined;
}

/**
 * Reads the stored run for the current vacuum and advances it with the vacuum's state, so the
 * badges disappear once the vacuum is done. Called on every hass update, on (re)attach, and when
 * the run's next deadline passes.
 *
 * The stored run is the source of truth and is read every time: a card that kept its own copy
 * showed a stale run next to another card's new one, and saving the stale copy deleted the new run.
 *
 * With `advance` false the stored run is only shown, not advanced or saved. Changes made by another
 * card or tab are handled that way: two cards briefly holding different states would otherwise keep
 * overwriting each other's progress through the change event.
 */
export function advanceCardActiveRun(card: XiaomiVacuumMapCard, advance = true): void {
    const entity = card._getCurrentPreset()?.entity;
    if (!entity || !card.config) return;
    const previous = card.activeRoomRun;
    const stored = loadActiveRoomRun(entity);
    const stateObj = card._hass?.states[entity];
    const next = advance ? advanceActiveRoomRun(stored, stateObj?.state, Date.now(), stateObj?.last_changed) : stored;
    if (next !== stored) saveActiveRoomRun(entity, next);
    card.activeRoomRun = next;
    clearTimer(card);
    if (next && card.connected) {
        // A quiet Home Assistant sends no further update, so the card re-checks the run on time.
        const delay = Math.max(0, nextActiveRoomRunDeadline(next) - Date.now());
        card.activeRoomRunTimer = window.setTimeout(
            () => {
                card.activeRoomRunTimer = undefined;
                if (card.connected) advanceCardActiveRun(card);
            },
            Math.min(delay, 2 ** 31 - 1),
        );
    }
    if (JSON.stringify(previous ?? null) !== JSON.stringify(next ?? null)) card.requestUpdate();
}

/** Handles `ACTIVE_ROOM_RUN_CHANGED_EVENT` from another card on the page. */
export function handleActiveRoomRunChanged(card: XiaomiVacuumMapCard, event: Event): void {
    const entity = (event as CustomEvent<{ entity?: string }>).detail?.entity;
    if (entity === undefined || entity === card._getCurrentPreset()?.entity) advanceCardActiveRun(card, false);
}

/** Handles the `storage` event: another tab stored or removed a run. */
export function handleActiveRoomRunStorage(card: XiaomiVacuumMapCard, event: StorageEvent): void {
    if (event.key === null || event.key === ACTIVE_ROOM_RUN_STORE_KEY) advanceCardActiveRun(card, false);
}

/** Starts following runs: listeners for other cards and tabs, and the current stored run. */
export function connectActiveRun(card: XiaomiVacuumMapCard): void {
    window.addEventListener(ACTIVE_ROOM_RUN_CHANGED_EVENT, card._handleActiveRoomRunChanged);
    window.addEventListener("storage", card._handleActiveRoomRunStorage);
    if (card.config && card._hass) advanceCardActiveRun(card);
}

export function disconnectActiveRun(card: XiaomiVacuumMapCard): void {
    window.removeEventListener(ACTIVE_ROOM_RUN_CHANGED_EVENT, card._handleActiveRoomRunChanged);
    window.removeEventListener("storage", card._handleActiveRoomRunStorage);
    clearTimer(card);
}
