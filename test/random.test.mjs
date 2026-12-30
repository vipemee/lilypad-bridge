// Random work on both sides at once, cut anywhere: no text that was written is ever nowhere, both sides agree in the
// end, and nothing readable is sent to an encrypted folder (world.mjs checks that on every request).
// SEED=<n> runs one case again; ROUNDS=<n> runs more of them.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { Stopped } from '../src/sync.mjs';
import { readTree, setup } from './world.mjs';

const RELS = ['loose.md', 'Plain/a.md', 'Plain/b.md', 'Plain/sub/c.md', 'Private/a.md', 'Private/b.md', 'Private/sub/c.md', 'Private/new/d.png', 'Plain/e.png'];

async function oneCase(t, seed) {
  let x = seed * 7919 + 17;
  const random = (n) => {
    x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff;
    return (x >> 8) % n;
  };
  const w = await setup(t, { 'keep.md': 'k', 'Plain/keep.md': 'k', 'Private/keep.md': 'k', 'Plain/a.md': 'a\n', 'Private/a.md': 'b\n', 'Private/sub/c.md': 'c\n' });
  const keys = [];
  const remember = () => keys.push(...Object.values(w.phone.locked).map((l) => l.key));
  const opened = (d) => {
    for (const raw of keys) {
      try {
        return raw.open(d).toString();
      } catch {
        // Another key.
      }
    }
    return d.toString();
  };
  let n = 0;
  const text = () => `text ${seed}-${n++}.\n`;
  let running = null; // the phone encrypting or decrypting
  const phoneWorks = () => {
    if (running) {
      if (running.next().done) running = null;
    } else if (random(3) === 0) {
      running = w.phone.locked.Private ? w.phone.unlocking('Private') : w.phone.locking('Private');
      running.next();
    } else {
      const rel = RELS[random(RELS.length)];
      if (random(4)) w.phone.write(rel, text());
      else w.phone.remove(rel);
    }
    remember();
  };
  const settle = async (s) => {
    for (const r of s.results) if (r.question) random(2) ? s.allow(r.id) : s.restore(r.id);
    await s.round();
  };

  await w.run();
  for (let step = 0; step < 10; step++) {
    for (let k = 0; k <= random(4); k++) {
      if (random(2)) phoneWorks();
      else if (random(4)) w.edit(RELS[random(RELS.length)], text());
      else w.drop(RELS[random(RELS.length)]);
    }
    const before = [...Object.values(w.cloud.tree('Notes')).map(opened).filter((d) => d.startsWith('text')), ...Object.values(w.here())];

    // Everything the network and a program being stopped can do to a round.
    const s = w.sync();
    let requests = 0;
    let dead = false;
    const at = random(25);
    const what = [null, 'offline', 'lost', 'cut', { status: 500 }, { status: 423 }, 'phone', 'phone'][random(8)];
    w.during = () => {
      if (dead) return 'offline';
      if (what === 'phone') {
        if (requests++ >= at && random(3) === 0) phoneWorks();
      } else if (what && requests++ === at) return what;
    };
    if (random(3) === 0) {
      let left = random(12);
      const stop = (o, name) => {
        const f = o[name];
        o[name] = (...a) => {
          if (dead || left-- === 0) dead = true;
          if (dead) throw Object.assign(new Error('stopped'), { code: 'offline' });
          return f.apply(o, a);
        };
      };
      for (const name of ['remember', 'forget', 'save']) stop(s, name);
      for (const name of ['write', 'remove', 'keep']) stop(s.local, name);
    }
    try {
      await s.round();
      if (random(2)) await settle(s);
    } catch (e) {
      if (!e.code || e instanceof Stopped) throw e;
    }
    w.during = null;
    if (step % 3 !== 2) continue;

    // Then left in peace: both sides agree, and every text is somewhere.
    if (running) [...running];
    running = null;
    if (w.phone.locked.Private) [...w.phone.encryptStrays('Private')];
    const calm = w.sync();
    for (let i = 0; i < 5; i++) await settle(calm);
    const there = Object.fromEntries(Object.entries(w.phone.notesNow()).filter(([p]) => !p.endsWith('.lilypad')));
    assert.deepEqual(w.here(), there, `seed ${seed} step ${step}: ${JSON.stringify(calm.results.map((r) => [r.name, r.state, r.hold, r.waiting]))}`);
    const kept = [...Object.values(there), ...Object.values(w.cloud.tree('LilyPad')).map(opened), ...Object.values(w.cloud.tree('Notes')).map(opened),
      ...Object.values(readTree(path.join(w.root, 'state', 'removed'))), ...w.phone.previous];
    for (const one of before) assert.ok(kept.some((k) => k.includes(one)), `lost, seed ${seed} step ${step}: ${one}`);
  }
}

const seeds = process.env.SEED ? [Number(process.env.SEED)] : Array.from({ length: Number(process.env.ROUNDS ?? 40) }, (_, i) => i + 1);
test('nothing is lost nor readable on the account, whatever happens', async (t) => {
  for (const seed of seeds) await t.test(`case ${seed}`, (u) => oneCase(u, seed));
});
