"""The extractor's map camera: the apartment fixture map, with a version a button press bumps."""

from __future__ import annotations

from typing import Any

from homeassistant.components.camera import Camera
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import DATA_CAMERA, DID, device_info


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    camera = ExtractorCamera()
    hass.data[DATA_CAMERA] = camera
    async_add_entities([camera])


class ExtractorCamera(Camera):
    _attr_should_poll = False
    _attr_has_entity_name = True
    _attr_name = "Map"
    _attr_unique_id = f"{DID}_camera"
    _attr_device_info = device_info()

    def __init__(self) -> None:
        super().__init__()
        self._version = 1

    def bump(self) -> None:
        """A forced download: a new picture and a new state object."""
        self._version += 1
        self.async_write_ha_state()

    @property
    def entity_picture(self) -> str:
        return f"/api/map_fixture/image?v=extractor-{self._version}&map=apartment"

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {"last_update_timestamp": self._version}

    async def async_camera_image(
        self, width: int | None = None, height: int | None = None
    ) -> bytes | None:
        return None
