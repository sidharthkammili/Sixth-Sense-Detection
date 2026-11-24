"""
01_setup_isaac_server.py

Creates / discovers the server-side objects needed by the Isaac Sim hospital:

1. Logs in through POST /api/login. Create the first user/building once
   through the browser at http://127.0.0.1:8080 before running this script.
2. Gets the building ID:
   - BUILDING_ID_OVERRIDE, if supplied, OR
   - the local sixth-sense.sqlite database when the backend is on this PC.
3. Reads the newest Isaac Sim hospital JSONL episode.
4. Converts room placement/sizes into BUILDING-relative ratios.
5. Converts sensor positions into ROOM-relative x/y/z ratios.
6. Creates rooms through POST /api/rooms.
7. Creates one cluster per simulated cluster through POST /api/clusters.
   Sensors are included in the cluster request.
8. Saves building ID, room IDs, cluster IDs/keys, and login metadata to:
       sixthsense_isaac_state.json

IMPORTANT:
- Edit USER_* and BUILDING_NAME below.
- Password is NEVER written to the state JSON.
- Start the backend first:
      npm run build
      npm run start
- Install requests:
      python -m pip install requests
"""

from __future__ import annotations

from pathlib import Path
import glob
import json
import os
import sqlite3

from SixthSense_fixed import (
    BACKEND_URL,
    ClusterConfig,
    RoomConfig,
    SensorConfig,
    create_cluster,
    create_room,
    login,
    save_state,
)


# ============================================================================
# EDIT THESE
# ============================================================================

USER_NAME = "AbelA"
USER_EMAIL = "abelasteway@gmail.com"
USER_PASSWORD = "passpasspass"
BUILDING_NAME = "Sim Building"

# If you already know the building UUID, put it here.
# Otherwise leave blank and this script will read the local SQLite DB.
BUILDING_ID_OVERRIDE = ""

# Your Isaac exporter output directory.
ISAAC_DATASET_DIR = r"D:/Capstone/MLDataset_Hospital/raw"

# Saved state used later by 02_stream_isaac_telemetry.py
STATE_PATH = Path(__file__).with_name(
    "sixthsense_isaac_state.json"
)

# Existing server layout in your uploaded CreateClient.py:
# python_client/... -> repo root -> data/sixth-sense.sqlite
SERVER_REPO_ROOT = (
    Path(__file__).resolve().parent.parent
)

DATABASE_PATH = (
    SERVER_REPO_ROOT
    / "data"
    / "sixth-sense.sqlite"
)

# Metadata required by RoomConfig.
DEFAULT_ROOM_CAPACITY = 50
DEFAULT_ROOM_RESTRICTED = False

# Your request says room and sensor locations should be ratios.
#
# When True, sensor ratios are constrained to 0..1.
# Leave False when you want the exact ratio derived from the Isaac exporter.
# Some existing sensor guides can be slightly outside the logical room
# rectangle, which can naturally produce a negative / >1 ratio.
CLAMP_SENSOR_RATIOS = False


# ============================================================================
# HELPERS
# ============================================================================

def clamp01(value: float) -> float:
    return max(
        0.0,
        min(
            1.0,
            float(value),
        ),
    )


def ratio(
    numerator: float,
    denominator: float,
) -> float:
    if abs(float(denominator)) < 1e-12:
        raise ValueError(
            "Cannot form ratio with zero denominator"
        )

    value = (
        float(numerator)
        / float(denominator)
    )

    if CLAMP_SENSOR_RATIOS:
        return clamp01(value)

    return value


def newest_episode_file() -> Path:
    pattern = os.path.join(
        ISAAC_DATASET_DIR,
        "sim_episode_*.jsonl",
    )

    files = glob.glob(pattern)

    if not files:
        raise FileNotFoundError(
            "No sim_episode_*.jsonl found in "
            + ISAAC_DATASET_DIR
        )

    # Modification time is intentional. Campaigns can restart at episode 001
    # while older higher-numbered episodes still exist.
    return Path(
        max(
            files,
            key=os.path.getmtime,
        )
    )


