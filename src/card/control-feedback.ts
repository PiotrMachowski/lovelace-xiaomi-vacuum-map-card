import { css, html, nothing, TemplateResult } from "lit";

import { cssRgb, deepenForWhite, parseCssColor, readableOn } from "../model/room-pill-palette";
import type { ActivityState } from "./control-activity";

/**
 * Feedback on a control, where the user tapped (AGENTS.md, "Feedback on the card"): the control says
 * what it is doing and then how it went, on itself, never only in Home Assistant's notification at
 * the bottom of the window. The map refresh control is the first user; any control that runs
 * something can take the same pieces:
 *
 * - `ControlFeedback` holds the result on the control and takes it back to rest once it has been on
 *   screen long enough to read: never while its reason is open, while a mouse rests on the control
 *   or while the tab is hidden. A tap on a result opens its reason or dismisses it.
 * - `renderFeedbackContent` draws the control's icon, its words and the small trailing icon of a
 *   result with a reason; `renderFeedbackStatus` is the polite live region that says the same.
 * - `feedbackColours` gives a tone its colours from the theme, readable at 4.5:1.
 * - `controlFeedbackStyles` is their CSS; the control lays itself out (`.feedback-control`).
 */

export type FeedbackTone = "rest" | "busy" | "success" | "neutral" | "failure";

/** What a control says: busy ("Refreshing map…") or a result ("Map updated", a failure and why). */
export interface FeedbackMessage {
    tone: FeedbackTone;
    icon: string;
    /** The words on the control. */
    title: string;
    /** Why it failed: one tap away on the control, and part of its accessible name from the start. */
    reason?: string;
    /**
     * Shown in the card's flow, as a line under its control's row, instead of floating over the
     * rows around it: for a message that may stay while Home Assistant keeps the call, which must
     * cover no other control (`control-activity.ts`, "still waiting").
     */
    inline?: boolean;
    /**
     * How long this message stays, in ms, in place of the control's duration for its tone: a
     * refusal that carries no reason needs less time than a failure with one, and an icon-only
     * success less still.
     */
    duration?: number;
}

/** How long a result stays on its control, by tone. */
export interface FeedbackDurations {
    /** A result that needs no action. */
    result: number;
    /** A failure: it carries a reason worth reading. */
    failure: number;
    /** After a mouse that held a result leaves it, the least time it still stays. */
    resume: number;
}

/** A result on the control. */
interface ShownResult {
    message: FeedbackMessage;
    /** Its reason is open; it stays until it is dismissed. */
    expanded: boolean;
    /** When it goes back to rest; undefined while held (open, hovered, hidden tab). */
    deadline?: number;
    /** What was left of its time when it was last held. */
    remaining: number;
    timer?: number;
}

/**
 * The result a control shows, and its way back to rest. `host` re-renders the control (the card's
 * `requestUpdate`).
 */
export class ControlFeedback {
    private shown?: ShownResult;
    /** A mouse pointer is on the control: tracked at all times, so a result that appears under it is held. */
    private pointerInside = false;

    constructor(
        private readonly host: { requestUpdate(): void },
        private readonly durations: FeedbackDurations,
    ) {}

    /** The result on the control, if any. */
    get message(): FeedbackMessage | undefined {
        return this.shown?.message;
    }

    get expanded(): boolean {
        return this.shown?.expanded ?? false;
    }

    /** Puts a result on the control, replacing any other. */
    show(message: FeedbackMessage): void {
        this.clearTimer();
        this.shown = { message, expanded: false, remaining: this.durationOf(message) };
        this.count();
        this.host.requestUpdate();
    }

    /** Changes what the result says, keeping it on screen for at least its full time from now. */
    update(message: FeedbackMessage): void {
        if (!this.shown) return this.show(message);
        this.clearTimer();
        this.shown.message = message;
        // An opened reason stays open only if the new message has one: otherwise nothing would show
        // why it stays, and it would never go.
        this.shown.expanded = this.shown.expanded && !!message.reason;
        this.shown.remaining = this.durationOf(message);
        this.count();
        this.host.requestUpdate();
    }

