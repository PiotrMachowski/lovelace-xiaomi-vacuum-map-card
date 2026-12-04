import { forwardHaptic } from "custom-card-helpers";
import { computeEntityName } from "../entity-name";

import type { XiaomiVacuumMapCard } from "../xiaomi-vacuum-map-card";
import { ACTION_REFUSAL_MS, dismissFeedbackAt, feedbackAt, FeedbackPlace, showActionFeedback } from "./action-feedback";
import { busyRing, type FeedbackMessage, successFill } from "./control-feedback";

/**
 * What a control shows while its service call is out and once Home Assistant accepted it (AGENTS.md,
 * "Feedback on the card"): the busy and success states of icons, tiles, the preset's activation and
 * the map's taps. A refusal or failure, which has words, stays #148's single message per card
 * (`action-feedback.ts`); a control's activity is icon-only and several controls can work at once
 * (Start, then the fan speed).
 *
 * - **Busy** shows only when the call is still out `ACTIVITY_BUSY_DELAY_MS` after it went: an instant
 *   call goes straight to its result and nothing flickers. Measured from `callService`, so after a
 *   `confirmation:` dialog and the hold/double-tap window.
 * - **Success** (an accepted call) shows for `ACTIVITY_SUCCESS_MS`, the run button's check time.
 * - A call aimed only at entities Home Assistant skips without an error (an entity service whose
 *   every target was `unavailable` or gone when it went out) says nothing changed instead.
 * - At `ACTIVITY_NO_ANSWER_MS` without an answer (calling `script.x` answers only when the script
 *   ends; a dropped connection may never answer) the control returns to rest and accepts taps again,
 *   and says it is still waiting. The call stays tracked: its late failure is reported, and its late
 *   success is shown if nothing else happened on the card since. A second tap then sends again; a
 *   `mode: single` script answers "already running" without an error. That is Home Assistant's
 *   behaviour and the card does not second-guess it.
 * - A repeat of the same action while it is busy is ignored (Start is never sent twice); another
 *   action of the same control (a hold that opens more-info) still acts. The newest call on a
 *   control owns it: an older call's result changes nothing there, though its failure is still said.
 *
 * Two icons that have no `icon_id` and show and do the same thing share a key (`feedbackKey`), and so
 * an activity: they are the same control to the card.
 */

/** How long a call may be out before its control shows it is busy, in ms. */
export const ACTIVITY_BUSY_DELAY_MS = 300;
/** How long a control shows that its call was accepted, in ms: the run button's check. */
export const ACTIVITY_SUCCESS_MS = 2000;
/** How long a call may be out before its control returns to rest and says it is still waiting. */
export const ACTIVITY_NO_ANSWER_MS = 15000;
/**
 * How long, from the answer, a dropdown keeps showing the value chosen while its entity has not
 * reported it yet (a cloud integration often reports seconds after the call returned).
 */
export const DROPDOWN_HOLD_MS = 5000;

/** What a control shows: busy, its success, or (a dropdown) the chosen value held after it. */
export type ActivityState = "busy" | "success" | "held";

/**
 * How a control shows its activity:
 * - `control`: an icon, a tile or the preset's name, icon-only on itself;
 * - `dropdown`: a dropdown icon, which shows the chosen value instead of a check and holds it;
 * - `run`: a `run_immediately` tap, in the map's pill with the run button's words;
 * - `toggle`: a `state_entity` toggle, an icon-only spinner in the map's pill and no success mark
 *   (the selection already flipped under the finger).
 */
export type ActivityVariant = "control" | "dropdown" | "run" | "toggle";

export interface ActivityOptions {
    variant: ActivityVariant;
    /** The action (`tap`, `hold`, `double_tap`) whose repeat is ignored while it is busy. */
    action?: string;
    /** The control's name for a screen reader ("Start: working…"); unnamed says "Working…". */
    name?: string;
    /**
     * A dropdown: whether its entity reports the chosen value yet, and the value it reports, read
     * when the hold ends.
     */
    reported?: () => { reported: boolean; current?: string };
    /**
     * The call runs something to its end before Home Assistant answers (a script): at the no-answer
     * bound it is "still running", not "still waiting".
     */
    runs?: boolean;
}

