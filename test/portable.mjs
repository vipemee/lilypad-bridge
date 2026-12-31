// The built program, started as a user would, against a Nextcloud in memory:
//   node test/portable.mjs release/<file>
// It has its own folders, all temporary. Nothing of it is set in the system: "Start with the computer" is only read.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeCloud } from 'pond-desktop/testing';
import { Phone } from './phone.mjs';
import { readTree } from './world.mjs';

const { version } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8'));
const file = path.resolve(process.argv[2]);
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'lilypad-notes-desktop-built-')));
const [folder, userData, appdata] = ['notes', 'userData', 'appdata'].map((n) => path.join(root, n));
for (const d of [folder, appdata, path.join(userData, 'sync')]) fs.mkdirSync(d, { recursive: true });
// The folder is given so, as the system's dialog cannot be answered from here.
fs.writeFileSync(path.join(userData, 'sync', 'settings.json'), JSON.stringify({ folder }));
const port = 20_000 + Math.floor(Math.random() * 20_000);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(what, told, ms = 120_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) {
    const got = await Promise.resolve().then(what).catch(() => null);
    if (got) return got;
  }
  throw new Error(`not in time: ${told}`);
}

const cloud = await fakeCloud();
const phone = new Phone(cloud);
phone.write('Garden/Roses.md', '# Roses\n\nPrune in winter.\n');
phone.write('Journal/Monday.md', 'A secret day.\n');
phone.lock('Journal');

const args = [`--user-data-dir=${userData}`, `--remote-debugging-port=${port}`, '--lang=en-US'];
// Not --no-sandbox: the AppImage has to see by itself whether the system allows it, as it does for a user.
if (process.platform === 'linux') args.push('--password-store=gnome-libsecret');
const program = spawn(file, args, { stdio: 'inherit', env: { ...process.env, APPDATA: appdata, LOCALAPPDATA: appdata, XDG_CONFIG_HOME: path.join(root, 'config') } });
let failed = null;
let quit = () => program.kill();
let seen = async () => 'no window';
try {
  const page = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((p) => p.type === 'page' && p.url.endsWith('index.html')), 'the window');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, no) => { socket.onopen = r; socket.onerror = no; });
  let n = 0;
  const js = (expression) => new Promise((resolve, no) => {
    const id = ++n;
    const on = (e) => {
      const m = JSON.parse(e.data);
      if (m.id !== id) return;
      socket.removeEventListener('message', on);
      if (!m.result || m.result.exceptionDetails) no(new Error(JSON.stringify(m.error ?? m.result.exceptionDetails)));
      else resolve(m.result.result.value);
    };
    socket.addEventListener('message', on);
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  // The portable .exe starts the program and waits for it: only the program itself can end both.
  quit = () => { js('window.bridge.quit()').catch(() => {}); };
  seen = () => Promise.race([sleep(10_000).then(() => 'no answer'), js(`(async () => {
    const soon = (p) => Promise.race([p, new Promise((r) => { setTimeout(r, 3000, 'no answer'); })]).catch(String);
    return JSON.stringify({ url: location.href, ready: document.readyState, text: document.body?.innerText, bridge: typeof window.bridge, texts: typeof (await soon(window.bridge?.texts())), state: await soon(window.bridge?.state()) });
  })()`)]);
  await until(() => js('document.body.innerText.includes("Sign in with the browser")'), 'the first page');
  let state = await js('window.bridge.state()');
  assert.equal(state.version, version);
  assert.deepEqual(state.autostart, { possible: true, on: false });
  assert.equal(await js(`window.bridge.signInWith(${JSON.stringify({ server: cloud.url, login: cloud.account.login, password: cloud.account.password })}).then((r) => r.error ?? null)`), null);
  state = await js('window.bridge.state()');
  assert.equal(state.folder, folder);
  await until(() => readTree(folder)['Garden/Roses.md'] === '# Roses\n\nPrune in winter.\n', 'the notes');
  fs.writeFileSync(path.join(folder, 'Garden', 'Beans.md'), 'New.\n');
  await until(() => phone.notesNow()['Garden/Beans.md'] === 'New.\n', 'a change from here');
  assert.deepEqual(Object.keys(readTree(folder)).sort(), ['Garden/Beans.md', 'Garden/Roses.md']);
  assert.ok(fs.existsSync(path.join(userData, 'sync', 'account.sealed')));
  // The notes window, with the libraries that are in the file: the outline comes from the read view.
  await js('document.getElementById("tab-notes").click()');
  await until(() => js('(() => { const c = [...document.querySelectorAll(".note-card")].find((b) => b.dataset.rel === "Garden/Roses.md"); c?.click(); return !!c; })()'), 'the list');
  await until(() => js('(() => { const b = document.querySelector(".note-bar [aria-label=Outline]"); if (document.querySelector(".note-bar .menu .h1")?.textContent === "Roses") return true; if (b.getAttribute("aria-expanded") === "false") b.click(); return false; })()'), 'the read view', 30_000);
  await js('document.getElementById("mode").click()');
  await until(() => js('document.getElementById("editor").shadowRoot?.querySelector(".cm-content")?.innerText.includes("Prune in winter.")'), 'the editor', 30_000);
  quit();
  await until(() => program.exitCode !== null, 'the end', 30_000);
  console.log(`built program: works (${path.basename(file)})`);
} catch (e) {
  failed = e;
  console.error('built program: failed', e, '\nseen:', await seen().catch(String));
  quit();
}
await cloud.close();
await sleep(1000);
try {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
} catch {
  // The system's temporary folder.
}
process.exit(failed ? 1 : 0);
