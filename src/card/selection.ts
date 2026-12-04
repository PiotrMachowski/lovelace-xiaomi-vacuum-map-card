/* eslint-disable @typescript-eslint/no-explicit-any */
import { svg, SVGTemplateResult } from "lit";
import { forwardHaptic } from "custom-card-helpers";
import type {
    LabelConfig,
    PredefinedPointConfig,
    RoomConfig,
    RoomLabelOffsetConfig,
    RoomOutlinesMode,
} from "../types/types";
import { PredefinedZoneConfig, VariablesStorage } from "../types/types";
import { EVENT_SELECTION_CHANGED } from "../const";
import { ManualRectangle } from "../model/map_objects/manual-rectangle";
import { Context } from "../model/map_objects/context";
import { PredefinedPoint } from "../model/map_objects/predefined-point";
import { PredefinedMultiRectangle } from "../model/map_objects/predefined-multi-rectangle";
import { Room } from "../model/map_objects/room";
import { MapMode } from "../model/map_mode/map-mode";
import { SelectionType } from "../model/map_mode/selection-type";
import { RepeatsType } from "../model/map_mode/repeats-type";
import { MapObject } from "../model/map_objects/map-object";
import type { XiaomiVacuumMapCard } from "../xiaomi-vacuum-map-card";
import { calculateBasicScale } from "./map-view";
import { dismissActiveRoomRun, getActiveRunZones, isActiveZoneRunShownLocked } from "./active-run";
import { getActiveRoomOrder, isActiveRoomRunShownLocked } from "./active-run";
import { isAreaId } from "../model/room-config";
import { configuredRoomIds, getAreas, getLiveRoomIds, isRoomIdSendable, modeTargetsAreas } from "./rooms";
import { areaOutlinesKey, buildAreaRooms } from "./area-mapping";
import { getRoomsConfig } from "./rooms";
import { getStaleRoomIds } from "./rooms";
import { captureSelection, restoreSelection, SelectionSnapshot } from "../model/selection-rebuild";
import { getWatchedEntitiesForMapMode } from "../utils";
import { isCameraRoomsKnown, isEntitySourceKnown } from "../model/source-availability";
import { callServiceForReason, runSelection } from "./run";
import {
    ACTION_REFUSAL_MS,
    MAP_PLACE,
    reportFailure,
    selectionChangedFeedback,
    showActionFeedback,
} from "./action-feedback";
import { beginActivity, unavailableTitle } from "./control-activity";

export function createContext(card: XiaomiVacuumMapCard): Context {
    return new Context(
        () => card.mapScale,
        () => card.realScale,
        event => card._getMousePosition(event),
        () => card.requestUpdate(),
        () => selectionChanged(card),
        () => card.coordinatesConverter,
        () => card.selectedManualRectangles,
        () => card.selectedPredefinedRectangles,
        () => card.selectedRooms,
        () => card.selectedPredefinedPoints,
        () => card._getCurrentMode()?.coordinatesRounding ?? false,
        () => card._getCurrentMode()?.coordinatesToMetersDivider ?? 1,
        () => card._getCurrentMode()?.maxSelections ?? 0,
        property => card._getCssProperty(property),
        () => runImmediately(card),
        string => card._localize(string),
        // A missing entity reads as unavailable instead of throwing: its toggle is refused.
        entity => card._hass.states[entity]?.state ?? "unavailable",
        entity => toggleStateEntity(card, entity),
        () => getActiveRoomOrder(card),
        () => isActiveRoomRunShownLocked(card),
        () => dismissActiveRoomRun(card),
        () => card._getCurrentMode()?.showsRoomOrder() ?? false,
        () => card.roomPillPalette,
        roomId => {
            // No metadata is "unknown", not "every room is gone": the configured rooms stay the
            // documented fallback. A Home Assistant area id is live while the area exists (#120).
            return isRoomIdSendable(card, roomId);
        },
        () => card.mapRotation,
        () => card._getCurrentPreset()?.map_source?.room_labels !== false,
        () => resolveRoomOutlinesMode(card._getCurrentPreset()?.map_source?.room_outlines),
    );
}

function resolveRoomOutlinesMode(value: RoomOutlinesMode | undefined): RoomOutlinesMode {
    if (value === false || value === "selected" || value === "never") return value;
    return true;
}

/**
 * Drops every selectable object and the selections that refer to them. Called when they are about to
 * be rebuilt for a new mode.
 */
