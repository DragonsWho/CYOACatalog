#!/usr/bin/env python3
"""Game versions inside one card: version label/notes on `games`, date/notes/page meta on `game_variants`.

Why: a game with several versions (v1, v3, a revised edition) is ONE catalog card. The newest version
stays inline in `games` (catalog cover, likes, comments, tags); older versions are `game_variants` rows
with the original's language and a non-empty `version_label` (the variants collection already has
that field and the unique index (game, language, version_label)). The game page switches versions
in place, like languages. These fields only make the switcher richer:

  games.version_label          label of the inline (newest) version, e.g. "v3"; empty -> "Latest"
  games.version_notes          changelog of the inline version (short, plain text)
  game_variants.release_date   when this version came out (games.release_date = first version,
                               games.latest_version_date = inline version, see release-date spec)
  game_variants.version_notes  changelog of this version
  game_variants.cyoa_pages_meta  page sizes/chapters of a static version (same shape as games')
  game_variants.created/updated  autodate (PB does not add them to API-created collections)

Also raises game_variants.cyoa_pages / cyoa_pages_preview maxSelect 99 -> 300 to match games, so a
long static version can be moved into a variant without dropping pages.

Read by src/components/CyoaPage/VersionSwitcher.tsx + GameDetails (all optional: missing fields mean
"no date / no notes", the switcher works without them).

Undo: remove the added fields in the admin UI (/_/), set maxSelect back to 99, or PATCH the backup
from pb_scripts/.backups/ back.

  make pb-local S=pb_scripts/2026-11-24_game_versions_fields.py [APPLY=1]
  make pb-prod  S=pb_scripts/2026-11-24_game_versions_fields.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import backup_collection, connect  # noqa: E402

ADD = {
    "games": [
        {"name": "version_label", "type": "text", "required": False, "max": 60},
        {"name": "version_notes", "type": "text", "required": False, "max": 4000},
    ],
    "game_variants": [
        {"name": "release_date", "type": "date", "required": False},
        {"name": "version_notes", "type": "text", "required": False, "max": 4000},
        {"name": "cyoa_pages_meta", "type": "json", "required": False, "maxSize": 262144},
        {"name": "created", "type": "autodate", "onCreate": True, "onUpdate": False},
        {"name": "updated", "type": "autodate", "onCreate": True, "onUpdate": True},
    ],
}
# game_variants file fields that must hold as many files as games' ones
RAISE_MAX = {"game_variants": {"cyoa_pages": 300, "cyoa_pages_preview": 300}}


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    plans = []
    for name, fields in ADD.items():
        col = pb.collection(name)
        if col is None:
            sys.exit(f"[FATAL] no collection {name}")
        have = {f["name"] for f in col["fields"]}
        add = [f for f in fields if f["name"] not in have]
        raised = []
        for f in col["fields"]:
            want = RAISE_MAX.get(name, {}).get(f["name"])
            if want and int(f.get("maxSelect") or 0) < want:
                raised.append((f["name"], f.get("maxSelect"), want))
        for f in add:
            print(f"will add {name}.{f['name']} ({f['type']})")
        for fname, old, new in raised:
            print(f"will raise {name}.{fname}.maxSelect {old} -> {new}")
        if add or raised:
            plans.append((name, col, add, raised))

    if not plans:
        print("all fields already exist — nothing to do")
        return
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return

    for name, col, add, raised in plans:
        print("backup:", backup_collection(pb, name))
        # PocketBase replaces `fields` as a whole: keep the existing ones (with ids).
        fields = []
        bump = {fname: new for fname, _, new in raised}
        for f in col["fields"]:
            if f["name"] in bump:
                f = {**f, "maxSelect": bump[f["name"]]}
            fields.append(f)
        pb.update_collection(col["id"], {"fields": fields + add})
        print(f"done: {name}")


if __name__ == "__main__":
    main()
