// LilyPad Notes Desktop: the window and the tray icon around src/bridge.mjs, where all the work is done.
import { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLoopback } from 'pond-desktop/dav';
import { qrDataUrl } from 'pond-desktop/qr';
import { hasKeychain, secretFile } from 'pond-desktop/secrets';
import { onlyOne, openInBrowser, pageCalls, pageOf, secureWindow, startWithComputer } from 'pond-desktop/shell';
import { createTexts } from 'pond-desktop/texts';
import { Bridge, SERVER } from '../src/bridge.mjs';
import { notesWindow } from './notes-main.mjs';
import { catalogues } from './texts.mjs';

const RELEASES = 'https://github.com/vipemee/lilypad-notes-desktop/releases';
const HIDDEN = '--hidden'; // started with the computer: only the tray icon
const here = path.dirname(fileURLToPath(import.meta.url));
const page = path.join(here, 'index.html');
const isPage = pageOf(page);
const icon = path.join(here, 'icon.png');

const words = createTexts(catalogues);
const { t } = words;
// On Windows the name is the key of the entry: another one would leave the entry made when this was LilyPad Bridge.
const autostart = startWithComputer({ app, name: process.platform === 'win32' ? 'LilyPad Bridge' : 'LilyPad Notes Desktop', id: 'io.github.vipemee.lilypad.bridge', args: [HIDDEN] });
let window = null;
let tray = null; // kept, else it goes with the garbage
let bridge = null;
let notes = null; // the notes window, see notes-main.mjs
let flushing = null; // the page saves what is being written, before the window closes: { answer, wait, done }

function open() {
  if (!bridge) return;
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  window = secureWindow({ BrowserWindow }, {
    isPage,
    network: (address) => !/^(https?|wss?|ftp):/i.test(address), // nothing in the window comes from the network
    options: { width: 1140, height: 800, minWidth: 420, minHeight: 480, title: 'LilyPad Notes Desktop', icon, show: false, webPreferences: { preload: path.join(here, 'preload.cjs'), spellcheck: false } }, // its dictionaries would be downloaded
  });
  window.once('ready-to-show', () => window?.show());
  notes.keep(window);
  window.on('focus', () => tell());
  window.on('query-session-end', () => window?.webContents.send('flush')); // Windows is shutting down
  window.on('close', (event) => {
    if (flushing?.done) return;
    event.preventDefault();
    flush().then(() => window?.destroy());
  });
  window.on('closed', () => {
    window = null;
    flushing = null;
    bridge.hurry(false);
    notes.use(null);
  });
  notes.use(bridge.settings.folder);
  window.loadFile(page);
}

/** The page saves what is being written; not waited for longer than that when it no longer answers. */
function flush() {
  if (!flushing) {
    const mine = { done: false };
    flushing = mine;
    mine.wait = new Promise((done) => {
      mine.answer = done;
      setTimeout(done, 4000);
      window.webContents.send('flush');
    }).then(() => { mine.done = true; });
  }
  return flushing.wait;
}

/** The readable copy that the first bridge (0.1.0) made: only to tell where it still is. Its settings are not used. */
function oldCopy() {
  try {
    const { plain } = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'bridge', 'settings.json'), 'utf8'));
    return typeof plain === 'string' && fs.existsSync(plain) ? plain : null;
  } catch {
    return null;
  }
}

/** The folder offered: free, and not in Documents, which other services often sync. */
function suggested() {
  for (let n = 1; n < 20; n++) {
    const folder = path.join(app.getPath('home'), n === 1 ? 'LilyPad Notes' : `LilyPad Notes ${n}`);
    const { refuse, warn } = bridge.check(folder);
    if (!warn && (!refuse || (refuse === 'missing' && !fs.existsSync(folder)))) return folder;
  }
  return null;
}

const state = () => ({
  ...bridge.state(), version: app.getVersion(), suggested: bridge.settings.folder ? null : suggested(), oldCopy: oldCopy(),
  autostart: { possible: autostart.possible, on: autostart.possible && autostart.get() },
});

let telling = null;
/** Soon, and once for many changes. */
function tell() {
  telling ??= setTimeout(() => {
    telling = null;
    if (window) {
      window.webContents.send('state', state());
      notes.use(bridge.settings.folder);
      notes.changed();
    }
    tray?.setToolTip(`LilyPad Notes Desktop${bridge.stopped ? `\n${t('trayStopped')}` : ''}`);
  }, 100);
}

async function sure(message, detail, action) {
  const r = await dialog.showMessageBox(window, { type: 'warning', message, detail, buttons: [action, t('cancel')], defaultId: 1, cancelId: 1, noLink: true });
  return r.response === 0;
}

async function useFolder(folder) {
  const { refuse, warn } = bridge.check(folder);
  if (refuse) return { refuse };
  if (warn && !(await sure(t('cloudTitle'), t('cloudText'), t('cloudUse')))) return {};
  return { refuse: await bridge.setFolder(folder) };
}