    /** Takes the result off the control at once. */
    dismiss(): void {
        if (!this.shown) return;
        this.clearTimer();
        this.shown = undefined;
        this.host.requestUpdate();
    }

    /**
     * A tap or key press on the control. Returns false at rest, where the control does its own
     * action; on a result it opens the reason first, otherwise dismisses it (a tap on a message
     * never repeats the action) and returns true.
     */
    activate(): boolean {
        const shown = this.shown;
        if (!shown) return false;
        if (shown.message.reason && !shown.expanded) {
            this.hold();
            shown.expanded = true;
            this.host.requestUpdate();
            return true;
        }
        this.dismiss();
        return true;
    }

    /**
     * The tab was hidden or shown (`visibilitychange`): a result does not count down while nobody can
     * see it, and counts what was left of it once the tab is back.
     */
    visibilityChanged(): void {
        if (!this.shown) return;
        if (document.hidden) this.hold();
        else if (this.shown.deadline === undefined) this.count();
    }

    /**
     * The control is gone (the card left the page, or the control is no longer drawn): no result,
     * and no mouse on it, as no `pointerleave` will come for the one that was there.
     */
    reset(): void {
        this.pointerInside = false;
        this.dismiss();
    }

    pointerEnter(event: PointerEvent): void {
        if (event.pointerType !== "mouse") return;
        this.pointerInside = true;
        if (this.shown) this.hold();
    }

    pointerLeave(event: PointerEvent): void {
        if (event.pointerType !== "mouse") return;
        this.pointerInside = false;
        const shown = this.shown;
        // Only a result that was held by this pointer resumes: one that is counting keeps its time.
        if (!shown || shown.deadline !== undefined) return;
        shown.remaining = Math.max(shown.remaining, this.durations.resume);
        this.count();
    }

    /** What a screen reader hears: the words and, for a failure, why. */
    static spoken(message: FeedbackMessage | undefined): string {
        return message ? [message.title, message.reason].filter(Boolean).join(": ") : "";
    }

    /** How long a message stays: its own duration, or the control's for its tone. */
    private durationOf(message: FeedbackMessage): number {
        return message.duration ?? (message.tone === "failure" ? this.durations.failure : this.durations.result);
    }

    /**
     * Counts down what is left, unless something holds the result. A busy message never counts
     * down: it stays until the result replaces it (`update`) or the control takes it away.
     */
    private count(): void {
        const shown = this.shown;
        if (!shown) return;
        this.clearTimer();
        if (shown.message.tone === "busy" || shown.expanded || this.pointerInside || document.hidden) return;
        shown.deadline = Date.now() + shown.remaining;
        shown.timer = window.setTimeout(() => {
            if (this.shown !== shown) return;
            this.shown = undefined;
            this.host.requestUpdate();
        }, shown.remaining);
    }

    /** Stops the count and keeps what is left of it. */
    private hold(): void {
        const shown = this.shown;
        if (!shown) return;
        if (shown.deadline !== undefined) shown.remaining = Math.max(0, shown.deadline - Date.now());
        this.clearTimer();
    }

    private clearTimer(): void {
        const shown = this.shown;
        if (!shown) return;
        if (shown.timer !== undefined) window.clearTimeout(shown.timer);
        shown.timer = undefined;
        shown.deadline = undefined;
    }
}

/**
 * The control's insides: its icon, its words (and an opened reason below them), and the small
 * trailing chevron of a result with a reason (down: there is more; up: fold it away). The words
 * are hidden from screen readers: the control's name says them (`aria-label`), and
 * `renderFeedbackStatus` announces them.
 */
