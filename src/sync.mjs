// Keeps the notes folder of the account and a folder of this computer in step, both ways. See docs/DESIGN.md.
//
// What was last the same on both sides is remembered, and each side compared with it. Each folder at the top of the
// notes folder is looked at by itself, as is the set of files next to them. Every write says which version it
// replaces. What cannot be read, listed or understood is left alone, and never taken for a deletion.
import fs from 'node:fs';
import path from 'node:path';
import { writeSafely } from 'pond-desktop/files';
import { EXTENSION, FolderKey, MARKER, NameTooLong, readMarker, unb64u } from './format.mjs';
import { Local, NotNow } from './local.mjs';
import { merge } from './merge.mjs';
import { conflictName, fold, ignored, isConflict, isNote, isText, join, parent, sha, unusable } from './names.mjs';
import { syncPolicy } from './policy.mjs';
import { Remote } from './remote.mjs';

const DAY = 86_400_000;
const DEEPEST = 40;
const HELD = 64 * 1024 * 1024; // contents kept in memory between looking and doing

/**
 * The whole round is stopped, nothing was done: localGone (the folder of this computer is not there), localEmpty,
 * notesGone (the notes folder of the account is not there), notesEmpty.
 */
export class Stopped extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** Errors after which going on with the next file makes no sense. */
const ends = (e) => ['offline', 'denied', 'busy'].includes(e.code) && e.status !== 423; // 423: only that file, open elsewhere

/** Something changed while the round was at it. */
const later = (e) => e instanceof NotNow || ['notFound', 'changed', 'noParent'].includes(e.code);

/** Null when it is not text: it could not be written back as it was. */
function utf8(data) {
  const text = data.toString('utf8');
  return Buffer.from(text, 'utf8').equals(data) ? text : null;
}

/** Reads what this program kept; damaged, it is an error: starting anew by itself would make conflicts of everything. */
const load = (file, empty) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : empty);

/**
 * What to do with one file. [s] and [p] are its hash on the account and on this computer (null: not there), [known]
 * what was last the same, [mode] how the folder is encrypted now ('' for not).
 */
export function decide(known, s, p, mode) {
  if (s === null && p === null) return 'forget';
  if (s === p) return 'same';
  if (!known) return s === null ? 'up' : p === null ? 'down' : 'both';
  // The folder was encrypted, decrypted or given another key since: what is missing may only not be there yet.
  const other = known.mode !== mode;
  if (s === null) return p === known.hash && !other ? 'removeHere' : 'up';
  if (p === null) return s === known.hash ? 'removeThere' : 'down';
  // The phone read the file before our last change of it and wrote it back the other way.
  if (other && known.sent && s !== known.hash) return s === known.was ? 'up' : 'both';
  return p === known.hash ? 'down' : s === known.hash ? 'up' : 'both';
}

/**
 * Forgets what was the same on both sides, as for a new folder. Not that a folder is encrypted, nor what was removed
 * or replaced.
 */
export function forgetFiles(dir) {
  for (const name of ['folders', 'bases']) fs.rmSync(path.join(dir, name), { recursive: true, force: true });
}

export class Sync {
  /**
   * @param o.connect   (policy) => the WebDAV client with that policy
   * @param o.userId    the account's own id
   * @param o.notes     the notes folder, as a path of the account
   * @param o.folder    the folder of this computer
   * @param o.dir       where to remember
   * @param o.keys      () => { <folder>: { id, key } }: what the phone gave
   * @param o.percent, o.least  from how many deletions on the user is asked
   */
  constructor(o) {
    this.o = { now: Date.now, log: () => {}, progress: () => {}, settleMs: 2000, percent: 20, least: 3, parallel: 4, keepEveryMs: 600_000, maxBytes: 100 * 1024 * 1024, ...o };
    this.memoryFile = path.join(o.dir, 'memory.json');
    this.unitsDir = path.join(o.dir, 'folders');
    this.basesDir = path.join(o.dir, 'bases');
    this.memory = load(this.memoryFile, { locked: {}, fullAt: 0 });
    this.local = new Local({ root: o.folder, aside: path.join(o.dir, 'removed'), settleMs: this.o.settleMs, now: this.o.now, log: this.o.log });
    this.remote = new Remote({ dav: o.connect(syncPolicy({ notes: o.notes, locked: (name) => this.isLocked(name) })), notes: o.notes, userId: o.userId, now: this.o.now });
    this.allowed = new Map();
    this.restoring = new Set();
    this.results = [];
  }

