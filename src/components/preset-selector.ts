import { css, CSSResultGroup, html, nothing, TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";

import { CardPresetConfig } from "../types/types";
import { RootlessLitElement } from "./rootless-lit-element";
import type { ActivityState } from "../card/control-activity";
import { busyGlyph } from "../card/control-feedback";

@customElement("better-xvmc-preset-selector")
export class PresetSelector extends RootlessLitElement {
    @property({ attribute: false })
    private availablePresets!: CardPresetConfig[];

    @property({ attribute: false })
    private availablePresetIndex!: number;

    @property({ attribute: false })
    private openPreviousPreset!: () => void;

    @property({ attribute: false })
    private previousPresetIndex!: number;

    @property({ attribute: false })
    private presetActivable!: boolean;

    @property({ attribute: false })
    private presetName!: string;

    @property({ attribute: false })
    private executePresetsActivation!: () => void;

    @property({ attribute: false })
    private openNextPreset!: () => void;

    @property({ attribute: false })
    private nextPresetIndex!: number;

    /** The preset's activation failed: the card's bubble below the name says why. */
    @property({ attribute: false })
    private activationFailed = false;

    /**
     * Its activation is out (a 16 px spinner after the name) or was just accepted (a check there),
     * `control-activity.ts`. Placed beside the name without moving it.
     */
    @property({ attribute: false })
    private activity?: ActivityState;

    public override render(): TemplateResult | void {
        if (this.availablePresets.length < 2) {
            return;
        }
        const rtl = getComputedStyle(this)?.getPropertyValue("direction") === "rtl";
        const activity = this.activity === "busy" || this.activity === "success" ? this.activity : undefined;
        return html`
            <div class="preset-selector-wrapper">
                <div class="preset-selector-icon-wrapper" @click="${this.openPreviousPreset}">
                    <ha-icon
                        icon="mdi:chevron-${rtl ? "right" : "left"}"
                        class="preset-selector-icon ${this.previousPresetIndex === -1 ? "disabled" : ""}">
                    </ha-icon>
                </div>
                <div
                    class="preset-label-wrapper ${this.presetActivable ? "clickable" : ""} ${
                        this.activationFailed ? "feedback-failure feedback-anchor" : ""
                    } ${activity ? `activity-${activity}` : ""}"
                    aria-busy="${activity === "busy" ? "true" : "false"}"
                    @click="${(): void => this.executePresetsActivation()}">
                    <div class="preset-name-row">
                        <div class="preset-label">${this.presetName}</div>
                        ${
                            activity
                                ? html`<span class="preset-activity"
                                      ><ha-icon icon="${activity === "busy" ? busyGlyph() : "mdi:check"}"></ha-icon
                                  ></span>`
                                : nothing
                        }
                    </div>
                    <div class="preset-indicator">
                        ${new Array(this.availablePresets.length).fill(0).map((_, i) => (i === this.availablePresetIndex ? "●" : "○"))}
                    </div>
                </div>
                <div class="preset-selector-icon-wrapper" @click="${this.openNextPreset}">
                    <ha-icon
                        icon="mdi:chevron-${rtl ? "left" : "right"}"
                        class="preset-selector-icon ${this.nextPresetIndex === -1 ? "disabled" : ""}">
                    </ha-icon>
                </div>
            </div>
        `;
    }

    public static override get styles(): CSSResultGroup {
        return css`
          .preset-selector-wrapper {
            width: 100%;
            display: inline-flex;
            align-content: center;
            justify-content: space-between;
            align-items: center;
          }

          .preset-selector-icon-wrapper {
            height: 44px;
            width: 44px;
            display: grid;
            place-items: center;
          }

          .preset-selector-icon {
            cursor: pointer;
          }

          .preset-selector-icon.disabled {
            color: var(--map-card-internal-disabled-text-color);
            cursor: default;
          }

          .preset-label-wrapper {
            display: flex;
            flex-direction: column;
            align-items: center;
          }

          /* A gutter on each side keeps the name centred and holds the activity glyph after it, so
             a long name never pushes the glyph onto the arrows. */
          .preset-name-row {
            position: relative;
            padding-inline: 24px;
          }

          .preset-activity {
            position: absolute;
            inset-inline-end: 4px;
            top: 0;
            bottom: 0;
            display: flex;
            align-items: center;
            --mdc-icon-size: 16px;
          }

          .preset-indicator {
            line-height: 50%;
          }
        `;
    }
}
