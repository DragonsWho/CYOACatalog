#!/usr/bin/env python3
"""Add markup_accepted, markup_rejected, markup_changed to notifications.type.

Why: crowd markup of static games (static_markup.go) tells a player in the bell that their edit went
out, was turned down, or that someone changed the card after them. Only new select values: nothing
else in the collection changes, existing rows are untouched.
Undo: remove the three values in the admin UI (/_/ → notifications → type) once no row uses them.

  make pb-local S=pb_scripts/2026-11-14_markup_notifications.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import backup_collection, connect  # noqa: E402

COLLECTION = "notifications"
NEW = ["markup_accepted", "markup_rejected", "markup_changed"]


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    col = pb.collection(COLLECTION)
    if col is None:
        sys.exit(f"[FATAL] no collection {COLLECTION}")
    field = next((f for f in col["fields"] if f["name"] == "type"), None)
    if field is None or field.get("type") != "select":
        sys.exit("[FATAL] notifications.type is not a select")
    todo = [v for v in NEW if v not in field["values"]]
    if not todo:
        print("notifications.type already has the markup values: nothing to do")
        return
    print("now:", ", ".join(field["values"]))
    print("will add:", ", ".join(todo))
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return
    print("backup:", backup_collection(pb, COLLECTION))
    # PocketBase replaces `fields` as a whole: send every field back, with ids, only `values` grows
    fields = [dict(f, values=f["values"] + todo) if f["name"] == "type" else f for f in col["fields"]]
    pb.update_collection(col["id"], {"fields": fields})
    print("done")


if __name__ == "__main__":
    main()
