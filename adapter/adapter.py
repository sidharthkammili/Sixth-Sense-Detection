import os
import json
import uuid
import time
import sqlite3
import requests
import torch
import urllib3
from datetime import datetime, timezone
from typing import Dict, Optional, Any

from models import Room, SensorCluster, RestrictedZone
from ml_fusion import MultiClusterRoomNet, ml_update_room_state

# --- Configuration ---
ADAPTER_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(ADAPTER_DIR)

DB_PATH = os.getenv("DB_PATH", os.path.join(REPO_ROOT, "data", "sixth-sense.sqlite"))
WEIGHTS_PATH = os.getenv("WEIGHTS_PATH", os.path.join(ADAPTER_DIR, "best_fusion_weights.pth"))

API_BASE_URL = os.getenv("API_BASE_URL", "http://127.0.0.1:8080")
FUSED_OUTPUT_URL = os.getenv("FUSED_OUTPUT_URL", f"{API_BASE_URL}/api/ml/fused")
API_KEY = os.getenv("API_KEY", "your_client_ingestion_key")
POLL_INTERVAL_SEC = float(os.getenv("POLL_INTERVAL_SEC", "0.25"))

# Disable SSL verification for local development with self-signed certificates
VERIFY_SSL = os.getenv("VERIFY_SSL", "false").lower() == "true"
if not VERIFY_SSL:
    urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# In-memory state synced from SQLite
rooms: Dict[str, Room] = {}
clusters: Dict[str, SensorCluster] = {}
LAST_PUSH_TIME: Dict[str, float] = {}


def get_db_uri() -> str:
    return f"file:{os.path.abspath(DB_PATH)}?mode=ro"


def load_all_rooms_and_clusters_from_sqlite():
    """
    Hydrate all existing rooms and clusters directly from sixth-sense.sqlite on startup.
    """
    try:
        with sqlite3.connect(get_db_uri(), uri=True, timeout=2.0) as conn:
            room_rows = conn.execute(
                """
                SELECT id, name, x, y, width, length, height
                FROM rooms
                """
            ).fetchall()

            for r_id, r_name, rx, ry, rw, rl, rh in room_rows:
                rooms[r_id] = Room(
                    room_id=r_id,
                    name=r_name,
                    width_x=float(rw),
                    length_y=float(rl),
                    height_z=float(rh),
                    center_x=float(rx),
                    center_y=float(ry),
                    resolution=0.25,
                )

            cluster_rows = conn.execute(
                """
                SELECT c.cluster_identifier, r.id,
                       COALESCE(AVG(s.x), r.x),
                       COALESCE(AVG(s.y), r.y),
                       COALESCE(AVG(s.z), 1.5),
                       COALESCE(AVG(s.rotation), 0.0),
                       COALESCE(AVG(s.pitch), 0.0)
                FROM clusters c
                JOIN rooms r ON r.id = c.room_id
                LEFT JOIN sensors s ON s.cluster_id = c.id
                GROUP BY c.id
                """
            ).fetchall()

            for cid, r_id, sx, sy, sz, yaw, pitch in cluster_rows:
                if r_id not in rooms:
                    continue
                cluster = SensorCluster(
                    cluster_id=cid,
                    room_id=r_id,
                    x_offset=float(sx),
                    y_offset=float(sy),
                    z_offset=float(sz),
                    yaw_deg=float(yaw),
                    pitch_deg=float(pitch),
                )
                rooms[r_id].add_cluster(cluster)
                clusters[cid] = cluster

        print(f"[Init] Hydrated {len(rooms)} room(s) and {len(clusters)} cluster(s) from SQLite.")
    except sqlite3.Error as exc:
        print(f"[Init Warning] Could not hydrate from SQLite '{DB_PATH}': {exc}")


def sync_cluster_from_sqlite(cluster_identifier: str) -> Optional[SensorCluster]:
    """
    Dynamically load a newly added room/cluster from SQLite when its first telemetry arrives.
    """
    try:
        with sqlite3.connect(get_db_uri(), uri=True, timeout=2.0) as conn:
            row = conn.execute(
                """
                SELECT c.cluster_identifier, r.id, r.name, r.x, r.y, r.width, r.length, r.height,
                       COALESCE(AVG(s.x), r.x),
                       COALESCE(AVG(s.y), r.y),
                       COALESCE(AVG(s.z), 1.5),
                       COALESCE(AVG(s.rotation), 0.0),
                       COALESCE(AVG(s.pitch), 0.0)
                FROM clusters c
                JOIN rooms r ON r.id = c.room_id
                LEFT JOIN sensors s ON s.cluster_id = c.id
                WHERE c.cluster_identifier = ?
                GROUP BY c.id
                """,
                (cluster_identifier,),
            ).fetchone()
    except sqlite3.Error as exc:
        print(f"[Sync Error] SQLite lookup failed for '{cluster_identifier}': {exc}")
        return None

    if not row:
        return None

    cid, r_id, r_name, rx, ry, rw, rl, rh, sx, sy, sz, yaw, pitch = row
    if r_id not in rooms:
        rooms[r_id] = Room(
            room_id=r_id,
            name=r_name,
            width_x=float(rw),
            length_y=float(rl),
            height_z=float(rh),
            center_x=float(rx),
            center_y=float(ry),
            resolution=0.25,
        )

    cluster = SensorCluster(
        cluster_id=cid,
        room_id=r_id,
        x_offset=float(sx),
        y_offset=float(sy),
        z_offset=float(sz),
        yaw_deg=float(yaw),
        pitch_deg=float(pitch),
    )
    rooms[r_id].add_cluster(cluster)
    clusters[cid] = cluster
    print(f"[Sync] Loaded new room '{r_name}' and cluster '{cid}' from SQLite.")
    return cluster


