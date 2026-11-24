"""
Create/reuse the configured account/building, set building dimensions, then
create/update the two rooms and six clusters. All normal overrides live in
settings.py; no terminal export commands are required.
"""
from __future__ import annotations

import math
import requests

import settings
from common import (
    active_server_url, building_dimensions, get_session_info, load_json, login,
    require_http, room_geometry_from_capture, save_json, server_xy_from_isaac,
    server_yaw_from_isaac_world_vector, setup_initial_account,
)

BASE = active_server_url()


def ensure_session():
    info = get_session_info(BASE)
    if info.get("setup_required"):
        if settings.ACCOUNT_PASSWORD == "CHANGE_ME_12_CHARS":
            raise RuntimeError("Edit ACCOUNT_PASSWORD in settings.py before first setup.")
        print("Server is fresh -> creating first account + building...")
        return setup_initial_account(BASE)
    print("Server already initialized -> logging in...")
    try:
        return login(BASE)
    except Exception as exc:
        raise RuntimeError(
            "Login failed. If this is an existing REMOTE server and this account does not exist, "
            "copy 01B_create_account_building_direct_db.py to that server and run it there once.\n"
            f"Original error: {exc}"
        ) from exc


def get_buildings(session):
    return require_http(session.get(BASE+"/api/buildings", timeout=settings.HTTP_TIMEOUT_S), (200,), "GET /api/buildings")["buildings"]


def get_rooms(session, building_id):
    body = require_http(session.get(BASE+"/api/rooms", params={"building_id": building_id}, timeout=settings.HTTP_TIMEOUT_S), (200,), "GET /api/rooms")
    return body.get("rooms", [])


def get_clusters(session, building_id):
    body = require_http(session.get(BASE+"/api/clusters", params={"building_id": building_id}, timeout=settings.HTTP_TIMEOUT_S), (200,), "GET /api/clusters")
    return body.get("clusters", [])


def transformed_sensor(sensor):
    override = settings.SENSOR_OVERRIDES.get(sensor["cluster_id"], {}).get(sensor["type"]) if hasattr(settings, "SENSOR_OVERRIDES") else None
    world = list(override.get("world_xyz")) if override else list(sensor["world_xyz"])
    fwd = list(sensor.get("forward_world", [0,1,0]))
    sx, sy = server_xy_from_isaac(world[0], world[1])
    if override and "yaw_deg" in override:
        yaw = float(override["yaw_deg"])
        if settings.SWAP_SERVER_XY:
            # convert a supplied Isaac yaw using a direction vector
            rad = math.radians(yaw)
            yaw = server_yaw_from_isaac_world_vector(math.sin(rad), math.cos(rad))
    else:
        yaw = server_yaw_from_isaac_world_vector(fwd[0], fwd[1])
    pitch = float(override.get("pitch_deg", sensor.get("pitch_deg", 0.0))) if override else float(sensor.get("pitch_deg",0.0))
    return {
        "type": sensor["type"],
        "x": round(sx, 6),
        "y": round(sy, 6),
        "z": round(float(world[2]), 6),
        "pitch": pitch % 360.0,
        "rotation": yaw % 360.0,
    }


def assign_cluster_room(cluster, rooms):
    forced = settings.CLUSTER_ROOM_OVERRIDES.get(cluster["cluster_id"])
    if forced:
        return forced
    cx, cy, _ = cluster["world_xyz"]
    return min(
        rooms.values(),
        key=lambda r: (cx-r["isaac_center_world_m"][0])**2 + (cy-r["isaac_center_world_m"][1])**2,
    )["room_key"]


