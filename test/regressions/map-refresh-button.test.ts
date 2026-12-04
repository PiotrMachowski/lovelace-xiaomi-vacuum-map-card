import { describe, expect, it, vi } from "vitest";

import type { XiaomiVacuumMapCardConfig } from "../../src/types/types";
import {
    MAP_REFRESH_BUTTON_TIMEOUT_MS,
    MAP_REFRESH_FAILURE_MS,
    MAP_REFRESH_RESULT_MS,
    MAP_REFRESH_RESUME_MS,
} from "../../src/card/map-refresh-button";
import type { CardHandle, HarnessClock, MockEntityRegistryEntry, MockHass } from "../harness";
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

let clock: HarnessClock;

async function mount(setup: Setup = {}): Promise<CardHandle> {
    clock = useHarnessClock();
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

/**
 * Home Assistant's press: it writes the button's state (the time it was pressed) and then calls the
 * extractor, whose answer comes when the test says. The extractor's press answers once its download
 * is done; a debounced press within 10 s of another refresh answers at once.
 */
function pressing(card: CardHandle): { answer: () => void; fail: (error: unknown) => void } {
    let answer: () => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    (card.hass.callService as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
        const next = withState(card.hass, BUTTON, {
            state: new Date().toISOString(),
            last_changed: new Date().toISOString(),
            last_updated: new Date().toISOString(),
        }).hass;
        card.element.hass = next;
        card.hass = next;
        return new Promise<void>((ok, ko) => {
            answer = () => ok();
            fail = ko;
        });
    });
    return { answer: () => answer(), fail: error => fail(error) };
}

/**
 * A failed update, as Home Assistant shows it: the camera and the "Force map update" button are both
 * entities of the extractor's coordinator, so both go `unavailable` until an update succeeds again.
 */
function coordinatorFailed(hass: MockHass): MockHass {
    const failed = withState(hass, CAMERA, { state: "unavailable" }).hass;
    return withState(failed, BUTTON, buttonState(BUTTON, "unavailable")).hass;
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

/** What the control shows: busy or not, its words (title and opened reason), its tone and what it says aloud. */
function shown(card: CardHandle) {
    const control = refreshControl(card)!;
    return {
        busy: control.getAttribute("aria-busy") === "true",
        title: control.querySelector(".feedback-title")?.textContent?.trim() ?? "",
        reason: control.querySelector(".feedback-reason")?.textContent?.trim() ?? "",
        tone: [...control.classList].find(name => name.startsWith("feedback-tone-"))?.slice("feedback-tone-".length),
        icon: control.querySelector(".feedback-icon")?.getAttribute("icon"),
        label: control.getAttribute("aria-label"),
        /** The small trailing chevron of a result with a reason: down while folded, up while open. */
        trailing: control.querySelector(".feedback-trailing")?.getAttribute("icon"),
        status: card.shadowRoot.querySelector(".feedback-status")?.textContent?.trim() ?? "",
    };
}

async function tap(card: CardHandle): Promise<void> {
    refreshControl(card)!.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element, 0);
}

/**
 * Lets an answered press finish: the card lets the frontend apply what came with the answer (one
 * task) before it decides. One millisecond on the harness clock.
 */
async function afterAnswer(card: CardHandle): Promise<void> {
    await settle(card.element, 1);
}

/**
 * The control must never fall back to Home Assistant's notification (the snackbar at the bottom
 * of the window): every outcome is on the control (maintainer, 2026-12-03).
 */
function watchNotifications(card: CardHandle): { toasts: () => number } {
    // The card has no toast of its own any more; Home Assistant's notification is the only one.
    let events = 0;
    card.element.addEventListener("hass-notification", () => events++);
    return { toasts: () => events + (card.shadowRoot.querySelector("#map-card-toast") ? 1 : 0) };
}

function searchCalls(hass: MockHass): Record<string, unknown>[] {
    return hass.wsCalls.filter(call => call.type === "search/related").map(call => call.message);
}

const extractor = (config?: Partial<XiaomiVacuumMapCardConfig>): Setup => ({
    registry: [extractorCamera(), forceUpdateButton()],
    buttonStates: { [BUTTON]: "unknown" },
    config,
});

