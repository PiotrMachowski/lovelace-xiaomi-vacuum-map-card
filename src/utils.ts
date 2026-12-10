import { PropertyValues } from "lit";

import {
    CardPresetConfig,
    ConditionalObjectConfig,
    ConditionConfig,
    KeyReplacer,
    Language,
    PredefinedPointConfig,
    PredefinedZoneConfig,
    ReplacedKey,
    VariablesStorage,
    XiaomiVacuumMapCardConfig,
} from "./types/types";
import { MapMode } from "./model/map_mode/map-mode";
import { SelectionType } from "./model/map_mode/selection-type";
import { MousePosition } from "./model/map_objects/mouse-position";
import { Modifier } from "./model/map_mode/modifier";
import { HomeAssistantFixed } from "./types/fixes";
import { PlatformGenerator } from "./model/generators/platform-generator";

export function stopEvent(event: MouseEvent | TouchEvent): void {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
}

export function deleteFromArray<T>(array: T[], entry: T): number {
    const index = array.indexOf(entry, 0);
    if (index > -1) {
        array.splice(index, 1);
    }
    return index;
}

export function getWatchedEntitiesForMapMode(mapMode: MapMode): Set<string> {
    const watchedEntities = new Set<string>();
    switch (mapMode.selectionType) {
        case SelectionType.PREDEFINED_RECTANGLE:
            mapMode.predefinedSelections
                .map(m => m as PredefinedZoneConfig)
                .filter(p => typeof p.zones === "string")
                .forEach(p => watchedEntities.add((p.zones as string).split(".attributes.")[0]));
            break;
        case SelectionType.PREDEFINED_POINT:
            mapMode.predefinedSelections
                .map(m => m as PredefinedPointConfig)
                .filter(p => typeof p.position === "string")
                .forEach(p => watchedEntities.add((p.position as string).split(".attributes.")[0]));
            break;
    }
    mapMode.predefinedSelections
        .filter(p => p.state_entity)
        .forEach(p => watchedEntities.add(p.state_entity as string));
    return watchedEntities;
}

export function getWatchedEntitiesForPreset(config: CardPresetConfig, language: Language): Set<string> {
    const watchedEntities = new Set<string>();
    if (config.entity) {
        watchedEntities.add(config.entity);
    }
    if (config.map_source.camera) {
        watchedEntities.add(config.map_source.camera);
    }
    if (config.calibration_source?.entity) {
        watchedEntities.add(config.calibration_source.entity);
    }
    const refreshButton = config.map_source.refresh_button;
    if (refreshButton && typeof refreshButton === "object" && typeof refreshButton.entity === "string") {
        watchedEntities.add(refreshButton.entity);
    }
    if (config.live_path && typeof config.live_path === "object" && config.live_path.entity) {
        watchedEntities.add(config.live_path.entity);
    }
    (config.conditions ?? [])
        .map(c => c?.entity)
        .forEach(e => {
            if (e) watchedEntities.add(e);
        });
    (config.icons ?? []).forEach(i => {
        if (Object.prototype.hasOwnProperty.call(i, "entity")) watchedEntities.add((i as { entity: string }).entity);
    });
    (config.icons ?? [])
        .filter(i => i.conditions)
        .flatMap(i => i.conditions)
        .map(c => c?.entity)
        .forEach(e => {
            if (e) watchedEntities.add(e);
        });
    (config.tiles ?? []).forEach(s => {
        if (s.entity) watchedEntities.add(s.entity);
    });
    (config.tiles ?? []).forEach(s => {
        if (s.icon_source) watchedEntities.add(s.icon_source.split(".attributes.")[0]);
    });
    (config.tiles ?? [])
        .filter(s => s.conditions)
        .flatMap(s => s.conditions)
        .map(c => c?.entity)
        .forEach(e => {
            if (e) watchedEntities.add(e);
        });
    // The entities a tile's or icon's colour rules read (#156): a change recolours it.
    [...(config.icons ?? []), ...(config.tiles ?? [])]
        .flatMap(c => (Array.isArray(c?.color_rules) ? c.color_rules : []))
        .flatMap(r => (Array.isArray(r?.conditions) ? r.conditions : []))
        .map(c => c?.entity)
        .forEach(e => {
            if (typeof e === "string" && e) watchedEntities.add(e);
        });
    (config.map_modes ?? [])
        .map(m => new MapMode(PlatformGenerator.getPlatformName(config.vacuum_platform), m, language))
        .forEach(m => getWatchedEntitiesForMapMode(m).forEach(e => watchedEntities.add(e)));
    return watchedEntities;
}

