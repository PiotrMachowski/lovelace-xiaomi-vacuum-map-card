import { describe, expect, it, vi } from "vitest";

import type { XiaomiVacuumMapCardConfig } from "../../src/types/types";
import { MAP_REFRESH_BUTTON_TIMEOUT_MS, MAP_REFRESH_SETTLE_MS } from "../../src/card/map-refresh-button";
import type { CardHandle, MockEntityRegistryEntry, MockHass } from "../harness";
import {
    fixtureConfig,
    fixtureHass,
    loadSyntheticFixture,
    mountCard,
    settle,
    useHarnessClock,
    withRegistryEntries,
    withState,
} from "../harness";

/**
 * The map refresh control (maintainer decision 2026-12-01). Map extractors skip cloud downloads
 * while the vacuum is docked, so a map edited in the vendor app stays stale until the next run.
 * The extractor's "Force map update" button (`translation_key: force_update`) downloads at once;
 * the card finds it on the map camera's device and offers it on the map while the button is in
 * `hass.states` (enabled by default since the extractor stopped shipping it disabled).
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
    config?: Partial<XiaomiVacuumMapCardConfig>;
    mapSource?: XiaomiVacuumMapCardConfig["map_source"];
}

function makeHass(setup: Setup): MockHass {
    let hass = fixtureHass(loadSyntheticFixture());
    if (setup.registry) hass = withRegistryEntries(hass, setup.registry);
    for (const [entityId, state] of Object.entries(setup.buttonStates ?? {})) {
        hass = withState(hass, entityId, buttonState(entityId, state)).hass;
    }
    // An admin: the card once offered admins a set-up control, and must not any more.
    (hass as unknown as { user: { is_admin: boolean } }).user = { is_admin: true };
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

/** A press that answers when the test says: the extractor's press answers once its download is done. */
function deferredPress(hass: MockHass): { resolve: () => void } {
    let resolve: () => void = () => undefined;
    (hass.callService as ReturnType<typeof vi.fn>).mockImplementationOnce(
        () => new Promise<void>(done => (resolve = done)),
    );
    return { resolve: () => resolve() };
}

/** The camera as the extractor writes it after a download: when it tried, and when it last succeeded. */
function withExtractorTimestamps(hass: MockHass, attempt: string, success: string): MockHass {
    const camera = hass.states[CAMERA];
    return withState(hass, CAMERA, {
        attributes: {
            ...camera.attributes,
            last_update_timestamp: attempt,
            last_successful_update_timestamp: success,
        },
        last_updated: `${attempt}.000Z`,
    }).hass;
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

    // Maintainer report 2026-12-03 (v1.18.1 + extractor v1.0.11): a press of an unchanged map spun
    // for 30 s and ended with nothing. The extractor's press returns once its download is done, and
    // an unchanged map writes no camera state at all (`always_update=False`), so the card waited
    // for a change that never came. The press's own answer is the end of the download.

    it("ends when a slow press returns with the map unchanged, and says it is up to date", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        const press = deferredPress(card.hass);
        const showToast = vi.spyOn(card.element, "_showToast");
        await tap(card);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("true");
        expect(refreshControl(card)!.classList.contains("busy")).toBe(true);

        // A repeated tap while it downloads presses nothing.
        await tap(card);
        expect(card.hass.callService).toHaveBeenCalledTimes(1);

        // The extractor downloads (a few seconds) and finds the same map: no state is written.
        await settle(card.element, 2_500);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("true");
        press.resolve();
        // The frontend gets a moment for a state written just before the answer.
        await settle(card.element, MAP_REFRESH_SETTLE_MS - 100);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("true");
        await settle(card.element, 200);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast).toHaveBeenCalledWith("map_refresh.up_to_date", "mdi:check", true);

        await tap(card);
        expect(card.hass.callService).toHaveBeenCalledTimes(2);
    });

    it("ends with 'map updated' when the camera reports the new map, ignoring an access-token rotation", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        const press = deferredPress(card.hass);
        const showToast = vi.spyOn(card.element, "_showToast");
        await tap(card);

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

        // The download: the extractor writes the new map with both timestamps, then answers.
        // Both are `datetime.now()` a few ms apart, without a zone: the attempt is set last.
        await card.updateHass(
            withExtractorTimestamps(rotated, "2026-11-01T10:00:04.106481", "2026-11-01T10:00:04.101207"),
        );
        press.resolve();
        await settle(card.element, 0);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast).toHaveBeenCalledWith("map_refresh.updated", "mdi:check", true);
    });

    it("says it failed when the download did not succeed", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        const before = withExtractorTimestamps(card.hass, "2026-11-01T09:00:00.000400", "2026-11-01T09:00:00.000100");
        await card.updateHass(before);
        const press = deferredPress(card.hass);
        const showToast = vi.spyOn(card.element, "_showToast");
        await tap(card);
        await settle(card.element, 1_500);
        // A download error the extractor keeps the old map for: the attempt moves, the success does
        // not. The success it reports is newer than the one the card saw: an hourly check in between
        // found the same map and wrote no state, so only its success time travelled with this state.
        await card.updateHass(
            withExtractorTimestamps(before, "2026-11-01T10:00:02.512000", "2026-11-01T09:45:00.104000"),
        );
        press.resolve();
        await settle(card.element, 0);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast).toHaveBeenCalledWith("map_refresh.failed", "mdi:alert", false);
    });

    it("says it failed when the camera became unavailable", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        const press = deferredPress(card.hass);
        const showToast = vi.spyOn(card.element, "_showToast");
        await tap(card);
        await settle(card.element, 1_500);
        await card.updateHass(withState(card.hass, CAMERA, { state: "unavailable" }).hass);
        press.resolve();
        await settle(card.element, MAP_REFRESH_SETTLE_MS);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast).toHaveBeenCalledWith("map_refresh.failed", "mdi:alert", false);
    });

    it("shows only the extractor's reason when the press fails after the camera did (v1.0.12)", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        let reject: (error: unknown) => void = () => undefined;
        (card.hass.callService as ReturnType<typeof vi.fn>).mockImplementationOnce(
            () => new Promise<void>((_, fail) => (reject = fail)),
        );
        const showToast = vi.spyOn(card.element, "_showToast");
        await tap(card);
        await settle(card.element, 1_500);
        // The failed update reaches the card before the press's answer.
        await card.updateHass(withState(card.hass, CAMERA, { state: "unavailable" }).hass);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("true");
        reject({ code: "home_assistant_error", message: "The map could not be downloaded from the cloud" });
        await settle(card.element, MAP_REFRESH_SETTLE_MS);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast).toHaveBeenCalledWith(
            "popups.failed",
            "mdi:close",
            false,
            "The map could not be downloaded from the cloud",
        );
    });

    it("waits for the deferred download when the press answers at once, and claims nothing it did not see", async () => {
        // A press within 10 s of another refresh: Home Assistant's debouncer defers the download and
        // the press answers before it ran. Answering this fast is no proof of an unchanged map.
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        const showToast = vi.spyOn(card.element, "_showToast");
        await tap(card);
        await settle(card.element, MAP_REFRESH_SETTLE_MS + 500);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("true");
        expect(showToast).not.toHaveBeenCalled();

        // The deferred download brings a new map.
        await card.updateHass(withExtractorTimestamps(card.hass, "2026-11-01T10:00:08", "2026-11-01T10:00:08"));
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
        expect(showToast).toHaveBeenCalledWith("map_refresh.updated", "mdi:check", true);
    });

    it("says no new map came when a quick press brings no change before the timeout", async () => {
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
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast).toHaveBeenCalledWith("map_refresh.no_new_map", "mdi:information-outline", true);
    });

    it("says the refresh is taking too long when the press does not answer in time", async () => {
        const card = await mount({
            registry: [extractorCamera(), forceUpdateButton()],
            buttonStates: { [BUTTON]: "unknown" },
        });
        const press = deferredPress(card.hass);
        const showToast = vi.spyOn(card.element, "_showToast");
        await tap(card);
        await settle(card.element, MAP_REFRESH_BUTTON_TIMEOUT_MS + 100);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast).toHaveBeenCalledWith("map_refresh.timed_out", "mdi:timer-sand", false);
        // A late answer says nothing more.
        press.resolve();
        await settle(card.element, MAP_REFRESH_SETTLE_MS * 2);
        expect(showToast).toHaveBeenCalledTimes(1);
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
        expect(showToast).toHaveBeenCalledTimes(1);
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
        await card.updateHass(withState(card.hass, CAMERA, { state: "streaming" }).hass);
        expect(refreshControl(card)).toBeNull();
        expect(searchCalls(card.hass)).toHaveLength(0);
    });
});

