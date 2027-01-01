// The notes window without its window: what may be reached, what is listed, and that no text is ever lost.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Notes } from '../src/notes.mjs';
import { readTree, setup, temp } from './world.mjs';

const old = new Date(Date.now() - 3600_000);

async function world(t, files = {}, more = {}) {
  const root = temp(t);
  const folder = path.join(root, 'My notes');
  fs.mkdirSync(folder);
  const w = {
    root, folder,
    /** Written by another program, a while ago. */
    write(rel, text, when = old) {
      const at = path.join(folder, rel);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, text);
      fs.utimesSync(at, when, when);
    },
    drop: (rel) => fs.rmSync(path.join(folder, rel), { recursive: true }),
    move: (from, to) => {
      fs.mkdirSync(path.dirname(path.join(folder, to)), { recursive: true });
      fs.renameSync(path.join(folder, from), path.join(folder, to));
    },
    here: () => readTree(folder),
    kept: () => Object.values(readTree(path.join(root, 'program', 'replaced'))),
    trashed: [],
    make: (o = {}) => {
      const n = new Notes({
        dir: path.join(root, 'program'), watchMs: 20, trash: async (f) => { w.trashed.push(path.basename(f)); fs.rmSync(f, { recursive: true }); }, ...more, ...o,
      });
      t.after(() => n.stop());
      return n;
    },
  };
  for (const [rel, text] of Object.entries(files)) w.write(rel, text);
  w.notes = w.make();
  await w.notes.use(folder);
  return w;
}

const refused = (code) => (e) => e.code === code;

// ── what may be reached ────────────────────────────────────────────────────

test('nothing outside the notes folder, hidden or behind a link is reached', async (t) => {
  const w = await world(t, { 'a.md': 'a', 'Garden/b.md': 'b', '.obsidian/x.md': 'hidden', 'Garden/.trash/y.md': 'hidden' });
  fs.writeFileSync(path.join(w.root, 'secret.md'), 'secret');
  fs.mkdirSync(path.join(w.root, 'elsewhere'));
  fs.writeFileSync(path.join(w.root, 'elsewhere', 'c.md'), 'secret');
  fs.symlinkSync(path.join(w.root, 'elsewhere'), path.join(w.folder, 'Link'), 'junction');
  await w.notes.scan();
  const { notes } = w;
  const bad = ['../secret.md', 'Garden/../../secret.md', '..\\secret.md', 'Garden\\..\\..\\secret.md', path.join(w.root, 'secret.md'), '/secret.md', '//host/x.md', 'C:/x.md', 'C:x.md', '.obsidian/x.md', 'Garden/.trash/y.md', '.', '..', '', 'Garden//b.md',
    'Garden/b.md/', 'Garden/./b.md', 'a.md:stream', 'NUL.md', 'a.md ', 'a.md.', '~a.md', 'x.lilypad', 'Link/c.md', 'Link/new.md', null, undefined, 3, {}, ['a.md']];
  for (const rel of bad) {
    assert.throws(() => notes.at(rel), refused('refused'), String(rel));
    if (typeof rel === 'string') assert.throws(() => notes.open(rel), refused('refused'), rel);
    assert.equal(notes.isFile(rel), false, String(rel));
  }
  for (const folder of ['..', '../elsewhere', 'Link', '.obsidian', 'Nowhere']) {
    assert.throws(() => notes.create(folder, 'x'), refused('gone'), folder);
    assert.throws(() => notes.createFolder(folder, 'x'), refused('gone'), folder);
    assert.throws(() => notes.move('a.md', folder), refused('gone'), folder);
  }
  await assert.rejects(notes.remove('../elsewhere'), refused('gone'));
  await assert.rejects(notes.remove(''), refused('gone'));
  await assert.rejects(notes.remove('Link'), refused('gone'));
  // By its short name of Windows, when the disk makes them.
  if (process.platform === 'win32' && fs.existsSync(path.join(w.folder, 'OBSIDI~1'))) assert.throws(() => notes.at('OBSIDI~1/x.md'), refused('refused'));
  // Only notes are opened, and links are followed inside only.
  w.write('Garden/p.png', 'png');
  assert.throws(() => notes.open('Garden/p.png'), refused('refused'));
  assert.equal(notes.follow('Garden/b.md', 'p.png'), 'Garden/p.png');
  assert.equal(notes.follow('Garden/b.md', '../a.md'), 'a.md');
  for (const link of ['../../secret.md', '../Link/c.md', '../.obsidian/x.md', 'none.md', 'file:///c:/x.md']) assert.equal(notes.follow('Garden/b.md', link), null, link);
  assert.deepEqual(notes.list().notes.map((n) => n.rel).sort(), ['Garden/b.md', 'a.md']);
  assert.equal(fs.existsSync(path.join(w.root, 'elsewhere', 'new.md')), false);
});

