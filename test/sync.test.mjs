// The rules of the sync, each one with an account in memory. See docs/DESIGN.md.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { decide } from '../src/sync.mjs';
import { setup, synced } from './world.mjs';

const ten = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`Plain/n${i}.md`, `${i}`]));

test('what is decided for one file', () => {
  const k = { hash: 'a', mode: '', sent: false };
  for (const [known, s, p, mode, what] of [
    [null, 'a', null, '', 'down'], [null, null, 'a', '', 'up'], [null, 'a', 'b', '', 'both'], [null, 'a', 'a', '', 'same'],
    [k, null, null, '', 'forget'], [k, 'b', 'a', '', 'down'], [k, 'a', 'b', '', 'up'], [k, 'b', 'c', '', 'both'], [k, 'b', 'b', '', 'same'],
    [k, null, 'a', '', 'removeHere'], [k, 'a', null, '', 'removeThere'], [k, null, 'b', '', 'up'], [k, 'b', null, '', 'down'],
    // Encrypted, decrypted or given another key since: what is missing may only not be there yet.
    [k, null, 'a', 'key', 'up'], [k, 'b', 'a', 'key', 'down'],
    // The phone had read the file before this computer changed it.
    [{ ...k, sent: true, was: 'old' }, 'a', 'b', 'key', 'up'], [{ ...k, sent: true, was: 'old' }, 'old', 'a', 'key', 'up'], [{ ...k, sent: true, was: 'old' }, 'other', 'a', 'key', 'both'], [{ ...k, sent: true, was: 'old' }, 'old', 'a', '', 'down'],
  ]) assert.equal(decide(known, s, p, mode), what, JSON.stringify([known, s, p, mode]));
});

test('the notes come, and changes go both ways', async (t) => {
  const w = await synced(t, { 'loose.md': 'l', 'Plain/a.md': 'a\n', 'Plain/sub/deep/été.md': 'summer\n', 'Other/pic.png': 'png' });
  await w.quiet();
  w.edit('Plain/a.md', 'a, edited\n');
  w.edit('Plain/new/b.md', 'b\n');
  w.edit('Fresh/one/x.md', 'x');
  w.edit('second.md', 's');
  w.phone.write('Plain/sub/deep/été.md', 'autumn\n');
  w.phone.write('Else/c.md', 'c\n');
  await w.run();
  w.both({ 'loose.md': 'l', 'second.md': 's', 'Plain/a.md': 'a, edited\n', 'Plain/new/b.md': 'b\n', 'Plain/sub/deep/été.md': 'autumn\n', 'Other/pic.png': 'png', 'Else/c.md': 'c\n', 'Fresh/one/x.md': 'x' });
  await w.quiet();
});

test('notes are counted as LilyPad Notes does, other files apart', async (t) => {
  const w = await synced(t, { 'loose.md': 'l', 'Plain/a.md': 'a', 'Plain/sub/B.MD': 'b', 'Plain/resources/p.png': 'p', 'Plain/resources/q.jpg': 'q', 'Plain/list.txt': 't', 'Other/pic.png': 'png' });
  const counts = Object.fromEntries(Object.entries(await w.run()).map(([name, r]) => [name, [r.notes, r.others]]));
  assert.deepEqual(counts, { '': [1, 0], Plain: [2, 3], Other: [0, 1] });
});

test('folders that did not change are not listed again, except once a day', async (t) => {
  const w = await synced(t, { 'A/a.md': 'a', 'A/s/b.md': 'b', 'B/c.md': 'c' });
  assert.equal(await w.quiet(), 1, 'one request when nothing happened');
  w.phone.write('A/s/b.md', 'b2');
  w.cloud.requests.length = 0;
  await w.run();
  assert.deepEqual(w.cloud.requests.filter((r) => r.method === 'PROPFIND').map((r) => r.path), ['Notes', 'Notes/A', 'Notes/A/s']);
  w.cloud.requests.length = 0;
  await w.run({ now: () => Date.now() + 25 * 3_600_000 });
  assert.equal(w.cloud.requests.length, 4);
});

test('what is deleted goes to the trash, or is kept here for 30 days', async (t) => {
  const w = await synced(t, { 'Plain/a.md': 'a', 'Plain/sub/b.md': 'b', 'Plain/c.md': 'c', 'loose.md': 'l' });
  w.drop('Plain/sub');
  w.phone.remove('Plain/c.md');
  await w.run();
  w.both({ 'Plain/a.md': 'a', 'loose.md': 'l' });
  assert.match(w.trash().find((p) => !p.startsWith('20260101')), /^\d{8}-\d{6}\/Notes\/Plain\/sub\/b\.md$/);
  assert.ok(!w.cloud.has('Notes/Plain/sub'), 'the emptied folder went too');
  assert.deepEqual(w.aside(), ['c']);
  await w.quiet();
  await w.run({ now: () => Date.now() + 31 * 86_400_000 });
  assert.deepEqual(w.aside(), []);
});

