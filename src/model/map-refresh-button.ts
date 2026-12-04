/** Constants of the map refresh control (`map_source.refresh_button`), shared with validation. */

/**
 * The longest a press stays busy. The extractor's press answers once its download is done (0.6 to
 * 4 s in users' logs), so this is not a wait on the normal path: it only ends a press that hangs,
 * or the wait for a download Home Assistant deferred (a debounced press answers at once and the
 * download runs at the end of the debouncer's 10 s cooldown or at the next 10 s update).
 */
export const MAP_REFRESH_BUTTON_TIMEOUT_MS = 20_000;

/**
 * A press of a debounced extractor button (Xiaomi Cloud Map Extractor, Better Xiaomi Cloud Map
 * Extractor before v1.0.12) within 10 s of another refresh is deferred: it answers before any
 * download. Home Assistant writes the button's state (the time it was pressed) just before it calls
 * the press, so a deferred press answers within a moment of that state reaching the card, while a
 * download answers at least one cloud round trip later (the map name, its URL and the file). The
 * difference is measured on the card, so the link's own latency cancels out.
 */
export const MAP_REFRESH_DEFERRED_ANSWER_MS = 250;

/** How long a result stays on the control: an outcome that needs no action. */
export const MAP_REFRESH_RESULT_MS = 3_000;

/** How long a failure stays on the control unless the user opens or dismisses it. */
export const MAP_REFRESH_FAILURE_MS = 10_000;

/** After the pointer or focus leaves a result it was holding open, how long it stays. */
export const MAP_REFRESH_RESUME_MS = 2_000;

/** The registry platforms of the map extractors whose `force_update` button the card presses. */
export const MAP_EXTRACTOR_PLATFORMS: ReadonlySet<string> = new Set([
    "xiaomi_cloud_map_extractor",
    "better_xiaomi_cloud_map_extractor",
]);

/** The extractor button's registry `translation_key` ("Force map update"). */
export const FORCE_UPDATE_TRANSLATION_KEY = "force_update";

/** The domains `refresh_button.entity` may name; each has a `press` service. */
export const MAP_REFRESH_BUTTON_DOMAINS: readonly string[] = ["button", "input_button"];