test('names typed by the user', async (t) => {
  const { notes, here } = await world(t, { 'a.md': 'a' });
  assert.equal(notes.create('', ' Été/2026? '), 'Été-2026-.md');
  assert.equal(notes.create('', 'A.md'), 'A (2).md', 'one file on many computers');
  assert.equal(notes.createFolder('', 'a.md'), 'a (3).md');
  for (const name of ['', '  ', '...', '~x', 'con', '.md']) assert.throws(() => notes.create('', name), refused('name'), name);
  assert.equal(notes.create('', '.hidden'), 'hidden.md');
  assert.equal(here()['a.md'], 'a');
});

// ── lists ──────────────────────────────────────────────────────────────────

test('folders, notes and their extracts, as on the phone', async (t) => {
  const w = await world(t, {
    'loose.md': '# Loose\n\nSome *text*.\n- [ ] do it\n', 'Garden/Note 10.md': 'ten', 'Garden/Note 2.md': 'two', 'Garden/Plans/Pond.md': 'Two lilies.', 'Garden/resources/p.png': 'png',
    'Empty/x.txt': 'not a note', 'Zoo/B.MD': '---\ncreated: 2020-01-02\n---\nb',
  }, { locked: (n) => n === 'Zoo', shared: (n) => n === 'Garden' });
  fs.mkdirSync(path.join(w.folder, 'New one'));
  await w.notes.scan();
  const s = w.notes.state();
  assert.deepEqual(s.folders.map((f) => [f.rel, f.depth, f.notes, f.encrypted, f.shared]), [['Garden', 0, 3, false, true], ['Garden/Plans', 1, 1, false, false], ['New one', 0, 0, false, false], ['Zoo', 0, 1, true, false]]);
  assert.deepEqual([s.all, s.loose, s.ready, s.gone], [5, 1, true, false]);
  assert.deepEqual(w.notes.list({ folder: 'Garden', sort: 'title' }).notes.map((n) => n.title), ['Note 2', 'Note 10', 'Pond']);
  assert.deepEqual(w.notes.list({ folder: '' }).notes[0].lines, ['Some text.', '\u2610 do it']);
  assert.equal(w.notes.list({ folder: 'Zoo', sort: 'created' }).notes[0].at, new Date('2020-01-02T00:00').getTime());
  assert.deepEqual([w.notes.list({ most: 2 }).total, w.notes.list({ most: 2 }).notes.length], [5, 2]);
  assert.equal(w.notes.search('lylies')[0].rel, 'Garden/Plans/Pond.md', 'with a typo');
});

test('changes on the disk are seen by themselves', async (t) => {
  const w = await world(t, { 'a.md': 'apple' });
  w.write('Sub/b.md', 'banana', new Date());
  w.write('a.md', 'cherry', new Date());
  for (let i = 0; i < 200 && !(w.notes.search('banana').length && w.notes.search('cherry').length); i++) await new Promise((r) => { setTimeout(r, 25); });
  assert.deepEqual([w.notes.search('banana').length, w.notes.search('cherry').length, w.notes.search('apple').length], [1, 1, 0]);
});

