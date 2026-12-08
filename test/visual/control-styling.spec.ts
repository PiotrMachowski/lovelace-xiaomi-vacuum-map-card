import { expect, test, type Page } from "@playwright/test";
import { PNG } from "pngjs";

import type { XiaomiVacuumMapCardConfig } from "../../src/types/types";

/**
 * Styling one tile or icon (issue #156), by the pixels, in Chromium and WebKit. The card documents
 * `data-tile-id`, `data-entity`, `data-icon-id` and `data-menu-id` and the per-control variables
 * `--map-card-tile-*` and `--map-card-icon-*` (docs/css_variables.md); a user sets them through
 * card-mod, which puts a style element into the card's shadow root. The test does the same.
 *
 * - variables on one control's hook recolour that control's parts and leave every other control's
 *   pixels exactly as they were;
 * - set on the card, they recolour every tile and icon;
 * - an icon's failure, busy and success fills, and a tile's failure and busy rings, still win over
 *   the user's colours.
 *
 * Before this the hooks and variables did not exist, so every check here failed. The default look is
 * proven unchanged by the existing baselines. The harness has no Home Assistant icons: a stub paints
 * a solid square in the icon's `color` (Home Assistant's icons fill with `currentColor`); that
 * `ha-state-icon` takes the colour in the real frontend is proven by the e2e suite.
 */

const CARD = "better-xiaomi-vacuum-map-card";

interface HarnessWindow {
    visualHarness: {
        ready: boolean;
        hass: Record<string, unknown> & { callService: (...args: unknown[]) => Promise<unknown> };
        mount: (config: XiaomiVacuumMapCardConfig) => Promise<boolean>;
    };
    pendingCalls: Array<{ resolve: () => void; reject: (error: unknown) => void }>;
}

interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

type Rgb = [number, number, number];

const MAGENTA: Rgb = [255, 0, 255];
const GREEN: Rgb = [0, 160, 0];
const BLUE: Rgb = [0, 0, 255];
const ORANGE: Rgb = [255, 140, 0];

const css = ([r, g, b]: Rgb) => `rgb(${r}, ${g}, ${b})`;

const CALL = (service: string) => ({ action: "call-service", service, service_data: {} });

function config(): XiaomiVacuumMapCardConfig {
    return {
        type: "custom:better-xiaomi-vacuum-map-card",
        entity: "vacuum.roborock_s7",
        map_source: { camera: "camera.apartment_map", refresh_button: false },
        calibration_source: { camera: true },
        vacuum_platform: "Xiaomi Miio",
        map_modes: [{ template: "vacuum_clean_segment" }],
        persist_map_view: false,
        icons: [
            { icon: "mdi:play", icon_id: "start", tooltip: "Start", tap_action: CALL("vacuum.start") },
            { icon: "mdi:stop", icon_id: "stop", tooltip: "Stop", tap_action: CALL("vacuum.stop") },
            {
                type: "menu",
                menu_id: "fan",
                icon_id: "fan",
                entity: "vacuum.roborock_s7",
                available_values_attribute: "fan_speed_list",
                current_value_attribute: "fan_speed",
                icon: "mdi:fan",
                tap_action: {
                    action: "call-service",
                    service: "vacuum.set_fan_speed",
                    service_data: { fan_speed: "[[value]]", entity_id: "vacuum.roborock_s7" },
                },
            },
        ],
        tiles: [
            {
                tile_id: "battery",
                entity: "sensor.roborock_s7_battery",
                label: "Battery",
                icon: "mdi:battery",
                tap_action: CALL("script.battery"),
            },
            {
                tile_id: "area",
                entity: "sensor.roborock_s7_cleaning_area",
                label: "Area",
                icon: "mdi:texture-box",
                tap_action: CALL("script.area"),
            },
        ],
    } as unknown as XiaomiVacuumMapCardConfig;
}

/** Every control the checks look at, by a selector inside the card's shadow root. */
const CONTROLS = {
    battery: '[data-tile-id="battery"]',
    area: '[data-tile-id="area"]',
    start: '[data-icon-id="start"]',
    stop: '[data-icon-id="stop"]',
    fan: '[data-menu-id="fan"]',
} as const;
type Control = keyof typeof CONTROLS;