function clearSelectionObjects(card: XiaomiVacuumMapCard): void {
    card.selectedPredefinedRectangles = [];
    card.selectedRooms = [];
    card.selectedPredefinedPoints = [];
    card.selectablePredefinedRectangles = [];
    card.selectableRooms = [];
    card.unavailableRooms = [];
    card.selectablePredefinedPoints = [];
}

/**
 * Drops everything built for the preset being left, because a preset switch starts a fresh
 * selection anyway. The render between the switch and the rebuild of the new preset's objects must
 * not show the old preset's rooms, zones or points on the new preset's map.
 */
export function clearPresetSelection(card: XiaomiVacuumMapCard): void {
    card.selectedManualRectangles = [];
    card.selectedManualPoint = undefined;
    card.selectedManualPath.clear();
    clearSelectionObjects(card);
    // A selection held while the preset being left had no room metadata belongs to that preset. A
    // rebuild before the new preset's icons and tiles load would otherwise restore it there, and
    // multi-floor maps reuse room ids, so it would select (and send) a room the user never tapped.
    card.heldSelection = undefined;
}

/**
 * Drops the rooms built for a camera the card no longer shows. Only the rooms: a manual shape does
 * not refer to the camera's metadata and survives a re-set of the same preset.
 */
export function clearRoomSelection(card: XiaomiVacuumMapCard): void {
    card.selectedRooms = [];
    card.selectableRooms = [];
    card.unavailableRooms = [];
    // A room selection held while the old camera was unavailable names ids of that camera's map; on
    // another camera the same ids are other rooms, so it must not be restored there.
    if (card.heldSelection?.selectionType === SelectionType.ROOM) card.heldSelection = undefined;
}

/**
 * Shows the mode at `newModeIndex` and builds its selectable objects.
 *
 * Without `keep` the selection starts fresh (a mode switch, the clear action, a run with
 * `clean_selection_on_start`): manual shapes are removed and predefined objects take their
 * `default_state` or `state_entity` state. With `keep` (a rebuild, see `rebuildSelection`) the
 * user's selection survives: manual shapes stay, predefined objects that still exist keep their
 * selection and its order, and only objects that disappeared leave it.
 */
