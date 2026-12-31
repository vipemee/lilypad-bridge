# Checklist — tasks for the owner

## Before the first release

- [ ] Merge the two draft pull requests (pond-desktop, then lilypad-bridge), once the tests lb1 to lb12 or part of them satisfy you. The file to try is made by `npm run dist`, or by the job "built" of the CI (artifact).
- [ ] Say when the tag `v0.2.0-beta1` may be pushed: it makes the pre-release.

## Try 0.2.0-beta1

Best with a test account, or with a copy of your notes put aside first: it was never used on a real account.

- [ ] **lb1** Quit and uninstall the old LilyPad Bridge, start the new file. First screen: is it clear what it does and why? (If the old one still runs, a message says to quit it.)
- [ ] **lb2** "Sign in with the browser": Murena's page opens, and the program goes on by itself after you agree. In your account's security settings there is a new entry "LilyPad Bridge".
- [ ] **lb3** Choose a folder inside the one that the Murena program syncs: refused. Then "Use this folder": your notes that are not encrypted come.
- [ ] **lb4** Encrypted folders are listed with a lock and "pair your phone", or are read at once if the old bridge was paired. No file with a scrambled name is in the folder.
- [ ] **lb5** Pair the phone (if not paired yet), from the menu of LilyPad Notes, "Associated device", "Pair LilyPad Bridge…", or with the phone's camera app if your version is older than 0.1.0-beta18: same number on both, then the encrypted folders become readable.
- [ ] **lb6** Change a note of a plain, a shared and an encrypted folder on the computer, then others on the phone: all arrive. On Murena's website the encrypted one is still scrambled.
- [ ] **lb7** The shared folder has the sign "Shared"; the change reaches the other member after your phone has synced.
- [ ] **lb8** Change the same line of a note on both sides, the phone in airplane mode, then switch it off: both versions are kept.
- [ ] **lb9** Delete a small folder on the computer: a question comes, nothing is deleted. "Put them back" brings it back.
- [ ] **lb10** Encrypt a folder on the phone while the program runs, then decrypt it: it follows, and nothing is lost.
- [ ] **lb11** "Start with the computer", then restart it: only the icon near the clock comes, and it syncs. Windows' task manager lists it.
- [ ] **lb12** Settings, "Remove the local copy": the notes are in the recycle bin, and still on the phone. "Sign out": the entry of lb2 is gone.
