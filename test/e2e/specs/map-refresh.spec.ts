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

        // A press downloads the map: the camera gets a new picture and the card loads it.
        const before = await page.evaluate(
            id => (document.querySelector("home-assistant") as any).hass.states[id].attributes.last_update_timestamp,
            CAMERA,
        );
        await resetCameraRequests(page);
        await target.locator.locator(CONTROL).click();
        await expect
            .poll(
                () =>
                    page.evaluate(
                        id =>
                            (document.querySelector("home-assistant") as any).hass.states[id].attributes
                                .last_update_timestamp,
                        CAMERA,
                    ),
                { timeout: 15_000, message: "the camera reports the forced download" },
            )
            .toBe(before + 1);
        await expect
            .poll(async () => (await cameraRequests(page))[`extractor-${before + 1}`] ?? 0, {
                timeout: 15_000,
                message: "the card loads the new map",
            })
            .toBeGreaterThan(0);
        await expect.poll(() => controlAttribute(target, "aria-busy"), { timeout: 15_000 }).toBe("false");
        await shot(page, `map-refresh-pressed-${engine}`);
    });
});
