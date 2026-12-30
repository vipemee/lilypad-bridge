// Whether a folder can hold the notes. They are readable in it: in a folder that a sync client watches, they would go
// to its server as they are.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Whether one folder is the other or holds it. */
export function overlap(a, b) {
  const up = (x) => path.join(path.resolve(x), path.sep).toLowerCase();
  return up(a).startsWith(up(b)) || up(b).startsWith(up(a));
}

const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

const CLIENTS = /nextcloud|owncloud|murena|ecloud|e-cloud/i;
const LEFT_BY_A_CLIENT = /^(\._?sync_[^/]*\.db|\.nextcloudsync\.log|\.owncloudsync\.log)$/;
const CLOUDS = /^(onedrive|dropbox|google ?drive|my drive|icloud ?drive|pcloud|mega|megasync|box|proton ?drive|kdrive|syncthing|sync)\b/i;

/** The folders that the clients of Nextcloud, ownCloud and Murena on this computer say they sync. */
export function clientFolders({ env = process.env, home = os.homedir() } = {}) {
  const places = [env.APPDATA, env.LOCALAPPDATA, env.XDG_CONFIG_HOME || path.join(home, '.config'), path.join(home, 'Library/Preferences')];
  const found = [];
  for (const place of places.filter(Boolean)) {
    for (const dir of tryRead(() => fs.readdirSync(place)).filter((n) => CLIENTS.test(n))) {
      for (const file of tryRead(() => fs.readdirSync(path.join(place, dir))).filter((n) => n.endsWith('.cfg'))) {
        const text = tryRead(() => [fs.readFileSync(path.join(place, dir, file), 'utf8')])[0] ?? '';
        for (const [, value] of text.matchAll(/^[^\r\n=]*localPath=(.+?)\r?$/gm)) found.push(value.replace(/^"|"$/g, '').replace(/\\x([0-9a-f]{1,4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\\\/g, '\\'));
      }
    }
  }
  return found;
}

function tryRead(f) {
  try {
    return f();
  } catch {
    return [];
  }
}

/**
 * { refuse, warn }: refuse is 'missing', 'notEmpty', 'synced' (by a client of the account), 'own' (this program's
 * files, given in [own]) or null; warn is 'cloud' for the folder of another sync service, or null.
 */
export function checkFolder(folder, { own = [], env = process.env, home = os.homedir() } = {}) {
  const at = real(folder);
  const names = tryRead(() => fs.readdirSync(at));
  if (!fs.statSync(at, { throwIfNoEntry: false })?.isDirectory()) return { refuse: 'missing', warn: null };
  if (own.some((o) => overlap(at, real(o)))) return { refuse: 'own', warn: null };
  if (clientFolders({ env, home }).some((c) => overlap(at, real(c)))) return { refuse: 'synced', warn: null };
  for (let up = at; ; up = path.dirname(up)) {
    if (tryRead(() => fs.readdirSync(up)).some((n) => LEFT_BY_A_CLIENT.test(n))) return { refuse: 'synced', warn: null };
    if (path.dirname(up) === up) break;
  }
  if (names.some((n) => !['desktop.ini', 'thumbs.db', '.ds_store'].includes(n.toLowerCase()))) return { refuse: 'notEmpty', warn: null };
  const others = [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial].filter(Boolean);
  const cloud = others.some((o) => overlap(at, real(o)) && at.length >= real(o).length) || at.split(/[\\/]/).some((n) => CLOUDS.test(n));
  return { refuse: null, warn: cloud ? 'cloud' : null };
}
