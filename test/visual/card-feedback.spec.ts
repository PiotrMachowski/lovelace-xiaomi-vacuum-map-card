import { expect, test, type Page } from "@playwright/test";

import type { XiaomiVacuumMapCardConfig } from "../../src/types/types";

/**
 * Where the card says what came of an action (`src/card/action-feedback.ts`), in Chromium and
 * WebKit, by the pixels. The run button's pill and an icon's bubble float in one layer of the card,
 * placed by script against their control, so the proof is where they are painted:
 *
 * - every message lies inside the card and never on the map, so it never covers the map's own
 *   controls (the lock, the zoom group), at phone widths, rotated, right to left and in the narrow
 *   horizontal layout, closed and with its reason open;
 * - the run button's hint leaves the mode's name readable: the name says what to select;
 * - an icon's bubble never covers the icon it is about;
 * - hiding a message changes the pixels inside its own box.
 *
 * Before these, the only proof of placement was a throwaway capture: an opened run failure covered
 * the zoom group and the whole mode row at 390 px, the hint hid the mode's name, and an opened bubble
 * measured with its earlier position was placed below its icon and cut off by the card. No
 * baselines are taken.
 */

const CARD = "better-xiaomi-vacuum-map-card";

const LONG_REASON =
    "The vacuum is returning to its dock and ignores commands until it has docked. Try again once it is back on its dock.";

interface HarnessWindow {
    visualHarness: {
        ready: boolean;
        hass: Record<string, unknown> & { callService: (...args: unknown[]) => Promise<unknown> };
        mount: (config: XiaomiVacuumMapCardConfig) => Promise<boolean>;
    };
}

interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** The states a message passes through, as the card shows them. */
const STATES = ["run hint", "run failure", "run failure open", "icon failure", "icon failure open"] as const;
type State = (typeof STATES)[number];

interface Variant {
    name: string;
    width: number;
    rtl?: boolean;
    options?: Partial<XiaomiVacuumMapCardConfig>;
    /** Zone mode first: its add-a-zone button shares the run button's row. */
    zone?: boolean;
    /** A warning shown on the card. */
    warning?: boolean;
    /**
     * The run row is the last row of its region (the card's, or the narrow horizontal column's
     * visible part): nothing below it to open over.
     */
    lastRow?: boolean;
    /** The states this variant shows (all by default). */
    states?: readonly State[];
}

const ZONE_FIRST = { map_modes: [{ template: "vacuum_clean_zone" }, { template: "vacuum_clean_segment" }] };
const PATH_FIRST = { map_modes: [{ template: "vacuum_follow_path" }, { template: "vacuum_clean_segment" }] };
const RUN_STATES = ["run hint", "run failure", "run failure open"] as const;

const VARIANTS: Variant[] = [
    { name: "320 px", width: 320 },
    { name: "390 px", width: 390 },
    { name: "390 px rotated", width: 390, options: { map_rotation: 90 } },
    { name: "390 px right to left", width: 390, rtl: true },
    { name: "390 px with a title", width: 390, options: { title: "Ground floor" } },
    { name: "390 px with one mode", width: 390, options: { map_modes: [{ template: "vacuum_clean_segment" }] } },
    { name: "narrow horizontal", width: 460, lastRow: true, options: { layout: "horizontal" } },
    {
        name: "narrow horizontal with a warning",
        width: 460,
        lastRow: true,
        options: { layout: "horizontal" },
        warning: true,
    },
    { name: "800 px", width: 800 },
    { name: "320 px in zone mode", width: 320, zone: true, options: ZONE_FIRST, states: RUN_STATES },
    { name: "390 px in zone mode", width: 390, zone: true, options: ZONE_FIRST, states: RUN_STATES },
    {
        name: "390 px in zone mode right to left",
        width: 390,
        zone: true,
        rtl: true,
        options: ZONE_FIRST,
        states: RUN_STATES,
    },
    // The run row is the card's last row: nothing below it to open over.
    {
        name: "320 px in zone mode with no icons or tiles",
        width: 320,
        zone: true,
        lastRow: true,
        options: { ...ZONE_FIRST, icons: [], tiles: [] },
        states: RUN_STATES,
    },
    // Path mode's undo and clear share the run row; in the narrow column the action list wraps.
    { name: "320 px in path mode", width: 320, options: PATH_FIRST, states: ["run hint"] },
    {
        name: "narrow horizontal in path mode",
        width: 460,
        lastRow: true,
        options: { ...PATH_FIRST, layout: "horizontal" },
        states: ["run hint"],
    },
];

function config(options: Partial<XiaomiVacuumMapCardConfig> = {}): XiaomiVacuumMapCardConfig {
    return {
        type: "custom:better-xiaomi-vacuum-map-card",
        entity: "vacuum.roborock_s7",
        map_source: { camera: "camera.apartment_map", refresh_button: false },
        calibration_source: { camera: true },
        vacuum_platform: "Xiaomi Miio",
        map_modes: [{ template: "vacuum_clean_segment" }, { template: "vacuum_clean_zone" }],
        tiles: [],
        icons: [
            {
                icon: "mdi:play",
                tooltip: "Start",
                tap_action: { action: "call-service", service: "vacuum.start", service_data: {} },
            },
        ],
        persist_map_view: false,
        ...options,
    } as XiaomiVacuumMapCardConfig;
}