/** Paints Home Assistant's icon elements as a solid square in their `color`, as their glyphs fill. */
async function stubIcons(page: Page): Promise<void> {
    await page.addInitScript(() => {
        class IconStub extends HTMLElement {
            connectedCallback(): void {
                const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
                root.innerHTML = `<style>:host{display:inline-block;width:var(--mdc-icon-size,24px);height:var(--mdc-icon-size,24px)}div{width:100%;height:100%;background:currentColor}</style><div></div>`;
            }
        }
        customElements.define("ha-icon", IconStub);
        customElements.define("ha-state-icon", class extends IconStub {});
    });
}

async function mount(page: Page, input: XiaomiVacuumMapCardConfig = config()): Promise<void> {
    await stubIcons(page);
    await page.setViewportSize({ width: 800, height: 1400 });
    await page.goto("/");
    await page.waitForFunction(() => (window as unknown as HarnessWindow).visualHarness?.ready);
    await page.evaluate(() => {
        (document.getElementById("card-root") as HTMLElement).style.width = "500px";
        const w = window as unknown as HarnessWindow;
        w.pendingCalls = [];
        // Every call stays out until the test answers it.
        w.visualHarness.hass.callService = () =>
            new Promise<unknown>((resolve, reject) =>
                w.pendingCalls.push({ resolve: () => resolve(undefined), reject }),
            );
    });
    await page.evaluate(cfg => (window as unknown as HarnessWindow).visualHarness.mount(cfg), input);
    await expect(page.locator(CARD)).toBeVisible();
    await page.locator(CARD).evaluate((card: Element) => {
        (card as unknown as { actionFeedback: { durations: Record<string, number> } }).actionFeedback.durations = {
            result: 1e9,
            failure: 1e9,
            resume: 1e9,
        };
    });
    await page.waitForTimeout(200);
}

/** Adds a style to the card's shadow root, as card-mod does. */
async function cardMod(page: Page, style: string): Promise<void> {
    await page.locator(CARD).evaluate((card: Element, text: string) => {
        const element = document.createElement("style");
        element.className = "test-card-mod";
        element.textContent = text;
        card.shadowRoot!.querySelector("ha-card")!.appendChild(element);
    }, style);
    await page.waitForTimeout(100);
}

async function boxOf(page: Page, selector: string): Promise<Box> {
    const box = await page.locator(CARD).evaluate((card: Element, sel: string) => {
        const element = card.shadowRoot!.querySelector(sel);
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }, selector);
    expect(box, `${selector} is rendered`).not.toBeNull();
    expect(box!.width * box!.height, `${selector} has a size`).toBeGreaterThan(0);
    return box!;
}

async function shot(page: Page, selector: string): Promise<PNG> {
    const box = await boxOf(page, selector);
    return PNG.sync.read(await page.screenshot({ clip: box, animations: "disabled", caret: "hide" }));
}

function near(png: PNG, index: number, [r, g, b]: Rgb, tolerance: number): boolean {
    return (
        Math.abs(png.data[index] - r) <= tolerance &&
        Math.abs(png.data[index + 1] - g) <= tolerance &&
        Math.abs(png.data[index + 2] - b) <= tolerance
    );
}

/** The share of a shot's pixels that are the colour (within a small tolerance). */
function share(png: PNG, colour: Rgb, tolerance = 12): number {
    let count = 0;
    for (let i = 0; i < png.data.length; i += 4) if (near(png, i, colour, tolerance)) count++;
    return count / (png.width * png.height);
}

function differingPixels(a: PNG, b: PNG): number {
    if (a.width !== b.width || a.height !== b.height) return Number.POSITIVE_INFINITY;
    let count = 0;
    for (let i = 0; i < a.data.length; i += 4) {
        if (
            a.data[i] !== b.data[i] ||
            a.data[i + 1] !== b.data[i + 1] ||
            a.data[i + 2] !== b.data[i + 2] ||
            a.data[i + 3] !== b.data[i + 3]
        )
            count++;
    }
    return count;
}

