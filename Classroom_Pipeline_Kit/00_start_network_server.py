"""Run this copy of the kit on a server PC so another PC can connect over LAN."""
from pathlib import Path
import os
import shutil
import subprocess
import sys

import settings
from common import repo_root

ROOT = repo_root()
contracts_src = ROOT / "common" / "contracts"
contracts_dst = ROOT / "node_modules" / "@ssd" / "contracts"
if not (contracts_dst / "package.json").exists():
    contracts_dst.parent.mkdir(parents=True, exist_ok=True)
    if contracts_dst.exists():
        shutil.rmtree(contracts_dst)
    shutil.copytree(contracts_src, contracts_dst)
    print("[workspace fix] copied @ssd/contracts into node_modules/@ssd/contracts")

DATA = settings.KIT_DIR / "local_data"
DATA.mkdir(parents=True, exist_ok=True)
subprocess.run([sys.executable, str(settings.KIT_DIR / "00_apply_backend_fixes.py")], check=True)

env = os.environ.copy()
env["SSD_DATA_DIR"] = str(DATA)
env["SSD_DEMO_ENABLED"] = "false"
env["SSD_HOST"] = "0.0.0.0"
env["SSD_PORT"] = "8080"

print("=" * 80)
print("SIXTH SENSE LAN SERVER")
print("Listening on all interfaces, port 8080")
print("Database:", DATA / "sixth-sense.sqlite")
print("On the client PC set REMOTE_SERVER_URL='http://SERVER_IP:8080'")
print("Stop with Ctrl+C")
print("=" * 80)
subprocess.run(["node", str(ROOT / "backend/dist/server/index.js")], cwd=ROOT, env=env, check=False)