export function setCurrentMode(
    card: XiaomiVacuumMapCard,
    newModeIndex: number,
    manual = true,
    keep?: SelectionSnapshot,
): void {
    const newMode = card.modes[newModeIndex];
    const snapshot = keep && keep.selectionType === newMode?.selectionType ? keep : undefined;
    // The rooms the user had selected before a rebuild, in click order. A selected room the camera no
    // longer reports is kept aside (ROOM branch) instead of vanishing silently.
    const previousSelectedRooms =
        snapshot && newMode?.selectionType === SelectionType.ROOM
            ? [...card.selectedRooms, ...card.unavailableRooms].filter(room => room.selected)
            : [];
    // The camera's rooms metadata was seen when the rooms of this build were created. A camera
    // change starts a new map: rooms of the old camera must not be carried onto it.
    const cameraRoomsSeenBefore = card.roomMetadataSeen;
    let held: SelectionSnapshot | undefined;
    const maxSelections = newMode?.maxSelections;
    if (!snapshot) {
        card.selectedManualRectangles = [];
        card.selectedManualPoint = undefined;
        card.selectedManualPath.clear();
        // A fresh zone selection starts with one zone on the map (see `placeDefaultRectangle`).
        card.defaultRectanglePending = !!newMode?.isManualRectangleSelection();
    }
    clearSelectionObjects(card);

    switch (newMode?.selectionType) {
        case SelectionType.PREDEFINED_RECTANGLE:
            const zonesFromEntities = PredefinedMultiRectangle.getFromEntities(newMode, card.hass, () =>
                createContext(card),
            );
            const manualZones = newMode.predefinedSelections
                .map(ps => ps as PredefinedZoneConfig)
                .filter(pzc => typeof pzc.zones !== "string")
                .map(pzc => new PredefinedMultiRectangle(pzc, createContext(card)));
            card.selectablePredefinedRectangles = zonesFromEntities.concat(manualZones);
            ({ selected: card.selectedPredefinedRectangles, held } = restoreSelection(
                card.selectablePredefinedRectangles,
                snapshot,
                { maxSelections, sourceUnknown: isEntitySourceUnknown(card, newMode, "zones") },
            ));
            break;
        case SelectionType.ROOM:
            const configuredRooms = newMode.predefinedSelections.map(ps => ps as RoomConfig);
            // A mode that cleans Home Assistant areas (#120) shows its configured rooms only: the
            // camera's rooms and their detected outlines are named by segment ids, which its
            // service would not take.
            const sendsAreaIds = modeTargetsAreas(card, newMode);
            // Its rooms are the areas instead, each drawn from the camera rooms Home Assistant's area
            // mapping assigns it, where the vacuum's integration has a confirmed join (option 5).
            const areaRooms = sendsAreaIds
                ? new Map(buildAreaRooms(card, newMode).map(room => [String(room.config.id), room]))
                : undefined;
            const extractedRooms = sendsAreaIds ? undefined : getRoomsConfig(card)?.rooms;
            const staleRoomIds = new Set(getStaleRoomIds(card, newMode));
            const configuredRoomsById = new Map(configuredRooms.map(room => [String(room.id), room]));
            // A configured id the camera no longer reports is still drawn, from its configured
            // (now wrong) outline, so the warning has something to point at. It is marked stale
            // and cannot be selected; `_getSelection` is the second guard for a selection that
            // predates a re-map.
            const staleRooms = [...staleRoomIds]
                .map(id => configuredRoomsById.get(id))
                .filter((room): room is RoomConfig => room !== undefined);
            // A configured id the camera does report, but with an entry the card cannot use (null,
            // no numeric geometry), is a live room without metadata geometry: it keeps its
            // configured outline instead of vanishing.
            const extractedIds = new Set((extractedRooms ?? []).map(room => String(room.id)));
            const unmappedRooms = configuredRooms.filter(
                room =>
                    room?.id !== undefined && !extractedIds.has(String(room.id)) && !staleRoomIds.has(String(room.id)),
            );
            const roomConfigs = areaRooms
                ? [
                      ...[...areaRooms.values()]
                          .map(room => room.config)
                          .filter(room => !staleRoomIds.has(String(room.id))),
                      ...staleRooms,
                  ]
                : extractedRooms?.length
                  ? [...extractedRooms, ...unmappedRooms, ...staleRooms]
                  : configuredRooms;
            const detectedRegions = new Map(
                ((!sendsAreaIds && card.roomColorDetection?.regions) || []).map(region => [region.id, region]),
            );
            card.selectableRooms = roomConfigs.map(room => {
                const configured = configuredRoomsById.get(String(room.id));
                const stale = staleRoomIds.has(String(room.id));
                // A deleted area keeps nothing of the rooms it was mapped to.
                const areaRoom = stale ? undefined : areaRooms?.get(String(room.id));
                const drawnArea = (areaRoom?.segments.length ?? 0) > 0;
                const region = areaRoom
                    ? areaRoom.imageOutline && { outline: areaRoom.imageOutline }
                    : detectedRegions.get(String(room.id));
                const center = room.label ? [room.label.x, room.label.y] : undefined;
                const nudge = newMode.roomLabelOffsets[String(room.id)];
                const mapNudge = nudge?.unit === "map";
                // A pinned icon stays at its configured point whatever places the room (#136).
                const pinnedIcon = configured?.icon?.pinned === true ? configured.icon : undefined;
                // An area drawn from camera rooms has its icon placed by `buildAreaRooms`.
                const icon = pinnedIcon
                    ? { ...pinnedIcon }
                    : drawnArea
                      ? room.icon
                      : configured?.icon
                        ? {
                              ...configured.icon,
                              x: center?.[0] ?? configured.icon.x,
                              y: center?.[1] ?? configured.icon.y,
                          }
                        : undefined;
                // An area room's label is placed by `buildAreaRooms` already. A detected room's label
                // sits on the detected centre: a configured label point and offset belong to the
                // configured outline, so they are dropped.
                const placedLabel =
                    region && room.label && !areaRoom
                        ? { ...room.label, offset_x: 0, offset_y: 0 }
                        : (room.label ?? configured?.label);
                const label = pinnedIcon
                    ? labelAtPinnedIcon(placedLabel, pinnedIcon, {
                          placed: room !== configured,
                          configuredLabel: drawnArea && configured?.label !== undefined,
                      })
                    : placedLabel;
                const config: RoomConfig = {
                    ...configured,
                    ...room,
                    icon,
                    // `room_names` changes or hides the name it shows (#133), and
                    // `room_label_offsets` nudges it on top of that (#126).
                    label: nudgeLabel(
                        nameLabel(label, newMode.roomNameOverride(room.id), { icon, outline: room.outline }),
                        mapNudge ? undefined : nudge,
                    ),
                    variables: configured?.variables,
                    default_state: configured?.default_state,
                    state_entity: configured?.state_entity,
                };
                const segments = areaRoom?.segments ?? [];
                return new Room(config, createContext(card), {
                    imageOutline: region?.outline,
                    stale,
                    segments,
                    labelImageOffset: mapNudge ? [nudge.offset_x ?? 0, nudge.offset_y ?? 0] : undefined,
                    // In an area mode only an area drawn from camera rooms is hit-tested by the card;
                    // an icon-only area or one with its own outline keeps its own click targets.
                    cardHitTest: card.roomColorDetection !== undefined && (!sendsAreaIds || segments.length > 0),
                });
            });
            // A rebuild keeps the click order of the rooms that still exist: the order is the
            // cleaning order sent to the platform, and the rebuilt list is in room-id order.
            ({ selected: card.selectedRooms, held } = restoreSelection(card.selectableRooms, snapshot, {
                maxSelections,
                sourceUnknown: isRoomMetadataUnknown(card),
            }));
            // A room picked from the camera metadata whose id the camera no longer reports cannot
            // reach a service call, but dropping it silently leaves a card that looks ready and
            // sends nothing. Keep it aside while the selection would otherwise be empty: it is
            // drawn stale (outside the selection machinery, which must not see it as an object it
            // can restore) and the card's warning names it, so the refused run is reported.
            // An area that left a mode built from the area mapping (another floor, re-mapped) is still
            // a sendable id but no longer on this map: it leaves the selection like any room that
            // is no longer offered, and is not kept aside as unsendable.
            if (cameraRoomsSeenBefore && !isRoomMetadataUnknown(card) && card.selectedRooms.length === 0) {
                const presentKeys = new Set(card.selectableRooms.map(room => room.selectionKey()));
                card.unavailableRooms = previousSelectedRooms.filter(room => {
                    if (presentKeys.has(room.selectionKey())) return false;
                    if (sendsAreaIds && isRoomIdSendable(card, room.selectionKey())) return false;
                    presentKeys.add(room.selectionKey());
                    return true;
                });
            }
            break;
        case SelectionType.PREDEFINED_POINT:
            const pointsFromEntities = PredefinedPoint.getFromEntities(newMode, card.hass, () => createContext(card));
            const manualPoints = newMode.predefinedSelections
                .map(ps => ps as PredefinedPointConfig)
                .filter(ppc => typeof ppc.position !== "string")
                .map(ppc => new PredefinedPoint(ppc, createContext(card)));
            card.selectablePredefinedPoints = pointsFromEntities.concat(manualPoints);
            // A tap selects one point at a time, so a rebuild never keeps more than one either.
            ({ selected: card.selectedPredefinedPoints, held } = restoreSelection(
                card.selectablePredefinedPoints,
                snapshot,
                { maxSelections: 1, sourceUnknown: isEntitySourceUnknown(card, newMode, "position") },
            ));
            break;
    }
    // Every entity a selectable object is built from: a `state_entity` and the source of
    // entity-backed zones and points. A change of any of them rebuilds the mode.
    card.entitiesToManuallyUpdate = newMode ? [...getWatchedEntitiesForMapMode(newMode)] : [];
    card.heldSelection = held;
    card.builtRoomIdsKey = getLiveRoomIdsKey(card, newMode);
    if (card.builtRoomIdsKey !== undefined) card.roomMetadataSeen = true;
    if (card.selectedMode !== newModeIndex && manual) forwardHaptic("selection");
    card.selectedMode = newModeIndex;
    placeDefaultRectangle(card);
    selectionChanged(card);
    // The selected objects were replaced; without this the map keeps drawing the old ones until
    // an unrelated update arrives.
    card.requestUpdate();
}

