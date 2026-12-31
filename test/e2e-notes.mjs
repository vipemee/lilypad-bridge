// The notes window, in the running program of e2e.mjs: read, search, write, new, move, delete, recipes. The notes are
// files of the test, written as another editor or the sync would.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { clipboard, nativeTheme, shell } from 'electron';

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

export async function notesWindow({ folder, window, js, T, until, sleep, shows, click, look, asked, answers, faults }) {
  const requested = []; // nothing is to be asked from the web: this takes the place of the program's own refusal, the policies must do
  const file = (rel) => path.join(folder, ...rel.split('/'));
  const read = (rel) => (fs.existsSync(file(rel)) ? fs.readFileSync(file(rel), 'utf8') : null);
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(file(rel)), { recursive: true });
    fs.writeFileSync(file(rel), text);
  };
  const s = JSON.stringify;
  const q = (code) => js(`(() => { const one = (x) => document.querySelector(x); const all = (x) => [...document.querySelectorAll(x)]; return ${code}; })()`);
  window.webContents.session.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (d, done) => { requested.push(d.url); done({ cancel: true }); });
  const press = (key, more = {}) => js(`document.dispatchEvent(new KeyboardEvent('keydown', ${s({ key, bubbles: true, cancelable: true, ...more })}))`);
  const put = (selector, value) => q(`(() => { const e = one(${s(selector)}); e.value = ${s(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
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
  const frame = (code) => window.webContents.mainFrame.frames[0].executeJavaScript(`(() => { const one = (x) => document.querySelector(x); const all = (x) => [...document.querySelectorAll(x)]; return ${code}; })()`);
  const seen = (text) => until(async () => (await frame('document.body.innerText')).includes(text), `read: ${text}`);
  const editor = (code) => q(`(() => { const e = one('#editor').shadowRoot.querySelector('.cm-content'); return ${code}; })()`);
  const typed = async (text) => {
    await editor('e.focus()');
    await window.webContents.insertText(text);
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
  fs.copyFileSync(path.join(import.meta.dirname, '../electron/icon.png'), file('Garden/resources/frog.png'));
  write('Holidays/Hostile.md', HOSTILE);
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
  write('Garden/Roses.md', 'Prune in spring.\n');
  await seen('Prune in spring.');

  // ── a note that means harm ──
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
  return { write, read, card, seen, frame, q, press, put, titles, folders, openFolder, act, more, submit, typed, said, shot, editor, file };
}
