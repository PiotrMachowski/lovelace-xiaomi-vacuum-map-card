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
