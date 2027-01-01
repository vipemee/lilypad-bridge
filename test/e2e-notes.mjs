// The notes window, in the running program of e2e.mjs: read, search, write, new, move, delete, recipes. The notes are
// files of the test, written as another editor or the sync would.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { clipboard, nativeImage, nativeTheme, shell } from 'electron';

const PLAN = `---
created: 2025-03-09
---
# Planting plan

The pond gets **water lilies** and a few reeds. See [the roses](Roses.md), [[Shopping]] and [a page](https://example.org/lilies?a=1).

![a frog](resources/frog.png)
![from the web](https://example.org/remote.png)

## Tasks

- [x] Measure the pond
- [ ] Order the liner

## Soil and water

| Plant | Depth (cm) |
|-------|-----------:|
| Lily  | 60         |
| Reed  | 10         |

Volume: $V = \\pi r^2 h$.

\`\`\`mermaid
graph LR
  A[Dig] --> B[Line] --> C[Fill]
\`\`\`
`;
// As a member of a shared folder could write it.
const HOSTILE = `# Hostile

<script>document.title='pwned'</script>
<img src=x onerror="document.title='pwned'">
<iframe src="https://example.org/frame"></iframe>

[js](javascript:alert(1)) [file](file:///C:/Windows/win.ini) [out](../../userData/sync/settings.json) [tick](lilypad-reader://notes/tick?k=guess&l=9&c=1)
![remote](http://example.org/track.gif) ![proto](//example.org/track2.gif) ![up](../../userData/secret.png)

- [ ] a box

$\\href{javascript:alert(4)}{x}$

\`\`\`mermaid
%%{init: {"securityLevel": "loose", "themeCSS": "svg { background: url(https://example.org/css.png) }"}}%%
graph LR
  A["<img src=https://example.org/label.png onerror=document.title='pwned'>"] --> B[b]
  click A "javascript:alert(5)"
\`\`\`
`;

