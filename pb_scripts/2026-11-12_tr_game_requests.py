#!/usr/bin/env python3
"""Create tr_game_requests: players suggest games to translate (/translate/requests).

Why: anyone (even signed out) posts a link to a game and a comment; nothing is accepted
automatically – moderators take requests one by one (tr_requests.go). A second post of the same
link adds a vote instead of a new row. Server-only (every rule null): only tr_requests.go reads
and writes it, so ip_hash never leaves the server.

Undo: delete the collection in the admin UI (/_/).

  make pb-local S=pb_scripts/2026-11-12_tr_game_requests.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import connect  # noqa: E402

PAYLOAD = {
    "name": "tr_game_requests", "type": "base",
    "listRule": None, "viewRule": None, "createRule": None, "updateRule": None, "deleteRule": None,
    "fields": [
        {"name": "url", "type": "text", "required": True, "max": 1000},
        {"name": "url_key", "type": "text", "required": True, "max": 1000},
        {"name": "comment", "type": "text", "required": False, "max": 2000},
        {"name": "src_lang", "type": "text", "required": False, "max": 8},
        {"name": "user", "type": "relation", "required": False, "collectionId": "_pb_users_auth_",
         "maxSelect": 1, "cascadeDelete": False},
        {"name": "ip_hash", "type": "text", "required": False, "max": 64},
        {"name": "status", "type": "select", "required": True, "maxSelect": 1,
         "values": ["open", "taken", "done", "declined"]},
        {"name": "note", "type": "text", "required": False, "max": 2000},
        {"name": "project", "type": "text", "required": False, "max": 64},
        {"name": "handled_by", "type": "relation", "required": False, "collectionId": "_pb_users_auth_",
         "maxSelect": 1, "cascadeDelete": False},
        {"name": "votes", "type": "number", "required": False, "onlyInt": True, "min": 0},
        {"name": "voters", "type": "json", "required": False, "maxSize": 1 << 16},
        {"name": "created", "type": "autodate", "onCreate": True, "onUpdate": False},
        {"name": "updated", "type": "autodate", "onCreate": True, "onUpdate": True},
    ],
    "indexes": [
        "CREATE INDEX `idx_tr_game_requests_status` ON `tr_game_requests` (`status`, `created`)",
        "CREATE INDEX `idx_tr_game_requests_url` ON `tr_game_requests` (`url_key`)",
        "CREATE INDEX `idx_tr_game_requests_ip` ON `tr_game_requests` (`ip_hash`, `created`)",
    ],
}


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    if pb.collection(PAYLOAD["name"]):
        print("tr_game_requests exists: nothing to do")
        return
    print("will create tr_game_requests (server-only rules)")
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return
    col = pb.create_collection(PAYLOAD)
    print("created tr_game_requests", col["id"])


if __name__ == "__main__":
    main()