describe("map refresh control: the extractor's force_update button", () => {
    it("is shown on the map and presses the button found on the camera's device", async () => {
        const card = await mount(extractor());
        const control = refreshControl(card);
        expect(control).not.toBeNull();
        // It sits in the map overlay with the lock, not in the controls below the map.
        expect(control!.closest("#map-zoomer-overlay")).not.toBeNull();
        expect(control!.getAttribute("aria-label")).toBe("Refresh map");
        expect(control!.getAttribute("role")).toBe("button");
        expect(control!.getAttribute("aria-disabled")).toBe("false");
        expect(shown(card).icon).toBe("mdi:refresh");
        expect(shown(card).title).toBe("");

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
        const card = await mount(extractor({ map_locked: true }));
        const control = refreshControl(card)!;
        expect(control).not.toBeNull();
        expect(getComputedStyle(control).visibility).not.toBe("hidden");
        expect(control.closest(".map-zoom-icons")).toBeNull();
    });

    // Maintainer verdict on v1.18.2 (2026-12-03): the outcome went to Home Assistant's snackbar, the
    // control only spun its icon, and "up to date" came a second after the answer. The control now
    // says everything on itself, at once.

    it("says it is refreshing on the control itself, and ignores taps meanwhile", async () => {
        const card = await mount(extractor());
        const notifications = watchNotifications(card);
        pressing(card);
        await tap(card);
        expect(shown(card)).toMatchObject({
            busy: true,
            title: "Refreshing map…",
            icon: "mdi:loading",
            tone: "busy",
            label: "Refreshing map…",
            status: "Refreshing map…",
        });
        expect(refreshControl(card)!.getAttribute("aria-disabled")).toBe("true");
        await tap(card);
        expect(card.hass.callService).toHaveBeenCalledTimes(1);
        expect(notifications.toasts()).toBe(0);
    });

    it("says 'Already up to date' on the control as soon as a download that changed nothing answers", async () => {
        const card = await mount(extractor());
        const notifications = watchNotifications(card);
        const press = pressing(card);
        await tap(card);
        // The extractor downloads (a few seconds) and finds the same map: no camera state is written.
        await settle(card.element, 2_500);
        expect(shown(card).busy).toBe(true);
        press.answer();
        await afterAnswer(card);
        expect(shown(card)).toMatchObject({
            busy: false,
            title: "Already up to date",
            icon: "mdi:check",
            // Green means the map changed; an unchanged map keeps the control's own surface.
            tone: "neutral",
            label: "Already up to date",
            status: "Already up to date",
        });
        expect(notifications.toasts()).toBe(0);
    });

    it("says 'Already up to date' after a download that took under a second, not after a 20 s wait", async () => {
        // Users' logs: a forced download takes 0.6 to 4 s. v1.18.2 took any answer under 1 s for a
        // deferred press and spun until its 20 s timeout, then said no new map arrived.
        const card = await mount(extractor());
        const press = pressing(card);
        await tap(card);
        await settle(card.element, 600);
        press.answer();
        await afterAnswer(card);
        expect(shown(card)).toMatchObject({ busy: false, title: "Already up to date" });
    });

    it("says 'Map updated' once the new map is on screen, ignoring an access-token rotation", async () => {
        const card = await mount(extractor());
        const notifications = watchNotifications(card);
        const press = pressing(card);
        await tap(card);

        // Home Assistant rotates the camera's access token every few minutes: a new picture URL and
        // last_updated, but no new map. That must not end the press.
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
        await card.fireMapLoad();
        expect(shown(card).busy).toBe(true);

        // The download: the extractor writes the new map with both timestamps, then answers.
        // Both are `datetime.now()` a few ms apart, without a zone: the attempt is set last.
        await card.updateHass(
            withExtractorTimestamps(rotated, "2026-11-01T10:00:04.106481", "2026-11-01T10:00:04.101207"),
        );
        press.answer();
        await afterAnswer(card);
        // The new snapshot is still loading: the old map is on screen, so it is not "updated" yet.
        expect(shown(card)).toMatchObject({ busy: true, title: "Refreshing map…" });
        await card.fireMapLoad();
        expect(shown(card)).toMatchObject({
            busy: false,
            title: "Map updated",
            icon: "mdi:check",
            tone: "success",
            status: "Map updated",
        });
        expect(notifications.toasts()).toBe(0);
    });

    it("says why it failed when the download did not succeed, behind a tap, and stays while open", async () => {
        const card = await mount(extractor());
        const before = withExtractorTimestamps(card.hass, "2026-11-01T09:00:00.000400", "2026-11-01T09:00:00.000100");
        await card.updateHass(before);
        const notifications = watchNotifications(card);
        const press = pressing(card);
        await tap(card);
        await settle(card.element, 1_500);
        // A download error the extractor keeps the old map for: the attempt moves, the success does
        // not. The success it reports is newer than the one the card saw: an hourly check in between
        // found the same map and wrote no state, so only its success time travelled with this state.
        await card.updateHass(
            withExtractorTimestamps(card.hass, "2026-11-01T10:00:02.512000", "2026-11-01T09:45:00.104000"),
        );
        press.answer();
        await afterAnswer(card);
        const reason = "The download failed; the last map is kept.";
        expect(shown(card)).toMatchObject({
            busy: false,
            title: "Couldn't refresh the map",
            icon: "mdi:alert-circle-outline",
            tone: "failure",
            // Collapsed, the reason is one tap away; a screen reader hears it at once.
            reason: "",
            trailing: "mdi:chevron-down",
            label: `Couldn't refresh the map: ${reason}`,
            status: `Couldn't refresh the map: ${reason}`,
        });

        // The first tap opens the reason, presses nothing, and the result stays while it is open.
        await tap(card);
        expect(shown(card)).toMatchObject({ reason, trailing: "mdi:chevron-up" });
        await settle(card.element, 30_000);
        expect(shown(card).reason).toBe(reason);
        // The next tap takes it away; still nothing pressed.
        await tap(card);
        expect(shown(card)).toMatchObject({ title: "", icon: "mdi:refresh", tone: "rest", label: "Refresh map" });
        expect(card.hass.callService).toHaveBeenCalledTimes(1);
        expect(notifications.toasts()).toBe(0);
    });

    it("says the camera is unavailable when the update failed (no reason from the extractor)", async () => {
        const card = await mount(extractor());
        const press = pressing(card);
        await tap(card);
        await settle(card.element, 1_500);
        await card.updateHass(coordinatorFailed(card.hass));
        // The button went unavailable with the camera; the press is still running.
        expect(shown(card)).toMatchObject({ busy: true, title: "Refreshing map…" });
        press.answer();
        await afterAnswer(card);
        expect(shown(card)).toMatchObject({
            title: "Couldn't refresh the map",
            tone: "failure",
            label: "Couldn't refresh the map: The map camera is unavailable.",
        });
        // Not greyed: it is a message, and it can be opened and dismissed.
        expect(refreshControl(card)!.classList.contains("unavailable")).toBe(false);
        expect(refreshControl(card)!.getAttribute("aria-disabled")).toBe("false");
        // Its reason opens although the button cannot be pressed now, and nothing is pressed.
        await tap(card);
        expect(shown(card).reason).toBe("The map camera is unavailable.");
        await tap(card);
        expect(card.hass.callService).toHaveBeenCalledTimes(1);
        // Back at rest, the control is greyed until the extractor is back.
        const control = refreshControl(card)!;
        expect(control.classList.contains("unavailable")).toBe(true);
        expect(control.getAttribute("aria-label")).toBe("Map refresh unavailable");
    });

    it("keeps a failure on screen for its full time while the button is unavailable", async () => {
        const card = await mount(extractor());
        const press = pressing(card);
        await tap(card);
        await settle(card.element, 1_500);
        await card.updateHass(coordinatorFailed(card.hass));
        press.answer();
        await afterAnswer(card);
        await settle(card.element, MAP_REFRESH_FAILURE_MS - 100);
        expect(shown(card).tone).toBe("failure");
        await settle(card.element, 200);
        expect(shown(card)).toMatchObject({ tone: "rest", label: "Map refresh unavailable" });
    });

    it("shows the extractor's own reason when the press fails after the camera did (v1.0.12)", async () => {
        const card = await mount(extractor());
        const notifications = watchNotifications(card);
        const press = pressing(card);
        await tap(card);
        await settle(card.element, 1_500);
        // The failed update reaches the card before the press's answer: it waits for the reason.
        await card.updateHass(coordinatorFailed(card.hass));
        expect(shown(card).busy).toBe(true);
        press.fail({ code: "home_assistant_error", message: "The map could not be downloaded from the cloud" });
        await afterAnswer(card);
        expect(shown(card)).toMatchObject({
            busy: false,
            tone: "failure",
            label: "Couldn't refresh the map: The map could not be downloaded from the cloud",
        });
        await tap(card);
        expect(shown(card).reason).toBe("The map could not be downloaded from the cloud");
        expect(notifications.toasts()).toBe(0);
    });

    it("shows Home Assistant's reason on the control when it rejects the press", async () => {
        const card = await mount(extractor());
        const notifications = watchNotifications(card);
        (card.hass.callService as ReturnType<typeof vi.fn>).mockRejectedValueOnce({ code: "x", message: "boom" });
        await tap(card);
        await afterAnswer(card);
        expect(shown(card)).toMatchObject({ busy: false, tone: "failure", label: "Couldn't refresh the map: boom" });
        expect(notifications.toasts()).toBe(0);
    });

    it("waits for a deferred download when the press answers with its own button state, and says what it brings", async () => {
        // A debounced press (the upstream extractor, or this one before v1.0.12) within 10 s of
        // another refresh: Home Assistant writes the button's state and the press answers at once,
        // before any download. That answer proves nothing, so the card keeps waiting for the camera.
        const card = await mount(extractor());
        const press = pressing(card);
        await tap(card);
        press.answer();
        await afterAnswer(card);
        await settle(card.element, 1_500);
        expect(shown(card)).toMatchObject({ busy: true, title: "Refreshing map…" });

        // The deferred download brings a new map.
        await card.updateHass(withExtractorTimestamps(card.hass, "2026-11-01T10:00:08", "2026-11-01T10:00:08"));
        await card.fireMapLoad();
        expect(shown(card)).toMatchObject({ busy: false, title: "Map updated", tone: "success" });
    });

    it("says no new map came yet when a deferred press brings no change before the timeout", async () => {
        const card = await mount(extractor());
        const press = pressing(card);
        await tap(card);
        press.answer();
        await afterAnswer(card);
        await settle(card.element, MAP_REFRESH_BUTTON_TIMEOUT_MS - 200);
        expect(shown(card).busy).toBe(true);
        await settle(card.element, 300);
        expect(shown(card)).toMatchObject({ busy: false, title: "No new map yet", tone: "neutral" });

        // If the deferred download then does bring a new map, the control says so.
        await card.updateHass(withExtractorTimestamps(card.hass, "2026-11-01T10:00:21", "2026-11-01T10:00:21"));
        expect(shown(card)).toMatchObject({ title: "Map updated", tone: "success" });
    });

    it("says the refresh is taking long when the press does not answer in time", async () => {
        const card = await mount(extractor());
        const press = pressing(card);
        await tap(card);
        await settle(card.element, MAP_REFRESH_BUTTON_TIMEOUT_MS + 100);
        expect(shown(card)).toMatchObject({ busy: false, title: "Refresh is taking long", icon: "mdi:timer-sand" });
        // A late answer that brought nothing says nothing more.
        press.answer();
        await afterAnswer(card);
        expect(shown(card).title).toBe("Refresh is taking long");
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

    it("can be pressed, opened and dismissed with the keyboard", async () => {
        const card = await mount(extractor());
        expect(refreshControl(card)!.getAttribute("tabindex")).toBe("0");
        (card.hass.callService as ReturnType<typeof vi.fn>).mockRejectedValueOnce({ code: "x", message: "boom" });
        const key = async (name: string): Promise<void> => {
            refreshControl(card)!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
            await afterAnswer(card);
        };
        await key("Enter");
        expect(card.hass.callService).toHaveBeenCalledTimes(1);
        expect(shown(card).tone).toBe("failure");
        await key(" ");
        expect(shown(card).reason).toBe("boom");
        await key("Enter");
        expect(shown(card).tone).toBe("rest");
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

describe("map refresh control: how long a result stays", () => {
    async function upToDate(): Promise<CardHandle> {
        const card = await mount(extractor());
        const press = pressing(card);
        await tap(card);
        await settle(card.element, 1_200);
        press.answer();
        await afterAnswer(card);
        expect(shown(card).title).toBe("Already up to date");
        return card;
    }

    it("returns to rest after a result has been on screen long enough to read", async () => {
        const card = await upToDate();
        await settle(card.element, MAP_REFRESH_RESULT_MS - 100);
        expect(shown(card).title).toBe("Already up to date");
        await settle(card.element, 200);
        expect(shown(card)).toMatchObject({ title: "", tone: "rest", label: "Refresh map", status: "" });
    });

    it("dismisses a result at a tap without starting another download", async () => {
        const card = await upToDate();
        await tap(card);
        expect(shown(card).tone).toBe("rest");
        expect(card.hass.callService).toHaveBeenCalledTimes(1);
        // At rest, the next tap refreshes again.
        await tap(card);
        expect(card.hass.callService).toHaveBeenCalledTimes(2);
    });

    it("holds a result while a mouse rests on it", async () => {
        const card = await upToDate();
        const control = refreshControl(card)!;
        // The mouse comes when the result has almost run out.
        await settle(card.element, MAP_REFRESH_RESULT_MS - 500);
        control.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
        await settle(card.element, MAP_REFRESH_RESULT_MS * 3);
        expect(shown(card).title).toBe("Already up to date");
        control.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
        // Once it leaves, the result still stays long enough to finish reading it.
        await settle(card.element, MAP_REFRESH_RESUME_MS - 100);
        expect(shown(card).title).toBe("Already up to date");
        await settle(card.element, 200);
        expect(shown(card).tone).toBe("rest");
    });

    it("keeps a result's time when a mouse that never rested on it leaves", async () => {
        // A pointer that entered before the result was drawn, or slid off the pill as it grew, sends a
        // leave with no enter for this result: it must not cut a 10 s failure down to the resume time.
        const card = await mount(extractor());
        (card.hass.callService as ReturnType<typeof vi.fn>).mockRejectedValueOnce({ code: "x", message: "boom" });
        await tap(card);
        await afterAnswer(card);
        expect(shown(card).tone).toBe("failure");
        refreshControl(card)!.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
        await settle(card.element, MAP_REFRESH_FAILURE_MS - 100);
        expect(shown(card).tone).toBe("failure");
        await settle(card.element, 200);
        expect(shown(card).tone).toBe("rest");
    });

    it("holds a result that appears under a resting mouse, and keeps what was left of it", async () => {
        const card = await mount(extractor());
        const control = refreshControl(card)!;
        // The mouse rests on the control from the tap on: the result that comes is held at once.
        control.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
        const press = pressing(card);
        await tap(card);
        await settle(card.element, 1_200);
        press.answer();
        await afterAnswer(card);
        await settle(card.element, MAP_REFRESH_RESULT_MS * 3);
        expect(shown(card).title).toBe("Already up to date");
        control.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
        // Held from its start, it still had its full time when the mouse left.
        await settle(card.element, MAP_REFRESH_RESULT_MS - 100);
        expect(shown(card).title).toBe("Already up to date");
        await settle(card.element, 200);
        expect(shown(card).tone).toBe("rest");
    });

    it("stops counting while the tab is hidden, and goes on with what was left once it is shown", async () => {
        const card = await mount(extractor());
        (card.hass.callService as ReturnType<typeof vi.fn>).mockRejectedValueOnce({ code: "x", message: "boom" });
        await tap(card);
        await afterAnswer(card);
        await settle(card.element, 4_000);
        // The user switches to another tab with the failure on screen, and comes back much later.
        await clock.setDocumentHidden(true);
        await settle(card.element, 15_000);
        await clock.setDocumentHidden(false);
        expect(shown(card).tone).toBe("failure");
        await settle(card.element, MAP_REFRESH_FAILURE_MS - 4_000 - 100);
        expect(shown(card).tone).toBe("failure");
        await settle(card.element, 200);
        expect(shown(card).tone).toBe("rest");
    });

    it("keeps a failure longer, and a result that came in a hidden tab until the tab is shown", async () => {
        const card = await mount(extractor());
        (card.hass.callService as ReturnType<typeof vi.fn>).mockRejectedValueOnce({ code: "x", message: "boom" });
        await tap(card);
        await afterAnswer(card);
        await settle(card.element, MAP_REFRESH_FAILURE_MS - 100);
        expect(shown(card).tone).toBe("failure");
        await settle(card.element, 200);
        expect(shown(card).tone).toBe("rest");

        await clock.setDocumentHidden(true);
        const press = pressing(card);
        await tap(card);
        await settle(card.element, 1_200);
        press.answer();
        await afterAnswer(card);
        await settle(card.element, MAP_REFRESH_RESULT_MS * 5);
        expect(shown(card).title).toBe("Already up to date");
        await clock.setDocumentHidden(false);
        await settle(card.element, MAP_REFRESH_RESULT_MS + 100);
        expect(shown(card).tone).toBe("rest");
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
        const notifications = watchNotifications(card);
        await tap(card);
        await settle(card.element, 5_000);
        expect(shown(card)).toMatchObject({ busy: true, title: "Refreshing map…" });
        await card.updateHass(
            withState(card.hass, CAMERA, { attributes: { ...card.hass.states[CAMERA].attributes, version: 2 } }).hass,
        );
        await card.fireMapLoad();
        expect(shown(card)).toMatchObject({ busy: false, title: "Map updated" });

        await tap(card);
        await tap(card);
        await settle(card.element, MAP_REFRESH_BUTTON_TIMEOUT_MS + 100);
        expect(shown(card)).toMatchObject({ busy: false, title: "No new map yet", icon: "mdi:information-outline" });
        expect(notifications.toasts()).toBe(0);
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