def main():
    capture = load_json(settings.SCENE_GEOMETRY_JSON)
    if not capture:
        raise FileNotFoundError(
            f"Missing {settings.SCENE_GEOMETRY_JSON}. Run 00_capture_scene_geometry.py inside Isaac first."
        )
    rooms = room_geometry_from_capture(capture)
    bdim = building_dimensions(rooms)
    print("="*88)
    print("CLASSROOM SERVER SETUP")
    print("Server:", BASE, "mode=", settings.SERVER_MODE)
    print("Building center convention: Isaac world (0,0,0)")
    print("Swap server X/Y:", settings.SWAP_SERVER_XY)
    print("Building dimensions:", round(bdim["width"],4), "x", round(bdim["length"],4), "m")
    if abs(bdim["bounds_center"][0]) > 0.5 or abs(bdim["bounds_center"][1]) > 0.5:
        print("WARNING: captured room footprint is not centered near server (0,0):", bdim["bounds_center"])
    print("="*88)

    session = ensure_session()
    buildings = get_buildings(session)
    building = next((b for b in buildings if b["name"] == settings.BUILDING_NAME), None)
    if not building:
        raise RuntimeError(
            f"Account exists but building {settings.BUILDING_NAME!r} does not. The current API cannot create an additional building. "
            "For a remote existing server, run 01B_create_account_building_direct_db.py on that server."
        )
    building_id = building["id"]

    body = require_http(
        session.patch(BASE+f"/api/buildings/{building_id}", json={"name": settings.BUILDING_NAME, "width": bdim["width"], "length": bdim["length"]}, timeout=settings.HTTP_TIMEOUT_S),
        (200,), "PATCH building"
    )
    print("[building]", body.get("building", body))

    existing_rooms = {r["name"]: r for r in get_rooms(session, building_id)}
    room_state = {}
    for key, r in rooms.items():
        payload = {
            "building_id": building_id,
            "name": r["name"],
            "capacity": r["capacity"],
            "restricted": r["restricted"],
            "x": r["server_x"], "y": r["server_y"],
            "width": r["width"], "length": r["length"], "height": r["height"],
        }
        if r["name"] in existing_rooms:
            rid = existing_rooms[r["name"]]["id"]
            patch = dict(payload); patch.pop("building_id")
            require_http(session.patch(BASE+f"/api/rooms/{rid}", json=patch, timeout=settings.HTTP_TIMEOUT_S), (200,), f"PATCH room {r['name']}")
            print("[room updated]", r["name"], rid, payload)
        else:
            body = require_http(session.post(BASE+"/api/rooms", json=payload, timeout=settings.HTTP_TIMEOUT_S), (201,), f"POST room {r['name']}")
            rid = body["room"]["id"]
            print("[room created]", r["name"], rid, payload)
        room_state[key] = {**r, "id": rid}

    existing_clusters = {c["cluster_identifier"]: c for c in get_clusters(session, building_id)}
    cluster_state = {}
    for cluster in capture.get("clusters", []):
        cid = cluster["cluster_id"]
        room_key = assign_cluster_room(cluster, rooms)
        room_id = room_state[room_key]["id"]
        sensors = []
        for s in cluster["sensors"]:
            sensors.append(transformed_sensor({**s, "cluster_id": cid}))
        payload = {"room_id": room_id, "sensors": sensors}
        if cid in existing_clusters:
            server_cluster = existing_clusters[cid]
            updated = require_http(session.patch(BASE+f"/api/clusters/{server_cluster['id']}", json=payload, timeout=settings.HTTP_TIMEOUT_S), (200,), f"PATCH cluster {cid}")
            credential = cid  # current backend authenticates x-cluster-key by identifier
            print("[cluster updated]", cid, "room=", room_key)
        else:
            created = require_http(session.post(BASE+"/api/clusters", json={"cluster_identifier": cid, **payload}, timeout=settings.HTTP_TIMEOUT_S), (201,), f"POST cluster {cid}")
            server_cluster = created
            credential = created.get("credential")
            print("[cluster created]", cid, "room=", room_key)
        cluster_state[cid] = {
            "id": server_cluster["id"],
            "cluster_identifier": cid,
            "room_key": room_key,
            "room_id": room_id,
            "credential_returned": credential,
            "telemetry_key": cid,
            "sensors": sensors,
        }

    state = {
        "server_url": BASE,
        "server_mode": settings.SERVER_MODE,
        "account_email": settings.ACCOUNT_EMAIL,
        "building": {"id": building_id, "name": settings.BUILDING_NAME, "width": bdim["width"], "length": bdim["length"]},
        "coordinate_mapping": {
            "building_origin": [0,0,0],
            "swap_server_xy": settings.SWAP_SERVER_XY,
            "sensors": "world coordinates",
        },
        "rooms": room_state,
        "clusters": cluster_state,
    }
    save_json(settings.SERVER_STATE_JSON, state)
    print("="*88)
    print("SETUP COMPLETE")
    print("State:", settings.SERVER_STATE_JSON)
    print("Rooms:", len(room_state), "Clusters:", len(cluster_state))
    print("Official website:", BASE)
    print("="*88)

if __name__ == "__main__": main()
