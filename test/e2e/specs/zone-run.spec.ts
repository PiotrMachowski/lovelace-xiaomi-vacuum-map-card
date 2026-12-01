import type { Page } from "@playwright/test";

import {
    card,
    expect,
    nextFrames,
    openDashboard,
    serviceCall,
    shot,
    test,
    waitForCard,
    waitForMapImage,
} from "./helpers";

/**
 * A started zone run on the apartment plan, against a real Home Assistant. The `e2e-apartment`
 * dashboard's `zone-run` view runs xiaomi_miot's turnable zone on the fake vacuum, which takes the
 * Viomi zone protocol and then cleans, returns and docks (map_fixture/vacuum.py). After Start the map
 * must show the zone that was sent, without the editable zone and its controls, until the vacuum is
 * done; then the default zone comes back for the next run.
 */

const VACUUM = "vacuum.fake_vacuum";

function shownState(page: Page): Promise<string | undefined> {
    return page.evaluate(
        entity => (document.querySelector("home-assistant") as any)?.hass?.states[entity]?.state,
        VACUUM,
    );
}

test("a zone run shows the sent zone without controls until the vacuum docks", async ({ loggedIn: page }) => {
    test.setTimeout(120_000);
    await serviceCall("map_fixture", "vacuum_reset", { activity: "docked" });
    await serviceCall("map_fixture", "vacuum_configure", {
        lag: 0,
        room_seconds: 25,
        return_seconds: 4,
        fail_next: false,
        available: true,
    });
    await openDashboard(page, "/e2e-apartment/zone-run");
    await waitForCard(page);
    const target = await card(page);
    await waitForMapImage(target);

    const editable = target.locator.locator(".manual-rectangle-wrapper");
    const runZone = target.locator.locator(".active-run-zone-wrapper");
    const controls = target.locator.locator(
        ".manual-rectangle-delete-circle, .manual-rectangle-resize-circle, .manual-rectangle-rotate-circle, .draggable",
    );
    await expect(editable).toHaveCount(1);
    await nextFrames(page);
    const drawn = await target.locator.locator("polygon.manual-rectangle").boundingBox();
    const sent: number[] = await target.evaluate(element => element.selectedManualRectangles[0].toVacuum());
    await shot(page, "zone-run-before-start");

    const button = await target.locator.locator(".map-actions-item.main").boundingBox();
    if (!button) throw new Error("the card has no run button");
    await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);

    // The vacuum gets the zone and starts; the map shows that zone and nothing to edit.
    await expect.poll(() => shownState(page), { timeout: 20_000 }).toBe("cleaning");
    const zones = (await page.evaluate(
        entity => (document.querySelector("home-assistant") as any)?.hass?.states[entity]?.attributes.viomi_zones,
        VACUUM,
    )) as number[][];
    zones[0].forEach((value, i) => expect(value).toBeCloseTo(sent[i], 3));
    await nextFrames(page);
    await expect(runZone).toHaveCount(1);
    await expect(editable).toHaveCount(0);
    await expect(controls).toHaveCount(0);
    const shown = await target.locator.locator("polygon.active-run-zone").boundingBox();
    expect(shown && drawn).toBeTruthy();
    expect(Math.abs(shown!.x - drawn!.x)).toBeLessThan(1);
    expect(Math.abs(shown!.y - drawn!.y)).toBeLessThan(1);
    expect(Math.abs(shown!.width - drawn!.width)).toBeLessThan(1);
    expect(Math.abs(shown!.height - drawn!.height)).toBeLessThan(1);
    await shot(page, "zone-run-cleaning");

    // While it works, + adds nothing.
    await target.locator.locator(".map-actions-item:has(ha-icon[icon='mdi:plus'])").click();
    await nextFrames(page);
    await expect(editable).toHaveCount(0);
    await expect(runZone).toHaveCount(1);

    // A reload keeps the run on the map.
    await page.reload();
    await waitForCard(page);
    const reloaded = await card(page);
    await waitForMapImage(reloaded);
    expect(await shownState(page)).toBe("cleaning");
    await expect(reloaded.locator.locator(".active-run-zone-wrapper")).toHaveCount(1);
    await expect(reloaded.locator.locator(".manual-rectangle-wrapper")).toHaveCount(0);

    // Docked: the run is over and the next selection starts from the default zone.
    await expect.poll(() => shownState(page), { timeout: 60_000 }).toBe("docked");
    await expect(reloaded.locator.locator(".active-run-zone-wrapper")).toHaveCount(0);
    await expect(reloaded.locator.locator(".manual-rectangle-wrapper")).toHaveCount(1);
    await shot(page, "zone-run-docked");
});
