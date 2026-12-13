#!/usr/bin/env python3
"""Create `library`, `library_folders`, `library_meta`: the private shelf of Favorites 2.0.

Why: Favorites 2.0 keeps per-game private marks (Want to play, like date, note, tier, folders), the viewer's
folders and one per-user record (shelf notebook, "My order", settings). One row per game so a change writes
that row only; the notebook and the order live apart and are saved with a delay, never per keystroke.

NEW collections only; existing ones (games, users, builds…) are not touched. Likes stay in `games.upvotes`;
`library.liked_at` only remembers when a like was given (from the release on).
Rules: every record belongs to its user; nobody else can list, read or change it.
Undo: delete the three collections in the admin UI (the players lose their folders, notes and tiers).

  make pb-local S=pb_scripts/2026-12-13_library_collections.py [APPLY=1]
  make pb-prod  S=pb_scripts/2026-12-13_library_collections.py [APPLY=1]
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import connect  # noqa: E402

USERS_ID = "_pb_users_auth_"

OWN = "@request.auth.id != '' && user = @request.auth.id"
CREATE = "@request.auth.id != '' && @request.body.user = @request.auth.id"
# the owner may change a record but never hand it to someone else
UPDATE = OWN + " && (@request.body.user:isset = false || @request.body.user = @request.auth.id)"
RULES = {"listRule": OWN, "viewRule": OWN, "createRule": CREATE, "updateRule": UPDATE, "deleteRule": OWN}


def field(**kw):
    return {"hidden": False, "presentable": False, "system": False, "required": False, **kw}


def user_field():
    return field(type="relation", name="user", collectionId=USERS_ID, cascadeDelete=True,
                 minSelect=0, maxSelect=1, required=True)


def stamps():
    return [field(type="autodate", name="created", onCreate=True, onUpdate=False),
            field(type="autodate", name="updated", onCreate=True, onUpdate=True)]


def payloads(games_id: str) -> list[dict]:
    return [
        {
            "name": "library", "type": "base", **RULES,
            "fields": [
                user_field(),
                # a deleted game takes its shelf rows along; merges move rows like likes (merge_versions)
                field(type="relation", name="game", collectionId=games_id, cascadeDelete=True,
                      minSelect=0, maxSelect=1, required=True),
                field(type="date", name="want_at"),
                field(type="date", name="liked_at"),
                field(type="number", name="rating", onlyInt=True, min=1, max=10),
                # folder ids of library_folders (labels: a game can be in several)
                field(type="json", name="folders", maxSize=4096),
                # explicit max: 0 would mean PB's default 5000
                field(type="text", name="note", max=2000),
                *stamps(),
            ],
            "indexes": [
                "CREATE UNIQUE INDEX `idx_library_user_game` ON `library` (`user`, `game`)",
            ],
        },
        {
            "name": "library_folders", "type": "base", **RULES,
            "fields": [
                user_field(),
                field(type="text", name="name", min=1, max=40, required=True),
                field(type="text", name="color", max=7, pattern="^#[0-9a-fA-F]{6}$"),
                field(type="number", name="pos", onlyInt=True),
                *stamps(),
            ],
            "indexes": [
                "CREATE INDEX `idx_library_folders_user` ON `library_folders` (`user`)",
            ],
        },
        {
            "name": "library_meta", "type": "base", **RULES,
            "fields": [
                user_field(),
                # the shelf notebook ("My notes"): plain text with @game links
                field(type="text", name="desk", max=20000),
                # "My order": {"<folder id>|none|all": [game ids]}
                field(type="json", name="orders", maxSize=262144),
                # tier cover size, notes under cards, Move to Played after a build, …
                field(type="json", name="prefs", maxSize=8192),
                *stamps(),
            ],
            "indexes": [
                "CREATE UNIQUE INDEX `idx_library_meta_user` ON `library_meta` (`user`)",
            ],
        },
    ]


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    games = pb.collection("games")
    if games is None:
        sys.exit("[FATAL] no `games` collection")
    todo = []
    for p in payloads(games["id"]):
        existing = pb.collection(p["name"])
        if existing:
            print(f"{p['name']}: already exists (id={existing['id']}), nothing to do")
            print("  fields:", [f["name"] for f in existing["fields"]])
            print("  indexes:", existing.get("indexes"))
        else:
            todo.append(p)
    if not todo:
        return
    for p in todo:
        print(f"will create {p['name']}:")
        print(json.dumps(p, indent=2))
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return
    for p in todo:
        res = pb.create_collection(p)
        print(f"{p['name']}: created (id={res.get('id')})")


if __name__ == "__main__":
    main()