test('a few thousand notes', async (t) => {
  const w = await world(t);
  for (let f = 0; f < 20; f++) {
    fs.mkdirSync(path.join(w.folder, `Folder ${f}`));
    for (let n = 0; n < 100; n++) fs.writeFileSync(path.join(w.folder, `Folder ${f}`, `Note ${n}.md`), `# Note ${n}\n\n${`word${f} text${n} of some length, as people write. `.repeat(20)}\n`);
  }
  await w.notes.scan();
  assert.equal(w.notes.state().all, 2000);
  const time = (what) => {
    const at = performance.now();
    what();
    return performance.now() - at;
  };
  // Far above what it takes, for slow machines.
  assert.ok(time(() => w.notes.search('word17 text4')) < 1500);
  assert.ok(time(() => w.notes.list({ sort: 'title' })) < 1500);
  assert.equal(w.notes.search('word17 text42')[0].rel, 'Folder 17/Note 42.md');
});

// ── saving ─────────────────────────────────────────────────────────────────

test('what is typed is saved, with the line endings and the mark as they were', async (t) => {
  const w = await world(t, { 'a.md': '\uFEFFone\r\ntwo\r\n', 'b.md': 'x\n' });
  const o = w.notes.open('a.md');
  assert.equal(o.text, 'one\ntwo\n');
  assert.deepEqual([(await w.notes.put(o.id, o.text)).state, w.kept()], ['saved', []], 'nothing typed, nothing written');
  assert.equal(fs.statSync(path.join(w.folder, 'a.md')).mtimeMs, old.getTime());
  const r = await w.notes.put(o.id, 'one\n2\ntwo\n');
  assert.deepEqual([r.state, r.told, r.text], ['saved', null, 'one\n2\ntwo\n']);
  assert.equal(w.here()['a.md'], '\uFEFFone\r\n2\r\ntwo\r\n');
  await w.notes.put(o.id, 'one\n2\n3\ntwo\n');
  assert.deepEqual(w.kept(), ['\uFEFFone\r\ntwo\r\n'], 'the first version is kept, not each one');
  assert.deepEqual(Object.keys(w.here()).sort(), ['a.md', 'b.md']);
  assert.deepEqual(fs.readdirSync(w.folder).sort(), ['a.md', 'b.md'], 'nothing else is left in the folder');
  w.notes.close(o.id);
  assert.equal((await w.notes.put(o.id, 'late')).state, 'closed');
});

test('changed on the disk: shown, merged, or both kept', async (t) => {
  const w = await world(t, { 'a.md': 'one\ntwo\nthree\nfour\n' });
  const o = w.notes.open('a.md');
  // Nothing typed: the new text is shown.
  w.write('a.md', 'one\ntwo\nthree\n4\n');
  let r = await w.notes.put(o.id, o.text);
  assert.deepEqual([r.state, r.text, r.told], ['saved', 'one\ntwo\nthree\n4\n', null]);
  // Other lines: in one text.
  w.write('a.md', 'one\ntwo\nthree\n4\nfive\n');
  r = await w.notes.put(o.id, '1\ntwo\nthree\n4\n');
  assert.deepEqual([r.state, r.text, r.told], ['saved', '1\ntwo\nthree\n4\nfive\n', 'merged']);
  assert.deepEqual(w.here(), { 'a.md': '1\ntwo\nthree\n4\nfive\n' });
  assert.ok(w.kept().includes('one\ntwo\nthree\n4\nfive\n'));
  // The same line: both.
  w.write('a.md', 'ONE\ntwo\nthree\n4\nfive\n');
  r = await w.notes.put(o.id, 'first\ntwo\nthree\n4\nfive\n');
  assert.equal(r.told, 'conflict');
  assert.match(r.copy, /^a \(conflict \d{4}-\d\d-\d\d\)$/);
  assert.deepEqual(w.here(), { 'a.md': 'first\ntwo\nthree\n4\nfive\n', [`${r.copy}.md`]: 'ONE\ntwo\nthree\n4\nfive\n' });
  // And no more of them for what is typed next.
  await w.notes.put(o.id, 'first!\ntwo\nthree\n4\nfive\n');
  assert.equal(Object.keys(w.here()).length, 2);
  // The very same change on both sides is one.
  w.write('a.md', 'first!!\ntwo\n');
  r = await w.notes.put(o.id, 'first!!\ntwo\n');
  assert.deepEqual([r.told, Object.keys(w.here()).length], [null, 2]);
});

