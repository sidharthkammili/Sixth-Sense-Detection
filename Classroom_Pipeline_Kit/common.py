from __future__ import annotations

from pathlib import Path
import importlib.util
import json
import math
import os
import sys

import requests

import settings


def repo_root() -> Path:
    if settings.REPO_ROOT_OVERRIDE:
        return Path(settings.REPO_ROOT_OVERRIDE).expanduser().resolve()
    candidate = Path(__file__).resolve().parent.parent
    if (candidate / "backend").exists() and (candidate / "package.json").exists():
        return candidate
    raise FileNotFoundError(
        "Could not locate Sixth-Sense-Detection repository. Put Classroom_Pipeline_Kit "
        "inside the repo root or set REPO_ROOT_OVERRIDE in settings.py."
    )


def active_server_url() -> str:
    mode = settings.SERVER_MODE.strip().lower()
    if mode == "local":
        return settings.LOCAL_SERVER_URL.rstrip("/")
    if mode == "remote":
        return settings.REMOTE_SERVER_URL.rstrip("/")
    raise ValueError("SERVER_MODE must be 'local' or 'remote'.")


def load_json(path: Path, default=None):
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def save_json(path: Path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2), encoding="utf-8")


def require_http(response: requests.Response, allowed, label: str):
    if response.status_code in allowed:
        try:
            return response.json()
        except Exception:
            return {"text": response.text}
    try:
        body = response.json()
    except Exception:
        body = {"text": response.text}
    raise RuntimeError(
        f"{label} failed: HTTP {response.status_code} {response.reason}\nResponse: {body}"
    )


def get_session_info(base_url: str):
    response = requests.get(base_url + "/api/session", timeout=settings.HTTP_TIMEOUT_S)
    return require_http(response, (200,), "GET /api/session")


def login(base_url: str) -> requests.Session:
    session = requests.Session()
    response = session.post(
        base_url + "/api/login",
        json={
            "email": settings.ACCOUNT_EMAIL.strip().lower(),
            "password": settings.ACCOUNT_PASSWORD,
        },
        timeout=settings.HTTP_TIMEOUT_S,
    )
    body = require_http(response, (200,), "POST /api/login")
    csrf = body.get("csrf")
    if not csrf:
        raise RuntimeError("Login response did not include csrf.")
    session.headers.update({"X-CSRF-Token": csrf})
    return session


def setup_initial_account(base_url: str) -> requests.Session:
    session = requests.Session()
    response = session.post(
        base_url + "/api/setup",
        json={
            "name": settings.ACCOUNT_NAME,
            "email": settings.ACCOUNT_EMAIL.strip().lower(),
            "password": settings.ACCOUNT_PASSWORD,
            "building_name": settings.BUILDING_NAME,
        },
        timeout=settings.HTTP_TIMEOUT_S,
    )
    body = require_http(response, (201,), "POST /api/setup")
    csrf = body.get("csrf")
    if not csrf:
        raise RuntimeError("Setup response did not include csrf.")
    session.headers.update({"X-CSRF-Token": csrf})
    return session


def normalize_deg(value) -> float:
    return float(value) % 360.0


def server_xy_from_isaac(x: float, y: float):
    if settings.SWAP_SERVER_XY:
        return float(y), float(x)
    return float(x), float(y)


def server_yaw_from_isaac_world_vector(vx: float, vy: float) -> float:
    sx, sy = server_xy_from_isaac(vx, vy)
    # Server/frontend convention: 0=up(+Y), 90=right(+X), clockwise.
    return normalize_deg(math.degrees(math.atan2(sx, sy)))


def room_geometry_from_capture(capture: dict):
    rooms = {}
    captured = {r["room_key"]: r for r in capture.get("rooms", [])}
    for spec in settings.ROOM_MEASUREMENTS:
        key = spec["room_key"]
        row = dict(captured.get(key) or {})
        if not row:
            raise RuntimeError(f"Room {key} missing from scene_geometry.json")
        override = settings.ROOM_OVERRIDES.get(key, {})
        center = override.get("center_world_m") or row["center_world_m"]
        size = override.get("size_m") or row["size_m"]
        ix, iy, iz = map(float, center)
        width, length, height = map(float, size)
        sx, sy = server_xy_from_isaac(ix, iy)
        if settings.SWAP_SERVER_XY and settings.SWAP_ROOM_DIMENSIONS_WITH_XY:
            width, length = length, width
        rooms[key] = {
            "room_key": key,
            "name": spec["server_name"],
            "restricted": bool(spec["restricted"]),
            "capacity": int(spec["capacity"]),
            "isaac_center_world_m": [ix, iy, iz],
            "server_x": sx,
            "server_y": sy,
            "width": width,
            "length": length,
            "height": height,
            "measurement_prim": spec["measurement_prim"],
        }
    return rooms


def building_dimensions(rooms: dict):
    min_x = min(r["server_x"] - r["width"] / 2 for r in rooms.values())
    max_x = max(r["server_x"] + r["width"] / 2 for r in rooms.values())
    min_y = min(r["server_y"] - r["length"] / 2 for r in rooms.values())
    max_y = max(r["server_y"] + r["length"] / 2 for r in rooms.values())
    width = max_x - min_x + 2 * float(settings.BUILDING_MARGIN_M)
    length = max_y - min_y + 2 * float(settings.BUILDING_MARGIN_M)
    if settings.BUILDING_WIDTH_M_OVERRIDE is not None:
        width = float(settings.BUILDING_WIDTH_M_OVERRIDE)
    if settings.BUILDING_LENGTH_M_OVERRIDE is not None:
        length = float(settings.BUILDING_LENGTH_M_OVERRIDE)
    return {
        "width": width,
        "length": length,
        "raw_bounds": {"min_x": min_x, "max_x": max_x, "min_y": min_y, "max_y": max_y},
        "bounds_center": [(min_x + max_x)/2, (min_y + max_y)/2],
    }