export interface Activity extends ActivityOptions {
    key: string;
    place: FeedbackPlace;
    state: "pending" | ActivityState;
    timers: number[];
    /** When the answer came, for a dropdown's hold. */
    answeredAt?: number;
    /** It returned to rest without an answer; when, to tell whether the card was used since. */
    detachedAt?: number;
    /** What it last put in the live region, taken back when its success ends. */
    announced?: string;
}

/** A call's activity on its control, for the caller to say how the call went. */
export class ActivityHandle {
    constructor(
        private readonly card: XiaomiVacuumMapCard,
        private readonly activity: Activity,
    ) {}

    /**
     * Home Assistant accepted the call. `unchanged` is the words that say it changed nothing (the
     * target was unavailable); otherwise the control shows its success.
     */
    accepted(unchanged?: string): void {
        const { card, activity } = this;
        if (isCurrent(card, activity)) {
            clearTimers(activity);
            card.activities.delete(activity.key);
            finish(card, activity, unchanged);
            return;
        }
        // A late answer, after the control said it is still waiting: shown when the card was not
        // used since and no newer call took the control, else only announced.
        if (activity.detachedAt === undefined || card.activities.has(activity.key)) return;
        if (card.lastInteraction > activity.detachedAt) {
            announce(card, named(card, activity.name, unchanged ? undefined : "done"), unchanged);
            return;
        }
        if (activity.place.kind === "control" || activity.place.kind === "map") dismissFeedbackAt(card, activity.place);
        finish(card, activity, unchanged);
    }

    /** The call failed: the control leaves its activity; the caller says why (#148). */
    failed(): void {
        const { card, activity } = this;
        if (!isCurrent(card, activity)) return;
        clearTimers(activity);
        card.activities.delete(activity.key);
        publish(card);
    }
}

function isCurrent(card: XiaomiVacuumMapCard, activity: Activity): boolean {
    return card.activities.get(activity.key) === activity;
}

/** The key a place's activity is kept under. */
export function activityKey(place: FeedbackPlace): string {
    return place.kind === "control" ? place.key : place.kind;
}

/** Whether `action` of the control at `place` is still out: its repeat is ignored. */
export function isActivityRunning(card: XiaomiVacuumMapCard, place: FeedbackPlace, action?: string): boolean {
    const activity = card.activities.get(activityKey(place));
    return !!activity && (activity.state === "pending" || activity.state === "busy") && activity.action === action;
}

/** The activity of the control at `place`, as it is drawn (a pending one is not drawn yet). */
export function activityAt(card: XiaomiVacuumMapCard, place: FeedbackPlace): ActivityState | undefined {
    return card.activityStates[activityKey(place)];
}

/** The variant of the activity at `place`, if one is drawn there. */
export function activityVariantAt(card: XiaomiVacuumMapCard, place: FeedbackPlace): ActivityVariant | undefined {
    const activity = card.activities.get(activityKey(place));
    return activity && activity.state !== "pending" ? activity.variant : undefined;
}

/** Starts the activity of a call that is about to go out from the control at `place`. */
export function beginActivity(
    card: XiaomiVacuumMapCard,
    place: FeedbackPlace,
    options: ActivityOptions,
): ActivityHandle {
    const key = activityKey(place);
    const previous = card.activities.get(key);
    if (previous) clearTimers(previous);
    const activity: Activity = { ...options, key, place, state: "pending", timers: [] };
    card.activities.set(key, activity);
    activity.timers.push(
        window.setTimeout(() => {
            if (!isCurrent(card, activity) || activity.state !== "pending") return;
            activity.state = "busy";
            if (activity.variant === "run") announce(card, card._localize("feedback.sending"));
            else announce(card, named(card, activity.name, "working"));
            publish(card);
        }, ACTIVITY_BUSY_DELAY_MS),
        window.setTimeout(() => stillWaiting(card, activity), ACTIVITY_NO_ANSWER_MS),
    );
    if (previous) publish(card);
    return new ActivityHandle(card, activity);
}

