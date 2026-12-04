import type { Page } from "@playwright/test";

import {
    card,
    cameraRequests,
    expect,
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
 *   presses the real button, the camera gets a new picture and the card loads it, and the control
 *   says "Map updated" once that map is on screen;
 * - every outcome is said on the control itself, never in Home Assistant's notification, and as
 *   soon as the press's answer allows: "Already up to date" within moments of the answer, not after
 *   a fixed wait (maintainer, 2026-12-03);
 * - a deferred press (the debouncer) is told from a download by Home Assistant's own ordering: the
 *   button's state is written just before the press, so a deferred answer follows it at once.
 *
 * It runs in Chromium and WebKit; the control is proven painted in its box by its pixels.
 */

/** The fake extractor's simulated cloud download (`DOWNLOAD_SECONDS` in its `__init__.py`). */
const DOWNLOAD_MS = 1_500;
/** What the card may add on top of the download: the press's round trip and a render, not a wait. */
const PROMPT_MS = 600;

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
        expect(updated.title).toBe("Map updated");
        expect(updated.tone).toBe("success");
        expect(updated.ms, "it ends with the download and the new map, not after a timeout").toBeLessThan(
            DOWNLOAD_MS + PROMPT_MS,
        );
        // "Map updated" is said once the new map is on screen: the card had loaded it by then.
        expect(
            Object.keys(await cameraRequests(page)).some(key => key.startsWith("extractor-")),
            "the new map was loaded before the control said so",
        ).toBe(true);
        await expectPaintedInPlace(page, target, `${engine} map updated`);
        await shot(page, `map-refresh-updated-${engine}`);
    });

    test("extractor v1.0.11: every press ends on the control, saying how it went", async ({
        loggedIn: page,
    }, testInfo) => {
        const engine = testInfo.project.name;
        const target = await openReadyCard(page);
        await waitForCooldown();

        // The maintainer's report: the same map writes no camera state. The press's answer is the
        // end of the download, and the control says so at once (v1.18.2 waited another second).
        const same = await press(page, target, "same_map");
        expect(same.title).toBe("Already up to date");
        expect(same.tone).toBe("neutral");
        expect(same.ms).toBeLessThan(DOWNLOAD_MS + PROMPT_MS);
        expect(same.afterAnswer, "said within moments of the answer, no fixed wait").toBeLessThan(250);
        await shot(page, `map-refresh-up-to-date-${engine}`);

        // Within the debouncer's 10 s cooldown the press answers at once and the download runs at
        // its end: the control keeps refreshing and reports the map that download brings.
        const late = await press(page, target, "new_map", { screenshotBusy: `map-refresh-busy-${engine}` });
        expect(late.title).toBe("Map updated");
        expect(late.ms, "it waited for the deferred download").toBeGreaterThan(2_000);

        // Pressed again within the next cooldown, the download is deferred and brings the same map:
        // the card cannot tell that from a press that did nothing, so it says only that no new map
        // came yet.
        const nothing = await press(page, target, "same_map");
        expect(nothing.title).toBe("No new map yet");
        expect(nothing.ms).toBeGreaterThan(15_000);
        await shot(page, `map-refresh-no-new-map-${engine}`);
        await waitForCooldown();

        // A download error the extractor keeps the old map for: the reason is one tap away.
        const error = await press(page, target, "download_error");
        expect(error.title).toBe("Couldn't refresh the map");
        expect(error.tone).toBe("failure");
        expect(error.label).toBe("Couldn't refresh the map: The download failed; the last map is kept.");
        await shot(page, `map-refresh-failed-${engine}`);
        expect(await openReason(target)).toBe("The download failed; the last map is kept.");
        await expectPaintedInPlace(page, target, `${engine} failure reason`);
        await shot(page, `map-refresh-failed-reason-open-${engine}`);
        await waitForCooldown();

        // The update fails: the camera and the button go unavailable.
        const failed = await press(page, target, "update_failed");
        expect(failed.label).toBe("Couldn't refresh the map: The map camera is unavailable.");
        // The button went unavailable with the camera; the failure is still a message, not greyed.
        expect(await controlAttribute(target, "aria-disabled")).toBe("false");
        await recover(page, target);

        // A cloud that does not answer: the press is still running when the card gives up.
        await waitForCooldown();
        const hang = await press(page, target, "hang");
        expect(hang.title).toBe("Refresh is taking long");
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
        expect(updated.title).toBe("Map updated");
        expect(updated.ms).toBeLessThan(DOWNLOAD_MS + PROMPT_MS);

        // No debouncer: pressed again at once, it downloads and answers, so the card says the map
        // is up to date the moment the answer comes.
        const same = await press(page, target, "same_map", v12);
        expect(same.title).toBe("Already up to date");
        expect(same.ms).toBeLessThan(DOWNLOAD_MS + PROMPT_MS);
        expect(same.afterAnswer, "said within moments of the answer, no fixed wait").toBeLessThan(250);

        // A download error the extractor keeps the old map for fails the press, with the reason.
        const error = await press(page, target, "download_error", v12);
        expect(error.label).toBe("Couldn't refresh the map: The map could not be downloaded from the cloud");
        expect(await openReason(target)).toBe("The map could not be downloaded from the cloud");
        await shot(page, `map-refresh-failed-extractor-reason-${engine}`);

        const failed = await press(page, target, "update_failed", v12);
        expect(failed.label).toContain("Couldn't refresh the map: Could not update the map");
        await recover(page, target);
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

/**
 * Brings the extractor back after a failed update: a refresh that serves the cached map. The mouse
 * leaves the control, which holds a result while it rests there.
 */
async function recover(page: Page, target: CardHandle): Promise<void> {
    await page.mouse.move(0, 0);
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

interface Pressed {
    /** The words on the control when the press ended, its tone and its accessible name. */
    title: string;
    tone: string;
    label: string;
    /** From the tap to the outcome on the control. */
    ms: number;
    /** From the press's answer reaching the page to the outcome on the control. */
    afterAnswer: number;
}

/** What the control shows: its words, tone, name, and whether it is busy. */
function controlState(target: CardHandle): Promise<{ busy: boolean; title: string; tone: string; label: string }> {
    return target.evaluate((element, selector) => {
        const control = element.shadowRoot!.querySelector(selector)!;
        return {
            busy: control.getAttribute("aria-busy") === "true",
            title: control.querySelector(".feedback-title")?.textContent?.trim() ?? "",
            tone:
                [...control.classList]
                    .find(name => name.startsWith("feedback-tone-"))
                    ?.slice("feedback-tone-".length) ?? "",
            label: control.getAttribute("aria-label") ?? "",
        };
    }, CONTROL);
}

/** Opens a failure's reason with a tap, as a user would, and reads it. */
async function openReason(target: CardHandle): Promise<string> {
    await target.locator.locator(CONTROL).click();
    let reason = "";
    await expect
        .poll(
            async () =>
                (reason = await target.evaluate(
                    (element, selector) =>
                        element.shadowRoot!.querySelector(`${selector} .feedback-reason`)?.textContent?.trim() ?? "",
                    CONTROL,
                )),
        )
        .not.toBe("");
    return reason;
}

/**
 * Sets what the next download brings, puts the control back at rest (a tap on a result only
 * dismisses it), taps it and waits for the outcome on the control. Resolves to what the control
 * says and how long it took. No notification may reach Home Assistant's snackbar meanwhile.
 */
async function press(
    page: Page,
    target: CardHandle,
    result: "new_map" | "same_map" | "download_error" | "update_failed" | "hang",
    options: { extractorVersion?: "1.0.11" | "1.0.12"; screenshotBusy?: string } = {},
): Promise<Pressed> {
    await wsSend("call_service", {
        domain: "xiaomi_cloud_map_extractor",
        service: "e2e_next_download",
        service_data: { result, extractor_version: options.extractorVersion ?? "1.0.11" },
    });
    for (let taps = 0; (await controlState(target)).label !== "Refresh map"; taps++) {
        expect(taps, "the control returns to rest at a tap").toBeLessThan(3);
        await target.locator.locator(CONTROL).click();
    }
    await watchPage(page);
    const started = Date.now();
    await target.locator.locator(CONTROL).click();
    await expect.poll(async () => (await controlState(target)).busy, { timeout: 5_000 }).toBe(true);
    const busy = await controlState(target);
    expect(busy, "the control says it is refreshing").toMatchObject({ title: "Refreshing map…", tone: "busy" });
    if (options.screenshotBusy) {
        await page.waitForTimeout(1_500);
        expect((await controlState(target)).busy, "still refreshing for the deferred download").toBe(true);
        await expectPaintedInPlace(page, target, "busy");
        await shot(page, options.screenshotBusy);
    }
    await expect.poll(async () => (await controlState(target)).busy, { timeout: 25_000, intervals: [50] }).toBe(false);
    const ms = Date.now() - started;
    const ended = await controlState(target);
    const watched = await page.evaluate(() => (window as unknown as { __mapRefreshWatch: Watch }).__mapRefreshWatch);
    expect(watched.notifications, "nothing goes to Home Assistant's notification").toEqual([]);
    return { ...ended, ms, afterAnswer: watched.ended - watched.answered };
}

interface Watch {
    notifications: string[];
    answered: number;
    ended: number;
}

/**
 * Records, on the page, every message sent to Home Assistant's notification (`hass-notification`),
 * when the press's answer arrived on the websocket and when the control left its busy state.
 */
function watchPage(page: Page): Promise<void> {
    return page.evaluate(
        ({ selector }) => {
            const record = window as unknown as {
                __mapRefreshWatch: Watch;
                __mapRefreshWatching?: boolean;
            };
            record.__mapRefreshWatch = { notifications: [], answered: 0, ended: 0 };
            if (record.__mapRefreshWatching) return;
            record.__mapRefreshWatching = true;
            window.addEventListener(
                "hass-notification",
                event => {
                    const message = (event as CustomEvent<{ message?: string }>).detail?.message;
                    if (message) record.__mapRefreshWatch.notifications.push(message);
                },
                true,
            );
            const ha = document.querySelector("home-assistant") as unknown as {
                hass: { connection: { socket: WebSocket } };
            };
            const socket = ha.hass.connection.socket;
            let pressId: number | undefined;
            const send = socket.send.bind(socket);
            socket.send = (data: string): void => {
                try {
                    const message = JSON.parse(data);
                    if (message.type === "call_service" && message.service === "press") pressId = message.id;
                } catch {
                    // not JSON
                }
                send(data);
            };
            socket.addEventListener("message", event => {
                const messages = JSON.parse(event.data);
                for (const message of Array.isArray(messages) ? messages : [messages]) {
                    if (message.type === "result" && message.id === pressId) {
                        record.__mapRefreshWatch.answered = performance.now();
                    }
                }
            });
            const findCard = (root: Document | ShadowRoot): Element | null => {
                const found = root.querySelector("better-xiaomi-vacuum-map-card");
                if (found) return found;
                for (const node of Array.from(root.querySelectorAll("*"))) {
                    const inner = node.shadowRoot ? findCard(node.shadowRoot) : null;
                    if (inner) return inner;
                }
                return null;
            };
            const card = findCard(document)!;
            new MutationObserver(() => {
                const busy = card.shadowRoot!.querySelector(selector)?.getAttribute("aria-busy");
                if (busy === "false" && record.__mapRefreshWatch.ended === 0 && record.__mapRefreshWatch.answered) {
                    record.__mapRefreshWatch.ended = performance.now();
                }
            }).observe(card.shadowRoot!, { subtree: true, attributes: true, attributeFilter: ["aria-busy"] });
        },
        { selector: CONTROL },
    );
}