export function renderFeedbackContent(
    message: FeedbackMessage | undefined,
    restIcon: string,
    expanded = false,
): TemplateResult {
    if (!message || message.tone === "rest" || !message.title) {
        return html`<ha-icon class="feedback-icon" icon="${message?.icon ?? restIcon}"></ha-icon>`;
    }
    return html`<ha-icon class="feedback-icon" icon="${message.icon}"></ha-icon
        ><span class="feedback-text" dir="auto" aria-hidden="true"
            ><span class="feedback-title">${message.title}</span>${
                message.reason && expanded ? html`<span class="feedback-reason">${message.reason}</span>` : nothing
            }</span
        >${
            message.reason
                ? html`<ha-icon
                      class="feedback-trailing"
                      icon="${expanded ? "mdi:chevron-up" : "mdi:chevron-down"}"></ha-icon>`
                : nothing
        }`;
}

/** The polite live region beside the control; it must stay in the DOM so a change is announced. */
export function renderFeedbackStatus(message: FeedbackMessage | undefined): TemplateResult {
    return html`<span class="feedback-status" role="status" aria-live="polite">${ControlFeedback.spoken(message)}</span>`;
}

/** The classes of a control for a message: its tone, and whether it shows words or an opened reason. */
export function feedbackClasses(message: FeedbackMessage | undefined, expanded: boolean): string {
    const tone = message?.tone ?? "rest";
    return [
        "feedback-control",
        `feedback-tone-${tone}`,
        tone !== "rest" && message?.title ? "feedback-expanded" : "",
        message?.reason ? "feedback-has-trailing" : "",
        message?.reason && expanded ? "feedback-open" : "",
    ]
        .filter(Boolean)
        .join(" ");
}

/**
 * A tone's colours, read from the theme on every render so a theme switch is followed. Success and
 * failure use the run button's colours (the theme's success and error colours), deepened just enough
 * for white words to read at 4.5:1: the run button only draws an icon on them, which needs 3:1, and
 * Home Assistant's default green and red are below 4.5:1 with white. Busy and neutral keep the
 * control's own surface (the lock's and the zoom group's), with its text colour swapped for black or
 * white where a theme pairs them unreadably. `themed` is any element inside the card's theme scope.
 */
export function feedbackColours(
    themed: Element | null | undefined,
    tone: FeedbackTone,
    surface: FeedbackSurface = CONTROL_SURFACE,
): string {
    if (tone === "rest" || !themed) return "";
    const style = getComputedStyle(themed);
    const read = (property: string) => parseCssColor(style.getPropertyValue(property).trim());
    if (tone === "success" || tone === "failure") {
        const fill = read(
            tone === "success" ? "--map-card-internal-run-success-color" : "--map-card-internal-run-failure-color",
        );
        return fill ? `background-color: ${cssRgb(deepenForWhite(fill))}; color: #fff;` : "";
    }
    const fill = read(surface.background);
    if (!fill) return "";
    return `color: ${cssRgb(readableOn(fill, read(surface.text)))};`;
}

/**
 * The success fill for a control's icon-only check (`control-activity.ts`): the theme's success
 * colour, deepened as `feedbackColours` does so a white check reads on it. Undefined when the theme
 * gives none.
 */
export function successFill(themed: Element | null | undefined): string | undefined {
    return deepenedThemeColor(themed, "--map-card-internal-run-success-color");
}

/**
 * The activity a control draws on itself (`control-activity.ts`): busy or its success. A dropdown's
 * held value shows as its chosen entry instead, so it draws nothing here.
 */
export function drawnActivity(state: ActivityState | undefined): "busy" | "success" | undefined {
    return state === "busy" || state === "success" ? state : undefined;
}

/**
 * The glyph of a busy control: the run button's spinner, or, when the user asked for reduced motion
 * and it would not turn, an hourglass, so a still arc never passes for an icon.
 */
export function busyGlyph(): string {
    const reduced =
        typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
    return reduced ? "mdi:timer-sand" : "mdi:loading";
}

/**
 * The ring a tile or the preset's name wears while its call is out (`control-activity.ts`): the
 * card's primary colour, the run button's, deepened as the success fill is, so it stands out from
 * a light card at 4.5:1 and, at that depth, from a dark one at 3:1.
 */
