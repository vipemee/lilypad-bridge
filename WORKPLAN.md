# WORKPLAN — LilyPad Bridge

## P0 — 0.2.0-beta1
- [x] LB-1 The design, with what building changed ([docs/DESIGN.md](docs/DESIGN.md)).
- [x] LB-2 Sync straight with the account, for plain, shared and encrypted folders; the rules of the first bridge kept, each with a test, and a random test on both sides.
- [x] LB-3 Path policy in the WebDAV client; the marker asked for before each change.
- [x] LB-4 Signing in, choosing the folder (refused in a synced one), pairing the phone, the pairing of the first bridge.
- [x] LB-5 The window and the tray icon, in English and French, light and dark.
- [x] LB-6 End-to-end test of the real program, and of the built file.
- [x] LB-7 One file for Windows, one for Linux; CI; pre-release on a tag.
- [ ] LB-8 Owner tests lb1 to lb12 ([checklist.md](checklist.md)), then the tag `v0.2.0-beta1`.

## P1 — next
- [ ] LB-9 LilyPad Notes 0.1.0-beta18: "Associated device" in the main menu, with "Pair LilyPad Bridge…" and "Unpair…"; its README and tour say where this program is (in lilypad-notes).
- [ ] LB-10 lilypad-notes: take out `bridge/` once this version is out.

## P2 — ideas, not decided
- [ ] LB-11 A window to list, search, read and edit notes. Another phase: `src/` is kept apart from the window for it, and has nothing for it yet.
- [ ] LB-12 Signing the Windows file.
