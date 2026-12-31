// The notes of the folder of this computer, for the window: list, search, read, change. The sync is not involved: it
// carries what is written here as it does for any other editor. See docs/DESIGN.md, "The notes window".
//
// Two rules. A path is checked before each use (at): nothing outside the folder, hidden, or behind a link. And a file
// is replaced only when it is still what the change was made on (write): else both are kept or merged.
import fs from 'node:fs';
import path from 'node:path';
import { writeSafely } from 'pond-desktop/files';
import { makeSerialRunner } from 'pond-desktop/once';
import { EXTENSION, MAX_NAME } from './format.mjs';
import { ingredientsOf, isRecipe, known, propose, quantities, recipe } from './ingredients.mjs';
import { candidates, clean, free, rebase, title, wiki, within } from './links.mjs';
import { Local } from './local.mjs';
import { merge } from './merge.mjs';
import { base, conflictName, fold, ignored, isNote, join, parent, sha, unusable } from './names.mjs';
import { Editable, decode, excerpt, parseNote, plain, tick } from './note-text.mjs';
import { SearchIndex, byTitle, sorted } from './search.mjs';

const PREFIX = 'lilypad'; // of the temporary files, as in local.mjs
const MOST = 5 * 1024 * 1024; // a larger note is listed, not read
const TOGETHER = 16; // files read at once
const [LINES, WIDTH] = [3, 200]; // of an extract in the list
const top = (rel) => rel.split('/')[0];
const strange = (name) => ignored(name) || unusable(name) || name.endsWith(EXTENSION);

/** A path that is none of the notes folder's, or a name that cannot be used. */
export class Refused extends Error {
  constructor(code = 'refused') {
    super(code);
    this.code = code;
  }
}

/** Not to be saved now; [soon]: somebody is writing it at this moment. */
class NotNow extends Error {
  constructor(soon = false) {
    super('not now');
    this.code = 'now';
    this.soon = soon;
  }
}

export class Notes {
  /**
   * @param o.dir      where this program keeps its own files
   * @param o.trash    async (file or folder) => moves it to the system's trash; throws when it cannot
   * @param o.locked, o.shared  (name of a folder at the top) => whether it is encrypted, or shared
   * @param o.changed  called when the lists may be others
   */
  constructor(o) {
    this.o = { now: Date.now, log: () => {}, changed: () => {}, locked: () => false, shared: () => false, keepEveryMs: 600_000, settleMs: 300, watchMs: 250, ...o };
    this.draftsDir = path.join(o.dir, 'drafts');
    this.recipeFile = path.join(o.dir, 'recipe.json');
    this.count = 0;
    this.root = null;
    this.clear();
    this.scan = makeSerialRunner(() => this.look());
  }

  clear() {
    this.files = new Map(); // every file: path -> { size, mtime }
    this.dirs = new Set();
    this.docs = new Map(); // the notes
    this.index = new SearchIndex();
    this.opened = new Map();
    this.ready = false;
    this.gone = false;
    this.recipes = null;
  }

  // ── the folder ───────────────────────────────────────────────────────────

  /** Shows this folder from now on; null for none. Resolves once it has been read. */
  async use(folder) {
    if (folder === this.root) return;
    this.stop();
    if (!folder) return;
    this.root = folder;
    this.kept = new Local({ root: folder, aside: path.join(this.o.dir, 'replaced'), settleMs: 0, now: this.o.now, log: this.o.log });
    this.kept.prune();
    await this.refresh();
  }

  stop() {
    clearTimeout(this.soon);
    this.watcher?.close();
    this.watcher = null;
    this.root = null;
    this.clear();
  }

  /** Looks at the folder again, and goes on watching it. */
  refresh() {
    this.watch();
    return this.scan();
  }

  watch() {
    if (this.watcher || !this.root) return;
    try {
      this.watcher = fs.watch(this.root, { recursive: true }, () => {
        clearTimeout(this.soon);
        this.soon = setTimeout(() => this.scan().catch(() => {}), this.o.watchMs);
      });
      this.watcher.on('error', () => {
        this.watcher?.close();
        this.watcher = null;
      });
    } catch {
      // Not there: looked for again at the next refresh.
    }
  }

