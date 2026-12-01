import { fireEvent, forwardHaptic } from "custom-card-helpers";
import type { Connection, HassEntity } from "home-assistant-js-websocket";
import { html, nothing, TemplateResult } from "lit";

import type { HomeAssistantFixed } from "../types/fixes";
import type { CardPresetConfig } from "../types/types";
import type { XiaomiVacuumMapCard } from "../xiaomi-vacuum-map-card";
import {
    FORCE_UPDATE_TRANSLATION_KEY,
    MAP_EXTRACTOR_PLATFORMS,
    MAP_REFRESH_BUTTON_TIMEOUT_MS,
} from "../model/map-refresh-button";
import { callServiceReported } from "./run";

export { MAP_REFRESH_BUTTON_TIMEOUT_MS };

/**
 * The map refresh control on the map (`map_source.refresh_button`).
 *
 * Map extractors skip cloud downloads while the vacuum is docked, so a map edited in the vendor app
 * stays stale until the next run. Xiaomi Cloud Map Extractor (and Better Xiaomi Cloud Map Extractor)
 * have a "Force map update" button entity that downloads at once; it is the only way to force one
 * (`homeassistant.update_entity` on the camera does not). The card finds it on the map camera's
 * device by its registry `platform` and `translation_key` and presses it.
 *
 * The button is disabled by default, and Home Assistant leaves disabled entities out of
 * `hass.entities`. For an admin the card asks the registry whether the device has the disabled
 * button and, if it has, shows a dimmed set-up control that opens that entity's settings in Home
 * Assistant, where the user can enable it. The card never changes the registry itself.
 */

export type MapRefreshButton =
    /** An enabled button that can be pressed. */
    | { kind: "ready"; entity: string }
    /** The button exists but is unavailable (or has no state yet): drawn greyed and inert. */
    | { kind: "unavailable"; entity: string }
    /** The extractor's button is disabled: an admin can open its settings to enable it. */
    | { kind: "setup"; entity: string };

/** A press in flight: the camera's state when it went out, and when. */
export interface MapRefreshBusy {
    signature: string;
    since: number;
}

/**
 * The control to draw for the preset, or undefined when there is nothing to press: refresh_button
 * is `false`, the map is a static image, or the camera is not an extractor's and no entity is set.
 */
export function resolveMapRefreshButton(
    card: XiaomiVacuumMapCard,
    preset: CardPresetConfig | undefined = card._getCurrentPreset(),
): MapRefreshButton | undefined {
    const hass = card.hass;
    const option = preset?.map_source?.refresh_button;
    const camera = preset?.map_source?.camera;
    if (!hass || option === false || !camera) return undefined;
    if (option && typeof option === "object") {
        return pressable(hass, option.entity);
    }
    const cameraEntry = hass.entities?.[camera];
    const platform = cameraEntry?.platform;
    const deviceId = cameraEntry?.device_id;
    if (!platform || !deviceId || !MAP_EXTRACTOR_PLATFORMS.has(platform)) return undefined;
    const enabled = Object.values(hass.entities).find(
        entry =>
            entry.device_id === deviceId &&
            entry.platform === platform &&
            entry.translation_key === FORCE_UPDATE_TRANSLATION_KEY &&
            entry.entity_id.startsWith("button."),
    );
    if (enabled) return pressable(hass, enabled.entity_id);
    // Only an admin can enable an entity, so only an admin is offered the set-up control, and only
    // when the registry confirms the disabled button exists (an older extractor has none).
    if (!isAdmin(hass)) return undefined;
    const disabled = lookUpDisabledButton(card, deviceId, platform);
    return disabled ? { kind: "setup", entity: disabled } : undefined;
}

function pressable(hass: HomeAssistantFixed, entity: string): MapRefreshButton {
    const state = hass.states[entity]?.state;
    return state === undefined || state === "unavailable" ? { kind: "unavailable", entity } : { kind: "ready", entity };
}

function isAdmin(hass: HomeAssistantFixed): boolean {
    return (hass as unknown as { user?: { is_admin?: boolean } }).user?.is_admin === true;
}

