import os
import socket
import json
import uuid
import time
import requests
import torch
import urllib3
from datetime import datetime, timezone
from typing import Dict, Tuple

from models import Room, SensorCluster, RestrictedZone
from ml_fusion import MultiClusterRoomNet, ml_update_room_state

# --- Configuration ---
UDP_IP = os.getenv("UDP_IP", "0.0.0.0")
UDP_PORT = int(os.getenv("UDP_PORT", "5005"))

API_BASE_URL = os.getenv("API_BASE_URL", "https://localhost:3000")
TELEMETRY_API_URL = f"{API_BASE_URL}/api/telemetry"
CONFIG_API_URL = f"{API_BASE_URL}/api/rooms/config"
API_KEY = os.getenv("API_KEY", "your_client_ingestion_key")
WEIGHTS_PATH = os.getenv("WEIGHTS_PATH", "best_fusion_weights.pth")

# Disable SSL verification for local development with self-signed certificates
VERIFY_SSL = os.getenv("VERIFY_SSL", "false").lower() == "true"
if not VERIFY_SSL:
    urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# Virtual sensor ID registered in the backend for fused room-level telemetry
FUSED_SENSOR_ID = os.getenv("FUSED_SENSOR_ID", "fused-room-marker-uuid")
DEFAULT_ROOM_ID = os.getenv("DEFAULT_ROOM_ID", "ROOM_01")


def load_building_config_from_backend() -> Tuple[Dict[str, Room], Dict[str, SensorCluster]]:
    """
    Hydrate rooms, sensor cluster poses, and restricted zones from the backend database API.
    Expected JSON response format from GET /api/rooms/config:
    {
      "rooms": [
        {
          "room_id": "ROOM_01",
          "name": "Main Lab Room",
          "width_x": 6.0,
          "length_y": 6.0,
          "height_z": 3.0,
          "center_x": 0.0,
          "center_y": 0.0,
          "resolution": 0.25,
          "clusters": [
            {
              "cluster_id": "CLUSTER_01",
              "x_offset": -2.8, "y_offset": -2.8, "z_offset": 2.2,
              "yaw_deg": 45.0, "pitch_deg": -15.0,
              "mlx_fov_h": 110.0, "mlx_fov_v": 75.0,
              "husky_fov_h": 60.0, "husky_fov_v": 45.0
            }
          ],
          "restricted_zones": [
            {
              "zone_id": "ZONE_01", "name": "Server Rack Area",
              "x_min": 0.5, "x_max": 2.5, "y_min": 0.5, "y_max": 2.5
            }
          ]
        }
      ]
    }
    Falls back to a single building-centered default room if the config API is unreachable.
    """
    rooms_map: Dict[str, Room] = {}
    clusters_map: Dict[str, SensorCluster] = {}
    headers = {"X-Sensor-Key": API_KEY}

    try:
        resp = requests.get(CONFIG_API_URL, headers=headers, timeout=3.0, verify=VERIFY_SSL)
        resp.raise_for_status()
        cfg = resp.json()

        for r_cfg in cfg.get("rooms", []):
            room = Room(
                room_id=r_cfg["room_id"],
                name=r_cfg.get("name", r_cfg["room_id"]),
                width_x=float(r_cfg["width_x"]),
                length_y=float(r_cfg["length_y"]),
                height_z=float(r_cfg.get("height_z", 3.0)),
                center_x=float(r_cfg.get("center_x", 0.0)),
                center_y=float(r_cfg.get("center_y", 0.0)),
                resolution=float(r_cfg.get("resolution", 0.25)),
            )

            for z_cfg in r_cfg.get("restricted_zones", []):
                room.add_zone(
                    RestrictedZone(
                        zone_id=z_cfg["zone_id"],
                        name=z_cfg.get("name", z_cfg["zone_id"]),
                        x_min=float(z_cfg["x_min"]),
                        x_max=float(z_cfg["x_max"]),
                        y_min=float(z_cfg["y_min"]),
                        y_max=float(z_cfg["y_max"]),
                    )
                )

            for c_cfg in r_cfg.get("clusters", []):
                cluster = SensorCluster(
                    cluster_id=c_cfg["cluster_id"],
                    room_id=room.room_id,
                    x_offset=float(c_cfg.get("x_offset", room.center_x)),
                    y_offset=float(c_cfg.get("y_offset", room.center_y)),
                    z_offset=float(c_cfg.get("z_offset", 1.5)),
                    yaw_deg=float(c_cfg.get("yaw_deg", 0.0)),
                    pitch_deg=float(c_cfg.get("pitch_deg", 0.0)),
                    mlx_fov_h=float(c_cfg.get("mlx_fov_h", 110.0)),
                    mlx_fov_v=float(c_cfg.get("mlx_fov_v", 75.0)),
                    husky_fov_h=float(c_cfg.get("husky_fov_h", 60.0)),
                    husky_fov_v=float(c_cfg.get("husky_fov_v", 45.0)),
                )
                room.add_cluster(cluster)
                clusters_map[cluster.cluster_id] = cluster

            rooms_map[room.room_id] = room

        if rooms_map:
            print(
                f"[Init] Hydrated {len(rooms_map)} room(s) and "
                f"{len(clusters_map)} cluster(s) from backend."
            )
            return rooms_map, clusters_map
    except Exception as exc:
        print(f"[Warning] Could not hydrate config from '{CONFIG_API_URL}': {exc}")

    # Fallback: single 6m x 6m room centered on the building origin (0, 0)
    fallback_room = Room(
        room_id=DEFAULT_ROOM_ID,
        name="Main Lab Room",
        width_x=6.0,
        length_y=6.0,
        height_z=3.0,
        center_x=0.0,
        center_y=0.0,
        resolution=0.25,
    )
    # Restricted zone shifted into building-centered meters ([-3.0, +3.0] span)
    fallback_room.add_zone(
        RestrictedZone("ZONE_01", "Server Rack Area", 0.5, 2.5, 0.5, 2.5)
    )
    rooms_map[fallback_room.room_id] = fallback_room
    print(f"[Init] Using fallback building-centered room '{fallback_room.room_id}'.")
    return rooms_map, clusters_map


