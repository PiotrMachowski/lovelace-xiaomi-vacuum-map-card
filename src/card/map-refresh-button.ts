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
    MAP_REFRESH_DEFERRED_ANSWER_MS,
    MAP_REFRESH_FAILURE_MS,
    MAP_REFRESH_RESULT_MS,
    MAP_REFRESH_RESUME_MS,
} from "../model/map-refresh-button";
import { cameraRefreshKey } from "../model/map-refresh-policy";
import {
    ControlFeedback,
    feedbackClasses,
    feedbackColours,
    FeedbackMessage,
    renderFeedbackContent,
    renderFeedbackStatus,
} from "./control-feedback";
import { callServiceForReason } from "./run";

export {
    MAP_REFRESH_BUTTON_TIMEOUT_MS,
    MAP_REFRESH_DEFERRED_ANSWER_MS,
    MAP_REFRESH_FAILURE_MS,
    MAP_REFRESH_RESULT_MS,
    MAP_REFRESH_RESUME_MS,
};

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
 *
 * Everything it has to say, it says on itself, where the user tapped (never in Home Assistant's
 * notification at the bottom of the window): it grows into a pill that says it is refreshing, then
 * says how it went, and shrinks back to the icon once that has been on screen long enough to read.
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
    /** The pressed entity. */
    entity: string;
    signature: string;
    timestamps: DownloadTimestamps;
    since: number;
    /**
     * The pressed entity is the extractor's force_update button, whose press answers once the
     * download is done. Any other entity (an `input_button` driving a script) answers at once.
     */
    answersWhenDone: boolean;
    /** When the pressed button's new state (written by Home Assistant just before the press) arrived. */
    pressSeenAt?: number;
    /** The press has answered. */
    answered: boolean;
    /** The press answered after a download: the map on the card is the newest there is. */
    downloaded: boolean;
}

/** How a press ended, as the control says it. */
export type MapRefreshOutcome = "updated" | "up_to_date" | "no_new_map" | "failed" | "timed_out";

/** How the last press ended, while the control still shows it (`card.mapRefreshFeedback`). */
export interface MapRefreshResult {
    outcome: MapRefreshOutcome;
    /** The message on the control for it: the result is current only while that message is shown. */
    message: FeedbackMessage;
    /** The camera when it was shown: a new map after "up to date" turns it into "updated". */
    signature: string;
}

/** The control's result and its way back to rest; one per card. */
export function createMapRefreshFeedback(card: XiaomiVacuumMapCard): ControlFeedback {
    return new ControlFeedback(card, {
        result: MAP_REFRESH_RESULT_MS,
        failure: MAP_REFRESH_FAILURE_MS,
        resume: MAP_REFRESH_RESUME_MS,
    });
}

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
 *
 * It also notes when a press's own button state arrives: Home Assistant writes the button's state
 * (the time it was pressed) right before it calls the press, which is what a deferred press's
 * answer is measured against (`MAP_REFRESH_DEFERRED_ANSWER_MS`).
 */
export function mapRefreshButtonChanged(card: XiaomiVacuumMapCard, oldHass: HomeAssistantFixed | undefined): boolean {
    const busy = card.mapRefreshBusy;
    if (busy && busy.pressSeenAt === undefined && oldHass?.states[busy.entity] !== card.hass?.states[busy.entity]) {
        busy.pressSeenAt = Date.now();
    }
    const entity = card.mapRefreshButtonEntity;
    return !!entity && !!oldHass && oldHass.states[entity] !== card.hass?.states[entity];
}

// ---------------------------------------------------------------------------------------------
// Pressing and how a press ended
//
// The extractor's press (`coordinator.force_update_data`) asks Home Assistant's coordinator for a
// refresh and answers when the download is done (Better Xiaomi Cloud Map Extractor from v1.0.12
// always; the others unless their debouncer deferred it). A download that brings the same map writes
// no camera state at all (the coordinator's `always_update=False`), so the answer is the only sign
// of it and the card says "up to date" the moment it arrives. A new map writes the camera's state
// before the press answers, and the card says "updated" once that map is on screen. A failed
// download fails the press with the extractor's reason (from v1.0.12), leaves the camera
// `unavailable`, or moves `last_update_timestamp` but not `last_successful_update_timestamp`. A
// deferred press answers before any download: that answer proves nothing, so the card keeps waiting
// for the camera.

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

