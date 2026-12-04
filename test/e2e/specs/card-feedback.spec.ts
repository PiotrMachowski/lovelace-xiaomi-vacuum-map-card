import type { Page } from "@playwright/test";
import {
    card,
    type CardHandle,
    cardMessage,
    clickRoom,
    expect,
    getDashboardConfig,
    haNotification,
    login,
    nextFrames,
    openDashboard,
    saveDashboardConfig,
    serviceCall,
    shot,
    test,
    waitForCard,
    waitForMapImage,
    waitForRooms,
} from "./helpers";

/**
 * What came of a card action is said on the card, at the control that started it, against a real
 * Home Assistant and a vacuum that can fail a call (`map_fixture/vacuum.py`), in Chromium and WebKit.
 * Nothing reaches Home Assistant's window notification, which is easy to miss on a tall dashboard or
 * a phone. Real mouse clicks prove the hit areas: a tap on a message, or on the control that shows
 * it, opens its reason or dismisses it, and never repeats the action or reaches a control under it.
 */

const VACUUM = "vacuum.fake_vacuum";
const DASHBOARD = "/e2e-run/run";

async function configure(data: Record<string, unknown>): Promise<void> {
    await serviceCall("map_fixture", "vacuum_configure", data);
}

async function resetVacuum(): Promise<void> {
    await serviceCall("map_fixture", "vacuum_reset", { activity: "docked" });
    await configure({ lag: 0, room_seconds: 4, return_seconds: 3, fail_next: false, available: true, poll_seconds: 2 });
}

function shownState(page: Page): Promise<string | undefined> {
    return page.evaluate(
        entity => (document.querySelector("home-assistant") as any)?.hass?.states[entity]?.state,
        VACUUM,
    );
}

function attribute(page: Page, name: string): Promise<unknown> {
    return page.evaluate(
        ([entity, key]) => (document.querySelector("home-assistant") as any)?.hass?.states[entity]?.attributes[key],
        [VACUUM, name] as const,
    );
}

async function openRunCard(page: Page, width: number): Promise<CardHandle> {
    await page.setViewportSize({ width, height: 900 });
    await login(page);
    await openDashboard(page, DASHBOARD);
    await waitForCard(page);
    const target = await card(page);
    await waitForMapImage(target);
    await waitForRooms(target, ["0", "1", "2"]);
    return target;
}

interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

function boxOf(target: CardHandle, selector: string): Promise<Box | null> {
    return target.evaluate((element: any, sel: string) => {
        const found = element.shadowRoot.querySelector(sel);
        if (!found) return null;
        const rect = found.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }, selector);
}

