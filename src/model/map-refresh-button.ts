/** Constants of the map refresh control (`map_source.refresh_button`), shared with validation. */

/**
 * The longest a press spins. The extractor's press answers once its download is done (a few
 * seconds), so this only ends a press that hangs, or the wait for a download Home Assistant
 * deferred: a press within 10 s of another refresh answers at once and the download runs at the
 * end of the debouncer's 10 s cooldown or at the next 10 s update, whichever comes first.
 */
export const MAP_REFRESH_BUTTON_TIMEOUT_MS = 20_000;

/**
 * After the press answers, how long the card waits for the camera state written just before the
 * answer: the frontend passes a new `hass` to the card a moment after the answer arrives.
 */
export const MAP_REFRESH_SETTLE_MS = 1_000;

/**
 * An extractor press that answers sooner than this did not download anything: a cloud download takes
 * longer. Home Assistant deferred it, so the card keeps waiting for the camera instead of saying
 * the map is up to date.
 */
export const MAP_REFRESH_DEFERRED_PRESS_MS = 1_000;

/** The registry platforms of the map extractors whose `force_update` button the card presses. */
export const MAP_EXTRACTOR_PLATFORMS: ReadonlySet<string> = new Set([
    "xiaomi_cloud_map_extractor",
    "better_xiaomi_cloud_map_extractor",
]);

/** The extractor button's registry `translation_key` ("Force map update"). */
export const FORCE_UPDATE_TRANSLATION_KEY = "force_update";

/** The domains `refresh_button.entity` may name; each has a `press` service. */
export const MAP_REFRESH_BUTTON_DOMAINS: readonly string[] = ["button", "input_button"];
