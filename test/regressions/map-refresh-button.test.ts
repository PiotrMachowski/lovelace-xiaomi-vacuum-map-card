import { describe, expect, it, vi } from "vitest";

import type { XiaomiVacuumMapCardConfig } from "../../src/types/types";
import { MAP_REFRESH_BUTTON_TIMEOUT_MS } from "../../src/card/map-refresh-button";
import type { CardHandle, MockEntityRegistryEntry, MockHass } from "../harness";
import {
    fixtureConfig,
    fixtureHass,
    loadSyntheticFixture,
    mountCard,
    settle,
    useHarnessClock,
    waitFor,
    withRegistryEntries,
    withState,
} from "../harness";

/**
 * The map refresh control (maintainer decision 2026-12-01). Map extractors skip cloud downloads
 * while the vacuum is docked, so a map edited in the vendor app stays stale until the next run.
 * The extractor's "Force map update" button (`translation_key: force_update`) downloads at once;
 * the card finds it on the map camera's device and offers it on the map. It is disabled by default,
 * so an admin is shown a dimmed set-up control that opens Home Assistant's own entity settings.
 */

const CAMERA = "camera.vacuum_map";
const EXTRACTOR_DEVICE = "device-extractor";
const BUTTON = "button.vacuum_force_map_update";

function extractorCamera(platform = "xiaomi_cloud_map_extractor"): MockEntityRegistryEntry {
    return {
        entity_id: CAMERA,
        unique_id: "123456_camera",
        device_id: EXTRACTOR_DEVICE,
        platform,
        translation_key: "map",
    };
}

function forceUpdateButton(
    options: { platform?: string; disabled?: boolean; entityId?: string } = {},
): MockEntityRegistryEntry {
    return {
        entity_id: options.entityId ?? BUTTON,
        unique_id: "123456_button_force_update",
        device_id: EXTRACTOR_DEVICE,
        platform: options.platform ?? "xiaomi_cloud_map_extractor",
        translation_key: "force_update",
        entity_category: "diagnostic",
        hidden: true,
        disabled_by: options.disabled ? "integration" : null,
    };
}

function buttonState(entityId = BUTTON, state = "unknown") {
    return {
        entity_id: entityId,
        state,
        attributes: { friendly_name: "Force map update" },
        last_changed: "2026-11-01T09:00:00.000Z",
        last_updated: "2026-11-01T09:00:00.000Z",
        context: { id: `ctx-${entityId}`, parent_id: null, user_id: null },
    };
}

interface Setup {
    registry?: MockEntityRegistryEntry[];
    buttonStates?: Record<string, string>;
    admin?: boolean;
    config?: Partial<XiaomiVacuumMapCardConfig>;
    mapSource?: XiaomiVacuumMapCardConfig["map_source"];
}

function makeHass(setup: Setup): MockHass {
    let hass = fixtureHass(loadSyntheticFixture());
    if (setup.registry) hass = withRegistryEntries(hass, setup.registry);
    for (const [entityId, state] of Object.entries(setup.buttonStates ?? {})) {
        hass = withState(hass, entityId, buttonState(entityId, state)).hass;
    }
    (hass as unknown as { user: { is_admin: boolean } }).user = { is_admin: setup.admin ?? true };
    return hass;
}

async function mount(setup: Setup = {}): Promise<CardHandle> {
    useHarnessClock();
    const base = fixtureConfig(loadSyntheticFixture());
    const config: XiaomiVacuumMapCardConfig = {
        ...base,
        tiles: [],
        icons: [],
        persist_map_view: false,
        ...setup.config,
        map_source: setup.mapSource ?? { ...base.map_source, ...(setup.config?.map_source ?? {}) },
    };
    const card = await mountCard(config, makeHass(setup));
    await card.fireMapLoad();
    await settle(card.element);
    return card;
}

const refreshControl = (card: CardHandle): HTMLElement | null =>
    card.shadowRoot.querySelector<HTMLElement>(".map-refresh-button");

async function tap(card: CardHandle): Promise<void> {
    refreshControl(card)!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element, 0);
}

function searchCalls(hass: MockHass): Record<string, unknown>[] {
    return hass.wsCalls.filter(call => call.type === "search/related").map(call => call.message);
}

