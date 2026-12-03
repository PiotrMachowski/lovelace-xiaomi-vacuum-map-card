import { forwardHaptic } from "custom-card-helpers";
import type { HassEntity } from "home-assistant-js-websocket";
import { html, nothing, TemplateResult } from "lit";

import type { HomeAssistantFixed } from "../types/fixes";
import type { CardPresetConfig } from "../types/types";
import type { XiaomiVacuumMapCard } from "../xiaomi-vacuum-map-card";
import {
    FORCE_UPDATE_TRANSLATION_KEY,
    MAP_EXTRACTOR_PLATFORMS,
    MAP_REFRESH_BUTTON_TIMEOUT_MS,
    MAP_REFRESH_DEFERRED_PRESS_MS,
    MAP_REFRESH_SETTLE_MS,
} from "../model/map-refresh-button";
import { callServiceReported } from "./run";

export { MAP_REFRESH_BUTTON_TIMEOUT_MS, MAP_REFRESH_SETTLE_MS };

/**
 * The map refresh control on the map (`map_source.refresh_button`).
 *
 * Map extractors skip cloud downloads while the vacuum is docked, so a map edited in the vendor app
 * stays stale until the next run. Xiaomi Cloud Map Extractor (and Better Xiaomi Cloud Map Extractor)
 * have a "Force map update" button entity that downloads at once; it is the only way to force one
 * (`homeassistant.update_entity` on the camera does not). The card finds it on the map camera's
 * device in `hass.entities` by its registry `platform` and `translation_key` and presses it.
 *
 * The control is drawn only while the button has a state in `hass.states`. Without one (an older
 * extractor, or a user who disabled the entity on purpose) there is nothing to press and the card
 * draws nothing: no set-up state, no hint.
 */

export type MapRefreshButton =
    /** A button that can be pressed. */
    | { kind: "ready"; entity: string }
    /** The button's state is `unavailable`: drawn greyed and inert. */
    | { kind: "unavailable"; entity: string };

/** What the camera says about the extractor's downloads (Better Xiaomi Cloud Map Extractor's attributes). */
interface DownloadTimestamps {
    /** `last_update_timestamp`: the last download attempt, whatever its result. */
    attempt: unknown;
    /** `last_successful_update_timestamp`: the last download that succeeded. */
    success: unknown;
}

/** A press in flight: the camera's state when it went out, and how far the press has got. */
export interface MapRefreshBusy {
    signature: string;
    timestamps: DownloadTimestamps;
    since: number;
    /**
     * The pressed entity is the extractor's force_update button, whose press answers once the
     * download is done. Any other entity (an `input_button` driving a script) answers at once.
     */
    answersWhenDone: boolean;
    /** The press has answered. */
    answered: boolean;
    /** When a press that downloaded answered; the map is up to date unless the camera says otherwise. */
    downloadedAt?: number;
}

/** How a press ended, as the notification says it. */
export type MapRefreshOutcome = "updated" | "up_to_date" | "no_new_map" | "failed" | "timed_out";

/**
 * The entity the control presses, whether or not it has a state: `refresh_button.entity`, or the
 * extractor's force_update button on the camera's device. Undefined when refresh_button is `false`,
 * the map is a static image, or the camera is not an extractor's and no entity is set.
 */
export function mapRefreshButtonEntity(
    card: XiaomiVacuumMapCard,
    preset: CardPresetConfig | undefined = card._getCurrentPreset(),
): string | undefined {
    const hass = card.hass;
    const option = preset?.map_source?.refresh_button;
    const camera = preset?.map_source?.camera;
    if (!hass || option === false || !camera) return undefined;
    if (option && typeof option === "object") return option.entity;
    const cameraEntry = hass.entities?.[camera];
    const platform = cameraEntry?.platform;
    const deviceId = cameraEntry?.device_id;
    if (!platform || !deviceId || !MAP_EXTRACTOR_PLATFORMS.has(platform)) return undefined;
    return Object.values(hass.entities).find(
        entry =>
            entry.device_id === deviceId &&
            entry.platform === platform &&
            entry.translation_key === FORCE_UPDATE_TRANSLATION_KEY &&
            entry.entity_id.startsWith("button."),
    )?.entity_id;
}

/** The control to draw, or undefined when there is no entity or it has no state in `hass.states`. */
export function resolveMapRefreshButton(
    card: XiaomiVacuumMapCard,
    entity: string | undefined = mapRefreshButtonEntity(card),
): MapRefreshButton | undefined {
    const state = entity ? card.hass?.states[entity]?.state : undefined;
    if (!entity || state === undefined) return undefined;
    return state === "unavailable" ? { kind: "unavailable", entity } : { kind: "ready", entity };
}

/**
 * Whether the card must render for the control: the button is not one of the config's watched
 * entities, so its state appearing, changing (unavailable while the extractor reloads, back
 * afterwards) or going would otherwise not render the card.
 */