export async function notesWindow({ folder, win, again, js, T, until, sleep, shows, click, look, asked, answers, faults, phone }) {
  const requested = []; // nothing is to be asked from the web: this takes the place of the program's own refusal, the policies must do
  const file = (rel) => path.join(folder, ...rel.split('/'));
  const read = (rel) => (fs.existsSync(file(rel)) ? fs.readFileSync(file(rel), 'utf8') : null);
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(file(rel)), { recursive: true });
    fs.writeFileSync(file(rel), text);
  };
  const s = JSON.stringify;
  const q = (code) => js(`(() => { const one = (x) => document.querySelector(x); const all = (x) => [...document.querySelectorAll(x)]; return ${code}; })()`);
  win().webContents.session.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (d, done) => { requested.push(d.url); done({ cancel: true }); });
  const press = (key, more = {}) => js(`document.dispatchEvent(new KeyboardEvent('keydown', ${s({ key, bubbles: true, cancelable: true, ...more })}))`);
  const put = (selector, value) => q(`(() => { const e = one(${s(selector)}); e.value = ${s(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const text = (selector) => q(`one(${s(selector)}).textContent`);
  const titles = () => q('all(".note-card .name").map((e) => e.textContent)');
  const folders = () => q('all(".folder-row .name").map((e) => e.textContent)');
  const openFolder = (name) => q(`all('.folder-row').find((b) => b.querySelector('.name').textContent === ${s(name)}).click()`);
  const card = async (name) => {
    await until(async () => (await titles()).includes(name), `card ${name}`);
    await q(`all('.note-card').find((b) => b.querySelector('.name').textContent === ${s(name)}).click()`);
    await until(async () => (await q('one(".note-bar h2").textContent')) === name, `open ${name}`);
  };
  const act = async (opener, name) => { // an item of a menu
    await q(`one(${s(opener)}).click()`);
    await until(() => q(`all('.menu:not([hidden]) button').some((b) => b.textContent === ${s(name)})`), `menu ${name}`);
    await q(`all('.menu:not([hidden]) button').find((b) => b.textContent === ${s(name)}).click()`);
  };
  const more = (name) => act(`.note-bar [aria-label=${s(T.menu)}]`, name);
  const submit = async () => {
    await until(() => q('!!one("dialog[open] button.main")'), 'dialog');
    await q('one("dialog[open] button.main").click()');
  };
  // The frame of the read view: its page cannot be reached from the window's.
  const frame = (code) => win().webContents.mainFrame.frames[0].executeJavaScript(`(() => { const one = (x) => document.querySelector(x); const all = (x) => [...document.querySelectorAll(x)]; return ${code}; })()`);
  const seen = (text) => until(async () => (await frame('document.body?.innerText ?? ""')).includes(text), `read: ${text}`);
  const editor = (code) => q(`(() => { const e = one('#editor').shadowRoot.querySelector('.cm-content'); return ${code}; })()`);
  const typed = async (text) => {
    await editor('e.focus()');
    await win().webContents.insertText(text);
  };
  const said = (text) => until(async () => (await q('one("#said").textContent')) === text, `said: ${text}`);
  const shot = async (name) => {
    await look(name);
    nativeTheme.themeSource = 'dark';
    await until(() => js('matchMedia("(prefers-color-scheme: dark)").matches'), 'dark');
    await sleep(700);
    await look(`${name}-dark`);
    nativeTheme.themeSource = 'light';
    await sleep(500);
  };

  // ── list and search ──
  write('Garden/Planting plan.md', PLAN);
  fs.mkdirSync(file('Garden/resources'), { recursive: true });
  fs.writeFileSync(file('Garden/resources/frog.png'), nativeImage.createFromPath(path.join(import.meta.dirname, '../electron/icon.png')).resize({ width: 96 }).toPNG());
  write('.obsidian/app.md', 'not a note');
  await click(T.notesTab);
  await until(async () => (await titles()).includes('Planting plan'), 'the list');
  assert.ok(!(await titles()).includes('app'));
  assert.deepEqual(await folders(), [T.allNotes, T.loose, 'Garden', 'Plans', 'Holidays', 'Journal']);
  assert.equal(await q('all(".folder-list .chip.locked").length + "," + all(".folder-list .chip.shared").length'), '1,1');
  await openFolder('Journal');
  await until(async () => (await titles()).length === 2, 'the encrypted folder');
  await openFolder(T.allNotes);
  await put('#f-search', 'tomatos'); // one letter missing
  await until(async () => (await titles())[0] === 'Tomatoes' && (await titles()).length === 1, 'search');
  await put('#f-search', '');
  await until(async () => (await titles()).length > 5, 'all again');

  // ── read ──
  await card('Planting plan');
  await seen('water lilies');
  await until(() => frame('!!one(".katex") && !!one("svg") && one("img")?.naturalWidth > 10'), 'math, diagram and picture');
  assert.ok(!(await frame('document.body.innerText')).includes('created:'));
  await shot('8-read');
  // The frame has nothing of the program, and no origin.
  assert.equal(await frame('typeof bridge + typeof require + self.origin'), 'undefinedundefinednull');
  await assert.rejects(frame('parent.document.title'));
  assert.equal(await js('typeof document.getElementById("reader").contentDocument + document.getElementById("reader").contentDocument'), 'objectnull');
  // A box is ticked in the file.
  await frame('all("input[type=checkbox]")[1].click()');
  await until(() => read('Garden/Planting plan.md').includes('- [x] Order the liner'), 'ticked');
  assert.equal(read('Garden/Planting plan.md'), PLAN.replace('- [ ]', '- [x]'), 'and nothing else');
  // Find in the note, by the keyboard.
  await press('f', { ctrlKey: true });
  await put('#f-find', 'pond');
  await until(async () => /1\D+2/.test(await q('one("#find-at").textContent')), 'found twice');
  await press('Escape');
  // A web link asks, and opens in the browser.
  asked.length = 0;
  answers(1);
  await frame('all("a").find((a) => a.textContent === "a page").click()');
  await until(() => asked.includes(T.openLink), 'asks for the link');
  assert.equal(asked.length, 1, 'not opened');
  answers(0);
  await frame('all("a").find((a) => a.textContent === "a page").click()');
  await until(() => asked.includes('https://example.org/lilies?a=1'), 'opened in the browser');
  await frame('all("a").find((a) => a.textContent === "the roses").click()');
  await seen('Prune in winter.');
  // Changed by the sync or another program while it is shown.
  write('Garden/Roses.md', 'Prune in spring.\n\nRed ones.\n\nWhite ones.\n');
  await seen('Prune in spring.');

  // ── a note that means harm ──
  write('Holidays/Hostile.md', HOSTILE);
  await card('Hostile');
  await seen('a box');
  asked.length = 0;
  for (const [name, answer] of [['js', T.linkRefused], ['file', T.linkRefused], ['out', `${T.missingFile}: ../../userData/sync/settings.json`]]) {
    if (!(await frame(`all("a").some((a) => a.textContent === ${s(name)})`))) continue; // not even a link
    await js('document.getElementById("said").textContent = ""');
    await frame(`all("a").find((a) => a.textContent === ${s(name)}).click()`);
    await said(answer);
  }
  if (await frame('all("a").some((a) => a.textContent === "tick")')) await frame('all("a").find((a) => a.textContent === "tick").click()');
  await frame('(() => { location.href = "/tick?k=guess&l=9&c=1"; })()');
  await sleep(500);
  assert.equal(read('Holidays/Hostile.md'), HOSTILE);
  assert.deepEqual(asked, []);
  assert.equal(await frame('all("#note script, #note iframe").length'), 0);
  assert.equal(await frame('all("#note img").filter((i) => i.naturalWidth).length'), 0, 'no picture of the web, nor from outside the folder');
  assert.ok(!`${await frame('document.title')}${await js('document.title')}`.includes('pwned'));

  assert.deepEqual(requested, []);
  // What was tried was refused by the policy, and this was said.
  assert.deepEqual(faults.splice(0).filter((f) => !/violates the following Content Security Policy|^Uncaught SecurityError: .*sandboxed/s.test(f)), []);

  // ── write ──
  const edits = async (name) => {
    await card(name);
    await press('e', { ctrlKey: true });
    await until(() => q('!one("#editor").hidden && !!one("#editor").shadowRoot?.querySelector(".cm-content")'), 'the editor');
  };
  await edits('Roses');
  await typed('Water them.\n');
  await until(() => read('Garden/Roses.md') === 'Water them.\nPrune in spring.\n\nRed ones.\n\nWhite ones.\n', 'saved by itself');
  await until(async () => (await text('#saved')) === T.saved, 'and said');
  // Another program changes another line, while this one is written.
  await typed('Often. ');
  write('Garden/Roses.md', 'Water them.\nPrune in spring.\n\nRed ones.\n\nWhite ones.\nBut not much.\n');
  await until(() => read('Garden/Roses.md') === 'Water them.\nOften. Prune in spring.\n\nRed ones.\n\nWhite ones.\nBut not much.\n', 'both are in the file');
  await until(async () => (await editor('e.innerText')).includes('But not much.'), 'and here');
  // The same line: both texts are kept.
  await typed('Mine. ');
  write('Garden/Roses.md', 'Water them.\nTheirs.\n\nRed ones.\n\nWhite ones.\nBut not much.\n');
  const copies = () => fs.readdirSync(file('Garden')).filter((n) => /^Roses \(conflict/.test(n));
  await until(() => copies().length === 1 && /Mine\. /.test(read('Garden/Roses.md')), 'a copy of the other text');
  assert.match(read(`Garden/${copies()[0]}`), /^Theirs\.$/m);
  assert.doesNotMatch(read('Garden/Roses.md'), /Theirs/);
  fs.rmSync(file(`Garden/${copies()[0]}`));
  // The buttons.
  await q(`one('#notes .tools [aria-label=${s(T.toolHeading)}]').click()`);
  await until(() => /^# /m.test(read('Garden/Roses.md')), 'a heading');
  await q(`one('#notes .tools [aria-label=${s(T.undo)}]').click()`);
  await until(() => !/^# /m.test(read('Garden/Roses.md')), 'undone');
  // Renamed, then deleted, by another program.
  fs.renameSync(file('Garden/Roses.md'), file('Garden/Old roses.md'));
  await until(async () => (await text('.note-bar h2')) === 'Old roses', 'followed');
  await press('e', { ctrlKey: true });
  await seen('Water them.');
  const kept = read('Garden/Old roses.md');
  fs.rmSync(file('Garden/Old roses.md'));
  await shows(T.noteGone);
  await click(T.putBack);
  await until(() => read('Garden/Old roses.md') === kept, 'put back');
  await edits('Planting plan');
  await shot('9-edit');
  // What was typed just before the window closed.
  await typed('Typed last. ');
  await again();
  assert.ok(read('Garden/Planting plan.md').includes('Typed last. '), 'saved on closing');
  await until(async () => (await titles()).includes('Planting plan'), 'the notes first');

  // ── new, rename, move, delete ──
  await openFolder('Garden');
  await press('n', { ctrlKey: true });
  await put('#f-name', 'Fern');
  await submit();
  await until(async () => (await text('.note-bar h2')) === 'Fern' && !(await q('one("#editor").hidden')), 'a new note is written at once');
  await typed('Likes [shade](Tomatoes.md).');
  await press('F2');
  await put('#f-name', 'Tall fern');
  await submit();
  await until(() => read('Garden/Tall fern.md') === 'Likes [shade](Tomatoes.md).' && read('Garden/Fern.md') === null, 'renamed');
  await until(async () => (await text('.note-bar h2')) === 'Tall fern', 'its new name');
  // Into a shared folder: asked first.
  asked.length = 0;
  answers(1);
  await more(T.moveTo);
  await until(() => q('!!one("#f-folder")'), 'where to');
  await shot('10-move');
  await put('#f-folder', 'Holidays');
  await submit();
  await until(() => asked.length === 1, 'asked');
  assert.equal(asked[0], T.moveTitle.replace('{name}', 'Tall fern'));
  assert.ok(read('Garden/Tall fern.md'));
  answers(0);
  await more(T.moveTo);
  await put('#f-folder', 'Holidays');
  await submit();
  await until(() => read('Holidays/Tall fern.md') === 'Likes [shade](../Garden/Tomatoes.md).', 'moved, and its link follows');
  const real = shell.trashItem;
  const trashed = [];
  shell.trashItem = async (f) => { trashed.push(path.basename(f)); fs.rmSync(f, { recursive: true }); };
  answers(1);
  await more(T.delete);
  await until(() => asked.includes(T.deleteNote.replace('{name}', 'Tall fern')), 'asked to delete');
  await sleep(300);
  assert.deepEqual(trashed, []);
  answers(0);
  await more(T.delete);
  await until(() => trashed.length === 1 && read('Holidays/Tall fern.md') === null, 'in the trash');
  await until(() => q('one(".note-bar").hidden'), 'closed');
  // Folders. An encrypted one keeps its name.
  await act('.side > .menu-box > button', T.addFolder);
  await put('#f-name', 'Seeds');
  await submit();
  await until(async () => (await folders()).includes('Seeds'), 'a new folder');
  const ofFolder = (name) => act('.list-head .menu-box > button', name);
  await until(async () => (await text('.list-head h2')) === 'Seeds', 'shown');
  await ofFolder(T.rename);
  await put('#f-name', 'Seed box');
  await submit();
  await until(async () => (await folders()).includes('Seed box'), 'renamed');
  await until(async () => (await text('.list-head h2')) === 'Seed box', 'shown');
  await ofFolder(T.delete);
  await until(() => trashed.includes('Seed box'), 'deleted');
  await until(async () => (await text('.list-head h2')) === T.allNotes, 'all notes again');
  shell.trashItem = real;
  await openFolder('Journal');
  await until(async () => (await text('.list-head h2')) === 'Journal', 'shown');
  await ofFolder(T.rename);
  await put('#f-name', 'Diary');
  await submit();
  await said(T.cannotEncrypted);
  assert.ok(fs.existsSync(file('Journal')));

  // ── recipes ──
  write('Kitchen/Pancakes.md', `# Pancakes\n\n## ${T.ingredients}\n\n- flour × 250 g\n- milk × 50 cl\n- eggs × 3\n\n## ${T.recipe}\n\nMix.\n`);
  await until(async () => (await folders()).includes('Kitchen'), 'the kitchen');
  await openFolder('Kitchen');
  await act('.side > .menu-box > button', T.recipe);
  await put('#f-name', 'Flat bread');
  await submit();
  await until(() => q('!!one(".ingredient input")'), 'the ingredients');
  assert.equal(await q('document.activeElement.id'), 'f-people', 'for how many comes first');
  await put('#f-people', '0');
  await click(T.tourNext);
  assert.equal(await q('!!one("#f-steps")'), false, 'nobody is no number of people');
  await put('#f-people', '4');
  const inputs = (n, i) => `.ingredient:nth-child(${n}) .combo:nth-child(${i}) input`;
  await q(`one('${inputs(1, 1)}').focus()`);
  await win().webContents.insertText('fl');
  await until(() => q('!!one(".options:not([hidden]) > div")'), 'proposed');
  await shot('11-recipe');
  const key = (k) => q(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', ${s({ key: k, bubbles: true, cancelable: true })}))`);
  await key('ArrowDown');
  await key('Enter');
  assert.equal(await q(`one('${inputs(1, 1)}').value`), 'flour');
  await until(async () => (await q('one(".options:not([hidden]) > div")?.textContent')) === '250 g', 'its quantity');
  await key('ArrowDown');
  await key('Enter');
  await until(() => q('document.querySelectorAll(".ingredient").length === 2'), 'the next one');
  await win().webContents.insertText('salt');
  // Not finished: it is there again after closing.
  await again();
  await click(T.goOn);
  assert.equal(await q(`one('${inputs(2, 1)}').value`), 'salt');
  assert.equal(await q('one("#f-people").value'), '4');
  await click(T.tourNext);
  await put('#f-steps', 'Knead, rest, bake.');
  await shot('12-recipe-steps');
  await q('one("#recipe-save").click()');
  await seen('Knead, rest, bake.');
  assert.match(read('Kitchen/Flat bread.md'), new RegExp(`^## 🛒 ${T.ingredients}\\n\\n👥 \\*\\*${T.forPeople.replace('{count}', '4')}\\*\\*\\n\\n- flour : 250 g\\n- salt\\n\\n## 🍳 ${T.recipe}\\n\\nKnead, rest, bake\\.`, 'mu'));
  const { writeText } = clipboard;
  let copied = null;
  clipboard.writeText = (said_) => { copied = said_; };
  await more(T.sendIngredients);
  await until(() => q('!!one("dialog .ticks input")'), 'the ingredients to send');
  await shot('13-send');
  await q('one("dialog .ticks input").click()');
  await submit();
  await said(T.copied);
  assert.equal(copied, '- salt');
  clipboard.writeText = writeText;
  // Not offered for a note that is no recipe.
  await openFolder(T.allNotes);
  await card('Tomatoes');
  await q(`one('.note-bar [aria-label=${s(T.menu)}]').click()`);
  await until(() => q('!!one(".menu:not([hidden]) button")'), 'the menu');
  assert.ok(!(await q('all(".menu:not([hidden]) button").map((b) => b.textContent)')).includes(T.sendIngredients));
  await press('Escape');

  // A narrow window shows the list, or the note.
  const [w, h] = win().getSize();
  win().setSize(480, h);
  await sleep(400);
  await shot('14-narrow-note');
  await q('one("#back").click()');
  await until(() => q('one(".note-bar").hidden'), 'the list');
  await shot('15-narrow-list');
  win().setSize(w, h);

  // All of it went to the account, with the sync that was there.
  const both = () => ['Kitchen/Flat bread.md', 'Garden/Old roses.md', 'Garden/Planting plan.md'].map((n) => [phone.notesNow()[n], read(n)]);
  await until(() => both().every(([there, here]) => there === here), 'on the phone', 40_000).catch(() => assert.fail(s(both())));
}
