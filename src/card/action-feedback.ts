import { forwardHaptic } from "custom-card-helpers";
import { html, nothing, TemplateResult } from "lit";

import type { ActionableObjectConfig } from "../types/types";
import { activityAt, activityVariantAt } from "./control-activity";
import type { XiaomiVacuumMapCard } from "../xiaomi-vacuum-map-card";
import {
    busyGlyph,
    ControlFeedback,
    CONTROL_SURFACE,
    feedbackClasses,
    feedbackColours,
    FeedbackMessage,
    renderFeedbackContent,
    RUN_SURFACE,
} from "./control-feedback";

/**
 * What came of a card action, shown on the card where the user tapped (AGENTS.md, "Feedback on the
 * card"), never in Home Assistant's window notification:
 *
 * - the run button grows into a pill with the words on its own row, from its inline-end edge toward
 *   the mode's name, which stays readable, and down when the words wrap; below the row when the
 *   row has too little room (`run`);
 * - a tap on the map (a `run_immediately` mode, a `state_entity` toggle) answers in a pill in the
 *   map's bottom-left corner (`map`), and so does the preset, which switches the map;
 * - an icon, a tile or the preset name turns the failure colour itself; an icon or tile says why
 *   in a bubble anchored to it, below it or above it when there is no room; nothing covers the
 *   control (`control`).
 *
 * A floating message never covers the map, so it never covers the map's own controls: it stays in
 * the part of the card beside its control, pushed and capped to fit, scrolling when it must.
 *
 * One message at a time per card: the latest action's replaces an older one. A message leaves
 * after its time (`ACTION_REFUSAL_MS` for a refusal without a reason, `ACTION_FAILURE_MS` for a
 * failure with one, held while its reason is open, a mouse rests on it or the tab is hidden), at a
 * second tap on it, at Esc, or at a pointerdown anywhere else on the card. A tap on the control that
 * shows a message, or on the message, opens its reason or dismisses it and never repeats the
 * action. The run pill and the bubbles float in one layer of the card, so the horizontal layout's
 * scrolling controls column cannot clip them.
 */

/** How long a refusal without a reason stays (nothing selected, the vacuum unavailable). */
export const ACTION_REFUSAL_MS = 4000;
/** How long a failure with a reason stays. */
export const ACTION_FAILURE_MS = 10000;
/** After a mouse that held a message leaves it, the least time it still stays. */
export const ACTION_RESUME_MS = 2000;

/** Where a message is shown. */
export type FeedbackPlace =
    /** The run button. */
    | { kind: "run" }
    /** The map's own pill, for a tap on the map. */
    | { kind: "map" }
    /** An icon, a tile or the preset name, by its `feedbackKey`. */
    | { kind: "control"; key: string };

export const RUN_PLACE: FeedbackPlace = { kind: "run" };
export const MAP_PLACE: FeedbackPlace = { kind: "map" };
export const PRESET_KEY = "preset";
export const PRESET_PLACE: FeedbackPlace = { kind: "control", key: PRESET_KEY };

/** A failure of a service call: where it is shown and what it is called there. */
export interface FailureReport {
    place: FeedbackPlace;
    /** The message's words; the call's reason goes behind its chevron. */
    title: string;
}

export function createActionFeedback(card: XiaomiVacuumMapCard): ControlFeedback {
    return new ControlFeedback(card, {
        result: ACTION_REFUSAL_MS,
        failure: ACTION_FAILURE_MS,
        resume: ACTION_RESUME_MS,
    });
}

function samePlace(a: FeedbackPlace | undefined, b: FeedbackPlace): boolean {
    if (!a || a.kind !== b.kind) return false;
    return a.kind !== "control" || a.key === (b as { key: string }).key;
}

/** Shows a message at a place, replacing whatever message the card showed. */
export function showActionFeedback(card: XiaomiVacuumMapCard, place: FeedbackPlace, message: FeedbackMessage): void {
    card.actionFeedbackPlace = place;
    // The message's words take over the live region; an older activity's words must not come back
    // when it goes.
    card.activityAnnouncement = "";
    card.actionFeedback.show(message);
}

/** The message shown at a place, if any. */
export function feedbackAt(card: XiaomiVacuumMapCard, place: FeedbackPlace): FeedbackMessage | undefined {
    const message = card.actionFeedback.message;
    return message && samePlace(card.actionFeedbackPlace, place) ? message : undefined;
}

