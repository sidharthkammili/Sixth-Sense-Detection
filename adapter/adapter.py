import socket
import json
import uuid
import time
import requests
import torch
import urllib3
from datetime import datetime, timezone

from models import Room, SensorCluster, RestrictedZone
from ml_fusion import MultiClusterRoomNet, ml_update_room_state

# --- Configuration ---
UDP_IP = "0.0.0.0"
UDP_PORT = 5005
# Updated to use HTTPS protocol
API_URL = "https://localhost:3000/api/telemetry" 
API_KEY = "your_client_ingestion_key"
WEIGHTS_PATH = "best_fusion_weights.pth"

# Disable SSL verification for local development with self-signed certificates
VERIFY_SSL = False 
if not VERIFY_SSL:
    urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# The React dashboard requires a registered virtual sensor ID to accept fused room-level data.
FUSED_SENSOR_ID = "fused-room-marker-uuid" 

# --- Initialization ---
active_room = Room("ROOM_01", "Main Lab Room", 6.0, 6.0, 3.0)
active_room.add_zone(RestrictedZone("ZONE_01", "Server Rack Area", 3.5, 5.5, 3.5, 5.5))
clusters = {}

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
print(f"[Init] Loading PyTorch model on {device}...")
model = MultiClusterRoomNet(embed_dim=128, num_heads=4).to(device)

try:
    model.load_state_dict(torch.load(WEIGHTS_PATH, map_location=device, weights_only=True))
    print("[Init] Model weights loaded successfully.")
except FileNotFoundError:
    print(f"[Warning] '{WEIGHTS_PATH}' not found. Model will output noise until you run Train.py.")
model.eval()

LAST_PUSH_TIME = 0.0

def push_fused_telemetry(ml_results, data_source="physical"):
    global LAST_PUSH_TIME
    now = time.time()
    if now - LAST_PUSH_TIME < 1.0: # Throttle to 1 Hz
        return
    LAST_PUSH_TIME = now

    positions = []
    for human in ml_results.get("detected_humans_xy", []):
        x_norm = max(0.0, min(1.0, human["x"] / active_room.width_x))
        y_norm = max(0.0, min(1.0, human["y"] / active_room.length_y))
        positions.append({"x": round(x_norm, 4), "y": round(y_norm, 4)})

    is_present = ml_results["discrete_occupancy_count"] > 0
    event_type = "entry" if ml_results.get("ml_intrusions") else "reading"

    payload = {
        "event_id": str(uuid.uuid4()),
        "room_id": active_room.room_id,
        "sensor_id": FUSED_SENSOR_ID,
        "source": data_source, 
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "present": is_present,
        "count": ml_results["discrete_occupancy_count"] if is_present else None,
        "confidence": None,
        "calibrated": False,
        "lower_count": None,
        "upper_count": None,
        "positions": positions,
        "duration_seconds": 1,
        "event_type": event_type
    }

    headers = {"Content-Type": "application/json", "X-Sensor-Key": API_KEY}
    try:
        requests.post(API_URL, json=payload, headers=headers, timeout=2.0, verify=VERIFY_SSL)
    except requests.exceptions.RequestException as e:
        pass

def udp_listener_thread():
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind((UDP_IP, UDP_PORT))
    print(f"[Adapter] Listening on {UDP_IP}:{UDP_PORT}...")
    
    ip_buffers = {}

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

            if cid not in clusters:
                new_cluster = SensorCluster(cid, active_room.room_id)
                active_room.add_cluster(new_cluster)
                clusters[cid] = new_cluster
            
            is_simulated = isinstance(payload.get("readings", payload).get("thermal"), dict)
            data_source = "isaac_sim" if is_simulated else "physical"

            # Normalize data safely, bridging old and new formats
            readings = payload.get("readings", payload)
            
            thermal_data = readings.get("thermal")
            if isinstance(thermal_data, dict):
                readings["thermal"] = thermal_data.get("values", thermal_data.get("pixels_c", []))
            
            husky = readings.get("husky", {})
            if "boxes" in husky:
                for box in husky["boxes"]:
                    # Safely map old CamelCase keys to new lowercase keys if needed
                    if "xCenter" in box: box["x"] = box.pop("xCenter")
                    if "yCenter" in box: box["y"] = box.pop("yCenter")
                    if "width" in box: box["w"] = box.pop("width")
                    if "height" in box: box["h"] = box.pop("height")
                    if "ID" in box: box["id"] = box.pop("ID")
            
            if "readings" in payload:
                payload["readings"] = readings
            else:
                payload.update(readings)
            
            clusters[cid].update_telemetry(payload)
            
            with torch.no_grad():
                ml_results = ml_update_room_state(active_room, model)
            
            push_fused_telemetry(ml_results, data_source)

        except Exception as e:
            print(f"[Adapter Error] {e}")

if __name__ == "__main__":
    udp_listener_thread()