test('a folder emptied here stays there when something came into it meanwhile', async (t) => {
  const w = await synced(t, { ...ten, 'Plain/sub/b.md': 'b' });
  w.drop('Plain/sub');
  w.during = ({ method, to }) => {
    if (method !== 'MOVE' || !to.endsWith('b.md')) return;
    w.during = ({ method: next, path: p }) => {
      if (next !== 'PROPFIND' || p !== 'Notes/Plain/sub') return;
      w.during = null;
      w.phone.write('Plain/sub/c.md', 'c');
    };
  };
  await w.run();
  await w.run();
  w.both({ ...ten, 'Plain/sub/c.md': 'c' });
});

test('deleted on one side and changed on the other: the change wins', async (t) => {
  const w = await synced(t, { 'Plain/a.md': 'a', 'Plain/b.md': 'b', 'Plain/c.md': 'c' });
  w.phone.remove('Plain/a.md');
  w.edit('Plain/a.md', 'a2');
  w.drop('Plain/b.md');
  w.phone.write('Plain/b.md', 'b2');
  await w.run();
  w.both({ 'Plain/a.md': 'a2', 'Plain/b.md': 'b2', 'Plain/c.md': 'c' });
});

test('both sides changed: merged, or both kept', async (t) => {
  const w = await synced(t, { 'Plain/a.md': '1\n2\n3\n', 'Plain/b.md': 'x\n', 'Plain/pic.png': 'old' });
  w.phone.write('Plain/a.md', 'one\n2\n3\n');
  w.edit('Plain/a.md', '1\n2\nthree\n');
  w.phone.write('Plain/b.md', 'phone\n');
  w.edit('Plain/b.md', 'computer\n');
  w.phone.write('Plain/pic.png', 'phone');
  w.edit('Plain/pic.png', 'computer');
  await w.run({ now: () => Date.parse('2027-01-02T10:00:00Z') });
  w.both({
    'Plain/a.md': 'one\n2\nthree\n', 'Plain/b.md': 'phone\n', 'Plain/b (conflict 2027-01-02).md': 'computer\n',
    'Plain/pic.png': 'phone', 'Plain/pic (conflict 2027-01-02).png': 'computer',
  });
  assert.equal((await w.run()).Plain.conflicts, 2);
});

test('the same new file on both sides is one; two different ones are both kept', async (t) => {
  const w = await synced(t, { 'Plain/z.md': 'z' });
  w.phone.write('Plain/a.md', 'same');
  w.edit('Plain/a.md', 'same');
  w.phone.write('Plain/b.md', 'theirs');
  w.edit('Plain/b.md', 'mine');
  await w.run();
  assert.equal(Object.keys(w.here()).length, 4);
  assert.deepEqual(w.here(), w.phone.notesNow());
});

test('many deletions are asked about, and can be undone instead', async (t) => {
  const w = await synced(t, ten);
  for (const i of [1, 2, 3]) w.drop(`Plain/n${i}.md`);
  w.edit('Plain/n5.md', 'edited');
  const s = w.sync();
  await s.round();
  const [r] = s.results;
  assert.deepEqual([r.state, r.question], ['question', { here: 0, account: 3, whole: false, back: true }]);
  assert.deepEqual(w.phone.notesNow(), ten, 'nothing was done');

  // Only what the user saw: more of them are asked about again.
  s.allow(r.id);
  w.drop('Plain/n4.md');
  await s.round();
  assert.equal(s.results[0].question.account, 4);
  s.restore(r.id);
  await s.round();
  w.both({ ...ten, 'Plain/n5.md': 'edited' });

  for (const i of [1, 2, 3]) w.phone.remove(`Plain/n${i}.md`);
  await s.round();
  assert.deepEqual(s.results[0].question, { here: 3, account: 0, whole: false, back: true });
  s.allow(r.id);
  await s.round();
  assert.equal(Object.keys(w.here()).length, 7);
  assert.deepEqual(w.here(), w.phone.notesNow());
  await w.quiet();
});