/** Whether a message has words to show (an icon-only success has none and covers nothing). */
function hasWords(message: FeedbackMessage | undefined): message is FeedbackMessage {
    return !!message && (message.tone === "neutral" || message.tone === "failure");
}

/**
 * A tap, hold or key press on a control. When the control shows a message with words, opens its
 * reason or dismisses it and returns true: the control must not act, so a tap on a failed control
 * never repeats what just failed. Returns false otherwise, and the control does its own action.
 */
export function activateFeedbackAt(card: XiaomiVacuumMapCard, place: FeedbackPlace): boolean {
    if (!hasWords(feedbackAt(card, place))) return false;
    return card.actionFeedback.activate();
}

/** Takes the message at a place away, if it is there (a later success of the same control). */
export function dismissFeedbackAt(card: XiaomiVacuumMapCard, place: FeedbackPlace): void {
    if (feedbackAt(card, place)) card.actionFeedback.dismiss();
}

/** A refusal or failure, with the haptic that goes with it. */
export function reportFeedback(card: XiaomiVacuumMapCard, place: FeedbackPlace, message: FeedbackMessage): void {
    forwardHaptic(message.tone === "failure" ? "failure" : "selection");
    showActionFeedback(card, place, message);
    // A run's refusal or failure is about the selection it was given (`selectionChanged`).
    card.runFeedbackSelection = place.kind === "run" ? selectionKey(card) : undefined;
}

function selectionKey(card: XiaomiVacuumMapCard): string {
    return JSON.stringify(card._getSelection(card._getCurrentMode()).selection ?? []);
}

/**
 * The selection changed: a run button's refusal or failure was about the selection before, so it
 * goes ("select something first" once something is selected), and the next tap runs. Its icon-only
 * success is left alone; a run that went through clears its own selection.
 */
export function selectionChangedFeedback(card: XiaomiVacuumMapCard): void {
    if (card.runFeedbackSelection === undefined) return;
    if (!hasWords(feedbackAt(card, RUN_PLACE))) {
        card.runFeedbackSelection = undefined;
        return;
    }
    if (selectionKey(card) === card.runFeedbackSelection) return;
    card.runFeedbackSelection = undefined;
    card.actionFeedback.dismiss();
}

/** A failure with Home Assistant's reason behind its chevron. */
export function failureMessage(title: string, reason?: string): FeedbackMessage {
    return { tone: "failure", icon: "mdi:close", title, reason: reason || undefined };
}

/** A failed service call, reported where `report` says. */
export function reportFailure(card: XiaomiVacuumMapCard, report: FailureReport, reason?: string): void {
    reportFeedback(card, report.place, failureMessage(report.title, reason));
}

/**
 * The stable identity of an icon or tile across renders (generated icons and tiles are rebuilt on
 * every registry update, and a menu icon is one entry per value): its id, or what it shows and does.
 */
export function feedbackKey(config: ActionableObjectConfig | undefined): string {
    if (!config) return "";
    const c = config as Record<string, unknown>;
    if (typeof c.icon_id === "string") return `icon:${c.icon_id}`;
    if (typeof c.tile_id === "string") return `tile:${c.tile_id}`;
    return JSON.stringify([
        c.icon,
        c.entity,
        c.attribute,
        c.label,
        c.tooltip,
        c.tap_action,
        c.hold_action,
        c.double_tap_action,
    ]);
}

/** The key of the icon or tile that shows a failure, for the components to mark it. */
export function failedControlKey(card: XiaomiVacuumMapCard): string | undefined {
    const place = card.actionFeedbackPlace;
    return place?.kind === "control" && card.actionFeedback.message?.tone === "failure" ? place.key : undefined;
}

/**
 * The key of the icon or tile whose message has words (a failure, or a neutral "nothing changed"):
 * its bubble is anchored to it. Only a failure also turns it the failure colour.
 */
export function anchoredControlKey(card: XiaomiVacuumMapCard): string | undefined {
    const place = card.actionFeedbackPlace;
    return place?.kind === "control" && hasWords(card.actionFeedback.message) ? place.key : undefined;
}

/**
 * The run pill or an anchored bubble, in one layer over the card. Hidden until
 * `positionFloatingFeedback` has placed it against its control.
 */
