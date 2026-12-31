# WORKPLAN — LilyPad Bridge

## P0 — 0.2.0-beta1
- [x] LB-1 The design, with what building changed ([docs/DESIGN.md](docs/DESIGN.md)).
- [x] LB-2 Sync straight with the account, for plain, shared and encrypted folders; the rules of the first bridge kept, each with a test, and a random test on both sides.
- [x] LB-3 Path policy in the WebDAV client; the marker asked for before each change.
- [x] LB-4 Signing in, choosing the folder (refused in a synced one), pairing the phone, the pairing of the first bridge.
- [x] LB-5 The window and the tray icon, in English and French, light and dark.
- [x] LB-6 End-to-end test of the real program, and of the built file.
- [x] LB-7 One file for Windows, one for Linux; CI; pre-release on a tag.
- [x] LB-8 Merged and tagged `v0.2.0-beta1` (owner, 2026-12-31).
- [ ] LB-13 Confirmed by the owner tests lb1 to lb12 ([checklist.md](checklist.md)).
- [ ] LB-14 An encrypted folder deleted, then remade as a plain one of the same name, stays "Stopped to be safe": ask whether it is a new folder.

## P1 — next
- [x] LB-15 The notes of a folder are counted as in LilyPad Notes, other files apart (owner, 2026-12-31).
- [x] LB-9 LilyPad Notes 0.1.0-beta18: "Associated device" in the main menu, with "Pair LilyPad Bridge…" and "Unpair…"; its README and tour say where this program is (in lilypad-notes).
- [x] LB-10 lilypad-notes: take out `bridge/` once this version is out.

## P2 — ideas, not decided
- [ ] LB-11 A window to list, search, read and edit notes. Another phase: `src/` is kept apart from the window for it, and has nothing for it yet.
- [ ] LB-12 Signing the Windows file.