test('a few deletions in each of many folders are asked about too', async (t) => {
  const files = Object.fromEntries(['A', 'B', 'C', 'D'].flatMap((f) => [1, 2, 3].map((n) => [`${f}/${n}.md`, `${f}${n}`])));
  const w = await synced(t, files);
  for (const f of ['A', 'B', 'C']) w.phone.remove(`${f}/1.md`);
  const r = await w.run();
  assert.deepEqual(['A', 'B', 'C', 'D'].map((f) => r[f].state), ['question', 'question', 'question', 'ok']);
  assert.deepEqual(w.here(), files);
});

test('files that only changed name or folder are not deletions', async (t) => {
  const w = await synced(t, ten);
  fs.mkdirSync(path.join(w.folder, 'Plain/moved'));
  for (const i of [1, 2, 3, 4]) fs.renameSync(path.join(w.folder, `Plain/n${i}.md`), path.join(w.folder, `Plain/moved/n${i}.md`));
  await w.run();
  for (const i of [5, 6, 7, 8]) w.cloud.move(`Notes/Plain/n${i}.md`, `Notes/Plain/else/n${i}.md`);
  await w.run();
  assert.deepEqual(w.here(), w.phone.notesNow());
  assert.equal(Object.keys(w.here()).filter((n) => /moved|else/.test(n)).length, 8);
});

test('a folder gone or empty as a whole is asked about, however small', async (t) => {
  for (const [act, side] of [[(w) => w.drop('One'), 'account'], [(w) => { w.drop('One'); fs.mkdirSync(path.join(w.folder, 'One')); }, 'account'], [(w) => w.cloud.remove('Notes/One'), 'here'], [(w) => w.phone.remove('One/a.md'), 'here']]) {
    const w = await synced(t, { 'One/a.md': 'a', ...ten });
    act(w);
    const s = w.sync();
    await s.round();
    const r = s.results.find((x) => x.name === 'One');
    assert.deepEqual([r.state, r.question.whole, r.question[side]], ['question', true, 1]);
    s.restore(r.id);
    await s.round();
    w.both({ 'One/a.md': 'a', ...ten });
    act(w);
    await s.round();
    s.allow(r.id);
    await s.round();
    w.both(ten);
  }
});

test('an empty or missing notes folder, or folder of this computer, removes nothing', async (t) => {
  const files = { 'Plain/a.md': 'a', 'l.md': 'l' };
  const w = await synced(t, files);
  const saved = Object.entries(w.cloud.tree('Notes'));
  w.cloud.remove('Notes');
  await assert.rejects(w.run(), { code: 'notesGone' });
  w.cloud.mkdirs('Notes');
  await assert.rejects(w.run(), { code: 'notesEmpty' });
  for (const [p, d] of saved) w.cloud.put(`Notes/${p}`, d);
  assert.deepEqual(w.here(), files);
  assert.equal(w.writes().length, 0);

  fs.renameSync(w.folder, `${w.folder}-away`);
  await assert.rejects(w.run(), { code: 'localGone' });
  fs.mkdirSync(w.folder);
  await assert.rejects(w.run(), { code: 'localEmpty' });
  assert.deepEqual(w.phone.notesNow(), files);
  assert.equal(w.writes().length, 0);
  const s = w.sync();
  s.restore();
  await s.round();
  w.both(files);
});

test('a listing that fails is never a deletion', async (t) => {
  const files = { 'Plain/a.md': 'a', 'Plain/s/b.md': 'b', 'Else/c.md': 'c' };
  const w = await synced(t, files);
  for (const at of ['Notes', 'Notes/Plain', 'Notes/Plain/s']) {
    for (const what of ['cut', 'offline', { status: 500 }, { status: 503 }, { status: 404 }, { status: 403 }, { status: 401 }]) {
      w.phone.write('Plain/s/b.md', 'b'); // so that it is listed again
      w.during = ({ method, path: p }) => (method === 'PROPFIND' && p === at ? what : undefined);
      await w.run().catch(() => {});
      assert.deepEqual(w.here(), files, `${at} ${JSON.stringify(what)}`);
    }
  }
  assert.equal(w.writes().length, 0);
  w.during = null;
  await w.run();
  w.both(files);
});

test('a folder whose listing leaves a file out by mistake: it is asked for by itself first', async (t) => {
  const w = await synced(t, ten);
  // The listing is made while the file is away for a moment.
  const data = w.cloud.read('Notes/Plain/n1.md');
  w.cloud.remove('Notes/Plain/n1.md');
  let done = false;
  w.during = ({ method, path: p }) => {
    if (method === 'PROPFIND' && p === 'Notes/Plain/n1.md' && !done) {
      done = true;
      w.cloud.put('Notes/Plain/n1.md', data);
    }
  };
  assert.equal((await w.run()).Plain.waiting, 1);
  assert.deepEqual(w.here(), ten);
  await w.run();
  w.both(ten);
});

