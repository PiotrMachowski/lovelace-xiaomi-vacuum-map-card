import type { Page } from "@playwright/test";

import {
    card,
    cameraRequests,
    expect,
    haNotification,
    openDashboard,
    resetCameraRequests,
    shot,
    test,
    waitForCard,
    waitForMapImage,
    wsSend,
    type CardHandle,
} from "./helpers";

/**
 * The map refresh control against a real Home Assistant (`e2e-map-refresh`), with a fake Xiaomi
 * Cloud Map Extractor (`custom_components/xiaomi_cloud_map_extractor`, the real integration's
 * domain): a map camera and its "Force map update" button on one device, the button diagnostic and
 * enabled by default as the real one is. Proves what the mock cannot:
 *
 * - with the button disabled on purpose, Home Assistant drops its state and the card draws nothing
 *   for the (admin) e2e user: no set-up control or hint;
 * - once the entity is enabled again and the integration has reloaded, the control appears and
 *   presses the real button, the camera gets a new picture and the card loads it, and the spinner
 *   ends.
 *
 * It runs in Chromium and WebKit; the control is proven painted in its box by its pixels.
 */

const CAMERA = "camera.extractor_vacuum_map";
const BUTTON = "button.extractor_vacuum_force_map_update";
const CONTROL = ".map-refresh-button";

interface RegistryEntry {
    disabled_by: string | null;
}

/** Disables the button as a user would on purpose, and waits for Home Assistant to drop its state. */
async function disableButton(page: Page): Promise<void> {
    const entry = await wsSend<RegistryEntry>("config/entity_registry/get", { entity_id: BUTTON });
    if (entry.disabled_by == null) {
        await wsSend("config/entity_registry/update", { entity_id: BUTTON, disabled_by: "user" });
    }
    await expect
        .poll(() => buttonHasState(), { timeout: 120_000, message: "the disabled button's state is removed" })
        .toBe(false);
    await page.reload();
}

async function buttonHasState(): Promise<boolean> {
    const states = await wsSend<{ entity_id: string }[]>("get_states");
    return states.some(state => state.entity_id === BUTTON);
}

function controlClass(target: CardHandle): Promise<string | null> {
    return target.evaluate(
        (element, selector) => element.shadowRoot?.querySelector(selector)?.getAttribute("class") ?? null,
        CONTROL,
    );
}

function controlAttribute(target: CardHandle, name: string): Promise<string | null> {
    return target.evaluate(
        (element, input) => element.shadowRoot?.querySelector(input.selector)?.getAttribute(input.name) ?? null,
        { selector: CONTROL, name },
    );
}

/** Hiding the control must change the pixels inside its own box. */
async function expectPaintedInPlace(page: Page, target: CardHandle, label: string): Promise<void> {
    const box = await target.locator.locator(CONTROL).boundingBox();
    expect(box, `${label}: the control has a box`).not.toBeNull();
    const clip = {
        x: Math.floor(box!.x),
        y: Math.floor(box!.y),
        width: Math.ceil(box!.width),
        height: Math.ceil(box!.height),
    };
    const shown = await page.screenshot({ clip, animations: "disabled" });
    await target.evaluate((element, selector) => {
        (element.shadowRoot.querySelector(selector) as HTMLElement).style.visibility = "hidden";
    }, CONTROL);
    const hidden = await page.screenshot({ clip, animations: "disabled" });
    await target.evaluate((element, selector) => {
        (element.shadowRoot.querySelector(selector) as HTMLElement).style.visibility = "";
    }, CONTROL);
    expect(shown.equals(hidden), `${label}: the control is painted where it is laid out`).toBe(false);
}

async function openCard(page: Page): Promise<CardHandle> {
    await openDashboard(page, "/e2e-map-refresh/refresh");
    await waitForCard(page);
    const target = await card(page);
    await waitForMapImage(target);
    return target;
}

