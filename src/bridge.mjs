// What the program does, without its window: the account, the folder, the phone, and the rounds of the sync. The
// window asks it for state() and calls its methods; it knows nothing of the window.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Dav, findAccount } from 'pond-desktop/dav';
import { writeSafely } from 'pond-desktop/files';
import { revoke, signIn } from 'pond-desktop/login';
import { makeSerialRunner } from 'pond-desktop/once';
import { checkFolder } from './folder-check.mjs';
import { code, link, newPairing, openMessage } from './format.mjs';
import { fold, unusable } from './names.mjs';
import { PLACES, messagePath, readingPolicy } from './policy.mjs';
import { Stopped, Sync, forgetFiles } from './sync.mjs';

export const SERVER = 'https://murena.io';
export const DEFAULT_NOTES = 'Notes';
const MINUTE = 60_000;

/** A notes folder as the user or the account names it; null when it cannot be one. */
export function notesFolder(text) {
  if (typeof text !== 'string') return null;
  const names = text.trim().replace(/^\/+|\/+$/g, '').split('/');
  if (names.some((n) => unusable(n) || n.startsWith('.')) || names[0].toLowerCase() === 'lilypad') return null;
  return names.join('/');
}

export class Bridge {
  /**
   * @param o.dir      where this program keeps its own files
   * @param o.account  { read(), write(text), clear() }: the account with its app password, in the system's key store
   * @param o.pairing  the same for the pairing with the phone, and the keys it gave
   * @param o.name     the name of this computer, shown on the phone
   * @param o.userAgent, o.env, o.home, o.now, o.log, o.changed  changed() is called when state() may be another
   * @param o.sync     more options for Sync, for the tests
   */
  constructor(o) {
    this.o = { env: process.env, home: os.homedir(), now: Date.now, log: () => {}, changed: () => {}, sync: {}, retryMs: 5000, settleMs: 3000, ...o };
    this.settingsFile = path.join(o.dir, 'settings.json');
    this.settings = { minutes: 1, folder: null, root: null, notes: null, account: null };
    this.account = null;
    this.pairing = null;
    this.keys = null;
    this.places = {};
    this.tags = {};
    this.unpaired = false;
    this.sync = null;
    this.stopped = null;
    this.progress = null;
    this.at = null;
    this.working = false;
    this.run = makeSerialRunner(() => this.once());
  }

