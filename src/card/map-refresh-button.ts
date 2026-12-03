import { forwardHaptic } from "custom-card-helpers";
import type { HassEntity } from "home-assistant-js-websocket";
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
 * device in `hass.entities` by its registry `platform` and `translation_key` and presses it.
 *
 * The control is drawn only while the button has a state in `hass.states`. Without one (an older
 * extractor, or a user who disabled the entity on purpose) there is nothing to press and the card
 * draws nothing: no set-up state, no hint.
 */

export type MapRefreshButton =
    /** A button that can be pressed. */
    | { kind: "ready"; entity: string }
    /** The button's state is `unavailable`: drawn greyed and inert. */
    | { kind: "unavailable"; entity: string };

/** A press in flight: the camera's state when it went out, and when. */
export interface MapRefreshBusy {
    signature: string;
    since: number;
}

/**
 * The entity the control presses, whether or not it has a state: `refresh_button.entity`, or the
 * extractor's force_update button on the camera's device. Undefined when refresh_button is `false`,
 * the map is a static image, or the camera is not an extractor's and no entity is set.
 */
export function mapRefreshButtonEntity(
    card: XiaomiVacuumMapCard,
    preset: CardPresetConfig | undefined = card._getCurrentPreset(),
): string | undefined {
    const hass = card.hass;
    const option = preset?.map_source?.refresh_button;
    const camera = preset?.map_source?.camera;
    if (!hass || option === false || !camera) return undefined;
    if (option && typeof option === "object") return option.entity;
    const cameraEntry = hass.entities?.[camera];
    const platform = cameraEntry?.platform;
    const deviceId = cameraEntry?.device_id;
    if (!platform || !deviceId || !MAP_EXTRACTOR_PLATFORMS.has(platform)) return undefined;
    return Object.values(hass.entities).find(
        entry =>
            entry.device_id === deviceId &&
            entry.platform === platform &&
            entry.translation_key === FORCE_UPDATE_TRANSLATION_KEY &&
            entry.entity_id.startsWith("button."),
    )?.entity_id;
}

/** The control to draw, or undefined when there is no entity or it has no state in `hass.states`. */
export function resolveMapRefreshButton(
    card: XiaomiVacuumMapCard,
    entity: string | undefined = mapRefreshButtonEntity(card),
): MapRefreshButton | undefined {
    const state = entity ? card.hass?.states[entity]?.state : undefined;
    if (!entity || state === undefined) return undefined;
    return state === "unavailable" ? { kind: "unavailable", entity } : { kind: "ready", entity };
}

/**
 * Whether the card must render for the control: the button is not one of the config's watched
 * entities, so its state appearing, changing (unavailable while the extractor reloads, back
 * afterwards) or going would otherwise not render the card.
 */
export function mapRefreshButtonChanged(card: XiaomiVacuumMapCard, oldHass: HomeAssistantFixed | undefined): boolean {
    const entity = card.mapRefreshButtonEntity;
    return !!entity && !!oldHass && oldHass.states[entity] !== card.hass?.states[entity];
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
    card.mapRefreshButtonEntity = mapRefreshButtonEntity(card);
    const button = resolveMapRefreshButton(card, card.mapRefreshButtonEntity);
    if (!button) {
        card.mapRefreshBusy = undefined;
        return nothing;
    }
    const busy = button.kind === "ready" && isMapRefreshBusy(card);
    const label = card._localize(
        button.kind === "unavailable"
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
