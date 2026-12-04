import type { CardHandle } from "./mount";

/** What the card says about its last action, where, and how (`src/card/action-feedback.ts`). */
export interface CardMessage {
    /** `run` (the run button), `map` (the map's pill) or `control` (an icon, a tile, the preset name). */
    place?: string;
    tone: string;
    title: string;
    reason?: string;
}

/**
 * The message the card shows about its last action, or undefined when it shows none. Every result
 * of a card action is shown on the card (AGENTS.md, "Feedback on the card"); `card-feedback.test.ts`
 * proves each message is drawn at its control, so logic tests can read it here.
 */
export function cardMessage(card: CardHandle): CardMessage | undefined {
    const element = card.element as unknown as {
        actionFeedback?: { message?: { tone: string; title: string; reason?: string } };
        actionFeedbackPlace?: { kind: string };
    };
    const message = element.actionFeedback?.message;
    if (!message) return undefined;
    return {
        place: element.actionFeedbackPlace?.kind,
        tone: message.tone,
        title: message.title,
        ...(message.reason ? { reason: message.reason } : {}),
    };
}