async function clickCentre(page: Page, box: Box): Promise<void> {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** A real click on the run button; the run control waits 250 ms for a possible double tap. */
async function pressRun(page: Page, target: CardHandle): Promise<void> {
    await clickCentre(page, (await boxOf(target, ".map-actions-item.main"))!);
    await page.waitForTimeout(600);
}

/** Hiding the element must change the pixels inside its own box. */
async function expectPaintedInPlace(page: Page, target: CardHandle, selector: string, label: string): Promise<void> {
    const box = (await boxOf(target, selector))!;
    const clip = {
        x: Math.floor(box.x),
        y: Math.floor(box.y),
        width: Math.ceil(box.width),
        height: Math.ceil(box.height),
    };
    const shown = await page.screenshot({ clip, animations: "disabled" });
    await target.evaluate((element: any, sel: string) => {
        element.shadowRoot.querySelector(sel).style.opacity = "0";
    }, selector);
    const hidden = await page.screenshot({ clip, animations: "disabled" });
    await target.evaluate((element: any, sel: string) => {
        element.shadowRoot.querySelector(sel).style.opacity = "";
    }, selector);
    expect(shown.equals(hidden), `${label}: painted where it is laid out`).toBe(false);
}

function overlap(a: Box, b: Box): Box | null {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    const right = Math.min(a.x + a.width, b.x + b.width);
    const bottom = Math.min(a.y + a.height, b.y + b.height);
    return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

test.describe("the card says what came of an action, on the card", () => {
    test.afterEach(async () => {
        await resetVacuum();
    });

    test("Run with nothing selected asks for a selection, and a tap on the hint only dismisses it", async ({
        page,
        browserName,
    }) => {
        await resetVacuum();
        // At 320 px the hint opens below the run row, over the Start icon.
        const target = await openRunCard(page, 320);
        await pressRun(page, target);
        await expect
            .poll(() => cardMessage(target))
            .toEqual({ place: "run", title: "Select something on the map first", runIcon: "mdi:information-outline" });
        expect(await haNotification(page)).toBe("");
        await expectPaintedInPlace(page, target, ".floating-feedback", "the hint");
        // The mode's name, which says what to select, stays readable.
        const hint = (await boxOf(target, ".floating-feedback"))!;
        expect(overlap(hint, (await boxOf(target, ".map-controls .dropdown-menu-button-text"))!)).toBeNull();
        await shot(page, `card-feedback-hint-320-${browserName}`);

        // A tap where the hint covers the Start icon dismisses the hint and does not start the vacuum.
        const icon = (await boxOf(target, "better-xvmc-icons-wrapper .single-icon"))!;
        const covered = overlap(hint, icon);
        expect(covered, "the hint covers the Start icon at 320 px").not.toBeNull();
        await clickCentre(page, covered!);
        await expect.poll(() => cardMessage(target)).toBeUndefined();
        await page.waitForTimeout(1500);
        expect(await shownState(page)).toBe("docked");
        expect(await attribute(page, "commands")).toEqual([]);
    });

    test("a failed run says why on the run button, and a tap on it never sends again", async ({
        page,
        browserName,
    }) => {
        await resetVacuum();
        await configure({ fail_next: true });
        const target = await openRunCard(page, 390);
        await clickRoom(page, target, "1");
        await nextFrames(page);
        await pressRun(page, target);

        await expect
            .poll(() => cardMessage(target))
            .toEqual({ place: "run", title: "Couldn't send", runIcon: "mdi:close" });
        expect(await haNotification(page)).toBe("");
        // The map's controls stay uncovered.
        expect(
            overlap((await boxOf(target, ".floating-feedback"))!, (await boxOf(target, ".map-wrapper"))!),
        ).toBeNull();

        // A tap on the run button opens the vacuum's reason; it does not send the room again.
        await pressRun(page, target);
        await expect.poll(async () => (await cardMessage(target))?.reason).toBe("Fake vacuum did not answer");
        expect(
            overlap((await boxOf(target, ".floating-feedback"))!, (await boxOf(target, ".map-wrapper"))!),
        ).toBeNull();
        await expectPaintedInPlace(page, target, ".floating-feedback .feedback-reason", "the reason");
        await shot(page, `card-feedback-run-failed-open-390-${browserName}`);
        // A second tap dismisses it, and still sends nothing.
        await pressRun(page, target);
        await expect.poll(() => cardMessage(target)).toBeUndefined();
        expect(await attribute(page, "commands")).toEqual([]);
        expect(await shownState(page)).toBe("docked");

        // The next tap runs the kept selection.
        await pressRun(page, target);
        await expect.poll(() => attribute(page, "commands")).toEqual([["1"]]);
        expect(await haNotification(page)).toBe("");
    });

    test("a failed icon turns red and says why in a bubble beside it", async ({ page, browserName }) => {
        await resetVacuum();
        await configure({ fail_next: true });
        const target = await openRunCard(page, 390);
        const icon = "better-xvmc-icons-wrapper .single-icon";
        await clickCentre(page, (await boxOf(target, icon))!);

        await expect
            .poll(() => cardMessage(target))
            .toEqual({ place: "control", title: "Couldn't run Start", runIcon: "mdi:play" });
        expect(await haNotification(page)).toBe("");
        expect(
            await target.evaluate(
                (element: any, sel: string) =>
                    element.shadowRoot.querySelector(sel).classList.contains("feedback-failure"),
                icon,
            ),
        ).toBe(true);
        const bubble = (await boxOf(target, ".floating-feedback"))!;
        expect(overlap(bubble, (await boxOf(target, icon))!), "the icon stays uncovered").toBeNull();
        expect(overlap(bubble, (await boxOf(target, ".map-wrapper"))!), "the map stays uncovered").toBeNull();
        await expectPaintedInPlace(page, target, ".floating-feedback", "the bubble");

        // A tap on the failed icon opens the reason instead of starting the vacuum again.
        await clickCentre(page, (await boxOf(target, icon))!);
        await expect.poll(async () => (await cardMessage(target))?.reason).toBe("Fake vacuum did not answer");
        await shot(page, `card-feedback-icon-failed-open-390-${browserName}`);
        await page.waitForTimeout(1500);
        expect(await shownState(page)).toBe("docked");
    });
    test("an icon spins while Home Assistant has not answered, then shows a check, and says nothing changed when the vacuum is unavailable", async ({
        page,
        browserName,
    }) => {
        await resetVacuum();
        // A Locate icon for this test: the robot only beeps, so the icon stays and shows its result
        // (Start gives way to Pause once the vacuum cleans, and that new icon is the result).
        const saved = await getDashboardConfig("e2e-run");
        const runCard = saved.views[0].cards[0];
        await saveDashboardConfig("e2e-run", {
            ...saved,
            views: [
                {
                    ...saved.views[0],
                    cards: [
                        {
                            ...runCard,
                            icons: [
                                {
                                    icon: "mdi:map-marker",
                                    icon_id: "locate",
                                    tooltip: "Locate",
                                    tap_action: {
                                        action: "call-service",
                                        service: "vacuum.locate",
                                        service_data: { entity_id: VACUUM },
                                    },
                                },
                            ],
                        },
                    ],
                },
            ],
        });
        try {
            // Every command answers 2 s late, like a cloud robot.
            await configure({ answer_seconds: 2 });
            const target = await openRunCard(page, 390);
            // The only icon on the card for this test.
            const icon = "better-xvmc-icons-wrapper .single-icon";
            const iconState = () =>
                target.evaluate((element: any, sel: string) => {
                    const control = element.shadowRoot.querySelector(sel);
                    return {
                        busy: control.classList.contains("activity-busy"),
                        success: control.classList.contains("activity-success"),
                        glyph: control.querySelector("ha-icon")?.getAttribute("icon"),
                        ariaBusy: control.getAttribute("aria-busy"),
                    };
                }, icon);
            await clickCentre(page, (await boxOf(target, icon))!);

            // Past the 300 ms threshold the icon spins in its own glyph's place, with no words.
            await expect
                .poll(iconState, { timeout: 1500, intervals: [50] })
                .toEqual({ busy: true, success: false, glyph: "mdi:loading", ariaBusy: "true" });
            expect(await cardMessage(target)).toBeUndefined();
            // The icon itself changes, not only its glyph: it is filled like the run button (once
            // its colour transition has run).
            const fills = () =>
                target.evaluate((element: any, sel: string) => {
                    const root = element.shadowRoot;
                    const icon = getComputedStyle(root.querySelector(sel)).backgroundColor;
                    const run = getComputedStyle(root.querySelector(".map-actions-item.main")).backgroundColor;
                    return icon === run;
                }, icon);
            await expect.poll(fills, { timeout: 1500 }).toBe(true);
            await expectPaintedInPlace(page, target, `${icon} ha-icon`, "the spinner");
            await shot(page, `card-feedback-icon-busy-390-${browserName}`);

            // Home Assistant answers: a check on the success fill, then the icon returns to rest.
            await expect
                .poll(iconState, { timeout: 5000, intervals: [50] })
                .toEqual({ busy: false, success: true, glyph: "mdi:check", ariaBusy: "false" });
            await expectPaintedInPlace(page, target, `${icon} ha-icon`, "the check");
            await shot(page, `card-feedback-icon-success-390-${browserName}`);
            expect(await haNotification(page)).toBe("");
            await expect
                .poll(iconState, { timeout: 4000 })
                .toEqual({ busy: false, success: false, glyph: "mdi:map-marker", ariaBusy: "false" });

            // With the vacuum unavailable Home Assistant accepts the call and does nothing: the
            // card says so instead of a check.
            await configure({ answer_seconds: 0, available: false });
            await expect.poll(() => shownState(page)).toBe("unavailable");
            await clickCentre(page, (await boxOf(target, icon))!);
            // Named as Home Assistant's own UI names the entity (its friendly_name here repeats the
            // device's name).
            const name = await page.evaluate(entity => {
                const hass = (document.querySelector("home-assistant") as any).hass;
                return hass.formatEntityName(hass.states[entity], undefined);
            }, VACUUM);
            expect(name).toBe("Fake Vacuum");
            await expect
                .poll(() => cardMessage(target))
                .toMatchObject({ place: "control", title: `${name} unavailable, nothing changed` });
            expect((await iconState()).success).toBe(false);
            await shot(page, `card-feedback-icon-unchanged-390-${browserName}`);
        } finally {
            await saveDashboardConfig("e2e-run", saved);
        }
    });
});
