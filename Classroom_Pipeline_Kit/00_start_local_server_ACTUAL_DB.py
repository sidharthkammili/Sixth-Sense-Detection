"""
00_start_local_server_ACTUAL_DB.py

Starts the local Sixth Sense backend using the repository's ACTUAL database:

    <Sixth-Sense-Detection>/data/sixth-sense.sqlite

instead of:

    Classroom_Pipeline_Kit/local_data/sixth-sense.sqlite

Safety:
- If the real DB already exists, this script makes a timestamped backup before
  starting the backend.
- It does NOT delete or reset the database.
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
import os
import shutil
import subprocess
import sys

import settings
from common import repo_root


ROOT = repo_root()

# ---------------------------------------------------------------------------
# Ensure workspace dependency exists, same behavior as the normal starter.
# ---------------------------------------------------------------------------
contracts_src = ROOT / "common" / "contracts"
contracts_dst = ROOT / "node_modules" / "@ssd" / "contracts"

if not (contracts_dst / "package.json").exists():
    contracts_dst.parent.mkdir(
        parents=True,
        exist_ok=True,
    )

    if contracts_dst.exists():
        shutil.rmtree(
            contracts_dst
        )

    shutil.copytree(
        contracts_src,
        contracts_dst,
    )

    print(
        "[workspace fix] copied @ssd/contracts "
        "into node_modules/@ssd/contracts"
    )


# ---------------------------------------------------------------------------
# REAL repo database directory
# ---------------------------------------------------------------------------
DATA = ROOT / "data"
DATA.mkdir(
    parents=True,
    exist_ok=True,
)

DB_PATH = (
    DATA
    / "sixth-sense.sqlite"
)

# Back up the actual DB before the backend opens it.
if DB_PATH.exists():
    backup_dir = (
        DATA
        / "backups"
    )

    backup_dir.mkdir(
        parents=True,
        exist_ok=True,
    )

    stamp = datetime.now().strftime(
        "%Y%m%d_%H%M%S"
    )

    backup_path = (
        backup_dir
        / f"sixth-sense_{stamp}.sqlite"
    )

    shutil.copy2(
        DB_PATH,
        backup_path,
    )

    print(
        "[backup]",
        DB_PATH,
        "->",
        backup_path,
    )


# Apply the repo fixes used by the classroom kit.
subprocess.run(
    [
        sys.executable,
        str(
            settings.KIT_DIR
            / "00_apply_backend_fixes.py"
        ),
    ],
    check=True,
)


# ---------------------------------------------------------------------------
# Start backend against the REAL database
# ---------------------------------------------------------------------------
env = os.environ.copy()

env["SSD_DATA_DIR"] = str(
    DATA
)

env["SSD_DEMO_ENABLED"] = "false"
env["SSD_HOST"] = "127.0.0.1"

env["SSD_PORT"] = str(
    int(
        settings.LOCAL_SERVER_URL
        .rsplit(":", 1)[1]
    )
)


print("=" * 88)
print(
    "SIXTH SENSE LOCAL SERVER - ACTUAL REPOSITORY DATABASE"
)
print(
    "URL:",
    settings.LOCAL_SERVER_URL,
)
print(
    "Database:",
    DB_PATH,
)
print(
    "Repo:",
    ROOT,
)
print()
print(
    "WARNING: account/building/room/cluster changes "
    "will now modify the REAL repo database."
)
print(
    "Stop with Ctrl+C"
)
print("=" * 88)


subprocess.run(
    [
        "node",
        str(
            ROOT
            / "backend/dist/server/index.js"
        ),
    ],
    cwd=ROOT,
    env=env,
    check=False,
)
