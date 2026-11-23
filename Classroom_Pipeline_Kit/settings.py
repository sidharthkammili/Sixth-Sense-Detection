"""
EDIT THIS FILE. Normal use should not require terminal environment variables.

The defaults match the classroom workflow discussed in this project:
- building origin is Isaac world (0,0,0)
- server X/Y may be swapped from Isaac X/Y
- room geometry is captured from NavMeshVolume and NavMeshVolume_01
- NavMeshVolume_02 is the actual walkable navmesh and is never used as a room measurement
- sensor positions are Isaac WORLD coordinates, transformed only by the X/Y mapping
"""
from pathlib import Path

KIT_DIR = Path(__file__).resolve().parent

# ---------------------------------------------------------------------------
# REPOSITORY / SERVER SELECTION
# ---------------------------------------------------------------------------
# Put this folder directly inside Sixth-Sense-Detection. If you place it
# elsewhere, set REPO_ROOT_OVERRIDE to the full repository path.
REPO_ROOT_OVERRIDE = None

# "local" -> server running on this PC from this repository
# "remote" -> another PC running the same Sixth Sense backend
SERVER_MODE = "local"
LOCAL_SERVER_URL = "http://127.0.0.1:8080"
REMOTE_SERVER_URL = "http://10.245.108.71:8080"

# app_2.py is a separate raw-sensor diagnostics website.
APP2_URL = "http://127.0.0.1:8001"
SEND_TO_APP2 = True

# ---------------------------------------------------------------------------
# NEW ACCOUNT / BUILDING
# ---------------------------------------------------------------------------
ACCOUNT_NAME = "AbelA"
ACCOUNT_EMAIL = "classroomnew@email.com"
# Use at least 12 characters. Do not commit a real production password.
ACCOUNT_PASSWORD = "passpasspass"
BUILDING_NAME = "class_sim_0"


# BUILDING_ID_OVERRIDE = ""

# If None, 01_setup_workspace.py calculates the building footprint from the
# two captured room rectangles. Set explicit meter values to override.
BUILDING_WIDTH_M_OVERRIDE = 24.0
BUILDING_LENGTH_M_OVERRIDE = 12.0
BUILDING_MARGIN_M = 0.25

# ---------------------------------------------------------------------------
# COORDINATE CONVENTION
# ---------------------------------------------------------------------------
# Isaac building center is world (0,0,0).
BUILDING_WORLD_ORIGIN = (0.0, 0.0, 0.0)

# Your requested server boundary mapping:
#   server X = Isaac world Y
#   server Y = Isaac world X
SWAP_SERVER_XY = True

# Keep physical room width/length as captured unless you explicitly want a
# full 90-degree footprint rotation too.
SWAP_ROOM_DIMENSIONS_WITH_XY = False

# Sensor coordinates are WORLD meters. They are NOT room-relative.
SENSORS_USE_WORLD_COORDINATES = True

# Backend overlap tolerance installed by 00_apply_backend_fixes.py.
ROOM_OVERLAP_TOLERANCE_M = 0.25

# ---------------------------------------------------------------------------
# ISAAC SCENE GEOMETRY CAPTURE
# ---------------------------------------------------------------------------
SCENE_USD = r"D:/Capstone/Classroom.usda"
DATASET_DIR = r"D:/Capstone/MLDataset_Classroom/raw"
SCENE_GEOMETRY_JSON = KIT_DIR / "scene_geometry.json"
SERVER_STATE_JSON = KIT_DIR / "server_state.json"

ROOM_MEASUREMENTS = [
    {
        "room_key": "Classroom_A",
        "server_name": "Classroom_A",
        "measurement_prim": "/World/NavMesh/NavMeshVolume",
        "restricted": False,
        "capacity": 30,
    },
    {
        "room_key": "Classroom_B_Restricted",
        "server_name": "Classroom_B_Restricted",
        "measurement_prim": "/World/NavMesh/NavMeshVolume_01",
        "restricted": True,
        "capacity": 30,
    },
]

# This is the REAL walkable NavMesh. Capture/setup scripts only report it and
# never use it to resize the rooms.
ACTUAL_NAVMESH_PRIM = "/World/NavMesh/NavMeshVolume_02"

# Optional manual room overrides. None means use 00_capture_scene_geometry.py.
# center_world_m: (x,y,z), size_m: (width_x,length_y,height_z)
ROOM_OVERRIDES = {
    "Classroom_A": {
        "center_world_m": None,
        "size_m": None,
    },
    "Classroom_B_Restricted": {
        "center_world_m": None,
        "size_m": None,
    },
}

# ---------------------------------------------------------------------------
# SENSOR / CLUSTER DISCOVERY
# ---------------------------------------------------------------------------
SENSORS_ROOT = "/World/Sensors"
CLUSTER_PREFIX = "CLASSROOM_NODE_"
EXPECTED_CLUSTER_COUNT = 6

# Set a room key to force a cluster to that room. None = nearest captured room.
CLUSTER_ROOM_OVERRIDES = {
    "CLASSROOM_NODE_01": None,
    "CLASSROOM_NODE_02": None,
    "CLASSROOM_NODE_03": None,
    "CLASSROOM_NODE_04": None,
    "CLASSROOM_NODE_05": None,
    "CLASSROOM_NODE_06": None,
}

# Optional sensor pose overrides by cluster and type. Values are Isaac WORLD
# coordinates BEFORE the optional server X/Y swap.
# Example:
# SENSOR_OVERRIDES["CLASSROOM_NODE_01"]["mmwave"] = {
#     "world_xyz": (1.0, 2.0, 2.6), "yaw_deg": 180.0, "pitch_deg": 0.0
# }
SENSOR_OVERRIDES = {}

# ---------------------------------------------------------------------------
# EXPORTER
# ---------------------------------------------------------------------------
EXPORT_RATE_HZ = 10.0
EPISODE_SECONDS = 60.0
PEOPLE_Z_WORLD_M = 0.0
PEOPLE_ROOM_MARGIN_M = 0.75
MIN_WALK_SPEED_MPS = 0.75
MAX_WALK_SPEED_MPS = 1.20
RANDOM_SEED = 20261123

# Random exporter assignment: 2 people in A, 1 in restricted room.
RANDOM_EXPORT_ROOM_ASSIGNMENTS = [
    "Classroom_A",
    "Classroom_A",
    "Classroom_B_Restricted",
]

# First-room exporter: all three stay inside the first room.
FIRST_ROOM_EXPORT_ROOM = "Classroom_A"

# ---------------------------------------------------------------------------
# STREAMER
# ---------------------------------------------------------------------------
SEND_EVERY_N_FRAMES = 2       # 10 Hz export -> ~5 POST/s per cluster
REPLAY_CURRENT_EPISODE = False
HTTP_TIMEOUT_S = 5.0
