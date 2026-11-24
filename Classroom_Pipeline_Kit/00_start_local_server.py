"""Start a clean local Sixth Sense server using this kit's isolated local_data."""
from pathlib import Path
import os
import subprocess
import sys
import shutil

import settings
from common import repo_root

ROOT = repo_root()

# Some ZIP exports lose npm workspace links. Ensure @ssd/contracts is resolvable
# without requiring another npm install.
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

# Apply the two targeted repo fixes before startup.
subprocess.run([sys.executable, str(settings.KIT_DIR / "00_apply_backend_fixes.py")], check=True)

env = os.environ.copy()
env["SSD_DATA_DIR"] = str(DATA)
env["SSD_DEMO_ENABLED"] = "false"
env["SSD_HOST"] = "127.0.0.1"
env["SSD_PORT"] = str(int(settings.LOCAL_SERVER_URL.rsplit(":", 1)[1]))

print("=" * 80)
print("SIXTH SENSE LOCAL CLASSROOM SERVER")
print("URL:", settings.LOCAL_SERVER_URL)
print("Database:", DATA / "sixth-sense.sqlite")
print("Repo:", ROOT)
print("Stop with Ctrl+C")
print("=" * 80)

subprocess.run(["node", str(ROOT / "backend/dist/server/index.js")], cwd=ROOT, env=env, check=False)