  isLocked(name) {
    return Object.hasOwn(this.memory.locked, fold(name));
  }

  saveMemory() {
    writeSafely(this.memoryFile, JSON.stringify(this.memory));
  }

  unitFile(id) {
    return path.join(this.unitsDir, `${sha(id).slice(0, 32)}.json`);
  }

  /** What is remembered of each folder: { id, name, files: { <folded path>: known }, listings, marker }. */
  loadUnits() {
    if (!fs.existsSync(this.unitsDir)) return new Map();
    const all = fs.readdirSync(this.unitsDir).filter((n) => /^[0-9a-f]+\.json$/.test(n)).map((n) => load(path.join(this.unitsDir, n)));
    return new Map(all.map((u) => [u.id, u]));
  }

  save(state) {
    if (!Object.keys(state.files).length && !Object.keys(state.listings).length) fs.rmSync(this.unitFile(state.id), { force: true });
    else writeSafely(this.unitFile(state.id), JSON.stringify(state));
  }

  // ── what the user answers ────────────────────────────────────────────────

  /** Goes on with the deletions that the last round told of in this folder: no more than those, and once. */
  allow(id) {
    const q = this.results.find((r) => r.id === id)?.question;
    if (q) this.allowed.set(id, q);
  }

  /** Undoes them instead: what is missing on one side is put back from the other. For every folder without [id]. */
  restore(id = null) {
    this.restoring.add(id);
  }

  /** The names at the top of the folder of this computer that come from here. */
  copied() {
    if (!this.local.exists()) return [];
    const here = this.local.look('', false);
    const known = this.loadUnits();
    const loose = known.get('')?.files ?? {};
    return [
      ...[...here.dirs].filter(([id]) => Object.keys(known.get(id)?.files ?? {}).length).map(([, rel]) => rel),
      ...[...here.files].filter(([id]) => Object.hasOwn(loose, id)).map(([, f]) => f.rel),
    ];
  }

  /** The user says that they decrypted this folder on the phone, when this computer never had its key nor its notes. */
  trust(id) {
    if (this.results.find((r) => r.id === id)?.hold !== 'unproven') return;
    delete this.memory.locked[id];
    this.saveMemory();
  }

  // ── a round ──────────────────────────────────────────────────────────────

  /** Resolves with one result for each folder; see docs/DESIGN.md. Throws Stopped or DavError when it could not go on. */
  async round() {
    if (!this.local.exists()) throw new Stopped('localGone');
    const here = this.local.look('', false);
    const states = this.loadUnits();
    const many = [...states.values()].reduce((n, u) => n + Object.keys(u.files).length, 0);
    let there;
    try {
      there = await this.remote.list('');
    } catch (e) {
      throw e.code === 'notFound' ? new Stopped('notesGone') : e;
    }
    there = there.filter((e) => !ignored(e.name));
    if (many && !there.length) throw new Stopped('notesEmpty');
    if (many && !here.files.size && !here.dirs.size && !here.blocked.size && !this.restoring.has(null)) throw new Stopped('localEmpty');
    this.full = Math.abs(this.o.now() - this.memory.fullAt) > DAY;
    this.held = 0;
    this.remote.made.clear();

    const units = this.units(here, there, states);
    for (const u of units) {
      try {
        await this.plan(u);
      } catch (e) {
        if (ends(e)) throw e;
        this.fail(u, e);
      }
    }
    this.question(units, many);
    const todo = units.reduce((n, u) => n + (u.result.question ? 0 : u.steps.length), 0);
    let done = 0;
    this.step = () => this.o.progress(++done, todo);
    let ended;
    for (const u of units) {
      try {
        if (!ended && !u.result.question) await this.carryOut(u);
      } catch (e) {
        if (ends(e)) ended = e;
        else this.fail(u, e);
      }
      if (u.state) this.save(u.state);
    }
    this.local.prune();
    if (ended) throw ended;
    if (this.full && units.every((u) => u.result.state !== 'error')) {
      this.memory.fullAt = this.o.now();
      this.saveMemory();
    }
    this.restoring.clear();
    this.allowed.clear();
    this.results = units.filter((u) => u.shown).map((u) => u.result);
    return this.results;
  }

