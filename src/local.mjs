// The folder on this computer: looked at, read and changed. Nothing is deleted for good: what is replaced or removed
// goes to a folder next to the program's settings, for 30 days.
import fs from 'node:fs';
import path from 'node:path';
import { writeSafely } from 'pond-desktop/files';
import { EXTENSION } from './format.mjs';
import { fold, ignored, join, sha, stamp, unusable } from './names.mjs';

const PREFIX = 'lilypad';
const LEFT_BEHIND = new RegExp(`^\\.${PREFIX}-[0-9a-f]{12}\\.tmp$`);
const DAY = 86_400_000;

/** Changed since it was looked at, or not to be read now: for the next round. */
export class NotNow extends Error {}

export class Local {
  /**
   * @param o.root     the folder
   * @param o.aside    where what is replaced or removed is kept
   * @param o.settleMs a file changed more recently is left for the next round: it may still be written
   */
  constructor({ root, aside, settleMs, now, log }) {
    Object.assign(this, { root, aside, settleMs, now, log });
  }

  at(rel) {
    return path.join(this.root, ...rel.split('/'));
  }

  exists() {
    return fs.statSync(this.root, { throwIfNoEntry: false })?.isDirectory() ?? false;
  }

  /** Whether nothing of the user is in it. False when that cannot be known. */
  empty() {
    if (!this.exists()) return false;
    const { files, dirs, blocked } = this.look('', false);
    return !files.size && !dirs.size && !blocked.size;
  }

  /**
   * What is in [from] (a path in the folder; '' for the files at its top only, unless [deep]): { files, dirs } by
   * folded path from there, blocked (folded paths that are unknown, not gone, with all that is below) and skipped
   * (names to tell the user about). Throws when [from] itself cannot be read.
   */
  look(from, deep = true) {
    const seen = { files: new Map(), dirs: new Map(), blocked: new Set(), skipped: new Set() };
    const go = (dir, rel) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const at = path.join(dir, e.name);
        if (LEFT_BEHIND.test(e.name)) this.sweep(at);
        if (ignored(e.name)) continue;
        const to = join(rel, e.name);
        const key = fold(to);
        const s = e.isSymbolicLink() ? null : this.stat(at);
        if (seen.files.has(key) || seen.dirs.has(key) || unusable(e.name) || e.name.endsWith(EXTENSION)) {
          seen.blocked.add(key);
          seen.skipped.add(to);
        } else if (!s) seen.blocked.add(key); // a link, or not to be known now
        else if (s.isFile()) seen.files.set(key, { rel: join(from, to), size: s.size, mtime: s.mtimeMs });
        else if (s.isDirectory()) {
          seen.dirs.set(key, join(from, to));
          if (!deep) continue;
          try {
            go(at, to);
          } catch {
            seen.blocked.add(key);
          }
        }
      }
    };
    go(from ? this.at(from) : this.root, '');
    return seen;
  }

  stat(at) {
    try {
      return fs.statSync(at, { throwIfNoEntry: false });
    } catch {
      return null;
    }
  }

  sweep(at) {
    try {
      if (this.now() - fs.statSync(at).mtimeMs > DAY) fs.rmSync(at);
    } catch {
      // Another time.
    }
  }

  /** The hash of a file that was looked at; what is remembered when it has not changed. Throws NotNow. */
  hash(file, known) {
    if (known && known.size === file.size && known.mtime === file.mtime) return known.hash;
    // Either way: file times are finer than the clock, so that a file just written can look newer than now.
    if (Math.abs(this.now() - file.mtime) < this.settleMs) throw new NotNow('being written');
    return sha(this.read(file));
  }

  /** Its content, when it is still the file that was looked at (and has [hash]). */
  read(file, hash) {
    let data;
    try {
      data = fs.readFileSync(this.at(file.rel));
    } catch {
      throw new NotNow('not readable'); // open in a program that keeps it for itself
    }
    this.same(file, file.rel);
    if (hash && sha(data) !== hash) throw new NotNow('changed meanwhile');
    return data;
  }

  /** Throws when [rel] is not what [file] was (null: nothing there). */
  same(file, rel) {
    const s = fs.statSync(this.at(rel), { throwIfNoEntry: false });
    if (!!s !== !!file || (s && (s.size !== file.size || s.mtimeMs !== file.mtime))) throw new NotNow('changed meanwhile');
  }

  /** Puts [data] at [rel] in place of [file], whose content has [hash]; null when nothing is there. Returns the new file. */
  write(rel, file, hash, data, modified) {
    if (file) this.keep(rel, this.read(file, hash));
    try {
      writeSafely(this.at(rel), data, { prefix: PREFIX, check: () => this.same(file, rel) });
    } catch (e) {
      if (e instanceof NotNow) throw e;
      throw new NotNow(`not written: ${e.code}`);
    }
    if (modified) {
      try {
        fs.utimesSync(this.at(rel), new Date(), new Date(modified));
      } catch {
        // Only for sorting by date.
      }
    }
    const s = fs.statSync(this.at(rel));
    return { rel, size: s.size, mtime: s.mtimeMs };
  }

  remove(file, hash) {
    this.keep(file.rel, this.read(file, hash));
    this.same(file, file.rel);
    try {
      fs.rmSync(this.at(file.rel));
    } catch (e) {
      throw new NotNow(`not removed: ${e.code}`);
    }
    this.tidy(path.posix.dirname(file.rel));
  }

  /** Removes the folder [rel] and those it is in, as long as they are empty. */
  tidy(rel) {
    for (let at = rel; at && at !== '.'; at = path.posix.dirname(at)) {
      try {
        fs.rmdirSync(this.at(at)); // only an empty one
      } catch {
        return;
      }
    }
  }

  keep(rel, data) {
    const target = path.join(this.aside, stamp(this.now()), ...rel.split('/'));
    let free = target;
    for (let n = 2; fs.existsSync(free); n++) free = `${target}.${n}`;
    writeSafely(free, data);
  }

  prune(days = 30) {
    if (!fs.existsSync(this.aside)) return;
    const oldest = stamp(this.now() - days * DAY);
    for (const d of fs.readdirSync(this.aside)) {
      if (/^\d{8}-\d{6}$/.test(d) && d < oldest) fs.rmSync(path.join(this.aside, d), { recursive: true, force: true });
    }
  }
}
