import type { ColorVariables, IconColorRuleConfig, TileColorRuleConfig, VariablesStorage } from "../types/types";
import type { HomeAssistantFixed } from "../types/fixes";
import { areConditionsMet } from "../utils";

/*
 * `color_rules` (#156): an ordered list on a tile or an icon. The first rule whose `conditions` are
 * all met (a rule without conditions always is) sets its colours as the control's documented CSS
 * variables (docs/css_variables.md), inline on the element that carries the control's `data-*`
 * hook. A variable the matching rule leaves out is removed, so a theme's or card-mod's value shows
 * again. The busy, success and failure feedback set the colours themselves and still win.
 */

/** Rule key -> the CSS variable it sets on a tile. */
export const TILE_COLOR_KEYS: Readonly<Record<string, string>> = {
    color: "--map-card-tile-color",
    background_color: "--map-card-tile-background-color",
    title_color: "--map-card-tile-title-color",
    icon_color: "--map-card-tile-icon-color",
    value_color: "--map-card-tile-value-color",
};

/** Rule key -> the CSS variable it sets on an icon or a menu's button. */
export const ICON_COLOR_KEYS: Readonly<Record<string, string>> = {
    color: "--map-card-icon-color",
    background_color: "--map-card-icon-background-color",
};

/**
 * Home Assistant's named colours, as its tile card's `color` takes them (frontend
 * `src/common/color/compute-color.ts`): each is the theme's `--<name>-color`.
 */
const THEME_COLORS = new Set([
    "primary",
    "accent",
    "disabled",
    "red",
    "pink",
    "purple",
    "deep-purple",
    "indigo",
    "blue",
    "light-blue",
    "cyan",
    "teal",
    "green",
    "light-green",
    "lime",
    "yellow",
    "amber",
    "orange",
    "deep-orange",
    "brown",
    "light-grey",
    "grey",
    "dark-grey",
    "blue-grey",
    "black",
    "white",
]);

/** A named Home Assistant colour as its theme variable; any other value is CSS as written. */
export function computeCssColor(color: string): string {
    const trimmed = color.trim();
    return THEME_COLORS.has(trimmed) ? `var(--${trimmed}-color)` : trimmed;
}

/** The CSS variables of the first matching rule, or none. */
export function resolveColorRules(
    rules: readonly (IconColorRuleConfig | TileColorRuleConfig)[] | undefined,
    keys: Readonly<Record<string, string>>,
    internalVariables: VariablesStorage,
    hass: HomeAssistantFixed,
): ColorVariables {
    if (!Array.isArray(rules)) return {};
    const rule = rules.find(r => r && areConditionsMet(r, internalVariables, hass));
    if (!rule) return {};
    const variables: Record<string, string> = {};
    for (const [key, property] of Object.entries(keys)) {
        const value = (rule as Record<string, unknown>)[key];
        if (typeof value === "string" && value.trim() !== "") variables[property] = computeCssColor(value);
    }
    return variables;
}

/**
 * Sets `variables` inline on `element` and removes every other variable in `keys`, touching no
 * other inline style.
 */
export function applyColorVariables(
    element: HTMLElement,
    keys: Readonly<Record<string, string>>,
    variables: ColorVariables,
): void {
    for (const property of Object.values(keys)) {
        const value = variables[property];
        if (value === undefined) {
            if (element.style.getPropertyValue(property) !== "") element.style.removeProperty(property);
        } else if (element.style.getPropertyValue(property) !== value) {
            element.style.setProperty(property, value);
        }
    }
}
