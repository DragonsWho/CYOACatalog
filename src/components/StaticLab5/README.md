# Static Lab 5 (Willow Studio)

Standalone sample inside the site header, footer and theme. Hidden prototype: `/static-lab5`. No navigation links; the Go shell marks it noindex.

- Play: tap cards to toggle choices, track one point pool, adjust the budget, roll `NdS+M`, and add journal notes.
- Improve cards: draw boxes in either direction, move and resize them with pointer/touch input, or edit percentage coordinates. Name cards, set signed costs, add manual translation overlays, and check cards in sequence. Undo restores edits.
- Open workspace: add multiple local PNG/JPG/WebP pages, remove pages, edit the adventure title, export or open a JSON review pack, and restore the sample.
- The mobile tools open above a persistent bottom dock; the sheet supports zoom and horizontal scrolling.

IndexedDB keeps the workspace, original images, build, and journal in this browser. Export a review pack for backup or exchange with testers. Imported packs are validated before replacing the workspace. Opening a pack or restoring the sample can be undone during the current session.

For the integrated bundle viewer and shared boundaries, use `/static-lab6/:key`.

The sample game is authored for this prototype. Its translation overlays are French. There is no OCR, translation API, shared beta queue, reviewer authorization, or catalog publication backend. Point costs support a single currency and no dependencies or repeatable choices. This lab requires no database changes or environment variables.

Validation: `make check`; manually verify desktop/mobile card selection, dice and notes, import/export, persistence, drawing, resizing, and Undo on the local Go server.
