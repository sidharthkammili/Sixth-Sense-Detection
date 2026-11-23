"""
RUN THIS ON A SERVER PC only when that server is already initialized and you
need an additional account/building. It edits that server's SQLite database.
For the normal fresh local kit, do NOT use this; 01_setup_workspace.py uses /api/setup.
"""
from __future__ import annotations

from pathlib import Path
import hashlib, secrets, sqlite3, uuid

import settings
from common import load_json, room_geometry_from_capture, building_dimensions

# Run from a copy of the kit inside the server repo, or edit this path.
DB_PATH = Path(__file__).resolve().parent.parent / "data" / "sixth-sense.sqlite"


def password_hash(password):
    salt = secrets.token_hex(16)
    key = hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1, maxmem=32*1024*1024, dklen=64)
    return f"{salt}:{key.hex()}"


def main():
    if settings.ACCOUNT_PASSWORD == "CHANGE_ME_12_CHARS":
        raise RuntimeError("Edit ACCOUNT_PASSWORD in settings.py first.")
    capture = load_json(settings.SCENE_GEOMETRY_JSON)
    if not capture: raise FileNotFoundError(settings.SCENE_GEOMETRY_JSON)
    dims = building_dimensions(room_geometry_from_capture(capture))
    if not DB_PATH.exists(): raise FileNotFoundError(DB_PATH)
    conn = sqlite3.connect(DB_PATH)
    try:
        user = conn.execute("SELECT id FROM users WHERE lower(email)=lower(?)", (settings.ACCOUNT_EMAIL,)).fetchone()
        if user:
            user_id = user[0]
            print("[reuse user]", settings.ACCOUNT_EMAIL, user_id)
        else:
            user_id = str(uuid.uuid4())
            conn.execute("INSERT INTO users(id,name,email,password_hash) VALUES (?,?,?,?)", (user_id, settings.ACCOUNT_NAME, settings.ACCOUNT_EMAIL.lower(), password_hash(settings.ACCOUNT_PASSWORD)))
            print("[created user]", settings.ACCOUNT_EMAIL, user_id)
        building = conn.execute("SELECT b.id FROM buildings b JOIN user_buildings ub ON ub.building_id=b.id WHERE ub.user_id=? AND b.name=?", (user_id,settings.BUILDING_NAME)).fetchone()
        if building:
            building_id = building[0]
            conn.execute("UPDATE buildings SET width=?, length=? WHERE id=?", (dims['width'],dims['length'],building_id))
            print("[reuse building]", settings.BUILDING_NAME, building_id)
        else:
            building_id = str(uuid.uuid4())
            conn.execute("INSERT INTO buildings(id,name,plan,plan_type,width,length) VALUES (?,?,NULL,NULL,?,?)", (building_id,settings.BUILDING_NAME,dims['width'],dims['length']))
            conn.execute("INSERT INTO user_buildings(user_id,building_id,role) VALUES (?,?, 'owner')", (user_id,building_id))
            print("[created building]", settings.BUILDING_NAME, building_id)
        conn.commit()
        print("Restart the server, then run 01_setup_workspace.py from the client kit.")
    except Exception:
        conn.rollback(); raise
    finally:
        conn.close()

if __name__ == '__main__': main()