def load_environment_from_episode(
    path: Path,
) -> tuple[dict, dict]:
    """
    Returns:
      rooms_by_name
      clusters_by_sim_id

    We only need the first row that exposes each room/cluster because geometry
    metadata is repeated throughout the episode.
    """
    rooms = {}
    clusters = {}

    with path.open(
        "r",
        encoding="utf-8",
    ) as handle:
        for line in handle:
            if not line.strip():
                continue

            row = json.loads(line)

            room = row.get(
                "room",
                {},
            )

            room_name = room.get(
                "room_id"
            )

            if room_name:
                rooms.setdefault(
                    room_name,
                    {
                        "name": room_name,
                        "origin_world_x": float(
                            room["origin_world_x"]
                        ),
                        "origin_world_y": float(
                            room["origin_world_y"]
                        ),
                        "width_x": float(
                            room["width_x"]
                        ),
                        "length_y": float(
                            room["length_y"]
                        ),
                        "height_z": float(
                            room["height_z"]
                        ),
                    },
                )

            for cluster in row.get(
                "clusters",
                [],
            ):
                sim_id = cluster.get(
                    "cluster_id"
                )

                if sim_id and sim_id not in clusters:
                    clusters[sim_id] = cluster

    if not rooms:
        raise RuntimeError(
            "Episode did not contain room metadata."
        )

    if not clusters:
        raise RuntimeError(
            "Episode did not contain cluster metadata."
        )

    return rooms, clusters


def building_bounds(
    rooms: dict,
) -> dict:
    min_x = min(
        room["origin_world_x"]
        for room in rooms.values()
    )

    min_y = min(
        room["origin_world_y"]
        for room in rooms.values()
    )

    max_x = max(
        room["origin_world_x"]
        + room["width_x"]
        for room in rooms.values()
    )

    max_y = max(
        room["origin_world_y"]
        + room["length_y"]
        for room in rooms.values()
    )

    return {
        "min_x": min_x,
        "min_y": min_y,
        "width": max_x - min_x,
        "height": max_y - min_y,
    }


def get_building_id_from_local_db(
    email: str,
) -> str:
    if not DATABASE_PATH.exists():
        raise FileNotFoundError(
            "Could not find the local backend database:\n"
            f"  {DATABASE_PATH}\n\n"
            "Set BUILDING_ID_OVERRIDE manually if the backend "
            "database is not on this machine."
        )

    connection = sqlite3.connect(
        DATABASE_PATH
    )

    try:
        row = connection.execute(
            """
            SELECT ub.building_id
            FROM users u
            JOIN user_buildings ub
              ON ub.user_id = u.id
            WHERE lower(u.email) = lower(?)
            ORDER BY
              CASE WHEN ub.role = 'owner'
                   THEN 0 ELSE 1 END
            LIMIT 1
            """,
            (email,),
        ).fetchone()

    finally:
        connection.close()

    if not row:
        raise RuntimeError(
            "No building found for user "
            f"{email!r} in {DATABASE_PATH}"
        )

    return str(row[0])


def extract_created_id(
    body: dict,
    object_name: str,
) -> str | None:
    """
    Handles common response forms:
      {"room": {"id": "..."}}
      {"cluster": {"id": "..."}}
      {"id": "..."}
    """
    nested = body.get(
        object_name
    )

    if isinstance(nested, dict):
        value = nested.get("id")
        if value is not None:
            return str(value)

    value = body.get("id")

    if value is not None:
        return str(value)

    return None


def server_cluster_identifier(
    sim_cluster_id: str,
) -> str:
    """
    HOSPITAL_NODE_01 -> ESP32_NODE_01

    This keeps simulation telemetry compatible with the same backend identity
    format as the physical ESP32.
    """
    if sim_cluster_id.startswith(
        "HOSPITAL_NODE_"
    ):
        suffix = sim_cluster_id.split(
            "HOSPITAL_NODE_",
            1,
        )[1]

        return (
            "ESP32_NODE_"
            + suffix
        )

    return sim_cluster_id


