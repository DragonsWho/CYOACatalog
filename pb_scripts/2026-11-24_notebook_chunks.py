#!/usr/bin/env python3
"""Create `notebook_chunks`: notebook events in append-only pieces, so a save writes only what is new.

Why: `notebooks` kept one JSON doc per (user, game) and notebook.go rewrote it whole on every save – the cost grew
with the notebook (benchmark 2026-11-24: 1.8 MB doc ~ 66 ms CPU per click). With this collection notebook.go keeps
only runs + counters in `notebooks` and appends events to chunks of up to 64 KB (notebook_chunks.go). Without it
the old path keeps working, so deploy order does not matter. Old records move into chunks on their next sync.

A NEW collection; existing ones are not touched. All rules nil: only Go reads and writes it.
Undo: delete the collection in the admin UI – but only before any notebook was migrated (after that the events
live here; the players' browsers still hold full copies and would upload them again).

  make pb-local S=pb_scripts/2026-11-24_notebook_chunks.py [APPLY=1]
  make pb-prod  S=pb_scripts/2026-11-24_notebook_chunks.py [APPLY=1]
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import connect  # noqa: E402

NAME = "notebook_chunks"
USERS_ID = "_pb_users_auth_"


def field(**kw):
    return {"hidden": False, "presentable": False, "system": False, "required": False, **kw}


PAYLOAD = {
    "name": NAME,
    "type": "base",
    "listRule": None, "viewRule": None, "createRule": None, "updateRule": None, "deleteRule": None,
    # column order matters: the sync filters on seq/rev, so they come before the long `data` (no overflow reads)
    "fields": [
        field(type="relation", name="user", collectionId=USERS_ID, cascadeDelete=True,
              minSelect=0, maxSelect=1, required=True),
        field(type="text", name="game", min=15, max=15, pattern="^[a-z0-9]{15}$", required=True),
        field(type="number", name="seq", onlyInt=True, min=1),
        field(type="number", name="rev", onlyInt=True, min=0),
        # a chunk is closed at 64 KB, but one oversized event can push it a little past; 1 MB = plenty of room
        field(type="json", name="data", maxSize=1 << 20),
        field(type="autodate", name="created", onCreate=True, onUpdate=False),
        field(type="autodate", name="updated", onCreate=True, onUpdate=True),
    ],
    "indexes": [
        "CREATE UNIQUE INDEX `idx_notebook_chunks_ugs` ON `notebook_chunks` (`user`, `game`, `seq`)",
    ],
}


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    if pb.collection("notebooks") is None:
        sys.exit("[FATAL] no `notebooks` collection – create it first (PB/create_notebooks_collection.py)")
    existing = pb.collection(NAME)
    if existing:
        print(f"{NAME}: already exists (id={existing['id']}), nothing to do")
        print("  fields:", [f["name"] for f in existing["fields"]])
        print("  indexes:", existing.get("indexes"))
        return
    print(f"will create {NAME}:")
    print(json.dumps(PAYLOAD, indent=2))
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return
    res = pb.create_collection(PAYLOAD)
    print(f"{NAME}: created (id={res.get('id')})")


if __name__ == "__main__":
    main()
