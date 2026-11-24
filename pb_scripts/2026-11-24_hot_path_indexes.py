#!/usr/bin/env python3
"""Add indexes for the game page's hot queries: comments by game, tag votes by game, notifications by recipient.

Why: the 2026-11-24 CPU profile of the 1 vCPU droplet is mostly SQLite walking B-tree pages, and
these three collections had NO index at all. Every game page filters `comments` by `game` (list,
two chip counts, replies, likes, static notes: ~5 full scans of ~12.8k rows, many of them long
builds) and `game_tag_votes` by `gameId` (14.4k rows); the bell and chat filter `notifications` by
`recipient` (+ `read`). Indexes change no data and no API behaviour, only how SQLite finds rows.
Cost: a little disk and a little extra work per insert.

Undo: remove the index in the admin UI (/_/ → collection → "Unique constraints and indexes"),
or restore the backup in pb_scripts/.backups/.

  make pb-local S=pb_scripts/2026-11-24_hot_path_indexes.py [APPLY=1]
  make pb-prod  S=pb_scripts/2026-11-24_hot_path_indexes.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import backup_collection, connect  # noqa: E402

# collection -> [(index name, CREATE INDEX statement)]
WANTED = {
    "comments": [
        ("idx_comments_game_created",
         "CREATE INDEX `idx_comments_game_created` ON `comments` (`game`, `created`)"),
    ],
    "game_tag_votes": [
        ("idx_game_tag_votes_game_tag",
         "CREATE INDEX `idx_game_tag_votes_game_tag` ON `game_tag_votes` (`gameId`, `tagId`)"),
    ],
    "notifications": [
        ("idx_notifications_recipient_read",
         "CREATE INDEX `idx_notifications_recipient_read` ON `notifications` (`recipient`, `read`)"),
    ],
}


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    plan = []
    for name, wanted in WANTED.items():
        col = pb.collection(name)
        if col is None:
            print(f"[skip] no collection {name}")
            continue
        fields = {f["name"] for f in col["fields"]}
        existing = col.get("indexes") or []
        add = []
        for idx_name, sql in wanted:
            if any(f"`{idx_name}`" in i or f" {idx_name} " in i for i in existing):
                print(f"{name}: {idx_name} already exists")
                continue
            cols = [c.strip("` ") for c in sql.split("(", 1)[1].rstrip(")").split(",")]
            missing = [c for c in cols if c not in fields]
            if missing:
                sys.exit(f"[FATAL] {name}: no field(s) {missing} for {idx_name}")
            add.append(sql)
        if add:
            plan.append((name, col, existing, add))

    if not plan:
        print("nothing to do")
        return
    for name, _, _, add in plan:
        for sql in add:
            print(f"will add on {name}: {sql}")
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return

    for name, col, existing, add in plan:
        print("backup:", backup_collection(pb, name))
        # PATCH only `indexes`; PocketBase replaces the list as a whole, so keep the existing ones.
        pb.update_collection(col["id"], {"indexes": existing + add})
        print(f"{name}: done")


if __name__ == "__main__":
    main()
