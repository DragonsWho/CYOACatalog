#!/usr/bin/env python3
"""Add release-date backfill fields to `games`: precision, source, evidence URL, latest version date.

Why: `games.release_date` is being backfilled from first mentions online (Reddit, 4chan, Wayback,
Neocities upload log, collector archives). Most dates are not exact, so the card says "2019",
"~2019" or "2020 or earlier" (precision) and the game page names where the date came from (source) with a link to the post,
thread or snapshot (ref).
`latest_version_date` is the last meaningful update of the game itself (new version, new content) –
unlike `game_updated_at`, which is the on-site "Updated" bump and drives the badge.
Read by src/components/ReleaseDate/ (fields are optional; empty = hand-entered exact date).
Also adds an index on release_date for the "by release date" catalog order.

Undo: remove the four fields and the index in the admin UI (/_/ → games), or PATCH the backup back.

  make pb-local S=pb_scripts/2026-11-24_release_date_fields.py [APPLY=1]
  make pb-prod  S=pb_scripts/2026-11-24_release_date_fields.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import backup_collection, connect  # noqa: E402

COLLECTION = "games"
FIELDS = [
    {"name": "release_date_precision", "type": "select", "required": False, "maxSelect": 1,
     "values": ["day", "month", "half", "before"]},
    {"name": "release_date_source", "type": "text", "required": False, "max": 32},
    {"name": "release_date_ref", "type": "url", "required": False},
    {"name": "latest_version_date", "type": "date", "required": False},
]
INDEX = "CREATE INDEX `idx_games_release_date` ON `games` (`release_date`)"


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    col = pb.collection(COLLECTION)
    if col is None:
        sys.exit(f"[FATAL] no collection {COLLECTION}")
    if not any(f["name"] == "release_date" for f in col["fields"]):
        sys.exit("[FATAL] games.release_date is missing – this script only adds the companions")

    have = {f["name"] for f in col["fields"]}
    add = [f for f in FIELDS if f["name"] not in have]
    indexes = list(col.get("indexes") or [])
    add_index = not any("idx_games_release_date" in i for i in indexes)

    if not add and not add_index:
        print("all fields and the index already exist — nothing to do")
        return
    for f in add:
        print(f"will add {COLLECTION}.{f['name']} ({f['type']})")
    if add_index:
        print(f"will add index: {INDEX}")
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return

    print("backup:", backup_collection(pb, COLLECTION))
    # PocketBase replaces `fields` and `indexes` as a whole: keep the existing ones (with ids).
    patch = {"fields": col["fields"] + add}
    if add_index:
        patch["indexes"] = indexes + [INDEX]
    pb.update_collection(col["id"], patch)
    print("done")


if __name__ == "__main__":
    main()
