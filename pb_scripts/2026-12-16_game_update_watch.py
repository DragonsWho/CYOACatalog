#!/usr/bin/env python3
"""Waiting for updates: `library.wait_at`, `users.notify_liked_updates`, notification type `game_updated`.

Why: a player rings the bell on a game (Favorites → "Waiting for updates"); when the game's update date
(`games.game_updated_at`) moves, the server writes a bell row and a push to everyone waiting for it, and to
players who asked in their profile to hear about updates of every game they liked.
  - library.wait_at (date): since when the player waits for an update of this game; empty = not waiting.
  - users.notify_liked_updates (bool): the profile switch "Notify me when a game I liked is updated".
  - notifications.type += "game_updated": the bell row of such an update.
Only additions: no field is renamed, retyped or removed; existing records stay as they are.
Undo: remove the two fields and the select value in the admin UI (/_/), or PATCH the printed backups back.

  make pb-local S=pb_scripts/2026-12-16_game_update_watch.py [APPLY=1]
  make pb-prod  S=pb_scripts/2026-12-16_game_update_watch.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import backup_collection, connect  # noqa: E402

NEW_FIELDS = {
    "library": {"name": "wait_at", "type": "date", "required": False, "hidden": False, "presentable": False, "system": False},
    "users": {"name": "notify_liked_updates", "type": "bool", "required": False, "hidden": False, "presentable": False, "system": False},
}
TYPE_VALUE = "game_updated"


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    plans: list[tuple[str, dict, str]] = []  # (collection id, patch, what)

    for name, field in NEW_FIELDS.items():
        col = pb.collection(name)
        if col is None:
            sys.exit(f"[FATAL] no collection {name}")
        if any(f["name"] == field["name"] for f in col["fields"]):
            print(f"{name}.{field['name']}: already exists, nothing to do")
            continue
        # PocketBase replaces `fields` as a whole: keep the existing ones (with their ids), append the new one
        plans.append((name, {"fields": col["fields"] + [field]}, f"add {name}.{field['name']} ({field['type']}, optional)"))

    notes = pb.collection("notifications")
    if notes is None:
        sys.exit("[FATAL] no collection notifications")
    fields = [dict(f) for f in notes["fields"]]
    tf = next((f for f in fields if f["name"] == "type"), None)
    if tf is None or tf.get("type") != "select":
        sys.exit("[FATAL] notifications.type is not a select")
    if TYPE_VALUE in tf.get("values", []):
        print(f"notifications.type: '{TYPE_VALUE}' already there, nothing to do")
    else:
        tf["values"] = [*tf["values"], TYPE_VALUE]
        plans.append(("notifications", {"fields": fields}, f"add '{TYPE_VALUE}' to notifications.type (now {tf['values']})"))

    if not plans:
        return
    for _, _, what in plans:
        print("will", what)
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return
    for name, patch, what in plans:
        print("backup:", backup_collection(pb, name))
        pb.update_collection(name, patch)
        print("done:", what)


if __name__ == "__main__":
    main()
