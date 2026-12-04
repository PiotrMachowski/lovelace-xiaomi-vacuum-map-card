"""A fake Xiaomi Cloud Map Extractor for the end-to-end suite (map refresh control).

The extractor skips cloud downloads while the vacuum is docked, so a map edited in the vendor app
only shows after its "Force map update" button is pressed. The card finds that button on the map
camera's device by its registry `platform` and `translation_key` (`force_update`) and presses it.
This custom component takes the original integration's domain, so the registry entries say
`platform: xiaomi_cloud_map_extractor` exactly as real ones do, and its button is diagnostic and
enabled by default like the real one. It serves the apartment fixture map through map_fixture's
counting image view.

What a press does follows Better Xiaomi Cloud Map Extractor v1.0.11 (`coordinator.py`,
`connector/__init__.py`), with Home Assistant's own DataUpdateCoordinator:

- the button sets a force flag and awaits `async_request_refresh()`: the debouncer runs the refresh
  at once and the press answers when the download is done, except within its 10 s cooldown after
  another request, when the refresh is deferred and the press answers at once;
- the download takes a moment (`DOWNLOAD_SECONDS`);
- the coordinator has `always_update=False` and its data compares the map and the status but not the
  timestamps, so a download that brings the same map writes no state at all;
- a new map writes `last_update_timestamp` and `last_successful_update_timestamp`; a download error
  the extractor keeps the old map for (FailedMapDownloadException) changes the status and moves only
  `last_update_timestamp`; any other failure raises UpdateFailed and the camera goes `unavailable`.

From v1.0.12 (`extractor_version: "1.0.12"`) the press refreshes without the debouncer, so it always
answers after a download, and fails with a HomeAssistantError when the update failed or the map
status is a download, parse, saving or encryption failure.

The test-only service `xiaomi_cloud_map_extractor.e2e_next_download` sets what the next downloads
bring (`result`: `new_map`, `same_map`, `download_error`, `update_failed`, or `hang`: a cloud that
takes `HANG_SECONDS` and brings the same map) and which extractor version the press behaves as.

The README demo video (`scripts/demo-video`) mounts this same component into its instance: its
`demo_robot` integration registers a camera factory under `CAMERA_FACTORY` before it creates the
config entry, so its floor map is the camera of this coordinator and device, and switches the press
to v1.0.12.

It exists only for `test/e2e` and the demo video; it is never part of the released card.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
from dataclasses import dataclass, field
from datetime import datetime

import voluptuous as vol

from homeassistant.config_entries import SOURCE_IMPORT, ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.typing import ConfigType
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

DOMAIN = "xiaomi_cloud_map_extractor"
PLATFORMS = [Platform.BUTTON, Platform.CAMERA]
CONFIG_SCHEMA = vol.Schema({DOMAIN: vol.Any(None, dict)}, extra=vol.ALLOW_EXTRA)
DATA_COORDINATOR = f"{DOMAIN}_coordinator"
DATA_SETTINGS = f"{DOMAIN}_settings"
# `hass.data[CAMERA_FACTORY](coordinator, device_info)` returns the camera entities to add instead of
# the apartment camera (the demo video's floor map).
CAMERA_FACTORY = f"{DOMAIN}_camera_factory"
DID = "e2e_extractor"
DOWNLOAD_SECONDS = 1.5
RESULTS = ("new_map", "same_map", "download_error", "update_failed", "hang")
HANG_SECONDS = 25

_LOGGER = logging.getLogger(__name__)


def device_info() -> dict:
    """The device the camera and its button share: the card finds the button through it."""
    return {
        "identifiers": {(DOMAIN, DID)},
        "name": "Extractor Vacuum",
        "manufacturer": "Map Fixture",
        "model": "roborock.vacuum.e2e",
    }


@dataclass
class FakeExtractorData:
    """Equal to the previous update when the map and the status are the same, as the real one."""

    map_version: int = 1
    status: str = "ok"
    last_update_timestamp: datetime | None = field(default=None, compare=False)
    last_successful_update_timestamp: datetime | None = field(default=None, compare=False)


class FakeExtractorCoordinator(DataUpdateCoordinator[FakeExtractorData]):
    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self._cache = FakeExtractorData()
        self._forced = False
        self.downloads = 0
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=DOMAIN,
            update_interval=None,  # the real one polls every 10 s; the tests press instead
            update_method=self._update,
            always_update=False,
        )

    async def _update(self) -> FakeExtractorData:
        if self.data is None:
            # The first refresh at setup downloads the map.
            now = datetime.now()
            self._cache.last_update_timestamp = now
            self._cache.last_successful_update_timestamp = now
            return dataclasses.replace(self._cache)
        if not self._forced:
            return dataclasses.replace(self._cache)  # docked: the cached map
        self._forced = False
        result = self.hass.data.get(DATA_SETTINGS, {}).get("result", "new_map")
        await asyncio.sleep(HANG_SECONDS if result == "hang" else DOWNLOAD_SECONDS)
        self.downloads += 1
        try:
            if result == "update_failed":
                raise UpdateFailed("The cloud did not answer")
            if result == "download_error":
                self._cache.status = "failed_map_download"
            else:
                # As the real `_get_map`: the success time first, the attempt in `finally`, a moment later.
                self._cache.status = "ok"
                self._cache.last_successful_update_timestamp = datetime.now()
                if result == "new_map":
                    self._cache.map_version += 1
        finally:
            self._cache.last_update_timestamp = datetime.now()
        return dataclasses.replace(self._cache)

    async def force_update_data(self) -> None:
        self._forced = True
        if self.hass.data.get(DATA_SETTINGS, {}).get("extractor_version", "1.0.11") == "1.0.11":
            await self.async_request_refresh()
            return
        # v1.0.12: no debouncer, and a failed download fails the press.
        await self.async_refresh()
        if not self.last_update_success:
            raise HomeAssistantError(f"Could not update the map: {self.last_exception}")
        if self.data.status != "ok":
            raise HomeAssistantError("The map could not be downloaded from the cloud")


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    if DOMAIN in config:
        hass.async_create_task(
            hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_IMPORT}, data={})
        )

    async def next_download(call: ServiceCall) -> None:
        hass.data[DATA_SETTINGS] = {
            "result": call.data.get("result", "new_map"),
            "extractor_version": call.data.get("extractor_version", "1.0.11"),
        }

    hass.services.async_register(
        DOMAIN,
        "e2e_next_download",
        next_download,
        schema=vol.Schema(
            {
                vol.Optional("result"): vol.In(RESULTS),
                vol.Optional("extractor_version"): vol.In(("1.0.11", "1.0.12")),
            }
        ),
    )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    coordinator = FakeExtractorCoordinator(hass, entry)
    await coordinator.async_config_entry_first_refresh()
    hass.data[DATA_COORDINATOR] = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
