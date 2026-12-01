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
 * disabled by default as the real one is. Proves what the mock cannot:
 *
 * - Home Assistant's real display registry leaves the disabled button out, and the real
 *   `search/related` with `include_disabled_entities` and `get_entries` let the card find it for
 *   the (admin) e2e user, who is shown the dimmed set-up control;
 * - a tap on it opens Home Assistant's own more-info dialog on the entity's settings, for an entity
 *   that has no state, with the switch that enables it;
 * - once the entity is enabled and the integration has reloaded, the control presses the real
 *   button, the camera gets a new picture and the card loads it, and the spinner ends.
 *
 * It runs in Chromium and WebKit; the control is proven painted in its box by its pixels.
 */

const CAMERA = "camera.extractor_vacuum_map";
const BUTTON = "button.extractor_vacuum_force_map_update";
const CONTROL = ".map-refresh-button";

interface RegistryEntry {
    disabled_by: string | null;
}

/** Disables the button as the integration ships it, and waits for Home Assistant to drop its state. */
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

/**
 * Closes Home Assistant's more-info dialog. Escape closes one level at a time and a key pressed
 * while it animates can be lost, so press until a trial click reaches the map overlay again.
 */
async function closeDialog(page: Page, target: CardHandle): Promise<void> {
    const reachable = async (): Promise<boolean> => {
        try {
            // The lock beside the control: the control itself may be greyed (aria-disabled) by now.
            await target.locator.locator(".map-overlay-top-right > ha-icon").click({ trial: true, timeout: 1_000 });
            return true;
        } catch {
            return false;
        }
    };
    for (let attempt = 0; attempt < 10 && !(await reachable()); attempt++) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(500);
    }
    expect(await reachable(), "the more-info dialog is closed").toBe(true);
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

    test("a disabled button is set up from Home Assistant's own settings, then pressed", async ({
        loggedIn: page,
    }, testInfo) => {
        const engine = testInfo.project.name;
        await disableButton(page);

        // Disabled: Home Assistant's display registry does not list it; the card asks the registry.
        let target = await openCard(page);
        await expect.poll(() => controlClass(target), { timeout: 30_000 }).toContain("setup");
        expect(await controlAttribute(target, "aria-label")).toContain("Force map update");
        await expectPaintedInPlace(page, target, `${engine} set-up`);
        await shot(page, `map-refresh-setup-${engine}`);

        // The tap opens Home Assistant's more-info dialog on the entity's settings, which says the
        // entity is disabled and offers its own Enable button. The card itself changes nothing.
        await target.locator.locator(CONTROL).click();
        const disabledNotice = page.getByText("This entity is disabled.");
        await expect(disabledNotice).toBeVisible({ timeout: 15_000 });
        await expect(page.getByText("Force map update").first()).toBeVisible();
        await shot(page, `map-refresh-settings-dialog-${engine}`);
        // Opening the settings changed nothing: the entity is still disabled ("integration" as
        // installed, "user" when a previous run disabled it again).
        expect(
            (await wsSend<RegistryEntry>("config/entity_registry/get", { entity_id: BUTTON })).disabled_by,
        ).not.toBeNull();

        // The user enables it with Home Assistant's button; Home Assistant reloads the entry.
        await page.getByRole("button", { name: "Enable", exact: true }).click();
        // Home Assistant confirms that the entity is added once the integration reloads.
        await expect(page.getByText("will be added to Home Assistant in 30 seconds")).toBeVisible({ timeout: 15_000 });
        await shot(page, `map-refresh-enabled-dialog-${engine}`);
        await page.getByRole("button", { name: "OK", exact: true }).click();
        await expect
            .poll(
                async () =>
                    (await wsSend<RegistryEntry>("config/entity_registry/get", { entity_id: BUTTON })).disabled_by,
                { timeout: 15_000, message: "Home Assistant's Enable button enabled the entity" },
            )
            .toBeNull();
        await closeDialog(page, target);
        // Until the entry reloads (about 30 s), Home Assistant gives the entity a restored
        // `unavailable` state: the control is greyed and inert, then becomes the refresh control.
        target = await card(page);
        await expect
            .poll(() => controlAttribute(target, "aria-label"), { timeout: 30_000 })
            .toBe("Map refresh unavailable");
        expect(await controlAttribute(target, "aria-disabled")).toBe("true");
        await shot(page, `map-refresh-unavailable-${engine}`);
        await expect
            .poll(() => controlAttribute(target, "aria-label"), {
                timeout: 120_000,
                message: "the control is ready once the integration has reloaded",
            })
            .toBe("Refresh map");
        expect(await controlClass(target)).not.toContain("setup");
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