/** The current selection, so a rebuild can keep it. Undefined when no mode is shown. */
export function captureCurrentSelection(card: XiaomiVacuumMapCard): SelectionSnapshot | undefined {
    const mode = card._getCurrentMode();
    if (!mode) return undefined;
    switch (mode.selectionType) {
        case SelectionType.PREDEFINED_RECTANGLE:
            return captureSelection(
                mode.selectionType,
                card.selectablePredefinedRectangles,
                card.selectedPredefinedRectangles,
                card.heldSelection,
            );
        case SelectionType.ROOM: {
            // A kept unavailable room is still the user's selection (see `unavailableRooms`): put it
            // in the snapshot too, so when its id comes back within the same camera the rebuild
            // restores it in the place it had instead of silently dropping it.
            const rooms = [...card.selectableRooms, ...card.unavailableRooms];
            const selectedRooms = [...card.selectedRooms, ...card.unavailableRooms.filter(room => room.selected)];
            return captureSelection(mode.selectionType, rooms, selectedRooms, card.heldSelection);
        }
        case SelectionType.PREDEFINED_POINT:
            return captureSelection(
                mode.selectionType,
                card.selectablePredefinedPoints,
                card.selectedPredefinedPoints,
                card.heldSelection,
            );
        default:
            return { selectionType: mode.selectionType, selectedKeys: [], known: new Map() };
    }
}

