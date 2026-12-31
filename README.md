# LilyPad Notes Desktop

Read and write your notes of [LilyPad Notes](https://github.com/vipemee/lilypad-notes) on your computer, encrypted ones included. They are in a folder of your computer, kept in step both ways.

<img src="docs/images/window.png" alt="LilyPad Notes Desktop: the folders, one shared, one encrypted, the list of notes, and a note being read" width="760">

> **First beta.** It was tested with a simulated Murena account and a simulated phone, not yet with real ones. Keep a copy of your notes elsewhere for now.

## Why use it

- **Write on a real keyboard**, here or with Obsidian, VSCodium or any other editor: the notes are plain text files, and the changes go to your phone.
- **Read your encrypted folders on the computer.** On the server they are unreadable, so the Murena website and the Murena program only show scrambled files. LilyPad Notes Desktop gets the keys from your phone.
- **Keep a copy of all your notes**, readable without a network.
- **Nothing else to set up:** it talks to your Murena account by itself, without the Murena desktop program.

**Who can do without it:** if you have no encrypted folder and already use the Murena program on this computer, your notes are in its folder already.

## Download

From the [releases page](https://github.com/vipemee/lilypad-notes-desktop/releases), under *Assets*:

| Your computer | File | The first time |
|---|---|---|
| Windows 10 or 11 (64 bits) | `LilyPad-Notes-Desktop-…-win-x64.exe` | Double-click. Windows may say that it does not know the program, as it is not signed: *More info*, then *Run anyway*. |
| Linux (64 bits) | `LilyPad-Notes-Desktop-…-linux-x86_64.AppImage` | Make it executable (`chmod +x LilyPad-Notes-Desktop-*.AppImage`), then start it. It needs a keyring, such as GNOME Keyring or KWallet. |

There is nothing to install: the file is the program. Put it where it can stay, for instance next to your documents. There is no version for macOS.

**You had LilyPad Bridge 0.2.0 or 0.3.0?** It is this program under its former name. Quit it with its icon near the clock, start the new file, and delete the old one: your sign-in, your folder and the pairing are kept. If it started with the computer, tick that again in *Settings*.

**You had the bridge that came with LilyPad Notes (0.1.0)?** Quit it with its icon near the clock and uninstall it first. The pairing with your phone is kept; you sign in and choose a new folder. The old readable copy stays where it is, and you can delete it once your notes are in the new folder.

## First use

1. **Sign in.** Your browser opens on Murena's page. LilyPad Notes Desktop never sees your password: it gets one of its own, which you can take back in the security settings of your account.
2. **Choose an empty folder.** Your notes come into it. It must not be in a folder that the Murena or Nextcloud program syncs.
3. **Pair your phone**, only if you have encrypted folders. In LilyPad Notes, open the menu, *Associated device*, *Pair LilyPad Notes Desktop…* (*Pair LilyPad Bridge…* in older versions), and scan the QR code. Check that both show the same number, then confirm on the phone.

   **Nothing of that name in the menu?** Your LilyPad Notes is older than 0.1.0-beta18: scan the code with the phone's camera app and open the link.

<img src="docs/images/phone.png" alt="Step 3: the QR code to scan with LilyPad Notes, and the number to compare" width="480">

Then write, under *Notes*. What you write is sent within seconds; what is written elsewhere comes within a minute. Closing the window does not stop it: it stays near the clock, and *Quit* is in its menu there.

## Reading and writing

- **Find a note** by its folder or with the search, which forgives small typing mistakes.
- **Read it** as on the phone: tables, tick boxes, pictures, formulas, diagrams, outline.
- **Edit** shows its Markdown text, with buttons for the usual marks. It is saved by itself.
- **Recipes**: a note with an "Ingredients" heading. *New*, *Recipe* asks for how many people it is and the ingredients, proposed from your other recipes, then the steps. *Send ingredients*, in the menu of a recipe, copies those you tick, to be pasted in a list app or a message.
- **Another editor at the same time** is no problem: if a note changes while you write in it, both changes are kept.
- Keys: Ctrl+K search, Ctrl+N new note, Ctrl+E edit or read, Ctrl+F find in the note, F2 rename, Ctrl+S save now.

An encrypted or shared folder is renamed on the phone only. Pictures on the web are loaded only when you click them, and a link asks before it opens your browser.

## The state of your folders

<img src="docs/images/notes.png" alt="Sync and settings: the folders of the notes, one shared, one encrypted, all up to date" width="480">

Under *Sync and settings*:


- **Shared**: the folder is shared with a group in LilyPad Notes. What you change here is on your account at once, and reaches the others when your phone syncs.
- **Encrypted**: readable on your phone and in your folder, never on the server. Until the phone is paired, the folder is only listed.
- **Two versions of a note**: if the same lines were changed here and elsewhere, both are kept, one as `name (conflict 2026-12-30).md`. Take what you want from it, then delete it.
- **A question**: if many notes, or a whole folder, disappear on one side, nothing is deleted before you say so. You can put them back instead.

Nothing is deleted for good. What you delete here goes to the trash of LilyPad on your account (`LilyPad/trash`); what is deleted elsewhere is kept for 30 days on this computer, in the program's own folder, under `sync`, `state`, `removed`.

## What is not protected

- **The folder on your computer is readable** by anyone who can use it, encrypted notes included. Protect your session with a password and, better, encrypt the disk.
- Do not put it in OneDrive, Dropbox or the like: your notes would go there readable. The program warns you when it recognises one.
- **The password it gets opens your whole account**: Murena cannot limit it to the notes. The program itself only writes in the folder of your notes and in LilyPad's trash. The password and the keys are kept by your system's key store.
- On the server, the names of your top folders, and the number, size and dates of encrypted notes, can be seen.
- If you encrypt a folder on the phone at the very moment a note of it is being sent from here, that one note may arrive readable. The phone then encrypts it as it does the others.

## Updating

It does not update by itself. *Look for a newer version*, at the bottom of the window, opens the releases page: download the new file, quit the program, and put the new file in place of the old one. Everything is kept.

## Removing it

1. In *Settings*: *Remove the local copy* if you do not want to keep the notes on this computer, *Start with the computer* off, then *Sign out*.
2. On the phone, in the menu of LilyPad Notes: *Associated device*, *Unpair…*.
3. Quit it and delete the file. Its settings are in `%APPDATA%\LilyPad Bridge` (Windows) or `~/.config/LilyPad Bridge` (Linux), under the former name of the program.

Nothing is deleted on your account.

## Problems

| | |
|---|---|
| An old window opens instead of the new one | The earlier version is still running. Quit it near the clock and uninstall it. |
| "This system has no safe place for passwords" (Linux) | Install and unlock GNOME Keyring or KWallet. |
| "There is no folder “Notes” on your account" | Open LilyPad Notes on your phone and let it sync, or say in *Settings* where your notes are. |
| An encrypted folder waits for its key | Open LilyPad Notes on your phone, with a network. |
| "Stopped to be safe" | What says that a folder is encrypted is missing or not the latest. Nothing is sent. Open LilyPad Notes on your phone. |
| A note is not synced because of its name | Windows does not allow `< > : " / \ | ? *` in names, nor two names that differ only in capital letters. The rule is the same on Linux. Rename it on the phone. |
| The program does not open (Linux) | Some systems need `libfuse2` for AppImages, or start it with `--appimage-extract-and-run`. |

Something else: [open an issue](https://github.com/vipemee/lilypad-notes-desktop/issues), without the text or names of your notes.

## For developers

Electron, plain JavaScript. `src/` does the work and knows nothing of Electron; `electron/` is the window and the tray icon; `editor/` is CodeMirror, which `npm run bundle` puts in one file with the libraries of the read view (done by itself before `start`, `test:e2e` and `dist`). How it works and why: [docs/DESIGN.md](docs/DESIGN.md). The format of encrypted folders is in LilyPad Notes, [docs/LOCKED.md](https://github.com/vipemee/lilypad-notes/blob/main/docs/LOCKED.md). What it shares with HopMap Viewer is in [pond-desktop](https://github.com/vipemee/pond-desktop).

```sh
npm ci
npm test                 # the rules, with a server in memory (Node 22.12 or later)
ROUNDS=500 npm test      # more random cases
npm run test:e2e         # the real program, with a server and a phone in memory
npm start                # with your own account: add -- --user-data-dir=<folder> to keep it apart
npm run dist             # the file for this system, in release/
npm run test:built -- release/<file>
```

A tag `v…` makes a pre-release with both files. Licence: [AGPL-3.0](LICENSE).
