// The real program against a Nextcloud in memory, with the test as the user and as the phone:
//   npm run test:e2e
// E2E_SHOT_DIR=<folder> also saves the pictures of the README. Only the system's own dialogs are replaced, and the
// browser: everything else is what the user gets. The program's folders are all temporary.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog, nativeTheme, safeStorage, shell } from 'electron';
// Before the program is ready, as in the program itself: it names the address of the read view.
import '../electron/reader.mjs';
import { fakeCloud } from 'pond-desktop/testing';
import { newPairing } from '../src/format.mjs';
import { notesWindow } from './e2e-notes.mjs';
import { Phone, phoneSays } from './phone.mjs';
import { readTree, watchSecrets } from './world.mjs';

const AUDIT = createRequire(import.meta.url)('./contrast-audit.cjs');
const lang = process.env.E2E_LANG ?? 'en-US';
const french = lang.startsWith('fr');
const shots = process.env.E2E_SHOT_DIR;
app.commandLine.appendSwitch('lang', lang);
if (process.platform === 'linux' && process.env.CI) {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('password-store', 'gnome-libsecret');
}

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'lilypad-notes-desktop-e2e-')));
const home = path.join(root, 'home');
const userData = path.join(root, 'userData');
fs.mkdirSync(home);
app.setPath('home', home);
app.setPath('userData', userData);
app.setName('LilyPad Bridge');
const { version } = createRequire(import.meta.url)('../package.json');
app.getVersion = () => version; // here it would be Electron's
nativeTheme.themeSource = 'light';
Object.assign(process.env, { APPDATA: path.join(root, 'appdata'), LOCALAPPDATA: path.join(root, 'local'), XDG_CONFIG_HOME: path.join(root, 'config') });

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
let window;
const js = (code) => window.webContents.executeJavaScript(code).catch((e) => { throw new Error(`${e.message}\n${code}`); });
async function until(what, told, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    try {
      if (await what()) return;
    } catch (e) {
      if (e instanceof assert.AssertionError) throw e;
    }
  }
  throw new Error(`not in time: ${told}\n${await js('document.body.innerText').catch(() => '')}`);
}
const text = () => js('document.body.innerText');
const shows = (what) => until(async () => (await text()).includes(what), what);
const click = async (label) => {
  await until(() => js(`[...document.querySelectorAll('button, summary')].some((b) => b.textContent === ${JSON.stringify(label)} && !b.disabled)`), `button ${label}`);
  await js(`[...document.querySelectorAll('button, summary')].find((b) => b.textContent === ${JSON.stringify(label)} && !b.disabled).click()`);
};
const type = (id, value) => js(`(() => { const e = document.getElementById('f-${id}'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input')); })()`);

async function look(name) {
  await sleep(300);
  assert.deepEqual(await js(AUDIT), [], `contrast: ${name}`);
  assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true, `too wide: ${name}`);
  if (!shots) return;
  // The folder of the test, as a user's would look.
  await js(`(() => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) walk.currentNode.data = walk.currentNode.data.replaceAll(${JSON.stringify(home)}, 'C:\\\\Users\\\\Alice').replace(/127\\.0\\.0\\.1:\\d+/, 'murena.io');
    if (!document.querySelector('.options:not([hidden]), .menu:not([hidden])')) document.activeElement?.blur();
  })()`);
  const tall = await js('document.documentElement.scrollHeight');
  const [w, h] = window.getContentSize();
  window.setContentSize(w, Math.min(Math.max(tall, 300), 1400));
  await sleep(400);
  fs.mkdirSync(shots, { recursive: true });
  fs.writeFileSync(path.join(shots, `${name}.png`), (await window.webContents.capturePage()).toPNG());
  window.setContentSize(w, h);
}