/**
 * Rebuilds the current mode's selectable objects from the current hass and config, keeping the
 * user's selection. Used for every rebuild the user did not ask for: an entity behind a selection
 * changed, the camera's rooms or colours changed.
 */
export function rebuildSelection(card: XiaomiVacuumMapCard): void {
    setCurrentMode(card, card.selectedMode, false, captureCurrentSelection(card));
}

/**
 * The camera's room metadata is unknown (see `isCameraRoomsKnown`): selected rooms are then held
 * until the metadata returns (FORK.md, stale room selections: missing metadata means "unknown").
 */
function isRoomMetadataUnknown(card: XiaomiVacuumMapCard): boolean {
    const camera = card.hass?.states[card.currentPreset?.map_source?.camera ?? ""];
    return !isCameraRoomsKnown(camera, card.roomMetadataSeen);
}

/** An entity that lists this mode's zones or points is unknown (see `isEntitySourceKnown`). */
function isEntitySourceUnknown(card: XiaomiVacuumMapCard, mode: MapMode, field: "zones" | "position"): boolean {
    return mode.predefinedSelections
        .map(selection => (selection as unknown as Record<string, unknown>)[field])
        .filter((source): source is string => typeof source === "string")
        .some(source => !isEntitySourceKnown(card.hass?.states, source));
}

/**
 * The live camera room ids as one comparable value, with the mode's configured ids that are Home
 * Assistant areas (#120): a deleted area must rebuild the rooms like a vanished segment.
 * Undefined without camera metadata.
 */
function getLiveRoomIdsKey(card: XiaomiVacuumMapCard, mode: MapMode | undefined): string | undefined {
    if (!card.hass || !card.currentPreset) return undefined;
    const ids = getLiveRoomIds(card);
    if (!ids) return undefined;
    const areas = getAreas(card);
    const areaIds =
        mode?.selectionType === SelectionType.ROOM
            ? configuredRoomIds(mode)
                  .map(String)
                  .filter(id => isAreaId(id, areas))
            : [];
    // The outlines an area mode was drawn from: a re-mapped area or another floor redraws it.
    const outlines = mode && modeTargetsAreas(card, mode) ? areaOutlinesKey(card) : undefined;
    return JSON.stringify([[...ids].sort(), areaIds.sort(), outlines ?? null]);
}

/**
 * Called after every card update. Rebuilds the current mode, keeping the selection, when an entity
 * a selectable object is built from changed (`entitiesChanged`) or, in a ROOM mode, when the
 * camera's room ids changed. Colour detection also rebuilds the rooms on a camera refresh, but it
 * is unavailable without a canvas or calibration; a room that left the metadata must still leave
 * the selection and its badge, and a new room must appear.
 */
export function updateSelectables(card: XiaomiVacuumMapCard, entitiesChanged: boolean): void {
    const roomsChanged =
        card._getCurrentMode()?.selectionType === SelectionType.ROOM &&
        getLiveRoomIdsKey(card, card._getCurrentMode()) !== card.builtRoomIdsKey;
    if (entitiesChanged || roomsChanged) rebuildSelection(card);
}

/**
 * The selected rooms that may be sent. The configured-id audit cannot see a room that was
 * picked from the detected metadata in a template-only mode. Its `stale` flag was captured when
 * the room was built, so the id is also checked against the live metadata here; otherwise a
 * selection held across an id shift would still be sent. A Home Assistant area id is usable while
 * the area exists (#120). Undefined metadata means the camera
 * reports no rooms, where the configured fallback must keep working.
 */
export function getUsableSelectedRooms(card: XiaomiVacuumMapCard, mode: MapMode): Room[] {
    const staleRoomIds = new Set(getStaleRoomIds(card, mode));
    return card.selectedRooms.filter(room => {
        const id = String(room.toVacuum());
        return !room.stale && !staleRoomIds.has(id) && isRoomIdSendable(card, id);
    });
}