test.describe("map refresh control with Xiaomi Cloud Map Extractor's force_update button", () => {
    test.describe.configure({ mode: "serial", timeout: 300_000 });

    test("a disabled button draws nothing; enabled, it is pressed", async ({ loggedIn: page }, testInfo) => {
        const engine = testInfo.project.name;
        await disableButton(page);

        // Disabled: no state in hass.states, so no control and no set-up state.
        let target = await openCard(page);
        await page.waitForTimeout(3_000);
        expect(await controlClass(target), "no control for a disabled button").toBeNull();
        await shot(page, `map-refresh-disabled-${engine}`);

        // The user enables it again; Home Assistant reloads the entry and the button gets a state.
        await wsSend("config/entity_registry/update", { entity_id: BUTTON, disabled_by: null });
        target = await card(page);
        await expect
            .poll(() => controlAttribute(target, "aria-label"), {
                timeout: 120_000,
                message: "the control is ready once the integration has reloaded",
            })
            .toBe("Refresh map");
        // The reload also brought the camera back; wait for its map before pressing.
        await waitForMapImage(target);
        await expectPaintedInPlace(page, target, `${engine} ready`);
        await shot(page, `map-refresh-ready-${engine}`);

        // A press downloads the map: the camera gets a new picture, the card loads it, the spinner
        // ends and the card says so.
        await resetCameraRequests(page);
        const updated = await press(page, target, "new_map");
        expect(updated.notification).toBe("Map updated");
        expect(updated.ms, "the spinner ends with the download, not after a timeout").toBeLessThan(6_000);
        await expect
            .poll(async () => Object.keys(await cameraRequests(page)).some(key => key.startsWith("extractor-")), {
                timeout: 15_000,
                message: "the card loads the new map",
            })
            .toBe(true);
        await shot(page, `map-refresh-updated-${engine}`);
    });

    test("extractor v1.0.11: every press ends with a message saying how it went", async ({
        loggedIn: page,
    }, testInfo) => {
        const engine = testInfo.project.name;
        const target = await openReadyCard(page);
        await waitForCooldown();

        // The maintainer's report: the same map writes no camera state, and the press spun for 30 s
        // and ended with nothing. The press's answer is the end of the download.
        const same = await press(page, target, "same_map");
        expect(same.notification).toBe("The map is already up to date");
        expect(same.ms).toBeLessThan(6_000);
        await shot(page, `map-refresh-up-to-date-${engine}`);

        // Within the debouncer's 10 s cooldown the press answers at once and the download runs at
        // its end: the card keeps spinning and reports the map that download brings.
        const late = await press(page, target, "new_map", { screenshotBusy: `map-refresh-busy-${engine}` });
        expect(late.notification).toBe("Map updated");
        expect(late.ms, "the spinner waited for the deferred download").toBeGreaterThan(2_000);

        // Pressed again within the next cooldown, the download is deferred and brings the same map:
        // the card cannot tell that from a press that did nothing, so it says only that no new map
        // arrived.
        const nothing = await press(page, target, "same_map");
        expect(nothing.notification).toBe("No new map arrived");
        expect(nothing.ms).toBeGreaterThan(15_000);
        await shot(page, `map-refresh-no-new-map-${engine}`);
        await waitForCooldown();

        // A download error the extractor keeps the old map for.
        const error = await press(page, target, "download_error");
        expect(error.notification).toBe("Could not refresh the map");
        await shot(page, `map-refresh-failed-${engine}`);
        await waitForCooldown();

        // The update fails: the camera and the button go unavailable.
        const failed = await press(page, target, "update_failed");
        expect(failed.notification).toBe("Could not refresh the map");
        await recover(target);

        // A cloud that does not answer: the press is still running when the card gives up.
        await waitForCooldown();
        const hang = await press(page, target, "hang");
        expect(hang.notification).toBe("The map refresh is taking too long");
        await shot(page, `map-refresh-timed-out-${engine}`);
        // Let the hung download end before the next test.
        await new Promise(resolve => setTimeout(resolve, 10_000));
    });

    test("extractor v1.0.12: the press answers after every download and fails with its reason", async ({
        loggedIn: page,
    }, testInfo) => {
        const engine = testInfo.project.name;
        const target = await openReadyCard(page);
        const v12 = { extractorVersion: "1.0.12" as const };

        const updated = await press(page, target, "new_map", v12);
        expect(updated.notification).toBe("Map updated");
        expect(updated.ms).toBeLessThan(6_000);

        // No debouncer: pressed again at once, it downloads and answers, so the card can say the map
        // is up to date instead of waiting.
        const same = await press(page, target, "same_map", v12);
        expect(same.notification).toBe("The map is already up to date");
        expect(same.ms).toBeLessThan(6_000);

        // A download error the extractor keeps the old map for fails the press, with the reason.
        const error = await press(page, target, "download_error", v12);
        expect(error.notification).toBe("Failed to call service: The map could not be downloaded from the cloud");
        await shot(page, `map-refresh-failed-reason-${engine}`);

        const failed = await press(page, target, "update_failed", v12);
        expect(failed.notification).toContain("Failed to call service: Could not update the map");
        await recover(target);
    });
});

