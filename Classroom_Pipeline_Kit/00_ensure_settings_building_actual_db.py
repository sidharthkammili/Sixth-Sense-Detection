"""
00_ensure_settings_building_actual_db.py

Run with the Sixth Sense server STOPPED.

Purpose:
- Use Classroom_Pipeline_Kit/settings.py as source of truth.
- Use the REAL repo DB: <repo>/data/sixth-sense.sqlite.
- Find the configured account.
- Create or reuse settings.BUILDING_NAME.
- Link the account to the building in user_buildings as owner.
- Update building width/length from the current scene_geometry.json.
- Back up the real DB before changes.

This fixes:
- website login crash "Cannot read properties of undefined (reading 'id')"
  when the authenticated user has no associated building.
- 01_setup_workspace.py error saying the account exists but BUILDING_NAME does not.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
import json
import shutil
import sqlite3
import uuid

import settings
from common import repo_root


ROOT = repo_root()
DB = ROOT / "data" / "sixth-sense.sqlite"
SCENE = settings.KIT_DIR / "scene_geometry.json"


def _room_rects(scene: dict):
    rooms = scene.get("rooms", {})
    if not isinstance(rooms, dict) or not rooms:
        raise RuntimeError(
            f"No room geometry found in {SCENE}. "
            "Run 00_capture_scene_geometry.py in Isaac first."
        )

    rects = []

    for name, room in rooms.items():
        center = room.get("center_world_m") or room.get("center_world")
        size = room.get("size_m") or room.get("size")

        if not center or not size:
            raise RuntimeError(
                f"Room {name!r} is missing center/size data in {SCENE}."
            )

        cx = float(center[0])
        cy = float(center[1])
        sx = float(size[0])
        sy = float(size[1])

        # Server X/Y are swapped in the current kit when enabled.
        if settings.SWAP_SERVER_XY:
            server_cx = cy
            server_cy = cx
            server_w = sy
            server_l = sx
        else:
            server_cx = cx
            server_cy = cy
            server_w = sx
            server_l = sy

        rects.append(
            {
                "name": name,
                "x_min": server_cx - server_w / 2.0,
                "x_max": server_cx + server_w / 2.0,
                "y_min": server_cy - server_l / 2.0,
                "y_max": server_cy + server_l / 2.0,
            }
        )

    return rects


def calculate_building_dimensions():
    if settings.BUILDING_WIDTH_M_OVERRIDE is not None:
        width = float(settings.BUILDING_WIDTH_M_OVERRIDE)
    else:
        width = None

    if settings.BUILDING_LENGTH_M_OVERRIDE is not None:
        length = float(settings.BUILDING_LENGTH_M_OVERRIDE)
    else:
        length = None

    if width is not None and length is not None:
        return width, length

    if not SCENE.exists():
        raise FileNotFoundError(
            f"Missing {SCENE}. Run 00_capture_scene_geometry.py first."
        )

    scene = json.loads(
        SCENE.read_text(encoding="utf-8")
    )

    rects = _room_rects(scene)

    min_x = min(r["x_min"] for r in rects)
    max_x = max(r["x_max"] for r in rects)
    min_y = min(r["y_min"] for r in rects)
    max_y = max(r["y_max"] for r in rects)

    computed_width = max_x - min_x
    computed_length = max_y - min_y

    margin = float(
        getattr(
            settings,
            "BUILDING_MARGIN_M",
            0.0,
        )
    )

    if width is None:
        width = computed_width + 2.0 * margin

    if length is None:
        length = computed_length + 2.0 * margin

    return float(width), float(length)


def table_columns(conn, table):
    return {
        str(row[1])
        for row in conn.execute(
            f"PRAGMA table_info({table})"
        ).fetchall()
    }


def main():
    email = settings.ACCOUNT_EMAIL.strip().lower()
    building_name = settings.BUILDING_NAME.strip()

    if not email:
        raise RuntimeError("ACCOUNT_EMAIL is empty in settings.py")

    if not building_name:
        raise RuntimeError("BUILDING_NAME is empty in settings.py")

    if not DB.exists():
        raise FileNotFoundError(
            f"Real database not found:\n  {DB}"
        )

    width, length = calculate_building_dimensions()

    backup_dir = DB.parent / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)

    backup = backup_dir / (
        "sixth-sense_before_building_link_"
        + datetime.now().strftime("%Y%m%d_%H%M%S")
        + ".sqlite"
    )

    shutil.copy2(DB, backup)

    conn = sqlite3.connect(DB, timeout=10.0)
    conn.execute("PRAGMA foreign_keys=ON")

    try:
        user = conn.execute(
            """
            SELECT id, name, email
            FROM users
            WHERE lower(email)=lower(?)
            LIMIT 1
            """,
            (email,),
        ).fetchone()

        if not user:
            raise RuntimeError(
                f"No user exists for {email!r}. "
                "Run 00_sync_settings_account_to_actual_db.py first."
            )

        user_id = str(user[0])

        existing = conn.execute(
            """
            SELECT
                b.id,
                b.name,
                b.width,
                b.length
            FROM buildings AS b
            JOIN user_buildings AS ub
              ON ub.building_id = b.id
            WHERE
                ub.user_id = ?
                AND lower(b.name)=lower(?)
            LIMIT 1
            """,
            (user_id, building_name),
        ).fetchone()

        if existing:
            building_id = str(existing[0])

            conn.execute(
                """
                UPDATE buildings
                SET name=?, width=?, length=?
                WHERE id=?
                """,
                (
                    building_name,
                    width,
                    length,
                    building_id,
                ),
            )

            conn.execute(
                """
                UPDATE user_buildings
                SET role='owner'
                WHERE user_id=? AND building_id=?
                """,
                (user_id, building_id),
            )

            action = "REUSED + UPDATED EXISTING BUILDING"

        else:
            building_id = str(uuid.uuid4())

            cols = table_columns(conn, "buildings")

            if {"plan", "plan_type"}.issubset(cols):
                conn.execute(
                    """
                    INSERT INTO buildings (
                        id,
                        name,
                        plan,
                        plan_type,
                        width,
                        length
                    )
                    VALUES (?, ?, NULL, NULL, ?, ?)
                    """,
                    (
                        building_id,
                        building_name,
                        width,
                        length,
                    ),
                )
            else:
                conn.execute(
                    """
                    INSERT INTO buildings (
                        id,
                        name,
                        width,
                        length
                    )
                    VALUES (?, ?, ?, ?)
                    """,
                    (
                        building_id,
                        building_name,
                        width,
                        length,
                    ),
                )

            conn.execute(
                """
                INSERT INTO user_buildings (
                    user_id,
                    building_id,
                    role
                )
                VALUES (?, ?, 'owner')
                """,
                (
                    user_id,
                    building_id,
                ),
            )

            action = "CREATED + LINKED NEW BUILDING"

        conn.commit()

        print("=" * 84)
        print("ACCOUNT BUILDING LINK READY")
        print("Action:      ", action)
        print("User email:  ", email)
        print("User ID:     ", user_id)
        print("Building:    ", building_name)
        print("Building ID: ", building_id)
        print("Width:       ", round(width, 6), "m")
        print("Length:      ", round(length, 6), "m")
        print("DB:          ", DB)
        print("Backup:      ", backup)
        print("=" * 84)
        print()
        print("Next:")
        print("  1. py 00_start_local_server_ACTUAL_DB.py")
        print("  2. log into http://127.0.0.1:8080")
        print("  3. py 01_setup_workspace.py")

    except Exception:
        conn.rollback()
        raise

    finally:
        conn.close()


if __name__ == "__main__":
    main()
