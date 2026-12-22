#!/usr/bin/env python3
"""Create `cyoa_projects` and `cyoa_project_pics`: drafts of the CYOA editor in the author's account.

Why: the editor keeps drafts in the browser only; clearing its data loses them, and another device does not
see them. cyoa_projects.go stores a project as a gzipped JSON (a few older versions beside it) and its
pictures and sounds once per author, by the hash of their bytes. Without the collections it answers 503, so
the order of deploy and this script does not matter.

NEW collections only; existing ones are not touched. All rules nil and files protected: only Go reads and
writes them. Limits come from the hosting fields of the user (hosting_max_upload_mb, hosting_max_games).
Undo: delete both collections in the admin UI (authors lose the copies in the account; the browser and the
project files keep theirs).

  make pb-local S=pb_scripts/2026-12-22_cyoa_projects.py [APPLY=1]
  make pb-prod  S=pb_scripts/2026-12-22_cyoa_projects.py [APPLY=1]
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import connect  # noqa: E402

USERS_ID = "_pb_users_auth_"
RULES = {"listRule": None, "viewRule": None, "createRule": None, "updateRule": None, "deleteRule": None}


def field(**kw):
    return {"hidden": False, "presentable": False, "system": False, "required": False, **kw}


def owner():
    return field(type="relation", name="user", collectionId=USERS_ID, cascadeDelete=True,
                 minSelect=0, maxSelect=1, required=True)


def stamps():
    return [field(type="autodate", name="created", onCreate=True, onUpdate=False),
            field(type="autodate", name="updated", onCreate=True, onUpdate=True)]


PAYLOADS = [
    {
        "name": "cyoa_projects", "type": "base", **RULES,
        "fields": [
            owner(),
            # id the editor gave the game; the same on every device
            field(type="text", name="game", max=64, pattern="^[A-Za-z0-9-]{8,64}$", required=True),
            field(type="text", name="name", max=200),
            field(type="number", name="rev", onlyInt=True, min=0),
            field(type="number", name="rows", onlyInt=True, min=0),
            field(type="number", name="cards", onlyInt=True, min=0),
            field(type="json", name="colors", maxSize=1000),
            # current version with its pictures
            field(type="number", name="bytes", onlyInt=True, min=0),
            field(type="date", name="saved"),
            # when the author was told that an abandoned draft may go; empty again after a save
            field(type="date", name="warned"),
            # gzipped projects, oldest first; `versions` tells what each of them is
            field(type="file", name="files", maxSelect=10, maxSize=25 << 20, mimeTypes=[], thumbs=[], protected=True),
            # [{rev, file, time, bytes, pics: [hash]}]: up to 6 x 4000 hashes
            field(type="json", name="versions", maxSize=2 << 20),
            *stamps(),
        ],
        "indexes": [
            "CREATE UNIQUE INDEX `idx_cyoa_projects_ug` ON `cyoa_projects` (`user`, `game`)",
            "CREATE INDEX `idx_cyoa_projects_saved` ON `cyoa_projects` (`saved`)",
        ],
    },
    {
        "name": "cyoa_project_pics", "type": "base", **RULES,
        "fields": [
            owner(),
            # first 16 bytes of sha256
            field(type="text", name="hash", min=32, max=32, pattern="^[0-9a-f]{32}$", required=True),
            field(type="number", name="size", onlyInt=True, min=0),
            field(type="file", name="file", maxSelect=1, maxSize=5 << 20, mimeTypes=[], thumbs=[], protected=True),
            *stamps(),
        ],
        "indexes": [
            "CREATE UNIQUE INDEX `idx_cyoa_project_pics_uh` ON `cyoa_project_pics` (`user`, `hash`)",
            "CREATE INDEX `idx_cyoa_project_pics_uc` ON `cyoa_project_pics` (`user`, `created`)",
        ],
    },
]


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    for payload in PAYLOADS:
        name = payload["name"]
        existing = pb.collection(name)
        if existing:
            print(f"{name}: already exists (id={existing['id']}), nothing to do")
            print("  fields:", [f["name"] for f in existing["fields"]])
            continue
        print(f"will create {name}:")
        print(json.dumps(payload, indent=2))
        if args.apply:
            print(f"{name}: created (id={pb.create_collection(payload).get('id')})")
    if not args.apply:
        print("dry-run: nothing written (add --apply)")


if __name__ == "__main__":
    main()