  async look() {
    const { root } = this;
    if (!root) return;
    const files = new Map();
    const dirs = new Set();
    const go = async (rel) => {
      const entries = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true });
      await Promise.all(entries.map(async (e) => {
        if (strange(e.name) || e.isSymbolicLink()) return;
        const to = join(rel, e.name);
        try {
          if (e.isDirectory()) {
            await go(to);
            dirs.add(to);
          } else if (e.isFile()) {
            const s = await fs.promises.stat(path.join(root, to));
            files.set(to, { size: s.size, mtime: s.mtimeMs, born: s.birthtimeMs || s.mtimeMs });
          }
        } catch {
          // Gone meanwhile, or not to be read.
        }
      }));
    };
    let gone = false;
    await go('').catch(() => { gone = true; });
    if (root !== this.root) return;
    Object.assign(this, { files, dirs, gone });
    for (const rel of [...this.docs.keys()]) if (!files.has(rel)) this.forget(rel);
    const news = [...files].filter(([rel, f]) => isNote(rel) && (this.docs.get(rel)?.mtime !== f.mtime || this.docs.get(rel)?.size !== f.size));
    for (const [rel, f] of news) if (!this.docs.has(rel)) this.docs.set(rel, { ...this.bare(rel), modified: f.mtime, created: f.born });
    this.ready = true;
    this.o.changed();
    let told = Date.now();
    for (let i = 0; i < news.length; i += TOGETHER) {
      const some = news.slice(i, i + TOGETHER);
      // One that cannot be read is listed by its name.
      const texts = await Promise.all(some.map(([rel, f]) => (f.size <= MOST ? fs.promises.readFile(path.join(root, rel)).catch(() => null) : null)));
      if (root !== this.root) return;
      some.forEach(([rel, f], n) => this.learn(rel, texts[n], f));
      if (Date.now() - told > 400) {
        this.o.changed();
        told = Date.now();
      }
    }
    if (news.length) this.o.changed();
  }

  bare(rel) {
    return { rel, title: title(rel).normalize('NFC'), excerpt: [], hash: null, ingredients: null };
  }

  learn(rel, data, { size, mtime, born }) {
    const note = parseNote(data ? data.toString('utf8') : '');
    const doc = { ...this.bare(rel), size, mtime, modified: mtime, created: note.created ?? born ?? mtime };
    if (data) {
      doc.hash = sha(data);
      const lines = excerpt(note.body, LINES + 1).map((l) => l.text.slice(0, WIDTH));
      // A title said once is enough.
      if (lines[0] && fold(lines[0]) === fold(doc.title)) lines.shift();
      doc.excerpt = lines.slice(0, LINES);
      if (isRecipe(note.body)) doc.ingredients = ingredientsOf(note.body);
    }
    this.docs.set(rel, doc);
    this.recipes = null;
    this.index.put(rel, { title: doc.title, headings: note.headings, body: plain(note.body), modified: mtime });
  }

  forget(rel) {
    this.docs.delete(rel);
    this.index.remove(rel);
    this.recipes = null;
  }

  // ── lists ────────────────────────────────────────────────────────────────

  /** The folders, each after the one it is in: { rel, name, depth, notes (at any depth), encrypted, shared }. */
  folders() {
    const notes = new Map();
    const others = new Set();
    const up = (rel, what) => { for (let at = parent(rel); at; at = parent(at)) what(at); };
    for (const rel of this.files.keys()) {
      if (isNote(rel)) up(rel, (d) => notes.set(d, (notes.get(d) ?? 0) + 1));
      else up(rel, (d) => others.add(d));
    }
    const order = (a, b) => {
      const [x, y] = [a.split('/'), b.split('/')];
      for (let i = 0; i < x.length && i < y.length; i++) if (x[i] !== y[i]) return byTitle(x[i], y[i]);
      return x.length - y.length;
    };
    // Not a folder of pictures only.
    return [...this.dirs].filter((d) => notes.has(d) || !others.has(d)).sort(order).map((rel) => {
      const first = !rel.includes('/');
      return { rel, name: base(rel), depth: rel.split('/').length - 1, notes: notes.get(rel) ?? 0, encrypted: first && this.o.locked(rel), shared: first && this.o.shared(rel) };
    });
  }

  /** [folder]: null for all notes, '' for those in none, else those in it at any depth. */
  list({ folder = null, sort = 'modified', most = 200 } = {}) {
    const all = [...this.docs.values()].filter((d) => folder === null || (folder === '' ? !d.rel.includes('/') : within(d.rel, folder)));
    return { total: all.length, notes: sorted(all, sort).slice(0, most).map((d) => ({ rel: d.rel, title: d.title, folder: parent(d.rel), lines: d.excerpt, at: sort === 'created' ? d.created : d.modified })) };
  }

  state() {
    return {
      ready: this.ready, gone: this.gone, all: this.docs.size, loose: [...this.docs.keys()].filter((r) => !r.includes('/')).length,
      folders: this.folders(), drafts: this.drafts(),
    };
  }

  search(query) {
    return this.index.search(String(query)).map(({ id, ...hit }) => ({ rel: id, folder: parent(id), ...hit }));
  }

  // ── paths ────────────────────────────────────────────────────────────────

  there() {
    return !!this.root && (fs.statSync(this.root, { throwIfNoEntry: false })?.isDirectory() ?? false);
  }

  /** The place of [rel] on the disk. Throws Refused when it is not one of the notes folder's own. */
  at(rel) {
    if (!this.root || typeof rel !== 'string') throw new Refused();
    const names = rel.split('/');
    if (names.some(strange)) throw new Refused();
    const at = path.join(this.root, ...names);
    // What is there already is really there: not behind a link, nor under a short name of Windows (NAME~1).
    let deep = names.length;
    while (deep && !fs.lstatSync(path.join(this.root, ...names.slice(0, deep)), { throwIfNoEntry: false })) deep--;
    if (deep) {
      const real = path.relative(fs.realpathSync.native(this.root), fs.realpathSync.native(path.join(this.root, ...names.slice(0, deep))));
      if (fold(real.replaceAll(path.sep, '/')) !== fold(names.slice(0, deep).join('/'))) throw new Refused();
    }
    return at;
  }

  is(rel, what) {
    try {
      return !!fs.statSync(this.at(rel), { throwIfNoEntry: false })?.[what]();
    } catch {
      return false;
    }
  }

  isFile(rel) {
    return this.is(rel, 'isFile');
  }

  isFolder(rel) {
    return rel === '' ? this.there() : this.is(rel, 'isDirectory');
  }

  /** The file that a link of the note [rel] names, or null. */
  follow(rel, link) {
    return candidates(parent(rel), link).find((c) => this.isFile(c)) ?? null;
  }

  followWiki(rel, name) {
    const found = wiki(parent(rel), name, new Set(this.files.keys()));
    return found && this.isFile(found) ? found : null;
  }

  // ── reading and writing ──────────────────────────────────────────────────

  /** The content of a file; null when it is not there. Throws NotNow when it cannot be read. */
  read(rel) {
    const at = this.at(rel);
    try {
      return fs.readFileSync(at);
    } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
      throw new NotNow();
    }
  }

  /** Puts [data] at [rel] in place of [before] (null: nothing is there). Throws when that is not so. */
  write(rel, before, data) {
    const at = this.at(rel);
    if (!this.there()) throw new NotNow(); // never made again by itself: it may be on a disk that is not connected
    const stat = () => fs.statSync(at, { throwIfNoEntry: false });
    const was = stat();
    const now = this.read(rel);
    if (now === null ? before !== null : !before?.equals(now)) throw new NotNow(true);
    writeSafely(at, data, {
      prefix: PREFIX,
      check: () => {
        const s = stat();
        if (!!s !== !!was || (s && (s.size !== was.size || s.mtimeMs !== was.mtimeMs))) throw new NotNow(true);
      },
    });
    const s = stat();
    this.files.set(rel, { size: s.size, mtime: s.mtimeMs, born: s.birthtimeMs || s.mtimeMs });
    if (isNote(rel)) this.learn(rel, data, this.files.get(rel));
    this.o.changed();
  }

  take(o, data) {
    const text = decode(data);
    o.data = data;
    o.text = new Editable(text ?? data.toString('utf8'));
    o.fixed = text === null;
  }

  /**
   * Opens a note: { id, rel, title, text, fixed (it cannot be edited), draft }, or null when it is not there. With a text
   * that could not be saved, that is the one given, and put() is to be called with it.
   */
  open(rel) {
    if (!isNote(rel)) throw new Refused();
    const data = this.read(rel);
    if (data && data.length > MOST) throw new Refused('tooLarge');
    const draft = this.draftOf(rel);
    if (!data && !draft) return null;
    const id = ++this.count;
    const o = { rel, kept: 0, draft: draft ? this.draftFile(rel) : null };
    this.take(o, draft ? Buffer.from(draft.base, 'base64') : data);
    const hash = sha(o.data);
    o.twins = new Set([...this.docs.values()].filter((d) => d.hash === hash).map((d) => d.rel));
    this.opened.set(id, o);
    return { id, ...this.says(o), text: draft?.text ?? o.text.text, draft: !!draft };
  }

  close(id) {
    this.opened.delete(id);
  }

  says(o) {
    return { rel: o.rel, title: title(o.rel).normalize('NFC'), fixed: o.fixed };
  }

  /** What the read view shows of [text], and whether it is a recipe. */
  view(text) {
    return { body: parseNote(text).body, recipe: isRecipe(text) };
  }

  /**
   * The editor of the note [id] has [text]: makes the file hold it, and gives back what the editor is to show:
   * { state, text, rel, title, fixed, told }. state: 'saved'; 'kept', not saved but put aside ([soon]: worth trying again
   * at once, also for 'saved' when somebody is writing the file); 'gone', no longer in the folder and nothing to save; 'closed'. told: 'moved', 'back', 'merged',
   * 'conflict' (with [copy]) or null.
   */
  async put(id, text) {
    const o = this.opened.get(id);
    if (!o) return { state: 'closed' };
    const typed = !o.fixed && text !== o.text.text;
    let done;
    try {
      // Where it went is known once the folder was looked at.
      if (this.there() && this.read(o.rel) === null) await this.scan();
      done = this.settle(o, text, typed);
    } catch (e) {
      if (!(e instanceof NotNow)) this.o.log(`not saved: ${e.code ?? e.name}`);
      if (!typed) return { state: 'saved', soon: !!e.soon, ...this.says(o), text: o.text.text, told: null };
      this.keepDraft(o, text);
      return { state: 'kept', soon: !!e.soon, ...this.says(o), text, told: null };
    }
    if (done.state !== 'gone') this.dropDraft(o);
    return { state: 'saved', told: null, ...this.says(o), text: o.text.text, ...done };
  }

  settle(o, text, typed) {
    if (!this.there()) throw new NotNow();
    let now = this.read(o.rel);
    let told = null;
    if (!now) {
      const to = this.movedTo(o);
      if (to) {
        o.rel = to;
        now = this.read(to);
        told = 'moved';
      }
    }
    if (!now) {
      if (!typed) return { state: 'gone' };
      this.replace(o, null, Buffer.from(o.text.restore(text), 'utf8'));
      return { told: 'back' };
    }
    if (now.equals(o.data)) {
      if (typed) this.replace(o, now, Buffer.from(o.text.restore(text), 'utf8'));
      return { told };
    }
    // Changed by another: the sync, or another editor, which may not have written all of it yet.
    const s = fs.statSync(this.at(o.rel));
    if (Math.abs(this.o.now() - s.mtimeMs) < this.o.settleMs) throw new NotNow(true);
    if (!typed) {
      this.take(o, now);
      return { told };
    }
    const theirs = decode(now) === null ? null : new Editable(decode(now));
    const merged = theirs && merge(o.text.text, text, theirs.text);
    if (typeof merged === 'string') {
      const data = Buffer.from(theirs.restore(merged), 'utf8');
      if (data.equals(now)) this.take(o, now);
      else this.replace(o, now, data);
      return { told: merged === text ? told : 'merged' };
    }
    // The same lines: the other text first, so that both are safe whatever happens next.
    const mine = Buffer.from(o.text.restore(text), 'utf8');
    const copy = conflictName(o.rel, new Date(this.o.now()).toISOString().slice(0, 10), this.taken(parent(o.rel)));
    this.write(copy, null, now);
    this.replace(o, now, mine);
    return { told: 'conflict', copy: title(copy) };
  }

  replace(o, before, data) {
    const ours = before?.equals(o.data);
    if (before && (!ours || this.o.now() - o.kept >= this.o.keepEveryMs)) {
      this.kept.keep(o.rel, before);
      o.kept = this.o.now();
    }
    this.write(o.rel, before, data);
    this.take(o, data);
  }

  /** Where the note is now, when the very same text came up at one other place since it was opened. */
  movedTo(o) {
    const hash = sha(o.data);
    const found = [...this.docs.values()].filter((d) => d.hash === hash && !o.twins.has(d.rel) && this.isFile(d.rel));
    return found.length === 1 ? found[0].rel : null;
  }

  /** The note [id], deleted elsewhere, is written again. */
  async putBack(id, text) {
    const o = this.opened.get(id);
    if (!o) return { state: 'closed' };
    if (this.read(o.rel) === null) this.write(o.rel, null, Buffer.from(o.text.restore(text), 'utf8'));
    return this.put(id, text);
  }

  /** Ticks the box of a line of the note as it is shown. Changed meanwhile, nothing is ticked: the new text is to be seen first. */
  async tick(id, line, checked) {
    const o = this.opened.get(id);
    const seen = o?.text.text;
    const now = await this.put(id, seen);
    if (now.state !== 'saved' || now.text !== seen || o.fixed) return now;
    const next = tick(o.text.original, line, checked);
    if (next === null) return now;
    const { text } = new Editable(next);
    const r = await this.put(id, text);
    return { ...r, ticked: r.text === text };
  }

  // ── what could not be saved ──────────────────────────────────────────────

  draftFile(rel) {
    return path.join(this.draftsDir, `${sha(`${this.root}\n${rel}`).slice(0, 32)}.json`);
  }

  keepDraft(o, text) {
    o.draft ??= this.draftFile(o.rel);
    writeSafely(o.draft, JSON.stringify({ folder: this.root, rel: o.rel, base: o.data.toString('base64'), text }));
  }

  dropDraft(o) {
    if (o.draft) fs.rmSync(o.draft, { force: true });
    o.draft = null;
  }

  readDraft(file) {
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      return d.folder === this.root && typeof d.rel === 'string' && typeof d.text === 'string' && typeof d.base === 'string' ? d : null;
    } catch {
      return null;
    }
  }

  draftOf(rel) {
    return this.readDraft(this.draftFile(rel));
  }

  /** The notes with a text that could not be saved yet. */
  drafts() {
    if (!this.root || !fs.existsSync(this.draftsDir)) return [];
    return fs.readdirSync(this.draftsDir).filter((n) => n.endsWith('.json')).map((n) => this.readDraft(path.join(this.draftsDir, n))).filter(Boolean)
      .map((d) => ({ rel: d.rel, title: title(d.rel) }));
  }

  // ── new, rename, move, delete ────────────────────────────────────────────

  /** (path) => whether something of [folder] has that name, in any case. */
  taken(folder, but = null) {
    const at = folder ? this.at(folder) : this.root;
    const names = fs.existsSync(at) ? fs.readdirSync(at) : [];
    const all = new Set(names.map((n) => fold(join(folder, n))));
    if (but) all.delete(fold(but));
    return (rel) => all.has(fold(rel));
  }

  /** A free path for [name] in [folder]; [but] is what is being renamed. Throws Refused('name'). */
  place(folder, name, but = null) {
    if (!this.isFolder(folder)) throw new Refused('gone');
    const good = clean(String(name));
    if (!good || strange(good)) throw new Refused('name');
    const rel = free(join(folder, good), this.taken(folder, but));
    if (this.o.locked(top(rel)) && rel.includes('/') && Buffer.byteLength(base(rel)) > MAX_NAME) throw new Refused('name');
    this.at(rel);
    return rel;
  }

  placeNote(folder, name, but) {
    const typed = String(name).trim();
    const stem = typed.replace(/\.md$/i, '');
    if (!clean(stem)) throw new Refused('name');
    return this.place(folder, `${clean(stem)}.md`, but);
  }

  /** The new note's path. */
  create(folder, name, text = '') {
    const rel = this.placeNote(folder, name);
    this.write(rel, null, Buffer.from(text, 'utf8'));
    return rel;
  }

  createFolder(folder, name) {
    const rel = this.place(folder, name);
    fs.mkdirSync(this.at(rel));
    this.dirs.add(rel);
    this.o.changed();
    return rel;
  }

  /**
   * What taking [rel] to [folder] means for others, to be asked first: 'unlocks' (out of an encrypted folder), 'out'
   * and 'in' (of a shared one).
   */
  crossing(rel, folder) {
    const [from, to] = [rel.includes('/') ? top(rel) : '', top(folder)];
    if (from === to) return [];
    return [from && this.o.locked(from) && !(to && this.o.locked(to)) && 'unlocks', from && this.o.shared(from) && 'out', to && this.o.shared(to) && 'in'].filter(Boolean);
  }

  /** Renames or moves a note. Its links to files are written again when its folder changes. Returns its new path. */
  move(rel, folder, name = title(rel)) {
    if (!isNote(rel) || !this.isFile(rel)) throw new Refused('gone');
    const to = this.placeNote(folder, name, folder === parent(rel) ? rel : null);
    if (to === rel) return rel;
    const data = this.read(rel);
    const text = decode(data);
    const next = text === null ? null : rebase(text, parent(rel), folder, new Set(this.files.keys()));
    fs.renameSync(this.at(rel), this.at(to));
    this.renamed((r) => (r === rel ? to : r));
    if (next !== null && next !== text) this.rewrite(to, data, next);
    this.o.changed();
    return to;
  }

  /** Renames or moves a folder with all it holds. */
  moveFolder(rel, folder, name = base(rel)) {
    if (!rel || !this.isFolder(rel)) throw new Refused('gone');
    this.movable(rel);
    if (within(folder, rel)) throw new Refused('inside');
    const to = this.place(folder, name, folder === parent(rel) ? rel : null);
    if (to === rel) return rel;
    const moved = (f) => (within(f, rel) ? to + f.slice(rel.length) : f);
    const files = new Set(this.files.keys());
    const texts = [];
    for (const f of files) {
      if (!within(f, rel) || !isNote(f)) continue;
      const data = this.read(f);
      const text = data && decode(data);
      if (typeof text !== 'string') continue;
      const next = rebase(text, parent(f), parent(moved(f)), files, moved);
      if (next !== text) texts.push([moved(f), data, next]);
    }
    fs.renameSync(this.at(rel), this.at(to));
    this.renamed(moved);
    for (const [f, data, next] of texts) this.rewrite(f, data, next);
    this.o.changed();
    return to;
  }

  /** Its links again, which an open note learns as any change on the disk; left as they are when somebody changed it at this very moment. */
  rewrite(rel, data, text) {
    try {
      this.kept.keep(rel, data);
      this.write(rel, data, Buffer.from(text, 'utf8'));
    } catch (e) {
      this.o.log(`links not written: ${e.code ?? e.name}`);
    }
  }

  /** What is known here follows files that were moved here. */
  renamed(to) {
    this.files = new Map([...this.files].map(([rel, f]) => [to(rel), f]));
    this.dirs = new Set([...this.dirs].map(to));
    for (const [rel, doc] of [...this.docs]) {
      if (to(rel) === rel) continue;
      this.forget(rel);
      this.docs.set(to(rel), { ...doc, rel: to(rel), title: this.bare(to(rel)).title, size: -1 }); // read again at the next look
    }
    for (const o of this.opened.values()) o.rel = to(o.rel);
  }

  /** An encrypted or shared folder at the top is known by its name: to the sync it would be another, ordinary one. */
  movable(rel) {
    if (rel.includes('/')) return;
    if (this.o.locked(rel)) throw new Refused('encrypted');
    if (this.o.shared(rel)) throw new Refused('shared');
  }

  counts(folder) {
    const all = [...this.files.keys()].filter((f) => within(f, folder));
    const notes = all.filter(isNote).length;
    return { notes, others: all.length - notes };
  }

  async remove(rel) {
    if (!this.isFile(rel) && !(rel && this.isFolder(rel))) throw new Refused('gone');
    if (this.isFolder(rel) && !rel.includes('/') && this.o.shared(rel)) throw new Refused('sharedDelete');
    const at = this.at(rel);
    try {
      await this.o.trash(at);
    } catch {
      throw new Refused('noTrash');
    }
    await this.scan();
  }

  // ── recipes ──────────────────────────────────────────────────────────────

  known() {
    this.recipes ??= known([...this.docs.values()].flatMap((d) => d.ingredients ?? []));
    return this.recipes;
  }

  propose(typed, most = 30) {
    return propose(this.known(), String(typed)).slice(0, most).map((k) => k.name);
  }

  quantities(name) {
    return quantities(this.known(), String(name));
  }

  /** [words]: its headings, { ingredients, steps }. */
  createRecipe({ folder, name, items, steps, people }, words) {
    const rel = this.placeNote(folder, name);
    this.write(rel, null, Buffer.from(recipe(title(rel), words, items, steps, people), 'utf8'));
    this.keepRecipe(null);
    return rel;
  }

  /** The recipe being written, so that it is there again after the window or the program was closed; null for none. */
  keepRecipe(form) {
    if (form) writeSafely(this.recipeFile, JSON.stringify({ root: this.root, form }));
    else fs.rmSync(this.recipeFile, { force: true });
  }

  recipe() {
    try {
      const { root, form } = JSON.parse(fs.readFileSync(this.recipeFile, 'utf8'));
      return root === this.root ? form : null;
    } catch {
      return null;
    }
  }
}
