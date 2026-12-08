import { css, CSSResultGroup, html, TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";

import {
    ActionHandlerFunctionCreator,
    DropdownIconActionConfig,
    IconActionConfig,
    MenuIconActionConfig,
    VariablesStorage,
} from "../types/types";
import { RootlessLitElement } from "./rootless-lit-element";
import type { ActivityState } from "../card/control-activity";
import { HomeAssistantFixed } from "../types/fixes";
import { areConditionsMet } from "../utils";
import { ICON_COLOR_KEYS, resolveColorRules } from "../card/color-rules";
import { Icon } from "./icon";
import { HassEntity } from "home-assistant-js-websocket";
import { localizeAttributeForValue, localizeStateForValue } from "../localize/localize";

@customElement("better-xvmc-icons-wrapper")
export class IconsWrapper extends RootlessLitElement {
    @property({ attribute: false })
    private icons!: (IconActionConfig | DropdownIconActionConfig)[];

    @property({ attribute: false })
    private isInEditor!: boolean;

    @property({ attribute: false })
    private onAction!: ActionHandlerFunctionCreator;

    /** The `feedbackKey` of the icon whose action failed, while the card says so. */
    @property({ attribute: false })
    private failedKey?: string;

    /** The `feedbackKey` of the icon whose message has words: its bubble is anchored to it. */
    @property({ attribute: false })
    private anchorKey?: string;

    /** What each control shows of its call (`control-activity.ts`), by `feedbackKey`. */
    @property({ attribute: false })
    private activities: Readonly<Record<string, ActivityState>> = {};

    /** The icon that has the keyboard focus, and its place in the list. */
    private focused?: { element: Element; index: number };

    public override render(): TemplateResult | void {
        if ((this.icons?.length ?? 0) === 0) {
            return;
        }
        return html`
            <div class="icons-wrapper">
                <div
                    class="icons-list"
                    @focusin=${(e: FocusEvent) => this.rememberFocus(e)}
                    @focusout=${(e: FocusEvent) => this.forgetFocus(e)}>
                    ${this.icons?.map(
                        icon => html`
                                            <better-xvmc-icon
                                                .config=${icon}
                                                .isInEditor=${this.isInEditor}
                                                .onAction=${this.onAction}
                                                .failedKey=${this.failedKey}
                                                .anchorKey=${this.anchorKey}
                                                .activities=${this.activities}
                                            ></better-xvmc-icon>
                                        `,
                    )}
                </div>
            </div>
        `;
    }

    private items(): Element[] {
        return [...this.querySelectorAll(".icons-list > better-xvmc-icon")];
    }

    private rememberFocus(event: FocusEvent): void {
        const target = event.target as Element;
        const index = this.items().findIndex(item => item.contains(target));
        this.focused = index >= 0 ? { element: target, index } : undefined;
    }

    private forgetFocus(event: FocusEvent): void {
        const next = event.relatedTarget as Node | null;
        if (next && !this.contains(next)) this.focused = undefined;
    }

    /**
     * The icon set follows the vacuum (Start gives way to Pause, Stop and Home once it cleans): when
     * the focused icon is gone, the focus moves to the icon in its place, or to the first one,
     * instead of falling to the page, so a keyboard user stays on the controls.
     */
    protected override updated(): void {
        // The icons render after this list; look once they have.
        if (this.focused) window.setTimeout(() => this.restoreFocus(), 0);
    }

    private restoreFocus(): void {
        const focused = this.focused;
        if (!focused || focused.element.isConnected) return;
        const items = this.items();
        const item = items[focused.index] ?? items[0];
        const control = item?.querySelector<HTMLElement>(".single-icon, .dropdown-menu-button-button, [tabindex]");
        this.focused = undefined;
        if (!control) return;
        control.focus();
        this.focused = { element: control, index: items.indexOf(item) };
    }

    public static override get styles(): CSSResultGroup {
        return css`
          .icons-wrapper {
            display: flex;
            justify-content: center;
            align-items: center;
          }

          .icons-list {
            float: right;
            border-radius: var(--map-card-internal-big-radius);
            overflow: hidden;
            background-color: var(--map-card-internal-secondary-color);
            color: var(--map-card-internal-secondary-text-color);
            display: flex;
            flex-wrap: wrap;
            justify-content: center;
          }
          
          ${Icon.styles}
        `;
    }

    public static preprocessIcons(
        icons: IconActionConfig[] | undefined,
        internalVariables: VariablesStorage,
        hass: HomeAssistantFixed,
    ): (IconActionConfig | DropdownIconActionConfig)[] {
        if (icons === undefined) {
            return [];
        }
        const output: (IconActionConfig | DropdownIconActionConfig)[] = [];
        const menuIndexes = new Map<string, number>();
        IconsWrapper.expandMenus(icons, internalVariables, hass).forEach(i => {
            const isSelected = areConditionsMet(i, internalVariables, hass);
            if (i.menu_id === undefined) {
                if (isSelected) {
                    output.push(IconsWrapper.withColors(i, internalVariables, hass));
                }
            } else {
                const icon = { ...IconsWrapper.withColors(i, internalVariables, hass), isSelected: isSelected };
                if (menuIndexes.has(i.menu_id) && Array.isArray(output[menuIndexes.get(i.menu_id) as number])) {
                    (output[menuIndexes.get(i.menu_id) as number] as DropdownIconActionConfig).push(icon);
                } else {
                    menuIndexes.set(i.menu_id, output.length);
                    output.push([icon]);
                }
            }
        });
        for (let i = output.length - 1; i >= 0; i--) {
            if (
                Array.isArray(output[i]) &&
                !(output[i] as DropdownIconActionConfig).some(iconEntry => iconEntry.isSelected)
            ) {
                output.splice(i, 1);
            }
        }
        return output;
    }

    /** The icon with the CSS variables of its first matching `color_rules` entry (#156). */
    private static withColors(
        icon: IconActionConfig,
        internalVariables: VariablesStorage,
        hass: HomeAssistantFixed,
    ): IconActionConfig {
        if (icon.color_rules === undefined) return icon;
        return {
            ...icon,
            colorVariables: resolveColorRules(icon.color_rules, ICON_COLOR_KEYS, internalVariables, hass),
        };
    }

    private static expandMenus(
        icons: IconActionConfig[],
        internalVariables: VariablesStorage,
        hass: HomeAssistantFixed,
    ): IconActionConfig[] {
        return icons.flatMap(i =>
            i.type === "menu" ? IconsWrapper.expandMenu(i as MenuIconActionConfig, internalVariables, hass) : [i],
        );
    }
    private static expandMenu(
        icon: MenuIconActionConfig,
        _internalVariables: VariablesStorage,
        hass: HomeAssistantFixed,
    ): IconActionConfig[] {
        const entity = hass.states[icon.entity];
        const values = entity.attributes[icon.available_values_attribute] ?? [];
        return values.map((v: string) => {
            return {
                ...icon,
                label:
                    icon.value_translation_keys?.[v] ??
                    IconsWrapper.getLabel(hass, entity, v, icon.current_value_attribute),
                icon: icon.icon_mapping?.[v] ?? icon.icon,
                // A menu without an icon_id gives its entries none: never "undefined_<value>".
                icon_id:
                    icon.icon_id === undefined ? undefined : `${icon.icon_id}_${v.replace(" ", "_").toLowerCase()}`,
                conditions: [
                    ...(icon.conditions ?? []),
                    {
                        entity: icon.entity,
                        attribute: icon.current_value_attribute,
                        value: String(v),
                    },
                ],
                variables: {
                    ...(icon?.variables ?? {}),
                    value: v,
                },
            };
        });
    }

    private static getLabel(hass: HomeAssistantFixed, entity: HassEntity, value: string, attribute?: string): string {
        if (attribute) {
            return localizeAttributeForValue(hass, entity, attribute, value);
        }
        return localizeStateForValue(hass, entity, value);
    }
}
