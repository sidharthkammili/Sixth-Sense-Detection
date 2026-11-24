"""Repair the foreign keys used by room and cluster deletion."""

import argparse
from contextlib import closing
from pathlib import Path
import re
import sqlite3


# Each tuple identifies the child column, parent table, and parent column.
DELETE_RULES = {
    "clusters": {("room_id", "rooms", "id"): "CASCADE"},
    "sensors": {("cluster_id", "clusters", "id"): "CASCADE"},
    "cluster_telemetry": {("cluster_id", "clusters", "id"): "CASCADE"},
    "readings": {
        ("room_id", "rooms", "id"): "CASCADE",
        ("cluster_id", "clusters", "id"): "SET NULL",
        ("sensor_id", "sensors", "id"): "SET NULL",
    },
    "alerts": {("room_id", "rooms", "id"): "CASCADE"},
}
FK_ACTION = r"(?:NO\s+ACTION|RESTRICT|SET\s+NULL|SET\s+DEFAULT|CASCADE)"


def quoted(name):
    return '"' + name.replace('"', '""') + '"'


def identifier_pattern(name):
    name = re.escape(name)
    return rf'(?:{name}|"{name}"|`{name}`|\[{name}\])'


def foreign_keys(db, table):
    rows = db.execute(
        'SELECT "from", "table", "to", on_delete, on_update, match '
        'FROM pragma_foreign_key_list(?)', (table,),
    )
    return {
        (column, parent, parent_column): (on_delete, on_update, match)
        for column, parent, parent_column, on_delete, on_update, match in rows
    }


def replace_delete_rule(sql, table, parent, parent_column, action):
    # Each affected project table references a particular parent only once.
    # Retain the original clause and any ON UPDATE/deferral options.
    reference = re.compile(
        rf"(\bREFERENCES\s+{identifier_pattern(parent)}\s*"
        rf"\(\s*{identifier_pattern(parent_column)}\s*\))"
        rf"((?:\s+ON\s+(?:DELETE|UPDATE)\s+{FK_ACTION})*)",
        re.IGNORECASE,
    )
    matches = list(reference.finditer(sql))
    if len(matches) != 1:
        raise RuntimeError(f"Cannot identify a single {table} reference to {parent}.{parent_column}.")
    match = matches[0]
    options = re.sub(rf"\s+ON\s+DELETE\s+{FK_ACTION}", "", match[2], flags=re.IGNORECASE)
    return sql[:match.start()] + f"{match[1]} ON DELETE {action}{options}" + sql[match.end():]


def rebuild_table(db, table, current, changes):
    sql, = db.execute("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?", (table,)).fetchone()
    replacement = f"__02_new_{table}"
    sql, replaced = re.subn(
        rf"^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?{identifier_pattern(table)}(?=\s*\()",
        f"CREATE TABLE {quoted(replacement)}", sql, count=1, flags=re.IGNORECASE,
    )
    if replaced != 1:
        raise RuntimeError(f"Cannot read the CREATE TABLE statement for {table}.")

    expected = current.copy()
    for key, action in changes.items():
        _, parent, parent_column = key
        _, on_update, match = current[key]
        sql = replace_delete_rule(sql, table, parent, parent_column, action)
        expected[key] = (action, on_update, match)

    columns = [
        name for name, in db.execute(
            "SELECT name FROM pragma_table_xinfo(?) WHERE hidden = 0 ORDER BY cid", (table,),
        )
    ]
    column_list = ", ".join(map(quoted, columns))
    schema_objects = db.execute(
        "SELECT sql FROM sqlite_schema WHERE tbl_name = ? "
        "AND type IN ('index', 'trigger') AND sql IS NOT NULL ORDER BY type, name",
        (table,),
    ).fetchall()

    db.execute(sql)
    if foreign_keys(db, replacement) != expected:
        raise RuntimeError(f"The replacement table for {table} has unexpected foreign keys.")
    # Copy every stored column by name, including alerts.type when present.
    db.execute(
        f"INSERT INTO {quoted(replacement)} ({column_list}) "
        f"SELECT {column_list} FROM {quoted(table)}"
    )
    db.execute(f"DROP TABLE {quoted(table)}")
    db.execute(f"ALTER TABLE {quoted(replacement)} RENAME TO {quoted(table)}")
    for schema_sql, in schema_objects:
        db.execute(schema_sql)
    if table == "alerts" and "type" not in {column.lower() for column in columns}:
        db.execute("ALTER TABLE alerts ADD COLUMN type TEXT NOT NULL DEFAULT 'restricted'")


def migrate(db):
    updated = []
    # Disable enforcement before beginning the transaction so dropping the
    # original table does not trigger deletes in its dependent tables.
    db.execute("PRAGMA foreign_keys = OFF")
    db.execute("PRAGMA legacy_alter_table = ON")
    try:
        with db:
            db.execute("BEGIN IMMEDIATE")
            for table, rules in DELETE_RULES.items():
                current = foreign_keys(db, table)
                if not rules.keys() <= current.keys():
                    raise RuntimeError(f"{table} is missing an expected foreign key. Check the database schema.")
                changes = {key: action for key, action in rules.items() if current[key][0] != action}
                if changes:
                    rebuild_table(db, table, current, changes)
                    updated.append(table)
            violations = db.execute("PRAGMA foreign_key_check").fetchmany(5)
            if violations:
                raise RuntimeError(f"Foreign-key check failed: {violations}")
    finally:
        db.execute("PRAGMA legacy_alter_table = OFF")
        db.execute("PRAGMA foreign_keys = ON")
    return updated


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, help="path to an existing, backed-up SQLite database")
    args = parser.parse_args()
    try:
        uri = args.database.resolve().as_uri() + "?mode=rw"
        with closing(sqlite3.connect(uri, uri=True)) as db:
            updated = migrate(db)
    except (sqlite3.Error, RuntimeError) as error:
        parser.exit(1, f"Migration failed: {error}\n")

    if updated:
        print("Updated delete rules in: " + ", ".join(updated))
    else:
        print("Delete rules already match. No changes made.")


if __name__ == "__main__":
    main()