async function shots(page: Page): Promise<Record<Control, PNG>> {
    const out = {} as Record<Control, PNG>;
    for (const control of Object.keys(CONTROLS) as Control[]) out[control] = await shot(page, CONTROLS[control]);
    return out;
}

async function expectOthersUnchanged(before: Record<Control, PNG>, page: Page, changed: Control[]): Promise<void> {
    const after = await shots(page);
    for (const control of Object.keys(CONTROLS) as Control[]) {
        if (changed.includes(control)) {
            expect(differingPixels(before[control], after[control]), `${control} is recoloured`).toBeGreaterThan(0);
        } else {
            expect(differingPixels(before[control], after[control]), `${control} keeps its pixels`).toBe(0);
        }
    }
}

test.describe("styling one tile or icon (#156)", () => {
    test.beforeEach(async ({ page }) => {
        await mount(page);
    });

    test("a tile's variables recolour its parts and nothing else", async ({ page }) => {
        const before = await shots(page);
        await cardMod(
            page,
            `[data-tile-id="battery"] {
                --map-card-tile-background-color: ${css(MAGENTA)};
                --map-card-tile-icon-color: ${css(GREEN)};
                --map-card-tile-value-color: ${css(BLUE)};
                --map-card-tile-title-color: ${css(ORANGE)};
            }`,
        );
        await expectOthersUnchanged(before, page, ["battery"]);
        expect(share(await shot(page, CONTROLS.battery), MAGENTA), "the tile's background").toBeGreaterThan(0.5);
        expect(share(await shot(page, `${CONTROLS.battery} .tile-icon`), GREEN), "its icon").toBeGreaterThan(0.3);
        expect(share(await shot(page, `${CONTROLS.battery} .tile-value`), BLUE, 40), "its value").toBeGreaterThan(0);
        expect(share(await shot(page, `${CONTROLS.battery} .tile-title`), ORANGE, 40), "its title").toBeGreaterThan(0);
        expect(share(await shot(page, `${CONTROLS.battery} .tile-title`), BLUE, 40), "not the value colour").toBe(0);
    });

    test("--map-card-tile-color colours the whole tile's text and icon", async ({ page }) => {
        await cardMod(page, `[data-entity="sensor.roborock_s7_battery"] { --map-card-tile-color: ${css(GREEN)}; }`);
        expect(share(await shot(page, `${CONTROLS.battery} .tile-icon`), GREEN), "its icon").toBeGreaterThan(0.3);
        expect(share(await shot(page, `${CONTROLS.battery} .tile-title`), GREEN, 40), "its title").toBeGreaterThan(0);
        expect(share(await shot(page, `${CONTROLS.battery} .tile-value`), GREEN, 40), "its value").toBeGreaterThan(0);
        expect(share(await shot(page, `${CONTROLS.area} .tile-icon`), GREEN), "the other tile").toBe(0);
    });

    test("an icon's variables recolour that icon and nothing else", async ({ page }) => {
        const before = await shots(page);
        await cardMod(
            page,
            `[data-icon-id="start"] {
                --map-card-icon-background-color: ${css(MAGENTA)};
                --map-card-icon-color: ${css(GREEN)};
            }`,
        );
        await expectOthersUnchanged(before, page, ["start"]);
        const start = await shot(page, CONTROLS.start);
        expect(share(start, MAGENTA), "its background").toBeGreaterThan(0.4);
        expect(share(start, GREEN), "its glyph").toBeGreaterThan(0.1);
    });

    test("a menu's variables recolour its trigger and nothing else", async ({ page }) => {
        const before = await shots(page);
        await cardMod(
            page,
            `[data-menu-id="fan"] {
                --map-card-icon-background-color: ${css(MAGENTA)};
                --map-card-icon-color: ${css(GREEN)};
            }`,
        );
        await expectOthersUnchanged(before, page, ["fan"]);
        const fan = await shot(page, CONTROLS.fan);
        expect(share(fan, MAGENTA), "its background").toBeGreaterThan(0.4);
        expect(share(fan, GREEN), "its glyph").toBeGreaterThan(0.1);
    });

    test("set on the card, the variables recolour every tile and icon", async ({ page }) => {
        await cardMod(
            page,
            `ha-card {
                --map-card-tile-background-color: ${css(MAGENTA)};
                --map-card-icon-background-color: ${css(MAGENTA)};
            }`,
        );
        for (const control of Object.keys(CONTROLS) as Control[]) {
            expect(share(await shot(page, CONTROLS[control]), MAGENTA), control).toBeGreaterThan(0.4);
        }
    });
});

