// The program without its window: signing in, the folder, the phone, and what it says of itself.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fakeCloud } from 'pond-desktop/testing';
import { Bridge, notesFolder } from '../src/bridge.mjs';
import { Phone, phoneSays } from './phone.mjs';
import { readTree, temp, watchSecrets } from './world.mjs';

const memory = (text = null) => ({ text, async read() { return this.text; }, async write(t) { this.text = t; }, async clear() { this.text = null; } });

async function world(t, files = {}, more = {}) {
  const root = temp(t);
  const cloud = await fakeCloud();
  t.after(() => cloud.close());
  const phone = new Phone(cloud);
  cloud.mkdirs('Notes');
  for (const [rel, text] of Object.entries(files)) phone.write(rel, text);
  const secrets = watchSecrets(cloud, () => phone.notes);
  cloud.before = (r) => secrets.check(r);
  const folder = path.join(root, 'My notes');
  fs.mkdirSync(folder);
  const kept = { account: memory(), pairing: memory() };
  const log = [];
  const make = async (o = {}) => {
    const b = new Bridge({ dir: path.join(root, 'program'), ...kept, name: 'My computer', userAgent: 'test', env: {}, home: root, log: (m) => log.push(m), sync: { settleMs: 0 }, ...more, ...o });
    await b.open();
    t.after(() => b.stop());
    return b;
  };
  const open = async () => { cloud.approve(); };
  t.after(() => {
    assert.deepEqual(secrets.faults, []);
    for (const m of log) assert.ok(!/\.md|Private|Plain|alice|app-pass|[\\/]/.test(m), `the log tells something: ${m}`);
  });
  return { root, cloud, phone, folder, kept, make, open, log, here: () => readTree(folder), say: (b, what) => cloud.put(`LilyPad/bridges/${b.pairing.id}.json`, phoneSays(b.pairing, what)) };
}

const signedIn = async (w, o) => {
  const b = await w.make(o);
  assert.equal(await b.signIn({ server: w.cloud.url, open: w.open, everyMs: 5 }), true);
  await b.run();
  return b;
};

test('from nothing to all notes: sign in, folder, phone', async (t) => {
  const w = await world(t, { 'l.md': 'l', 'Plain/a.md': 'a', 'Shared/s.md': 's', 'Private/p.md': 'secret' });
  w.phone.lock('Private');
  w.cloud.put('LilyPad/shares.json', JSON.stringify({ g1: { folder: 'Shared', notes: 'Notes', sid: 'x' } }));
  const b = await w.make();
  assert.deepEqual([b.state().account, b.state().folder, b.state().folders], [null, null, []]);
  await b.run(); // nothing to do yet
  await b.signIn({ server: w.cloud.url, open: w.open, everyMs: 5 });
  await b.run();
  assert.deepEqual([b.state().account.login, b.state().stopped, b.state().folder], ['alice@example.org', null, null]);
  assert.ok(!w.cloud.requests.some((r) => ['PUT', 'MKCOL', 'MOVE'].includes(r.method)));

  assert.equal(await b.setFolder(w.folder), null);
  await b.run();
  let s = b.state();
  assert.deepEqual(w.here(), { 'l.md': 'l', 'Plain/a.md': 'a', 'Shared/s.md': 's' });
  assert.equal(s.needsPhone, true);
  assert.deepEqual(s.folders.map((f) => [f.name, f.shared, f.encrypted, f.state, f.hold ?? null]).sort(), [['', false, false, 'ok', null], ['Plain', false, false, 'ok', null], ['Private', false, true, 'hold', 'noKey'], ['Shared', true, false, 'ok', null]]);

  const { link, code } = await b.startPairing();
  assert.match(link, /^lilypad:\/\/computer\?v=1&id=[0-9a-f]{32}&k=.*&n=My%20computer$/);
  assert.match(code, /^\d{6}$/);
  assert.deepEqual(await b.startPairing(), { link, code });
  w.say(b, { notes: 'Notes', folders: w.phone.keys() });
  await b.run();
  s = b.state();
  assert.deepEqual([s.paired, s.needsPhone, w.here()['Private/p.md']], [true, false, 'secret']);

  // Started again: all is as it was.
  const again = await w.make();
  await again.run();
  assert.deepEqual([again.state().paired, again.state().folder, again.state().folders.every((f) => f.state === 'ok')], [true, w.folder, true]);
});