export function getWatchedEntities(config: XiaomiVacuumMapCardConfig): string[] {
    const watchedEntities = new Set<string>();
    [config, ...(config.additional_presets ?? [])]
        .flatMap(p => [...getWatchedEntitiesForPreset(p, config.language)])
        .forEach(e => watchedEntities.add(e));
    return [...watchedEntities];
}

export function isConditionMet(
    condition: ConditionConfig,
    internalVariables: VariablesStorage,
    hass: HomeAssistantFixed,
): boolean {
    // No source, or a source without a value: undefined, which no `value` (not even `false` or `0`)
    // and no numeric comparison matches.
    let currentValue: unknown = undefined;
    if (condition.internal_variable && condition.internal_variable in internalVariables) {
        currentValue = internalVariables[condition.internal_variable];
    } else if (condition.entity) {
        // A removed or not-yet-loaded entity has no state: its value is unknown, so a `value`
        // condition is not met and a `value_not` condition is.
        const entity = hass.states[condition.entity];
        currentValue = condition.attribute ? entity?.attributes?.[condition.attribute] : entity?.state;
    }
    const { value, value_not, above, below } = condition;
    if (value === undefined && value_not === undefined && above === undefined && below === undefined) return false;
    // Every operator on the condition must hold, so `above: 20, below: 80` is a range.
    // Loose on purpose: a state is a string and the YAML value may be a number (`value: 1`).
    // oxlint-disable-next-line eqeqeq
    if (value !== undefined && !(currentValue == value)) return false;
    // oxlint-disable-next-line eqeqeq
    if (value_not !== undefined && !(currentValue != value_not)) return false;
    if (above !== undefined || below !== undefined) {
        // As Home Assistant's numeric_state condition: a value that is not a number (unavailable,
        // unknown, a blank state, a boolean or null) never meets a numeric comparison.
        const number = numericValue(currentValue);
        if (number === undefined) return false;
        if (above !== undefined && !(number > Number(above))) return false;
        if (below !== undefined && !(number < Number(below))) return false;
    }
    return true;
}

/** A finite number, or a non-blank string that parses to one; anything else is not a number. */
function numericValue(value: unknown): number | undefined {
    if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
    if (typeof value !== "string" || value.trim() === "") return undefined;
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
}

export function areConditionsMet(
    config: ConditionalObjectConfig,
    internalVariables: VariablesStorage,
    hass: HomeAssistantFixed,
): boolean {
    return (config.conditions ?? []).every(condition => isConditionMet(condition, internalVariables, hass));
}

export function hasConfigOrAnyEntityChanged(
    watchedEntities: string[],
    changedProps: PropertyValues,
    forceUpdate: boolean,
    hass?: HomeAssistantFixed,
): boolean {
    if (changedProps.has("config") || forceUpdate) {
        return true;
    }
    const oldHass = changedProps.get("_hass") as HomeAssistantFixed | undefined;
    const entitesChanged = !oldHass || watchedEntities.some(entity => oldHass.states[entity] !== hass?.states[entity]);
    if (entitesChanged) return true;
    const changedKeys = Array.from(changedProps.keys());
    return changedKeys.length > 1 || (changedKeys.length === 1 && changedKeys[0] !== "_hass");
}

export function checkIfEntitiesChanged(
    entities: string[],
    oldHass: HomeAssistantFixed,
    newHass: HomeAssistantFixed,
): boolean {
    const changedEntities = entities.filter(entity => oldHass.states[entity] !== newHass.states[entity]);
    return changedEntities.length > 0;
}

export function conditional<T>(condition: boolean, content: () => T): T | null {
    return condition ? content() : null;
}

/**
 * A control's hover title: in the card editor's preview it names the control's id (`tile_id: battery`)
 * so a user can find it for card-mod; a control without an id keeps its tooltip, never "undefined".
 */
export function editorTitle(isInEditor: boolean, key: string, id: string | undefined, tooltip?: string): string {
    return isInEditor && id !== undefined ? `${key}: ${id}` : (tooltip ?? "");
}

