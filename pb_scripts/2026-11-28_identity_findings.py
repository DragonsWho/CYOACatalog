#!/usr/bin/env python3
"""Create identity_findings: catalogue duplicates merged automatically, waiting for a human check.

Why: the identity tool (CYOA Harvester tools/identity) finds duplicate cards / old versions in the
catalogue and merges them reversibly (merge journal on the pipeline box). Each merge leaves a row
here; the Duplicates tab (/moderator/dupes, identity_dupes.go) lists the pending ones. "Confirm"
closes the row; "Not a duplicate" marks it revert_requested and the identity tool rolls the merge
back on its next run. Queue rows do not need this collection (their data.identity carries the same).
Server-only (every rule null): only identity_dupes.go and the pipeline (superuser) touch it.

Undo: delete the collection in the admin UI (/_/).

  make pb-local S=pb_scripts/2026-11-28_identity_findings.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import connect  # noqa: E402

PAYLOAD = {
    "name": "identity_findings", "type": "base",
    "listRule": None, "viewRule": None, "createRule": None, "updateRule": None, "deleteRule": None,
    "fields": [
        {"name": "kind", "type": "text", "required": True, "max": 20},
        {"name": "relation", "type": "text", "required": True, "max": 40},
        {"name": "subject", "type": "text", "required": True, "max": 64},
        {"name": "subject_title", "type": "text", "required": False, "max": 500},
        {"name": "target", "type": "text", "required": False, "max": 64},
        {"name": "target_title", "type": "text", "required": False, "max": 500},
        {"name": "confidence", "type": "number", "required": False},
        {"name": "evidence", "type": "text", "required": False, "max": 4000},
        {"name": "by", "type": "text", "required": False, "max": 40},
        {"name": "action", "type": "text", "required": False, "max": 64},
        {"name": "undo", "type": "json", "required": False, "maxSize": 1 << 16},
        {"name": "status", "type": "select", "required": True, "maxSelect": 1,
         "values": ["pending", "confirmed", "revert_requested", "reverted"]},
        {"name": "decided_by", "type": "text", "required": False, "max": 64},
        {"name": "decided_at", "type": "date", "required": False},
        {"name": "note", "type": "text", "required": False, "max": 2000},
        {"name": "created", "type": "autodate", "onCreate": True, "onUpdate": False},
        {"name": "updated", "type": "autodate", "onCreate": True, "onUpdate": True},
    ],
    "indexes": [
        "CREATE INDEX `idx_identity_findings_status` ON `identity_findings` (`status`, `created`)",
        "CREATE INDEX `idx_identity_findings_subject` ON `identity_findings` (`subject`)",
    ],
}


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    if pb.collection(PAYLOAD["name"]):
        print("identity_findings exists: nothing to do")
        return
    print("will create identity_findings (server-only rules)")
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return
    col = pb.create_collection(PAYLOAD)
    print("created identity_findings", col["id"])


if __name__ == "__main__":
    main()