# --- Initialization ---
load_all_rooms_and_clusters_from_sqlite()

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
print(f"[Init] Loading PyTorch model on {device}...")
model = MultiClusterRoomNet(embed_dim=128, num_heads=4).to(device)

try:
    model.load_state_dict(torch.load(WEIGHTS_PATH, map_location=device, weights_only=True))
    print(f"[Init] Model weights loaded successfully from '{WEIGHTS_PATH}'.")
except FileNotFoundError:
    print(f"[Warning] '{WEIGHTS_PATH}' not found. Model will output noise until you run Train.py.")
model.eval()


def push_fused_telemetry(room: Room, ml_results: Dict, data_source: str = "physical"):
    """
    Push fused occupancy and building-centered meter positions to POST /api/ml/fused.
    """
    now = time.time()
    if now - LAST_PUSH_TIME.get(room.room_id, 0.0) < 1.0:
        return
    LAST_PUSH_TIME[room.room_id] = now

    x_min, x_max, y_min, y_max = room.bounds_xy()
    positions = []
    for human in ml_results.get("detected_humans_xy", []):
        x_m = max(x_min, min(x_max, float(human["x"])))
        y_m = max(y_min, min(y_max, float(human["y"])))
        positions.append({"x": round(x_m, 3), "y": round(y_m, 3)})

    count = int(ml_results["discrete_occupancy_count"])
    is_present = count > 0
    event_type = "entry" if ml_results.get("ml_intrusions") else "reading"

    payload = {
        "event_id": str(uuid.uuid4()),
        "room_id": room.room_id,
        "cluster_id": None,
        "sensor_id": None,
        "source": data_source,
        "captured_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "present": is_present,
        "count": count if is_present else 0,
        "confidence": None,
        "lower_count": None,
        "upper_count": None,
        "positions": positions,
        "duration_seconds": 1,
        "event_type": event_type,
    }

    headers = {"Content-Type": "application/json", "X-Sensor-Key": API_KEY}
    try:
        resp = requests.post(
            FUSED_OUTPUT_URL, json=payload, headers=headers, timeout=2.0, verify=VERIFY_SSL
        )
        resp.raise_for_status()
        print(
            f"[Push OK] room={room.name} ({room.room_id}) count={payload['count']} "
            f"positions={positions} status={resp.status_code}"
        )
    except requests.exceptions.RequestException as exc:
        print(f"[Push Error] Failed to POST to {FUSED_OUTPUT_URL}: {exc}")


def process_cluster_telemetry(payload: Dict[str, Any]):
    """
    Processes the JSON stored in `cluster_telemetry.payload` by telemetry.mjs.
    """
    if not payload.get("awake", False):
        return

    cid = str(payload.get("cluster_id", ""))
    if not cid:
        return

    cluster = clusters.get(cid) or sync_cluster_from_sqlite(cid)
    if not cluster:
        print(f"[Warning] Cluster '{cid}' not found in SQLite. Skipping packet.")
        return

    active_room = rooms[cluster.room_id]
    readings = payload.get("readings", {})

    # Flatten thermal object from telemetry.mjs -> 768-element list
    thermal_obj = readings.get("thermal")
    if isinstance(thermal_obj, dict) and "values" in thermal_obj:
        readings["thermal"] = thermal_obj["values"]

    # Normalize mmWave range_m -> range if needed by ml_fusion.py
    mmwave_obj = readings.get("mmwave")
    if isinstance(mmwave_obj, dict) and "range_m" in mmwave_obj and "range" not in mmwave_obj:
        mmwave_obj["range"] = mmwave_obj["range_m"]

    # Expose thermal, mmwave, and husky at the top level for ml_fusion.py
    payload["readings"] = readings
    payload.update(readings)

    cluster.update_telemetry(payload)

    with torch.no_grad():
        ml_results = ml_update_room_state(active_room, model)

    push_fused_telemetry(active_room, ml_results, data_source="physical")


def poll_sqlite_telemetry():
    """
    Tails new rows from the backend's `cluster_telemetry` SQLite table.
    """
    db_uri = get_db_uri()
    print(f"[Adapter] Watching `cluster_telemetry` in {os.path.abspath(DB_PATH)}...")

    last_id = 0
    try:
        with sqlite3.connect(db_uri, uri=True, timeout=2.0) as conn:
            row = conn.execute("SELECT COALESCE(MAX(id), 0) FROM cluster_telemetry").fetchone()
            last_id = row[0] if row else 0
            print(f"[Adapter] Starting from cluster_telemetry.id={last_id}")
    except sqlite3.Error as exc:
        print(f"[DB Init Warning] {exc}")

    while True:
        try:
            with sqlite3.connect(db_uri, uri=True, timeout=2.0) as conn:
                rows = conn.execute(
                    """
                    SELECT id, awake, payload
                    FROM cluster_telemetry
                    WHERE id > ?
                    ORDER BY id ASC
                    LIMIT 50
                    """,
                    (last_id,),
                ).fetchall()

            for row_id, awake, payload_str in rows:
                last_id = row_id
                if not awake:
                    continue
                payload = json.loads(payload_str)
                process_cluster_telemetry(payload)

        except sqlite3.Error as exc:
            print(f"[DB Poll Error] {exc}")
        except Exception as exc:
            print(f"[Adapter Error] {exc}")

        time.sleep(POLL_INTERVAL_SEC)


if __name__ == "__main__":
    poll_sqlite_telemetry()