async function run() {
  await app.whenReady();
  const cloud = await fakeCloud();
  const phone = new Phone(cloud);
  const secrets = watchSecrets(cloud);
  let refuse = false;
  cloud.before = (r) => {
    secrets.check(r);
    return refuse ? { status: 401 } : undefined;
  };
  for (const [rel, body] of Object.entries({
    'Shopping.md': 'Milk\n', 'Garden/Tomatoes.md': '# Tomatoes\n\nSown in March.\n', 'Garden/Roses.md': 'Prune in winter.\n', 'Garden/Plans/Pond.md': 'Two lilies.\n',
    'Holidays/Packing.md': 'Tent\nMap\n', 'Holidays/Train.md': 'Track 4\n', 'Journal/Monday.md': 'A secret day.\n', 'Journal/Tuesday.md': 'Another secret day.\n',
  })) phone.write(rel, body);
  phone.lock('Journal');
  cloud.put('LilyPad/shares.json', JSON.stringify({ g: { folder: 'Holidays', notes: 'Notes', sid: 'x' } }));

  // The first bridge's files: its pairing is kept, its settings are not used.
  const old = path.join(home, 'Old copy');
  fs.mkdirSync(path.join(userData, 'bridge'), { recursive: true });
  fs.mkdirSync(path.join(old, 'Journal'), { recursive: true });
  fs.writeFileSync(path.join(old, 'Journal', 'Monday.md'), 'old copy');
  fs.writeFileSync(path.join(userData, 'bridge', 'settings.json'), JSON.stringify({ murena: path.join(home, 'Murena'), plain: old }));
  const first = newPairing('test');
  fs.writeFileSync(path.join(userData, 'bridge', 'pairing.sealed'), safeStorage.encryptString(JSON.stringify({ pairing: first, keys: null })));

  // The user: the browser and the system's dialogs.
  const asked = [];
  let answer = 0;
  let picked = null;
  shell.openExternal = async (address) => {
    asked.push(address);
    if (address === cloud.loginUrl) setTimeout(() => cloud.approve(), 1200);
  };
  dialog.showOpenDialog = async () => (picked ? { canceled: false, filePaths: [picked] } : { canceled: true, filePaths: [] });
  dialog.showMessageBox = async (_, o) => {
    asked.push(o.message);
    return { response: answer };
  };
  dialog.showErrorBox = (_, m) => { throw new Error(m); };

  await import('../electron/main.mjs');
  await until(() => BrowserWindow.getAllWindows().length, 'window');
  [window] = BrowserWindow.getAllWindows();
  const faults = [];
  const listen = () => window.webContents.on('console-message', (e) => { if (['warning', 'error'].includes(e.level)) faults.push(e.message); });
  listen();
  /** Closed as the user does, and opened again. */
  const again = async () => {
    const old = window;
    old.close();
    await until(() => old.isDestroyed(), 'closed');
    app.emit('second-instance', {}, [], '');
    await until(() => BrowserWindow.getAllWindows().length, 'window');
    [window] = BrowserWindow.getAllWindows();
    listen();
    await until(() => js('document.readyState === "complete" && !!document.getElementById("tab-notes")?.textContent && !document.getElementById("notes").hidden'), 'the notes');
  };

  // The page is shut in.
  const prefs = window.webContents.getLastWebPreferences();
  assert.deepEqual([prefs.contextIsolation, prefs.sandbox, prefs.nodeIntegration], [true, true, false]);
  const T = (await import('../electron/texts.mjs')).catalogues[french ? 'fr' : 'en'];
  await shows(T.signInTitle);
  assert.equal(await js('typeof require + typeof process'), 'undefinedundefined');
  await look('1-sign-in');

  // 1. Sign in, in the browser.
  await click(T.otherWay);
  await type('server', cloud.url);
  await click(T.signIn);
  await shows(T.signInWait);
  assert.equal(asked[0], cloud.loginUrl);
  // 2. The folder: one that a sync client has is refused.
  await shows(T.folderPick);
  assert.ok((await text()).includes(old), 'it says where the old copy is');
  await look('2-folder');
  picked = path.join(home, 'Murena', 'Notes');
  fs.mkdirSync(picked, { recursive: true });
  fs.writeFileSync(path.join(home, 'Murena', '.sync_0123456789ab.db'), '');
  await click(T.folderPick);
  await shows(T.refuseSynced);
  await click(T.folderUse);
  const folder = path.join(home, 'LilyPad Notes');
  await shows(T.phoneNeed);
  await until(() => Object.keys(readTree(folder)).length === 6, 'the notes that are not encrypted');
  assert.deepEqual(Object.keys(readTree(folder)).filter((n) => /Journal|lilypad$/.test(n)), []);
  await shows(T.shared);
  await shows(T.holdNoKey);

  // 3. The phone, with the pairing of the first bridge.
  await click(T.phonePair);
  await shows(T.phone1);
  await shows(T.phone1Older);
  const code = (await import('../src/format.mjs')).code(first);
  await shows(`${code.slice(0, 3)} ${code.slice(3)}`);
  assert.equal(await js('document.querySelector(".pair img").naturalWidth > 50'), true);
  await look('3-phone');
  cloud.put(`LilyPad/bridges/${first.id}.json`, phoneSays(first, { notes: 'Notes', folders: phone.keys() }));
  await until(() => readTree(folder)['Journal/Monday.md'] === 'A secret day.\n', 'the encrypted folder');
  await until(async () => !(await text()).includes(T.phoneWait), 'the QR code goes away');

  // Changes both ways, by themselves from here.
  fs.writeFileSync(path.join(folder, 'Journal', 'Monday.md'), 'A secret day, edited here.\n');
  fs.writeFileSync(path.join(folder, 'Garden', 'Beans.md'), 'New.\n');
  await until(() => phone.notesNow()['Journal/Monday.md'] === 'A secret day, edited here.\n' && phone.notesNow()['Garden/Beans.md'], 'changes from here');
  phone.write('Journal/Tuesday.md', 'Edited on the phone.\n');
  phone.write('Holidays/Train.md', 'Track 9\n');
  await until(async () => (await text()).includes(T.lastSync.split('{')[0]), 'last sync');
  await click(T.syncNow);
  await until(() => readTree(folder)['Journal/Tuesday.md'] === 'Edited on the phone.\n' && readTree(folder)['Holidays/Train.md'] === 'Track 9\n', 'changes from the phone');
  await until(async () => (await js('document.querySelectorAll(".state.ok").length')) === 4 && (await text()).includes(T.lastSync.split('{')[0]), 'all up to date');
  assert.equal(await js('document.querySelectorAll("#main .chip.locked").length + "," + document.querySelectorAll("#main .chip.shared").length'), '1,1');
  await look('4-notes');

  // Drawn in dark too.
  const dark = () => js('matchMedia("(prefers-color-scheme: dark)").matches');
  assert.equal(await dark(), false);
  nativeTheme.themeSource = 'dark';
  await until(dark, 'dark');
  await look('5-dark');
  nativeTheme.themeSource = 'light';
  await until(async () => !(await dark()), 'light');

  // The notes.
  await notesWindow({ folder, again, win: () => window, js, T, until, sleep, shows, click, look, asked, faults, phone, answers: (n) => { answer = n; } });
  await click(T.syncTab);
  fs.rmSync(path.join(folder, 'Holidays', 'Hostile.md'));
  const quiet = () => until(async () => (await js('document.getElementById("when").textContent')).startsWith(T.lastSync.split('{')[0]) && !(await text()).includes(T.restore), 'quiet');
  await until(() => !phone.notesNow()['Holidays/Hostile.md'], 'one deleted');
  await quiet();

  // A question, put back, then allowed.
  fs.rmSync(path.join(folder, 'Holidays'), { recursive: true });
  await shows(T.restore);
  assert.ok((await text()).includes(T.askShared));
  await look('6-question');
  await click(T.restore);
  await until(() => readTree(folder)['Holidays/Train.md'] === 'Track 9\n', 'put back');
  await quiet();
  fs.rmSync(path.join(folder, 'Holidays'), { recursive: true });
  await shows(T.restore);
  answer = 1; // cancel
  await click(T.allow);
  await sleep(1500);
  assert.equal(phone.notesNow()['Holidays/Train.md'], 'Track 9\n');
  answer = 0;
  await click(T.allow);
  await until(() => !phone.notesNow()['Holidays/Train.md'], 'moved to the trash');
  assert.ok(Object.keys(cloud.tree('LilyPad/trash')).some((p) => p.endsWith('Notes/Holidays/Train.md')));

  // Signed out by the account, and in again.
  refuse = true;
  await click(T.syncNow);
  await shows(T.stopDenied);
  refuse = false;
  await click(T.signInAgain);
  await until(async () => !(await text()).includes(T.stopDenied), 'signed in again');

  // The settings, drawn whole.
  await click(T.settings);
  await shows(T.removeText.slice(0, 0) + T.remove);
  await until(async () => !(await text()).includes(T.syncing), 'quiet');
  await look('7-settings');
  assert.equal(await js('document.getElementById("autostart").disabled'), true, 'not for a program that is not packaged');

  // What is kept here is sealed.
  for (const dir of ['sync', 'bridge']) {
    for (const [name, data] of Object.entries(readTree(path.join(userData, dir)))) assert.ok(!/app-password|"priv"|"key"/.test(data), `a secret in ${name}`);
  }
  assert.ok(fs.existsSync(path.join(userData, 'sync', 'account.sealed')));

  // Removing the local copy, to a trash of this test.
  const trashed = [];
  shell.trashItem = async (f) => { trashed.push(path.basename(f)); fs.rmSync(f, { recursive: true }); };
  const before = phone.notesNow();
  await click(T.remove);
  await shows(T.folderTitle);
  assert.deepEqual(trashed.sort(), ['Garden', 'Journal', 'Kitchen', 'Shopping.md']);
  assert.deepEqual(phone.notesNow(), before);
  await click(T.signOut);
  await shows(T.signInTitle);
  assert.equal(cloud.revoked, true);
  assert.equal(fs.readFileSync(path.join(old, 'Journal', 'Monday.md'), 'utf8'), 'old copy');
  assert.deepEqual(secrets.faults, []);
  assert.deepEqual(faults, []);
  await cloud.close();
}

let code = 0;
app.on('will-quit', () => { process.exitCode = code; });
run().then(() => console.log(`e2e: passed (${lang})`), async (e) => {
  console.error('e2e: failed', e);
  if (window && !window.isDestroyed()) fs.writeFileSync(path.join(os.tmpdir(), 'lilypad-notes-desktop-e2e-failed.png'), (await window.webContents.capturePage()).toPNG());
  code = 1;
}).finally(() => {
  setTimeout(() => {
    app.exit(code);
  }, 500);
});
process.on('exit', () => {
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // The system's temporary folder.
  }
});
