// The path policy, the check of the folder, names, and the boundary between the modules and the window.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FolderKey } from '../src/format.mjs';
import { checkFolder, clientFolders, overlap } from '../src/folder-check.mjs';
import { conflictName, ignored, stamp, unusable } from '../src/names.mjs';
import { readingPolicy, syncPolicy } from '../src/policy.mjs';
import { temp } from './world.mjs';

const src = path.join(import.meta.dirname, '../src');

test('the modules in src/ know nothing of Electron, nor of the window', () => {
  const allowed = /^(node:(crypto|fs|path|os)|pond-desktop\/(bytes|dav|files|login|once|p256)|\.\/[\w-]+\.mjs)$/;
  for (const name of fs.readdirSync(src)) {
    const text = fs.readFileSync(path.join(src, name), 'utf8');
    const imports = [...text.matchAll(/\bfrom '([^']+)'|\bimport\(([^)]*)\)|\brequire\(([^)]*)\)|^import '([^']+)'/gm)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
    for (const i of imports) assert.match(i, allowed, name);
    assert.ok(!/process\.versions\.electron|globalThis\.electron/.test(text), name);
  }
});

test('the sync writes only in the notes folder and the trash of LilyPad, and deletes nothing', () => {
  const may = syncPolicy({ notes: 'Docs/Notes', locked: (n) => n.toLowerCase() === 'private' });
  const key = new FolderKey(Buffer.alloc(32, 1));
  const sealed = key.seal(Buffer.from('x'));
  const [name, dir] = [key.sealName('a.md'), key.sealName('sub')];
  const plain = Buffer.from('x');
  const trash = 'LilyPad/trash/20260101-000000';
  const yes = [
    ['read', 'Docs/Notes'], ['read', 'Docs/Notes/a.md'], ['read', 'Docs/Notes/Private/x'],
    ['put', 'Docs/Notes/a.md', { data: plain }], ['put', 'Docs/Notes/F/a.md', { data: plain }], ['put', `Docs/Notes/Private/${name}`, { data: sealed }], ['put', `Docs/Notes/Private/${dir}/${name}`, { data: sealed }],
    ['mkdir', 'Docs/Notes/F'], ['mkdir', 'Docs/Notes/F/s'], ['mkdir', `Docs/Notes/Private/${dir}`],
    ['mkdir', 'LilyPad'], ['mkdir', 'LilyPad/trash'], ['mkdir', trash], ['mkdir', `${trash}/Docs`], ['mkdir', `${trash}/Docs/Notes`], ['mkdir', `${trash}/Docs/Notes/F`], ['mkdir', `${trash}/Docs/Notes/F/s`], ['mkdir', `${trash}/Docs/Notes/Private/${dir}`],
    ['move', 'Docs/Notes/F/a.md', { to: `${trash}/Docs/Notes/F/a.md` }], ['owner', 'LilyPad'], ['owner', 'LilyPad/trash'],
  ];
  const no = [
    ['read', 'Docs'], ['read', 'Photos/x.jpg'], ['read', 'Docs/Notes2/x'], ['read', 'LilyPad/shares.json'], ['read', 'LilyPad/keys'], ['read', ''],
    ['put', 'Docs/x', { data: plain }], ['put', 'Docs/Notes', { data: plain }], ['put', 'LilyPad/shares.json', { data: plain }], ['put', 'LilyPad/trash/x', { data: plain }], ['put', `${trash}/Docs/Notes/a.md`, { data: plain }],
    // An encrypted folder: a readable name, a readable content, and its marker.
    ['put', 'Docs/Notes/Private/a.md', { data: sealed }], ['put', `Docs/Notes/Private/sub/${name}`, { data: sealed }], ['put', `Docs/Notes/Private/${name}`, { data: plain }], ['put', `Docs/Notes/Private/${name}`, { data: 'LPL1 as text' }], ['put', `Docs/Notes/PRIVATE/${name}`, { data: plain }],
    ['put', 'Docs/Notes/F/lilypad-locked.json', { data: plain }], ['put', 'Docs/Notes/Private/lilypad-locked.json', { data: sealed }], ['move', 'Docs/Notes/F/lilypad-locked.json', { to: `${trash}/Docs/Notes/F/lilypad-locked.json` }],
    ['mkdir', 'Docs/Notes'], ['mkdir', 'Docs'], ['mkdir', 'LilyPad/bridges'], ['mkdir', 'Docs/Notes/Private/sub'], ['mkdir', `${trash}/Photos`], ['mkdir', `${trash}/Docs/Notes/Private/sub`], ['mkdir', 'LilyPad/trash/x'],
    ['move', 'Docs/Notes/F/a.md', { to: 'Docs/Notes/F/b.md' }], ['move', 'Docs/Notes/F/a.md', { to: `${trash}/Docs/Notes/F/b.md` }], ['move', 'Docs/Notes/F/a.md', { to: 'LilyPad/trash/x/y/Docs/Notes/F/a.md' }], ['move', 'Photos/a', { to: `${trash}/Photos/a` }], ['move', 'Docs/Notes', { to: `${trash}/Docs/Notes` }],
    ['delete', 'Docs/Notes/a.md'], ['delete', `${trash}/x`], ['owner', 'Docs/Notes'], ['anything', 'Docs/Notes/a.md'],
  ];
  for (const [op, at, more] of yes) assert.equal(may(op, at, more), true, `${op} ${at}`);
  for (const [op, at, more] of no) assert.equal(may(op, at, more), false, `${op} ${at}`);

  const asks = readingPolicy({ notes: () => 'Notes', pairingId: () => 'abc' });
  for (const at of ['Notes', 'LilyPad/shares.json', 'LilyPad/bridges/abc.json']) assert.equal(asks('read', at), true);
  for (const at of ['', 'LilyPad', 'LilyPad/bridges/other.json', 'LilyPad/keys', 'Notes/a.md']) assert.equal(asks('read', at), false);
  for (const op of ['put', 'move', 'delete', 'mkdir', 'owner']) assert.equal(asks(op, 'LilyPad/shares.json', {}), false);
});

test('a folder that a client syncs is refused, whatever its case or depth; other clouds are told', (t) => {
  const root = temp(t);
  const dir = (...n) => {
    const d = path.join(root, ...n);
    fs.mkdirSync(d, { recursive: true });
    return d;
  };
  const conf = dir('AppData');
  const client = dir('Files', 'Cloud');
  fs.writeFileSync(path.join(dir('AppData', 'Nextcloud'), 'nextcloud.cfg'), `[Accounts]\r\n0\\Folders\\1\\ignoreHiddenFiles=false\r\n0\\Folders\\1\\localPath=${client.replaceAll('\\', '/')}/\r\n`);
  const o = { env: { APPDATA: conf }, home: root };
  assert.equal(clientFolders(o).length, 1);
  const is = (at) => checkFolder(at, o);
  assert.deepEqual(is(dir('Files', 'Cloud', 'deep', 'er')), { refuse: 'synced', warn: null });
  assert.equal(is(dir('Files')).refuse, 'synced');
  assert.deepEqual(is(dir('Notes')), { refuse: null, warn: null });
  assert.equal(is(path.join(root, 'none')).refuse, 'missing');
  // A client whose settings are elsewhere: by the files it leaves.
  const other = dir('Other');
  for (const left of ['.sync_0123456789ab.db', '._sync_0123456789ab.db', '.nextcloudsync.log']) {
    fs.writeFileSync(path.join(other, left), '');
    assert.equal(is(dir('Other', 'x')).refuse, 'synced', left);
    fs.rmSync(path.join(other, left));
  }
  for (const name of ['OneDrive', 'OneDrive - Work', 'Dropbox', 'Google Drive', 'iCloudDrive', 'pCloud']) assert.equal(is(dir('Clouds', name, 'n')).warn, 'cloud', name);
  assert.equal(is(dir('Clouds', 'Boxes')).warn, null);
  const od = dir('Redirected');
  assert.equal(checkFolder(dir('Redirected', 'n'), { env: { OneDrive: od }, home: root }).warn, 'cloud');
  fs.writeFileSync(path.join(root, 'Notes', 'a.txt'), '');
  assert.equal(is(path.join(root, 'Notes')).refuse, 'notEmpty');
  assert.ok(overlap(path.parse(root).root, root) && !overlap(path.join(root, 'ab'), path.join(root, 'a')));
});

test('names', () => {
  for (const n of ['.git', '~$a.docx', 'a.md~', 'a.tmp', 'x.PART', 'Thumbs.db', 'lilypad-locked.json']) assert.ok(ignored(n), n);
  for (const n of ['a.md', 'tmp', 'part.md']) assert.ok(!ignored(n), n);
  for (const n of ['a:b', 'a?', 'a.', 'a ', 'NUL', 'com1.txt', 'x\ny', '']) assert.ok(unusable(n), n);
  for (const n of ['a.b', 'console', 'é ü 漢']) assert.ok(!unusable(n), n);
  assert.equal(stamp(new Date(2026, 0, 2, 3, 4, 5).getTime()), '20260102-030405');
  assert.equal(conflictName('d/a.b.md', '2026-12-30', () => false), 'd/a.b (conflict 2026-12-30).md');
  const taken = new Set(['a (conflict 2026-12-30).md']);
  assert.equal(conflictName('a.md', '2026-12-30', (k) => taken.has(k)), 'a (conflict 2026-12-30) (2).md');
  // Still short enough to be encrypted.
  new FolderKey(Buffer.alloc(32)).sealName(conflictName(`${'é'.repeat(70)}.md`, '2026-12-30', () => false));
});