/** The call is still out at the bound: the control returns to rest and says so. */
function stillWaiting(card: XiaomiVacuumMapCard, activity: Activity): void {
    if (!isCurrent(card, activity) || (activity.state !== "pending" && activity.state !== "busy")) return;
    clearTimers(activity);
    card.activities.delete(activity.key);
    activity.detachedAt = Date.now();
    // Named on screen too: the control is free again, so the words say which tap is still out.
    const what = activity.runs ? "still_running" : "still_waiting";
    showActionFeedback(card, activity.place, {
        tone: "neutral",
        icon: "mdi:timer-sand",
        title: named(card, activity.name, what),
        duration: ACTION_REFUSAL_MS,
        inline: true,
    });
    publish(card);
}

/** Shows how an accepted call went on its control. */
function finish(card: XiaomiVacuumMapCard, activity: Activity, unchanged: string | undefined): void {
    if (unchanged) {
        showActionFeedback(card, activity.place, neutralMessage(unchanged));
        publish(card);
        return;
    }
    forwardHaptic("success");
    // An older message of this control (its failure, "still waiting") is over.
    if (activity.place.kind === "control" || activity.place.kind === "map") {
        const message = feedbackAt(card, activity.place);
        if (message) card.actionFeedback.dismiss();
    }
    if (activity.variant === "toggle") {
        publish(card);
        return;
    }
    activity.state = "success";
    activity.answeredAt = Date.now();
    activity.timers = [];
    card.activities.set(activity.key, activity);
    activity.announced =
        activity.variant === "run" ? card._localize("feedback.sent") : named(card, activity.name, "done");
    announce(card, activity.announced);
    activity.timers.push(window.setTimeout(() => successOver(card, activity), ACTIVITY_SUCCESS_MS));
    publish(card);
}

function successOver(card: XiaomiVacuumMapCard, activity: Activity): void {
    if (!isCurrent(card, activity)) return;
    if (activity.variant === "dropdown") {
        activity.state = "held";
        const left = (activity.answeredAt ?? Date.now()) + DROPDOWN_HOLD_MS - Date.now();
        activity.timers = [window.setTimeout(() => holdOver(card, activity), Math.max(0, left))];
        publish(card);
        return;
    }
    card.activities.delete(activity.key);
    if (card.activityAnnouncement === activity.announced) announce(card, "");
    publish(card);
}

/**
 * A dropdown's hold is over: it follows its entity again, and says so when the entity still
 * reports another value (a vacuum that refuses a fan speed while docked answers without an error).
 */
function holdOver(card: XiaomiVacuumMapCard, activity: Activity): void {
    if (!isCurrent(card, activity)) return;
    card.activities.delete(activity.key);
    const result = activity.reported?.();
    if (result && !result.reported && result.current) {
        showActionFeedback(
            card,
            activity.place,
            neutralMessage(
                card._localize(["feedback.still_reports", "{0}", result.current] as [string, string, string]),
            ),
        );
    }
    publish(card);
}

function neutralMessage(title: string): FeedbackMessage {
    return { tone: "neutral", icon: "mdi:information-outline", title, duration: ACTION_REFUSAL_MS };
}

/** "Start: done", or "Done" for a control without a name. */
function named(card: XiaomiVacuumMapCard, name: string | undefined, what: string | undefined): string {
    if (!what) return "";
    return name
        ? card._localize([`feedback.${what}_named`, "{0}", name] as [string, string, string])
        : card._localize(`feedback.${what}`);
}

/**
 * Puts words in the card's live region (`renderActionFeedbackStatus`), where a message with words,
 * when one is shown, takes precedence. `fallback` is said when `text` is empty.
 */
function announce(card: XiaomiVacuumMapCard, text: string, fallback?: string): void {
    card.activityAnnouncement = text || fallback || "";
    card.requestUpdate();
}

/** Re-renders the controls with what each shows. */
function publish(card: XiaomiVacuumMapCard): void {
    const states: Record<string, ActivityState> = {};
    for (const [key, activity] of card.activities) {
        if (activity.state !== "pending") states[key] = activity.state;
    }
    card.activityStates = states;
    card.requestUpdate();
}

