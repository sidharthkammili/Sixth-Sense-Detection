import time
import numpy as np
from datetime import datetime
from dataclasses import dataclass, field
from typing import List, Dict

@dataclass
class RestrictedZone:
    zone_id: str
    name: str
    x_min: float
    x_max: float
    y_min: float
    y_max: float

    def contains(self, x: float, y: float) -> bool:
        return (self.x_min <= x <= self.x_max) and (self.y_min <= y <= self.y_max)

@dataclass
class SensorCluster:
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
        self.awake = payload.get("awake", False)

        # Handle new ISO 8601 string or fallback to old unix timestamp
        captured_at = payload.get("captured_at")
        if captured_at:
            try:
                dt = datetime.fromisoformat(captured_at.replace("Z", "+00:00"))
                self.sensor_timestamp = int(dt.timestamp() * 1000)
            except ValueError:
                self.sensor_timestamp = int(time.time() * 1000)
        else:
            self.sensor_timestamp = payload.get("packet_unix_timestamp_ms", int(time.time() * 1000))
        
        self.last_seen = time.time()
        self.raw_telemetry = payload

class Room:
    def __init__(self, room_id: str, name: str, width_x: float, length_y: float, height_z: float, resolution: float = 0.25):
        self.room_id = room_id
        self.name = name
        self.width_x = width_x    
        self.length_y = length_y  
        self.height_z = height_z  
        self.resolution = resolution
        
        # Required for ML dynamic grid queries
        self.grid_w = max(1, int(np.ceil(width_x / resolution)))
        self.grid_h = max(1, int(np.ceil(length_y / resolution)))
        self.heatmap = np.full((self.grid_h, self.grid_w), 22.0, dtype=float)
        
        self.clusters: Dict[str, SensorCluster] = {}
        self.restricted_zones: List[RestrictedZone] = []
        
    def add_cluster(self, cluster: SensorCluster):
        self.clusters[cluster.cluster_id] = cluster

    def add_zone(self, zone: RestrictedZone):
        self.restricted_zones.append(zone)
