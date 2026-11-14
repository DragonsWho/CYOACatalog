#!/usr/bin/env python3
"""Create markup_edits, markup_votes, markup_flags: crowd markup of static games.

Why: players fix the auto markup of static pages (card frame, name, price, rules, groups).
markup_edits is an append-only log of their edits (only state/decision fields change);
accepted edits are folded into the bundle's patch.<hash>.json by static_markup.go.
markup_votes holds votes/comments on an edit (the head edit of a batch); markup_flags holds
manual moderator decisions (trust / block / protect / freeze) that override the computed level.
Server-only (every rule null): only static_markup.go reads and writes them, so guest keys and
ip_hash never leave the server. Only new collections; nothing existing is touched.

Also creates the agent's account (users, username MarkupAgent, random password nobody keeps):
the night agent's verdicts are stored as decisions of this user (markup_edits.decided_by).

Undo: delete the three collections in the admin UI (/_/), votes first; delete the MarkupAgent user.

  make pb-local S=pb_scripts/2026-11-13_markup_collections.py [APPLY=1]
"""
import secrets
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import connect  # noqa: E402

SERVER_ONLY = {"listRule": None, "viewRule": None, "createRule": None, "updateRule": None, "deleteRule": None}
USERS = "_pb_users_auth_"


def rel(name: str, col: str, required: bool = False) -> dict:
    return {"name": name, "type": "relation", "required": required, "collectionId": col,
            "maxSelect": 1, "cascadeDelete": False}


def text(name: str, mx: int, required: bool = False) -> dict:
    return {"name": name, "type": "text", "required": required, "max": mx}


DATES = [
    {"name": "created", "type": "autodate", "onCreate": True, "onUpdate": False},
    {"name": "updated", "type": "autodate", "onCreate": True, "onUpdate": True},
]

EDITS = {
    "name": "markup_edits", "type": "base", **SERVER_ONLY,
    "fields": [
        text("game", 64, True),           # static bundle key
        {"name": "page", "type": "number", "required": False, "onlyInt": True, "min": 0},
        text("card", 160),                # card id; '' for sec/unsec
        text("op", 16, True),             # op kind: box name cost takes rule unrule add del undel group sec unsec ask mech
        {"name": "data", "type": "json", "required": True, "maxSize": 1 << 15},   # the whole MkOp
        text("batch", 64),                # one player action = one batch
        text("why", 200),
        {"name": "ref", "type": "json", "required": False, "maxSize": 1 << 12},
        rel("user", USERS),               # empty for a guest
        text("guest", 64),                # sha256 of the guest browser key
        text("ip_hash", 64),
        {"name": "state", "type": "select", "required": True, "maxSelect": 1,
         "values": ["proposed", "accepted", "rejected", "withdrawn", "reverted"]},
        rel("decided_by", USERS),         # mod / trusted / the agent's account; empty = accepted unchecked or by votes
        {"name": "decided_at", "type": "date", "required": False},
        text("decided_why", 300),
        {"name": "risk", "type": "json", "required": False, "maxSize": 1 << 10},
        text("supersedes", 32),           # id of the proposed edit this one replaced
        *DATES,
    ],
    "indexes": [
        "CREATE INDEX `idx_markup_edits_game_state` ON `markup_edits` (`game`, `state`)",
        "CREATE INDEX `idx_markup_edits_game_card` ON `markup_edits` (`game`, `card`)",
        "CREATE INDEX `idx_markup_edits_user` ON `markup_edits` (`user`)",
        "CREATE INDEX `idx_markup_edits_guest` ON `markup_edits` (`guest`)",
        "CREATE INDEX `idx_markup_edits_ip` ON `markup_edits` (`ip_hash`, `created`)",
        "CREATE INDEX `idx_markup_edits_batch` ON `markup_edits` (`batch`)",
        "CREATE INDEX `idx_markup_edits_state` ON `markup_edits` (`state`, `created`)",
    ],
}


def votes_payload(edits_id: str) -> dict:
    return {
        "name": "markup_votes", "type": "base", **SERVER_ONLY,
        "fields": [
            rel("edit", edits_id, True),
            rel("user", USERS),
            text("guest", 64),
            text("ip_hash", 64),
            {"name": "v", "type": "number", "required": False, "onlyInt": True, "min": -1, "max": 1},  # 0 = comment only
            text("text", 1000),
            *DATES,
        ],
        "indexes": [
            "CREATE INDEX `idx_markup_votes_edit` ON `markup_votes` (`edit`)",
            "CREATE INDEX `idx_markup_votes_user` ON `markup_votes` (`user`)",
        ],
    }


FLAGS = {
    "name": "markup_flags", "type": "base", **SERVER_ONLY,
    "fields": [
        {"name": "kind", "type": "select", "required": True, "maxSelect": 1,
         "values": ["trust", "block", "protect", "freeze"]},
        text("key", 200, True),           # user id, game key, or game:card:field
        text("value", 64),                # trust: trusted|newbie; protect: all|trusted|mods
        rel("by", USERS),
        text("why", 300),
        {"name": "until", "type": "date", "required": False},
        *DATES,
    ],
    "indexes": [
        "CREATE INDEX `idx_markup_flags_kind_key` ON `markup_flags` (`kind`, `key`)",
    ],
}


AGENT = "MarkupAgent"


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    todo = [n for n in ("markup_edits", "markup_votes", "markup_flags") if not pb.collection(n)]
    agent = pb.records("users", filter=f"username='{AGENT}'", fields="id")
    if not todo and agent:
        print("markup collections and the agent's account exist: nothing to do")
        return
    if todo:
        print("will create (server-only rules):", ", ".join(todo))
    if not agent:
        print(f"will create user {AGENT}")
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return
    if not agent:
        pw = secrets.token_urlsafe(32)
        u = pb.req("POST", "/api/collections/users/records",
                   {"username": AGENT, "name": "Markup agent", "password": pw, "passwordConfirm": pw})
        print("created user", AGENT, u["id"])
    if "markup_edits" in todo:
        print("created markup_edits", pb.create_collection(EDITS)["id"])
    if "markup_votes" in todo:
        edits_id = pb.collection("markup_edits")["id"]
        print("created markup_votes", pb.create_collection(votes_payload(edits_id))["id"])
    if "markup_flags" in todo:
        print("created markup_flags", pb.create_collection(FLAGS)["id"])


if __name__ == "__main__":
    main()
