import sqlite3
import sys
import uuid
import secrets
import hashlib
from pathlib import Path

parent_dir = Path(__file__).resolve().parent.parent
db_path = parent_dir / 'data' / 'sixth-sense.sqlite'

def node_scrypt_sync(
    password: str | bytes,
    salt: str | bytes,
    keylen: int,
    N: int = 16384,
    r: int = 8,
    p: int = 1,
    maxmem: int = 32 * 1024 * 1024
) -> bytes:
    # Node.js converts string inputs to UTF-8 bytes automatically
    if isinstance(password, str):
        password = password.encode('utf-8')
    if isinstance(salt, str):
        salt = salt.encode('utf-8')

    return hashlib.scrypt(
        password=password,
        salt=salt,
        n=N,
        r=r,
        p=p,
        maxmem=maxmem,
        dklen=keylen
    )

def password_hash(password):
    salt = secrets.token_hex(16)
    return f"{salt}:{node_scrypt_sync(password, salt, 64).hex()}"

def create_user(conn, name, email, password):
    cursor = conn.cursor()

    user_id = uuid.uuid4()
    saved_password_hash = password_hash(password)

    user_data = (str(user_id), name, email, saved_password_hash)
    cursor.execute("INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)", user_data)

    return str(user_id)

def create_client(name, email, password, building_name, width, length):
    conn = sqlite3.connect(db_path)

    user_id = create_user(conn, name, email, password)

    building_id = str(uuid.uuid4())

    cursor = conn.cursor()

    building_data = (building_id, building_name, width, length)
    cursor.execute("INSERT INTO buildings (id, name, plan, plan_type, width, length) VALUES (?, ?, NULL, NULL, ?, ?)", building_data)

    user_buildings_data = (user_id, building_id, 'owner')

    cursor.execute("INSERT INTO user_buildings (user_id, building_id, role) VALUES (?, ?, ?)", user_buildings_data)

    conn.commit()

    return user_id, building_id


if __name__ == "__main__":
    if len(sys.argv) != 7:
        print("Usage: python CreateClient.py <name> <email> <password> <building_name> <building_width> <building_length>")
        exit(1)

    user, building = create_client(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5], sys.argv[6])
    print(f"Created new building:\nOwner User Id: {user}\nBuilding ID: {building}\n")