test.describe("feedback still wins over a user's colours (#156)", () => {
    test.beforeEach(async ({ page }) => {
        await mount(page);
        await cardMod(
            page,
            `[data-icon-id="start"], [data-menu-id="fan"], [data-tile-id="battery"] {
                --map-card-icon-background-color: ${css(MAGENTA)};
                --map-card-icon-color: ${css(MAGENTA)};
                --map-card-tile-background-color: ${css(MAGENTA)};
            }`,
        );
    });

    async function tap(page: Page, selector: string): Promise<void> {
        await page.locator(CARD).evaluate((card: Element, sel: string) => {
            card.shadowRoot!.querySelector(sel)!.dispatchEvent(
                new CustomEvent("action", { detail: { action: "tap" } }),
            );
        }, selector);
    }

    async function chooseFan(page: Page): Promise<void> {
        await page.locator(CARD).evaluate((card: Element) => {
            const menu = card.shadowRoot!.querySelector("better-xvmc-dropdown-icon better-xvmc-dropdown-menu");
            (menu as unknown as { setValue: (index: number) => void }).setValue(0);
        });
    }

    async function answer(page: Page, ok: boolean): Promise<void> {
        await page.evaluate(success => {
            const w = window as unknown as HarnessWindow;
            for (const call of w.pendingCalls.splice(0)) {
                if (success) call.resolve();
                else call.reject({ code: "home_assistant_error", message: "The vacuum is busy" });
            }
        }, ok);
    }

    async function hasClass(page: Page, selector: string, name: string): Promise<boolean> {
        return page
            .locator(CARD)
            .evaluate(
                (card: Element, input: { sel: string; name: string }) =>
                    card.shadowRoot!.querySelector(input.sel)?.classList.contains(input.name) ?? false,
                { sel: selector, name },
            );
    }

    /** The colour the card paints for a state: the computed background of the control. */
    async function background(page: Page, selector: string): Promise<Rgb> {
        const value = await page
            .locator(CARD)
            .evaluate(
                (card: Element, sel: string) => getComputedStyle(card.shadowRoot!.querySelector(sel)!).backgroundColor,
                selector,
            );
        return (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number) as Rgb;
    }

    const ICONS = [
        { name: "icon", host: CONTROLS.start, button: CONTROLS.start, act: (page: Page) => tap(page, CONTROLS.start) },
        {
            name: "menu",
            host: ".icon-menu-fan",
            button: CONTROLS.fan,
            act: (page: Page) => chooseFan(page),
        },
    ];

    for (const icon of ICONS) {
        for (const state of ["busy", "success", "failure"] as const) {
            test(`the ${icon.name}'s ${state} fill`, async ({ page }) => {
                expect(share(await shot(page, icon.button), MAGENTA), "the user's colour at rest").toBeGreaterThan(0.4);
                await icon.act(page);
                const className = state === "failure" ? "feedback-failure" : `activity-${state}`;
                if (state === "success") await answer(page, true);
                if (state === "failure") await answer(page, false);
                await expect.poll(() => hasClass(page, icon.host, className), { message: className }).toBe(true);
                await page.waitForTimeout(400);
                const fill = await background(page, icon.button);
                expect(fill, "a state colour, not the user's").not.toEqual(MAGENTA);
                const pixels = await shot(page, icon.button);
                expect(share(pixels, MAGENTA), "no user colour left").toBe(0);
                expect(share(pixels, fill, 4), "painted in the state's fill").toBeGreaterThan(0.3);
                await answer(page, true);
            });
        }
    }

    for (const state of ["busy", "failure"] as const) {
        test(`a tile's ${state} ring`, async ({ page }) => {
            await tap(page, `${CONTROLS.battery} > div`);
            if (state === "failure") await answer(page, false);
            const className = state === "failure" ? "feedback-failure" : "activity-busy";
            await expect.poll(() => hasClass(page, CONTROLS.battery, className), { message: className }).toBe(true);
            await page.waitForTimeout(400);
            const ring = await page
                .locator(CARD)
                .evaluate(
                    (card: Element, sel: string) => getComputedStyle(card.shadowRoot!.querySelector(sel)!).boxShadow,
                    CONTROLS.battery,
                );
            const colour = (ring.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number) as Rgb;
            expect(colour, "the ring is a state colour").not.toEqual(MAGENTA);
            const box = await boxOf(page, CONTROLS.battery);
            // One device-pixel row wholly inside the ring's 2 px top edge (the tile can sit on a
            // fractional pixel), across the middle half of the tile.
            const edge = PNG.sync.read(
                await page.screenshot({
                    clip: {
                        x: Math.round(box.x + box.width / 4),
                        y: Math.ceil(box.y),
                        width: Math.round(box.width / 2),
                        height: 1,
                    },
                    animations: "disabled",
                }),
            );
            expect(share(edge, colour, 4), "the ring is painted over the user's background").toBeGreaterThan(0.9);
            await answer(page, true);
        });
    }
});