def sensor_configs_from_cluster(
    cluster: dict,
    room: dict,
) -> list[SensorConfig]:
    configs = []

    poses = cluster.get(
        "sensor_poses",
        {},
    )

    for sensor_type in (
        "thermal",
        "mmwave",
        "husky",
    ):
        pose = poses.get(
            sensor_type
        )

        if not isinstance(
            pose,
            dict,
        ):
            print(
                f"WARNING: {cluster.get('cluster_id')} "
                f"has no {sensor_type} sensor pose."
            )
            continue

        x_ratio = ratio(
            pose["x_offset"],
            room["width_x"],
        )

        y_ratio = ratio(
            pose["y_offset"],
            room["length_y"],
        )

        z_ratio = ratio(
            pose["z_offset"],
            room["height_z"],
        )

        if not CLAMP_SENSOR_RATIOS:
            if not (
                0.0 <= x_ratio <= 1.0
                and 0.0 <= y_ratio <= 1.0
                and 0.0 <= z_ratio <= 1.0
            ):
                print(
                    "NOTE: sensor lies outside logical "
                    "0..1 room ratio bounds:",
                    cluster.get(
                        "cluster_id"
                    ),
                    sensor_type,
                    (
                        round(x_ratio, 4),
                        round(y_ratio, 4),
                        round(z_ratio, 4),
                    ),
                )

        configs.append(
            SensorConfig(
                type=sensor_type,
                x=round(
                    x_ratio,
                    6,
                ),
                y=round(
                    y_ratio,
                    6,
                ),
                z=round(
                    z_ratio,
                    6,
                ),
                pitch=float(
                    pose.get(
                        "pitch_deg",
                        0.0,
                    )
                ),
                rotation=float(
                    pose.get(
                        "yaw_deg",
                        0.0,
                    )
                ),
            )
        )

    return configs


# ============================================================================
# MAIN
# ============================================================================