test('the pairing of the first bridge is found; its settings are not taken for these', async (t) => {
  const w = await world(t, { 'Private/p.md': 'secret' });
  w.phone.lock('Private');
  const first = await w.make();
  await first.startPairing();
  // As version 0.1.0 wrote it: { pairing, keys }.
  w.kept.pairing.text = JSON.stringify({ pairing: first.pairing, keys: { notes: 'Notes', folders: w.phone.keys() } });
  const b = await signedIn(w);
  assert.deepEqual([b.state().paired, b.state().folder], [true, null]);
  await b.setFolder(w.folder);
  await b.run();
  assert.deepEqual(w.here(), { 'Private/p.md': 'secret' });
});

test('the phone removes the computer: the keys go, what is readable stays', async (t) => {
  const w = await world(t, { 'Private/p.md': 'secret', 'Plain/a.md': 'a' });
  w.phone.lock('Private');
  const b = await signedIn(w);
  await b.startPairing();
  w.say(b, { notes: 'Notes', folders: w.phone.keys() });
  await b.setFolder(w.folder);
  await b.run();
  // A message that is not the phone's changes nothing.
  w.cloud.put(`LilyPad/bridges/${b.pairing.id}.json`, '{"v":1,"epk":"AAAA","ct":"AAAA"}');
  await b.run();
  assert.equal(b.state().paired, true);
  w.say(b, { unpaired: true });
  await b.run();
  assert.deepEqual([b.state().unpaired, b.state().paired, w.kept.pairing.text], [true, false, null]);
  fs.writeFileSync(path.join(w.folder, 'Private/p.md'), 'secret edited');
  await b.run();
  assert.equal(w.here()['Private/p.md'], 'secret edited');
  assert.equal(w.phone.notesNow()['Private/p.md'], 'secret');
});

test('where the notes are: the phone, else the shared folders, else Notes, or as the user says', async (t) => {
  const w = await world(t);
  const b = await signedIn(w);
  assert.equal(b.state().notes, 'Notes');
  w.cloud.put('LilyPad/shares.json', JSON.stringify({ g: { folder: 'X', notes: 'Docs/Mine', sid: 'x' } }));
  await b.run();
  assert.equal(b.state().notes, 'Docs/Mine');
  await b.startPairing();
  w.say(b, { notes: 'From phone', folders: {} });
  await b.run();
  assert.equal(b.state().notes, 'From phone');
  assert.equal(b.setNotes('/Elsewhere/'), true);
  assert.equal(b.state().notes, 'Elsewhere');
  for (const bad of ['LilyPad', 'lilypad/trash', '../x', 'a/../b', 'a//b', '.hidden', 'what?']) assert.equal(b.setNotes(bad), false, bad);
  b.setNotes('');
  assert.equal(b.state().notes, 'From phone');
  w.cloud.put('LilyPad/shares.json', 'not json');
  await b.run();
  assert.equal(b.state().stopped, null);
  for (const [text, is] of [['Notes', 'Notes'], [' a/b/ ', 'a/b'], ['', null], [null, null], [3, null], ['/', null]]) assert.equal(notesFolder(text), is);
});

test('the notes folder changed: the copy that is here is not sent there', async (t) => {
  const w = await world(t, { 'Plain/a.md': 'a' });
  const b = await signedIn(w);
  await b.setFolder(w.folder);
  await b.run();
  w.cloud.mkdirs('Other');
  b.setNotes('Other');
  await b.run();
  assert.equal(b.state().stopped, 'notesMoved');
  // Nor when the program was started again meanwhile.
  const again = await w.make();
  await again.run();
  assert.equal(again.state().stopped, 'notesMoved');
  assert.deepEqual(w.cloud.tree('Other'), {});
  const next = path.join(w.root, 'next');
  fs.mkdirSync(next);
  assert.equal(await again.setFolder(next), null);
  await again.run();
  assert.equal(again.state().stopped, null);
  assert.deepEqual(w.here(), { 'Plain/a.md': 'a' });
});

test('a folder that cannot be used is refused', async (t) => {
  const w = await world(t);
  const b = await signedIn(w);
  fs.writeFileSync(path.join(w.folder, 'x'), 'x');
  assert.equal(await b.setFolder(w.folder), 'notEmpty');
  assert.equal(await b.setFolder(path.join(w.root, 'nowhere')), 'missing');
  const inside = path.join(w.root, 'program', 'notes');
  fs.mkdirSync(inside, { recursive: true });
  assert.equal(await b.setFolder(inside), 'own');
  assert.equal(b.state().folder, null);
});