test('a file that is being written by another program is waited for', async (t) => {
  const w = await world(t, { 'a.md': 'a long text\n' });
  const o = w.notes.open('a.md');
  w.write('a.md', '', new Date()); // emptied, before it is written again
  let r = await w.notes.put(o.id, 'a long text, typed\n');
  assert.deepEqual([r.state, r.soon, r.text], ['kept', true, 'a long text, typed\n']);
  assert.equal(w.here()['a.md'], '');
  w.write('a.md', 'a long text\nand more\n');
  r = await w.notes.put(o.id, 'a long text, typed\n');
  assert.equal(r.state, 'saved');
  const all = Object.values(w.here()).join('');
  assert.ok(all.includes('typed') && all.includes('and more'));
  assert.deepEqual(w.notes.drafts(), []);
});

test('moved, renamed or deleted elsewhere while it is open', async (t) => {
  const w = await world(t, { 'a.md': 'text\n', 'b.md': 'other\n', 'twin.md': 'other\n', 'c.md': 'c\n' });
  const a = w.notes.open('a.md');
  w.move('a.md', 'New place/A renamed.md');
  let r = await w.notes.put(a.id, 'text\ntyped\n');
  assert.deepEqual([r.told, r.rel, r.title], ['moved', 'New place/A renamed.md', 'A renamed']);
  assert.deepEqual([w.here()['New place/A renamed.md'], w.here()['a.md']], ['text\ntyped\n', undefined]);

  // Deleted, with nothing typed: it stays deleted, unless the user puts it back. A twin is not taken for it.
  const b = w.notes.open('b.md');
  w.drop('b.md');
  r = await w.notes.put(b.id, b.text);
  assert.deepEqual([r.state, r.text], ['gone', 'other\n']);
  assert.equal(w.here()['b.md'], undefined);
  r = await w.notes.putBack(b.id, b.text);
  assert.deepEqual([r.state, w.here()['b.md']], ['saved', 'other\n']);

  // Deleted, with something typed: a change wins over a deletion.
  const c = w.notes.open('c.md');
  w.drop('c.md');
  r = await w.notes.put(c.id, 'c\ntyped\n');
  assert.deepEqual([r.state, r.told, w.here()['c.md']], ['saved', 'back', 'c\ntyped\n']);
});

test('what cannot be saved is put aside, and offered at the next start', async (t) => {
  const w = await world(t, { 'Sub/a.md': 'one\ntwo\nthree\n' });
  const o = w.notes.open('Sub/a.md');
  const away = `${w.folder} away`;
  // The disk is not there. On Windows the folder cannot be renamed while it is watched.
  w.notes.watcher.close();
  fs.renameSync(w.folder, away);
  let r = await w.notes.put(o.id, 'one\ntwo\n3\n');
  assert.deepEqual([r.state, r.text], ['kept', 'one\ntwo\n3\n']);
  assert.equal(fs.existsSync(w.folder), false, 'the folder is not made again');
  w.notes.stop();
  fs.renameSync(away, w.folder);
  w.write('Sub/a.md', '1\ntwo\nthree\n'); // and changed meanwhile

  const next = w.make();
  await next.use(w.folder);
  assert.deepEqual(next.state().drafts, [{ rel: 'Sub/a.md', title: 'a' }]);
  const again = next.open('Sub/a.md');
  assert.deepEqual([again.draft, again.text], [true, 'one\ntwo\n3\n']);
  r = await next.put(again.id, again.text);
  assert.deepEqual([r.state, r.told, r.text], ['saved', 'merged', '1\ntwo\n3\n']);
  assert.deepEqual([next.drafts(), w.here()], [[], { 'Sub/a.md': '1\ntwo\n3\n' }]);
  // A draft whose note is gone too.
  next.keepDraft(next.opened.get(again.id), 'typed');
  w.drop('Sub');
  const last = next.open('Sub/a.md');
  assert.deepEqual([(await next.put(last.id, last.text)).told, w.here()], ['back', { 'Sub/a.md': 'typed' }]);
  assert.equal(next.open('none.md'), null);
});