/**
 * The entity id to compare between two `hass` values: the discovered button is not one of the
 * config's watched entities, so its state changing (unavailable while the extractor reloads, back
 * afterwards) would otherwise not render the card.
 */
export function mapRefreshButtonChanged(card: XiaomiVacuumMapCard, oldHass: HomeAssistantFixed | undefined): boolean {
    const entity = card.mapRefreshButtonEntity;
    return !!entity && !!oldHass && oldHass.states[entity] !== card.hass?.states[entity];
}

// ---------------------------------------------------------------------------------------------
// The disabled button, from the registry

interface DisabledLookup {
    /** The device's entity ids in `hass.entities` when the lookup started. */
    key: string;
    /** The disabled button's entity id, null when there is none or the lookup failed. */
    result?: string | null;
    promise: Promise<void>;
    /** Cards that rendered while the lookup was out and render again when it settles. */
    waiting: Set<XiaomiVacuumMapCard>;
}

/**
 * One lookup per device per page, shared by every card. It is repeated only when the device's set
 * of enabled entities changes (enabling the button changes it), not on every registry update
 * elsewhere in Home Assistant, which replaces `hass.entities` too.
 */
const disabledLookups = new WeakMap<Connection, Map<string, DisabledLookup>>();

function lookUpDisabledButton(card: XiaomiVacuumMapCard, deviceId: string, platform: string): string | undefined {
    const hass = card.hass;
    let byDevice = disabledLookups.get(hass.connection);
    if (!byDevice) disabledLookups.set(hass.connection, (byDevice = new Map()));
    const enabledIds = Object.values(hass.entities)
        .filter(entry => entry.device_id === deviceId)
        .map(entry => entry.entity_id);
    const key = `${platform}|${[...enabledIds].sort().join(",")}`;
    let lookup = byDevice.get(deviceId);
    if (!lookup || lookup.key !== key) {
        const created: DisabledLookup = { key, waiting: new Set(), promise: Promise.resolve() };
        created.promise = findDisabledButton(hass, deviceId, platform, new Set(enabledIds)).then(result => {
            created.result = result;
            created.waiting.forEach(waiting => waiting.requestUpdate());
            created.waiting.clear();
        });
        byDevice.set(deviceId, (lookup = created));
    }
    if (lookup.result === undefined) {
        lookup.waiting.add(card);
        return undefined;
    }
    return lookup.result ?? undefined;
}

interface RegistryEntryWithKey {
    entity_id: string;
    platform?: string;
    translation_key?: string | null;
    disabled_by?: string | null;
}

/**
 * Asks Home Assistant for the device's entities including the disabled ones (`search/related`,
 * not admin-only; `include_disabled_entities` since Home Assistant 2026.11), then reads the
 * registry entries of the buttons that are not enabled. A Home Assistant without the option rejects
 * it, which counts as "no button".
 */
