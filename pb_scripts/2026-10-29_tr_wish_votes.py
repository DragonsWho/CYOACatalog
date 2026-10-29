#!/usr/bin/env python3
"""Add wish fields to tr_comments: votes, status, note, reply_to, pack.

Why: a wish for the whole game gets support / against (a signal for the coordinator, not a threshold),
replies under it and the coordinator's decision: accepted, declined with a note everyone sees, done
with the pack of fixes made from it. Empty status = waiting for the coordinator.
  votes    json      {user id: 1 | -1}, like tr_edits.votes
  status   select    accepted | declined | done (optional)
  note     text 2000 the coordinator's reason for declining
  reply_to text 20   a reply's wish id
  pack     text 40   the pack made from this wish
tr_desk.go looks for these fields: without them wishes stay as before (no votes, no replies, "Mark
done"), with them the desk shows the new wish cards. Existing rows need no backfill.
Undo: delete the five fields in the admin UI (/_/ → tr_comments); replies to wishes then show as
plain comments on the wall.

  make pb-local S=pb_scripts/2026-10-29_tr_wish_votes.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import backup_collection, connect  # noqa: E402

COLLECTION = "tr_comments"
FIELDS = [
    {"name": "votes", "type": "json", "required": False, "maxSize": 200000},
    {"name": "status", "type": "select", "required": False, "maxSelect": 1, "values": ["accepted", "declined", "done"]},
    {"name": "note", "type": "text", "required": False, "max": 2000},
    {"name": "reply_to", "type": "text", "required": False, "max": 20},
    {"name": "pack", "type": "text", "required": False, "max": 40},
]


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    col = pb.collection(COLLECTION)
    if col is None:
        sys.exit(f"[FATAL] no collection {COLLECTION}")
    have = {f["name"]: f for f in col["fields"]}
    add = []
    for f in FIELDS:
        cur = have.get(f["name"])
        if cur is None:
            add.append(f)
        elif cur["type"] != f["type"]:
            sys.exit(f"[FATAL] {COLLECTION}.{f['name']} exists as {cur['type']}, expected {f['type']}")
    if not add:
        print(f"{COLLECTION} already has all wish fields — nothing to do")
        return

    print(f"will add to {COLLECTION}:", ", ".join(f"{f['name']} ({f['type']})" for f in add))
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return

    print("backup:", backup_collection(pb, COLLECTION))
    # PocketBase replaces `fields` as a whole: send them all, the new ones at the end.
    pb.update_collection(col["id"], {"fields": col["fields"] + add})
    print("done")


if __name__ == "__main__":
    main()