test('a note that is not UTF-8 is shown and never rewritten', async (t) => {
  const w = await world(t);
  const bytes = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
  fs.writeFileSync(path.join(w.folder, 'latin.md'), bytes);
  await w.notes.scan();
  const o = w.notes.open('latin.md');
  assert.equal(o.fixed, true);
  await w.notes.put(o.id, 'typed');
  await w.notes.tick(o.id, 0, true);
  assert.deepEqual(fs.readFileSync(path.join(w.folder, 'latin.md')), bytes);
});

test('ticking a box of a note that changed meanwhile', async (t) => {
  const w = await world(t, { 'a.md': '---\nx: y\n---\n- [ ] a\n- [ ] b\n' });
  const o = w.notes.open('a.md');
  assert.equal((await w.notes.tick(o.id, 1, true)).text, '---\nx: y\n---\n- [ ] a\n- [x] b\n');
  w.write('a.md', '---\nx: y\n---\nNew first line\n- [ ] a\n- [x] b\n');
  assert.equal((await w.notes.tick(o.id, 0, true)).text, w.here()['a.md'], 'the new text first');
  assert.equal((await w.notes.tick(o.id, 0, true)).text, w.here()['a.md'], 'no box on that line');
  assert.equal((await w.notes.tick(o.id, 1, true)).text, '---\nx: y\n---\nNew first line\n- [x] a\n- [x] b\n');
  assert.equal(Object.keys(w.here()).length, 1);
});

test('at random: two editors at work, and no line is ever lost', async (t) => {
  let seed = Number(process.env.SEED ?? 7);
  const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const w = await world(t, { 'n.md': 'l0\nl1\nl2\nl3\nl4\nl5\n' });
  const o = w.notes.open('n.md');
  let mine = o.text;
  let theirs = o.text;
  const said = new Set();
  const change = (text, who, i) => {
    const lines = text.split('\n').slice(0, -1);
    const word = `${who}${i}`;
    lines.splice(rand(lines.length + 1), 0, word); // only added: each must be somewhere at the end
    said.add(word);
    return `${lines.join('\n')}\n`;
  };
  for (let i = 0; i < 120; i++) {
    if (rand(2)) mine = change(mine, 'm', i);
    if (rand(3) === 0) {
      theirs = change(fs.readFileSync(path.join(w.folder, 'n.md'), 'utf8'), 't', i);
      w.write('n.md', theirs, new Date(old.getTime() + i * 1000));
    }
    if (rand(2)) mine = (await w.notes.put(o.id, mine)).text;
  }
  await w.notes.put(o.id, mine);
  const all = new Set(Object.values(w.here()).join('').split('\n'));
  for (const word of said) assert.ok(all.has(word), `lost: ${word}`);
});

// ── rename, move, delete ───────────────────────────────────────────────────

test('a note is renamed and moved, with its links, never over another', async (t) => {
  const w = await world(t, { 'A/n.md': '[o](o.md) ![p](resources/p.png)\n', 'A/o.md': '[n](n.md)', 'A/resources/p.png': 'png', 'B/n.md': 'other' });
  const o = w.notes.open('A/n.md');
  assert.equal(w.notes.move('A/n.md', 'B'), 'B/n (2).md');
  assert.equal(w.here()['B/n (2).md'], '[o](../A/o.md) ![p](../A/resources/p.png)\n');
  assert.equal(w.here()['B/n.md'], 'other');
  assert.equal(w.here()['A/o.md'], '[n](n.md)', 'the links of other notes are left alone');
  assert.equal((await w.notes.put(o.id, `${w.here()['B/n (2).md']}more\n`)).rel, 'B/n (2).md', 'the open note goes along');
  assert.equal(w.notes.move('B/n (2).md', 'B', 'N'), 'B/N (2).md', 'one that is taken but for its capitals');
  assert.equal(w.notes.move('B/N (2).md', 'B', 'n (2)'), 'B/n (2).md');
  assert.deepEqual(Object.keys(w.here()).sort(), ['A/o.md', 'A/resources/p.png', 'B/n (2).md', 'B/n.md']);
  assert.equal(w.notes.move('B/n.md', ''), 'n.md');
});

