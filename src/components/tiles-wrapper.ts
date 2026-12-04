import { css, CSSResultGroup, html, TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { ActionHandlerFunctionCreator, TileConfig, VariablesStorage } from "../types/types";
import { HomeAssistantFixed } from "../types/fixes";
import { RootlessLitElement } from "./rootless-lit-element";
import { Tile } from "./tile";
import { feedbackKey } from "../card/action-feedback";
import type { ActivityState } from "../card/control-activity";

@customElement("better-xvmc-tiles-wrapper")
export class TilesWrapper extends RootlessLitElement {
    @property({ attribute: false })
    private tiles!: TileConfig[] | undefined;

    @property({ attribute: false })
    private hass!: HomeAssistantFixed;

    @property({ attribute: false })
    private isInEditor!: boolean;

    @property({ attribute: false })
    private onAction!: ActionHandlerFunctionCreator;

    @property({ attribute: false })
    private internalVariables!: VariablesStorage;

    /** The `feedbackKey` of the tile whose action failed, while the card says so. */
    @property({ attribute: false })
    private failedKey?: string;

    /** The `feedbackKey` of the tile whose message has words: its bubble is anchored to it. */
    @property({ attribute: false })
    private anchorKey?: string;

    /** What each control shows of its call (`control-activity.ts`), by `feedbackKey`. */
    @property({ attribute: false })
    private activities: Readonly<Record<string, ActivityState>> = {};

    protected override render(): TemplateResult | void {
        if ((this.tiles?.length ?? 0) === 0) {
            return;
        }
        return html`
                <div class="tiles-wrapper">
                    ${this.tiles?.map(
                        tile => html`
                        <better-xvmc-tile
                            .hass=${this.hass}
                            .config=${tile}
                            .isInEditor=${this.isInEditor}
                            .onAction=${this.onAction}
                            .internalVariables=${this.internalVariables}
                            .failed=${this.failedKey !== undefined && feedbackKey(tile) === this.failedKey}
                            .anchored=${this.anchorKey !== undefined && feedbackKey(tile) === this.anchorKey}
                            .activity=${this.activities?.[feedbackKey(tile)]}
                        ></better-xvmc-tile>
                    `,
                    )}
        `;
    }

    public static override get styles(): CSSResultGroup {
        return css`
          .tiles-wrapper {
            display: flex;
            flex-wrap: wrap;
            justify-content: space-evenly;
            align-items: stretch;
            gap: 5px;
          }

          ${Tile.styles}
        `;
    }
}