  fail(u, e) {
    this.o.log(`folder: ${e.code ?? e.name} ${e.status ?? ''}`);
    u.steps = [];
    u.shown = true;
    if (later(e)) {
      u.state.listings = {};
      return Object.assign(u.result, { state: 'waiting', waiting: u.result.waiting + 1 });
    }
    return Object.assign(u.result, { state: 'error', error: e.status === 507 ? 'full' : e.code ?? 'other' });
  }

  /** The folders of either side, and the loose files (id ''). */
  units(here, there, states) {
    const units = new Map();
    const unit = (id, name) => {
      if (!units.has(id)) {
        const state = states.get(id) ?? { id, files: {}, listings: {}, marker: null };
        units.set(id, { id, name, there: null, here: null, state, fresh: new Set(), steps: [], shown: true, result: { id, name, encrypted: false, state: 'ok', waiting: 0, skipped: [], foreign: 0, strays: 0, conflicts: 0, done: 0 } });
      }
      return units.get(id);
    };
    const loose = unit('', '');
    loose.server = there.filter((e) => !e.folder);
    loose.local = { files: here.files, dirs: new Map(), blocked: here.blocked, skipped: here.skipped };
    for (const e of there.filter((x) => x.folder)) {
      const u = unit(fold(e.name), e.name);
      // Two folders whose names are one on this computer.
      if (u.there) u.clash = true;
      if (unusable(e.name)) u.unusable = true;
      u.there = e;
    }
    for (const [id, rel] of here.dirs) unit(id, rel.normalize('NFC')).here = rel;
    for (const id of here.blocked) if (units.has(id)) units.get(id).clash = true;
    for (const [id, s] of states) if (id && Object.keys(s.files).length) unit(id, s.name);
    return [...units.values()];
  }

  // ── whether a folder is encrypted ────────────────────────────────────────

  /** What the phone said of the folder: { id, key }. */
  said(u) {
    const [, k] = Object.entries(this.o.keys()).find(([name]) => fold(name) === u.id) ?? [];
    const raw = typeof k?.key === 'string' ? unb64u(k.key) : null;
    if (!raw || raw.length !== 32) return null;
    const key = new FolderKey(raw);
    return key.id === k.id ? { id: key.id, key } : null;
  }

  lock(u, { id, times, proof }) {
    const now = this.memory.locked[u.id];
    if (now && now.id === id && now.times === times && now.proof === proof) return;
    this.memory.locked[u.id] = { id, times, proof };
    this.saveMemory();
  }