export function busyRing(themed: Element | null | undefined): string | undefined {
    return deepenedThemeColor(themed, "--map-card-internal-primary-color");
}

/** The theme colour `property` of `themed`, deepened so a white glyph reads on it; undefined when unset. */
function deepenedThemeColor(themed: Element | null | undefined, property: string): string | undefined {
    if (!themed) return undefined;
    const color = parseCssColor(getComputedStyle(themed).getPropertyValue(property).trim());
    return color ? cssRgb(deepenForWhite(color)) : undefined;
}

/** The theme properties of the surface a busy or neutral message keeps (its control's own). */
export interface FeedbackSurface {
    background: string;
    text: string;
}

/** The surface of the map's controls (the lock, the zoom group, the refresh control). */
export const CONTROL_SURFACE: FeedbackSurface = {
    background: "--map-card-internal-secondary-color",
    text: "--map-card-internal-secondary-text-color",
};

/** The run button's surface. */
export const RUN_SURFACE: FeedbackSurface = {
    background: "--map-card-internal-primary-color",
    text: "--map-card-internal-primary-text-color",
};

/**
 * The feedback pieces' CSS. A control with `.feedback-control` grows from its icon into a pill with
 * words, and into a rounded box when a reason is open; it caps its own width (`max-width`).
 */
export const controlFeedbackStyles = css`
    .feedback-control {
        box-sizing: border-box;
        min-width: 36px;
        width: auto;
        height: auto;
        min-height: 36px;
        gap: 6px;
        justify-content: flex-start;
        padding: 6px;
        transition:
            background-color var(--map-card-internal-transitions-duration),
            color var(--map-card-internal-transitions-duration),
            box-shadow var(--map-card-internal-transitions-duration);
    }

    .feedback-control.feedback-expanded {
        padding-inline-end: 12px;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
    }

    .feedback-control.feedback-expanded.feedback-has-trailing {
        padding-inline-end: 8px;
    }

    .feedback-control.feedback-open {
        align-items: flex-start;
        border-radius: 12px;
    }

    .feedback-icon,
    .feedback-trailing {
        flex: none;
    }

    .feedback-trailing {
        --mdc-icon-size: 18px;
        margin-top: 3px;
        opacity: 0.85;
    }

    .feedback-text {
        display: flex;
        flex-direction: column;
        min-width: 0;
        font-size: 14px;
        font-weight: 500;
        line-height: 18px;
        padding-top: 3px;
        padding-bottom: 3px;
        overflow-wrap: anywhere;
        animation: feedback-reveal var(--map-card-internal-transitions-duration) ease-out;
    }

    /* A long reason (Home Assistant's message, a template error) scrolls inside its message
       after six lines instead of covering the map or the controls. */
    .feedback-reason {
        font-size: 13px;
        font-weight: 400;
        line-height: 17px;
        margin-top: 2px;
        max-height: 102px;
        overflow-y: auto;
        overscroll-behavior: contain;
    }

    @keyframes feedback-reveal {
        from {
            opacity: 0;
            transform: translateX(8px);
        }
        to {
            opacity: 1;
            transform: none;
        }
    }

    .feedback-control.feedback-tone-busy {
        cursor: default;
    }

    /* The run button's spinner: the same icon, keyframes and speed. */
    .feedback-control.feedback-tone-busy .feedback-icon {
        animation: run-spin 1s linear infinite;
    }

    /* For a screen reader only: what the control is doing and how it went. */
    .feedback-status {
        position: absolute;
        width: 1px;
        height: 1px;
        margin: -1px;
        padding: 0;
        border: 0;
        overflow: hidden;
        clip: rect(0 0 0 0);
        white-space: nowrap;
    }

    @media (prefers-reduced-motion: reduce) {
        .feedback-control,
        .feedback-text,
        .feedback-control.feedback-tone-busy .feedback-icon {
            animation: none;
            transition: none;
        }
    }
`;
