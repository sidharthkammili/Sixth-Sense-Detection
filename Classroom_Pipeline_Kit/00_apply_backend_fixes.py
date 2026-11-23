"""
Run once in the kit. It patches the uploaded repo's backend source AND current
backend/dist build for two concrete bugs found in this repo:
1) PATCH /api/buildings/:id accidentally updates the sensors table.
2) Room overlap checking has no tolerance for measurement-volume edge overlap.

The patch is intentionally small and idempotent.
"""
from pathlib import Path
import re

import settings
from common import repo_root

ROOT = repo_root()
TOL = float(settings.ROOM_OVERLAP_TOLERANCE_M)


def patch_buildings(path: Path):
    text = path.read_text(encoding="utf-8")
    original = text
    text = text.replace(
        "UPDATE sensors SET ${updates.join(', ')} WHERE id = ?",
        "UPDATE buildings SET ${updates.join(', ')} WHERE id = ?",
    )
    if text != original:
        path.write_text(text, encoding="utf-8")
        print("[patched]", path)
    else:
        print("[ok]", path)


def patch_rooms_source(path: Path):
    text = path.read_text(encoding="utf-8")
    original = text
    if "ROOM_OVERLAP_TOLERANCE_M" not in text:
        marker = "interface RoomGeometry {"
        text = text.replace(marker, f"const ROOM_OVERLAP_TOLERANCE_M = {TOL};\n\n" + marker, 1)
    old = """  const separated =\n    aRight <= bLeft || // a is to the left of b\n    aLeft >= bRight || // a is to the right of b\n    aTop <= bBottom || // a is below b\n    aBottom >= bTop;   // a is above b"""
    new = """  const t = ROOM_OVERLAP_TOLERANCE_M;\n  const separated =\n    aRight <= bLeft + t ||\n    aLeft >= bRight - t ||\n    aTop <= bBottom + t ||\n    aBottom >= bTop - t;"""
    text = text.replace(old, new)
    if text != original:
        path.write_text(text, encoding="utf-8")
        print("[patched]", path)
    else:
        print("[ok]", path)


def patch_rooms_dist(path: Path):
    text = path.read_text(encoding="utf-8")
    original = text
    if "ROOM_OVERLAP_TOLERANCE_M" not in text:
        # Dist version contains function roomsOverlap.
        text = text.replace("function roomsOverlap(a, b) {", f"const ROOM_OVERLAP_TOLERANCE_M = {TOL};\nfunction roomsOverlap(a, b) {{", 1)
    text = text.replace(
        "const separated = aRight <= bLeft || aLeft >= bRight || aTop <= bBottom || aBottom >= bTop;",
        "const t = ROOM_OVERLAP_TOLERANCE_M; const separated = aRight <= bLeft + t || aLeft >= bRight - t || aTop <= bBottom + t || aBottom >= bTop - t;",
    )
    if text != original:
        path.write_text(text, encoding="utf-8")
        print("[patched]", path)
    else:
        print("[ok]", path)


patch_buildings(ROOT / "backend/src/server/routes/buildings.ts")
patch_buildings(ROOT / "backend/dist/server/routes/buildings.js")
patch_rooms_source(ROOT / "backend/src/server/routes/rooms.ts")
patch_rooms_dist(ROOT / "backend/dist/server/routes/rooms.js")
print("Backend fixes complete.")
