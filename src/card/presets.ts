import { forwardHaptic } from "custom-card-helpers";
import type { ReplacedKey } from "../types/types";
import { CalibrationPoint, CardPresetConfig, VariablesStorage } from "../types/types";
import { EMPTY_MAP_MODE } from "../const";
import { areConditionsMet, getWatchedEntities } from "../utils";
import { MapMode } from "../model/map_mode/map-mode";
import { PlatformGenerator } from "../model/generators/platform-generator";
import { CoordinatesConverter } from "../model/map_objects/coordinates-converter";
import { ServiceCallSchema } from "../model/map_mode/service-call-schema";
import { isCameraRoomsKnown } from "../model/source-availability";
import { SelectionType } from "../model/map_mode/selection-type";
import type { XiaomiVacuumMapCard } from "../xiaomi-vacuum-map-card";
import { getConfiguredRotation } from "./map-view";
import { selectionChanged } from "./selection";
import { captureCurrentSelection, clearPresetSelection, clearRoomSelection, setCurrentMode } from "./selection";
import { callServiceForReason } from "./run";
import { PRESET_PLACE, reportFailure } from "./action-feedback";
import { beginActivity, isActivityRunning, unchangedTitle } from "./control-activity";

export function getCalibration(card: XiaomiVacuumMapCard, config: CardPresetConfig): CalibrationPoint[] | undefined {
    if (config.calibration_source?.identity) {
        return [
            { map: { x: 0, y: 0 }, vacuum: { x: 0, y: 0 } },
            { map: { x: 1, y: 0 }, vacuum: { x: 1, y: 0 } },
            { map: { x: 0, y: 1 }, vacuum: { x: 0, y: 1 } },
        ];
    }
    if (
        config.calibration_source?.calibration_points &&
        [3, 4].includes(config.calibration_source.calibration_points.length)
    ) {
        return config.calibration_source.calibration_points;
    }
    if (!card.hass) {
        return undefined;
    }
    if (config.calibration_source?.entity && !config.calibration_source?.attribute) {
        return JSON.parse(card.hass.states[config.calibration_source.entity]?.state);
    }
    if (config.calibration_source?.entity && config.calibration_source?.attribute) {
        return card.hass.states[config.calibration_source.entity]?.attributes[config.calibration_source.attribute];
    }
    if (config.calibration_source?.camera) {
        return card.hass.states[config.map_source?.camera ?? ""]?.attributes["calibration_points"];
    }
    if (config.calibration_source?.platform) {
        return PlatformGenerator.getCalibration(config.calibration_source.platform);
    }
    const platformCalibration = PlatformGenerator.getCalibration(config.vacuum_platform);
    if (platformCalibration) {
        return platformCalibration;
    }
    return undefined;
}

export function getAllPresets(card: XiaomiVacuumMapCard): CardPresetConfig[] {
    return [card.config, ...(card.config.additional_presets ?? [])];
}

export function getAllAvailablePresets(card: XiaomiVacuumMapCard): CardPresetConfig[] {
    const allPresets = getAllPresets(card);
    const available = allPresets.filter(
        p => (p.conditions?.length ?? 0) === 0 || areConditionsMet(p, card.internalVariables, card.hass),
    );
    return available.length === 0 ? [allPresets[0]] : available;
}

export function getPreviousPresetIndex(card: XiaomiVacuumMapCard): number {
    const allPresets = getAllPresets(card);
    const previousPresets = allPresets.filter(
        (p, i) =>
            i < card.presetIndex &&
            ((p.conditions?.length ?? 0) === 0 || areConditionsMet(p, card.internalVariables, card.hass)),
    );
    if (previousPresets.length === 0) return -1;
    return allPresets.indexOf(previousPresets[previousPresets.length - 1]);
}

export function getNextPresetIndex(card: XiaomiVacuumMapCard): number {
    const allPresets = getAllPresets(card);
    const previousPresets = allPresets.filter(
        (p, i) =>
            i > card.presetIndex &&
            ((p.conditions?.length ?? 0) === 0 || areConditionsMet(p, card.internalVariables, card.hass)),
    );
    if (previousPresets.length === 0) return -1;
    return allPresets.indexOf(previousPresets[0]);
}

export function openPreviousPreset(card: XiaomiVacuumMapCard): void {
    const index = getPreviousPresetIndex(card);
    if (index >= 0) {
        setPresetIndex(card, index, true);
    }
}

export function openNextPreset(card: XiaomiVacuumMapCard): void {
    const index = getNextPresetIndex(card);
    if (index >= 0) {
        setPresetIndex(card, index, true);
    }
}