export function getSelection(
    card: XiaomiVacuumMapCard,
    mode: MapMode | undefined,
): { selection: unknown[]; variables: VariablesStorage } {
    if (!mode) {
        return { selection: [], variables: {} };
    }
    const repeats = mode.repeatsType === RepeatsType.INTERNAL ? card.repeats : null;
    let selection: unknown[] = [];
    let variables: VariablesStorage = {};
    const variablesExtractor = (mos: Array<MapObject | undefined>): VariablesStorage => ({
        ...(mos[0]?.variables ?? {}),
        variables: mos.map(r => r?.variables ?? {}),
    });
    switch (mode.selectionType) {
        case SelectionType.MANUAL_RECTANGLE:
        case SelectionType.MANUAL_ROTATABLE_RECTANGLE:
            selection = card.selectedManualRectangles.map(r => r.toVacuum(repeats));
            variables = variablesExtractor(card.selectedManualRectangles);
            break;
        case SelectionType.PREDEFINED_RECTANGLE:
            selection = card.selectedPredefinedRectangles
                .map(r => r.toVacuum(repeats))
                .reduce((a, v) => a.concat(v), [] as unknown[]);
            variables = card.selectedPredefinedRectangles[0]?.variables ?? {};
            variables = variablesExtractor(card.selectedPredefinedRectangles);
            break;
        case SelectionType.ROOM:
            const usableRooms = getUsableSelectedRooms(card, mode);
            // `getRoomSelection` also applies REPEAT, so it returns before the generic step below.
            return {
                selection: mode.getRoomSelection(
                    usableRooms.map(r => r.toVacuum()),
                    card.repeats,
                ),
                variables: variablesExtractor(usableRooms),
            };
        case SelectionType.MANUAL_PATH:
            selection = card.selectedManualPath.toVacuum(repeats);
            variables = card.selectedManualPath.variables ?? {};
            variables = variablesExtractor([card.selectedManualPath]);
            break;
        case SelectionType.MANUAL_POINT:
            selection = card.selectedManualPoint?.toVacuum(repeats) ?? [];
            variables = variablesExtractor([card.selectedManualPoint]);
            break;
        case SelectionType.PREDEFINED_POINT:
            selection = card.selectedPredefinedPoints
                .map(p => p.toVacuum(repeats))
                .reduce((a, v) => a.concat(v), [] as unknown[]);
            variables = variablesExtractor(card.selectedPredefinedPoints);
            break;
    }
    return { selection: mode.repeatSelection(selection, card.repeats), variables };
}

/**
 * Toggles a selection's `state_entity` (the object's selection lives in it). Returns false, with
 * nothing sent, when the entity is unavailable or gone: Home Assistant would skip the toggle, so the
 * object must not flip; the map's pill says nothing changed. Otherwise the object flips at the tap,
 * the map's pill spins past the busy delay with no success mark (the flip already shows it), and a
 * failure gives the selection back to the entity's state and says why.
 */
export function toggleStateEntity(card: XiaomiVacuumMapCard, entity: string): boolean {
    const state = card._hass?.states?.[entity];
    if (!state || state.state === "unavailable") {
        showActionFeedback(card, MAP_PLACE, {
            tone: "neutral",
            icon: "mdi:information-outline",
            title: unavailableTitle(card, entity),
            duration: ACTION_REFUSAL_MS,
        });
        return false;
    }
    const activity = beginActivity(card, MAP_PLACE, { variant: "toggle" });
    void callServiceForReason(card, "homeassistant", "toggle", { entity_id: entity }).then(failure => {
        if (failure === undefined) {
            activity.accepted();
            return;
        }
        activity.failed();
        rebuildSelection(card);
        reportFailure(card, { place: MAP_PLACE, title: card._localize("feedback.toggle_failed") }, failure);
    });
    return true;
}

export async function runImmediately(card: XiaomiVacuumMapCard): Promise<boolean> {
    if (card._getCurrentMode()?.runImmediately ?? false) {
        await runSelection(card, false);
        return true;
    }
    return false;
}

/**
 * A kept unavailable room reports a selection that would send nothing (FORK.md, stale ROOM
 * selections). Once the selection holds a room a run would send, that report is over: drop it, or
 * its stale marker would stay red for the life of the card after the user picks a live room. Runs on
 * every selection change, including a room tap, so it goes at once.
 */
