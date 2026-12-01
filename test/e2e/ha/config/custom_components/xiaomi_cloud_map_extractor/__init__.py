"""A fake Xiaomi Cloud Map Extractor for the end-to-end suite (map refresh control).

The extractor skips cloud downloads while the vacuum is docked, so a map edited in the vendor app
only shows after its "Force map update" button is pressed. The card finds that button on the map
camera's device by its registry `platform` and `translation_key` (`force_update`) and presses it.
This custom component takes the original integration's domain, so the registry entries say
`platform: xiaomi_cloud_map_extractor` exactly as real ones do, and its button is diagnostic and
disabled by default like the real one. A press bumps the camera's picture, which is what a fresh
download looks like to the card. It serves the apartment fixture map through map_fixture's counting
image view.

It exists only for `test/e2e`; it is never part of the released card.
"""

from __future__ import annotations

import voluptuous as vol

from homeassistant.config_entries import SOURCE_IMPORT, ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.typing import ConfigType

DOMAIN = "xiaomi_cloud_map_extractor"
PLATFORMS = [Platform.BUTTON, Platform.CAMERA]
CONFIG_SCHEMA = vol.Schema({DOMAIN: vol.Any(None, dict)}, extra=vol.ALLOW_EXTRA)
DATA_CAMERA = f"{DOMAIN}_camera"
DATA_PRESSES = f"{DOMAIN}_presses"
DID = "e2e_extractor"


def device_info() -> dict:
    """The device the camera and its button share: the card finds the button through it."""
    return {
        "identifiers": {(DOMAIN, DID)},
        "name": "Extractor Vacuum",
        "manufacturer": "Map Fixture",
        "model": "roborock.vacuum.e2e",
    }


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    if DOMAIN in config:
        hass.async_create_task(
            hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_IMPORT}, data={})
        )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
