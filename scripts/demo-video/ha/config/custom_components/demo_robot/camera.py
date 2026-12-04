"""One map camera per floor, shaped like a map-extractor camera.

The ground floor's camera is created by the fake Xiaomi Cloud Map Extractor (`extractor_cameras`,
see `__init__.py`), so it belongs to the extractor's device next to its "Force map update" button;
the first floor's is a plain camera of this integration."""

from __future__ import annotations

from typing import Any

from homeassistant.components.camera import Camera
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.typing import ConfigType, DiscoveryInfoType
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from . import DOMAIN, Robot
from .floorplan import FLOORS, Floor


async def async_setup_platform(
    hass: HomeAssistant,
    config: ConfigType,
    async_add_entities: AddEntitiesCallback,
    discovery_info: DiscoveryInfoType | None = None,
) -> None:
    robot: Robot = hass.data[DOMAIN]
    async_add_entities([FloorMapCamera(robot, floor) for floor in FLOORS.values() if floor is not robot.floor])


def extractor_cameras(robot: Robot, coordinator: Any, device: dict) -> list[Camera]:
    """The fake extractor's camera factory: the robot's floor, as the extractor's map camera."""
    return [ExtractorFloorMapCamera(robot, robot.floor, coordinator, device)]


class FloorMapCamera(Camera):
    _attr_should_poll = False

    def __init__(self, robot: Robot, floor: Floor) -> None:
        super().__init__()
        self._robot = robot
        self._floor = floor
        self._attr_name = f"{floor.name} map"
        self._attr_unique_id = f"demo_robot_map_{floor.key}"
        self._shown_version = 0

    async def async_added_to_hass(self) -> None:
        if self._floor is self._robot.floor:
            self._robot.add_listener(self._robot_changed)

    def _robot_changed(self) -> None:
        # A map extractor publishes a new picture when the robot moves; mirror that at most once
        # a second so the state machine is not flooded.
        if self._robot.version - self._shown_version >= 4 or self._robot.activity in ("docked", "idle"):
            self._shown_version = self._robot.version
            self.async_write_ha_state()

    @property
    def entity_picture(self) -> str:
        version = self._shown_version if self._floor is self._robot.floor else 1
        return f"/api/demo_robot/map/{self._floor.key}?v={version}"

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {
            "calibration_points": self._floor.calibration_points(),
            "rooms": self._floor.rooms_metadata(),
            "access_token": "demo",
        }

    async def async_camera_image(self, width: int | None = None, height: int | None = None) -> bytes | None:
        return await self.hass.async_add_executor_job(self._robot.image, self._floor)


class ExtractorFloorMapCamera(CoordinatorEntity, FloorMapCamera):
    """The floor map as the extractor's camera: on its device, with its download timestamps, and
    drawn as the map version the extractor's last download brought."""

    def __init__(self, robot: Robot, floor: Floor, coordinator: Any, device: dict) -> None:
        CoordinatorEntity.__init__(self, coordinator)
        FloorMapCamera.__init__(self, robot, floor)
        self._attr_device_info = device
        # On a device, Home Assistant would prefix the device's name; the dashboard names the floor map.
        self.entity_id = f"camera.{floor.key}_floor_map"
        robot.map_revision = coordinator.data.map_version

    # CoordinatorEntity.async_added_to_hass subscribes to the coordinator and, through super(), runs
    # FloorMapCamera's, which follows the robot.

    @callback
    def _handle_coordinator_update(self) -> None:
        self._robot.map_revision = self.coordinator.data.map_version
        self.async_write_ha_state()

    @property
    def entity_picture(self) -> str:
        return f"{super().entity_picture}&map={self._robot.map_revision}"

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        data = self.coordinator.data
        return {
            **super().extra_state_attributes,
            "last_update_timestamp": data.last_update_timestamp,
            "last_successful_update_timestamp": data.last_successful_update_timestamp,
        }