test('a folder moves with all it holds', async (t) => {
  const w = await world(t, { 'Trip/a.md': '[b](b.md) [t](../Top.md)', 'Trip/b.md': 'b', 'Trip/pic.png': 'p', 'Top.md': 't', 'Old/x.md': 'x' });
  const o = w.notes.open('Trip/b.md');
  assert.equal(w.notes.moveFolder('Trip', 'Old'), 'Old/Trip');
  assert.deepEqual(w.here(), { 'Old/Trip/a.md': '[b](b.md) [t](../../Top.md)', 'Old/Trip/b.md': 'b', 'Old/Trip/pic.png': 'p', 'Old/x.md': 'x', 'Top.md': 't' });
  assert.equal((await w.notes.put(o.id, 'b2')).rel, 'Old/Trip/b.md');
  assert.throws(() => w.notes.moveFolder('Old', 'Old/Trip'), refused('inside'));
  assert.throws(() => w.notes.moveFolder('', 'Old'), refused('gone'));
  assert.equal(w.notes.moveFolder('Old', '', 'old'), 'old');
  await w.notes.scan();
  assert.deepEqual(w.notes.state().folders.map((f) => f.rel), ['old', 'old/Trip']);
  assert.deepEqual(w.notes.counts('old'), { notes: 3, others: 1 });
});

test('encrypted and shared folders keep their name and place; what crosses their border is asked about', async (t) => {
  const w = await world(t, { 'Secret/a.md': 'a', 'Secret/Sub/b.md': 'b', 'Group/g.md': 'g', 'Plain/p.md': 'p', 'top.md': 't' }, { locked: (n) => n === 'Secret', shared: (n) => n === 'Group' });
  const { notes } = w;
  const before = w.here();
  for (const [folder, code] of [['Secret', 'encrypted'], ['Group', 'shared']]) {
    assert.throws(() => notes.moveFolder(folder, '', 'Other'), refused(code));
    assert.throws(() => notes.moveFolder(folder, 'Plain'), refused(code));
  }
  await assert.rejects(notes.remove('Group'), refused('sharedDelete'));
  assert.deepEqual([w.here(), w.trashed], [before, []]);
  assert.deepEqual(notes.crossing('Secret/a.md', 'Plain'), ['unlocks']);
  assert.deepEqual(notes.crossing('Secret/Sub', ''), ['unlocks']);
  assert.deepEqual(notes.crossing('Secret/a.md', 'Group'), ['unlocks', 'in']);
  assert.deepEqual(notes.crossing('Group/g.md', ''), ['out']);
  assert.deepEqual(notes.crossing('Plain', 'Group'), ['in']);
  for (const [rel, to] of [['Secret/a.md', 'Secret/Sub'], ['Plain/p.md', ''], ['top.md', 'Secret']]) assert.deepEqual(notes.crossing(rel, to), [], rel);
  // A name too long to be encrypted.
  assert.throws(() => notes.create('Secret', 'é'.repeat(90)), refused('name'));
  assert.ok(notes.create('Plain', 'é'.repeat(90)));
});

test('deleting uses the trash of the computer, or does nothing', async (t) => {
  const w = await world(t, { 'a.md': 'a', 'F/b.md': 'b', 'F/p.png': 'p' });
  await w.notes.remove('a.md');
  await w.notes.remove('F');
  assert.deepEqual([w.trashed, w.here(), w.notes.state().all], [['a.md', 'F'], {}, 0]);
  w.write('c.md', 'c');
  const none = w.make({ trash: async () => { throw new Error('no trash'); } });
  await none.use(w.folder);
  await assert.rejects(none.remove('c.md'), refused('noTrash'));
  assert.deepEqual(w.here(), { 'c.md': 'c' });
});

