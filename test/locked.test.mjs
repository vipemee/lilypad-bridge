// Encrypted folders: their notes are readable here only, and never sent readable. world.mjs also checks every request
// of every test for that.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FolderKey, MARKER, folderKey } from '../src/format.mjs';
import { setup, synced } from './world.mjs';

const files = { 'Private/a.md': 'secret a\n', 'Private/sub/b.md': 'secret b\n', 'Private/c.md': 'secret c\n', 'Plain/p.md': 'p\n' };
const mark = `Notes/Private/${MARKER}`;

/** Nothing readable of the private folder is on the account, but what the phone itself put in the trash. */
const nothingReadable = (w) => {
  for (const [p, d] of Object.entries(w.cloud.tree(''))) {
    if (!p.startsWith('LilyPad/trash/20260101-')) assert.ok(!/secret/.test(d.toString()), `readable on the account: ${p}`);
  }
};

test('an encrypted folder is readable here and encrypted there, both ways', async (t) => {
  const w = await synced(t, files, { lock: ['Private'] });
  w.edit('Private/a.md', 'secret a2\n');
  w.edit('Private/new/é.md', 'secret new\n');
  w.drop('Private/sub');
  w.phone.write('Private/c.md', 'secret c2\n');
  const r = await w.run();
  assert.equal(r.Private.encrypted, true);
  w.both({ 'Private/a.md': 'secret a2\n', 'Private/new/é.md': 'secret new\n', 'Private/c.md': 'secret c2\n', 'Plain/p.md': 'p\n' });
  nothingReadable(w);
  await w.quiet();
});

test('without its key, nothing of it is read, written or copied', async (t) => {
  const w = await setup(t, files);
  w.phone.lock('Private');
  w.keys = () => ({});
  const r = await w.run();
  assert.deepEqual([r.Private.state, r.Private.hold, r.Private.encrypted, r.Plain.state], ['hold', 'noKey', true, 'ok']);
  assert.deepEqual(w.here(), { 'Plain/p.md': 'p\n' });
  // Not even what the user puts there.
  w.edit('Private/mine.md', 'secret mine');
  w.cloud.requests.length = 0;
  await w.run();
  assert.equal(w.writes().length, 0);
  assert.ok(!w.cloud.requests.some((q) => q.method === 'GET' && q.path.endsWith('.lilypad')));
  w.keys = () => w.phone.keys();
  await w.run();
  w.both({ ...files, 'Private/mine.md': 'secret mine' });
  nothingReadable(w);
});

test('encrypted on the phone while the readable copy is here: it waits for the key, then goes on encrypted', async (t) => {
  const w = await synced(t, files);
  w.phone.lock('Private');
  w.keys = () => ({});
  w.edit('Private/a.md', 'secret edit\n');
  w.edit('Private/new.md', 'secret new\n');
  w.drop('Private/c.md');
  w.cloud.requests.length = 0;
  assert.equal((await w.run()).Private.hold, 'noKey');
  assert.equal(w.writes().length, 0);
  assert.equal(w.here()['Private/a.md'], 'secret edit\n');
  w.keys = () => w.phone.keys();
  await w.run();
  const { 'Private/c.md': deleted, ...rest } = files;
  w.both({ ...rest, 'Private/a.md': 'secret edit\n', 'Private/new.md': 'secret new\n' });
  nothingReadable(w);
  await w.quiet();
});

