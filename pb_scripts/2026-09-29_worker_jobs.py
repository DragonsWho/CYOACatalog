#!/usr/bin/env python3
"""Create worker_jobs: the job queue for off-site workers (worker_hub.go).

Why: heavy or slow work (machine translation, image optimisation, game processing) runs on the
maintainer's home server, not on the site's droplet. The site enqueues a job here; the worker
long-polls /api/worker/claim with WORKER_TOKEN, reports progress (renewing its lease), moves files
through the site and finishes with done/fail. Server-only (every rule null): only worker_hub.go
touches it. Without it the binary starts; /api/worker answers 503.

Undo: delete the collection in the admin UI (/_/). Job files live in R2 under worker-jobs/<id>/.

  make pb-local S=pb_scripts/2026-09-29_worker_jobs.py [APPLY=1]
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pblib import connect  # noqa: E402

PAYLOAD = {
    "name": "worker_jobs", "type": "base",
    "listRule": None, "viewRule": None, "createRule": None, "updateRule": None, "deleteRule": None,
    "fields": [
        {"name": "kind", "type": "text", "required": True, "max": 40},
        {"name": "status", "type": "select", "required": True, "maxSelect": 1,
         "values": ["draft", "queued", "running", "done", "failed", "cancelled"]},
        {"name": "payload", "type": "json", "required": False, "maxSize": 1 << 20},
        {"name": "result", "type": "json", "required": False, "maxSize": 1 << 20},
        {"name": "progress", "type": "text", "required": False, "max": 500},
        {"name": "error", "type": "text", "required": False, "max": 4000},
        {"name": "worker", "type": "text", "required": False, "max": 40},
        {"name": "attempts", "type": "number", "required": False, "onlyInt": True, "min": 0},
        {"name": "max_attempts", "type": "number", "required": False, "onlyInt": True, "min": 0},
        {"name": "lease_until", "type": "date", "required": False},
        {"name": "finished", "type": "date", "required": False},
        {"name": "created_by", "type": "relation", "required": False, "collectionId": "_pb_users_auth_",
         "maxSelect": 1, "cascadeDelete": False},
        {"name": "created", "type": "autodate", "onCreate": True, "onUpdate": False},
        {"name": "updated", "type": "autodate", "onCreate": True, "onUpdate": True},
    ],
    "indexes": [
        "CREATE INDEX `idx_worker_jobs_status` ON `worker_jobs` (`status`, `kind`, `created`)",
    ],
}


def main() -> None:
    pb, args = connect(__doc__.splitlines()[0])
    if pb.collection(PAYLOAD["name"]):
        print("worker_jobs exists: nothing to do")
        return
    print("will create worker_jobs (server-only rules)")
    if not args.apply:
        print("dry-run: nothing written (add --apply)")
        return
    col = pb.create_collection(PAYLOAD)
    print("created worker_jobs", col["id"])


if __name__ == "__main__":
    main()