export function renderFloatingFeedback(card: XiaomiVacuumMapCard): TemplateResult {
    const place = card.actionFeedbackPlace;
    const message = card.actionFeedback.message;
    const floating = hasWords(message) && !!place && floats(place) && !message.inline;
    if (!floating) return html`<div class="floating-feedback-layer"></div>`;
    const expanded = card.actionFeedback.expanded;
    const run = place.kind === "run";
    const classes = [
        "floating-feedback",
        "feedback-hit",
        run ? "run-feedback" : "anchored-feedback",
        feedbackClasses(message, expanded),
        "clickable",
    ].join(" ");
    const themed = card.shadowRoot?.querySelector("ha-card");
    return html`<div class="floating-feedback-layer">
        <div
            class="${classes}"
            style="visibility: hidden; ${feedbackColours(themed, message.tone, run ? RUN_SURFACE : CONTROL_SURFACE)}"
            aria-hidden="true"
            @click="${() => card.actionFeedback.activate()}"
            @pointerenter="${(e: PointerEvent) => card.actionFeedback.pointerEnter(e)}"
            @pointerleave="${(e: PointerEvent) => card.actionFeedback.pointerLeave(e)}">
            ${run ? nothing : html`<span class="feedback-arrow"></span>`}
            ${renderFeedbackContent(message, message.icon, expanded)}
        </div>
    </div>`;
}

/**
 * A message that does not float (`FeedbackMessage.inline`), as a line in the card's flow right under
 * the row of `controls` (the icons or the tiles) when its control is one of them: it pushes the rows
 * below down instead of covering them, wherever the row is, and goes with the message.
 */
export function renderInlineFeedback(
    card: XiaomiVacuumMapCard,
    controls: readonly ActionableObjectConfig[] | undefined,
): TemplateResult | typeof nothing {
    const place = card.actionFeedbackPlace;
    const message = card.actionFeedback.message;
    if (!hasWords(message) || !message.inline || place?.kind !== "control") return nothing;
    if (!controls?.some(control => feedbackKey(control) === place.key)) return nothing;
    return html`<div class="inline-feedback-row">
        <div
            class="inline-feedback feedback-hit clickable ${feedbackClasses(message, card.actionFeedback.expanded)}"
            style="${feedbackColours(card.shadowRoot?.querySelector("ha-card"), message.tone, CONTROL_SURFACE)}"
            aria-hidden="true"
            @click="${() => card.actionFeedback.activate()}">
            ${renderFeedbackContent(message, message.icon, card.actionFeedback.expanded)}
        </div>
    </div>`;
}

/**
 * Whether a place's words float against its control. The map's taps and the preset (it switches
 * the map, and above the map there is only its own row) answer in the map's pill instead.
 */
function floats(place: FeedbackPlace): boolean {
    return place.kind === "run" || (place.kind === "control" && place.key !== PRESET_KEY);
}

/**
 * The map's pill for a tap on the map or the preset, in the map overlay's bottom-left corner: a
 * message with words, or else the activity of a map tap (`control-activity.ts`): a `run_immediately`
 * run says "Sending…" and "Sent" as the run button does, a `state_entity` toggle only spins.
 */
export function renderMapFeedback(card: XiaomiVacuumMapCard): TemplateResult | typeof nothing {
    const place = card.actionFeedbackPlace;
    const message = card.actionFeedback.message;
    if (!place || floats(place) || !hasWords(message)) return renderMapActivity(card);
    const expanded = card.actionFeedback.expanded;
    return html`<div
        class="map-feedback feedback-hit standalone-icon-on-map clickable ${feedbackClasses(message, expanded)}"
        style="${feedbackColours(card.shadowRoot?.querySelector("ha-card"), message.tone)}"
        aria-hidden="true"
        @click="${() => card.actionFeedback.activate()}"
        @pointerenter="${(e: PointerEvent) => card.actionFeedback.pointerEnter(e)}"
        @pointerleave="${(e: PointerEvent) => card.actionFeedback.pointerLeave(e)}">
        ${renderFeedbackContent(message, message.icon, expanded)}
    </div>`;
}

function renderMapActivity(card: XiaomiVacuumMapCard): TemplateResult | typeof nothing {
    const state = activityAt(card, MAP_PLACE);
    const variant = activityVariantAt(card, MAP_PLACE);
    if (!state || state === "held") return nothing;
    const run = variant === "run";
    const message: FeedbackMessage =
        state === "busy"
            ? { tone: "busy", icon: busyGlyph(), title: run ? card._localize("feedback.sending") : "" }
            : { tone: "success", icon: "mdi:check", title: run ? card._localize("feedback.sent") : "" };
    return html`<div
        class="map-feedback map-activity standalone-icon-on-map ${feedbackClasses(message, false)}"
        style="${feedbackColours(card.shadowRoot?.querySelector("ha-card"), message.tone)}"
        aria-hidden="true">
        ${renderFeedbackContent(message, message.icon)}
    </div>`;
}