def main():
    print("=" * 72)
    print("SIXTH SENSE / ISAAC SERVER SETUP")
    print("Backend:", BACKEND_URL)
    print("=" * 72)

    # 1. Login directly.
    #
    # The running backend currently returns 404 for GET /api/session,
    # even though the source session router contains that handler.
    # Do not depend on /api/session here. The server startup message instructs
    # you to create the first client account in the browser, so this script
    # assumes that account/building already exists and logs in through the
    # known POST /api/login route.
    print("Logging in through POST /api/login...")

    try:
        session = login(
            USER_EMAIL,
            USER_PASSWORD,
        )
    except Exception as exc:
        raise RuntimeError(
            "Login failed. First open http://127.0.0.1:8080 in your browser "
            "and create the first client account/building, then make sure "
            "USER_EMAIL and USER_PASSWORD in this script match that account.\n"
            f"Original error: {exc}"
        ) from exc

    print("Login successful.")

    # 2. Building ID
    if BUILDING_ID_OVERRIDE.strip():
        building_id = (
            BUILDING_ID_OVERRIDE.strip()
        )
    else:
        building_id = (
            get_building_id_from_local_db(
                USER_EMAIL
            )
        )

    print(
        "Building ID:",
        building_id,
    )

    # 3. Discover Isaac geometry.
    episode_path = newest_episode_file()

    print(
        "Reading Isaac geometry from:",
        episode_path,
    )

    rooms, clusters = (
        load_environment_from_episode(
            episode_path
        )
    )

    bounds = building_bounds(
        rooms
    )

    print(
        "Building bounds:",
        bounds,
    )

    # 4. Create rooms.
    room_state = {}

    for room_name in sorted(
        rooms
    ):
        room = rooms[
            room_name
        ]

        config = RoomConfig(
            building_id=building_id,
            name=room_name,

            # Room x/y position as ratio of building dimensions.
            x=round(
                (
                    room["origin_world_x"]
                    - bounds["min_x"]
                )
                / bounds["width"],
                6,
            ),

            y=round(
                (
                    room["origin_world_y"]
                    - bounds["min_y"]
                )
                / bounds["height"],
                6,
            ),

            # Room width/height as ratio of building dimensions.
            width=round(
                room["width_x"]
                / bounds["width"],
                6,
            ),

            height=round(
                room["length_y"]
                / bounds["height"],
                6,
            ),

            capacity=DEFAULT_ROOM_CAPACITY,
            restricted=DEFAULT_ROOM_RESTRICTED,
        )

        print()
        print(
            "Creating room:",
            room_name,
        )
        print(
            "Room ratio:",
            {
                "x": config.x,
                "y": config.y,
                "width": config.width,
                "height": config.height,
            },
        )

        status, body = create_room(
            session,
            config,
        )

        print(
            "Status:",
            status,
        )
        print(
            "Response:",
            body,
        )

        if status != 201:
            raise RuntimeError(
                f"Room {room_name} was not created. "
                f"Expected HTTP 201, received {status}."
            )

        room_id = extract_created_id(
            body,
            "room",
        )

        if not room_id:
            raise RuntimeError(
                "Room creation returned 201 but "
                "no room ID could be found.\n"
                f"Response: {body}"
            )

        room_state[
            room_name
        ] = {
            "id": room_id,
            "config": {
                "x": config.x,
                "y": config.y,
                "width": config.width,
                "height": config.height,
                "capacity": config.capacity,
                "restricted": config.restricted,
            },
            "isaac": room,
        }

    # 5. Create clusters + their 3 sensors.
    cluster_state = {}

    for sim_cluster_id in sorted(
        clusters
    ):
        cluster = clusters[
            sim_cluster_id
        ]

        isaac_room_name = (
            cluster["room_id"]
        )

        if isaac_room_name not in room_state:
            raise RuntimeError(
                f"Cluster {sim_cluster_id} refers to "
                f"unknown room {isaac_room_name!r}"
            )

        server_room_id = (
            room_state[
                isaac_room_name
            ]["id"]
        )

        server_identifier = (
            server_cluster_identifier(
                sim_cluster_id
            )
        )

        sensors = (
            sensor_configs_from_cluster(
                cluster,
                rooms[
                    isaac_room_name
                ],
            )
        )

        cluster_config = ClusterConfig(
            cluster_identifier=server_identifier,
            room_id=server_room_id,
            sensors=sensors,
        )

        print()
        print(
            "Creating cluster:",
            sim_cluster_id,
            "->",
            server_identifier,
        )

        print(
            "Sensors:",
            [
                {
                    "type": s.type,
                    "x": s.x,
                    "y": s.y,
                    "z": s.z,
                    "pitch": s.pitch,
                    "rotation": s.rotation,
                }
                for s in sensors
            ],
        )

        status, body = create_cluster(
            session,
            cluster_config,
        )

        print(
            "Status:",
            status,
        )
        print(
            "Response:",
            body,
        )

        if status != 201:
            raise RuntimeError(
                f"Cluster {server_identifier} was not created. "
                f"Expected HTTP 201, received {status}."
            )

        server_cluster_id = (
            extract_created_id(
                body,
                "cluster",
            )
        )

        # Your requested authentication scheme:
        # x-cluster-key == cluster identifier.
        #
        # If your create_cluster route returns an explicit secret/key,
        # prefer it automatically.
        possible_cluster_obj = (
            body.get("cluster")
            if isinstance(
                body.get("cluster"),
                dict,
            )
            else {}
        )

        cluster_key = (
            possible_cluster_obj.get(
                "key"
            )
            or possible_cluster_obj.get(
                "cluster_key"
            )
            or possible_cluster_obj.get(
                "secret"
            )
            or body.get(
                "key"
            )
            or body.get(
                "cluster_key"
            )
            or server_identifier
        )

        cluster_state[
            sim_cluster_id
        ] = {
            "server_cluster_id":
                server_cluster_id,
            "cluster_identifier":
                server_identifier,
            "cluster_key":
                str(cluster_key),
            "room_name":
                isaac_room_name,
            "room_id":
                server_room_id,
            "sensors": [
                {
                    "type": s.type,
                    "x": s.x,
                    "y": s.y,
                    "z": s.z,
                    "pitch": s.pitch,
                    "rotation": s.rotation,
                }
                for s in sensors
            ],
        }

    # 6. Save IDs/config for telemetry sender.
    state = {
        "backend_url":
            BACKEND_URL,

        "login": {
            "email":
                USER_EMAIL,

            # Never save the password.
            "user_name":
                USER_NAME,
        },

        "building": {
            "id":
                building_id,
            "name":
                BUILDING_NAME,
            "bounds":
                bounds,
        },

        "rooms":
            room_state,

        "clusters":
            cluster_state,

        "source_episode":
            str(episode_path),
    }

    save_state(
        STATE_PATH,
        state,
    )

    print()
    print("=" * 72)
    print("SETUP COMPLETE")
    print("Saved:", STATE_PATH)
    print(
        "Rooms created:",
        len(room_state),
    )
    print(
        "Clusters created:",
        len(cluster_state),
    )
    print("=" * 72)


if __name__ == "__main__":
    main()
