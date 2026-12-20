#!/usr/bin/env python3
"""Create `game_drafts` and `game_draft_pages`: catalog cards "in progress" on /create.

Why: a long static used to go up in ONE request – every page compressed at once in the tab (froze it),
then one multipart over the edge proxy's ~100 MB limit (failed or hung). Now each page is compressed
on its own and uploaded as its own record into a draft; the author can close the tab and come back,
add pages later, reorder, and publish when ready. The server (game_drafts.go) builds the `games`
record from the draft on publish. The draft stays afterwards as the archive of original page files.

NEW collections only; existing ones (games, authors, tags, users) are not touched.
Rules: a draft and its pages belong to their author; nobody else can list, read or change them.
Status / published game / error are written by the server only.
Undo: delete both collections in the admin UI (authors lose unpublished drafts; published games stay).

  make pb-local S=pb_scripts/2026-12-20_game_drafts.py [APPLY=1]
  make pb-prod  S=pb_scripts/2026-12-20_game_drafts.py [APPLY=1]
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import connect  # noqa: E402

USERS_ID = "_pb_users_auth_"
IMAGE_MIMES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]
SOURCE_MIMES = IMAGE_MIMES + ["image/bmp", "image/x-ms-bmp", "image/tiff"]

OWN = "@request.auth.id != '' && user = @request.auth.id"
SERVER_ONLY = ("@request.body.status:isset = false && @request.body.game:isset = false"
               " && @request.body.error:isset = false")
DRAFT_RULES = {
    "listRule": OWN,
    "viewRule": OWN,
    "createRule": "@request.auth.id != '' && @request.body.user = @request.auth.id && " + SERVER_ONLY,
    # editable only while editing; never handed to someone else
    "updateRule": OWN + " && status = 'editing' && " + SERVER_ONLY
                  + " && (@request.body.user:isset = false || @request.body.user = @request.auth.id)",
    # a published draft is the archive of the original pages: kept
    "deleteRule": OWN + " && status = 'editing'",
}

PAGE_OWN = "@request.auth.id != '' && draft.user = @request.auth.id"
PAGE_EDITABLE = PAGE_OWN + " && draft.status = 'editing'"
PAGE_RULES = {
    "listRule": PAGE_OWN,
    "viewRule": PAGE_OWN,
    "createRule": PAGE_EDITABLE + " && @request.body.size:isset = false",
    "updateRule": PAGE_EDITABLE + " && @request.body.draft:isset = false && @request.body.size:isset = false",
    "deleteRule": PAGE_EDITABLE,
}


def field(**kw):
    return {"hidden": False, "presentable": False, "system": False, "required": False, **kw}


def stamps():
    return [field(type="autodate", name="created", onCreate=True, onUpdate=False),
            field(type="autodate", name="updated", onCreate=True, onUpdate=True)]


def file_field(name, max_size, mimes):
    return field(type="file", name=name, maxSelect=1, maxSize=max_size, mimeTypes=mimes,
                 thumbs=[], protected=False)


def drafts_payload(games_id, authors_id, tags_id):
    return {
        "name": "game_drafts", "type": "base", **DRAFT_RULES,
        "fields": [
            field(type="relation", name="user", collectionId=USERS_ID, cascadeDelete=True,
                  minSelect=0, maxSelect=1, required=True),
            # editing → publishing → published; a failed publish returns to editing with `error`
            field(type="select", name="status", values=["editing", "publishing", "published"], maxSelect=1),
            # explicit max everywhere: 0 would mean PB's default 5000
            field(type="text", name="title", max=300),
            field(type="text", name="description", max=10000),
            field(type="select", name="img_or_link", values=["img", "link"], maxSelect=1),
            field(type="text", name="iframe_url", max=2000),
            field(type="relation", name="authors", collectionId=authors_id, cascadeDelete=False,
                  minSelect=0, maxSelect=50),
            field(type="relation", name="tags", collectionId=tags_id, cascadeDelete=False,
                  minSelect=0, maxSelect=200),
            field(type="bool", name="original"),
            file_field("image", 5242880, IMAGE_MIMES + ["image/svg+xml"]),
            field(type="text", name="image_base64", max=20000),
            # set by the server on publish; a deleted game leaves the draft (and its originals) in place
            field(type="relation", name="game", collectionId=games_id, cascadeDelete=False,
                  minSelect=0, maxSelect=1),
            field(type="text", name="error", max=2000),
            *stamps(),
        ],
        "indexes": [
            "CREATE INDEX `idx_game_drafts_user` ON `game_drafts` (`user`, `status`)",
        ],
    }


def pages_payload(drafts_id):
    return {
        "name": "game_draft_pages", "type": "base", **PAGE_RULES,
        "fields": [
            field(type="relation", name="draft", collectionId=drafts_id, cascadeDelete=True,
                  minSelect=0, maxSelect=1, required=True),
            field(type="number", name="pos"),
            # what the game page shows: lossless WebP, or the original file when that is smaller
            file_field("page", 104857600, IMAGE_MIMES),
            # small blurry WebP shown while the page loads
            file_field("preview", 5242880, ["image/webp", "image/jpeg", "image/png"]),
            # the uploaded original, only when `page` is a converted copy
            file_field("source", 104857600, SOURCE_MIMES),
            field(type="number", name="width", onlyInt=True, min=0),
            field(type="number", name="height", onlyInt=True, min=0),
            field(type="text", name="name", max=255),
            # a tall original split into parts: shared group id, part number from 1
            field(type="text", name="group", max=64),
            field(type="number", name="cut", onlyInt=True, min=0),
            # bytes stored by this record, counted by the server (per-draft storage cap)
            field(type="number", name="size", onlyInt=True, min=0),
            *stamps(),
        ],
        "indexes": [
            "CREATE INDEX `idx_game_draft_pages_draft` ON `game_draft_pages` (`draft`, `pos`)",
        ],
    }


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    ids = {}
    for name in ("games", "authors", "tags"):
        c = pb.collection(name)
        if c is None:
            sys.exit(f"[FATAL] no `{name}` collection")
        ids[name] = c["id"]

    drafts = pb.collection("game_drafts")
    pages = pb.collection("game_draft_pages")
    for c in (drafts, pages):
        if c:
            print(f"{c['name']}: already exists (id={c['id']}), nothing to do")
            print("  fields:", [f["name"] for f in c["fields"]])
    if drafts and pages:
        return

    if not drafts:
        p = drafts_payload(ids["games"], ids["authors"], ids["tags"])
        print("will create game_drafts:")
        print(json.dumps(p, indent=2))
    if not pages:
        print("will create game_draft_pages:")
        print(json.dumps(pages_payload(drafts["id"] if drafts else "<game_drafts id>"), indent=2))
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return

    if not drafts:
        drafts = pb.create_collection(drafts_payload(ids["games"], ids["authors"], ids["tags"]))
        print(f"game_drafts: created (id={drafts.get('id')})")
    if not pages:
        res = pb.create_collection(pages_payload(drafts["id"]))
        print(f"game_draft_pages: created (id={res.get('id')})")


if __name__ == "__main__":
    main()