/** The dashboard with the control ready to press. */
async function openReadyCard(page: Page): Promise<CardHandle> {
    const target = await openCard(page);
    await expect.poll(() => controlAttribute(target, "aria-label"), { timeout: 60_000 }).toBe("Refresh map");
    return target;
}

/** Home Assistant's refresh debouncer: another request within 10 s of the last one is deferred. */
async function waitForCooldown(): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 11_000));
}

/** Brings the extractor back after a failed update: a refresh that serves the cached map. */
async function recover(target: CardHandle): Promise<void> {
    await wsSend("call_service", {
        domain: "xiaomi_cloud_map_extractor",
        service: "e2e_next_download",
        service_data: { result: "new_map" },
    });
    await wsSend("call_service", {
        domain: "homeassistant",
        service: "update_entity",
        service_data: { entity_id: CAMERA },
    });
    await expect.poll(() => controlAttribute(target, "aria-label"), { timeout: 30_000 }).toBe("Refresh map");
}

/**
 * Sets what the next download brings, taps the control and waits for the spinner to end. Resolves
 * to the notification on screen when it ended and how long it spun.
 */
async function press(
    page: Page,
    target: CardHandle,
    result: "new_map" | "same_map" | "download_error" | "update_failed" | "hang",
    options: { extractorVersion?: "1.0.11" | "1.0.12"; screenshotBusy?: string } = {},
): Promise<{ notification: string; ms: number }> {
    await wsSend("call_service", {
        domain: "xiaomi_cloud_map_extractor",
        service: "e2e_next_download",
        service_data: { result, extractor_version: options.extractorVersion ?? "1.0.11" },
    });
    const sent = await notificationsSent(page);
    const started = Date.now();
    await target.locator.locator(CONTROL).click();
    await expect.poll(() => controlAttribute(target, "aria-busy"), { timeout: 5_000 }).toBe("true");
    if (options.screenshotBusy) {
        await page.waitForTimeout(1_500);
        expect(await controlAttribute(target, "aria-busy"), "still spinning for the deferred download").toBe("true");
        await shot(page, options.screenshotBusy);
    }
    await expect.poll(() => controlAttribute(target, "aria-busy"), { timeout: 25_000, intervals: [100] }).toBe("false");
    const ms = Date.now() - started;
    // The card's message for this press, then the same text on screen in Home Assistant's snackbar.
    let notification = "";
    await expect
        .poll(async () => (notification = (await notificationsSent(page))[sent.length] ?? ""), { timeout: 5_000 })
        .not.toBe("");
    await expect.poll(() => haNotification(page), { timeout: 5_000 }).toBe(notification);
    return { notification, ms };
}

/**
 * The messages the card has sent to Home Assistant's notification (`hass-notification`) on this page,
 * in order. Reading what was sent, not only what is on screen, tells two equal messages apart.
 */
function notificationsSent(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        const record = window as unknown as { __mapRefreshNotifications?: string[] };
        if (!record.__mapRefreshNotifications) {
            const sent: string[] = [];
            record.__mapRefreshNotifications = sent;
            window.addEventListener(
                "hass-notification",
                event => {
                    const message = (event as CustomEvent<{ message?: string }>).detail?.message;
                    if (message) sent.push(message);
                },
                true,
            );
        }
        return [...record.__mapRefreshNotifications];
    });
}