  /**
   * How the folder is encrypted: { mode, key, marker }, mode '' for not at all; or { hold }: nothing may be read nor
   * written there now. Once its marker was seen, or the phone said so, a folder stays encrypted until a marker proves,
   * with the key, that it was decrypted.
   */
  async recognise(u) {
    if (!u.id) return { mode: '' };
    const said = this.said(u);
    const known = this.memory.locked[u.id];
    const proofOf = (key) => sha(key.unlocked);
    const expected = known ?? (said && { id: said.id, times: 0, proof: proofOf(said.key) });
    if (!u.there) {
      if (!expected) return { mode: '', marker: null };
      this.lock(u, expected);
      return { hold: 'gone', mode: expected.id };
    }
    const m = (await this.children(u, '', u.there.tag)).find((e) => e.name === MARKER && !e.folder);
    if (!m) {
      if (!expected) return { mode: '', marker: null };
      this.lock(u, expected);
      return { hold: 'noMarker' };
    }
    if (!m.tag || u.state.marker?.tag !== m.tag) {
      const { data } = await this.remote.get(join(u.there.name, MARKER));
      u.state.marker = { tag: m.tag, says: readMarker(data) };
    }
    const marker = u.state.marker.says;
    if (!marker) {
      this.lock(u, expected ?? { id: '', times: 0, proof: null });
      return { hold: 'noMarker' };
    }
    const key = said?.id === marker.id ? said.key : null;
    if (marker.unlocked) {
      if (!expected) return { mode: '', marker: m.tag };
      const proof = key ? proofOf(key) : expected.id === marker.id ? expected.proof : null;
      if (proof && proof === sha(marker.unlocked) && marker.times >= expected.times && (!said || key)) {
        if (known) {
          delete this.memory.locked[u.id];
          this.saveMemory();
        }
        return { mode: '', marker: m.tag };
      }
      this.lock(u, expected);
      // Never had its key: this program cannot tell. The user may, as long as there is nothing of it here to send.
      return { hold: !proof && !said && !u.here && !Object.keys(u.state.files).length ? 'unproven' : 'notProven' };
    }
    if (known && marker.times < known.times) return { hold: 'older' };
    if (known && !key && (said?.id === known.id || marker.id !== known.id)) return { hold: said?.id === known.id ? 'older' : 'noKey' };
    this.lock(u, { id: marker.id, times: marker.times, proof: key ? proofOf(key) : known?.proof ?? null });
    return key ? { mode: key.id, key, marker: m.tag } : { hold: 'noKey' };
  }

  /** The listing of a folder of [u]; the one remembered as long as its [tag] is the same, except once a day. */
  async children(u, rel, tag) {
    const kept = u.state.listings[rel];
    if (kept && kept.tag === tag && ((tag && !this.full) || u.fresh.has(rel))) return kept.entries;
    const entries = (await this.remote.list(join(u.there.name, rel))).map(({ name, tag: t, size, folder, modified }) => ({ name, tag: t, size, folder, modified }));
    u.state.listings[rel] = { tag, entries };
    u.fresh.add(rel);
    return entries;
  }

  /** The account's side: { files, dirs, blocked, skipped, foreign }, by folded path, with names and paths in plain text. */
  async look(u, { key }) {
    const seen = { files: new Map(), dirs: new Map(), blocked: new Set(), skipped: new Set(), foreign: 0, strays: 0 };
    const listings = {};
    const go = async (entries, at, rel, depth, stray = false) => {
      if (depth > DEEPEST) throw new Error('too deep');
      for (const e of entries) {
        if (ignored(e.name)) continue;
        const raw = e.name.endsWith(EXTENSION);
        let name = key ? key.openName(e.name) : raw ? null : e.name;
        if (name?.endsWith(EXTENSION)) name = null; // encrypted twice, with two keys
        if (name === null) {
          // Encrypted with another key, or readable in an encrypted folder: the phone is at work on it.
          if (raw) seen.foreign++;
          else if (e.folder) {
            const path_ = join(at, e.name);
            const inside = await this.children(u, path_, e.tag);
            listings[path_] = u.state.listings[path_];
            await go(inside, path_, join(rel, e.name), depth + 1, true);
            continue;
          } else seen.strays++;
          seen.blocked.add(fold(join(rel, e.name)));
          continue;
        }
        if (stray) {
          seen.strays++;
          seen.blocked.add(fold(join(rel, name)));
          continue;
        }
        if (ignored(name)) continue;
        const to = join(rel, name);
        const id = fold(to);
        if (unusable(name) || seen.files.has(id) || seen.dirs.has(id) || (!e.folder && e.size > this.o.maxBytes)) {
          seen.blocked.add(id);
          seen.skipped.add(to);
        } else if (e.folder) {
          const path_ = join(at, e.name);
          seen.dirs.set(id, path_);
          const inside = await this.children(u, path_, e.tag);
          listings[path_] = u.state.listings[path_];
          await go(inside, path_, to, depth + 1);
        } else seen.files.set(id, { rel: to, path: join(at, e.name), tag: e.tag, size: e.size, modified: e.modified });
      }
    };
    if (!u.id) await go(u.server, '', '', 0);
    else if (u.there) {
      const entries = await this.children(u, '', u.there.tag);
      listings[''] = u.state.listings[''];
      await go(entries, '', '', 0);
    }
    u.state.listings = listings; // without the folders that are gone
    return seen;
  }