describe("map refresh control: the extractor's force_update button", () => {
    it("is shown on the map and presses the button found on the camera's device", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        const control = refreshControl(card);
        expect(control).not.toBeNull();
        // It sits in the map overlay with the lock, not in the controls below the map.
        expect(control!.closest("#map-zoomer-overlay")).not.toBeNull();
        expect(control!.getAttribute("aria-label")).toBe("Refresh map");
        expect(control!.getAttribute("role")).toBe("button");
        expect(control!.getAttribute("aria-disabled")).toBe("false");

        await tap(card);

        expect(card.hass.callService).toHaveBeenCalledTimes(1);
        expect((card.hass.callService as ReturnType<typeof vi.fn>).mock.calls[0].slice(0, 3)).toEqual([
            "button",
            "press",
            { entity_id: BUTTON },
        ]);
        // The registry is never written and nothing else is called.
        expect(card.hass.wsCalls.some(call => call.type === "config/entity_registry/update")).toBe(false);
    });

    it("finds the button of Better Xiaomi Cloud Map Extractor too, by platform and translation key", async () => {
        const custom = "button.some_renamed_entity";
        const card = await mount({
            registry: [
                extractorCamera("better_xiaomi_cloud_map_extractor"),
                // Another integration's button on the same device is not the extractor's.
                { ...forceUpdateButton({ entityId: "button.other_force" }), platform: "other_integration" },
                forceUpdateButton({ platform: "better_xiaomi_cloud_map_extractor", entityId: custom }),
            ],
            buttonStates: { [custom]: "unknown", "button.other_force": "unknown" },
        });
        await tap(card);
        expect((card.hass.callService as ReturnType<typeof vi.fn>).mock.calls[0].slice(0, 3)).toEqual([
            "button",
            "press",
            { entity_id: custom },
        ]);
    });

    it("stays on the map while the map is locked", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
            config: { map_locked: true },
        });
        const control = refreshControl(card)!;
        expect(control).not.toBeNull();
        expect(getComputedStyle(control).visibility).not.toBe("hidden");
        expect(control.closest(".map-zoom-icons")).toBeNull();
    });

    it("spins until the camera reports a new map, ignoring a repeated tap and an access-token rotation", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        await tap(card);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("true");
        expect(refreshControl(card)!.classList.contains("busy")).toBe(true);

        await tap(card);
        expect(card.hass.callService).toHaveBeenCalledTimes(1);

        // Home Assistant rotates the camera's access token every few minutes: a new picture URL and
        // last_updated, but no new map. That must not end the spinner.
        const camera = card.hass.states[CAMERA];
        const rotated = withState(card.hass, CAMERA, {
            attributes: {
                ...camera.attributes,
                access_token: "ROTATED",
                entity_picture: "/api/camera_proxy/camera.vacuum_map?token=ROTATED",
            },
            last_updated: "2026-11-01T10:00:02.000Z",
        }).hass;
        await card.updateHass(rotated);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("true");

        // The download: the extractor publishes the new map's metadata.
        const downloaded = withState(rotated, CAMERA, {
            attributes: { ...rotated.states[CAMERA].attributes, last_update_timestamp: 2 },
            last_updated: "2026-11-01T10:00:04.000Z",
        }).hass;
        await card.updateHass(downloaded);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
        expect(refreshControl(card)!.classList.contains("busy")).toBe(false);

        await tap(card);
        expect(card.hass.callService).toHaveBeenCalledTimes(2);
    });

    it("stops spinning quietly when the map does not change within the timeout", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        const showToast = vi.spyOn(card.element, "_showToast");
        await tap(card);
        await settle(card.element, MAP_REFRESH_BUTTON_TIMEOUT_MS - 100);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("true");
        await settle(card.element, 200);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
        expect(showToast).not.toHaveBeenCalled();
    });

    it("stops spinning and reports a press Home Assistant rejected", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        (card.hass.callService as ReturnType<typeof vi.fn>).mockRejectedValueOnce({ code: "x", message: "boom" });
        const showToast = vi.spyOn(card.element, "_showToast");
        await tap(card);
        await settle(card.element);
        expect(showToast).toHaveBeenCalledWith("popups.failed", "mdi:close", false, "boom");
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
    });

    it("is greyed and inert while the button is unavailable, and comes back with it", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unavailable" },
        });
        const control = refreshControl(card)!;
        expect(control.getAttribute("aria-disabled")).toBe("true");
        expect(control.classList.contains("unavailable")).toBe(true);
        expect(control.getAttribute("aria-label")).toBe("Map refresh unavailable");
        await tap(card);
        expect(card.hass.callService).not.toHaveBeenCalled();

        // The button's state is not a watched entity of the config, yet the control follows it.
        await card.updateHass(withState(card.hass, BUTTON, buttonState(BUTTON, "unknown")).hass);
        expect(refreshControl(card)!.getAttribute("aria-disabled")).toBe("false");
    });

    it("can be pressed with the keyboard", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        expect(refreshControl(card)!.getAttribute("tabindex")).toBe("0");
        refreshControl(card)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await settle(card.element, 0);
        expect(card.hass.callService).toHaveBeenCalledTimes(1);
    });

    it("is not drawn with refresh_button: false", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
            mapSource: { camera: CAMERA, refresh_button: false },
        });
        expect(refreshControl(card)).toBeNull();
    });
});

