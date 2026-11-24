import sqlite3

db_path = "./data/sixth-sense.sqlite"
sql_file_path = "backend/migrations/01-delete-cascade.sql"

# Read the entire SQL file
with open(sql_file_path, "r", encoding="utf-8") as file:
    sql_script = file.read()

# Connect to the database and execute the script
with sqlite3.connect(db_path) as conn:
    cursor = conn.cursor()
    cursor.executescript(sql_script)