export function mapRefreshButtonChanged(card: XiaomiVacuumMapCard, oldHass: HomeAssistantFixed | undefined): boolean {
    const entity = card.mapRefreshButtonEntity;
    return !!entity && !!oldHass && oldHass.states[entity] !== card.hass?.states[entity];
}

// ---------------------------------------------------------------------------------------------
// Pressing, the spinner and how a press ended
//
// The extractor's press (`coordinator.force_update_data`) asks Home Assistant's coordinator for a
// refresh and answers when the download is done. A download that brings the same map writes no
// camera state at all (the coordinator's `always_update=False`), so the answer is the only sign of
// it. A new map writes the camera's state before the press answers; a failed download leaves the
// camera `unavailable`, or moves `last_update_timestamp` but not `last_successful_update_timestamp`.
// A press within 10 s of another refresh is deferred by the coordinator's debouncer and answers at
// once, before any download: that answer proves nothing, so the card keeps waiting for the camera.

/**
 * The camera's state without the parts Home Assistant rotates on its own: the access token (every
 * few minutes) and the picture URL built from it. Any other change after a press is the new map.
 */
function cameraSignature(camera: HassEntity | undefined): string {
    if (!camera) return "";
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { access_token, entity_picture, ...attributes } = camera.attributes ?? {};
    return JSON.stringify([camera.state, attributes]);
}

function downloadTimestamps(camera: HassEntity | undefined): DownloadTimestamps {
    return {
        attempt: camera?.attributes?.last_update_timestamp,
        success: camera?.attributes?.last_successful_update_timestamp,
    };
}

function currentCameraState(card: XiaomiVacuumMapCard): HassEntity | undefined {
    const camera = card._getCurrentPreset()?.map_source?.camera;
    return camera ? card.hass?.states[camera] : undefined;
}

/** Whether the entity is an extractor's force_update button, whose press answers after the download. */
function answersWhenDone(card: XiaomiVacuumMapCard, entity: string): boolean {
    const entry = card.hass?.entities?.[entity];
    return (
        !!entry &&
        MAP_EXTRACTOR_PLATFORMS.has(entry.platform ?? "") &&
        entry.translation_key === FORCE_UPDATE_TRANSLATION_KEY
    );
}

/**
 * A download timestamp in ms, for comparing two of them. The extractor writes `datetime.now()`
 * without a zone and with microseconds, which some engines' `Date.parse` refuses; both timestamps
 * are in the same zone, so they are read as UTC.
 */
function timestampMs(value: unknown): number | undefined {
    if (typeof value !== "string") return undefined;
    const parts = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(?:\.(\d+))?/.exec(value);
    if (!parts) return undefined;
    const [, year, month, day, hour, minute, second, fraction = "0"] = parts;
    const ms = Number(`0.${fraction}`) * 1000;
    return Date.UTC(+year, +month - 1, +day, +hour, +minute, +second) + ms;
}

/**
 * A download that succeeded sets `last_successful_update_timestamp` and, a few ms later,
 * `last_update_timestamp`. A failed one moves only the attempt, so its success is from an earlier
 * download. (A success that wrote no state, an unchanged map, can still move the success time the
 * camera reports next, so the two are compared with each other, not with the state before the press.)
 */
const DOWNLOAD_TIMESTAMPS_TOLERANCE_MS = 1_000;

/** What the camera says about the press so far: undefined while it says nothing new. */
function cameraOutcome(busy: MapRefreshBusy, camera: HassEntity | undefined): MapRefreshOutcome | undefined {
    if (cameraSignature(camera) === busy.signature) return undefined;
    if (!camera || camera.state === "unavailable") return "failed";
    const now = downloadTimestamps(camera);
    const attempt = timestampMs(now.attempt);
    const success = timestampMs(now.success);
    const lastAttemptFailed =
        now.attempt !== busy.timestamps.attempt &&
        attempt !== undefined &&
        success !== undefined &&
        attempt - success > DOWNLOAD_TIMESTAMPS_TOLERANCE_MS;
    return lastAttemptFailed ? "failed" : "updated";
}

const OUTCOME_TOASTS: Record<MapRefreshOutcome, [string, string, boolean]> = {
    updated: ["map_refresh.updated", "mdi:check", true],
    up_to_date: ["map_refresh.up_to_date", "mdi:check", true],
    no_new_map: ["map_refresh.no_new_map", "mdi:information-outline", true],
    failed: ["map_refresh.failed", "mdi:alert", false],
    timed_out: ["map_refresh.timed_out", "mdi:timer-sand", false],
};