  // ── what is to be done ───────────────────────────────────────────────────

  async plan(u) {
    const { result: r, state } = u;
    state.name = u.name;
    if (u.clash || u.unusable) return Object.assign(r, { state: 'hold', hold: u.clash ? 'clash' : 'unusable' });
    u.is = await this.recognise(u);
    r.encrypted = !!u.id && this.isLocked(u.id);
    if (u.is.hold && u.is.hold !== 'gone') return Object.assign(r, { state: 'hold', hold: u.is.hold });

    if (u.id) u.local = u.here === null ? { files: new Map(), dirs: new Map(), blocked: new Set(), skipped: new Set() } : this.local.look(u.here);
    u.server = await this.look(u, u.is);
    const [S, L] = [u.server, u.local];
    const known = state.files;
    r.foreign = S.foreign;
    r.strays = S.strays;
    r.skipped = [...new Set([...S.skipped, ...[...L.skipped].map((n) => this.relOf(u, { rel: join(u.here, n) }))])];
    r.conflicts = [...L.files.values()].filter((f) => isConflict(f.rel)).length;
    const blocked = [...S.blocked, ...L.blocked];
    const blocker = (id) => blocked.find((b) => id === b || id.startsWith(`${b}/`));
    const told = new Set(r.skipped.map(fold));

    for (const id of new Set([...S.files.keys(), ...L.files.keys(), ...Object.keys(known)])) {
      const by = blocker(id);
      if (by !== undefined) {
        if (!told.has(by)) r.waiting++;
        continue;
      }
      const step = { id, s: S.files.get(id) ?? null, p: L.files.get(id) ?? null, known: known[id] ?? null };
      try {
        step.ph = step.p && this.local.hash(step.p, step.known);
        // A file that is only on the account is read when it is written here.
        step.sh = step.s && (step.p || step.known ? await this.serverHash(u, step) : '?');
      } catch (e) {
        if (ends(e)) throw e;
        r.waiting++;
        this.o.log(`not read: ${e.code ?? e.message}`);
        continue;
      }
      step.do = decide(step.known, step.sh, step.ph, u.is.mode);
      if (step.do === 'same' && step.known && step.known.mode === u.is.mode && step.known.hash === step.sh && step.known.tag === step.s.tag
        && step.known.size === step.p.size && step.known.mtime === step.p.mtime) continue;
      u.steps.push(step);
    }
    if (u.is.hold === 'gone') {
      // Encrypted, and no longer on the account: it cannot be put back from here.
      r.hold = 'gone';
      r.state = 'hold';
      const all = u.steps.length;
      u.steps = u.steps.filter((x) => x.do === 'forget' || x.do === 'removeHere');
      r.waiting += all - u.steps.length;
      u.shown = L.files.size > 0;
    } else if (!u.id) u.shown = S.files.size + L.files.size + r.skipped.length + r.foreign > 0;
    else u.shown = !!u.there || L.files.size > 0;
    await this.count(u);
  }

  async serverHash(u, step) {
    const { s, known } = step;
    if (known && s.tag && known.tag === s.tag && known.mode === u.is.mode) return known.hash;
    const data = await this.fetch(u, s);
    if (this.held + data.length < HELD) {
      this.held += data.length;
      step.data = data;
    }
    return sha(data);
  }

  serverPath(u, file) {
    return join(u.there?.name, file.path);
  }

  /** The content of a file of the account, in plain text. */
  async fetch(u, s) {
    const got = await this.remote.get(this.serverPath(u, s));
    if (got.tag && s.tag && got.tag !== s.tag) throw new NotNow('changed meanwhile');
    return u.is.key ? u.is.key.open(got.data) : got.data;
  }

