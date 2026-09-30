#!/usr/bin/env python3
"""Create the translation desk collections (tr_members, tr_projects, tr_edits, tr_comments,
tr_glossary, tr_progress).

Why: proofreaders review machine translations of games on /translate. A game is a list of text
units (source + current translation) stored as files in R2; everything people do on top of it
lives here: members and their roles, projects (one per game per week), suggested/accepted edits
with votes, comments (per unit, per suggestion, or on the wall: wishes, "text in image", layout
reports), the glossary and per-user reading progress + "done" sign-offs. All collections are
server-only (every rule null): tr_desk.go reads and writes them through the privileged app. Without
them the binary still starts; the /api/tr endpoints answer 503 "run the schema script".

Undo: delete the six collections in the admin UI (/_/). Nothing else references them.

  make pb-local S=pb_scripts/2026-09-29_translation_desk.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import connect  # noqa: E402

USERS_ID = "_pb_users_auth_"
KEY_MAX = 48
UNIT_MAX = 200
# ICC description fields hold HTML and can be long; text max=0 would silently mean 5000.
TEXT_MAX = 60000


def text(name, max_len, required=False, **kw):
    return {"name": name, "type": "text", "required": required, "max": max_len, **kw}


def json_field(name, max_size):
    return {"name": name, "type": "json", "required": False, "maxSize": max_size}


def select(name, values, required=True):
    return {"name": name, "type": "select", "required": required, "maxSelect": 1, "values": values}


def user_rel(name, required=False):
    return {"name": name, "type": "relation", "required": required, "collectionId": USERS_ID,
            "maxSelect": 1, "cascadeDelete": False}


def autodates():
    return [
        {"name": "created", "type": "autodate", "onCreate": True, "onUpdate": False},
        {"name": "updated", "type": "autodate", "onCreate": True, "onUpdate": True},
    ]


def server_only(name, fields, indexes):
    return {
        "name": name, "type": "base",
        "listRule": None, "viewRule": None,
        "createRule": None, "updateRule": None, "deleteRule": None,
        "fields": [*fields, *autodates()],
        "indexes": indexes,
    }


PAYLOADS = [
    server_only("tr_members", [
        {**user_rel("user", required=True), "cascadeDelete": True},
        select("role", ["member", "trusted", "coordinator"]),
        # languages the member reads natively, e.g. ["ko"]; informational
        json_field("langs", 2000),
    ], [
        "CREATE UNIQUE INDEX `idx_tr_members_user` ON `tr_members` (`user`)",
    ]),
    server_only("tr_projects", [
        text("key", KEY_MAX, required=True),
        text("title", 300, required=True),
        select("kind", ["icc", "static"]),
        text("src_lang", 16, required=True),
        text("dst_lang", 16, required=True),
        select("status", ["draft", "active", "frozen", "published", "archived"]),
        # ISO week the game was put up, e.g. 2026-W40
        text("week", 10),
        {"name": "deadline", "type": "date", "required": False},
        # catalog game id of the original (optional)
        text("game", 20),
        # icc: hosted game URL (the desk adds ?__tr=1); static: bundle key of the static viewer
        text("play_url", 500),
        text("static_key", 64),
        # chat thread slug (/chat/t/<slug>)
        text("chat", 120),
        text("notes", 5000),
        # store names (R2 tr-desk/<key>/...) of the source units and the machine translation
        text("source_file", 120),
        text("base_file", 120),
        # names shown on the published card, filled on publish
        json_field("credits", 20000),
    ], [
        "CREATE UNIQUE INDEX `idx_tr_projects_key` ON `tr_projects` (`key`)",
        "CREATE INDEX `idx_tr_projects_status` ON `tr_projects` (`status`)",
    ]),
    server_only("tr_edits", [
        text("project", KEY_MAX, required=True),
        text("unit", UNIT_MAX, required=True),
        text("text", TEXT_MAX),
        text("reason", 2000),
        user_rel("author"),
        select("status", ["open", "accepted", "rejected", "reverted", "superseded"]),
        # human = typed in the unit card, quick = "bad \\ good \\ why" box, pack = LLM batch from
        # wishes, bulk = glossary find/replace, llm = machine re-translation
        select("source", ["human", "quick", "pack", "bulk", "llm"]),
        text("pack", 40),
        # user id → +1 / -1
        json_field("votes", 200000),
        {"name": "score", "type": "number", "required": False},
        user_rel("decided_by"),
        {"name": "decided_at", "type": "date", "required": False},
        # the unit's text right before this edit was applied (for the history view)
        text("prev", TEXT_MAX),
    ], [
        "CREATE INDEX `idx_tr_edits_unit` ON `tr_edits` (`project`, `unit`)",
        "CREATE INDEX `idx_tr_edits_status` ON `tr_edits` (`project`, `status`)",
        "CREATE INDEX `idx_tr_edits_updated` ON `tr_edits` (`project`, `updated`)",
    ]),
    server_only("tr_comments", [
        text("project", KEY_MAX, required=True),
        # empty = wall post (not tied to a line)
        text("unit", UNIT_MAX),
        # id of the tr_edits suggestion this replies to (optional)
        text("edit", 20),
        select("kind", ["comment", "wish", "image_text", "layout", "unmatched"]),
        text("text", 4000, required=True),
        user_rel("author"),
        {"name": "resolved", "type": "bool", "required": False},
    ], [
        "CREATE INDEX `idx_tr_comments_project` ON `tr_comments` (`project`, `updated`)",
        "CREATE INDEX `idx_tr_comments_unit` ON `tr_comments` (`project`, `unit`)",
    ]),
    server_only("tr_glossary", [
        text("project", KEY_MAX, required=True),
        # term = names/words, point = point type names, id = ICC object/row ids (renamed on export)
        select("kind", ["term", "point", "id"]),
        text("src", 500, required=True),
        text("dst", 500, required=True),
        # target-side variants that should become dst ("Orcs, orks"), used by find/replace
        text("wrong", 500),
        text("note", 1000),
        user_rel("author"),
    ], [
        "CREATE INDEX `idx_tr_glossary_project` ON `tr_glossary` (`project`)",
    ]),
    server_only("tr_progress", [
        text("project", KEY_MAX, required=True),
        {**user_rel("user", required=True), "cascadeDelete": True},
        # unit ids this user has seen rendered in the game
        json_field("seen", 2_000_000),
        {"name": "signed_at", "type": "date", "required": False},
    ], [
        "CREATE UNIQUE INDEX `idx_tr_progress_pu` ON `tr_progress` (`project`, `user`)",
    ]),
]


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    missing = [p for p in PAYLOADS if not pb.collection(p["name"])]
    if not missing:
        print("all translation desk collections exist — nothing to do")
        return
    for p in missing:
        print(f"will create {p['name']} (server-only rules)")
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return
    for p in missing:
        col = pb.create_collection(p)
        print("created", p["name"], col["id"])
    print("done")


if __name__ == "__main__":
    main()