export function setPresetIndex(card: XiaomiVacuumMapCard, index: number, user = false, force = false): void {
    index = Math.min(Math.max(index, 0), card.config.additional_presets?.length ?? 0);
    if (index === card.presetIndex && !force) {
        return;
    }
    const config = index === 0 ? card.config : (card.config.additional_presets ?? [])[index - 1];
    // Re-entering the same preset without the user asking (a config set again by the editor or the
    // dashboard, the first hass) keeps the mode and the selection where they still exist.
    // Switching preset is the user's choice and starts afresh.
    const keptType = !user && index === card.presetIndex ? card._getCurrentMode()?.selectionType : undefined;
    const keptModeIndex = card.selectedMode;
    // Another preset, or a config re-set that changes this preset's camera, may use a camera that
    // never reports rooms; whether it has room metadata is learnt afresh.
    const cameraChanged =
        index !== card.presetIndex || config?.map_source?.camera !== card.currentPreset?.map_source?.camera;
    if (cameraChanged) {
        card.roomMetadataSeen = false;
    }
    // A reset waiting for a layout box was asked for on the preset we are leaving; applied after the
    // switch it would overwrite this preset's stored view instead.
    if (index !== card.presetIndex) {
        card.pendingMapViewReset = false;
    }
    // must happen before the reset below, so that the reset is not persisted for the preset we are leaving
    card.restoredMapViewKey = undefined;
    // the angle and the pan/zoom belong together - the offsets only make sense for the angle they
    // were taken at - so a locked map has to keep both or neither
    if (!card.mapLocked) {
        card._getPinchZoom()?.setTransform({ scale: 1, x: 0, y: 0, allowChangeEvent: true });
        card.mapRotation = getConfiguredRotation(config);
    }
    if (user) {
        forwardHaptic("selection");
    }
    card.mapLocked = config?.map_locked ?? false;
    card.realScale = 1;
    card.mapScale = 1;
    card.mapX = 0;
    card.mapY = 0;
    if (card.hass) updateCalibration(card, config);
    card.modes = getModes(card, config);
    const keepMode = keptType !== undefined && card.modes[keptModeIndex]?.selectionType === keptType;
    const modeIndex = keepMode ? keptModeIndex : 0;
    card.selectedMode = modeIndex;
    // A rebuilt ROOM selection cannot cross to another camera: ids of a re-mapped or different floor
    // mean other rooms. Keep it only when the preset and its camera stayed the same.
    const roomSelectionFromAnotherCamera =
        cameraChanged && card._getCurrentMode()?.selectionType === SelectionType.ROOM;
    const keepCurrentSelection = keepMode && !roomSelectionFromAnotherCamera;
    // The selectable objects still describe the preset being left until the icons and tiles have
    // loaded and the rebuild below runs, and Lit renders once in between. Drop them now: the render
    // already shows the new preset, and reading its camera against the old preset's rooms drew every
    // room stale and warned that a run would send nothing, on a map they do not belong to.
    if (!keepMode) {
        clearPresetSelection(card);
    } else if (!keepCurrentSelection) {
        clearRoomSelection(card);
    }
    if (!keepCurrentSelection) card.requestUpdate();

    card.presetIndex = index;
    card.currentPreset = config;
    card.internalVariables = getInternalVariables(config);

    void card
        ._getIconsAndTiles(config, card.internalVariables)
        .then(([icons, tiles]) => {
            card.generationFailed = false;
            setPreset(card, { ...config, tiles: tiles, icons: icons });
        })
        .then(() => card._scheduleDelayedCallback(() => card.requestUpdate(), 100))
        // The rebuild must run even when a generator fails, or the card stays on the objects of the
        // preset it left (and a mode that was never set up) until an unrelated update.
        .catch(error => {
            console.error("Could not generate the preset's icons and tiles", error);
            // The generated icons and tiles (and with them the run controls) are missing until the
            // next registry update; the card says so in its warnings instead of showing silently
            // fewer controls, until a generation succeeds.
            card.generationFailed = true;
            setPreset(card, config);
        })
        // The selection is read only now: a tap made while the icons and tiles loaded counts too.
        // After a camera change the rooms (and a held room selection) were dropped above, so this is
        // an empty ROOM snapshot: the rooms start fresh while a manual shape drawn earlier survives.
        .then(() => setCurrentMode(card, modeIndex, false, keepMode ? captureCurrentSelection(card) : undefined));

    if (user && card.currentPreset.activate_on_switch) {
        executePresetsActivation(card);
    }
    selectionChanged(card);
}

export function getInternalVariables(config: CardPresetConfig): VariablesStorage {
    return {
        ...(PlatformGenerator.getVariables(config.vacuum_platform) ?? {}),
        ...(config.internal_variables ?? {}),
    };
}