/*
 * `color_rules` (#156): the first matching rule's colours, set inline on the control's hook, paint
 * that control only; when the entities change another rule (or none) applies, and the theme's or
 * card-mod's colour shows again; the feedback states still win over a rule's colours.
 */
const THEME_GREEN: Rgb = [0, 170, 0];

function ruleConfig(): XiaomiVacuumMapCardConfig {
    const base = config() as unknown as { icons: Record<string, unknown>[]; tiles: Record<string, unknown>[] };
    const charging = { entity: "vacuum.roborock_s7", attribute: "status", value: "Charging" };
    return {
        ...base,
        icons: base.icons.map(icon =>
            icon.icon_id === "start"
                ? { ...icon, color_rules: [{ conditions: [charging], background_color: css(MAGENTA), color: "green" }] }
                : icon.menu_id === "fan"
                  ? {
                        ...icon,
                        color_rules: [
                            {
                                conditions: [{ entity: "vacuum.roborock_s7", attribute: "fan_speed", value: "Max" }],
                                color: css(BLUE),
                            },
                            { background_color: css(MAGENTA) },
                        ],
                    }
                  : icon,
        ),
        tiles: base.tiles.map(tile =>
            tile.tile_id === "battery"
                ? {
                      ...tile,
                      color_rules: [
                          { conditions: [charging], icon_color: "green", value_color: "green" },
                          {
                              conditions: [{ entity: "sensor.roborock_s7_battery", below: 20 }],
                              background_color: css(MAGENTA),
                          },
                      ],
                  }
                : tile,
        ),
    } as unknown as XiaomiVacuumMapCardConfig;
}

/** Changes entity states the way Home Assistant does: a new hass object. */
async function setStates(page: Page, patch: Record<string, { state?: string; attributes?: Record<string, unknown> }>) {
    await page.locator(CARD).evaluate((card: Element, changes: typeof patch) => {
        const element = card as unknown as { hass: { states: Record<string, Record<string, unknown>> } };
        const states = { ...element.hass.states };
        for (const [id, change] of Object.entries(changes)) {
            const previous = states[id];
            states[id] = {
                ...previous,
                ...(change.state === undefined ? {} : { state: change.state }),
                attributes: { ...(previous.attributes as object), ...(change.attributes ?? {}) },
            };
        }
        element.hass = { ...element.hass, states };
    }, patch);
    await page.waitForTimeout(200);
}