function currentCamera(card: XiaomiVacuumMapCard): { id?: string; state?: HassEntity } {
    const id = card._getCurrentPreset()?.map_source?.camera;
    return { id, state: id ? card.hass?.states[id] : undefined };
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
function cameraOutcome(
    card: XiaomiVacuumMapCard,
    busy: MapRefreshBusy,
    camera: HassEntity | undefined,
): { outcome: MapRefreshOutcome; reason?: string } | undefined {
    if (cameraSignature(camera) === busy.signature) return undefined;
    if (!camera || camera.state === "unavailable") {
        return { outcome: "failed", reason: card._localize("map_refresh.camera_unavailable") };
    }
    const now = downloadTimestamps(camera);
    const attempt = timestampMs(now.attempt);
    const success = timestampMs(now.success);
    const lastAttemptFailed =
        now.attempt !== busy.timestamps.attempt &&
        attempt !== undefined &&
        success !== undefined &&
        attempt - success > DOWNLOAD_TIMESTAMPS_TOLERANCE_MS;
    return lastAttemptFailed
        ? { outcome: "failed", reason: card._localize("map_refresh.download_failed") }
        : { outcome: "updated" };
}

/**
 * Whether the card shows the camera's current map: the snapshot for the camera's current state has
 * been requested and has finished loading. "Map updated" is said once the new map is on screen,
 * not while the old one is still there.
 */
function currentMapShown(card: XiaomiVacuumMapCard): boolean {
    const { id, state } = currentCamera(card);
    if (!id || !state) return true;
    const liveKey = cameraRefreshKey({
        cameraId: id,
        lastUpdated: state.last_updated ?? state.last_changed,
        entityPicture: state.attributes?.entity_picture,
    });
    return card.mapRefreshState?.cameraKey === liveKey && card.mapImageLoadingSince === undefined;
}

const OUTCOME_HAPTICS: Record<MapRefreshOutcome, "success" | "warning" | "failure"> = {
    updated: "success",
    up_to_date: "success",
    no_new_map: "warning",
    failed: "failure",
    timed_out: "warning",
};

function finishPress(card: XiaomiVacuumMapCard, busy: MapRefreshBusy, outcome: MapRefreshOutcome, reason?: string) {
    if (card.mapRefreshBusy !== busy) return;
    card.mapRefreshBusy = undefined;
    const message = outcomeMessage(card, outcome, reason);
    card.mapRefreshResult = { outcome, message, signature: cameraSignature(currentCamera(card).state) };
    card.mapRefreshFeedback.show(message);
    forwardHaptic(OUTCOME_HAPTICS[outcome]);
}

/**
 * Whether a press is still running. Ends it, and shows how it ended, as soon as that is known: the
 * press answered after a download and the camera stayed the same (up to date); the camera reports a
 * new map and the card shows it (updated); the press or the camera reports a failure; or the
 * timeout passed.
 */
export function isMapRefreshBusy(card: XiaomiVacuumMapCard): boolean {
    const busy = card.mapRefreshBusy;
    if (!busy) return false;
    const camera = currentCamera(card).state;
    const expired = Date.now() - busy.since >= MAP_REFRESH_BUTTON_TIMEOUT_MS;
    const seen = cameraOutcome(card, busy, camera);
    if (seen?.outcome === "updated") {
        // A new map always ends the press as "updated", whatever its answer said; it is said once
        // the map is on screen (a hidden tab loads nothing, so the timeout says it instead).
        if (!currentMapShown(card) && !expired) return true;
        finishPress(card, busy, "updated");
        return false;
    }
    if (seen) {
        // From v1.0.12 a failed download fails the press itself, with the extractor's reason: the
        // failure the camera shows first waits for that answer.
        if (busy.answersWhenDone && !busy.answered && !expired) return true;
        finishPress(card, busy, seen.outcome, seen.reason);
        return false;
    }
    if (busy.downloaded) {
        finishPress(card, busy, "up_to_date");
        return false;
    }
    if (expired) {
        // An extractor press that never answered is stuck; any other press may simply have changed nothing.
        finishPress(card, busy, busy.answersWhenDone && !busy.answered ? "timed_out" : "no_new_map");
        return false;
    }
    return true;
}

/** Re-checks a press after a delay with no new state to render. */
function checkLater(card: XiaomiVacuumMapCard, ms: number): void {
    card._scheduleDelayedCallback(() => {
        if (card.mapRefreshBusy && !isMapRefreshBusy(card)) card.requestUpdate();
    }, ms);
}

/** Lets the frontend apply what came with the press's answer before the card decides from its state. */
function nextTask(): Promise<void> {
    return new Promise(resolve => window.setTimeout(resolve, 0));
}

/** Presses the button and follows the press to its outcome. */
export async function activateMapRefreshButton(card: XiaomiVacuumMapCard): Promise<void> {
    const button = resolveMapRefreshButton(card);
    if (!button || button.kind === "unavailable" || isMapRefreshBusy(card)) return;
    card.mapRefreshFeedback.dismiss();
    const camera = currentCamera(card).state;
    const busy: MapRefreshBusy = {
        entity: button.entity,
        signature: cameraSignature(camera),
        timestamps: downloadTimestamps(camera),
        since: Date.now(),
        answersWhenDone: answersWhenDone(card, button.entity),
        answered: false,
        downloaded: false,
    };
    card.mapRefreshBusy = busy;
    card.requestUpdate();
    forwardHaptic("light");
    checkLater(card, MAP_REFRESH_BUTTON_TIMEOUT_MS);
    const domain = button.entity.split(".")[0];
    const failure = await callServiceForReason(card, domain, "press", { entity_id: button.entity });
    const answeredAt = Date.now();
    if (card.mapRefreshBusy !== busy) return;
    // Home Assistant sends the camera's new state (and the button's) before the answer, but both can
    // arrive in one websocket frame, and then this continuation runs before the card has them.
    await nextTask();
    if (card.mapRefreshBusy !== busy) return;
    busy.answered = true;
    if (failure !== undefined) {
        finishPress(card, busy, "failed", failure);
        card.requestUpdate();
        return;
    }
    const deferred = busy.pressSeenAt !== undefined && answeredAt - busy.pressSeenAt < MAP_REFRESH_DEFERRED_ANSWER_MS;
    busy.downloaded = busy.answersWhenDone && !deferred;
    if (!isMapRefreshBusy(card)) card.requestUpdate();
}

// ---------------------------------------------------------------------------------------------
// The result on the control

const OUTCOME_MESSAGES: Record<MapRefreshOutcome, Omit<FeedbackMessage, "reason">> = {
    updated: { icon: "mdi:check", title: "map_refresh.updated", tone: "success" },
    // Green means the map changed: an unchanged map keeps the control's own surface.
    up_to_date: { icon: "mdi:check", title: "map_refresh.up_to_date", tone: "neutral" },
    no_new_map: { icon: "mdi:information-outline", title: "map_refresh.no_new_map", tone: "neutral" },
    failed: { icon: "mdi:alert-circle-outline", title: "map_refresh.failed", tone: "failure" },
    timed_out: { icon: "mdi:timer-sand", title: "map_refresh.timed_out", tone: "neutral" },
};

function outcomeMessage(card: XiaomiVacuumMapCard, outcome: MapRefreshOutcome, reason?: string): FeedbackMessage {
    const message = OUTCOME_MESSAGES[outcome];
    return { ...message, title: card._localize(message.title), reason };
}

/** The result the control shows, while it shows it. */
function currentResult(card: XiaomiVacuumMapCard): MapRefreshResult | undefined {
    const result = card.mapRefreshResult;
    return result && card.mapRefreshFeedback.message === result.message ? result : undefined;
}

/**
 * A result that said nothing changed or nothing came yet, while the camera then shows a new map (a
 * deferred or slow download that did come, or the extractor's own update): the map did change, so
 * the control says so.
 */
function followCamera(card: XiaomiVacuumMapCard): void {
    const result = currentResult(card);
    if (!result || result.outcome === "updated" || result.outcome === "failed") return;
    const camera = currentCamera(card).state;
    if (!camera || camera.state === "unavailable" || cameraSignature(camera) === result.signature) return;
    const message = outcomeMessage(card, "updated");
    card.mapRefreshResult = { outcome: "updated", message, signature: cameraSignature(camera) };
    card.mapRefreshFeedback.update(message);
}

/** A tap or key press: refreshes at rest; on a result, opens its reason or dismisses it. */
function activate(card: XiaomiVacuumMapCard): void {
    if (card.mapRefreshFeedback.activate()) return;
    void activateMapRefreshButton(card);
}

/**
 * The control, in the map overlay to the left of the lock. It stays while the map is locked: the
 * lock stops panning and zooming, and a refresh does neither.
 *
 * At rest it is a round icon button. A press grows it to the left into a pill that says it is
 * refreshing (with the run button's spinner), then what came of it: "Map updated" on the success
 * colour, "Already up to date" on its own surface, a failure on the error colour with its reason
 * one tap away. It shrinks back once that has been on screen long enough to read, or at a tap. The
 * pill's name is the words it shows, and a polite live region says them to a screen reader
 * (`control-feedback.ts`).
 */
export function renderMapRefreshButton(card: XiaomiVacuumMapCard): TemplateResult | typeof nothing {
    card.mapRefreshButtonEntity = mapRefreshButtonEntity(card);
    const button = resolveMapRefreshButton(card, card.mapRefreshButtonEntity);
    const feedback = card.mapRefreshFeedback;
    if (!button) {
        card.mapRefreshBusy = undefined;
        feedback.reset();
        return nothing;
    }
    // A failed update makes the button unavailable together with the camera (both are entities of
    // the extractor's coordinator): the press that is running, and how it ended, still show. Only
    // the control at rest is greyed, as it cannot be pressed until the extractor is back.
    const busy = isMapRefreshBusy(card);
    if (!busy) followCamera(card);
    const message: FeedbackMessage | undefined = busy
        ? { tone: "busy", icon: "mdi:loading", title: card._localize("map_refresh.refreshing") }
        : feedback.message;
    const inert = button.kind === "unavailable" && !message;
    const expanded = !busy && feedback.expanded;
    const label = inert
        ? card._localize("map_refresh.unavailable")
        : ControlFeedback.spoken(message) || card._localize("map_refresh.refresh");
    const classes = [
        "standalone-icon-on-map",
        "map-refresh-button",
        inert ? "unavailable" : "",
        feedbackClasses(message, expanded),
        busy ? "busy" : "",
        inert || busy ? "" : "clickable ripple",
    ];
    return html`
        <div
            class="${classes.filter(Boolean).join(" ")}"
            style="${feedbackColours(card.shadowRoot?.querySelector("ha-card"), message?.tone ?? "rest")}"
            role="button"
            tabindex="${inert ? "-1" : "0"}"
            title="${label}"
            aria-label="${label}"
            aria-disabled="${inert || busy ? "true" : "false"}"
            aria-busy="${busy ? "true" : "false"}"
            @click="${() => activate(card)}"
            @pointerenter="${(e: PointerEvent) => feedback.pointerEnter(e)}"
            @pointerleave="${(e: PointerEvent) => feedback.pointerLeave(e)}"
            @keydown="${(e: KeyboardEvent): void => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                activate(card);
            }}">
            ${renderFeedbackContent(message, "mdi:refresh", expanded)}
        </div>
        ${renderFeedbackStatus(message)}
    `;
}