/** The card's polite live region for its action messages. */
export function renderActionFeedbackStatus(card: XiaomiVacuumMapCard): TemplateResult {
    const message = card.actionFeedback.message;
    // A message with words says itself; otherwise a control's activity ("Start: working…", "done").
    const words = hasWords(message) ? ControlFeedback.spoken(message) : card.activityAnnouncement;
    return html`<span class="feedback-status action-feedback-status" role="status" aria-live="polite"
        >${words}</span
    >`;
}

const FLOAT_MARGIN = 8;
const BUBBLE_GAP = 8;
const RUN_PILL_MAX_WIDTH = 360;
const BUBBLE_MAX_WIDTH = 320;
/** The narrowest run pill that still sits on the run button's row; narrower, it opens below it. */
const RUN_PILL_MIN_WIDTH = 160;
/** The least room below the run row for the pill to open there, scrolling: one line of it. */
const RUN_PILL_MIN_HEIGHT = 50;

interface Region {
    top: number;
    bottom: number;
    left: number;
    right: number;
}

/**
 * The part of the card a floating message may cover: the card without the map, on the map's side
 * where its control is. A message never covers the map, so it never covers the map's own controls
 * (the lock, the refresh pill, the zoom group, the map's pill), whatever the width or layout.
 */
function messageRegion(card: XiaomiVacuumMapCard, box: DOMRect, anchor: DOMRect): Region {
    const region = { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
    const map = card.shadowRoot?.querySelector(".map-wrapper")?.getBoundingClientRect();
    if (!map || map.width === 0 || map.height === 0) return region;
    const centre = anchor.left + anchor.width / 2;
    if (centre > map.left && centre < map.right) {
        // Above or below the map (the vertical layout, a stacked horizontal one, the preset row).
        if (anchor.top + anchor.height / 2 >= map.top + map.height / 2) region.top = Math.max(region.top, map.bottom);
        else region.bottom = Math.min(region.bottom, map.top);
    } else {
        // The column beside the map. The horizontal layout's warnings span the row under both.
        if (centre >= map.right) region.left = Math.max(region.left, map.right);
        else region.right = Math.min(region.right, map.left);
        region.top = Math.max(region.top, map.top);
        region.bottom = Math.min(region.bottom, map.bottom);
    }
    return region;
}

/**
 * Where the run pill may start on its row: after the mode's name and after every other button of
 * the mode row (add a zone, undo, clear, the repeats) that shares the run button's row, so the name
 * that says what to select and the buttons that select stay readable and reachable while it shows.
 */
function runRowStart(
    card: XiaomiVacuumMapCard,
    target: DOMRect,
    region: Region,
    rtl: boolean,
    withButtons: boolean,
): number {
    let start = rtl ? region.right - FLOAT_MARGIN : region.left + FLOAT_MARGIN;
    const root = card.shadowRoot;
    if (!root) return start;
    const selector = withButtons
        ? ".map-controls .dropdown-menu-button, .map-controls .map-actions-item:not(.main)"
        : ".map-controls .dropdown-menu-button";
    const neighbours = [...root.querySelectorAll(selector)].map(element => element.getBoundingClientRect());
    for (const box of neighbours) {
        const onRow = box.width > 0 && box.bottom > target.top && box.top < target.bottom;
        const before = rtl ? box.left >= target.right - 1 : box.right <= target.left + 1;
        if (!onRow || !before) continue;
        start = rtl ? Math.min(start, box.left - BUBBLE_GAP) : Math.max(start, box.right + BUBBLE_GAP);
    }
    return start;
}

/**
 * Places the floating message against its control, after the card and its controls have rendered.
 * The controls are never transformed, so their client rectangles are exact. A message whose control
 * is no longer drawn (the mode changed, a conditional icon went away) is taken away.
 *
 * Every placement starts from a reset box: a box still holding its earlier `left` would be measured
 * as narrow as the room right of it, and an opened reason would be placed by that wrong height.
 */
export function positionFloatingFeedback(card: XiaomiVacuumMapCard): void {
    const root = card.shadowRoot;
    const element = root?.querySelector<HTMLElement>(".floating-feedback");
    const layer = root?.querySelector<HTMLElement>(".floating-feedback-layer");
    const place = card.actionFeedbackPlace;
    if (!root || !element || !layer || !place) return;
    const anchor =
        place.kind === "run"
            ? root.querySelector<HTMLElement>(".map-actions-item.main")
            : root.querySelector<HTMLElement>(".feedback-anchor");
    if (!anchor || !anchor.isConnected) {
        card.actionFeedback.dismiss();
        return;
    }
    const box = layer.getBoundingClientRect();
    const target = anchor.getBoundingClientRect();
    const region = messageRegion(card, box, target);
    const style = element.style;
    style.visibility = "hidden";
    style.left = "0px";
    style.top = "0px";
    style.right = "auto";
    style.bottom = "auto";
    style.maxHeight = "none";
    element.classList.remove("feedback-above", "feedback-capped", "feedback-below-row");
    const rtl = getComputedStyle(anchor).direction === "rtl";
    const regionWidth = region.right - region.left - 2 * FLOAT_MARGIN;
    // Box edges are kept as client coordinates until they are written, relative to the layer.
    let left: number;
    let top: number;
    let width: number;
    let height: number;
    let bottomBound = region.bottom - FLOAT_MARGIN;
    let topFloor = region.top + FLOAT_MARGIN;
    if (place.kind === "run") {
        // On the run button's row, from its inline-end edge toward the mode's name and buttons,
        // growing down from the button's top when the words wrap. When the row leaves too little
        // room, just below the row, scrolling when a line fits there but not all of it; otherwise
        // (the run row is the card's last) back on the row over the mode's buttons, where a tap
        // anywhere else or Esc takes it away, and only then narrow and scrolling. The mode's
        // name is never covered, and the pill never rises above the run button.
        const end = rtl ? target.left : target.right;
        const roomTo = (start: number): number => Math.max(0, rtl ? start - end : end - start);
        const roomBesideButtons = roomTo(runRowStart(card, target, region, rtl, true));
        const roomBesideName = roomTo(runRowStart(card, target, region, rtl, false));
        let onRow = roomBesideButtons >= RUN_PILL_MIN_WIDTH;
        let room = roomBesideButtons;
        if (!onRow) {
            style.maxWidth = `${Math.max(0, Math.min(RUN_PILL_MAX_WIDTH, regionWidth))}px`;
            const roomBelow = bottomBound - (target.bottom + BUBBLE_GAP);
            onRow = element.offsetHeight > roomBelow && roomBelow < RUN_PILL_MIN_HEIGHT;
            room = roomBesideName;
        }
        const rowWidth = Math.max(target.width, Math.min(RUN_PILL_MAX_WIDTH, room));
        style.maxWidth = `${Math.max(0, onRow ? rowWidth : Math.min(RUN_PILL_MAX_WIDTH, regionWidth))}px`;
        element.classList.toggle("feedback-below-row", !onRow);
        width = element.offsetWidth;
        height = element.offsetHeight;
        left = rtl ? end : end - width;
        left = Math.max(region.left + FLOAT_MARGIN, Math.min(left, region.right - FLOAT_MARGIN - width));
        // A one-line pill lies over the button; wrapped words grow down from the button's top.
        if (onRow) top = target.top + Math.max(0, (target.height - height) / 2);
        else top = target.bottom + BUBBLE_GAP;
        topFloor = onRow ? target.top : top;
        // A run button scrolled partly out of the horizontal layout's column still gets a line.
        if (bottomBound - topFloor < RUN_PILL_MIN_HEIGHT) {
            topFloor = Math.max(region.top + FLOAT_MARGIN, bottomBound - RUN_PILL_MIN_HEIGHT);
        }
    } else {
        style.maxWidth = `${Math.max(0, Math.min(BUBBLE_MAX_WIDTH, regionWidth))}px`;
        width = element.offsetWidth;
        height = element.offsetHeight;
        const centre = target.left + target.width / 2;
        left = Math.max(region.left + FLOAT_MARGIN, Math.min(centre - width / 2, region.right - FLOAT_MARGIN - width));
        const roomBelow = region.bottom - FLOAT_MARGIN - (target.bottom + BUBBLE_GAP);
        const roomAbove = target.top - BUBBLE_GAP - (region.top + FLOAT_MARGIN);
        // Below; above when it does not fit below but does above; else the side with more room,
        // capped. Above an icon row that can cover the mode row while it is open, never the map.
        const placeAbove = height > roomBelow && (height <= roomAbove || roomAbove > roomBelow);
        top = placeAbove ? target.top - BUBBLE_GAP - height : target.bottom + BUBBLE_GAP;
        if (placeAbove) bottomBound = target.top - BUBBLE_GAP;
        element.classList.toggle("feedback-above", placeAbove);
        element.style.setProperty("--feedback-arrow-x", `${Math.max(14, Math.min(width - 14, centre - left))}px`);
    }
    // Inside its region whatever the room: pushed up from the bottom bound (the region's edge, or
    // the control for a bubble above it) no higher than its floor (the region's top; the run
    // button's row for the run pill), then capped to the room left and scrolled.
    if (top + height > bottomBound) top = bottomBound - height;
    if (top < topFloor) top = topFloor;
    if (height > bottomBound - top) {
        style.maxHeight = `${Math.max(0, bottomBound - top)}px`;
        element.classList.add("feedback-capped");
    }
    style.left = `${left - box.left}px`;
    style.top = `${top - box.top}px`;
    style.visibility = "visible";
}

/**
 * Takes a message away at a pointerdown anywhere on the card but on the message or its control,
 * so a tap that reaches for something else both dismisses it and acts.
 */
export function lightDismiss(card: XiaomiVacuumMapCard, event: Event): void {
    // Any use of the card: a late success no longer pops up out of nowhere (`control-activity.ts`).
    card.lastInteraction = Date.now();
    if (!hasWords(card.actionFeedback.message)) return;
    const hit = event
        .composedPath()
        .some(
            node =>
                node instanceof Element &&
                (node.classList.contains("feedback-hit") ||
                    node.classList.contains("feedback-anchor") ||
                    (card.actionFeedbackPlace?.kind === "run" && node.classList.contains("main"))),
        );
    if (!hit) card.actionFeedback.dismiss();
}

/** Esc takes the message away. */
export function dismissOnEscape(card: XiaomiVacuumMapCard, event: KeyboardEvent): void {
    if (event.key === "Escape" && hasWords(card.actionFeedback.message)) card.actionFeedback.dismiss();
}

/**
 * A scroll of the card or its controls column moves the controls away from a floating message, so
 * it goes. Scrolling a long reason inside the message keeps it.
 */
export function dismissFloatingOnScroll(card: XiaomiVacuumMapCard, event: Event): void {
    const place = card.actionFeedbackPlace;
    const message = card.actionFeedback.message;
    // A line in the card's flow scrolls with its row: a scroll cannot leave it misplaced.
    if (!place || !floats(place) || !hasWords(message) || message.inline) return;
    if (isInsideMessage(event)) return;
    card.actionFeedback.dismiss();
}

function isInsideMessage(event: Event): boolean {
    return event.composedPath().some(node => node instanceof Element && node.classList.contains("feedback-hit"));
}

/**
 * After a render, places the floating message once the controls (their own elements, which render
 * after the card) are drawn, and keeps it placed while the card is resized.
 */
export function scheduleFloatingFeedback(card: XiaomiVacuumMapCard): void {
    revealInlineFeedback(card);
    const haCard = card.shadowRoot?.querySelector("ha-card");
    if (!haCard || !card.shadowRoot?.querySelector(".floating-feedback")) {
        card.floatingFeedbackObserver?.disconnect();
        card.floatingFeedbackObserver = undefined;
        return;
    }
    requestAnimationFrame(() => positionFloatingFeedback(card));
    if (!card.floatingFeedbackObserver && typeof ResizeObserver !== "undefined") {
        card.floatingFeedbackObserver = new ResizeObserver(() => positionFloatingFeedback(card));
        card.floatingFeedbackObserver.observe(haCard);
    }
}

/** The inline messages already brought into view, so a later render never fights the user's scroll. */
const revealed = new WeakSet<FeedbackMessage>();

/**
 * Brings a new inline message into view once, inside the horizontal layout's scrolling controls
 * column only (never the page): there its row can sit at the column's bottom edge, and the line
 * under it below the fold.
 */
function revealInlineFeedback(card: XiaomiVacuumMapCard): void {
    const message = card.actionFeedback.message;
    if (!message?.inline || revealed.has(message)) return;
    const line = card.shadowRoot?.querySelector<HTMLElement>(".inline-feedback");
    if (!line) return;
    revealed.add(message);
    requestAnimationFrame(() => {
        const column = line.closest<HTMLElement>(".controls-wrapper");
        if (!column || column.scrollHeight <= column.clientHeight) return;
        const below = line.getBoundingClientRect().bottom + FLOAT_MARGIN - column.getBoundingClientRect().bottom;
        if (below > 0) column.scrollTop += below;
    });
}
