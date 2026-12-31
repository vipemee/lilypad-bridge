# AGENTS.md — LilyPad Notes Desktop

## Project conventions

- Read [docs/DESIGN.md](docs/DESIGN.md) first; change it when the program differs from it.
- **`src/` imports nothing of Electron and knows nothing of the window or the tray.** Sync, encryption, pairing and folder access are there and run with Node alone; `electron/` only shows `Bridge.state()` and calls its methods. A test checks the imports.
- Two rules come before all others: notes are never lost, and notes of an encrypted folder are never readable on the server. What cannot be read, listed or understood is left alone, never taken for a deletion. Each rule has a test: a change of a rule changes its test.
- What may be written on the account is in `src/policy.mjs`, asked by the WebDAV client. Do not widen it for convenience.
- The format of encrypted folders and the pairing message belong to LilyPad Notes (`docs/LOCKED.md`, `test/vectors.json`, `test/phone.json`): never change them here alone.
- The notes window writes in the local folder only and never touches the sync or the account. A file is replaced only when it is still what the change was made on; a path from the page goes through `Notes.at()`. Both have tests.
- The page keeps its policy without exception. Notes are not trusted: they are drawn in the frame of `electron/reader/` only. `reader.js` and `reader.css` there are LilyPad Notes' files, copied: change them in LilyPad Notes, then copy them. The rules in `src/note-text.mjs`, `links.mjs`, `search.mjs` and `ingredients.mjs` are the phone's too.
- A new library must have a licence compatible with AGPL-3.0, an exact version, and goes through `scripts/bundle.mjs`; nothing is loaded from the network. `npm audit --omit=dev` does not look at the bundled ones: run `npm audit` too.
- No name, path, text of a note, login or secret in a log or an error. The page may show folder names, and the names it could not sync.
- The program was called LilyPad Bridge until 0.3.0-beta1. The old name stays where something is found by it: `appId`; the `productName` at the top of `package.json` (the folder of the settings, the key in the keyring; the name shown is the one under `build`); the start entry of Windows; "lilypad bridge" in the pairing format.
- Texts are in `electron/texts.mjs`, in English and French, in plain words. The phone's buttons are named exactly as in LilyPad Notes.
- `pond-desktop` is used at a fixed commit. `package-lock.json` shows `git+ssh://` for it; npm fetches it by HTTPS all the same.
- Tests: `npm test`, `npm run test:e2e`, `npm run test:built -- release/<file>`. They use this computer only and their own temporary folders; never a real account, nor the real program folder. The pictures of the README come from `E2E_SHOT_DIR=<folder> npm run test:e2e`.
- No personal data in this public repository.

## Working process (shared with the sibling projects, keep identical)

All projects follow the same loop, coordinated by a manager session.

1. **Plan first.** Before any development, create or update `WORKPLAN.md` (repo root): add the items you are about to do, with priority. No code before the plan lists it.
2. **Build.** Do the work. When an item is finished and verified, tick it `[x]` in `WORKPLAN.md` (short note: version/commit).
3. **What's new.** Every fix, improvement or new feature is recorded in `WHATSNEW.md` (repo root), grouped Fixes / Improvements / New features, newest first.
4. **Owner tasks go in `checklist.md`.** Whenever you need the owner to act or decide (pair a phone, approve, test on device, provide a secret...), add `- [ ] <task> (why / how)` to `checklist.md` at the repo root (create it if missing). Tick it when done. Never leave an owner need only in chat.
5. **Report to the manager** after each work item: what was done, what got ticked, what is new in `checklist.md`. Offer proposals as numbered items with lettered options (A, B, C...) so the owner can answer in one letter.
6. Cross-project contract changes (file formats, crypto, pairing) must be written in both `WORKPLAN.md` files.
7. **Releases.** To release, only push the tag and let CI create the GitHub release; never create it or upload assets by hand (no `gh release create`, no manual upload).