/** What the page may ask. An error is told by its code only: no address, name or path. */
function calls() {
  const handle = pageCalls(ipcMain, { window: () => window, isPage });
  const answer = (name, work, after) => handle(name, async (...args) => {
    try {
      return (await work(...args)) ?? {};
    } catch (e) {
      console.error(`${name}: ${e.code ?? e.name}`);
      return { error: e.code ?? 'other' };
    } finally {
      after();
    }
  });
  const on = (name, work) => answer(name, work, tell);
  const text = (s) => (typeof s === 'string' ? s.trim() : '');

  on('texts', () => ({ lang: words.language(), dates: words.dates(), all: words.all() }));
  on('state', state);
  on('signIn', async (server) => ({
    done: await bridge.signIn({
      server: text(server) || SERVER,
      open: (address) => {
        tell();
        return openInBrowser(shell, address, { plain: isLoopback(new URL(address).hostname) });
      },
    }).finally(() => window?.show()),
  }));
  on('giveUp', () => bridge.giveUp());
  on('signInWith', ({ server, login, password }) => bridge.signInWith({ server: text(server) || SERVER, login: text(login), password: text(password) }));
  on('signOut', async () => {
    if (await sure(t('signOutTitle'), t('signOutText'), t('signOut'))) return { left: await bridge.signOut() };
  });
  on('pickFolder', async () => {
    const r = await dialog.showOpenDialog(window, { title: t('pickTitle'), defaultPath: app.getPath('home'), properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? {} : useFolder(r.filePaths[0]);
  });
  on('useSuggested', () => {
    const folder = suggested();
    if (!folder) return { refuse: 'notEmpty' };
    fs.mkdirSync(folder, { recursive: true });
    return useFolder(folder);
  });
  on('openFolder', () => { shell.openPath(bridge.settings.folder); });
  on('syncNow', () => { bridge.run().catch(() => {}); });
  on('answer', async (id, what) => {
    if (what === 'allow' && !(await sure(t('allowTitle'), t(bridge.isShared(id) ? 'allowShared' : 'allowText'), t('allow')))) return;
    if (what === 'trust' && !(await sure(t('trustTitle'), t('trustText'), t('trust')))) return;
    bridge.answer(id, what);
  });
  on('fillAgain', () => bridge.fillAgain());
  on('pair', async () => {
    const { link, code } = await bridge.startPairing();
    bridge.hurry(true);
    return { qr: qrDataUrl(link), code };
  });
  on('pairShown', (shown) => bridge.hurry(!!shown));
  on('forgetPhone', async () => {
    if (await sure(t('forgetTitle'), t('forgetText'), t('forget'))) await bridge.forgetPhone();
  });
  on('setNotes', (notes) => ({ done: bridge.setNotes(text(notes)) }));
  on('setMinutes', (n) => { if ([1, 5, 15, 60].includes(n)) bridge.set({ minutes: n }); });
  on('setAutostart', (yes) => { if (autostart.possible) autostart.set(!!yes); });
  on('removeCopy', async () => {
    const detail = (await bridge.unsent()) ? `${t('removeUnsent')}\n\n${t('removeText')}` : t('removeText');
    if (await sure(t('removeTitle'), detail, t('remove'))) await bridge.removeCopy((f) => shell.trashItem(f));
  });
  on('releases', async () => { await openInBrowser(shell, RELEASES); });
  on('quit', () => app.quit());
  on('flushed', () => { flushing?.answer(); });
  notes = notesWindow({
    dir: path.join(app.getPath('userData'), 'sync', 'notes'), bridge, t, sure, on: (name, work) => answer(name, work, () => {}),
    tell: (channel, what) => window?.webContents.send(channel, what),
  });
}

function fatal(key) {
  dialog.showErrorBox('LilyPad Notes Desktop', t(key));
  app.quit();
}

async function begin() {
  words.use([...app.getPreferredSystemLanguages(), app.getLocale()]);
  // Tests ask for a language as Chromium does.
  if (app.commandLine.hasSwitch('lang')) words.use(app.commandLine.getSwitchValue('lang'));
  if (!(await hasKeychain(safeStorage))) return fatal('noKeychain');
  // The pairing is where the first bridge kept it. All the rest is in a folder of its own.
  const dir = path.join(app.getPath('userData'), 'sync');
  fs.mkdirSync(dir, { recursive: true });
  const it = new Bridge({
    dir, name: os.hostname(), userAgent: `LilyPad Notes Desktop ${app.getVersion()}`,
    account: secretFile(safeStorage, path.join(dir, 'account.sealed')),
    pairing: secretFile(safeStorage, path.join(app.getPath('userData'), 'bridge', 'pairing.sealed')),
    log: (m) => console.log(m), changed: tell,
  });
  try {
    await it.open();
  } catch (e) {
    console.error(`start: ${e.code ?? e.name}`);
    return fatal('unreadable'); // never started anew by itself
  }
  bridge = it;
  calls();
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.getApplicationMenu() : null);
  tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 16, height: 16 }));
  tray.setToolTip('LilyPad Notes Desktop');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t('show'), click: open }, { label: t('syncNow'), click: () => { bridge.run().catch(() => {}); } }, { type: 'separator' }, { label: t('quit'), click: () => app.quit() },
  ]));
  tray.on('click', open);
  if (autostart.possible && autostart.get()) autostart.refresh();
  bridge.start();
  if (!process.argv.includes(HIDDEN) || !bridge.account || !bridge.settings.folder) open();
}

if (onlyOne(app, open)) {
  app.on('window-all-closed', () => {}); // it goes on in the tray
  app.on('before-quit', (event) => {
    if (window && !flushing?.done) {
      event.preventDefault();
      flush().then(() => app.quit());
    } else bridge?.stop();
  });
  app.whenReady().then(begin);
} else {
  // The first bridge (0.1.0) has the same folder, so the one that runs may be it: this one never ran here then.
  const data = app.getPath('userData');
  if (fs.existsSync(path.join(data, 'bridge')) && !fs.existsSync(path.join(data, 'sync'))) {
    app.whenReady().then(() => {
      words.use([...app.getPreferredSystemLanguages(), app.getLocale()]);
      dialog.showErrorBox('LilyPad Notes Desktop', t('oldRuns'));
      app.exit();
    });
  } else app.exit();
}
