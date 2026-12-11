#!/usr/bin/env python3
"""Add an optional date field `edited_at` to `comments`: when the author last changed the text.

Why: the "(edited)" label compared `updated` with `created`, but `updated` moves on any save – a
reply (parent's `children`), a like, a pin – so untouched comments showed "(edited)" at the reply's
time. POST /api/custom/comments/edit sets `edited_at`; the frontend shows the label only from it.
Existing rows stay empty: older real edits lose the label (they can't be told apart from bumps).
Nothing else changes; no existing field or rule is touched, no record is written.
Undo: remove the field in the admin UI (/_/ → comments → fields), or PATCH the backup back.

  make pb-local S=pb_scripts/2026-12-11_comments_edited_at.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import backup_collection, connect  # noqa: E402

COLLECTION = "comments"
FIELD = {"name": "edited_at", "type": "date", "required": False}


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    col = pb.collection(COLLECTION)
    if col is None:
        sys.exit(f"[FATAL] no collection {COLLECTION}")
    cur = next((f for f in col["fields"] if f["name"] == FIELD["name"]), None)
    if cur is not None:
        if cur.get("type") != FIELD["type"]:
            sys.exit(f"[FATAL] {COLLECTION}.{FIELD['name']} exists with type {cur.get('type')!r}; not touching it")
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