/** Sets a documented styling hook (`data-tile-id`, ...) on an element, or removes it when there is no value. */
export function setDataAttribute(element: Element, name: string, value: string | undefined): void {
    if (value === undefined || value === "") element.removeAttribute(name);
    else if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

/** The message of an `Error` or of the `{ code, message }` object Home Assistant rejects with. */
export function errorMessage(e: unknown): string {
    if (e instanceof Error) return e.message;
    if (e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string") {
        return (e as { message: string }).message;
    }
    return String(e);
}

export function getMousePosition(
    event: MouseEvent | TouchEvent,
    element: SVGGraphicsElement,
    scale: number,
): MousePosition {
    let clientX, clientY;
    if (event instanceof MouseEvent) {
        clientX = event.clientX;
        clientY = event.clientY;
    }
    if (window.TouchEvent && event instanceof TouchEvent && event.touches?.length) {
        clientX = event.touches[0].clientX;
        clientY = event.touches[0].clientY;
    }
    if (clientX === undefined || clientY === undefined) {
        return new MousePosition(NaN, NaN);
    }

    // The screen CTM already accounts for pan, zoom and rotation, so inverting it maps a screen
    // point straight back into the map's own coordinates whatever the map is currently doing.
    const screenCtm = element.getScreenCTM ? element.getScreenCTM() : null;
    if (screenCtm) {
        const point = getScratchPoint();
        point.x = clientX;
        point.y = clientY;
        const mapped = point.matrixTransform(screenCtm.inverse());
        return new MousePosition(mapped.x, mapped.y);
    }

    // Fall back to the old axis aligned approximation if the CTM is unavailable.
    if (event instanceof MouseEvent) {
        return new MousePosition(event.offsetX, event.offsetY);
    }
    const bounds = element.getBoundingClientRect();
    return new MousePosition((clientX - bounds.x) / scale, (clientY - bounds.y) / scale);
}

let scratchSvg: SVGSVGElement | undefined;

function getScratchPoint(): SVGPoint {
    if (!scratchSvg) {
        scratchSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    }
    return scratchSvg.createSVGPoint();
}

// The registry lookup lives in its own module (`src/entity-registry.ts`): it is shared by the icon
// and tile generators and by the editor, and it memoizes one websocket call per connection, vacuum
// and device entity set. Re-exported here so existing `./utils` imports keep working.
export { getAllEntitiesFromTheSameDevice } from "./entity-registry";

export async function delay(ms: number): Promise<void> {
    await new Promise<void>(resolve => setTimeout(() => resolve(), ms));
}

/**
 * Copies text for the editor's copy buttons and resolves to whether the browser took it, so the
 * editor never says "Copied!" for a copy that did not happen. The textarea and `execCommand` copy
 * works on most frontends; the clipboard API is tried when it did not. Browsers leave
 * `navigator.clipboard` undefined outside a secure context (Home Assistant over plain http to a LAN
 * address), and its write rejects when the document is not focused, so neither may throw out of a
 * click. The focus goes back where it was: the temporary textarea would otherwise leave it on the
 * page, away from the button the user pressed.
 */
export async function copyMessage(val: string): Promise<boolean> {
    const previous = deepActiveElement();
    const selBox = document.createElement("textarea");
    selBox.style.position = "fixed";
    selBox.style.left = "0";
    selBox.style.top = "0";
    selBox.style.opacity = "0";
    selBox.value = val;
    document.body.appendChild(selBox);
    selBox.focus();
    selBox.select();
    let copied = false;
    try {
        copied = document.execCommand("copy") === true;
    } catch {
        copied = false;
    }
    document.body.removeChild(selBox);
    previous?.focus({ preventScroll: true });
    if (typeof navigator.clipboard?.writeText !== "function") return copied;
    if (copied) {
        // Written there too, as before; `execCommand` already succeeded, so its answer is enough.
        navigator.clipboard.writeText(val).catch(() => undefined);
        return true;
    }
    try {
        await navigator.clipboard.writeText(val);
        return true;
    } catch {
        return false;
    }
}

/** The focused element, inside shadow roots. */
function deepActiveElement(): HTMLElement | undefined {
    let element: Element | null = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    return element instanceof HTMLElement && element !== document.body ? element : undefined;
}

const JINJA_TEMPLATE_TIMEOUT_MS = 10000;

/**
 * Renders a template once through Home Assistant and settles with the first result. A template
 * error rejects instead of waiting forever: without `report_errors` Home Assistant only logs the
 * error and never answers, which left the run button doing nothing at all.
 */
export async function evaluateJinjaTemplate(
    hass: HomeAssistantFixed,
    template: string,
): Promise<string | Record<string, unknown>> {
    return new Promise((resolve, reject) => {
        let settled = false;
        let unsubscribe: (() => Promise<void> | void) | undefined;
        const finish = (settle: () => void): void => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            settle();
            void Promise.resolve(unsubscribe?.()).catch(() => undefined);
        };
        const timeout = setTimeout(
            () => finish(() => reject(new Error("Template evaluation timed out"))),
            JINJA_TEMPLATE_TIMEOUT_MS,
        );
        hass.connection
            .subscribeMessage(
                (msg: { result?: string | Record<string, unknown>; error?: string; level?: string }) => {
                    if (msg.error !== undefined) {
                        // Warnings (an undefined variable, for example) still render a result.
                        if (msg.level === "ERROR") finish(() => reject(new Error(msg.error)));
                        return;
                    }
                    finish(() => resolve(msg.result as string | Record<string, unknown>));
                },
                { type: "render_template", template: template, report_errors: true },
            )
            .then(
                unsub => {
                    unsubscribe = unsub;
                    if (settled) void Promise.resolve(unsub()).catch(() => undefined);
                },
                e => finish(() => reject(e instanceof Error ? e : new Error(e?.message ?? String(e)))),
            );
    });
}