test.describe("color_rules paint one control (#156)", () => {
    test.beforeEach(async ({ page }) => {
        await mount(page, ruleConfig());
        // Home Assistant's theme defines its named colours; the harness has no theme.
        await cardMod(page, `ha-card { --green-color: ${css(THEME_GREEN)}; }`);
    });

    test("the matching rule's colours, by Home Assistant's colour name and as CSS", async ({ page }) => {
        // The fixture's vacuum is charging.
        expect(share(await shot(page, `${CONTROLS.battery} .tile-icon`), THEME_GREEN), "tile icon").toBeGreaterThan(
            0.3,
        );
        expect(
            share(await shot(page, `${CONTROLS.battery} .tile-value`), THEME_GREEN, 40),
            "tile value",
        ).toBeGreaterThan(0);
        expect(share(await shot(page, `${CONTROLS.battery} .tile-title`), THEME_GREEN, 40), "not the title").toBe(0);
        expect(share(await shot(page, `${CONTROLS.area} .tile-icon`), THEME_GREEN), "the other tile").toBe(0);
        const start = await shot(page, CONTROLS.start);
        expect(share(start, MAGENTA), "start background").toBeGreaterThan(0.4);
        expect(share(start, THEME_GREEN), "start glyph").toBeGreaterThan(0.1);
        expect(share(await shot(page, CONTROLS.stop), MAGENTA), "the other icon").toBe(0);
        expect(share(await shot(page, CONTROLS.fan), MAGENTA), "the menu's fallback rule").toBeGreaterThan(0.4);
    });

    test("another rule, or none, applies when the entities change", async ({ page }) => {
        const before = await shots(page);
        await setStates(page, {
            "vacuum.roborock_s7": { state: "cleaning", attributes: { status: "Cleaning", fan_speed: "Max" } },
            "sensor.roborock_s7_battery": { state: "15" },
        });
        const battery = await shot(page, CONTROLS.battery);
        expect(share(battery, MAGENTA), "the low-battery rule's background").toBeGreaterThan(0.5);
        expect(share(await shot(page, `${CONTROLS.battery} .tile-icon`), THEME_GREEN), "no charging green").toBe(0);
        // No start rule matches: the icon is back to its own look, pixel for pixel.
        expect(differingPixels(before.stop, await shot(page, CONTROLS.stop)), "stop keeps its pixels").toBe(0);
        expect(share(await shot(page, CONTROLS.start), MAGENTA), "start has no rule colour").toBe(0);
        const fan = await shot(page, CONTROLS.fan);
        expect(share(fan, BLUE), "the menu's Max rule").toBeGreaterThan(0.1);
        expect(share(fan, MAGENTA), "the fallback no longer applies").toBe(0);
    });

    test("a rule's colour sits over card-mod's, which shows again when no rule matches", async ({ page }) => {
        await cardMod(page, `[data-icon-id="start"] { --map-card-icon-background-color: ${css(ORANGE)}; }`);
        expect(share(await shot(page, CONTROLS.start), MAGENTA), "the rule's colour").toBeGreaterThan(0.4);
        await setStates(page, { "vacuum.roborock_s7": { attributes: { status: "Cleaning" } } });
        expect(share(await shot(page, CONTROLS.start), ORANGE), "card-mod's colour").toBeGreaterThan(0.4);
    });

    async function tap(page: Page, selector: string): Promise<void> {
        await page.locator(CARD).evaluate((card: Element, sel: string) => {
            card.shadowRoot!.querySelector(sel)!.dispatchEvent(
                new CustomEvent("action", { detail: { action: "tap" } }),
            );
        }, selector);
    }

    for (const state of ["busy", "failure"] as const) {
        test(`an icon's ${state} fill wins over its rule's colour`, async ({ page }) => {
            expect(share(await shot(page, CONTROLS.start), MAGENTA), "the rule's colour at rest").toBeGreaterThan(0.4);
            await tap(page, CONTROLS.start);
            if (state === "failure") {
                await page.evaluate(() => {
                    for (const call of (window as unknown as HarnessWindow).pendingCalls.splice(0))
                        call.reject({ code: "home_assistant_error", message: "The vacuum is busy" });
                });
            }
            const className = state === "failure" ? "feedback-failure" : "activity-busy";
            await expect
                .poll(() =>
                    page
                        .locator(CARD)
                        .evaluate(
                            (card: Element, input: { sel: string; name: string }) =>
                                card.shadowRoot!.querySelector(input.sel)?.classList.contains(input.name) ?? false,
                            { sel: CONTROLS.start, name: className },
                        ),
                )
                .toBe(true);
            await page.waitForTimeout(400);
            expect(share(await shot(page, CONTROLS.start), MAGENTA), "no rule colour left").toBe(0);
        });
    }
});
