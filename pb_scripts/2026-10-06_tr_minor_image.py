#!/usr/bin/env python3
"""Add the value `minor_image` to tr_comments.kind.

Why: proofreaders flag a picture in a game that shows a minor (or looks like one) and may attach a
replacement picture. The report is a tr_comments row with kind=minor_image; the replacement file
lives in R2 next to the project files (tr_desk.go), its name goes into the comment text. Until this
runs, such reports fail with "save failed"; everything else on the desk works as before.
Undo: remove the value in the admin UI (/_/ → tr_comments → kind) after deleting minor_image rows.

  make pb-local S=pb_scripts/2026-10-06_tr_minor_image.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import backup_collection, connect  # noqa: E402

COLLECTION = "tr_comments"
FIELD = "kind"
VALUE = "minor_image"


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    col = pb.collection(COLLECTION)
    if col is None:
        sys.exit(f"[FATAL] no collection {COLLECTION}")
    f = next((f for f in col["fields"] if f["name"] == FIELD), None)
    if f is None or f["type"] != "select":
        sys.exit(f"[FATAL] {COLLECTION}.{FIELD} is not a select")
    if VALUE in f["values"]:
        print(f"{COLLECTION}.{FIELD} already has {VALUE} — nothing to do")
        return

    print(f"will add {VALUE} to {COLLECTION}.{FIELD} {f['values']}")
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return

    print("backup:", backup_collection(pb, COLLECTION))
    # PocketBase replaces `fields` as a whole: send them all, only this select changed.
    f["values"] = f["values"] + [VALUE]
    pb.update_collection(col["id"], {"fields": col["fields"]})
    print("done")


if __name__ == "__main__":
    main()
