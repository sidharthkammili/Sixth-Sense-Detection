"""
SixthSense.py

Shared Python client for the Sixth Sense backend.

Compatible with:
- 01_setup_isaac_server.py
- 02_stream_isaac_telemetry.py
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
import json
import os

import requests


# Change this if your backend address changes.
# Your npm start output showed the backend on port 8080.
BACKEND_URL = os.environ.get(
    "SIXTHSENSE_BACKEND_URL",
    "http://127.0.0.1:8080",
).rstrip("/")

DEFAULT_TIMEOUT_S = 10.0


# ============================================================================
# DATA CLASSES
# ============================================================================

@dataclass
class RoomConfig:
    building_id: str
    name: str
    x: float
    y: float
    width: float
    height: float
    capacity: int
    restricted: bool


@dataclass
class SensorConfig:
    type: str
    x: float
    y: float
    z: float
    pitch: float
    rotation: float


@dataclass
class ClusterConfig:
    cluster_identifier: str
    room_id: str
    sensors: list[SensorConfig]


# ============================================================================
# INTERNAL HELPERS
# ============================================================================

def _json_or_text(response: requests.Response) -> Any:
    try:
        return response.json()
    except Exception:
        return {
            "text": response.text,
        }


def _raise_for_status_with_body(
    response: requests.Response,
    operation: str,
) -> None:
    if 200 <= response.status_code < 300:
        return

    body = _json_or_text(response)

    raise RuntimeError(
        f"{operation} failed: "
        f"HTTP {response.status_code} {response.reason}\n"
        f"Response: {body}"
    )


# ============================================================================
# SESSION / AUTH
# ============================================================================

def get_session_info(
    session: requests.Session | None = None,
) -> dict:
    """
    Calls GET /api/session.

    Used to determine whether first-time setup is still required.
    """
    session = session or requests.Session()

    response = session.get(
        BACKEND_URL + "/api/session",
        timeout=DEFAULT_TIMEOUT_S,
    )

    _raise_for_status_with_body(
        response,
        "GET /api/session",
    )

    return response.json()


def setup_initial_client(
    name: str,
    email: str,
    password: str,
    building_name: str,
) -> requests.Session:
    """
    Calls POST /api/setup for the very first account/building.

    requests.Session automatically preserves the ssd_session cookie.
    The CSRF token returned by the backend is added to X-Csrf-Token.
    """
    session = requests.Session()

    payload = {
        "name": name,
        "email": email,
        "password": password,
        "building_name": building_name,
    }

    response = session.post(
        BACKEND_URL + "/api/setup",
        json=payload,
        timeout=DEFAULT_TIMEOUT_S,
    )

    _raise_for_status_with_body(
        response,
        "POST /api/setup",
    )

    body = response.json()

    csrf = body.get("csrf")

    if not csrf:
        raise RuntimeError(
            "Initial setup succeeded but no csrf token "
            "was returned by the backend."
        )

    session.headers.update(
        {
            "X-Csrf-Token": csrf,
        }
    )

    return session


def login(
    email: str,
    password: str,
) -> requests.Session:
    """
    Calls POST /api/login.

    The returned Session preserves the session cookie and CSRF header.
    """
    session = requests.Session()

    response = session.post(
        BACKEND_URL + "/api/login",
        json={
            "email": email,
            "password": password,
        },
        timeout=DEFAULT_TIMEOUT_S,
    )

    _raise_for_status_with_body(
        response,
        "POST /api/login",
    )

    body = response.json()

    csrf = body.get("csrf")

    if not csrf:
        raise RuntimeError(
            "Login succeeded but no csrf token "
            "was returned by the backend."
        )

    session.headers.update(
        {
            "X-Csrf-Token": csrf,
        }
    )

    return session


# ============================================================================
# ROOM / CLUSTER CREATION
# ============================================================================

def create_room(
    session: requests.Session,
    config: RoomConfig,
) -> tuple[int, dict]:
    if not isinstance(config, RoomConfig):
        raise TypeError(
            "config must be RoomConfig"
        )

    response = session.post(
        BACKEND_URL + "/api/rooms",
        json=asdict(config),
        timeout=DEFAULT_TIMEOUT_S,
    )

    return (
        response.status_code,
        _json_or_text(response),
    )


def create_cluster(
    session: requests.Session,
    config: ClusterConfig,
) -> tuple[int, dict]:
    if not isinstance(config, ClusterConfig):
        raise TypeError(
            "config must be ClusterConfig"
        )

    response = session.post(
        BACKEND_URL + "/api/clusters",
        json=asdict(config),
        timeout=DEFAULT_TIMEOUT_S,
    )

    return (
        response.status_code,
        _json_or_text(response),
    )


# ============================================================================
# TELEMETRY
# ============================================================================

def send_cluster_telemetry(
    cluster_identifier: str,
    cluster_key: str,
    captured_at: str,
    awake: bool,
    readings: dict | None = None,
) -> tuple[int, dict]:
    """
    Sends one cluster per POST /api/telemetry request.

    Telemetry uses x-cluster-key authentication, not the user login session.
    """
    payload = {
        "cluster_id": cluster_identifier,
        "captured_at": captured_at,
        "awake": bool(awake),
    }

    if awake:
        if not readings:
            raise ValueError(
                "readings are required when awake=True"
            )

        payload["readings"] = readings

    response = requests.post(
        BACKEND_URL + "/api/telemetry",
        json=payload,
        headers={
            "x-cluster-key": cluster_key,
        },
        timeout=DEFAULT_TIMEOUT_S,
    )

    return (
        response.status_code,
        _json_or_text(response),
    )


# ============================================================================
# TIME HELPERS
# ============================================================================

def unix_ms_to_iso_utc(
    timestamp_ms: int | float | str,
) -> str:
    value = datetime.fromtimestamp(
        int(timestamp_ms) / 1000.0,
        tz=timezone.utc,
    )

    return (
        value.isoformat(
            timespec="milliseconds"
        )
        .replace("+00:00", "Z")
    )


def now_iso_utc() -> str:
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


# ============================================================================
# STATE FILE
# ============================================================================

def save_state(
    path: str | Path,
    state: dict,
) -> None:
    path = Path(path)

    path.parent.mkdir(
        parents=True,
        exist_ok=True,
    )

    path.write_text(
        json.dumps(
            state,
            indent=2,
        ),
        encoding="utf-8",
    )


def load_state(
    path: str | Path,
) -> dict:
    path = Path(path)

    if not path.exists():
        raise FileNotFoundError(
            f"State file does not exist: {path}"
        )

    return json.loads(
        path.read_text(
            encoding="utf-8"
        )
    )


# ============================================================================
# MANUAL TEST
# ============================================================================

if __name__ == "__main__":
    print("SixthSense client loaded successfully.")
    print("BACKEND_URL =", BACKEND_URL)
    print()
    print("Example:")
    print('  s = login("email@example.com", "password")')