/**
 * Frame callbacks run late, as headless WebKit runs them on a busy CI runner: there they came 36 to
 * 600 ms after they were asked for, against a few ms in Chromium. The card places a floating message
 * in a frame callback, so every wait for its placement must wait for that frame, not for a fixed
 * time. With late frames a missing wait fails on every run, not only on a slow runner.
 */
const LATE_FRAME_MS = 500;

async function useLateFrames(page: Page): Promise<void> {
    await page.addInitScript((delay: number) => {
        const request = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = callback => {
            window.setTimeout(() => request(callback), delay);
            return 0;
        };
    }, LATE_FRAME_MS);
}

/**
 * Waits until the frame callbacks the card asked for so far have run: they run in the order they
 * were asked for, so a frame asked for now comes after the card's placement.
 */
async function afterNextFrame(page: Page): Promise<void> {
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
}

async function mount(page: Page, variant: Variant): Promise<void> {
    await useLateFrames(page);
    await page.setViewportSize({ width: Math.max(800, variant.width + 40), height: 1400 });
    await page.goto("/");
    await page.waitForFunction(() => (window as unknown as HarnessWindow).visualHarness?.ready);
    await page.evaluate(width => {
        (document.getElementById("card-root") as HTMLElement).style.width = `${width}px`;
    }, variant.width);
    await page.evaluate(
        input => (window as unknown as HarnessWindow).visualHarness.mount(input),
        config(variant.options),
    );
    await expect(page.locator(CARD)).toBeVisible();
    if (variant.rtl) {
        await page.locator(CARD).evaluate((card: HTMLElement) => card.setAttribute("dir", "rtl"));
    }
    if (variant.warning) {
        await page.locator(CARD).evaluate((card: Element) => {
            (card as unknown as { generationFailed: boolean }).generationFailed = true;
        });
        await expect.poll(() => boxOf(page, ".generation-warning")).not.toBeNull();
    }
    // Messages stay until they are taken away, so a screenshot never races their way back to rest.
    await page.locator(CARD).evaluate((card: Element) => {
        (card as unknown as { actionFeedback: { durations: Record<string, number> } }).actionFeedback.durations = {
            result: 1e9,
            failure: 1e9,
            resume: 1e9,
        };
    });
    await page.waitForTimeout(200);
}

/**
 * Puts the card into a state through the controls themselves: a tap on Run with nothing selected,
 * and a tap on Run or the icon whose service call Home Assistant rejects. A tap on the message
 * opens its reason.
 */
async function showState(page: Page, state: State, zone = false): Promise<void> {
    if (state !== "run hint") {
        await page.evaluate(reason => {
            (window as unknown as HarnessWindow).visualHarness.hass.callService = () =>
                Promise.reject({ code: "home_assistant_error", message: reason });
        }, LONG_REASON);
    }
    const control = state.startsWith("icon") ? ".single-icon" : ".map-actions-item.main";
    // The control is in view when it is tapped: the horizontal layout's column scrolls, and a scroll
    // takes a floating message away, so it is done first.
    await page.locator(CARD).evaluate((card: Element, sel: string) => {
        card.shadowRoot!.querySelector(sel)!.scrollIntoView({ block: "nearest" });
    }, control);
    await page.waitForTimeout(300);
    await page.locator(CARD).evaluate(
        (card: Element, input: { state: string; zone: boolean }) => {
            const root = card.shadowRoot!;
            const tap = (element: Element | null) =>
                element!.dispatchEvent(new CustomEvent("action", { detail: { action: "tap" } }));
            if (input.state.startsWith("icon")) {
                tap(root.querySelector(".single-icon"));
                return;
            }
            if (input.state === "run hint" && input.zone) {
                // Zone mode starts with a default zone; the user deleted it.
                (card as unknown as { selectedManualRectangles: unknown[] }).selectedManualRectangles = [];
            }
            if (input.state !== "run hint") {
                // A room selected, or a zone added, so the run is sent and rejected.
                if (input.zone) (root.querySelector(".map-actions-item:not(.main)") as HTMLElement).click();
                else (card as unknown as { selectableRooms: Array<{ click(): void }> }).selectableRooms[0].click();
            }
            tap(root.querySelector(".map-actions-item.main"));
        },
        { state, zone },
    );
    await expect
        .poll(() => boxOf(page, ".floating-feedback"), { message: `${state}: the message is drawn` })
        .not.toBeNull();
    if (state.endsWith("open")) {
        await page.locator(CARD).evaluate((card: Element) => {
            (card.shadowRoot!.querySelector(".floating-feedback") as HTMLElement).click();
        });
        await expect
            .poll(() => boxOf(page, ".floating-feedback .feedback-reason"), { message: `${state}: the reason opens` })
            .not.toBeNull();
    }
    // The message is placed in a frame callback after each render. Until then an opened reason sits
    // where the closed message was, already visible, so its visibility alone does not say it is placed.
    await afterNextFrame(page);
    await expect
        .poll(() =>
            page
                .locator(CARD)
                .evaluate(
                    (card: Element) =>
                        (card.shadowRoot!.querySelector(".floating-feedback") as HTMLElement | null)?.style.visibility,
                ),
        )
        .toBe("visible");
    await page.waitForTimeout(300);
}

