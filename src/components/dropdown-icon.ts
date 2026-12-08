import { css, CSSResultGroup, html, TemplateResult } from "lit";

import { ActionHandlerFunctionCreator, DropdownIconActionConfig } from "../types/types";
import { customElement, property } from "lit/decorators.js";
import { RootlessLitElement } from "./rootless-lit-element";
import { feedbackKey } from "../card/action-feedback";
import type { ActivityState } from "../card/control-activity";
import { busyGlyph } from "../card/control-feedback";
import { editorTitle } from "../utils";

@customElement("better-xvmc-dropdown-icon")
export class DropdownIcon extends RootlessLitElement {
    @property({ attribute: false })
    private config!: DropdownIconActionConfig;

    @property({ attribute: false })
    private isInEditor!: boolean;

    @property({ attribute: false })
    private onAction!: ActionHandlerFunctionCreator;

    /** One of its entries' actions failed: it takes the failure colour, as a single icon does. */
    @property({ attribute: false })
    private failed = false;

    /** One of its entries shows a message with words: the bubble points at it. */
    @property({ attribute: false })
    private anchored = false;

    /** What each control shows of its call (`control-activity.ts`), by `feedbackKey`. */
    @property({ attribute: false })
    private activities: Readonly<Record<string, ActivityState>> = {};

    public override render(): TemplateResult {
        const items = this.config.map(i => {
            return {
                icon: i.icon,
                name: i.label ?? "",
                tooltip: this.isInEditor ? editorTitle(true, "icon_id", i.icon_id, i.tooltip) : i.tooltip,
                id: i.icon_id,
            };
        });
        // The entry whose call is out or just answered: the value the user chose. It never shows a
        // check: on success the chosen value's icon takes the success fill, and it is held until the
        // entity reports it (`control-activity.ts`), so the old value never flashes back.
        const chosen = this.config.findIndex(i => this.activities?.[feedbackKey(i)] !== undefined);
        const activity = chosen >= 0 ? this.activities[feedbackKey(this.config[chosen])] : undefined;
        const selected = this.config.findIndex(i => i.isSelected);
        const currentIndex = activity === "success" || activity === "held" ? chosen : selected;
        const itemClass = `icon-menu-${this.config[0].menu_id}`;
        return html`
            <better-xvmc-dropdown-menu
                .title="${editorTitle(this.isInEditor, "menu_id", this.config[0].menu_id, this.config[currentIndex].tooltip)}"
                .menuId=${this.config[0].menu_id}
                .triggerStyle=${this.config[currentIndex]?.colorVariables}
                .values=${items}
                .currentIndex=${currentIndex}
                .setValue=${(selected: number) => {
                    return this.onAction(this.config[selected])();
                }}
                .renderNameCollapsed=${false}
                .triggerIcon=${activity === "busy" ? busyGlyph() : undefined}
                .busy=${activity === "busy"}
                .additionalClasses=${[
                    itemClass,
                    "dropdown-icon",
                    ...(this.failed ? ["feedback-failure"] : []),
                    ...(this.failed || this.anchored ? ["feedback-anchor"] : []),
                    ...(activity === "busy" || activity === "success" ? [`activity-${activity}`] : []),
                ]}>
            </better-xvmc-dropdown-menu>
        `;
    }

    public static override get styles(): CSSResultGroup {
        return css`
            .dropdown-icon * .dropdown-menu-button-button {
              background-color: var(--map-card-icon-background-color, transparent);
              color: var(--map-card-icon-color, currentColor);
            }
        `;
    }
}