describe("map refresh control: nothing to press", () => {
    it("is not drawn for a camera of another integration, and the registry is not searched", async () => {
        // The synthetic fixture's camera belongs to xiaomi_miio, which pushes its own map.
        const card = await mount({ buttonStates: {} });
        expect(refreshControl(card)).toBeNull();
        expect(searchCalls(card.hass)).toHaveLength(0);
    });

    it("is not drawn for a static image", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
            mapSource: { image: "/local/floorplan.png" },
            config: {
                calibration_source: {
                    calibration_points: [
                        { vacuum: { x: 0, y: 0 }, map: { x: 0, y: 0 } },
                        { vacuum: { x: 10, y: 0 }, map: { x: 1, y: 0 } },
                        { vacuum: { x: 0, y: 10 }, map: { x: 0, y: 1 } },
                    ],
                },
            },
        });
        expect(refreshControl(card)).toBeNull();
    });

    it("is not drawn for an extractor without a force_update button (an old version)", async () => {
        const card = await mount({ registry: [extractorCamera()] });
        await settle(card.element);
        expect(refreshControl(card)).toBeNull();
        // The lookup ran once and found nothing; it is not repeated on the next render.
        expect(searchCalls(card.hass)).toHaveLength(1);
        await card.updateHass(withState(card.hass, CAMERA, { state: "streaming" }).hass);
        expect(searchCalls(card.hass)).toHaveLength(1);
    });
});

describe("map refresh control: the button is disabled (the extractor's default)", () => {
    it("shows an admin a dimmed set-up control that opens the entity's settings in Home Assistant", async () => {
        const card = await mount({ registry: [extractorCamera(), forceUpdateButton({ disabled: true })] });
        const control = await waitFor(() => refreshControl(card), { label: "set-up control" });
        expect(control.classList.contains("setup")).toBe(true);
        expect(control.getAttribute("aria-label")).toBe(
            "Set up map refresh: enable the map extractor's “Force map update” entity",
        );
        expect(searchCalls(card.hass)).toEqual([
            {
                type: "search/related",
                item_type: "device",
                item_id: EXTRACTOR_DEVICE,
                include_disabled_entities: true,
            },
        ]);

        const moreInfo: unknown[] = [];
        card.element.addEventListener("hass-more-info", event => moreInfo.push((event as CustomEvent).detail));
        await tap(card);
        expect(moreInfo).toEqual([{ entityId: BUTTON, view: "settings" }]);
        // The card never presses, enables or otherwise changes the entity itself.
        expect(card.hass.callService).not.toHaveBeenCalled();
        expect(card.hass.wsCalls.some(call => call.type === "config/entity_registry/update")).toBe(false);
    });

    it("turns into the refresh control once the entity is enabled", async () => {
        const card = await mount({ registry: [extractorCamera(), forceUpdateButton({ disabled: true })] });
        await waitFor(() => refreshControl(card)?.classList.contains("setup"), { label: "set-up control" });
        // Enabling replaces `hass.entities` with the button in it, and the button gets a state.
        let enabled = withRegistryEntries(card.hass, [forceUpdateButton()]);
        enabled = withState(enabled, BUTTON, buttonState()).hass;
        (enabled as unknown as { user: unknown }).user = { is_admin: true };
        await card.updateHass(enabled);
        const control = refreshControl(card)!;
        expect(control.classList.contains("setup")).toBe(false);
        await tap(card);
        expect(enabled.callService).toHaveBeenCalledWith("button", "press", { entity_id: BUTTON }, undefined, false);
    });

    it("shows nothing to a user who is not an admin, and does not search the registry", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton({ disabled: true })],
            admin: false,
        });
        await settle(card.element);
        expect(refreshControl(card)).toBeNull();
        expect(searchCalls(card.hass)).toHaveLength(0);
    });

    it("shows nothing when the registry search fails (an older Home Assistant)", async () => {
        const hassSetup: Setup = { registry: [extractorCamera(), forceUpdateButton({ disabled: true })] };
        useHarnessClock();
        const hass = makeHass(hassSetup);
        hass.setWSHandler("search/related", () => {
            throw { code: "invalid_format", message: "extra keys not allowed" };
        });
        const base = fixtureConfig(loadSyntheticFixture());
        const card = await mountCard({ ...base, tiles: [], icons: [], persist_map_view: false }, hass);
        await card.fireMapLoad();
        await settle(card.element);
        expect(refreshControl(card)).toBeNull();
    });

    it("shares one registry search between two cards on the same device", async () => {
        useHarnessClock();
        const hass = makeHass({ registry: [extractorCamera(), forceUpdateButton({ disabled: true })] });
        const base = fixtureConfig(loadSyntheticFixture());
        const config = { ...base, tiles: [], icons: [], persist_map_view: false };
        const first = await mountCard(config, hass);
        const second = await mountCard(config, hass);
        await settle(first.element);
        await settle(second.element);
        expect(refreshControl(first)?.classList.contains("setup")).toBe(true);
        expect(refreshControl(second)?.classList.contains("setup")).toBe(true);
        expect(searchCalls(hass)).toHaveLength(1);
    });
});

