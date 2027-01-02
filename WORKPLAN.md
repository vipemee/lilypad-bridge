# WORKPLAN — LilyPad Notes Desktop

## P0 — 0.3.0-beta2: the new name (owner, 2026-12-31)
LilyPad Bridge becomes LilyPad Notes Desktop, and the repository `lilypad-notes-desktop`. Entries below keep the name of their time.
- [x] LB-23 The name in the program, the files to download, the guide and the pictures; sign-in, folder and pairing kept.
- [x] LB-24 The same in LilyPad Notes (its WORKPLAN, section 26).
- [x] LB-25 The repository renamed on GitHub.
- [ ] LB-26 Released, and confirmed by the owner tests nd1 and nd2.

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

## P1 — the notes window (owner, 2026-12-30; replaces the idea LB-11)
- [x] LB-16 Its design ([docs/DESIGN.md](docs/DESIGN.md), "The notes window").
- [x] LB-17 The phone's rules for texts, links, search and recipes, with its tests.
- [x] LB-18 Folders, list, search, and the phone's read view in a frame of its own.
- [x] LB-19 Editing with CodeMirror 6; saving, merging with what changes on the disk, nothing lost.
- [x] LB-20 New note and folder, rename, move, delete.
- [x] LB-21 Recipes: new recipe, "Send ingredients".
- [x] LB-22 End-to-end test in both languages, CI, README, owner tests ed1 and on.
- [x] LB-27 A new recipe asks for how many people it is, as in LilyPad Notes (its WORKPLAN, section 27) (owner, 2026-12-31).
- [ ] LB-28 Confirmed by the owner test ed12.
- [x] LB-29 A new recipe looks like the reformatted ones, as in LilyPad Notes (its WORKPLAN, section 28) (owner, 2027-01-01).
- [ ] LB-30 Released, and confirmed by the owner test ed13.

## P2 — ideas, not decided
- [ ] LB-12 Signing the Windows file.