test('at each moment of the encryption and decryption by the phone, nothing is lost', async (t) => {
  for (const how of ['locking', 'unlocking']) {
    for (let stop = 1; stop < 8; stop++) {
      const w = await synced(t, files, { lock: how === 'unlocking' ? ['Private'] : [] });
      const steps = w.phone[how]('Private');
      for (let i = 0; i < stop; i++) steps.next();
      w.edit('Private/a.md', 'secret a, edited here\n');
      w.edit('Private/mine.md', 'secret mine\n');
      await w.run();
      assert.equal(w.here()['Private/a.md'], 'secret a, edited here\n');
      [...steps];
      if (how === 'locking') [...w.phone.encryptStrays('Private')];
      for (let i = 0; i < 3; i++) await w.run();
      const now = w.here();
      // What this computer sent encrypted while the phone decrypted can stay there too: once more, not missing.
      const there = Object.fromEntries(Object.entries(w.phone.notesNow()).filter(([p]) => !p.endsWith('.lilypad')));
      assert.deepEqual(now, there, `${how} ${stop}`);
      const texts = Object.values(now);
      for (const want of ['secret a, edited here\n', 'secret mine\n', 'secret b\n', 'secret c\n', 'p\n']) assert.ok(texts.includes(want), `${how} ${stop}: ${want} in ${JSON.stringify(now)}`);
      if (how === 'locking') nothingReadable(w);
    }
  }
});

test('encrypted between looking at the folder and writing in it: nothing is written', async (t) => {
  const w = await synced(t, files);
  w.edit('Private/a.md', 'secret edit\n');
  w.edit('Private/n/new.md', 'secret new\n');
  // As late as possible: when the first request about a change comes.
  w.during = ({ method, path: p }) => {
    if (method !== 'PROPFIND' || p !== mark) return;
    w.during = null;
    w.phone.lock('Private');
  };
  await w.run();
  nothingReadable(w);
  await w.run();
  w.both({ ...files, 'Private/a.md': 'secret edit\n', 'Private/n/new.md': 'secret new\n' });
  nothingReadable(w);
});

test('the marker is missing, older, unreadable or cannot be listed: that folder stops, and stays encrypted', async (t) => {
  const w = await synced(t, files, { lock: ['Private'] });
  const good = w.cloud.read(mark);
  w.edit('Private/a.md', 'secret edit\n');
  const stopped = async (what, hold) => {
    const now = w.phone.notesNow();
    w.cloud.requests.length = 0;
    const r = await w.run();
    assert.deepEqual([r.Private.state, r.Private.hold, r.Private.encrypted, r.Plain.state], ['hold', hold, true, 'ok'], what);
    assert.equal(w.writes().length, 0, what);
    assert.equal(w.here()['Private/a.md'], 'secret edit\n', what);
    assert.deepEqual(w.phone.notesNow(), now, what);
  };
  w.cloud.remove(mark);
  await stopped('missing', 'noMarker');
  for (const bad of ['', '{', '{"v":2}', '[]']) {
    w.cloud.put(mark, bad);
    await stopped(`unreadable: ${bad}`, 'noMarker');
  }
  // One from an earlier time that the folder was encrypted.
  const salt = Buffer.alloc(16);
  const old = { salt, key: new FolderKey(folderKey(w.phone.master, salt)) };
  w.phone.mark('Private', old);
  await stopped('older', 'older');

  w.cloud.put(mark, good);
  w.phone.write('Private/c.md', 'secret c2\n');
  w.during = ({ method, path: p }) => (method === 'PROPFIND' && p === 'Notes/Private' ? { status: 500 } : undefined);
  w.cloud.requests.length = 0;
  assert.equal((await w.run()).Private.state, 'error');
  assert.equal(w.writes().length, 0);
  w.during = null;
  await w.run();
  w.both({ ...files, 'Private/a.md': 'secret edit\n', 'Private/c.md': 'secret c2\n' });
  nothingReadable(w);
});

test('the phone says that a folder is encrypted before its marker is seen', async (t) => {
  const w = await synced(t, files);
  const key = new FolderKey(Buffer.alloc(32, 7));
  w.keys = () => ({ Private: { id: key.id, key: key.key.toString('base64url') } });
  w.edit('Private/a.md', 'secret edit\n');
  w.cloud.requests.length = 0;
  assert.equal((await w.run()).Private.hold, 'noMarker');
  assert.equal(w.writes().length, 0);
});

