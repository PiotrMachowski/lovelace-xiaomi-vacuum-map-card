"""The extractor's "Force map update" button: diagnostic and enabled by default, as the real one is
since the extractor stopped shipping it disabled."""

from __future__ import annotations

from homeassistant.components.button import ButtonEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import DATA_CAMERA, DATA_PRESSES, DID, device_info


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    async_add_entities([ForceMapUpdate(hass)])


class ForceMapUpdate(ButtonEntity):
    _attr_translation_key = "force_update"
    _attr_has_entity_name = True
    _attr_name = "Force map update"
    _attr_unique_id = f"{DID}_button_force_update"
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_device_info = device_info()

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass

    async def async_press(self) -> None:
        self.hass.data[DATA_PRESSES] = self.hass.data.get(DATA_PRESSES, 0) + 1
        camera = self.hass.data.get(DATA_CAMERA)
        if camera is not None:
            camera.bump()