test('the wrong password stops it until the user signs in again; the folder goes on', async (t) => {
  const w = await world(t, { 'Plain/a.md': 'a' });
  const b = await signedIn(w);
  await b.setFolder(w.folder);
  await b.run();
  w.cloud.before = () => ({ status: 401 });
  await b.run();
  assert.equal(b.state().stopped, 'denied');
  w.cloud.before = null;
  await b.signIn({ server: w.cloud.url, open: w.open, everyMs: 5 });
  w.phone.write('Plain/a.md', 'a2');
  await b.run();
  assert.deepEqual([b.state().stopped, b.state().folder, w.here()['Plain/a.md']], [null, w.folder, 'a2']);
});

test('another account gets another folder', async (t) => {
  const w = await world(t, { 'Plain/a.md': 'a' });
  const b = await signedIn(w);
  await b.setFolder(w.folder);
  await b.run();
  const other = await fakeCloud({ userId: 'bob', login: 'bob@example.org' });
  t.after(() => other.close());
  other.mkdirs('Notes');
  await b.signInWith({ server: other.url, login: 'bob@example.org', password: other.account.password });
  await b.run();
  assert.equal(b.state().folder, null);
  assert.deepEqual(other.tree('Notes'), {});
  assert.deepEqual(w.here(), { 'Plain/a.md': 'a' });
});

test('signing out takes the password back and leaves the folder', async (t) => {
  const w = await world(t, { 'Plain/a.md': 'a' });
  const b = await signedIn(w);
  await b.setFolder(w.folder);
  await b.run();
  assert.equal(await b.signOut(), true);
  assert.deepEqual([w.cloud.revoked, w.kept.account.text, b.state().account, b.state().folder], [true, null, null, w.folder]);
  assert.deepEqual(w.here(), { 'Plain/a.md': 'a' });
  await b.run();
});

test('signing in can be given up', async (t) => {
  const w = await world(t);
  const b = await w.make();
  const going = b.signIn({ server: w.cloud.url, open: async () => { setTimeout(() => b.giveUp(), 20); }, everyMs: 5 });
  assert.equal(await going, false);
  assert.deepEqual([b.state().account, b.state().signingIn], [null, false]);
});

test('removing the local copy: only what came from the account, and nothing is deleted there', async (t) => {
  const files = { 'Loose.md': 'l', 'Plain/a.md': 'a', 'Else/b.md': 'b' };
  const w = await world(t, files);
  const b = await signedIn(w);
  await b.setFolder(w.folder);
  await b.run();
  assert.equal(await b.unsent(), false);
  fs.writeFileSync(path.join(w.folder, 'Plain/what?'.replace('?', '.')), 'cannot be sent');
  fs.mkdirSync(path.join(w.folder, '.mine'));
  const gone = [];
  await b.removeCopy(async (f) => {
    gone.push(path.basename(f));
    fs.rmSync(f, { recursive: true });
  });
  assert.deepEqual(gone.sort(), ['Else', 'Loose.md', 'Plain']);
  assert.ok(fs.existsSync(path.join(w.folder, '.mine')));
  await b.run();
  assert.deepEqual(w.phone.notesNow(), files);
  assert.equal(b.state().folder, null);
  // And again, in the same folder or another one.
  fs.rmSync(path.join(w.folder, '.mine'), { recursive: true });
  assert.equal(await b.setFolder(w.folder), null);
  await b.run();
  assert.deepEqual(w.here(), files);
});

test('changes are seen by themselves, on both sides', async (t) => {
  const w = await world(t, { 'Plain/a.md': 'a' });
  const b = await signedIn(w, { retryMs: 30, settleMs: 30 });
  await b.setFolder(w.folder);
  b.set({ minutes: 0 });
  b.start();
  const until = async (what) => {
    for (let i = 0; i < 200 && !what(); i++) await new Promise((r) => { setTimeout(r, 25); });
    assert.ok(what());
  };
  await until(() => w.here()['Plain/a.md'] === 'a');
  w.phone.write('Plain/a.md', 'a2');
  await until(() => w.here()['Plain/a.md'] === 'a2');
  b.set({ minutes: 60 }); // now only by watching
  await b.run();
  fs.writeFileSync(path.join(w.folder, 'Plain/b.md'), 'b');
  await until(() => w.phone.notesNow()['Plain/b.md'] === 'b');
  b.stop();
  await b.idle();
});

test('what was kept and cannot be read is an error, not a new start', async (t) => {
  const w = await world(t);
  fs.mkdirSync(path.join(w.root, 'program'));
  fs.writeFileSync(path.join(w.root, 'program', 'settings.json'), '{');
  await assert.rejects(w.make());
});
