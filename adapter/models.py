import time
import numpy as np
from datetime import datetime
from dataclasses import dataclass, field
from typing import List, Dict, Tuple


@dataclass
class RestrictedZone:
    """
    Axis-aligned restricted zone defined in building-centered meters.
    Negative and positive coordinates are supported relative to the building origin (0, 0).
    """
    zone_id: str
    name: str
    x_min: float
    x_max: float
    y_min: float
    y_max: float

    def contains(self, x: float, y: float) -> bool:
        """Check whether a building-frame (x, y) point in meters lies inside this zone."""
        return (self.x_min <= x <= self.x_max) and (self.y_min <= y <= self.y_max)


@dataclass
class SensorCluster:
    """
    Physical or simulated multi-sensor cluster mounted in building-centered coordinates.
    x_offset, y_offset, and z_offset are stored in meters relative to the building origin (0, 0, 0).
    """
    cluster_id: str
    room_id: str
    x_offset: float = 0.0
    y_offset: float = 0.0
    z_offset: float = 1.5
    yaw_deg: float = 0.0
    pitch_deg: float = 0.0
    mlx_fov_h: float = 110.0
    mlx_fov_v: float = 75.0
    husky_fov_h: float = 60.0
    husky_fov_v: float = 45.0

    awake: bool = False
    last_seen: float = 0.0
    sensor_timestamp: int = 0
    raw_telemetry: Dict = field(default_factory=dict)
    processed_state: Dict = field(default_factory=dict)

    def update_telemetry(self, payload: Dict):
        """Ingest a new telemetry packet and update liveness and timestamp metadata."""
        self.awake = bool(payload.get("awake", False))

        # Handle ISO 8601 timestamps with fallback to legacy unix millisecond timestamps
        captured_at = payload.get("captured_at")
        if captured_at:
            try:
                dt = datetime.fromisoformat(str(captured_at).replace("Z", "+00:00"))
                self.sensor_timestamp = int(dt.timestamp() * 1000)
            except ValueError:
                self.sensor_timestamp = int(time.time() * 1000)
        else:
            self.sensor_timestamp = int(
                payload.get("packet_unix_timestamp_ms", int(time.time() * 1000))
            )

        self.last_seen = time.time()
        self.raw_telemetry = payload


class Room:
    """
    Room geometry in building-centered coordinates.
    (center_x, center_y) defines where the center of this room sits relative to the
    building origin (0, 0) in meters. Internal ML grids are centered at (0, 0) in
    room-local space and translated by (center_x, center_y) at the model boundary.
    """
    def __init__(
        self,
        room_id: str,
        name: str,
        width_x: float,
        length_y: float,
        height_z: float,
        center_x: float = 0.0,
        center_y: float = 0.0,
        resolution: float = 0.25,
    ):
        self.room_id = room_id
        self.name = name
        self.width_x = float(width_x)
        self.length_y = float(length_y)
        self.height_z = float(height_z)
        self.center_x = float(center_x)
        self.center_y = float(center_y)
        self.resolution = float(resolution)

        # Dynamic grid dimensions for MultiClusterRoomNet
        self.grid_w = max(1, int(np.ceil(self.width_x / self.resolution)))
        self.grid_h = max(1, int(np.ceil(self.length_y / self.resolution)))
        self.heatmap = np.full((self.grid_h, self.grid_w), 22.0, dtype=float)

        self.clusters: Dict[str, SensorCluster] = {}
        self.restricted_zones: List[RestrictedZone] = []

    def bounds_xy(self) -> Tuple[float, float, float, float]:
        """Return (x_min, x_max, y_min, y_max) of this room in building-centered meters."""
        half_w = self.width_x / 2.0
        half_l = self.length_y / 2.0
        return (
            self.center_x - half_w,
            self.center_x + half_w,
            self.center_y - half_l,
            self.center_y + half_l,
        )

    def add_cluster(self, cluster: SensorCluster):
        self.clusters[cluster.cluster_id] = cluster

    def add_zone(self, zone: RestrictedZone):
        self.restricted_zones.append(zone)