test('edited on the phone during the upload: nothing is written over', async (t) => {
  const w = await synced(t, { 'Plain/a.md': '1\n2\n3\n' });
  w.edit('Plain/a.md', '1\n2\nthree\n');
  w.during = ({ method }) => {
    if (method !== 'PUT') return;
    w.during = null;
    w.phone.write('Plain/a.md', 'one\n2\n3\n');
  };
  const r = await w.run();
  assert.deepEqual([r.Plain.waiting, r.Plain.state], [1, 'waiting']);
  assert.equal(w.cloud.requests.at(-1).status, 412);
  await w.run();
  w.both({ 'Plain/a.md': 'one\n2\nthree\n' });
});

test('edited on the phone while it is moved to the trash: it stays', async (t) => {
  const w = await synced(t, ten);
  w.drop('Plain/n1.md');
  w.during = ({ method }) => {
    if (method !== 'MOVE') return;
    w.during = null;
    w.phone.write('Plain/n1.md', 'changed');
  };
  await w.run();
  await w.run();
  w.both({ ...ten, 'Plain/n1.md': 'changed' });
});

test('the answer to an upload is lost: it is not sent twice, nor a conflict', async (t) => {
  const w = await synced(t, { 'Plain/a.md': 'a', 'Plain/z.md': 'z' });
  w.edit('Plain/a.md', 'a2');
  w.edit('Plain/new.md', 'n');
  let lost = 0;
  w.during = ({ method }) => (method === 'PUT' && lost++ < 1 ? 'lost' : undefined);
  await assert.rejects(w.run(), { code: 'offline' });
  await w.run();
  w.both({ 'Plain/a.md': 'a2', 'Plain/new.md': 'n', 'Plain/z.md': 'z' });
  assert.equal(w.writes().filter((r) => r.path.endsWith('a.md')).length, 1);
  await w.quiet();
});

test('the server does not tell the new version of a file: it is read again', async (t) => {
  const w = await synced(t, { 'Plain/a.md': 'a' });
  w.edit('Plain/a.md', 'a2');
  const s = w.sync();
  const put = s.remote.put.bind(s.remote);
  s.remote.put = async (...a) => {
    await put(...a);
    w.phone.write('Plain/a.md', 'a2 and more');
    return null;
  };
  await s.round();
  await w.run();
  w.both({ 'Plain/a.md': 'a2 and more' });
});

test('no connection, a refused password or a busy server stop the round, and lose nothing', async (t) => {
  const w = await synced(t, ten);
  w.edit('Plain/n1.md', 'x');
  for (const [what, code] of [['offline', 'offline'], [{ status: 401 }, 'denied'], [{ status: 429, headers: { 'Retry-After': '9' } }, 'busy']]) {
    w.during = ({ method }) => (method === 'PUT' ? what : undefined);
    await assert.rejects(w.run(), { code });
  }
  w.during = ({ method }) => (method === 'PUT' ? { status: 507 } : undefined);
  assert.deepEqual([(await w.run()).Plain].map((r) => [r.state, r.error]), [['error', 'full']]);
  w.during = null;
  await w.run();
  w.both({ ...ten, 'Plain/n1.md': 'x' });
});

test('names that are one on many computers are left alone, on either side', async (t) => {
  const w = await setup(t, { 'Plain/Note.md': '1', 'Plain/note.md': '2', 'Plain/Sub/a.md': 'a', 'Plain/sub/b.md': 'b', 'Plain/ok.md': 'ok', 'TWO/a.md': 'a', 'two/b.md': 'b' });
  const before = w.phone.notesNow();
  const r = await w.run();
  assert.deepEqual(w.here(), { 'Plain/ok.md': 'ok' });
  assert.equal(r.Plain.skipped.length, 2);
  assert.ok(Object.values(r).some((x) => x.hold === 'clash'));
  await w.run();
  assert.deepEqual(w.phone.notesNow(), before);
  // Another case on the two sides is still the same file and folder.
  w.cloud.move('Notes/Plain/ok.md', 'Notes/Plain/OK.md');
  await w.run();
  w.edit('Plain/ok.md', 'ok2');
  await w.run();
  assert.equal(w.phone.notesNow()['Plain/OK.md'], 'ok2');
});