describe("map refresh control: no force_update button in hass.states", () => {
    // Maintainer decision 2026-12-03: the extractor enables its button by default, so the card no
    // longer offers to set it up. Without the button's state there is simply no control.
    it("shows an admin no set-up control or hint for a disabled button, and does not search the registry", async () => {
        const card = await mount({ registry: [extractorCamera(), forceUpdateButton({ disabled: true })] });
        await settle(card.element);
        await settle(card.element);
        expect(refreshControl(card)).toBeNull();
        expect(card.shadowRoot.querySelector(".map-refresh-button.setup")).toBeNull();
        expect(searchCalls(card.hass)).toHaveLength(0);
    });

    it("draws nothing for a registered button that has no state yet", async () => {
        const card = await mount({ registry: [extractorCamera(), forceUpdateButton()] });
        await settle(card.element);
        expect(refreshControl(card)).toBeNull();
    });

    it("appears once the button's state arrives", async () => {
        const card = await mount({ registry: [extractorCamera(), forceUpdateButton()] });
        expect(refreshControl(card)).toBeNull();
        await card.updateHass(withState(card.hass, BUTTON, buttonState()).hass);
        expect(refreshControl(card)).not.toBeNull();
        await tap(card);
        expect(card.hass.callService).toHaveBeenCalledWith("button", "press", { entity_id: BUTTON }, undefined, false);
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

    it("waits for the camera after pressing an input_button, whose press answers before anything ran", async () => {
        const card = await mount({
            buttonStates: { "input_button.refresh_map": "unknown" },
            mapSource: { camera: CAMERA, refresh_button: { entity: "input_button.refresh_map" } },
        });
        const showToast = vi.spyOn(card.element, "_showToast");
        await tap(card);
        await settle(card.element, 5_000);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("true");
        await card.updateHass(
            withState(card.hass, CAMERA, { attributes: { ...card.hass.states[CAMERA].attributes, version: 2 } }).hass,
        );
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
        expect(showToast).toHaveBeenCalledWith("map_refresh.updated", "mdi:check", true);

        await tap(card);
        await settle(card.element, MAP_REFRESH_BUTTON_TIMEOUT_MS + 100);
        expect(refreshControl(card)!.getAttribute("aria-busy")).toBe("false");
        expect(showToast).toHaveBeenLastCalledWith("map_refresh.no_new_map", "mdi:information-outline", true);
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
