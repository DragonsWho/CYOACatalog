# Static Lab 6

Hidden site workspace: `/static-lab6` and `/static-lab6/:key`.
It uses the same bundle API, tiled pages, translation overlays, card layouts and calculator save
format as lab 4. No links are added to public navigation; the route is noindex.

Play keeps a single page alongside the build and journal. Choices apply OCR prices, removal refunds
them, and a corrected price replaces the detected charges. Resource expressions, undo, dice, notes
and text export reuse `StaticViewer4/tracker.ts`. Mobile uses a bottom dock and a tools drawer.

Improve cards supports numbered selection, drawing with pointer input, corner resizing, movement,
edge snapping, exact pixel coordinates, splitting, merging, fitting to artwork and undo. Automatic
fitting and OCR prices need human verification. Page review checks refer to the exact boundaries
checked during this session; editing or receiving a different layout invalidates them. Submitting a
review follows the existing two-confirmation beta/final protocol. Finalization still bakes edits
into the same manifest; this preview does not introduce a separate stable publication store.

Anonymous edits stay on the device. Signed-in edits use the revisioned layout API; conflicts show
the latest layout and require explicitly continuing. The local server needs `STATIC_BUNDLE_DIR`
pointing at existing bundles (`<key>/manifest.json`, `<key>/files/`). Missing bundles show an error;
the viewer does not replace them with a sample. The four-game chooser lists existing test keys.

## Setup

Not wired on main: Codex also registered `static_layout.go` routes and moved collection creation into
`pb_scripts/2026-10-03_static_layout.py` (branch `codex`, commit 71bf4dc). That is a schema change and
waits for the author's review, so here the layout API is absent and every edit stays a device draft,
same as lab 4.

## Validation

`make check` includes a route regression test covering anonymous rejection, saving, manifest baking
and stale revision conflicts. Browser verification uses a synthetic local two-page bundle for
selection/refunds, translations, journal/dice, shared saving, pixel coordinates, drag resizing,
undo, and mobile tools. Real test bundles must be supplied separately to verify their artwork.

The full site e2e run completed with 49 passing and 11 failing tests in password recovery,
comments, catalog/create and chat scenarios. These results are not counted as a passing e2e suite.
The existing working-tree e2e edits were retained and are not part of this change.
