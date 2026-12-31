// LilyPad Notes on the phone, as far as the account shows it: it works on the files of the server in memory, in the
// same order as the app (core/.../Locked.kt, app/.../Server.kt of LilyPad Notes).
import crypto from 'node:crypto';
import { FolderKey, MARKER, b64u, folderKey, hmac, link, unb64u } from '../src/format.mjs';

/** What the phone writes for one computer (Computer.seal). */
export function phoneSays(pairing, what) {
  const [, id, k, s] = /id=(\w+)&k=([\w-]+)&s=([\w-]+)/.exec(typeof pairing === 'string' ? pairing : link(pairing));
  const ecdh = crypto.createECDH('prime256v1');
  const epk = ecdh.generateKeys();
  const pk = unb64u(k);
  const key = hmac(hmac(unb64u(s), ecdh.computeSecret(pk)), 'lilypad bridge keys', epk, pk, Buffer.from([1]));
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(`lilypad bridge ${id}`));
  const ct = Buffer.concat([iv, c.update(JSON.stringify(what)), c.final(), c.getAuthTag()]);
  return Buffer.from(JSON.stringify({ v: 1, epk: b64u(epk), ct: b64u(ct) }));
}

export class Phone {
  constructor(cloud, notes = 'Notes') {
    Object.assign(this, { cloud, notes, master: crypto.randomBytes(32), times: 0, locked: {}, trashed: 0 });
    /** Texts this phone replaced: it keeps previous versions too. */
    this.previous = [];
  }

  /** Where [rel] is on the account. */
  at(rel) {
    const [top, ...names] = rel.split('/');
    const lock = names.length && this.locked[top];
    return [this.notes, top, ...names.map((n) => (lock ? lock.key.sealName(n) : n))].join('/');
  }

  open(rel, data) {
    const lock = rel.includes('/') && this.locked[rel.split('/')[0]];
    return lock ? lock.key.open(data) : data;
  }

  write(rel, text) {
    const old = this.cloud.read(this.at(rel));
    if (old) this.previous.push(this.open(rel, old).toString());
    const lock = rel.includes('/') && this.locked[rel.split('/')[0]];
    this.cloud.put(this.at(rel), lock ? lock.key.seal(Buffer.from(text)) : text);
  }

  toTrash(path) {
    this.cloud.move(path, `LilyPad/trash/20260101-${String(this.trashed++).padStart(6, '0')}/${path}`);
  }

  remove(rel) {
    if (this.cloud.has(this.at(rel))) this.toTrash(this.at(rel));
  }

  /** All notes, in plain text: { path: text }. Throws for a file that this phone could not read. */
  notesNow() {
    const out = {};
    for (const [path, data] of Object.entries(this.cloud.tree(this.notes))) {
      const [top, ...names] = path.split('/');
      if (names.at(-1) === MARKER) continue;
      const lock = names.length && this.locked[top];
      const plain = lock ? names.map((n) => lock.key.openName(n)) : names;
      if (plain.includes(null)) throw new Error(`not encrypted with the key of ${top}: ${path}`);
      out[[top, ...plain].join('/')] = (lock ? lock.key.open(data) : data).toString();
    }
    return out;
  }

  // ── encrypting a folder, step by step ────────────────────────────────────

  mark(folder, lock, more = {}) {
    this.cloud.put(`${this.notes}/${folder}/${MARKER}`, JSON.stringify({ v: 1, salt: b64u(lock.salt), id: lock.key.id, ...more, about: 'x' }));
  }

  /** Yields between the steps, so that a test can do something meanwhile. */
  * locking(folder) {
    const salt = Buffer.concat([Buffer.alloc(4), crypto.randomBytes(12)]);
    salt.writeUInt32BE(++this.times);
    const lock = { salt, key: new FolderKey(folderKey(this.master, salt)) };
    this.locked[folder] = lock;
    this.mark(folder, lock);
    yield;
    yield* this.encryptStrays(folder);
  }

  /** What is readable in an encrypted folder is encrypted, then moved to the trash. */
  * encryptStrays(folder) {
    const { key } = this.locked[folder];
    const root = `${this.notes}/${folder}`;
    for (const [path, data] of Object.entries(this.cloud.tree(root))) {
      const names = path.split('/');
      if (path === MARKER || names.every((n) => key.openName(n) !== null)) continue;
      yield* this.recode(`${root}/${path}`, this.cloud.read(`${root}/${path}`) ?? data, (n) => [root, ...names.slice(0, -1).map((x) => key.sealName(x)), key.sealName(n)].join('/'), names.at(-1), (d) => key.seal(d), (d) => key.open(d));
    }
  }

  * recode(from, data, to, name, seal, open) {
    if (!this.cloud.has(from)) return;
    for (let n = 1; ; n++) {
      const path = to(n === 1 ? name : name.replace(/(\.[^.]*)?$/, ` (${n})$1`));
      const there = this.cloud.read(path);
      if (there && !open(there).equals(data)) continue;
      if (!there) this.cloud.put(path, seal(data));
      break;
    }
    yield;
    this.toTrash(from);
    yield;
  }

  * unlocking(folder) {
    const lock = this.locked[folder];
    const root = `${this.notes}/${folder}`;
    for (const path of Object.keys(this.cloud.tree(root))) {
      const names = path.split('/').map((n) => lock.key.openName(n));
      if (names.includes(null)) continue;
      const now = this.cloud.read(`${root}/${path}`);
      if (now) yield* this.recode(`${root}/${path}`, lock.key.open(now), (n) => [root, ...names.slice(0, -1), n].join('/'), names.at(-1), (d) => d, (d) => d);
    }
    this.mark(folder, lock, { unlocked: lock.key.unlocked });
    delete this.locked[folder];
  }

  lock(folder) {
    [...this.locking(folder)];
  }

  unlock(folder) {
    [...this.unlocking(folder)];
  }

  /** What it gives a computer. */
  keys() {
    return Object.fromEntries(Object.entries(this.locked).map(([name, { key }]) => [name, { id: key.id, key: b64u(key.key) }]));
  }
}