# --- Initialization ---
rooms, clusters = load_building_config_from_backend()

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
print(f"[Init] Loading PyTorch model on {device}...")
model = MultiClusterRoomNet(embed_dim=128, num_heads=4).to(device)

try:
    model.load_state_dict(torch.load(WEIGHTS_PATH, map_location=device, weights_only=True))
    print("[Init] Model weights loaded successfully.")
except FileNotFoundError:
    print(f"[Warning] '{WEIGHTS_PATH}' not found. Model will output noise until you run Train.py.")
model.eval()

# Per-room 1 Hz telemetry push throttle
LAST_PUSH_TIME: Dict[str, float] = {}


def push_fused_telemetry(room: Room, ml_results: Dict, data_source: str = "physical"):
    """
    Push fused occupancy and unnormalized building-centered meter positions to /api/telemetry.
    """
    now = time.time()
    if now - LAST_PUSH_TIME.get(room.room_id, 0.0) < 1.0:
        return
    LAST_PUSH_TIME[room.room_id] = now

    # Clamp detections to the room's building-centered bounds in meters (no [0, 1] normalization)
    x_min, x_max, y_min, y_max = room.bounds_xy()
    positions = []
    for human in ml_results.get("detected_humans_xy", []):
        x_m = max(x_min, min(x_max, float(human["x"])))
        y_m = max(y_min, min(y_max, float(human["y"])))
        positions.append({"x": round(x_m, 3), "y": round(y_m, 3)})

    is_present = ml_results["discrete_occupancy_count"] > 0
    event_type = "entry" if ml_results.get("ml_intrusions") else "reading"

    payload = {
        "event_id": str(uuid.uuid4()),
        "room_id": room.room_id,
        "sensor_id": FUSED_SENSOR_ID,
        "source": data_source,
        "coordinate_frame": "building_meters",
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "present": is_present,
        "count": ml_results["discrete_occupancy_count"] if is_present else None,
        "confidence": None,
        "calibrated": False,
        "lower_count": None,
        "upper_count": None,
        "positions": positions,
        "duration_seconds": 1,
        "event_type": event_type,
    }

    headers = {"Content-Type": "application/json", "X-Sensor-Key": API_KEY}
    try:
        requests.post(
            TELEMETRY_API_URL, json=payload, headers=headers, timeout=2.0, verify=VERIFY_SSL
        )
    except requests.exceptions.RequestException:
        pass


