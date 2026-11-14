#!/usr/bin/env python3
"""Add tags to tr_projects: the catalog tags a game gets when it joins the translation desk.

Why: tags (and with them the rating) were chosen only at release, when the catalog card was built.
The desk then had no rating, so the /translate hub showed NSFW games in SFW mode and past the age
gate (user report 2026-11-06). Now desk.py picks the tags when the game is added; the desk shows
them and filters by the site's SFW/NSFW switch; the release card reuses them.
  tags  relation → tags, multiple, optional
tr_tags.go reads this field: without it the desk falls back to the linked card's tags (most
projects have none → treated as NSFW). Backfill: `desk.py tags --all --apply`.
Undo: delete the field in the admin UI (/_/ → tr_projects).

  make pb-local S=pb_scripts/2026-11-10_tr_project_tags.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import backup_collection, connect  # noqa: E402

COLLECTION = "tr_projects"


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    col = pb.collection(COLLECTION)
    tags = pb.collection("tags")
    if col is None or tags is None:
        sys.exit("[FATAL] no tr_projects or tags collection")
    have = {f["name"]: f for f in col["fields"]}
    if "tags" in have:
        if have["tags"]["type"] != "relation" or have["tags"].get("collectionId") != tags["id"]:
            sys.exit("[FATAL] tr_projects.tags exists but is not a relation to tags")
        print("tr_projects.tags already exists — nothing to do")
        return
    field = {"name": "tags", "type": "relation", "required": False, "collectionId": tags["id"],
             "cascadeDelete": False, "minSelect": 0, "maxSelect": 999}
    print("will add tr_projects.tags (relation → tags, multiple)")
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return
    print("backup:", backup_collection(pb, COLLECTION))
    # PocketBase replaces `fields` as a whole: send them all, the new one at the end.
    pb.update_collection(col["id"], {"fields": col["fields"] + [field]})
    print("done")


if __name__ == "__main__":
    main()
