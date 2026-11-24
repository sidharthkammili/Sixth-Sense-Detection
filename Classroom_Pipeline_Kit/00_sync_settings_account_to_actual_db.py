"""
00_sync_settings_account_to_actual_db.py

Run with the Sixth Sense server STOPPED.

Purpose:
- Use Classroom_Pipeline_Kit/settings.py as the source of truth.
- Open the REAL repo database:
      <repo>/data/sixth-sense.sqlite
- If ACCOUNT_EMAIL exists:
      reset its name + password to settings.py
- If ACCOUNT_EMAIL does not exist:
      create the user
- Preserve all other users/buildings.
- Make a timestamped backup before changing anything.

This fixes HTTP 401 when settings.py credentials do not match the real DB.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
import hashlib
import secrets
import shutil
import sqlite3
import uuid

import settings
from common import repo_root


ROOT = repo_root()
DB = ROOT / "data" / "sixth-sense.sqlite"


def password_hash(password: str) -> str:
    salt = secrets.token_hex(16)

    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
        dklen=64,
        maxmem=64 * 1024 * 1024,
    )

    return f"{salt}:{derived.hex()}"


def main():
    email = settings.ACCOUNT_EMAIL.strip().lower()
    name = settings.ACCOUNT_NAME.strip()
    password = settings.ACCOUNT_PASSWORD

    if not email:
        raise RuntimeError("ACCOUNT_EMAIL is empty in settings.py")

    if not password:
        raise RuntimeError("ACCOUNT_PASSWORD is empty in settings.py")

    if len(password) < 12:
        raise RuntimeError(
            "ACCOUNT_PASSWORD must be at least 12 characters."
        )

    if not DB.exists():
        raise FileNotFoundError(
            f"Real database not found:\n  {DB}"
        )

    backup_dir = DB.parent / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)

    backup = backup_dir / (
        "sixth-sense_before_account_sync_"
        + datetime.now().strftime("%Y%m%d_%H%M%S")
        + ".sqlite"
    )

    shutil.copy2(DB, backup)

    conn = sqlite3.connect(DB, timeout=10.0)
    conn.execute("PRAGMA foreign_keys=ON")

    try:
        row = conn.execute(
            """
            SELECT id, name, email
            FROM users
            WHERE lower(email)=lower(?)
            LIMIT 1
            """,
            (email,),
        ).fetchone()

        new_hash = password_hash(password)

        if row:
            user_id = str(row[0])

            conn.execute(
                """
                UPDATE users
                SET name=?, email=?, password_hash=?
                WHERE id=?
                """,
                (
                    name,
                    email,
                    new_hash,
                    user_id,
                ),
            )

            action = "UPDATED EXISTING USER + RESET PASSWORD"

        else:
            user_id = str(uuid.uuid4())

            conn.execute(
                """
                INSERT INTO users (
                    id,
                    name,
                    email,
                    password_hash
                )
                VALUES (?, ?, ?, ?)
                """,
                (
                    user_id,
                    name,
                    email,
                    new_hash,
                ),
            )

            action = "CREATED NEW USER"

        conn.commit()

        print("=" * 80)
        print("REAL DATABASE ACCOUNT SYNC COMPLETE")
        print("Action: ", action)
        print("Email:  ", email)
        print("Name:   ", name)
        print("User ID:", user_id)
        print("DB:     ", DB)
        print("Backup: ", backup)
        print("=" * 80)
        print()
        print("Next:")
        print("  1. py 00_start_local_server_ACTUAL_DB.py")
        print("  2. leave server running")
        print("  3. py 01_setup_workspace.py")

    except Exception:
        conn.rollback()
        raise

    finally:
        conn.close()


if __name__ == "__main__":
    main()