async function findDisabledButton(
    hass: HomeAssistantFixed,
    deviceId: string,
    platform: string,
    enabledIds: Set<string>,
): Promise<string | null> {
    try {
        const related = await hass.callWS<{ entity?: string[] }>({
            type: "search/related",
            item_type: "device",
            item_id: deviceId,
            include_disabled_entities: true,
        });
        const candidates = (related?.entity ?? []).filter(id => id.startsWith("button.") && !enabledIds.has(id));
        if (candidates.length === 0) return null;
        const entries = await hass.callWS<Record<string, RegistryEntryWithKey | null>>({
            type: "config/entity_registry/get_entries",
            entity_ids: candidates,
        });
        const match = Object.values(entries ?? {}).find(
            entry =>
                entry?.platform === platform &&
                entry.translation_key === FORCE_UPDATE_TRANSLATION_KEY &&
                entry.disabled_by != null,
        );
        return match?.entity_id ?? null;
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------------------------------------
// Pressing and the spinner

/**
 * The camera's state without the parts Home Assistant rotates on its own: the access token (every
 * few minutes) and the picture URL built from it. Any other change after a press is the new map.
 */
function cameraSignature(camera: HassEntity | undefined): string {
    if (!camera) return "";
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { access_token, entity_picture, ...attributes } = camera.attributes ?? {};
    return JSON.stringify([camera.state, attributes]);
}

function currentCameraState(card: XiaomiVacuumMapCard): HassEntity | undefined {
    const camera = card._getCurrentPreset()?.map_source?.camera;
    return camera ? card.hass?.states[camera] : undefined;
}

/**
 * Whether a press is still waiting for its map. It ends when the camera reports anything new
 * besides a rotated token, or quietly after the timeout: an unchanged map may never touch the
 * camera, so the end of the wait is no failure.
 */
export function isMapRefreshBusy(card: XiaomiVacuumMapCard): boolean {
    const busy = card.mapRefreshBusy;
    if (!busy) return false;
    if (
        Date.now() - busy.since >= MAP_REFRESH_BUTTON_TIMEOUT_MS ||
        cameraSignature(currentCameraState(card)) !== busy.signature
    ) {
        card.mapRefreshBusy = undefined;
        return false;
    }
    return true;
}

function endBusy(card: XiaomiVacuumMapCard, busy: MapRefreshBusy): void {
    if (card.mapRefreshBusy !== busy) return;
    card.mapRefreshBusy = undefined;
    card.requestUpdate();
}

/** The control's tap or key press. */
export async function activateMapRefreshButton(card: XiaomiVacuumMapCard): Promise<void> {
    const button = resolveMapRefreshButton(card);
    if (!button || button.kind === "unavailable" || isMapRefreshBusy(card)) return;
    if (button.kind === "setup") {
        // Home Assistant's own entity settings, with its Enable switch and its warning that the
        // integration reloads.
        fireEvent(card, "hass-more-info", { entityId: button.entity, view: "settings" } as never);
        return;
    }
    const busy: MapRefreshBusy = { signature: cameraSignature(currentCameraState(card)), since: Date.now() };
    card.mapRefreshBusy = busy;
    card.requestUpdate();
    forwardHaptic("light");
    card._scheduleDelayedCallback(() => endBusy(card, busy), MAP_REFRESH_BUTTON_TIMEOUT_MS);
    const domain = button.entity.split(".")[0];
    const accepted = await callServiceReported(card, domain, "press", { entity_id: button.entity });
    if (!accepted) endBusy(card, busy);
}

/**
 * The control, in the map overlay to the left of the lock. It stays while the map is locked: the
 * lock stops panning and zooming, and a refresh does neither.
 */
export function renderMapRefreshButton(card: XiaomiVacuumMapCard): TemplateResult | typeof nothing {
    const button = resolveMapRefreshButton(card);
    card.mapRefreshButtonEntity = button?.entity;
    if (!button) {
        card.mapRefreshBusy = undefined;
        return nothing;
    }
    const busy = button.kind === "ready" && isMapRefreshBusy(card);
    const label = card._localize(
        button.kind === "setup"
            ? "map_refresh.setup"
            : button.kind === "unavailable"
              ? "map_refresh.unavailable"
              : busy
                ? "map_refresh.refreshing"
                : "map_refresh.refresh",
    );
    const inert = button.kind === "unavailable";
    const activate = (): void => void activateMapRefreshButton(card);
    return html`
        <div
            class="standalone-icon-on-map map-refresh-button ${button.kind} ${busy ? "busy" : ""} ${
                inert ? "" : "clickable ripple"
            }"
            role="button"
            tabindex="${inert ? "-1" : "0"}"
            title="${label}"
            aria-label="${label}"
            aria-disabled="${inert ? "true" : "false"}"
            aria-busy="${busy ? "true" : "false"}"
            @click="${activate}"
            @keydown="${(e: KeyboardEvent): void => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                activate();
            }}">
            <ha-icon class="map-refresh-icon" icon="mdi:refresh"></ha-icon>
        </div>
    `;
}
