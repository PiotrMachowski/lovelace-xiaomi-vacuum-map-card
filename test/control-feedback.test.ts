import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ControlFeedback, FeedbackMessage } from "../src/card/control-feedback";

/**
 * The on-card result state on its own, as any control that runs something uses it (the map refresh
 * control first; `test/regressions/map-refresh-button.test.ts` covers it through the card).
 */

const DURATIONS = { result: 3_000, failure: 10_000, resume: 2_000 };
const failure: FeedbackMessage = { tone: "failure", icon: "mdi:alert", title: "Failed", reason: "Why" };
const done: FeedbackMessage = { tone: "success", icon: "mdi:check", title: "Done" };
const mouse = (type: string) => new PointerEvent(type, { pointerType: "mouse" });

describe("ControlFeedback", () => {
    let feedback: ControlFeedback;
    const host = { requestUpdate: vi.fn() };

    beforeEach(() => {
        vi.useFakeTimers();
        feedback = new ControlFeedback(host, DURATIONS);
    });
    afterEach(() => vi.useRealTimers());

    it("closes an opened reason when the result is replaced by one without a reason", () => {
        feedback.show(failure);
        feedback.activate();
        expect(feedback.expanded).toBe(true);
        feedback.update(done);
        expect(feedback.expanded).toBe(false);
        // It counts like any result: nothing is left holding it.
        vi.advanceTimersByTime(DURATIONS.result + 1);
        expect(feedback.message).toBeUndefined();
    });

    it("keeps an opened reason open when the new message has one too", () => {
        feedback.show(failure);
        feedback.activate();
        feedback.update({ ...failure, reason: "Another reason" });
        expect(feedback.expanded).toBe(true);
        vi.advanceTimersByTime(60_000);
        expect(feedback.message?.reason).toBe("Another reason");
    });

    it("forgets a mouse that was on the control when the control goes away", () => {
        feedback.pointerEnter(mouse("pointerenter"));
        feedback.reset();
        // The next result is not held by a mouse that is no longer there.
        feedback.show(done);
        vi.advanceTimersByTime(DURATIONS.result + 1);
        expect(feedback.message).toBeUndefined();
    });

    it("ignores touch and pen pointers: a tap is not a hover", () => {
        feedback.show(done);
        feedback.pointerEnter(new PointerEvent("pointerenter", { pointerType: "touch" }));
        vi.advanceTimersByTime(DURATIONS.result + 1);
        expect(feedback.message).toBeUndefined();
    });
});