function clearTimers(activity: Activity): void {
    activity.timers.forEach(timer => window.clearTimeout(timer));
    activity.timers = [];
}

/** The card left the page: no timer outlives it, and a re-attached card starts at rest. */
export function resetActivities(card: XiaomiVacuumMapCard): void {
    card.activities.forEach(clearTimers);
    card.activities.clear();
    card.activityStates = {};
    card.activityAnnouncement = "";
}

const NON_ENTITY_TARGETS = ["area_id", "device_id", "floor_id", "label_id"];
const ENTITY_ID = /^[a-z0-9_]+\.[a-z0-9_]+$/;

function entityIds(value: unknown): string[] | undefined {
    if (value === undefined || value === null) return [];
    const values = Array.isArray(value) ? value : [value];
    if (!values.every(v => typeof v === "string")) return undefined;
    return values
        .flatMap(v => v.split(","))
        .map(v => v.trim())
        .filter(v => v !== "");
}

/**
 * The words that say an accepted call changed nothing, or undefined when the call may have acted.
 * Home Assistant skips an `unavailable` or unknown entity without an error, so an entity service of
 * the targets' own domain (`vacuum.start` on `vacuum.x`) whose every target was so when the call
 * went out did nothing. Anything the card cannot prove a no-op keeps the check: `homeassistant.*`
 * (`update_entity` revives an offline entity), a service of another domain, a script, an area,
 * device, floor or label target, `all`/`none`, a value that is no entity id. A `toggle` action
 * (`toggleEntity`) decides on its configured entity, whatever service the library sends for it.
 */
export function unchangedTitle(
    card: XiaomiVacuumMapCard,
    domain: string,
    serviceData?: Record<string, unknown>,
    target?: Record<string, unknown>,
    toggleEntity?: string,
): string | undefined {
    let ids: string[];
    if (toggleEntity !== undefined) {
        ids = [toggleEntity];
    } else {
        if (domain === "homeassistant") return undefined;
        const sources = [serviceData ?? {}, target ?? {}];
        if (sources.some(source => NON_ENTITY_TARGETS.some(key => source[key] !== undefined && source[key] !== null))) {
            return undefined;
        }
        const found: string[] = [];
        for (const source of sources) {
            const values = entityIds(source.entity_id);
            if (!values) return undefined;
            found.push(...values);
        }
        if (found.some(id => !ENTITY_ID.test(id) || id.split(".")[0] !== domain)) return undefined;
        ids = found;
    }
    if (ids.length === 0 || ids.some(id => !ENTITY_ID.test(id))) return undefined;
    const states = card.hass?.states ?? {};
    if (ids.some(id => states[id] && states[id].state !== "unavailable")) return undefined;
    return unavailableTitle(card, ids[0]);
}

/** "<name> unavailable, nothing changed", or "<id> not found, nothing changed" for an unknown id. */
export function unavailableTitle(card: XiaomiVacuumMapCard, entityId: string): string {
    const state = card.hass?.states?.[entityId];
    if (!state) {
        return card._localize(["feedback.not_found_unchanged", "{0}", entityId]);
    }
    // Named as the card's tiles name an entity (Home Assistant's own entity name where it has one).
    const name = computeEntityName(card.hass, state) || entityId;
    return card._localize(["feedback.unavailable_unchanged", "{0}", name] as [string, string, string]);
}

/**
 * The colours the controls' activity uses, as properties on the card, read from the theme only while
 * a control shows them: the success fill under a check (`successFill`: deepened so a white check
 * reads on it) and the busy ring of a tile or the preset's name (`busyRing`).
 */
export function activityStyle(card: XiaomiVacuumMapCard): string {
    const states = Object.values(card.activityStates);
    const themed = card.shadowRoot?.querySelector("ha-card");
    const success = states.includes("success") ? successFill(themed) : undefined;
    const busy = states.includes("busy") ? busyRing(themed) : undefined;
    return `${success ? ` --map-card-internal-activity-success-fill: ${success};` : ""}${
        busy ? ` --map-card-internal-activity-busy-ring: ${busy};` : ""
    }`;
}