async function boxOf(page: Page, selector: string): Promise<Box | null> {
    return page.locator(CARD).evaluate((card: Element, sel: string) => {
        const element = card.shadowRoot!.querySelector(sel);
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return null;
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }, selector);
}

async function boxesOf(page: Page, selector: string): Promise<Box[]> {
    return page.locator(CARD).evaluate((card: Element, sel: string) => {
        return [...card.shadowRoot!.querySelectorAll(sel)].map(element => {
            const rect = element.getBoundingClientRect();
            return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        });
    }, selector);
}

function clipOf(box: Box): Box {
    return { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width), height: Math.ceil(box.height) };
}

/** Hiding the element must change the pixels inside its own box. */
async function expectPaintedInPlace(page: Page, selector: string, label: string): Promise<void> {
    const box = await boxOf(page, selector);
    expect(box, `${label}: ${selector} is rendered`).not.toBeNull();
    const clip = clipOf(box!);
    const shown = await page.screenshot({ clip, animations: "disabled" });
    await page.locator(CARD).evaluate((card: Element, sel: string) => {
        (card.shadowRoot!.querySelector(sel) as HTMLElement).style.opacity = "0";
    }, selector);
    const hidden = await page.screenshot({ clip, animations: "disabled" });
    await page.locator(CARD).evaluate((card: Element, sel: string) => {
        (card.shadowRoot!.querySelector(sel) as HTMLElement).style.opacity = "";
    }, selector);
    expect(shown.equals(hidden), `${label}: ${selector} is painted where its layout box is`).toBe(false);
}