test('decrypted on the phone: readable again only with the proof', async (t) => {
  const w = await synced(t, files, { lock: ['Private'] });
  const lock = w.phone.locked.Private;
  const good = w.cloud.read(mark);
  // Someone who can write on the account, without the key, says that it is decrypted.
  w.phone.mark('Private', lock, { unlocked: 'made up' });
  w.edit('Private/a.md', 'secret edit\n');
  w.cloud.requests.length = 0;
  assert.equal((await w.run()).Private.hold, 'notProven');
  assert.equal(w.writes().length, 0);
  // The same when the phone no longer gives the key.
  w.keys = () => ({});
  assert.equal((await w.run()).Private.hold, 'notProven');
  assert.equal(w.writes().length, 0);
  w.cloud.put(mark, good);
  w.keys = () => w.phone.keys();

  w.phone.unlock('Private');
  const r = await w.run();
  assert.equal(r.Private.encrypted, false);
  w.both({ ...files, 'Private/a.md': 'secret edit\n' });
  assert.equal(w.cloud.read('Notes/Private/a.md').toString(), 'secret edit\n');
  await w.quiet();

  // And encrypted again, with another key.
  w.phone.lock('Private');
  w.edit('Private/a.md', 'secret again\n');
  await w.run();
  w.both({ ...files, 'Private/a.md': 'secret again\n' });
  assert.equal((await w.run()).Private.encrypted, true);
});

test('a decrypted folder whose key never came here is taken as readable only when the user says so', async (t) => {
  const w = await setup(t, files);
  w.phone.lock('Private');
  const keys = w.keys;
  w.keys = () => ({});
  await w.run();
  w.phone.unlock('Private');
  const s = w.sync();
  await s.round();
  const r = s.results.find((x) => x.name === 'Private');
  assert.equal(r.hold, 'unproven');
  s.trust('plain');
  s.trust(r.id);
  await s.round();
  w.both(files);
  w.keys = keys;
});

test('the key changed: nothing is read or written until the new one came', async (t) => {
  const w = await synced(t, files, { lock: ['Private'] });
  const old = w.phone.keys();
  w.phone.unlock('Private');
  w.phone.lock('Private');
  w.keys = () => old;
  w.edit('Private/a.md', 'secret edit\n');
  w.cloud.requests.length = 0;
  const r = await w.run();
  assert.equal(r.Private.state, 'hold');
  assert.equal(w.writes().length, 0);
  assert.equal(w.here()['Private/c.md'], 'secret c\n');
  w.keys = () => w.phone.keys();
  await w.run();
  w.both({ ...files, 'Private/a.md': 'secret edit\n' });
});

test('a key that is not the one of its id is not used', async (t) => {
  const w = await synced(t, files, { lock: ['Private'] });
  const [good, other] = [w.phone.keys().Private, new FolderKey(Buffer.alloc(32, 9))];
  for (const bad of [{ id: good.id, key: other.key.toString('base64url') }, { id: good.id, key: 'AAAA' }, { id: good.id }, null]) {
    w.keys = () => ({ Private: bad });
    w.edit('Private/a.md', `secret ${Math.random()}`);
    w.cloud.requests.length = 0;
    assert.equal((await w.run()).Private.state, 'hold');
    assert.equal(w.writes().length, 0);
  }
});

test('files encrypted with another key, or damaged, are left alone', async (t) => {
  const w = await synced(t, files, { lock: ['Private'] });
  const other = new FolderKey(Buffer.alloc(32, 9));
  w.cloud.put(`Notes/Private/${other.sealName('x.md')}`, other.seal(Buffer.from('x')));
  w.cloud.put(w.phone.at('Private/c.md'), Buffer.from('LPL1 damaged, but long enough to be looked at'));
  const r = await w.run();
  assert.deepEqual([r.Private.foreign, r.Private.waiting, r.Private.state], [1, 1, 'waiting']);
  assert.deepEqual(w.here(), files);
  assert.ok(!w.writes().some((q) => /trash/.test(q.path) || q.method === 'MOVE'));
});