  /** The deletions of a folder; a file found again under another name is not one. */
  async count(u) {
    const { steps, result: r } = u;
    if (this.restoring.has(u.id) || this.restoring.has(null)) {
      for (const x of steps) {
        if (x.do === 'removeThere') x.do = 'down';
        else if (x.do === 'removeHere' && u.is.hold !== 'gone') x.do = 'up';
      }
    }
    const of = (what) => steps.filter((x) => x.do === what);
    const known = Object.keys(u.state.files).length;
    const [here, there] = [of('removeHere'), of('removeThere')];
    const newHere = new Set(of('up').filter((x) => !x.known).map((x) => x.ph));
    u.there_ = there.filter((x) => !newHere.has(x.known.hash)).length;
    u.here_ = here.length;
    if (here.length >= this.o.least) {
      const news = new Set();
      for (const x of of('down').filter((y) => !y.known)) news.add(await this.serverHash(u, Object.assign(x, { known: null })).catch((e) => { if (ends(e)) throw e; }));
      u.here_ = here.filter((x) => !news.has(x.known.hash)).length;
    }
    // Gone or empty as a whole, on one side.
    u.whole = !!u.id && known > 0 && ((there.length > 0 && !u.local.files.size) || (here.length > 0 && !u.server.files.size));
    const most = (what) => Math.max(...[u.server, u.local].map((side) => [...side.files.keys()].filter(what).length));
    r.notes = most(isNote);
    r.others = most((rel) => !isNote(rel));
  }

  /** Marks the folders whose deletions the user is to be asked about. */
  question(units, many) {
    const open = units.filter((u) => {
      const n = (u.here_ ?? 0) + (u.there_ ?? 0);
      const yes = this.allowed.get(u.id);
      return n && !(yes && u.here_ <= yes.here && u.there_ <= yes.account);
    });
    const tooMany = (n, all) => n >= this.o.least && n * 100 > all * this.o.percent;
    const total = open.reduce((n, u) => n + u.here_ + u.there_, 0);
    for (const u of open) {
      if (!u.whole && !tooMany(u.here_ + u.there_, Object.keys(u.state.files).length) && !tooMany(total, many)) continue;
      u.result.question = { here: u.here_, account: u.there_, whole: u.whole, back: u.is.hold !== 'gone' };
      if (u.result.state === 'ok') u.result.state = 'question';
    }
  }

  // ── doing it ─────────────────────────────────────────────────────────────

  async carryOut(u) {
    const { result: r, state } = u;
    const run = async (x) => {
      try {
        await this.apply(u, x);
        if (!['forget', 'same'].includes(x.do)) r.done++;
      } catch (e) {
        if (ends(e)) throw e;
        if (e instanceof NameTooLong) r.skipped.push(x.p?.rel ?? '');
        else if (e.status === 507) throw e;
        else {
          r.waiting++;
          if (later(e)) state.listings = {}; // whatever its tag says
          this.o.log(`${x.do}: ${e.code ?? e.message}`);
        }
      } finally {
        this.step();
        x.data = undefined;
      }
    };
    // New files come several at once. Not remembered yet if it is cut: found the same at the next round.
    const news = u.steps.filter((x) => x.do === 'down' && !x.known && !x.p);
    let next = 0;
    let failed;
    await Promise.all(Array.from({ length: this.o.parallel }, async () => {
      while (next < news.length && !failed) {
        const n = next++;
        await run(news[n]).catch((e) => { failed = e; });
        if (n % 100 === 99) this.save(state);
      }
    }));
    if (news.length) this.save(state);
    if (failed) throw failed;
    // Deletions last: nothing leaves its old place before it is in the new one.
    const late = (x) => x.do.startsWith('remove');
    for (const x of [...u.steps.filter((y) => !late(y)), ...u.steps.filter(late)]) {
      if (news.includes(x)) continue;
      await run(x);
      if (!['forget', 'same'].includes(x.do)) this.save(state);
    }
    await this.emptied(u);
    // An encrypted folder without notes is made here, so that the first one can be written in it.
    if (u.is.key && u.here === null) fs.mkdirSync(this.local.at(u.name), { recursive: true });
    if (r.state === 'ok' && (r.waiting || r.strays)) r.state = 'waiting';
  }

