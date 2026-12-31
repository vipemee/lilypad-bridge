# LilyPad Bridge: design

Owner request, 2026-12-30: like HopMap Viewer. No installer, a desktop program, signed in to the Murena account, which tells it where the notes are, which folders are shared and which are encrypted; paired with the phone by a QR code scanned in LilyPad Notes; a local folder with all the notes, readable, kept in step both ways. It must be very clear where to find it, what it does and why it is useful.

It replaces the bridge of `lilypad-notes/bridge` (0.1.0-beta13 to beta17), which only copied encrypted folders and needed the Murena desktop client.

Written before the program, and brought up to date with what was built: see "What differs from the first plan" at the end.

## Repositories
- `pond-desktop`: what HopMap Viewer and LilyPad Bridge share. Plain ES modules, no runtime dependency, used at a fixed commit or tag.
- `lilypad-bridge`: this program, with its own page, releases and version numbers. It starts at 0.2.0-beta1.
- `hopmap-viewer` uses `pond-desktop` too, without any change for its user.

### pond-desktop
- `dav`: WebDAV with ETags: list, get, put (If-Match / If-None-Match), move without overwriting, mkdir, delete, time-outs, cut answers. HTTPS only, except loopback for tests. A path policy given by each program says what may be read and written.
- `login`: Nextcloud Login Flow v2 (the browser opens Murena's page, the program gets its own app password and never sees the account's), revoke at sign-out; signing in with an app password typed by hand stays possible. The addresses the server answers must be HTTPS and on the server's domain, as in pond-kit `LoginFlow.kt`.
- `secrets`: what is kept by the system's key store; refused when Linux has no real keyring. Whole or not at all; a file that cannot be read is an error, never "nothing there".
- `shell`: one instance, a window without Node, navigation and permissions refused, calls accepted from the program's own page only.
- `pairing`: encodings, X25519 / P-256, QR drawing, the six digits. Each app keeps its own wire format: HopMap `docs/PAIRING-V2.md`, LilyPad `docs/LOCKED.md`.
- `texts`: English and French.

## The modules

Everything but the window is in `src/`. These modules import nothing of Electron and know nothing of the window or the tray, so that they run, and are tested, with Node alone; `test/rules.test.mjs` checks what they import.

| Module | What it does | Entry points |
|---|---|---|
| `bridge.mjs` | the whole program without its window: account, folder, phone, rounds, answers | `Bridge` (`open`, `start`, `stop`, `state`, and a method for each thing the user can do) |
| `sync.mjs` | one round between the account and the folder; whether a folder is encrypted | `Sync` (`round`, `allow`, `restore`, `trust`, `copied`), `decide`, `forgetFiles`, `Stopped` |
| `format.mjs` | encrypted names and contents, the marker, the pairing link and message | `FolderKey`, `readMarker`, `newPairing`, `link`, `code`, `openMessage` |
| `policy.mjs` | what may be read and written on the account; asked by the WebDAV client itself | `syncPolicy`, `readingPolicy` |
| `local.mjs` | the folder of this computer: look, read, write, remove, keep what is replaced | `Local`, `NotNow` |
| `remote.mjs` | the notes folder of the account, and the trash | `Remote` |
| `folder-check.mjs` | whether a folder can hold the notes | `checkFolder`, `clientFolders`, `overlap` |
| `merge.mjs`, `names.mjs` | merging lines; names left alone or that cannot be held | `merge`; `fold`, `ignored`, `unusable`, `conflictName` |

`electron/main.mjs` gives `Bridge` the key store, and passes calls and `state()` between it and the page (`page.js`, through `preload.cjs`).

`Bridge.state()` has the account, the folder, the pairing, why the rounds are stopped (`stopped`), and for each folder: `name` (`''` for the notes without a folder), `state` (`ok`, `waiting`, `question`, `hold`, `error`), `hold` (why nothing is done there), `question`, `encrypted`, `shared`, `files`, `waiting`, `conflicts`, `skipped`, `foreign`.

## The program
1. **Sign in** to Murena in the browser.
2. **Choose a folder**, empty, on this computer. Refused inside a folder that the Murena / Nextcloud client syncs (or holding one), as readable notes would go to the server; a warning for OneDrive, Dropbox, Google Drive and the like.
3. **Pair the phone**, asked only when the account has encrypted folders. Without it the other notes are synced and the encrypted folders are listed as "Encrypted: pair your phone to read it". Their files are never copied as they are.

Then one screen: the folders with their state (up to date, waiting, conflict, error), a sign and words for *shared* and for *encrypted*, "Open the folder", "Sync now", the time of the last sync, the questions to answer, and the settings (interval, start with the computer, off by default, sign out, forget the phone, remove the local copy). The program goes on in the tray.