test('encrypted files in a folder without a marker are never copied', async (t) => {
  const w = await setup(t, { 'Plain/p.md': 'p' });
  const key = new FolderKey(Buffer.alloc(32, 9));
  w.cloud.put(`Notes/Plain/${key.sealName('x.md')}`, key.seal(Buffer.from('x')));
  assert.equal((await w.run()).Plain.foreign, 1);
  assert.deepEqual(w.here(), { 'Plain/p.md': 'p' });
});

test('a folder made here whose name the phone encrypts at the same moment', async (t) => {
  const w = await synced(t, { 'Plain/p.md': 'p\n' });
  w.edit('Private/mine.md', 'secret mine\n');
  w.during = ({ method, path: p }) => {
    if (method !== 'PUT' && !(method === 'MKCOL' && p === 'Notes/Private')) return;
    w.during = null;
    w.phone.write('Private/theirs.md', 'secret theirs\n');
    w.phone.lock('Private');
  };
  await w.run();
  nothingReadable(w);
  await w.run();
  w.both({ 'Plain/p.md': 'p\n', 'Private/mine.md': 'secret mine\n', 'Private/theirs.md': 'secret theirs\n' });
});

test('the same name in another case is the encrypted folder', async (t) => {
  const w = await setup(t, files);
  w.phone.lock('Private');
  w.keys = () => ({});
  w.edit('PRIVATE/mine.md', 'secret mine\n');
  await w.run();
  assert.equal(w.writes().length, 0);
  w.keys = () => w.phone.keys();
  await w.run();
  assert.equal(w.phone.notesNow()['Private/mine.md'], 'secret mine\n');
  nothingReadable(w);
});

test('an encrypted folder that is gone from the account', async (t) => {
  const w = await synced(t, files, { lock: ['Private'] });
  w.phone.toTrash('Notes/Private');
  const s = w.sync();
  await s.round();
  const r = s.results.find((x) => x.name === 'Private');
  assert.deepEqual([r.hold, r.question], ['gone', { here: 3, account: 0, whole: true, back: false }]);
  assert.equal(Object.keys(w.here()).length, 4);
  s.restore(r.id);
  await s.round();
  assert.ok(!w.cloud.has('Notes/Private'), 'it cannot be put back from here: it would be readable');
  s.allow(r.id);
  await s.round();
  assert.deepEqual(w.here(), { 'Plain/p.md': 'p\n' });
  assert.equal(w.aside().length, 3);
});

test('an encrypted folder keeps its marker when its last note goes', async (t) => {
  const w = await synced(t, { 'Private/a.md': 'secret', ...Object.fromEntries([1, 2, 3, 4].map((n) => [`Plain/${n}.md`, 'p'])) }, { lock: ['Private'] });
  w.drop('Private/a.md');
  const s = w.sync();
  await s.round();
  s.allow('private');
  await s.round();
  assert.deepEqual(Object.keys(w.cloud.tree('Notes/Private')), [MARKER]);
  w.edit('Private/b.md', 'secret b');
  await s.round();
  assert.equal(w.phone.notesNow()['Private/b.md'], 'secret b');
});

test('an encrypted folder without notes is made here, to write the first one', async (t) => {
  const w = await setup(t, { 'Plain/p.md': 'p' });
  w.cloud.mkdirs('Notes/Private');
  w.phone.lock('Private');
  await w.run();
  assert.ok(fs.existsSync(path.join(w.folder, 'Private')));
  w.edit('Private/first.md', 'secret first');
  await w.run();
  assert.equal(w.phone.notesNow()['Private/first.md'], 'secret first');
  nothingReadable(w);
});

test('a name too long to be encrypted is told, and the file stays here', async (t) => {
  const w = await synced(t, files, { lock: ['Private'] });
  const name = `${'é'.repeat(115)}.md`;
  w.edit(`Private/${name}`, 'secret long');
  assert.deepEqual((await w.run()).Private.skipped.map((n) => path.posix.basename(n)), [name]);
  assert.equal(w.here()[`Private/${name}`], 'secret long');
  nothingReadable(w);
});