/**
 * The service data is evaluated as one JSON document, so the Jinja code inside `{{ }}` and `{% %}`
 * arrives JSON-escaped: a room id from `[[selection]]` becomes `[\"13\"]`, a syntax error in Jinja.
 * The code inside the delimiters never reaches the JSON output (only what it renders does), so it is
 * JSON-unescaped back to the code the user wrote. This also keeps `'[\"13\"]'|from_json` valid: the
 * double quotes inside a single-quoted Jinja string stay plain double quotes. Text outside the
 * delimiters is untouched.
 */
export function normalizeJinjaQuotes(template: string): string {
    return template.replace(/\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g, block => {
        try {
            return JSON.parse(`"${block}"`) as string;
        } catch {
            return block;
        }
    });
}

export function replaceInTarget(target: Record<string, unknown>, keyReplacer: KeyReplacer): void {
    for (const [key, value] of Object.entries(target)) {
        // A `null` value is not a container: a registry entry without an icon of its own stores
        // `null`, and `Object.entries(null)` used to throw and reject the whole tile list.
        if (value === null) {
            continue;
        }
        if (typeof value === "object") {
            replaceInTarget(value as Record<string, unknown>, keyReplacer);
        } else if (typeof value === "string") {
            target[key] = keyReplacer(value);
        }
    }
}

export function getReplacedValue(value: string, variables: VariablesStorage): ReplacedKey {
    const vars = Object.fromEntries(Object.entries(variables ?? {}).map(([k, v]) => [`[[${k}]]`, v]));
    const fullValueReplacer = (v: string): ReplacedKey | null => (v in vars ? vars[v] : null);
    return fullValueReplacer(value) ?? replaceInStr(value, vars, fullValueReplacer);
}

export function replaceInStr(
    value: string,
    variables: VariablesStorage,
    kr: (key: string) => ReplacedKey | null,
): ReplacedKey {
    let output = value;
    Object.keys(variables).forEach(tv => {
        let replaced = kr(tv);
        if (typeof replaced === "object") {
            replaced = JSON.stringify(replaced);
        }
        output = output.replaceAll(tv, `${replaced}`);
    });
    if (output.endsWith(Modifier.JSONIFY)) {
        return JSON.parse(output.replace(Modifier.JSONIFY, ""));
    }
    return output;
}

export function getFilledTemplate(
    template: Record<string, unknown>,
    ...variablesStorages: VariablesStorage[]
): ReplacedKey {
    const target = JSON.parse(JSON.stringify(template));
    let variables: VariablesStorage = {};
    for (const variablesStorage of variablesStorages) {
        variables = { ...variablesStorage, ...variables };
    }
    const keyReplacer = (v: string) => getReplacedValue(v, variables);
    replaceInTarget(target, keyReplacer);
    return target;
}

export function getDynamicPredefinedSelectionItems(hass: HomeAssistantFixed, source: string[]): unknown[] {
    const entity = hass.states[source[0]];
    if (!entity) {
        return [];
    }

    const value = source.length === 2 ? entity.attributes[source[1]] : entity.state;

    if (value === undefined || value === null) {
        return [];
    }

    try {
        const parsed = typeof value === "string" ? JSON.parse(value) : value;
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}
