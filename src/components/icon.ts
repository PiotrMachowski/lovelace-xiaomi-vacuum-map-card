import { css, CSSResultGroup, html, TemplateResult } from "lit";

import { ActionHandlerFunctionCreator, DropdownIconActionConfig, IconActionConfig } from "../types/types";
import { DropdownIcon } from "./dropdown-icon";
import { customElement, property } from "lit/decorators.js";
import { SingleIcon } from "./single-icon";
import { RootlessLitElement } from "./rootless-lit-element";
import { feedbackKey } from "../card/action-feedback";
import type { ActivityState } from "../card/control-activity";

@customElement("better-xvmc-icon")
export class Icon extends RootlessLitElement {
    @property({ attribute: false })
    private config!: IconActionConfig | DropdownIconActionConfig;

    @property({ attribute: false })
    private isInEditor!: boolean;

    @property({ attribute: false })
    private onAction!: ActionHandlerFunctionCreator;

    @property({ attribute: false })
    private failedKey?: string;

    /** The `feedbackKey` of the icon whose message has words: its bubble is anchored to it. */
    @property({ attribute: false })
    private anchorKey?: string;

    /** What each control shows of its call (`control-activity.ts`), by `feedbackKey`. */
    @property({ attribute: false })
    private activities: Readonly<Record<string, ActivityState>> = {};

    public override render(): TemplateResult {
        if (Array.isArray(this.config)) {
            return html`
                <better-xvmc-dropdown-icon
                    .config=${this.config}
                    .isInEditor=${this.isInEditor}
                    .onAction=${this.onAction}
                    .failed=${this.failedKey !== undefined && this.config.some(i => feedbackKey(i) === this.failedKey)}
                    .anchored=${this.anchorKey !== undefined && this.config.some(i => feedbackKey(i) === this.anchorKey)}
                    .activities=${this.activities}>
                </better-xvmc-dropdown-icon>
        `;
        }
        return html`
            <better-xvmc-single-icon
                .config=${this.config}
                .isInEditor=${this.isInEditor}
                .onAction=${this.onAction}
                .failed=${this.failedKey !== undefined && feedbackKey(this.config) === this.failedKey}
                .anchored=${this.anchorKey !== undefined && feedbackKey(this.config) === this.anchorKey}
                .activity=${this.activities?.[feedbackKey(this.config)]}>
            </better-xvmc-single-icon>
        `;
    }

    public static override get styles(): CSSResultGroup {
        return css`
          ${SingleIcon.styles}
          ${DropdownIcon.styles}
        `;
    }
}
