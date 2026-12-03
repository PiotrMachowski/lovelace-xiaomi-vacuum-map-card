"""The extractor's "Force map update" button: diagnostic and enabled by default, as the real one is
since the extractor stopped shipping it disabled. A press awaits the coordinator's download."""

from __future__ import annotations

from homeassistant.components.button import ButtonDeviceClass, ButtonEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from . import DATA_COORDINATOR, DID, FakeExtractorCoordinator, device_info


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    async_add_entities([ForceMapUpdate(hass.data[DATA_COORDINATOR])])


class ForceMapUpdate(CoordinatorEntity[FakeExtractorCoordinator], ButtonEntity):
    _attr_translation_key = "force_update"
    _attr_has_entity_name = True
    _attr_name = "Force map update"
    _attr_unique_id = f"{DID}_button_force_update"
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_device_class = ButtonDeviceClass.UPDATE
    _attr_device_info = device_info()

    async def async_press(self) -> None:
        await self.coordinator.force_update_data()