function dropKeptUnavailableRooms(card: XiaomiVacuumMapCard): void {
    if (card.unavailableRooms.length === 0) return;
    const mode = card._getCurrentMode();
    if (mode?.selectionType !== SelectionType.ROOM || getUsableSelectedRooms(card, mode).length > 0) {
        card.unavailableRooms = [];
        card.requestUpdate();
    }
}

export function selectionChanged(card: XiaomiVacuumMapCard): void {
    dropKeptUnavailableRooms(card);
    selectionChangedFeedback(card);
    const currentMode = card._getCurrentMode();
    const { selection } = card._getSelection(currentMode);

    if (card.isInEditor) {
        const event = new Event(EVENT_SELECTION_CHANGED);
        (event as any).selection = selection ?? "[]";
        window.dispatchEvent(event);
    }
}

export function drawSelection(card: XiaomiVacuumMapCard): SVGTemplateResult | null {
    switch (card._getCurrentMode()?.selectionType) {
        case SelectionType.MANUAL_RECTANGLE:
        case SelectionType.MANUAL_ROTATABLE_RECTANGLE:
            return svg`${renderActiveRunZones(card)}${card.selectedManualRectangles.map(r => r.render())}`;
        case SelectionType.PREDEFINED_RECTANGLE:
            return svg`${card.selectablePredefinedRectangles.map(r => r.render())}`;
        case SelectionType.ROOM:
            // A selected room whose id left the camera metadata is drawn too: it is the warning
            // that the run would send nothing (see `getUnsendableRoomIds`).
            // Every outline first, then every icon, label and stale marker above them, so no room's
            // border crosses a label that reaches over it.
            return svg`${[...card.selectableRooms, ...card.unavailableRooms].map(r => r.render())}${[
                ...card.selectableRooms,
                ...card.unavailableRooms,
            ].map(r => r.renderLabels())}`;
        case SelectionType.MANUAL_PATH:
            return svg`${card.selectedManualPath?.render()}`;
        case SelectionType.MANUAL_POINT:
            return svg`${card.selectedManualPoint?.render()}`;
        case SelectionType.PREDEFINED_POINT:
            return svg`${card.selectablePredefinedPoints.map(p => p.render())}`;
        default:
            return null;
    }
}

/**
 * The zones of the started run in the zone mode shown, drawn without handles or controls. A run
 * clears the selection it sent, so these are all the map shows until the vacuum is done or the user
 * starts a new zone (see `addRectangle`).
 */
function renderActiveRunZones(card: XiaomiVacuumMapCard): SVGTemplateResult[] {
    // Vacuum coordinates need the calibration; a run restored before it arrives is drawn after.
    if (!card.coordinatesConverter?.calibrated) return [];
    const rotatable = card._getCurrentMode()?.selectionType === SelectionType.MANUAL_ROTATABLE_RECTANGLE;
    return getActiveRunZones(card).map(({ zone, angle }, index) =>
        ManualRectangle.fromVacuum(zone, angle, String(index + 1), createContext(card), rotatable).renderRun(),
    );
}

/**
 * Puts one zone on the map when a zone mode starts a fresh selection, so the user sees what to
 * drag instead of an empty map with a `+` they have to find first (upstream starts empty). The `+`
 * adds further zones. The zone is placed once per fresh selection: a mode or preset switch, the
 * clear action and a run with `clean_selection_on_start` start one; a rebuild keeps the user's
 * zones, and a zone the user deleted stays deleted until the next fresh selection.
 *
 * The zone is sized from the rendered map, so it waits until the image is measured and the
 * calibration is valid; the image load calls this again.
 */
export function placeDefaultRectangle(card: XiaomiVacuumMapCard): void {
    if (!card.defaultRectanglePending) return;
    const mode = card._getCurrentMode();
    if (!mode?.isManualRectangleSelection() || card.selectedManualRectangles.length > 0) {
        card.defaultRectanglePending = false;
        return;
    }
    // A started zone run holds the map: the default zone waits until the run is over or dismissed.
    if (getActiveRunZones(card).length > 0) return;
    if (!card.coordinatesConverter?.calibrated) return;
    calculateBasicScale(card);
    if (!(card.realImageWidth > 0) || !(card.realImageHeight > 0) || !(card.realScale > 0)) return;
    card.defaultRectanglePending = false;
    pushRectangle(card, mode);
    selectionChanged(card);
    card.requestUpdate();
}