### What it learns from the account
| What | Where |
|---|---|
| The notes folder | the phone's message once paired; else the `notes` of `LilyPad/shares.json`; else `Notes`; the user can change it |
| Encrypted folders | `lilypad-locked.json` in a folder at the top |
| Shared folders | `LilyPad/shares.json` (`{ groupId: { folder, notes, sid } }`; the names inside an encrypted folder are encrypted) |
| Their keys | `LilyPad/bridges/<id>.json`, sealed by the phone for this computer |

### Sync
The rules of the first bridge stay, with the server in place of the Murena client's folder:
- Three-way: what was last the same on both sides is remembered, and each side compared with it. Text changed on both sides is merged; if the same lines changed, both are kept (conflict copy).
- Every write says which version it replaces (ETag); a file changed meanwhile is for the next round. Folders whose tag did not change are not listed again, except once a day.
- A file that cannot be read, a listing that fails, a folder that is gone or empty as a whole is never taken for a deletion.
- Nothing is deleted for good: on the server, moved to `LilyPad/trash/<time>/<path>` as the phone does; on the computer, kept 30 days next to the program's settings.
- Many deletions (3 or more, and more than 20 %) stop and ask. For a shared folder the question says that the others lose the notes too.
- Local changes are seen by watching the folder, the server's by asking every minute (a setting).
- Hidden and temporary files are left alone. Names a computer cannot hold are listed, not touched.

### Encrypted folders: never readable on the server
- A folder is treated as encrypted as soon as its marker was seen once. It is written in plain text again only when the marker carries the proof of unlocking that needs the key (`docs/LOCKED.md`); a marker that is missing, or older, stops that folder.
- A folder that becomes encrypted on the phone while its readable copy is here: nothing is sent or removed until its key has come; then it goes on as encrypted.
- No key, or another key: nothing is read or written in that folder.
- What the program writes on the account is limited, by the path policy, to the notes folder and `LilyPad/trash`.

### Phone
- From 0.1.0-beta18 on, LilyPad Notes has "Associated device" in its main menu (as HopMap), with "Pair LilyPad Bridge…", which has its own scanner, and "Unpair…". It still opens the link from a camera app, the only way in older versions: the pairing step shows both ways as plainly. The pairing link and message do not change: phones from 0.1.0-beta13 on can pair.
- The same place, the guided tour, the README and the release notes say what LilyPad Bridge is and where to get it: https://github.com/vipemee/lilypad-bridge/releases

### Without an installer
Windows: one portable `.exe`. Linux: one AppImage. Not signed, no update by itself: the program says its version and links to the release page.

### Coming from the first bridge
The pairing is kept. It asks to sign in and for a new folder; the old readable copy is left where it is.

## What is remembered

In the program's own folder: `bridge/pairing.sealed` (the pairing and the keys, where the first bridge kept them), `sync/account.sealed` (both sealed by the system's key store), `sync/settings.json`, and in `sync/state/<account and notes folder>/`: `memory.json` (which folders are encrypted, and the proof that would unlock each), `folders/` (what was last the same), `bases/` (the last common text, for merging), `removed/` (30 days). `bases/` and `removed/` are readable, as the folder itself is.

Another account or another notes folder has another state, and needs a new empty folder: files are never sent to a place they did not come from.

## What differs from the first plan
- **Every change is preceded by a look at the marker.** The state of a folder read at the start of a round is not enough: just before each change, the marker is asked for again and must be the same version. Between that answer and the change itself a phone can still encrypt the folder; WebDAV has no way to exclude it. That one file can then arrive readable, and the phone encrypts it with the others.
- **A folder that was decrypted before its key ever came here** cannot be checked: the proof needs the key. The user is asked whether they decrypted it, and only if nothing of it is in the local folder.
- **An encrypted folder that is gone from the account** cannot be put back from here, as it would be readable: the user can only keep the local files or remove them.
- **Many small deletions, each in another folder,** are counted together too, and a folder gone or empty as a whole is asked about even if it held one note.
- **Before a file is removed here,** the server is asked for that very file: the listing alone is not trusted.
- **A file locked on the server** (423) waits alone; a busy server (429, 503) stops the round for the time it asks for.
- Files over 100 MB are listed, not synced.
- The first bridge has the same program folder. While it runs, this program cannot start, and says so.

## Limits
- `LilyPad/shares.json` can still list a folder whose sharing has ended: it is then shown as shared until the phone writes the file again.
- A file sent from here while the phone decrypts its folder can stay there encrypted as well, next to the readable one. It is left alone.
- While a folder is being encrypted by the phone, notes that are readable in it wait.
- The local folder is readable: protect the computer's disk.
- The app password opens the whole account; Nextcloud cannot limit it.
- A change to a shared folder reaches the group when this member's phone syncs: the bridge does not hold the group's keys.
- Not to be used on a folder that the Murena client already syncs: one of the two is enough.
