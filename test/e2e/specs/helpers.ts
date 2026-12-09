import { expect, test as base, type Page } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

import { haUrl } from "../support/instance";
import { freshAccessToken } from "../support/ha-websocket";

/**
 * Shared login and card helpers for the real-instance suite.
 *
 * The instance is onboarded by `setup.cjs`; this logs in through the UI exactly as a user would, so
 * the session, the auth store and the frontend bootstrap are the real ones.
 */
export const USERNAME = process.env.E2E_HA_USER || "e2e";
export const PASSWORD = process.env.E2E_HA_PASSWORD || "e2e-password";
const ARTIFACTS = path.join(__dirname, "..", "artifacts");
const AUTH_DIR = path.join(__dirname, "..", ".auth");
const SESSION_HINT = "run `npm run test:e2e:fresh` (or `node test/e2e/setup.cjs`) to re-authenticate";

/** Home Assistant's card element inside the ha-card shadow root. */
export const CARD_SELECTOR = "better-xiaomi-vacuum-map-card";

/**
 * Proves the saved session is accepted before a spec seeds it into the browser.
 *
 * A token from another instance leaves the frontend on the login page, where the waits in `login`
 * can never succeed and every spec times out separately. This turns that into one clear failure per
 * worker; later specs in the same worker reuse the result.
 */
