"""The extractor's map camera: the apartment fixture map, in the version the last download brought."""

from __future__ import annotations

from typing import Any

from homeassistant.components.camera import Camera
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from . import DATA_COORDINATOR, DID, FakeExtractorCoordinator, device_info


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    async_add_entities([ExtractorCamera(hass.data[DATA_COORDINATOR])])


class ExtractorCamera(CoordinatorEntity[FakeExtractorCoordinator], Camera):
    _attr_has_entity_name = True
    _attr_name = "Map"
    _attr_unique_id = f"{DID}_camera"
    _attr_device_info = device_info()

    def __init__(self, coordinator: FakeExtractorCoordinator) -> None:
        CoordinatorEntity.__init__(self, coordinator)
        Camera.__init__(self)

    @property
    def entity_picture(self) -> str:
        return f"/api/map_fixture/image?v=extractor-{self.coordinator.data.map_version}&map=apartment"

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        # The real extractor's attributes (entity.py), datetimes as Home Assistant sends them.
        data = self.coordinator.data
        return {
            "last_update_timestamp": data.last_update_timestamp,
            "last_successful_update_timestamp": data.last_successful_update_timestamp,
        }

    async def async_camera_image(
        self, width: int | None = None, height: int | None = None
    ) -> bytes | None:
        return None