export function addRectangle(card: XiaomiVacuumMapCard): void {
    // While the vacuum works through the zone run shown, a new zone is refused, as a room tap is
    // during a room run. Before the start is reported, or while paused, it replaces the run.
    if (isActiveZoneRunShownLocked(card)) {
        forwardHaptic("failure");
        return;
    }
    dismissActiveRoomRun(card);
    const currentMode = card._getCurrentMode();
    calculateBasicScale(card);
    if (!currentMode || card.selectedManualRectangles.length >= currentMode.maxSelections) {
        forwardHaptic("failure");
        return;
    }
    // The user chose their zones; a late image load must not add the default one on top.
    card.defaultRectanglePending = false;
    pushRectangle(card, currentMode);
    selectionChanged(card);
    forwardHaptic("selection");
    card.requestUpdate();
}

/** A new zone a third of the visible map in size, a third of the way in from its top left. */
function pushRectangle(card: XiaomiVacuumMapCard, currentMode: MapMode): void {
    const preset = card._getCurrentPreset();
    const marginTop = preset.map_source.crop?.top ?? 0;
    const marginBottom = preset.map_source.crop?.bottom ?? 0;
    const marginLeft = preset.map_source.crop?.left ?? 0;
    const marginRight = preset.map_source.crop?.right ?? 0;
    const actualHeight = card.realImageHeight * card.realScale - marginTop - marginBottom;
    const actualWidth = card.realImageWidth * card.realScale - marginLeft - marginRight;
    const name = (card.selectedManualRectangles.length + 1).toString();
    const x = (actualWidth / 3 + marginLeft - card.mapX) / card.mapScale;
    const y = (actualHeight / 3 + marginTop - card.mapY) / card.mapScale;
    const width = actualWidth / 3 / card.mapScale;
    const height = actualHeight / 3 / card.mapScale;
    const rotatable = currentMode.selectionType === SelectionType.MANUAL_ROTATABLE_RECTANGLE;
    card.selectedManualRectangles.push(new ManualRectangle(x, y, width, height, name, createContext(card), rotatable));
}

/**
 * A room's label with the name its mode gives it (#133): `null` hides the name - the room shows like
 * a room without one (icon or badge only), and the label point stays where the selected badge goes -
 * a string replaces it, and undefined keeps the room's own name. A room with no label that is given a
 * name gets one where the card would put it: under the icon (as a camera room's), else on the middle
 * of the outline. A room with neither keeps no name. Only a configured room can lack a label: the
 * card labels every camera, detected and area room itself.
 */
function nameLabel(
    label: LabelConfig | undefined,
    name: string | null | undefined,
    place: { icon?: { x: number; y: number }; outline?: number[][] },
): LabelConfig | undefined {
    if (name === undefined) return label;
    if (label) return { ...label, text: name ?? "" };
    if (name === null) return undefined;
    if (place.icon) return { text: name, x: place.icon.x, y: place.icon.y, offset_y: 35 };
    const outline = place.outline ?? [];
    if (outline.length === 0) return undefined;
    const sum = outline.reduce((acc, point) => [acc[0] + point[0], acc[1] + point[1]], [0, 0]);
    return { text: name, x: sum[0] / outline.length, y: sum[1] / outline.length };
}

/**
 * The label of a room whose icon is pinned (#136). A name the card placed itself (from the camera's
 * metadata, a colour detection or an area drawn from the area mapping) follows the icon and sits under
 * it, as under any configured icon. A configured label of an area drawn from the mapping keeps its text
 * and offsets and moves with the icon, as it moves with the icon the card places. A configured room's
 * own label point is honoured already and stays.
 */
function labelAtPinnedIcon(
    label: LabelConfig | undefined,
    icon: { x: number; y: number },
    source: { placed: boolean; configuredLabel: boolean },
): LabelConfig | undefined {
    // A configured room is drawn from its own configuration: nothing was placed.
    if (!label || !source.placed) return label;
    if (source.configuredLabel) return { ...label, x: icon.x, y: icon.y };
    return { text: label.text, x: icon.x, y: icon.y, offset_y: 35 };
}

/**
 * A room label moved by a mode's `room_label_offsets` entry: the nudge is added to the offset the
 * card already gives the label (such as the step under an icon), in screen pixels. Only the label
 * moves; its anchor point, the icon and the outline stay where they are.
 */
function nudgeLabel(label: LabelConfig | undefined, nudge: RoomLabelOffsetConfig | undefined): LabelConfig | undefined {
    if (!label || !nudge) return label;
    return {
        ...label,
        offset_x: (label.offset_x ?? 0) + (nudge.offset_x ?? 0),
        offset_y: (label.offset_y ?? 0) + (nudge.offset_y ?? 0),
    };
}