  /** Just before each change on the account: the folder is still encrypted, or not, as it was when looked at. */
  async guard(u) {
    if (!u.id) return;
    const marker = await this.remote.stat(join(u.there?.name ?? u.name, MARKER));
    if ((marker?.tag ?? null) !== u.is.marker) throw new NotNow('encrypted or decrypted meanwhile');
  }

  /** Where [rel] goes on the account, in the folders that are there already whatever the case of their names. */
  target(u, rel) {
    const names = rel.split('/');
    let at = '';
    names.forEach((name, i) => {
      const there = i < names.length - 1 && u.server.dirs.get(fold(names.slice(0, i + 1).join('/')));
      const plain = name.normalize('NFC');
      at = there || join(at, u.is.key ? u.is.key.sealName(plain) : plain);
    });
    return at;
  }

  /** Where it goes on this computer. */
  place(u, rel) {
    const names = rel.split('/');
    let at = u.id ? u.here ?? u.name : '';
    names.forEach((name, i) => {
      at = (i < names.length - 1 && u.local.dirs.get(fold(names.slice(0, i + 1).join('/')))) || join(at, name);
    });
    return at;
  }

  relOf(u, file) {
    return u.id ? file.rel.slice(file.rel.indexOf('/') + 1) : file.rel;
  }

  async send(u, rel, s, data) {
    const at = s ? s.path : this.target(u, rel);
    const top = u.id ? u.there?.name ?? u.name : '';
    if (s && !s.tag) throw new NotNow('no version to replace');
    if (!s && u.id) {
      if (!u.there) {
        await this.guard(u);
        await this.remote.mkdir(top);
        u.there = { name: u.name, tag: '', folder: true };
      }
      const [names, sealed] = [rel.split('/'), at.split('/')];
      for (let n = 1; n < names.length; n++) {
        const id = fold(names.slice(0, n).join('/'));
        if (u.server.dirs.has(id)) continue;
        await this.guard(u);
        const folder = sealed.slice(0, n).join('/');
        await this.remote.mkdir(join(top, folder));
        u.server.dirs.set(id, folder);
      }
    }
    await this.guard(u);
    return this.remote.put(join(top, at), u.is.key ? u.is.key.seal(data) : data, s ? s.tag : null);
  }

  baseFile(u, id) {
    return path.join(this.basesDir, sha(`${u.id}/${id}`));
  }

  /** What was last the same, to merge with; null when it is not kept. */
  baseOf(u, id, known) {
    const file = this.baseFile(u, id);
    if (!known || !fs.existsSync(file)) return null;
    const data = fs.readFileSync(file);
    return sha(data) === known.hash ? data : null;
  }

  /** [tag] is that of the account's version, '' when it is not known: it is then read again. */
  remember(u, id, data, tag, file, more = {}) {
    if (isText(file.rel)) writeSafely(this.baseFile(u, id), data);
    u.state.files[id] = { hash: sha(data), mode: u.is.mode, tag: tag ?? '', size: file.size, mtime: file.mtime, sent: false, ...more };
  }

  forget(u, id) {
    delete u.state.files[id];
    fs.rmSync(this.baseFile(u, id), { force: true });
  }