def udp_listener_thread():
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind((UDP_IP, UDP_PORT))
    print(f"[Adapter] Listening on {UDP_IP}:{UDP_PORT}...")

    ip_buffers: Dict[str, str] = {}

    while True:
        try:
            data, addr = sock.recvfrom(65535)
            chunk = data.decode("utf-8", errors="ignore").strip()
            src_ip = addr[0]

            if chunk.startswith("{") and chunk.endswith("}"):
                full_json_str = chunk
                ip_buffers[src_ip] = ""
            elif chunk.startswith("{"):
                ip_buffers[src_ip] = chunk
                continue
            else:
                ip_buffers[src_ip] = ip_buffers.get(src_ip, "") + chunk
                if not ip_buffers.get(src_ip, "").endswith("}"):
                    continue
                full_json_str = ip_buffers[src_ip]
                ip_buffers[src_ip] = ""

            full_json_str = full_json_str.replace("nan", "22.0").replace("NAN", "22.0")
            payload = json.loads(full_json_str)

            cid = payload.get("cluster_id")
            if not cid:
                continue

            # Resolve cluster -> room; auto-register unknown clusters using packet pose if provided
            if cid not in clusters:
                target_room_id = payload.get("room_id", DEFAULT_ROOM_ID)
                target_room = rooms.get(target_room_id) or next(iter(rooms.values()))
                pose_cfg = payload.get("pose", {})
                new_cluster = SensorCluster(
                    cluster_id=cid,
                    room_id=target_room.room_id,
                    x_offset=float(pose_cfg.get("x_offset", target_room.center_x)),
                    y_offset=float(pose_cfg.get("y_offset", target_room.center_y)),
                    z_offset=float(pose_cfg.get("z_offset", 1.5)),
                    yaw_deg=float(pose_cfg.get("yaw_deg", 0.0)),
                    pitch_deg=float(pose_cfg.get("pitch_deg", 0.0)),
                    mlx_fov_h=float(pose_cfg.get("mlx_fov_h", 110.0)),
                    mlx_fov_v=float(pose_cfg.get("mlx_fov_v", 75.0)),
                    husky_fov_h=float(pose_cfg.get("husky_fov_h", 60.0)),
                    husky_fov_v=float(pose_cfg.get("husky_fov_v", 45.0)),
                )
                target_room.add_cluster(new_cluster)
                clusters[cid] = new_cluster

            cluster = clusters[cid]
            active_room = rooms[cluster.room_id]

            is_simulated = isinstance(payload.get("readings", payload).get("thermal"), dict)
            data_source = "isaac_sim" if is_simulated else "physical"

            # Normalize sensor reading keys across physical and simulated payloads
            readings = payload.get("readings", payload)

            thermal_data = readings.get("thermal")
            if isinstance(thermal_data, dict):
                readings["thermal"] = thermal_data.get(
                    "values", thermal_data.get("pixels_c", [])
                )

            husky = readings.get("husky", {})
            if "boxes" in husky:
                for box in husky["boxes"]:
                    if "xCenter" in box:
                        box["x"] = box.pop("xCenter")
                    if "yCenter" in box:
                        box["y"] = box.pop("yCenter")
                    if "width" in box:
                        box["w"] = box.pop("width")
                    if "height" in box:
                        box["h"] = box.pop("height")
                    if "ID" in box:
                        box["id"] = box.pop("ID")

            if "readings" in payload:
                payload["readings"] = readings
            else:
                payload.update(readings)

            cluster.update_telemetry(payload)

            with torch.no_grad():
                ml_results = ml_update_room_state(active_room, model)

            push_fused_telemetry(active_room, ml_results, data_source)

        except Exception as exc:
            print(f"[Adapter Error] {exc}")


if __name__ == "__main__":
    udp_listener_thread()