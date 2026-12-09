import { expect, openDashboard, test } from "./helpers";

/**
 * The harness, not the card: Home Assistant's service worker never takes over a page under a spec.
 *
 * The worker took control about 10 s into a fresh context and the frontend then reloaded the page;
 * in WebKit that reload hit apartment-rooms mid-spec ("Execution context was destroyed"). `login()`
 * hides the Service Worker API so the frontend runs as it does on a plain-http address (see
 * `withoutServiceWorker` in helpers.ts). This proves it, in Chromium and WebKit, on the page a spec
 * opens after login and on a second page of the same context, without a page error from the frontend.
 */
test("the frontend runs without its service worker in every page of the context", async ({ loggedIn: page }) => {
    await openDashboard(page, "/e2e-apartment/rooms");
    // From the dashboard on: WebKit reports the login page's cancelled loads as page errors.
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    expect(await page.evaluate(() => "serviceWorker" in navigator), "dashboard page").toBe(false);

    const second = await page.context().newPage();
    await second.goto("/e2e-apartment/rooms");
    expect(await second.evaluate(() => "serviceWorker" in navigator), "second page").toBe(false);
    await second.close();

    // The frontend asks for its worker a second after it boots; it must take the no-worker path quietly.
    await page.waitForTimeout(2_000);
    expect(errors).toEqual([]);
});

/**
 * The harness, not the card: the session `login()` restores survives navigation the way a user's does.
 *
 * `login()` seeds the frontend's token store with the saved refresh token and an expired access
 * token, so the frontend refreshes it. It used to seed that on every navigation of the page, over
 * the tokens the frontend had just refreshed and stored: every dashboard a spec opened threw away a
 * working session and had to refresh again before it could connect, and in a full WebKit run one
 * dashboard landed on Home Assistant's login page instead (tile-icon). A user's
 * browser keeps what the frontend stored, so the harness must too: after the first page, opening
 * dashboards needs no token refresh, the stored tokens are the frontend's own, and no page is the
 * login page.
 */
test("the session the frontend refreshed survives navigation across dashboards", async ({ loggedIn: page }) => {
    const stored = () => page.evaluate(() => JSON.parse(window.localStorage.getItem("hassTokens") ?? "null"));
    const first = await stored();
    expect(first?.expires, "the frontend stored the session it refreshed at login").toBeGreaterThan(Date.now());

    const refreshes: string[] = [];
    page.on("request", request => {
        const pathname = new URL(request.url()).pathname;
        if (pathname === "/auth/token" || pathname.startsWith("/auth/authorize")) refreshes.push(pathname);
    });
    for (const pathname of ["/e2e-renames/renames", "/e2e-apartment/rooms", "/e2e-renames/renames"]) {
        await openDashboard(page, pathname);
        expect(new URL(page.url()).pathname, `${pathname} opened, not the login page`).toBe(pathname);
        const tokens = await stored();
        expect(tokens?.access_token, `${pathname} kept the access token the frontend stored`).toBe(first.access_token);
    }
    expect(refreshes, "dashboards opened with the stored session, without a token refresh").toEqual([]);
});