function endBusy(card: XiaomiVacuumMapCard, busy: MapRefreshBusy, outcome?: MapRefreshOutcome): void {
    if (card.mapRefreshBusy !== busy) return;
    card.mapRefreshBusy = undefined;
    if (outcome) {
        const [text, icon, successful] = OUTCOME_TOASTS[outcome];
        card._showToast(text, icon, successful);
        forwardHaptic(successful ? "success" : "failure");
    }
    card.requestUpdate();
}

/**
 * Whether a press is still running. Ends it, and says how it ended, as soon as that is known: the
 * camera reports a new map or a failure; a press that downloaded answered and the camera stayed the
 * same; or the timeout passed.
 */
export function isMapRefreshBusy(card: XiaomiVacuumMapCard): boolean {
    const busy = card.mapRefreshBusy;
    if (!busy) return false;
    const camera = currentCameraState(card);
    let outcome = cameraOutcome(busy, camera);
    const now = Date.now();
    if (!outcome && busy.downloadedAt !== undefined && now - busy.downloadedAt >= MAP_REFRESH_SETTLE_MS) {
        outcome = !camera || camera.state === "unavailable" ? "failed" : "up_to_date";
    }
    if (!outcome && now - busy.since >= MAP_REFRESH_BUTTON_TIMEOUT_MS) {
        // An extractor press that never answered is stuck; any other press may simply have changed nothing.
        outcome = busy.answersWhenDone && !busy.answered ? "timed_out" : "no_new_map";
    }
    // From v1.0.12 a failed download fails the press itself, with the extractor's reason: the
    // failure the camera shows first waits for that answer.
    if (!outcome || (outcome === "failed" && busy.answersWhenDone && !busy.answered)) return true;
    endBusy(card, busy, outcome);
    return false;
}

/** Re-checks a press after a delay with no new state to render. */
function checkLater(card: XiaomiVacuumMapCard, ms: number): void {
    card._scheduleDelayedCallback(() => {
        if (card.mapRefreshBusy && !isMapRefreshBusy(card)) card.requestUpdate();
    }, ms);
}

/** The control's tap or key press. */
export async function activateMapRefreshButton(card: XiaomiVacuumMapCard): Promise<void> {
    const button = resolveMapRefreshButton(card);
    if (!button || button.kind === "unavailable" || isMapRefreshBusy(card)) return;
    const camera = currentCameraState(card);
    const busy: MapRefreshBusy = {
        signature: cameraSignature(camera),
        timestamps: downloadTimestamps(camera),
        since: Date.now(),
        answersWhenDone: answersWhenDone(card, button.entity),
        answered: false,
    };
    card.mapRefreshBusy = busy;
    card.requestUpdate();
    forwardHaptic("light");
    checkLater(card, MAP_REFRESH_BUTTON_TIMEOUT_MS);
    const domain = button.entity.split(".")[0];
    const accepted = await callServiceReported(card, domain, "press", { entity_id: button.entity });
    if (card.mapRefreshBusy !== busy) return;
    if (!accepted) {
        // The failure notification, with Home Assistant's reason, is already on screen.
        endBusy(card, busy);
        return;
    }
    busy.answered = true;
    if (busy.answersWhenDone && Date.now() - busy.since >= MAP_REFRESH_DEFERRED_PRESS_MS) {
        busy.downloadedAt = Date.now();
        checkLater(card, MAP_REFRESH_SETTLE_MS);
    }
    if (!isMapRefreshBusy(card)) card.requestUpdate();
}

/**
 * The control, in the map overlay to the left of the lock. It stays while the map is locked: the
 * lock stops panning and zooming, and a refresh does neither.
 */
export function renderMapRefreshButton(card: XiaomiVacuumMapCard): TemplateResult | typeof nothing {
    card.mapRefreshButtonEntity = mapRefreshButtonEntity(card);
    const button = resolveMapRefreshButton(card, card.mapRefreshButtonEntity);
    if (!button) {
        card.mapRefreshBusy = undefined;
        return nothing;
    }
    const busy = button.kind === "ready" && isMapRefreshBusy(card);
    const label = card._localize(
        button.kind === "unavailable"
            ? "map_refresh.unavailable"
            : busy
              ? "map_refresh.refreshing"
              : "map_refresh.refresh",
    );
    const inert = button.kind === "unavailable";
    const activate = (): void => void activateMapRefreshButton(card);
    return html`
        <div
            class="standalone-icon-on-map map-refresh-button ${button.kind} ${busy ? "busy" : ""} ${
                inert ? "" : "clickable ripple"
            }"
            role="button"
            tabindex="${inert ? "-1" : "0"}"
            title="${label}"
            aria-label="${label}"
            aria-disabled="${inert ? "true" : "false"}"
            aria-busy="${busy ? "true" : "false"}"
            @click="${activate}"
            @keydown="${(e: KeyboardEvent): void => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                activate();
            }}">
            <ha-icon class="map-refresh-icon" icon="mdi:refresh"></ha-icon>
        </div>
    `;
}
