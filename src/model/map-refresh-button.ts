/** Constants of the map refresh control (`map_source.refresh_button`), shared with validation. */

/** How long the control spins after a press when the camera reports no new map. */
export const MAP_REFRESH_BUTTON_TIMEOUT_MS = 30_000;

/** The registry platforms of the map extractors whose `force_update` button the card presses. */
export const MAP_EXTRACTOR_PLATFORMS: ReadonlySet<string> = new Set([
    "xiaomi_cloud_map_extractor",
    "better_xiaomi_cloud_map_extractor",
]);

/** The extractor button's registry `translation_key` ("Force map update"). */
export const FORCE_UPDATE_TRANSLATION_KEY = "force_update";

/** The domains `refresh_button.entity` may name; each has a `press` service. */
export const MAP_REFRESH_BUTTON_DOMAINS: readonly string[] = ["button", "input_button"];