  async apply(u, x) {
    const { id, s, p, known } = x;
    const theirs = async () => x.data ?? this.fetch(u, s);
    const ours = () => this.local.read(p, x.ph);
    switch (x.do) {
      case 'forget':
        this.forget(u, id);
        break;
      case 'same':
        this.remember(u, id, ours(), s.tag, p);
        break;
      case 'down': {
        const data = await theirs();
        const file = this.local.write(p?.rel ?? this.place(u, s.rel), p, x.ph, data, s.modified);
        this.remember(u, id, data, s.tag, file);
        break;
      }
      case 'up': {
        const data = ours();
        const at = this.o.now();
        // The version replaced, but not each one of a text being written here.
        const keep = s && !(known?.sent && at - known.kept < this.o.keepEveryMs);
        if (keep) this.local.keep(p.rel, this.baseOf(u, id, known) ?? await theirs());
        const tag = await this.send(u, this.relOf(u, p), s, data);
        this.remember(u, id, data, tag, p, { sent: true, was: known?.hash ?? null, kept: keep ? at : known?.kept ?? 0 });
        break;
      }
      case 'removeHere':
        if (u.is.hold !== 'gone') await this.reallyGone(u, x);
        this.local.remove(p, x.ph);
        this.forget(u, id);
        break;
      case 'removeThere':
        if (!s.tag) throw new NotNow('no version to move');
        await this.remote.trash(this.serverPath(u, s), s.tag, () => this.guard(u));
        this.forget(u, id);
        (u.left ??= new Set()).add(parent(s.path));
        break;
      case 'both':
        await this.reconcile(u, x, await theirs(), ours());
        break;
    }
  }

  /** Asked by itself before anything is removed here: a listing alone is not trusted for that. */
  async reallyGone(u, x) {
    const rel = this.relOf(u, x.p);
    if (await this.remote.stat(join(u.id ? u.there?.name ?? u.name : '', this.target(u, rel)))) throw new NotNow('it is there after all');
  }

  /** Changed on both sides: in one text when the lines are not the same ones, else both are kept. */
  async reconcile(u, x, theirs, ours) {
    const { id, s, p, known } = x;
    const old = this.baseOf(u, id, known);
    const texts = old && !(known.sent && known.mode !== u.is.mode) ? [old, ours, theirs].map(utf8) : [null];
    const merged = texts.every((t) => t !== null) ? merge(...texts) : null;
    if (merged !== null) {
      const data = Buffer.from(merged, 'utf8');
      const file = this.local.write(p.rel, p, x.ph, data);
      this.local.keep(p.rel, theirs);
      const tag = await this.send(u, this.relOf(u, p), s, data);
      this.remember(u, id, data, tag, file, { sent: true, was: sha(theirs), kept: this.o.now() });
      return;
    }
    // The copy first, on both sides: both texts are then safe, whatever happens next.
    const taken = (k) => u.server.files.has(k) || u.local.files.has(k) || u.server.dirs.has(k) || u.local.dirs.has(k) || k in u.state.files;
    const rel = conflictName(this.relOf(u, p), new Date(this.o.now()).toISOString().slice(0, 10), taken);
    const tag = await this.send(u, rel, null, ours);
    const copy = this.local.write(this.place(u, rel), null, null, ours);
    this.remember(u, fold(rel), ours, tag, copy, { sent: true, was: null, kept: 0 });
    u.local.files.set(fold(rel), copy);
    u.result.conflicts++;
    const file = this.local.write(p.rel, p, x.ph, theirs, s.modified);
    this.remember(u, id, theirs, s.tag, file);
  }

  /** The folders of the account that were emptied because they are gone here go to the trash too. */
  async emptied(u) {
    if (!u.id || !u.left) return;
    const top = u.there.name;
    for (const first of u.left) {
      for (let at = first; ; at = parent(at)) {
        if (!at && u.is.mode) break; // an encrypted folder keeps its marker
        const here = at ? [...u.server.dirs].find(([, p]) => p === at)?.[0] : '';
        if (fs.existsSync(at ? this.local.at(this.place(u, here)) : this.local.at(u.here ?? u.name))) break;
        try {
          // Asked last of all: what would come into it after that goes to the trash with it, and is not lost.
          await this.remote.trash(join(top, at), undefined, async () => {
            if ((await this.remote.list(join(top, at))).length) throw new NotNow('no longer empty');
            await this.guard(u);
          });
        } catch (e) {
          if (ends(e)) throw e;
          break; // it does no harm there
        }
        if (!at) break;
      }
    }
  }
}