function overlaps(a: Box, b: Box): boolean {
    return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function inside(inner: Box, outer: Box): boolean {
    return (
        inner.x >= outer.x - 0.5 &&
        inner.y >= outer.y - 0.5 &&
        inner.x + inner.width <= outer.x + outer.width + 0.5 &&
        inner.y + inner.height <= outer.y + outer.height + 0.5
    );
}

for (const variant of VARIANTS) {
    for (const state of variant.states ?? STATES) {
        test(`the ${state} is painted clear of the map and its control at ${variant.name}`, async ({ page }) => {
            await mount(page, variant);
            await showState(page, state, variant.zone);
            const label = `${state} at ${variant.name}`;
            const message = (await boxOf(page, ".floating-feedback"))!;
            const card = (await boxOf(page, "ha-card"))!;
            const map = (await boxOf(page, ".map-wrapper"))!;
            expect(inside(message, card), `${label}: inside the card`).toBe(true);
            // Clear of the map is clear of all its controls: the lock, the zoom group, its pill.
            expect(overlaps(message, map), `${label}: clear of the map`).toBe(false);
            if (variant.warning) {
                const warning = (await boxOf(page, ".generation-warning"))!;
                expect(overlaps(message, warning), `${label}: clear of the warning`).toBe(false);
            }
            if (state.startsWith("run")) {
                // The mode row stays readable: the pill never covers the mode's name nor rises
                // above the run button.
                const run = (await boxOf(page, ".map-actions-item.main"))!;
                expect(message.y, `${label}: not above the run button`).toBeGreaterThanOrEqual(run.y - 0.5);
                const mode = await boxOf(page, ".map-controls .dropdown-menu-button-text");
                if (variant.options?.map_modes?.length !== 1) {
                    expect(mode, `${label}: the mode's name is drawn`).not.toBeNull();
                }
                if (mode) expect(overlaps(message, mode), `${label}: the mode's name stays readable`).toBe(false);
                if (!variant.lastRow) {
                    // With room below the row, the mode's buttons (add a zone, undo, clear, the
                    // repeats) stay reachable too.
                    for (const button of await boxesOf(page, ".map-controls .map-actions-item:not(.main)")) {
                        expect(overlaps(message, button), `${label}: the mode's buttons stay uncovered`).toBe(false);
                    }
                } else {
                    // On the last row it may cover them, but it still reads: a line high, its words
                    // whole when closed.
                    expect(message.height, `${label}: a line high`).toBeGreaterThanOrEqual(48);
                    if (!state.endsWith("open")) {
                        const title = (await boxOf(page, ".floating-feedback .feedback-title"))!;
                        expect(inside(title, message), `${label}: its words are whole`).toBe(true);
                    }
                }
            }
            if (state.startsWith("icon")) {
                const icon = (await boxOf(page, ".feedback-anchor"))!;
                expect(overlaps(message, icon), `${label}: the icon stays uncovered`).toBe(false);
            }
            await expectPaintedInPlace(page, ".floating-feedback", label);
            await expectPaintedInPlace(page, ".floating-feedback .feedback-title", `${label}, its words`);
        });
    }
}

test("a failed preset activation marks the preset name and says why in the map's pill", async ({ page }) => {
    const variant: Variant = {
        name: "presets",
        width: 390,
        options: {
            preset_name: "Ground floor",
            additional_presets: [
                {
                    ...config(),
                    preset_name: "First floor",
                    activate_on_switch: true,
                    activate: { service: "script.turn_on", service_data: { entity_id: "script.first_floor" } },
                },
            ],
        } as Partial<XiaomiVacuumMapCardConfig>,
    };
    await mount(page, variant);
    await page.evaluate(reason => {
        (window as unknown as HarnessWindow).visualHarness.hass.callService = () =>
            Promise.reject({ code: "home_assistant_error", message: reason });
    }, LONG_REASON);
    await page.locator(CARD).evaluate((card: Element) => {
        const arrows = card.shadowRoot!.querySelectorAll("better-xvmc-preset-selector .preset-selector-icon-wrapper");
        (arrows[1] as HTMLElement).click();
    });
    await expect.poll(() => boxOf(page, ".map-feedback")).not.toBeNull();
    await page.waitForTimeout(300);
    expect(await boxOf(page, ".floating-feedback"), "no bubble over the map").toBeNull();
    const pill = (await boxOf(page, ".map-feedback"))!;
    const map = (await boxOf(page, ".map-wrapper"))!;
    expect(inside(pill, map), "the pill is in the map's corner").toBe(true);
    expect(overlaps(pill, (await boxOf(page, ".map-zoom-icons"))!), "clear of the zoom group").toBe(false);
    expect(overlaps(pill, (await boxOf(page, ".map-overlay-top-right > ha-icon"))!), "clear of the lock").toBe(false);
    expect(
        await page
            .locator(CARD)
            .evaluate((card: Element) =>
                card.shadowRoot!.querySelector(".preset-label-wrapper")!.classList.contains("feedback-failure"),
            ),
        "the preset name is marked",
    ).toBe(true);
    await expectPaintedInPlace(page, ".map-feedback", "the preset's pill");
    await expectPaintedInPlace(page, ".preset-label-wrapper", "the marked preset name");
});

/*
 * Busy and success states (`src/card/control-activity.ts`). A control whose call is still out after
 * 300 ms spins the run button's spinner in its own glyph's place, and an accepted call shows a check
 * on the success fill: an icon and a menu's trigger take the fill, a tile rings and shows the check
 * where its icon was (or in its corner when it has none), the preset's name gets the glyph after it.
 * A tap on the map says it in the map's pill: "Sending…" and "Sent" for a `run_immediately` run,
 * only the spinner for a `state_entity` toggle. Proven by the pixels in Chromium and WebKit:
 *
 * - each glyph lies inside its own control and the card, never on the map or its neighbours;
 * - the map's pill lies inside the map, clear of the lock and the zoom group;
 * - hiding a glyph changes the pixels inside its own box;
 * - the success fill keeps the white check at 3:1 or better, and the ring and the glyphs drawn on
 *   the card stand out from it at 3:1 or better, in the light and the dark theme.
 *
 * The harness has no Home Assistant icons; a stub draws the two glyphs these states use (and a dot
 * for any other icon), so the proof is what is painted.
 */

const ICON_PATHS: Record<string, string> = {
    "mdi:check": "M21,7L9,19L3.5,13.5L4.91,12.09L9,16.17L19.59,5.59L21,7Z",
    "mdi:loading": "M12,4V2A10,10 0 0,0 2,12H4A8,8 0 0,1 12,4Z",
};

async function stubIcons(page: Page): Promise<void> {
    await page.addInitScript((paths: Record<string, string>) => {
        class IconStub extends HTMLElement {
            static get observedAttributes(): string[] {
                return ["icon"];
            }
            private _icon = "";
            get icon(): string {
                return this.getAttribute("icon") ?? this._icon;
            }
            set icon(value: string) {
                this._icon = value;
                this.draw();
            }
            connectedCallback(): void {
                this.draw();
            }
            attributeChangedCallback(): void {
                this.draw();
            }
            draw(): void {
                const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
                const d = paths[this.icon] ?? "M12,8A4,4 0 1,0 12,16A4,4 0 1,0 12,8Z";
                root.innerHTML = `<style>:host{display:inline-flex;width:var(--mdc-icon-size,24px);height:var(--mdc-icon-size,24px)}svg{width:100%;height:100%;fill:currentColor}</style><svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
            }
        }
        customElements.define("ha-icon", IconStub);
    }, ICON_PATHS);
}

interface ActivityVariant {
    name: string;
    width: number;
    rtl?: boolean;
    dark?: boolean;
    options?: Partial<XiaomiVacuumMapCardConfig>;
}

const ACTIVITY_VARIANTS: ActivityVariant[] = [
    { name: "320 px", width: 320 },
    { name: "390 px", width: 390 },
    { name: "390 px rotated", width: 390, options: { map_rotation: 90 } },
    { name: "390 px right to left", width: 390, rtl: true },
    { name: "390 px dark", width: 390, dark: true },
    { name: "narrow horizontal", width: 460, options: { layout: "horizontal" } },
    // A name as wide as the row: the glyph after it must still leave the arrows uncovered.
    {
        name: "320 px with a long preset name",
        width: 320,
        options: { preset_name: "Ground floor and the garden room" },
    },
];

const SWITCH_POINT_MODE = {
    name: "Points",
    icon: "mdi:map-marker",
    selection_type: "PREDEFINED_POINT",
    service_call_schema: {
        service: "vacuum.send_command",
        service_data: { entity_id: "[[entity_id]]", command: "goto", params: "[[selection]]" },
    },
    predefined_selections: [
        {
            id: "kitchen",
            position: [25500, 25500],
            state_entity: "input_boolean.kitchen_point",
            icon: { name: "mdi:map-marker", x: 25500, y: 25500 },
        },
    ],
};

function activityConfig(variant: ActivityVariant): XiaomiVacuumMapCardConfig {
    return config({
        preset_name: "Ground floor",
        activate: { service: "script.prepare_ground_floor" },
        additional_presets: [{ ...config(), preset_name: "First floor" }],
        map_modes: [
            { template: "vacuum_clean_segment", run_immediately: true },
            SWITCH_POINT_MODE,
        ] as XiaomiVacuumMapCardConfig["map_modes"],
        icons: [
            {
                icon: "mdi:play",
                icon_id: "start",
                tooltip: "Start",
                tap_action: { action: "call-service", service: "vacuum.start", service_data: {} },
            },
            {
                type: "menu",
                menu_id: "fan",
                icon_id: "fan",
                entity: "vacuum.roborock_s7",
                attribute: "fan_speed",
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
                tile_id: "filter",
                entity: "sensor.roborock_s7_cleaning_area",
                label: "Reset filter",
                icon: "mdi:air-filter",
                tap_action: { action: "call-service", service: "script.reset_filter" },
            },
            {
                tile_id: "plain",
                entity: "sensor.roborock_s7_cleaning_time",
                label: "Reset brush",
                icon: "",
                tap_action: { action: "call-service", service: "script.reset_brush" },
            },
        ],
        ...variant.options,
    } as Partial<XiaomiVacuumMapCardConfig>);
}

interface PendingWindow {
    pendingCalls: Array<() => void>;
}

async function mountActivity(page: Page, variant: ActivityVariant): Promise<void> {
    await stubIcons(page);
    if (variant.dark) await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: Math.max(800, variant.width + 40), height: 1400 });
    await page.goto("/");
    await page.waitForFunction(() => (window as unknown as HarnessWindow).visualHarness?.ready);
    await page.evaluate(
        input => {
            (document.getElementById("card-root") as HTMLElement).style.width = `${input.width}px`;
            if (input.dark) {
                const style = document.documentElement.style;
                style.setProperty("--card-background-color", "#1c1c1c");
                style.setProperty("--ha-card-background", "#1c1c1c");
                style.setProperty("--primary-text-color", "#e1e1e1");
                style.setProperty("--secondary-background-color", "#282828");
                document.body.style.background = "#111111";
            }
            const harness = (window as unknown as HarnessWindow).visualHarness;
            harness.hass.states = {
                ...(harness.hass.states as Record<string, unknown>),
                "input_boolean.kitchen_point": {
                    entity_id: "input_boolean.kitchen_point",
                    state: "off",
                    attributes: { friendly_name: "Kitchen point" },
                    last_changed: "",
                    last_updated: "",
                    context: { id: "", parent_id: null, user_id: null },
                },
            };
            // Every call stays out until the test answers it.
            const pending = window as unknown as PendingWindow;
            pending.pendingCalls = [];
            harness.hass.callService = () =>
                new Promise(resolve => pending.pendingCalls.push(() => resolve(undefined)));
        },
        { width: variant.width, dark: variant.dark ?? false },
    );
    await page.evaluate(
        input => (window as unknown as HarnessWindow).visualHarness.mount(input),
        activityConfig(variant),
    );
    await expect(page.locator(CARD)).toBeVisible();
    if (variant.rtl) {
        await page.locator(CARD).evaluate((card: HTMLElement) => card.setAttribute("dir", "rtl"));
    }
    await page.waitForTimeout(200);
}

async function answerCalls(page: Page): Promise<void> {
    await page.evaluate(() => {
        const pending = window as unknown as PendingWindow;
        for (const resolve of pending.pendingCalls.splice(0)) resolve();
    });
}

interface ControlCase {
    name: string;
    /** The control's box. */
    control: string;
    /** The glyph drawn while busy and on success. */
    glyph: string;
    /** The element carrying the activity class. */
    host: string;
    /**
     * How the control's own surface changes while busy and on success: an icon fills (the run
     * button's colours while busy, the success colour after), a tile wears a ring and the preset's
     * name a tint (the deepened primary colour while busy, the success colour after).
     */
    surface: "fill" | "ring" | "tint";
    /** The element wearing the tint. */
    tint?: string;
    /** Boxes the glyph must leave uncovered. */
    neighbours?: string[];
    trigger: (card: Element) => void;
}

const CONTROL_CASES: ControlCase[] = [
    {
        name: "icon",
        control: ".single-icon",
        glyph: ".single-icon ha-icon",
        host: ".single-icon",
        surface: "fill",
        trigger: card =>
            card
                .shadowRoot!.querySelector(".single-icon")!
                .dispatchEvent(new CustomEvent("action", { detail: { action: "tap" } })),
    },
    {
        name: "menu",
        control: ".icon-menu-fan .dropdown-menu-button-button",
        glyph: ".icon-menu-fan .dropdown-menu-button-button ha-icon",
        host: ".icon-menu-fan",
        surface: "fill",
        trigger: card => {
            const menu = card.shadowRoot!.querySelector(
                "better-xvmc-dropdown-icon better-xvmc-dropdown-menu",
            ) as unknown as {
                setValue: (index: number) => void;
            };
            menu.setValue(0);
        },
    },
    {
        name: "tile",
        control: ".tile-filter-wrapper",
        glyph: ".tile-filter-wrapper .tile-activity ha-icon",
        host: ".tile-filter-wrapper",
        surface: "ring",
        neighbours: [".tile-filter-wrapper .tile-title", ".tile-filter-wrapper .tile-value"],
        trigger: card =>
            card
                .shadowRoot!.querySelector(".tile-filter-wrapper > div")!
                .dispatchEvent(new CustomEvent("action", { detail: { action: "tap" } })),
    },
    {
        name: "tile without an icon",
        control: ".tile-plain-wrapper",
        glyph: ".tile-plain-wrapper .tile-activity-corner ha-icon",
        host: ".tile-plain-wrapper",
        surface: "ring",
        neighbours: [".tile-plain-wrapper .tile-title", ".tile-plain-wrapper .tile-value"],
        trigger: card =>
            card
                .shadowRoot!.querySelector(".tile-plain-wrapper > div")!
                .dispatchEvent(new CustomEvent("action", { detail: { action: "tap" } })),
    },
    {
        name: "preset",
        control: ".preset-label-wrapper",
        glyph: ".preset-activity ha-icon",
        host: ".preset-label-wrapper",
        surface: "tint",
        tint: ".preset-name-row",
        neighbours: [".preset-label", ".preset-selector-icon"],
        trigger: card => (card.shadowRoot!.querySelector(".preset-label-wrapper") as HTMLElement).click(),
    },
];

function relativeLuminance(colour: string): number {
    const [r, g, b] = (colour.match(/\d+(\.\d+)?/g) ?? ["0", "0", "0"])
        .slice(0, 3)
        .map(Number)
        .map(v => v / 255)
        .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
    const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
}

/** The colour the card is painted with behind its controls. */
async function cardBackground(page: Page): Promise<string> {
    return page.locator(CARD).evaluate((card: Element) => {
        const haCard = card.shadowRoot!.querySelector("ha-card") as HTMLElement;
        let element: HTMLElement | null = haCard;
        while (element) {
            const colour = getComputedStyle(element).backgroundColor;
            if (colour && colour !== "rgba(0, 0, 0, 0)" && colour !== "transparent") return colour;
            element = element.parentElement;
        }
        return getComputedStyle(document.body).backgroundColor;
    });
}

async function hostHas(page: Page, host: string, cls: string): Promise<boolean> {
    return page
        .locator(CARD)
        .evaluate(
            (card: Element, input: { host: string; cls: string }) =>
                card.shadowRoot!.querySelector(input.host)?.classList.contains(input.cls) ?? false,
            { host, cls },
        );
}

async function glyphName(page: Page, glyph: string): Promise<string | null> {
    return page
        .locator(CARD)
        .evaluate(
            (card: Element, sel: string) => card.shadowRoot!.querySelector(sel)?.getAttribute("icon") ?? null,
            glyph,
        );
}

/**
 * What an element draws: its text's line boxes, or its own box when it has no text (an arrow). A
 * title row is as wide as its tile; only its words must stay readable.
 */
async function inkOf(page: Page, selector: string): Promise<Box[]> {
    return page.locator(CARD).evaluate((card: Element, sel: string) => {
        return [...card.shadowRoot!.querySelectorAll(sel)].flatMap(element => {
            const rects: DOMRect[] = [];
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                if (!(node.textContent ?? "").trim()) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                rects.push(...range.getClientRects());
            }
            if (rects.length === 0) rects.push(element.getBoundingClientRect());
            return rects.map(rect => ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height }));
        });
    }, selector);
}

/** The glyph's own box: a spinner caught mid-turn has a larger, rotated bounding box. */
async function glyphBox(page: Page, selector: string): Promise<Box | null> {
    return page.locator(CARD).evaluate((card: Element, sel: string) => {
        const element = card.shadowRoot!.querySelector(sel) as HTMLElement | null;
        if (!element) return null;
        element.style.animation = "none";
        const rect = element.getBoundingClientRect();
        element.style.animation = "";
        if (rect.width === 0 && rect.height === 0) return null;
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }, selector);
}

async function expectGlyphPlaced(page: Page, item: ControlCase, label: string): Promise<void> {
    const glyph = await glyphBox(page, item.glyph);
    expect(glyph, `${label}: the glyph is drawn`).not.toBeNull();
    const control = (await boxOf(page, item.control))!;
    const card = (await boxOf(page, "ha-card"))!;
    const map = (await boxOf(page, ".map-wrapper"))!;
    expect(inside(glyph!, control), `${label}: the glyph is inside its control`).toBe(true);
    expect(inside(control, card), `${label}: the control is inside the card`).toBe(true);
    expect(overlaps(glyph!, map), `${label}: clear of the map`).toBe(false);
    for (const neighbour of item.neighbours ?? []) {
        for (const box of await inkOf(page, neighbour)) {
            if (box.width === 0 || box.height === 0) continue;
            expect(overlaps(glyph!, box), `${label}: ${neighbour} stays uncovered`).toBe(false);
        }
    }
    // A worded message never pops up for a busy or successful control: the glyph says it.
    expect(await boxOf(page, ".floating-feedback"), `${label}: no bubble`).toBeNull();
    await expectPaintedInPlace(page, item.glyph, label);
}

/**
 * The control's own surface changes, not only its glyph: an icon is filled with the run button's
 * colours while busy (the same look as Run's working state) and with the success colour after, the
 * glyph readable on it; a ring stands out from the card at 3:1 in both states, a tint marks the
 * preset's name, and the glyph drawn on the card beside either stands out at 3:1.
 */
async function expectSurface(page: Page, item: ControlCase, phase: "busy" | "success", label: string): Promise<void> {
    const background = await cardBackground(page);
    const colours = await page.locator(CARD).evaluate(
        (card: Element, input: { control: string; host: string; glyph: string; tint?: string }) => {
            const root = card.shadowRoot!;
            const control = root.querySelector(input.control) as HTMLElement;
            const host = root.querySelector(input.host) as HTMLElement;
            const glyph = root.querySelector(input.glyph) as HTMLElement;
            // The run button's colours (`.map-actions-item.main`), resolved in the card's theme: a
            // run_immediately mode has no run button to read them from.
            const run = document.createElement("div");
            run.style.backgroundColor = "var(--map-card-internal-primary-color)";
            run.style.color = "var(--map-card-internal-primary-text-color)";
            root.querySelector("ha-card")!.appendChild(run);
            const ring = getComputedStyle(host).boxShadow.match(/rgba?\([^)]*\)/)?.[0] ?? "";
            const tint = input.tint
                ? getComputedStyle(root.querySelector(input.tint) as HTMLElement, "::before").backgroundColor
                : "";
            const colours = {
                fill: getComputedStyle(control).backgroundColor,
                glyph: getComputedStyle(glyph).color,
                runFill: getComputedStyle(run).backgroundColor,
                runGlyph: getComputedStyle(run).color,
                ring,
                tint,
            };
            run.remove();
            return colours;
        },
        { control: item.control, host: item.host, glyph: item.glyph, tint: item.tint },
    );
    if (item.surface === "fill") {
        if (phase === "busy") {
            expect(colours.fill, `${label}: filled like the run button`).toBe(colours.runFill);
            expect(colours.glyph, `${label}: the spinner in the run button's colour`).toBe(colours.runGlyph);
        } else {
            expect(contrast(colours.glyph, colours.fill), `${label}: the check on the fill`).toBeGreaterThanOrEqual(3);
            expect(contrast(colours.fill, background), `${label}: the fill on the card`).toBeGreaterThanOrEqual(3);
        }
        return;
    }
    if (item.surface === "ring") {
        expect(colours.ring, `${label}: a ring is drawn`).toMatch(/rgb/);
        expect(contrast(colours.ring, background), `${label}: the ring on the card`).toBeGreaterThanOrEqual(3);
    } else {
        // A tint marks the name; the glyph beside it carries the contrast.
        expect(colours.tint, `${label}: the name is tinted`).not.toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/);
    }
    expect(contrast(colours.glyph, background), `${label}: the glyph on the card`).toBeGreaterThanOrEqual(3);
}

test.describe("busy and success states", () => {
    for (const variant of ACTIVITY_VARIANTS) {
        for (const item of CONTROL_CASES) {
            test(`the ${item.name} spins while its call is out and shows a check when accepted at ${variant.name}`, async ({
                page,
            }) => {
                await mountActivity(page, variant);
                const label = `${item.name} at ${variant.name}`;
                await page.locator(CARD).evaluate((card: Element, sel: string) => {
                    card.shadowRoot!.querySelector(sel)!.scrollIntoView({ block: "nearest" });
                }, item.control);
                await page.waitForTimeout(200);
                await page.locator(CARD).evaluate(item.trigger);
                await expect
                    .poll(() => hostHas(page, item.host, "activity-busy"), { message: `${label}: busy` })
                    .toBe(true);
                expect(await glyphName(page, item.glyph), `${label}: the spinner`).toBe("mdi:loading");
                await expectGlyphPlaced(page, item, `${label}, busy`);
                await expectSurface(page, item, "busy", `${label}, busy`);

                await answerCalls(page);
                await expect
                    .poll(() => hostHas(page, item.host, "activity-success"), { message: `${label}: success` })
                    .toBe(true);
                if (item.name !== "menu") {
                    expect(await glyphName(page, item.glyph), `${label}: the check`).toBe("mdi:check");
                }
                await page.waitForTimeout(250);
                await expectGlyphPlaced(page, item, `${label}, success`);

                await expectSurface(page, item, "success", `${label}, success`);
            });
        }

        test(`a run_immediately map tap says "Sending…" and "Sent" in the map's pill at ${variant.name}`, async ({
            page,
        }) => {
            await mountActivity(page, variant);
            const label = `map run at ${variant.name}`;
            await page.locator(CARD).evaluate((card: Element) => {
                (card as unknown as { selectableRooms: Array<{ click(): void }> }).selectableRooms[0].click();
            });
            await expect.poll(() => boxOf(page, ".map-activity .feedback-title")).not.toBeNull();
            const title = () =>
                page
                    .locator(CARD)
                    .evaluate((card: Element) =>
                        card.shadowRoot!.querySelector(".map-activity .feedback-title")?.textContent?.trim(),
                    );
            expect(await title(), `${label}: busy words`).toBe("Sending…");
            await expectMapPill(page, `${label}, sending`);
            await answerCalls(page);
            await expect.poll(title, { message: `${label}: sent` }).toBe("Sent");
            await page.waitForTimeout(250);
            await expectMapPill(page, `${label}, sent`);
        });

        test(`a state_entity toggle spins in the map's pill without words at ${variant.name}`, async ({ page }) => {
            await mountActivity(page, variant);
            const label = `map toggle at ${variant.name}`;
            await page.locator(CARD).evaluate((card: Element) => {
                const root = card.shadowRoot!;
                const modes = root.querySelector(".map-controls better-xvmc-dropdown-menu") as unknown as {
                    setValue: (index: number) => void;
                };
                modes.setValue(1);
            });
            await page.waitForTimeout(300);
            await page.locator(CARD).evaluate((card: Element) => {
                const points = (card as unknown as { selectablePredefinedPoints: Array<{ _toggleSelected(): void }> })
                    .selectablePredefinedPoints;
                points[0]._toggleSelected();
            });
            await expect.poll(() => boxOf(page, ".map-activity")).not.toBeNull();
            expect(await boxOf(page, ".map-activity .feedback-title"), `${label}: no words`).toBeNull();
            await expectMapPill(page, label);
        });
    }
});

async function expectMapPill(page: Page, label: string): Promise<void> {
    await page.waitForTimeout(200);
    const pill = (await boxOf(page, ".map-activity"))!;
    const map = (await boxOf(page, ".map-wrapper"))!;
    expect(inside(pill, map), `${label}: the pill is inside the map`).toBe(true);
    expect(overlaps(pill, (await boxOf(page, ".map-zoom-icons"))!), `${label}: clear of the zoom group`).toBe(false);
    const lock = await boxOf(page, ".map-overlay-top-right > ha-icon");
    if (lock) expect(overlaps(pill, lock), `${label}: clear of the lock`).toBe(false);
    await expectPaintedInPlace(page, ".map-activity", label);
}

/*
 * A call still out at 15 s frees its control and says so by its name. That message may stay while
 * Home Assistant keeps the call, so it must cover nothing: it is a line in the card's flow under its
 * control's row, which moves the rows below down. Proven at every variant, with the icons' row last
 * (no tiles below it) and for a tile: the line lies inside the card and overlaps no control, no
 * title, not the mode's row, the preset's row or the map, and it is painted where it is laid out.
 */
const STILL_WAITING_VARIANTS: ActivityVariant[] = [
    ...ACTIVITY_VARIANTS,
    { name: "390 px with the icons' row last", width: 390, options: { tiles: [] } },
];

/** Every control and title the line must leave uncovered. */
const CONTROLS = [
    ".single-icon",
    ".icon-menu-fan .dropdown-menu-button-button",
    "better-xvmc-tile",
    ".map-controls .dropdown-menu-button",
    ".map-controls .map-actions-item",
    ".preset-label-wrapper",
    ".preset-selector-icon-wrapper",
    ".map-wrapper",
];

async function expectStillWaitingClear(page: Page, label: string): Promise<void> {
    await expect
        .poll(() => boxOf(page, ".inline-feedback"), { timeout: 20_000, message: `${label}: the line is drawn` })
        .not.toBeNull();
    await page.waitForTimeout(300);
    const line = (await boxOf(page, ".inline-feedback"))!;
    const card = (await boxOf(page, "ha-card"))!;
    expect(inside(line, card), `${label}: inside the card`).toBe(true);
    // The horizontal layout's controls column scrolls: the line is brought into its visible part.
    const column = await boxOf(page, ".layout-content.horizontal > .controls-column > .controls-wrapper");
    if (column) expect(inside(line, column), `${label}: in view in the controls column`).toBe(true);
    expect(await boxOf(page, ".floating-feedback"), `${label}: nothing floats`).toBeNull();
    const title = await page
        .locator(CARD)
        .evaluate(
            (element: Element) => element.shadowRoot!.querySelector(".inline-feedback .feedback-title")?.textContent,
        );
    expect(title, `${label}: named`).toMatch(/^.+: still (waiting for|running in) Home Assistant$/);
    for (const selector of CONTROLS) {
        for (const box of await boxesOf(page, selector)) {
            if (box.width === 0 || box.height === 0) continue;
            expect(overlaps(line, box), `${label}: ${selector} stays uncovered`).toBe(false);
        }
    }
    await expectPaintedInPlace(page, ".inline-feedback", label);
}

test.describe("a call still out at 15 s", () => {
    for (const variant of STILL_WAITING_VARIANTS) {
        test(`says so in a line that covers no control at ${variant.name}`, async ({ page }) => {
            test.setTimeout(60_000);
            await mountActivity(page, variant);
            await page.locator(CARD).evaluate((card: Element) => {
                const icon = card.shadowRoot!.querySelector(".single-icon")!;
                icon.scrollIntoView({ block: "nearest" });
                icon.dispatchEvent(new CustomEvent("action", { detail: { action: "tap" } }));
            });
            await expectStillWaitingClear(page, `icon at ${variant.name}`);
        });
    }

    test("says so for a tile in a line under the tiles that covers no control", async ({ page }) => {
        test.setTimeout(60_000);
        await mountActivity(page, { name: "390 px", width: 390 });
        await page.locator(CARD).evaluate((card: Element) => {
            card.shadowRoot!.querySelector(".tile-filter-wrapper > div")!.dispatchEvent(
                new CustomEvent("action", { detail: { action: "tap" } }),
            );
        });
        await expectStillWaitingClear(page, "tile at 390 px");
    });
});
