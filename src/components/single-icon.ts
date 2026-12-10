import { css, CSSResultGroup, html, nothing, TemplateResult } from "lit";
import { styleMap } from "lit/directives/style-map.js";
import { hasAction } from "custom-card-helpers";

import { actionHandler } from "../action-handler-directive";
import { ActionHandlerFunctionCreator, IconActionConfig } from "../types/types";
import { customElement, property } from "lit/decorators.js";
import { RootlessLitElement } from "./rootless-lit-element";
import type { ActivityState } from "../card/control-activity";
import { busyGlyph, drawnActivity } from "../card/control-feedback";
import { editorTitle } from "../utils";

@customElement("better-xvmc-single-icon")
export class SingleIcon extends RootlessLitElement {
    @property({ attribute: false })
    private config!: IconActionConfig;

    @property({ attribute: false })
    private isInEditor!: boolean;

    @property({ attribute: false })
    private onAction!: ActionHandlerFunctionCreator;

    /** Its action failed: it takes the failure colour, and the card's bubble below it says why. */
    @property({ attribute: false })
    private failed = false;

    /** It shows a message with words (a failure, or "nothing changed"): the bubble points at it. */
    @property({ attribute: false })
    private anchored = false;

    /**
     * Its call is out (busy: the run button's spinner) or was just accepted (success: a white check
     * on the success fill), `control-activity.ts`. Its name stays; the card's live region says it.
     */
    @property({ attribute: false })
    private activity?: ActivityState;

    public override render(): TemplateResult {
        const drawn = drawnActivity(this.activity);
        const classes = [
            "single-icon clickable ripple",
            this.failed ? "feedback-failure" : "",
            this.failed || this.anchored ? "feedback-anchor" : "",
            drawn ? `activity-${drawn}` : "",
        ].join(" ");
        const glyph =
            this.activity === "busy" ? busyGlyph() : this.activity === "success" ? "mdi:check" : this.config.icon;
        const name = this.config.tooltip ?? this.config.label;
        return html`
            <paper-button
                class="${classes}"
                role="button"
                tabindex="0"
                aria-label="${name || nothing}"
                aria-busy="${this.activity === "busy" ? "true" : "false"}"
                .title=${editorTitle(this.isInEditor, "icon_id", this.config.icon_id, this.config.tooltip)}
                data-icon-id=${this.config.icon_id ?? nothing}
                style=${styleMap(this.config.colorVariables ?? {})}
                @action=${this.onAction(this.config)}
                .actionHandler=${actionHandler({
                    hasHold: hasAction(this.config?.hold_action),
                    hasDoubleClick: hasAction(this.config?.double_tap_action),
                })}>
                <ha-icon icon="${glyph}"></ha-icon>
            </paper-button>
        `;
    }

    public static override get styles(): CSSResultGroup {
        return css`
          .single-icon {
            float: left;
            width: 50px;
            height: 50px;
            display: flex;
            justify-content: center;
            align-items: center;
            background-color: var(--map-card-icon-background-color, transparent);
            color: var(--map-card-icon-color, currentColor);
            border-radius: var(--map-card-internal-big-radius);
          }
        `;
    }
}
