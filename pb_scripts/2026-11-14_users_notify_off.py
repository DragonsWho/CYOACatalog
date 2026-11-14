#!/usr/bin/env python3
"""Add an optional JSON field `notify_off` to `users`: kinds of notifications the player switched off.

Why: the bell's settings submenu grows (crowd markup notifications first, more later); one list of
switched-off kinds (["markup"], …) instead of a new bool field per switch. The player edits it on their
own record (users.updateRule is already `id = @request.auth.id`); the server reads it before writing a
bell row or a push. mute_build_notifications stays as it is.
Undo: remove the field in the admin UI (/_/ → users → fields), or PATCH the backup back.

  make pb-local S=pb_scripts/2026-11-14_users_notify_off.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import backup_collection, connect  # noqa: E402

COLLECTION = "users"
FIELD = {"name": "notify_off", "type": "json", "required": False, "maxSize": 2000}


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    col = pb.collection(COLLECTION)
    if col is None:
        sys.exit(f"[FATAL] no collection {COLLECTION}")
    if any(f["name"] == FIELD["name"] for f in col["fields"]):
        print(f"{COLLECTION}.{FIELD['name']} already exists: nothing to do")
        return
    print(f"will add {COLLECTION}.{FIELD['name']} ({FIELD['type']}, optional); nothing else changes")
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return
    print("backup:", backup_collection(pb, COLLECTION))
    # PocketBase replaces `fields` as a whole: keep the existing ones (with their ids), append the new one
    pb.update_collection(col["id"], {"fields": col["fields"] + [FIELD]})
    print("done")


if __name__ == "__main__":
    main()