// ── recipes ────────────────────────────────────────────────────────────────

test('a new recipe, with what the others propose, and the one not finished', async (t) => {
  const w = await world(t, { 'Food/Cake.md': '# Cake\n## Ingrédients\n- Farine : 200 g\n- 3 oeufs\n', 'Food/list.md': '- 12 candles\n' });
  assert.deepEqual([w.notes.propose('far'), w.notes.propose('cand'), w.notes.quantities('farines')], [['Farine'], [], ['200 g']]);
  const form = { folder: 'Food', name: 'Crêpes', items: [{ name: 'Lait', quantity: '50 cl' }], steps: 'Mix.' };
  w.notes.keepRecipe(form);
  const next = w.make();
  await next.use(w.folder);
  assert.deepEqual(next.recipe(), form);
  assert.equal(next.createRecipe(form, { ingredients: 'Ingrédients', steps: 'Recette' }), 'Food/Crêpes.md');
  assert.equal(w.here()['Food/Crêpes.md'], '# 🍽️ Crêpes\n\n## 🛒 Ingrédients\n\n- Lait : 50 cl\n\n## 🍳 Recette\n\nMix.\n');
  assert.equal(next.recipe(), null);
  assert.deepEqual(next.propose('lait'), ['Lait']);
  assert.equal(next.view(w.here()['Food/Crêpes.md']).recipe, true);
});

// ── with the sync ──────────────────────────────────────────────────────────

test('with the sync at work on the same folder: both sides end with every line', async (t) => {
  const w = await setup(t, { 'Garden/a.md': 'one\ntwo\nthree\n', 'Private/s.md': 'secret\n' });
  w.phone.lock('Private');
  await w.run();
  const notes = new Notes({ dir: path.join(w.root, 'program'), trash: async (f) => fs.rmSync(f, { recursive: true }), settleMs: 0, locked: (n) => n === 'Private' });
  t.after(() => notes.stop());
  await notes.use(w.folder);
  const o = notes.open('Garden/a.md');
  // The phone writes while something is typed here.
  w.phone.write('Garden/a.md', 'one\ntwo\nthree\nfrom the phone\n');
  await w.run();
  let r = await notes.put(o.id, 'typed here\none\ntwo\nthree\n');
  assert.deepEqual([r.told, r.text], ['merged', 'typed here\none\ntwo\nthree\nfrom the phone\n']);
  await w.run();
  assert.equal(w.phone.notesNow()['Garden/a.md'], r.text);
  // Typed and saved in the middle of a round.
  w.phone.write('Garden/a.md', `${r.text}more from the phone\n`);
  let once = true;
  w.during = async ({ method, path: at }) => {
    if (method !== 'GET' || !at.endsWith('a.md') || !once) return;
    once = false;
    r = await notes.put(o.id, `more typed\n${r.text}`);
  };
  await w.run();
  w.during = null;
  await w.run();
  await w.run();
  r = await notes.put(o.id, r.text);
  assert.ok(r.text.startsWith('more typed\n') && r.text.endsWith('more from the phone\n'), r.text);
  // An encrypted folder: what is written here is encrypted there; world.mjs looks at each request.
  const s = notes.open('Private/s.md');
  await notes.put(s.id, 'secret\nand typed\n');
  notes.create('Private', 'New', 'new secret\n');
  await w.run();
  assert.equal(w.phone.notesNow()['Private/s.md'], 'secret\nand typed\n');
  assert.equal(w.phone.notesNow()['Private/New.md'], 'new secret\n');
  // Deleted on the phone while it is open, then written here.
  w.phone.remove('Garden/a.md');
  w.phone.write('Garden/b.md', 'b');
  await w.run();
  assert.equal((await notes.put(o.id, r.text)).state, 'gone');
  w.both(w.phone.notesNow());
});