let sessionCheck: Promise<void> | undefined;
export function assertSession(): Promise<void> {
    sessionCheck ??= (async () => {
        const base = haUrl();
        const token = await freshAccessToken(base);
        let status = 0;
        try {
            const response = await fetch(`${base}/api/`, {
                headers: { authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(15_000),
            });
            status = response.status;
        } catch {
            status = 0;
        }
        if (status !== 200) {
            throw new Error(
                `the saved Home Assistant session in test/e2e/.auth/token.json is not accepted by ${base} ` +
                    `(GET /api/ returned ${status === 0 ? "no response" : `HTTP ${status}`}). ${SESSION_HINT}.`,
            );
        }
    })();
    return sessionCheck;
}

/** The refresh token the setup script obtained, shaped the way the frontend stores it. */
function hassTokens(): Record<string, unknown> {
    const raw = JSON.parse(fs.readFileSync(path.join(AUTH_DIR, "token.json"), "utf8")) as {
        access_token: string;
        refresh_token: string;
    };
    const hassUrl = haUrl();
    return {
        access_token: raw.access_token,
        refresh_token: raw.refresh_token,
        expires_in: 1800,
        hassUrl,
        clientId: `${hassUrl}/`,
        // Expired on purpose: the frontend then refreshes with the refresh token, exactly like a real
        // session, instead of trusting a stale access token for the whole run.
        expires: Date.now() - 60_000,
    };
}

/**
 * Runs the frontend without its service worker, the way Home Assistant runs on a plain-http address.
 *
 * The frontend registers its worker a second after it boots; the worker precaches about 1,200 files
 * and, in a fresh test context, takes control about 10 s later, in the middle of a spec. The frontend
 * reloads the page when a worker takes control of a page that had already seen it active, and WebKit
 * settles a later page's `register()` only once the install has finished, so a dashboard opened during
 * the install was reloaded under the spec: "Execution context was destroyed" in apartment-rooms on
 * WebKit. Hiding the API takes the frontend's own no-worker path (`"serviceWorker" in navigator`), as
 * it does for every user on `http://homeassistant.local:8123`. Playwright's `serviceWorkers: "block"`
 * is not used: its `register()` resolves to nothing and the frontend throws on it.
 *
 * On the context, so a second page a spec opens is covered too.
 */
export async function withoutServiceWorker(page: Page): Promise<void> {
    await page.context().addInitScript(() => {
        delete (Navigator.prototype as { serviceWorker?: unknown }).serviceWorker;
    });
}

/**
 * Restores the session the setup script created by seeding the frontend's own token store, then
 * waits for the real frontend to boot. This keeps the login out of the timing-sensitive auth form
 * while still exercising the real session, router and component bootstrap.
 *
 * The seed is written only while the context has no stored session, so it lands on the first page
 * load and never again. The frontend refreshes the seeded (expired) access token and stores the new
 * tokens, and every later navigation boots from those, as a user's browser does. An init script that
 * wrote the seed on every navigation threw that refreshed session away on each dashboard a spec
 * opened and made each one refresh again before it could connect; in a full WebKit run one of them
 * showed Home Assistant's login page instead (tile-icon). Anything the frontend
 * stored itself, including no session after Home Assistant refused one, is left as it is.
 */
export async function login(page: Page): Promise<void> {
    await assertSession();
    await withoutServiceWorker(page);
    const tokens = hassTokens();
    await page.addInitScript(value => {
        try {
            if (window.localStorage.getItem("hassTokens") === null) {
                window.localStorage.setItem("hassTokens", JSON.stringify(value));
            }
        } catch {
            // Blocked storage: the frontend then shows its login page, and the spec fails there.
        }
    }, tokens);
    await page.goto("/");
    await page.waitForSelector("home-assistant", { timeout: 120_000 });
    await page.waitForFunction(() => !!document.querySelector("home-assistant")?.shadowRoot, null, {
        timeout: 120_000,
    });
    // Wait until the frontend has a connection, otherwise dashboard navigation races the bootstrap.
    await page.waitForFunction(
        () => {
            const app = document.querySelector("home-assistant") as any;
            return !!app?.hass;
        },
        null,
        { timeout: 120_000 },
    );
}

/** Waits until Home Assistant's launch screen is gone and the layout has settled. */
export async function waitForHaReady(page: Page): Promise<void> {
    // Home Assistant shows a launch screen over the dashboard while it hydrates; measuring or
    // screenshotting through it would produce misleading evidence.
    await page.locator("#ha-launch-screen").waitFor({ state: "detached", timeout: 120_000 });
    // The launch screen leaves before the web font swap and the first dashboard layout: wait for
    // both so a room measured right after this cannot move between measuring and clicking.
    await page.evaluate(async () => {
        await document.fonts?.ready;
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
}

export async function openDashboard(page: Page, pathname: string): Promise<void> {
    await page.goto(pathname);
    // Home Assistant's login page (`ha-authorize`) never shows `home-assistant-main`: say the session
    // was lost at once instead of waiting out the timeout.
    await page.waitForSelector("home-assistant-main, ha-authorize", { timeout: 120_000 });
    if (new URL(page.url()).pathname.startsWith("/auth/")) {
        throw new Error(`${pathname} opened Home Assistant's login page (${page.url()}): the session was lost`);
    }
    await page.waitForSelector("home-assistant-main", { timeout: 120_000 });
    await waitForHaReady(page);
}

/** Waits for the card element to be defined, connected and rendered inside the dashboard view. */
export async function waitForCard(page: Page, selector = CARD_SELECTOR): Promise<void> {
    // Playwright's locators pierce shadow roots, `document.querySelector` does not: dashboard cards
    // live inside `hui-card`'s shadow tree.
    const locator = page.locator(selector).first();
    await locator.waitFor({ state: "attached", timeout: 120_000 });
    await locator.evaluate(async (element: any) => {
        if (!element.shadowRoot) {
            await customElements.whenDefined(element.localName);
        }
        while (!element.shadowRoot) await new Promise(resolve => setTimeout(resolve, 50));
        // `hass` arrives after the element is attached; a card without it has not rendered its map
        // or rooms yet, and specs that read them straight away would race the first update.
        while (!element.hass) await new Promise(resolve => setTimeout(resolve, 50));
        await element.updateComplete;
    });
}

export interface CardHandle {
    locator: ReturnType<Page["locator"]>;
    /** Runs a function against the card element itself (in the page), so its shadow root is reachable. */
    evaluate: <T, A>(fn: (element: any, arg: A) => T, arg?: A) => Promise<T>;
}

export async function card(page: Page, selector = CARD_SELECTOR): Promise<CardHandle> {
    const locator = page.locator(selector).first();
    await locator.waitFor({ state: "attached", timeout: 120_000 });
    return {
        locator,
        evaluate: <T, A>(fn: (element: any, arg: A) => T, arg?: A) => (locator.evaluate as any)(fn, arg) as Promise<T>,
    };
}

export interface ScreenPoint {
    x: number;
    y: number;
}

/** The id of every rendered room wrapper, in document order. */
export function roomIds(target: CardHandle): Promise<string[]> {
    return target.evaluate(element =>
        [...element.shadowRoot.querySelectorAll(".room-wrapper")].map(
            (wrapper: Element) => (wrapper.getAttribute("class") ?? "").match(/room-([\w-]+)-wrapper/)?.[1] ?? "",
        ),
    );
}

/** Waits for the card to render these rooms, whatever the instance's first-load latency is. */
export async function waitForRooms(
    target: CardHandle,
    ids: string[],
    { timeout = 60_000, message }: { timeout?: number; message?: string } = {},
): Promise<void> {
    await expect
        .poll(async () => (await roomIds(target)).sort(), {
            timeout,
            message: message ?? `the card must render rooms ${ids.join(", ")}`,
        })
        .toEqual([...ids].sort());
}

/** Waits for the rendered room ids to contain `id`, leaving other rooms (stale ones) alone. */
export async function waitForRoomId(
    target: CardHandle,
    id: string,
    { timeout = 60_000 }: { timeout?: number } = {},
): Promise<void> {
    await expect
        .poll(async () => (await roomIds(target)).includes(id), { timeout, message: `room ${id} must be rendered` })
        .toBe(true);
}

/** Waits until the camera snapshot is decoded; room colour detection runs on its load event. */
export async function waitForMapImage(target: CardHandle, { timeout = 60_000 } = {}): Promise<void> {
    await expect
        .poll(
            () =>
                target.evaluate(element => {
                    const image = element.shadowRoot.getElementById("map-image-source") as HTMLImageElement | null;
                    return !!image && image.complete && image.naturalWidth > 0;
                }),
            { timeout, message: "the camera snapshot must load" },
        )
        .toBe(true);
}

/** The screen point inside a room's outline, off-centre so the label cannot take the click. */
export function roomClickPoint(target: CardHandle, id: string): Promise<ScreenPoint | null> {
    return target.evaluate((element, roomId: string) => {
        const outline = element.shadowRoot.querySelector(
            `.room-${roomId}-wrapper .room-outline`,
        ) as SVGPolygonElement | null;
        const matrix = outline?.getScreenCTM();
        if (!outline || !matrix || outline.points.numberOfItems === 0) return null;
        const svg = outline.ownerSVGElement!;
        const screen: ScreenPoint[] = [];
        for (let index = 0; index < outline.points.numberOfItems; index++) {
            const point = svg.createSVGPoint();
            point.x = outline.points.getItem(index).x;
            point.y = outline.points.getItem(index).y;
            screen.push(point.matrixTransform(matrix));
        }
        const centre = screen.reduce(
            (acc, point) => ({ x: acc.x + point.x / screen.length, y: acc.y + point.y / screen.length }),
            { x: 0, y: 0 },
        );
        const vertex = screen[0];
        return { x: centre.x + (vertex.x - centre.x) * 0.6, y: centre.y + (vertex.y - centre.y) * 0.6 };
    }, id);
}

/**
 * Waits for a room's outline and for the screen point to hold still, then clicks it.
 *
 * A fresh instance loads the card bundle and its fonts during the first spec, so the dashboard can
 * still move after the room is drawn. Measuring once and clicking immediately sent the click to the
 * old position; this waits for the geometry to settle instead of sleeping for a guessed time.
 */
export async function clickRoom(
    page: Page,
    target: CardHandle,
    id: string,
    { timeout = 60_000 }: { timeout?: number } = {},
): Promise<void> {
    await expect
        .poll(async () => (await roomClickPoint(target, id)) !== null, {
            timeout,
            message: `room ${id} must be on the map`,
        })
        .toBe(true);
    let previous = await roomClickPoint(target, id);
    for (let attempt = 0; attempt < 60; attempt++) {
        const current = await roomClickPoint(target, id);
        if (current && previous && Math.hypot(current.x - previous.x, current.y - previous.y) <= 1) {
            await page.mouse.click(current.x, current.y);
            return;
        }
        previous = current;
        await page.evaluate(
            () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
        );
        await page.waitForTimeout(50);
    }
    throw new Error(`room ${id} did not hold still on screen for a click`);
}

/** Waits for two animation frames, so a synchronous style or layout change has been painted. */
export async function nextFrames(page: Page): Promise<void> {
    await page.evaluate(
        () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
}

export interface ViewState {
    scale: number;
    x: number;
    y: number;
    rotation: number;
}

export async function viewState(target: CardHandle): Promise<ViewState> {
    return target.evaluate(element => ({
        scale: element.mapScale,
        x: element.mapX,
        y: element.mapY,
        rotation: element.mapRotation,
    }));
}

/** Counts camera image requests recorded by the fixture camera's HTTP view. */
export async function cameraRequests(page: Page): Promise<Record<string, number>> {
    const response = await page.request.get("/api/map_fixture/stats");
    return (await response.json()) as Record<string, number>;
}

export async function resetCameraRequests(page: Page): Promise<void> {
    await page.request.post("/api/map_fixture/stats");
}

/** Asks the fixture camera to push a new map image, like an integration would. */
export async function bumpCamera(page: Page): Promise<void> {
    // The saved access token expires after 30 minutes; a fresh one comes from the refresh token.
    const token = await freshAccessToken();
    const response = await page.request.post("/api/services/map_fixture/bump", {
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        data: {},
    });
    if (!response.ok()) throw new Error(`bump failed: ${response.status()}`);
}

export async function resetCamera(page: Page): Promise<void> {
    await setCameraImage(page, "/config/map_fixture.png");
}

/** Points the fixture camera at another PNG (a path inside the container, e.g. `/artifacts/x.png`). */
export async function setCameraImage(page: Page, containerPath: string): Promise<void> {
    const token = await freshAccessToken();
    const response = await page.request.post("/api/services/map_fixture/set_image", {
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        data: { path: containerPath },
    });
    // A failed reset left the camera re-mapped and the next spec waited 90 s for rooms it never got.
    if (!response.ok()) throw new Error(`camera image change failed: ${response.status()}`);
}

/** Saves a screenshot into the committed-or-linked artifacts directory. */
export async function shot(page: Page, name: string): Promise<string> {
    const file = path.join(ARTIFACTS, `${name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    return file;
}

/** Sends one Home Assistant websocket command with the setup token. */
export async function wsSend<T = unknown>(type: string, payload: Record<string, unknown> = {}): Promise<T> {
    const base = haUrl();
    const token = await freshAccessToken(base);
    return new Promise<T>((resolve, reject) => {
        const socket = new WebSocket(`${base.replace("http", "ws")}/api/websocket`);
        let id = 0;
        const timer = setTimeout(() => {
            socket.close();
            reject(
                new Error(
                    `Home Assistant at ${base} did not answer the websocket command ${type} within 60s; ${SESSION_HINT}`,
                ),
            );
        }, 60_000);
        socket.onmessage = event => {
            const message = JSON.parse(event.data as string);
            if (message.type === "auth_required") {
                socket.send(JSON.stringify({ type: "auth", access_token: token }));
            } else if (message.type === "auth_ok") {
                clearTimeout(timer);
                socket.send(JSON.stringify({ id: ++id, type, ...payload }));
            } else if (message.type === "auth_invalid") {
                clearTimeout(timer);
                socket.close();
                reject(new Error(`Home Assistant rejected the e2e session; ${SESSION_HINT}`));
            } else if (message.type === "result") {
                clearTimeout(timer);
                socket.close();
                if (message.success) resolve(message.result as T);
                else reject(new Error(`${type}: ${JSON.stringify(message.error)}`));
            }
        };
        socket.onerror = () => {
            clearTimeout(timer);
            reject(new Error(`websocket error connecting to ${base}`));
        };
    });
}

/** Reads a storage dashboard's config. */
export function getDashboardConfig(urlPath: string): Promise<any> {
    return wsSend("lovelace/config", { url_path: urlPath });
}

/** Writes a storage dashboard's config (the same call the sections resize handle causes). */
export async function saveDashboardConfig(urlPath: string, config: unknown): Promise<void> {
    await wsSend("lovelace/config/save", { url_path: urlPath, config });
}

/** Calls a Home Assistant service through the real websocket API. */
export async function serviceCall(
    domain: string,
    service: string,
    serviceData: Record<string, unknown> = {},
): Promise<void> {
    await wsSend("call_service", { domain, service, service_data: serviceData });
}

export const test = base.extend<{ loggedIn: Page }>({
    loggedIn: async ({ page }, use) => {
        await login(page);
        await use(page);
    },
});

export { expect };

/**
 * The text of Home Assistant's own notification (the snackbar `hass-notification` opens), or "" when
 * none is shown, from the frontend's notification manager. The card says what came of its actions on
 * itself (`cardMessage`), so specs use this to prove nothing reaches the snackbar.
 */
export function haNotification(page: Page): Promise<string> {
    return page.evaluate(() => {
        const manager = document.querySelector("home-assistant")?.shadowRoot?.querySelector("notification-manager") as
            | (Element & { shadowRoot: ShadowRoot | null })
            | null;
        const toast = manager?.shadowRoot?.querySelector("ha-toast") as
            | (HTMLElement & { labelText?: string; open?: boolean })
            | null
            | undefined;
        if (!toast || toast.open === false) return "";
        return (toast.labelText ?? toast.textContent ?? "").trim();
    });
}

/**
 * What the card says about its last action, where the user sees it: the run button's pill (`run`),
 * an icon's or tile's bubble (`control`) or the map's pill (`map`), with the icon the run button
 * shows meanwhile. Undefined when the card shows no message with words.
 */
export function cardMessage(
    target: CardHandle,
): Promise<{ place: string; title: string; reason?: string; runIcon?: string } | undefined> {
    return target.evaluate(element => {
        const root = element.shadowRoot as ShadowRoot;
        const message = root.querySelector(".floating-feedback, .map-feedback") as HTMLElement | null;
        if (!message) return undefined;
        const place = message.classList.contains("map-feedback")
            ? "map"
            : message.classList.contains("run-feedback")
              ? "run"
              : "control";
        const reason = message.querySelector(".feedback-reason")?.textContent?.trim();
        return {
            place,
            title: (message.querySelector(".feedback-title")?.textContent ?? "").trim(),
            ...(reason ? { reason } : {}),
            runIcon: root.querySelector(".map-actions-item.main .run-icon")?.getAttribute("icon") ?? undefined,
        };
    });
}