test('names a computer cannot hold are listed, not touched', async (t) => {
  const files = { 'Plain/what: why?.md': 'x', 'Plain/con.md': 'x', 'Plain/dir./in.md': 'x', 'Plain/ok.md': 'x', 'odd|top/a.md': 'x' };
  const w = await setup(t, files);
  const r = await w.run();
  assert.deepEqual(r.Plain.skipped.sort(), ['con.md', 'dir.', 'what: why?.md']);
  assert.deepEqual([r.Plain.state, r['odd|top'].hold], ['ok', 'unusable']);
  assert.deepEqual(w.here(), { 'Plain/ok.md': 'x' });
  assert.deepEqual(w.phone.notesNow(), files);
});

test('hidden and temporary files are nobody’s notes', async (t) => {
  const w = await synced(t, { 'Plain/a.md': 'a' });
  w.cloud.put('Notes/Plain/.obsidian/app.json', '{}');
  w.edit('.obsidian/app.json', '{}');
  w.edit('Plain/~$a.md', 'lock');
  w.edit('Plain/b.md.tmp', 't');
  await w.quiet();
  assert.ok(!fs.existsSync(path.join(w.folder, 'Plain/.obsidian')));
});

test('a file still being written waits', async (t) => {
  const w = await synced(t, { 'Plain/a.md': 'a' });
  w.edit('Plain/a.md', 'half');
  assert.equal((await w.run({ settleMs: 60_000 })).Plain.waiting, 1);
  const at = path.join(w.folder, 'Plain/a.md');
  // File times are finer than the clock: just written, it can look newer than now.
  assert.equal((await w.run({ settleMs: 60_000, now: () => Math.floor(fs.statSync(at).mtimeMs) - 1 })).Plain.waiting, 1);
  assert.equal(w.phone.notesNow()['Plain/a.md'], 'a');
  await w.run();
  assert.equal(w.phone.notesNow()['Plain/a.md'], 'half');
});

test('an editor writes while a new version comes: the editor’s text stays', async (t) => {
  const w = await synced(t, { 'Plain/a.md': 'a\n' });
  w.phone.write('Plain/a.md', 'phone\n');
  const s = w.sync();
  const write = s.local.write.bind(s.local);
  s.local.write = (...a) => {
    s.local.write = write;
    w.edit('Plain/a.md', 'typed meanwhile\n');
    return write(...a);
  };
  await s.round();
  assert.equal(w.here()['Plain/a.md'], 'typed meanwhile\n');
  await w.run();
  assert.equal(Object.keys(w.here()).length, 2, 'then both are kept');
});

test('the folder LilyPad of someone else gets nothing', async (t) => {
  const w = await synced(t, ten);
  w.cloud.mkdirs('LilyPad');
  w.cloud.mark('LilyPad', { owner: 'mallory' });
  w.drop('Plain/n1.md');
  assert.equal((await w.run()).Plain.waiting, 1);
  assert.equal(w.writes().length, 0);
  assert.equal(w.phone.notesNow()['Plain/n1.md'], '1');
});

test('a note deleted twice within a second keeps its name in the trash, dated as the phone reads it', async (t) => {
  const w = await synced(t, ten);
  const now = () => new Date(2026, 11, 29, 22, 5, 7).getTime(); // local time
  for (const text of ['one', 'two', 'three']) {
    w.phone.write('Plain/a.md', text);
    await w.run({ now });
    w.drop('Plain/a.md');
    await w.run({ now });
  }
  const all = Object.entries(w.cloud.tree('LilyPad/trash')).map(([p, d]) => [p, d.toString()]);
  assert.deepEqual(all, [['20261229-220507/Notes/Plain/a.md', 'one'], ['20261229-220508/Notes/Plain/a.md', 'two'], ['20261229-220509/Notes/Plain/a.md', 'three']]);
});

test('what was remembered and cannot be read stops everything', async (t) => {
  const w = await synced(t, ten);
  const dir = path.join(w.root, 'state', 'folders');
  for (const n of fs.readdirSync(dir)) fs.writeFileSync(path.join(dir, n), '{');
  w.drop('Plain');
  await assert.rejects(w.run());
  assert.deepEqual(w.phone.notesNow(), ten);
});

test('a notes folder deep in the account', async (t) => {
  const w = await setup(t);
  w.phone.notes = 'Documents/My notes';
  w.phone.write('Plain/a.md', 'a');
  w.phone.write('Plain/b.md', 'b');
  const o = { notes: 'Documents/My notes' };
  await w.run(o);
  w.edit('Fresh/c.md', 'c');
  w.drop('Plain/a.md');
  await w.run(o);
  w.both({ 'Plain/b.md': 'b', 'Fresh/c.md': 'c' });
  assert.match(w.trash()[0], /^\d{8}-\d{6}\/Documents\/My notes\/Plain\/a\.md$/);
});