function cameraHasRooms(card: XiaomiVacuumMapCard, config: CardPresetConfig): boolean {
    if (PlatformGenerator.getPlatformName(config.vacuum_platform).startsWith("Setup")) return false;
    const rooms = card.hass?.states[config.map_source?.camera ?? ""]?.attributes?.["rooms"];
    return typeof rooms === "object" && rooms !== null && Object.keys(rooms).length > 0;
}

export function getModes(card: XiaomiVacuumMapCard, config: CardPresetConfig) {
    const vacuumPlatform = PlatformGenerator.getPlatformName(config.vacuum_platform);
    return (
        (config.map_modes?.length ?? -1) === -1 || vacuumPlatform.startsWith("Setup")
            ? PlatformGenerator.generateDefaultModes(vacuumPlatform, cameraHasRooms(card, config))
            : (config.map_modes ?? [EMPTY_MAP_MODE])
    ).map(m => new MapMode(vacuumPlatform, m, card.config.language));
}

/**
 * Adds the generated room mode to a preset without `map_modes` once the camera's room metadata
 * appears after the preset was set (a camera that was unavailable at startup, or a map that gains
 * rooms after the first cleaning). Configured `map_modes` are never touched.
 *
 * It only ever adds. A camera without `rooms` (unavailable, restarting) says nothing about the
 * rooms - `isCameraRoomsKnown`, the rule stale rooms and the selection follow too - so a room
 * mode that is already there stays, and with it the selected mode and the selection. The
 * existing mode objects are kept and the new mode is appended, so the current mode is untouched;
 * it is only set up when there was no mode before.
 */
export function refreshDefaultModes(card: XiaomiVacuumMapCard): void {
    const preset = card.currentPreset;
    if (!preset || !card.config || card.configErrors.length > 0 || preset.map_modes !== undefined) return;
    // The shared source rule (`isCameraRoomsKnown`): an unavailable camera, or one that dropped
    // rooms it reported before, carries no information, so nothing changes. A known camera
    // without rooms has nothing to add either; the mode list is only ever extended.
    const camera = card.hass?.states[preset.map_source?.camera ?? ""];
    if (!isCameraRoomsKnown(camera, card.roomMetadataSeen) || !cameraHasRooms(card, preset)) return;
    // Runs on every hass update, so compare template names before building any mode.
    const platform = PlatformGenerator.getPlatformName(preset.vacuum_platform);
    const present = new Set(card.modes.map(m => m.config.template));
    const missing = PlatformGenerator.generateDefaultModes(platform, true).filter(m => !present.has(m.template));
    if (missing.length === 0) return;
    const hadModes = card.modes.length > 0;
    card.modes = [...card.modes, ...missing.map(m => new MapMode(platform, m, card.config.language))];
    if (!hadModes) setCurrentMode(card, 0, false);
}

/**
 * Runs the preset's `activate` call. The preset's name shows it is working past the busy delay and
 * a check once it was accepted (`control-activity.ts`); a failure is said in the map's pill and marks
 * the name (#148). A tap while the activation is still out is ignored.
 */
export function executePresetsActivation(card: XiaomiVacuumMapCard): void {
    if (!card.currentPreset.activate || isActivityRunning(card, PRESET_PLACE, "tap")) return;
    const schema = new ServiceCallSchema(card.currentPreset.activate);
    const serviceCall = schema.apply(card.currentPreset.entity, [], 0, {});
    const name = card.currentPreset.preset_name ?? "";
    const unchanged = unchangedTitle(card, serviceCall.domain, serviceCall.serviceData, serviceCall.target);
    const activity = beginActivity(card, PRESET_PLACE, {
        variant: "control",
        action: "tap",
        name: name || undefined,
        runs: serviceCall.domain === "script",
    });
    void callServiceForReason(
        card,
        serviceCall.domain,
        serviceCall.service,
        serviceCall.serviceData,
        serviceCall.target,
    ).then(failure => {
        if (failure === undefined) {
            activity.accepted(unchanged);
            return;
        }
        activity.failed();
        reportFailure(
            card,
            {
                place: PRESET_PLACE,
                title: card._localize(["feedback.activation_failed", "{0}", name] as [string, string, string]),
            },
            failure,
        );
    });
}

export function setPreset(card: XiaomiVacuumMapCard, config: CardPresetConfig): void {
    card.currentPreset = config;
    card.watchedEntities = getWatchedEntities({ type: "", ...config });
}

export function updateCalibration(card: XiaomiVacuumMapCard, config: CardPresetConfig): void {
    card.coordinatesConverter = undefined;
    const calibrationPoints = getCalibration(card, config);
    card.coordinatesConverter = new CoordinatesConverter(calibrationPoints);
}

export function setInternalVariable(card: XiaomiVacuumMapCard, variable: string, value: ReplacedKey) {
    const newValues: Record<string, ReplacedKey> = { ...card.internalVariables };
    newValues[variable] = value;
    card.internalVariables = newValues;
    card.requestUpdate();
}
