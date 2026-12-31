// What the tests of the sync work on: an account in memory, a phone, and a folder of this computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Dav } from 'pond-desktop/dav';
import { fakeCloud } from 'pond-desktop/testing';
import { EXTENSION, MARKER, isSealed, readMarker } from '../src/format.mjs';
import { Sync } from '../src/sync.mjs';
import { Phone } from './phone.mjs';

export const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lilypad-notes-desktop-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
};

/** The files below [dir], as { path: text }, without hidden ones. */
export function readTree(dir) {
  if (!fs.existsSync(dir)) return {};
  return Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
    const at = path.join(e.parentPath, e.name);
    return [path.relative(dir, at).replaceAll('\\', '/'), fs.readFileSync(at, 'utf8')];
  }).filter(([rel]) => !rel.split('/').some((n) => n.startsWith('.'))));
}

/**
 * Whatever this program sends to a folder that is encrypted is encrypted. Used on every request of every test. The one
 * exception cannot be avoided: encrypted after this program asked, and before its very next change comes.
 */
export function watchSecrets(cloud, root = () => 'Notes') {
  const faults = [];
  const locked = (top) => {
    const marker = cloud.read(`${root()}/${top}/${MARKER}`);
    return !!marker && readMarker(marker)?.unlocked === null;
  };
  const readable = new Set(); // folders it was just told are readable
  const check = ({ method, path: at, to, body }) => {
    const top = at.startsWith(`${root()}/`) && at.slice(root().length + 1).split('/')[0];
    if (method === 'PROPFIND' && top && at.endsWith(`/${MARKER}`) && !locked(top)) readable.add(top);
    if (!['PUT', 'MKCOL', 'MOVE', 'DELETE'].includes(method)) return;
    const told = [...readable];
    readable.clear();
    if (method === 'DELETE') faults.push(`deleted: ${at}`);
    const inTrash = /^LilyPad\/trash\/\d{8}-\d{6}\//.exec(at)?.[0];
    const where = inTrash ? at.slice(inTrash.length) : at;
    if (!where.startsWith(`${root()}/`)) {
      if (!at.startsWith('LilyPad')) faults.push(`outside: ${at}`);
      return;
    }
    const names = where.slice(root().length + 1).split('/');
    if (method === 'MOVE' && !to.endsWith(`/${at}`)) faults.push(`moved to ${to}`);
    if (names.length < 2 || !locked(names[0]) || told.includes(names[0])) return;
    if (!names.slice(1).every((n) => n.endsWith(EXTENSION)) || (method === 'PUT' && !isSealed(body))) faults.push(`readable in an encrypted folder: ${method} ${at}`);
  };
  return { faults, check };
}

export async function setup(t, files = {}, more = {}) {
  const root = temp(t);
  const cloud = await fakeCloud();
  t.after(() => cloud.close());
  const phone = new Phone(cloud);
  cloud.mkdirs('Notes');
  const folder = path.join(root, 'notes');
  fs.mkdirSync(folder);
  const secrets = watchSecrets(cloud, () => phone.notes);
  const w = {
    root, cloud, phone, folder, secrets,
    /** The keys as this computer has them: the phone's own, unless a test says otherwise. */
    keys: () => phone.keys(),
    during: null,
    edit(rel, text) {
      const file = path.join(folder, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    },
    drop: (rel) => fs.rmSync(path.join(folder, rel), { recursive: true, force: true }),
    here: () => readTree(folder),
    aside: () => Object.values(readTree(path.join(root, 'state', 'removed'))),
    trash: () => Object.keys(cloud.tree('LilyPad/trash')),
    log: [],
    sync: (o = {}) => new Sync({
      connect: (policy) => new Dav({ base: `${cloud.url}/remote.php/dav/files/alice`, ...cloud.account, policy, userAgent: 'test', timeoutMs: 3000 }),
      userId: 'alice', notes: 'Notes', folder, dir: path.join(root, 'state'), keys: () => w.keys(), settleMs: 0, keepEveryMs: 0, log: (m) => w.log.push(m), ...more, ...o,
    }),
    /** One round; the results by folder. */
    async run(o) {
      const s = w.sync(o);
      await s.round();
      return byName(s.results);
    },
    /** Both sides have [files]. */
    both(expected) {
      assert.deepEqual(w.here(), expected, 'on this computer');
      assert.deepEqual(phone.notesNow(), expected, 'on the account');
    },
    async quiet() {
      cloud.requests.length = 0;
      for (const [name, r] of Object.entries(await w.run())) assert.deepEqual([r.state, r.done, r.waiting], ['ok', 0, 0], name);
      assert.deepEqual([...new Set(cloud.requests.map((r) => r.method))], ['PROPFIND']);
      return cloud.requests.length;
    },
    /** Writes that reached the account. */
    writes: () => cloud.requests.filter((r) => !['GET', 'PROPFIND'].includes(r.method) && r.status < 400),
  };
  cloud.before = async (request) => {
    const what = await w.during?.(request);
    secrets.check(request);
    return what;
  };
  t.after(() => {
    assert.deepEqual(secrets.faults, []);
    for (const m of w.log) assert.ok(!/\.md|Notes|Private|Plain|[\\/]/.test(m), `the log names something: ${m}`);
  });
  for (const [rel, text] of Object.entries(files)) phone.write(rel, text);
  return w;
}

export const byName = (results) => Object.fromEntries(results.map((r) => [r.name, r]));

/** A sync that already ran once with [files]. */
export async function synced(t, files, { lock = [], ...more } = {}) {
  const w = await setup(t, files, more);
  for (const f of lock) w.phone.lock(f);
  await w.run();
  w.both(files);
  return w;
}