describe("map refresh control: refresh_button.entity", () => {
    it("presses the configured input_button for a camera of another integration", async () => {
        const card = await mount({
            buttonStates: { "input_button.refresh_map": "unknown" },
            mapSource: { camera: CAMERA, refresh_button: { entity: "input_button.refresh_map" } },
        });
        await tap(card);
        expect((card.hass.callService as ReturnType<typeof vi.fn>).mock.calls[0].slice(0, 3)).toEqual([
            "input_button",
            "press",
            { entity_id: "input_button.refresh_map" },
        ]);
        expect(searchCalls(card.hass)).toHaveLength(0);
    });

    it("takes precedence over the discovered extractor button", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown", "button.my_refresh": "unknown" },
            mapSource: { camera: CAMERA, refresh_button: { entity: "button.my_refresh" } },
        });
        await tap(card);
        expect((card.hass.callService as ReturnType<typeof vi.fn>).mock.calls[0].slice(0, 3)).toEqual([
            "button",
            "press",
            { entity_id: "button.my_refresh" },
        ]);
    });
});

describe("map refresh control: configuration validation", () => {
    async function errorsFor(mapSource: Record<string, unknown>): Promise<string[]> {
        // An invalid configuration renders Home Assistant's error card, with no map to load.
        useHarnessClock();
        const base = fixtureConfig(loadSyntheticFixture());
        const card = await mountCard(
            { ...base, tiles: [], icons: [], map_source: mapSource as XiaomiVacuumMapCardConfig["map_source"] },
            makeHass({}),
        );
        return card.element.configErrors.map(String);
    }

    it("accepts true, false and an entity of the button or input_button domain", async () => {
        expect(await errorsFor({ camera: CAMERA, refresh_button: true })).toEqual([]);
        expect(await errorsFor({ camera: CAMERA, refresh_button: false })).toEqual([]);
        expect(await errorsFor({ camera: CAMERA, refresh_button: { entity: "button.x" } })).toEqual([]);
        expect(await errorsFor({ camera: CAMERA, refresh_button: { entity: "input_button.x" } })).toEqual([]);
    });

    it("rejects any other value, naming the key", async () => {
        for (const value of ["yes", 1, [], {}, { entity: "light.x" }, { entity: 5 }]) {
            const errors = await errorsFor({ camera: CAMERA, refresh_button: value });
            expect(errors.length, JSON.stringify(value)).toBe(1);
            expect(errors[0]).toContain("refresh_button");
        }
    });

    it("rejects an entity for a static image, which has nothing to download", async () => {
        const errors = await errorsFor({ image: "/local/map.png", refresh_button: { entity: "button.x" } });
        expect(errors.length).toBe(1);
        expect(errors[0]).toContain("refresh_button");
    });
});