  /** Reads what was kept. Throws when it is there and cannot be read: nothing is then started anew by itself. */
  async open() {
    if (fs.existsSync(this.settingsFile)) Object.assign(this.settings, JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')));
    const [account, paired] = [await this.o.account.read(), await this.o.pairing.read()];
    this.account = account && JSON.parse(account);
    const kept = paired && JSON.parse(paired);
    this.pairing = kept?.pairing ?? null;
    this.keys = kept?.keys ?? null;
    this.places = this.settings.places ?? {};
  }

  set(changes) {
    Object.assign(this.settings, changes);
    writeSafely(this.settingsFile, JSON.stringify(this.settings));
  }

  // ── the account ──────────────────────────────────────────────────────────

  net() {
    return { userAgent: this.o.userAgent };
  }

  /** Signs in in the browser: [open] is given the address. False when it was given up. */
  async signIn({ server = SERVER, open, ...more }) {
    this.giveUp();
    const mine = new AbortController();
    this.signingIn = mine;
    try {
      const got = await signIn({ server, open, signal: mine.signal, ...this.net(), ...more });
      if (!got) return false;
      if (mine.signal.aborted) {
        await revoke(got, this.net());
        return false;
      }
      await this.signInWith(got);
      return true;
    } finally {
      if (this.signingIn === mine) this.signingIn = null;
    }
  }

  giveUp() {
    this.signingIn?.abort();
    this.signingIn = null;
  }

  /** With an app password made by the user on the account's page. */
  async signInWith({ server = SERVER, login, password }) {
    const account = await findAccount({ server, login, password, ...this.net() });
    const before = this.account;
    await this.idle();
    await this.o.account.write(JSON.stringify(account));
    this.account = account;
    this.places = {};
    this.tags = {};
    // Another account: its notes are others, and get a folder of their own. The copy of the first stays where it is.
    const id = crypto.createHash('sha256').update(`${new URL(account.server).host}\n${account.userId}`).digest('hex').slice(0, 16);
    if (this.settings.account && this.settings.account !== id) this.set({ folder: null, root: null, notes: null });
    this.set({ account: id });
    this.drop();
    this.stopped = null;
    if (before && before.password !== account.password) await revoke(before, this.net());
    this.run().catch(() => {});
  }

  async signOut() {
    this.giveUp();
    const { account } = this;
    this.account = null;
    await this.o.account.clear();
    this.drop();
    this.o.changed();
    return account ? revoke(account, this.net()) : true;
  }

  dav(policy) {
    const { base, login, password } = this.account;
    return new Dav({ base, login, password, policy, ...this.net() });
  }

  // ── what the account says of the notes ───────────────────────────────────

  notes() {
    const told = [this.settings.notes, this.keys?.notes, ...Object.values(this.places).map((p) => p?.notes)];
    return notesFolder(told.find((n) => typeof n === 'string') ?? DEFAULT_NOTES);
  }

  /** { data }, null when it is not there, undefined when it is as before. */
  async ask(dav, where) {
    try {
      const got = await dav.get(where, { tag: this.tags[where] });
      this.tags[where] = got.tag;
      return got.status === 304 ? undefined : got.data;
    } catch (e) {
      if (e.code !== 'notFound') throw e;
      delete this.tags[where];
      return null;
    }
  }

  async learn() {
    const dav = this.dav(readingPolicy({ notes: () => this.notes(), pairingId: () => this.pairing?.id }));
    if (this.pairing) await this.listen(await this.ask(dav, messagePath(this.pairing.id)));
    const places = await this.ask(dav, PLACES);
    const before = JSON.stringify(this.places);
    if (places === null) this.places = {};
    else if (places) {
      try {
        const said = JSON.parse(places.toString('utf8'));
        this.places = said && typeof said === 'object' ? said : {};
      } catch {
        this.o.log('shared folders: not understood');
      }
    }
    // For the notes window, when it is opened without a network.
    if (JSON.stringify(this.places) !== before) this.set({ places: this.places });
  }

  /** What the phone says to this computer. */
  async listen(data) {
    if (!data) return;
    let said;
    try {
      said = openMessage(this.pairing, data);
    } catch {
      this.o.log('message of the phone: not read'); // not from the paired phone
      return;
    }
    if (said.unpaired) {
      await this.forgetPhone();
      this.unpaired = true;
    } else if (said.folders && JSON.stringify(said) !== JSON.stringify(this.keys)) {
      this.keys = said;
      this.unpaired = false;
      await this.keepPairing();
    }
  }

  isShared(id) {
    return Object.values(this.places).some((p) => typeof p?.folder === 'string' && fold(p.folder) === id && p.notes === this.settings.root);
  }

  /** Whether the folder [name] at the top is encrypted, as far as this computer ever knew; also when signed out. */
  isEncrypted(name) {
    const { root } = this.settings;
    if (!root) return false;
    const id = fold(name);
    if (this.keys?.notes === root && Object.keys(this.keys.folders).some((f) => fold(f) === id)) return true;
    if (this.sync) return this.sync.isLocked(name);
    const file = path.join(this.stateDir(), 'memory.json');
    try {
      return fs.existsSync(file) && Object.hasOwn(JSON.parse(fs.readFileSync(file, 'utf8')).locked, id);
    } catch {
      return true; // not known: nothing is taken out of it without a question
    }
  }

  // ── the phone ────────────────────────────────────────────────────────────

  keepPairing() {
    return this.pairing ? this.o.pairing.write(JSON.stringify({ pairing: this.pairing, keys: this.keys })) : this.o.pairing.clear();
  }

  /** What the phone scans, and the six digits that both show. The same until the phone is forgotten. */
  async startPairing() {
    if (!this.pairing) {
      this.pairing = newPairing(this.o.name);
      await this.keepPairing();
    }
    return { link: link(this.pairing), code: code(this.pairing) };
  }

  /** The keys go, and the encrypted folders stop. What is readable here stays. */
  async forgetPhone() {
    this.pairing = null;
    this.keys = null;
    await this.keepPairing();
    this.o.changed();
  }

  // ── the folder ───────────────────────────────────────────────────────────

  check(folder) {
    return checkFolder(folder, { own: [this.o.dir], env: this.o.env, home: this.o.home });
  }

  /** Resolves with why not, or null. */
  async setFolder(folder) {
    const { refuse } = this.check(folder);
    if (refuse) return refuse;
    this.set({ folder: null });
    this.drop();
    await this.idle(); // it may still write what it remembers
    // Another folder starts from nothing: nothing that was in the one before is missing in it.
    const states = path.join(this.o.dir, 'state');
    if (fs.existsSync(states)) for (const s of fs.readdirSync(states)) forgetFiles(path.join(states, s));
    this.set({ folder: path.resolve(folder), root: null });
    this.stopped = null;
    this.watch();
    this.run().catch(() => {});
    return null;
  }

  /** Where the notes are on the account, when the user knows better; '' for what the phone says. False when it cannot be. */
  setNotes(text) {
    const notes = text.trim() ? notesFolder(text) : null;
    if (text.trim() && !notes) return false;
    this.set({ notes });
    this.run().catch(() => {});
    return true;
  }

  /** The names that this program put in the folder. */
  copied() {
    const { folder, root } = this.settings;
    return folder && root ? (this.sync ?? this.makeSync()).copied().map((n) => path.join(folder, n)) : [];
  }

  /** Whether the folder has something that the account does not have. */
  async unsent() {
    if (!this.account) return true; // cannot be known
    await this.run().catch(() => {});
    if (this.stopped) return true;
    return (this.sync?.results ?? []).some((r) => r.waiting || r.skipped.length || r.question || r.hold || r.state === 'error');
  }

  /** [trash] is given each file and folder that was put here: the program moves it to the system's trash. */
  async removeCopy(trash) {
    const all = this.copied();
    // First, so that nothing of this is ever taken for deletions by the user.
    this.set({ folder: null });
    this.drop();
    await this.idle();
    this.o.changed();
    for (const f of all) await trash(f);
  }

  // ── the rounds ───────────────────────────────────────────────────────────

  /** The round that is running, if any, has ended. */
  async idle() {
    if (this.working) await this.run({ ifIdle: true }).catch(() => {});
  }

  drop() {
    this.watcher?.close();
    this.watcher = null;
    this.sync = null;
    this.progress = null;
  }

  stateDir() {
    const { root, account } = this.settings;
    return path.join(this.o.dir, 'state', crypto.createHash('sha256').update(`${account}\n${root}`).digest('hex').slice(0, 16));
  }

  makeSync() {
    const { folder, root } = this.settings;
    const dir = this.stateDir();
    return new Sync({
      connect: (policy) => this.dav(policy), userId: this.account.userId, notes: root, folder, dir, now: this.o.now, log: this.o.log,
      keys: () => (this.keys?.notes === root ? this.keys.folders : {}),
      progress: (done, of) => {
        this.progress = { done, of };
        if (done === of || done % 10 === 0) this.o.changed();
      },
      ...this.o.sync,
    });
  }

  async once() {
    if (!this.account) return;
    this.working = true;
    this.o.changed();
    try {
      await this.learn();
      if (!this.settings.folder) return this.end(null);
      const notes = this.notes();
      if (!notes) throw new Stopped('badNotes');
      if (this.settings.root !== notes) {
        // The notes are elsewhere than those already here: they get another folder.
        if (this.settings.root && !this.makeSync().local.empty()) throw new Stopped('notesMoved');
        this.set({ root: notes });
        this.sync = null;
      }
      const sync = (this.sync ??= this.makeSync());
      await sync.round();
      if (sync !== this.sync) return;
      this.at = this.o.now();
      this.end(null);
    } catch (e) {
      this.o.log(`round: ${e.code ?? e.name}`);
      this.end(e.code ?? 'other', e.retryAfter);
    } finally {
      this.working = false;
      this.progress = null;
      this.o.changed();
    }
  }

  end(code_, after = 0) {
    this.stopped = code_;
    this.pause = after ? this.o.now() + after * 1000 : 0;
  }

  /** Sees changes: here by watching the folder, on the account by asking. */
  start() {
    this.watch();
    let last = this.o.now();
    this.timer = setInterval(() => {
      const now = this.o.now();
      if (this.working || !this.account || this.stopped === 'denied' || now < (this.pause ?? 0)) return;
      if (now - last < this.settings.minutes * MINUTE && !(this.quick && !this.keys)) return;
      last = now;
      if (!this.watcher) this.watch();
      this.run({ ifIdle: true }).catch(() => {});
    }, this.o.retryMs);
    this.run().catch(() => {});
  }

  stop() {
    clearInterval(this.timer);
    clearTimeout(this.soon);
    this.giveUp();
    this.watcher?.close();
    this.watcher = null;
  }

  /** While the QR code is shown: the phone's answer is looked for more often. */
  hurry(on) {
    this.quick = on;
  }

  watch() {
    this.watcher?.close();
    this.watcher = null;
    if (!this.settings.folder || !this.account) return;
    const changed = () => {
      clearTimeout(this.soon);
      // Once nothing was written for a moment. A round's own changes lead to one more, which finds nothing to do.
      this.soon = setTimeout(() => {
        if (this.stopped === 'denied' || this.o.now() < (this.pause ?? 0)) return;
        this.run().catch(() => {});
      }, this.o.settleMs);
    };
    try {
      this.watcher = fs.watch(this.settings.folder, { recursive: true }, changed);
      this.watcher.on('error', () => {
        this.watcher?.close();
        this.watcher = null; // tried again at the next round
      });
    } catch {
      // The folder is not there: the round says so.
    }
  }

  // ── what the user answers ────────────────────────────────────────────────

  /** [what] is 'allow' (delete them on the other side too), 'restore' (put them back) or 'trust' (it was decrypted). */
  answer(id, what) {
    if (!['allow', 'restore', 'trust'].includes(what)) return;
    this.sync?.[what](id);
    this.run().catch(() => {});
  }

  /** The folder of this computer is empty: everything comes again. */
  fillAgain() {
    this.sync?.restore(null);
    this.run().catch(() => {});
  }

  state() {
    const { folder, minutes, notes } = this.settings;
    const folders = (this.sync?.results ?? []).map((r) => ({ ...r, shared: this.isShared(r.id) }));
    return {
      account: this.account && { login: this.account.login, server: new URL(this.account.server).host, url: this.account.server },
      signingIn: !!this.signingIn, folder, minutes, notes: this.settings.root ?? this.notes(), ownNotes: !!notes,
      paired: !!this.keys, pairing: !!this.pairing, unpaired: this.unpaired,
      needsPhone: folders.some((r) => r.hold === 'noKey') && !this.keys,
      folders, stopped: this.stopped, working: this.working, progress: this.progress, at: this.at,
    };
  }
}
