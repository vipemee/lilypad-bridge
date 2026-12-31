// Names of files and folders: which are left alone, and which a computer cannot hold.
import crypto from 'node:crypto';
import { MARKER, MAX_NAME } from './format.mjs';

export const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
export const isText = (rel) => /\.(md|txt)$/i.test(rel);
/** What LilyPad Notes shows and counts as a note; the rest, such as pictures, goes along with them. */
export const isNote = (rel) => /[^/]\.md$/i.test(rel);
export const parent = (rel) => rel.split('/').slice(0, -1).join('/');
export const base = (rel) => rel.split('/').pop();
export const join = (a, b) => (a && b ? `${a}/${b}` : a || b);

/** Two names that this gives alike are one file on many computers. */
export const fold = (rel) => rel.normalize('NFC').toLowerCase();

/** Names a program uses while it writes, and hidden ones: nobody's notes. */
export const ignored = (name) => name.startsWith('.') || name.startsWith('~') || name.endsWith('~') || /\.(tmp|part|crdownload|swp)$/i.test(name)
  || ['desktop.ini', 'thumbs.db', MARKER].includes(name.toLowerCase());

/** Names a computer cannot hold as they are; the same rule on every system. */
export const unusable = (name) => name === '' || /[<>:"|?*\\/\u0000-\u001f]/.test(name) || /[. ]$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name);

/** Local time, as the phone writes and reads it. */
export const stamp = (time) => new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

const CONFLICT = / \(conflict \d{4}-\d\d-\d\d\)( \(\d+\))?(\.[^.]*)?$/;
export const isConflict = (rel) => CONFLICT.test(rel);

/** "note (conflict 2026-12-30).md", as on the phone; short enough to be encrypted. */
export function conflictName(rel, day, taken) {
  const name = base(rel);
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 1; ; n++) {
    const end = ` (conflict ${day})${n > 1 ? ` (${n})` : ''}${ext}`;
    const stem = [...(dot > 0 ? name.slice(0, dot) : name)];
    while (stem.length > 1 && Buffer.byteLength(stem.join('') + end) > MAX_NAME) stem.pop();
    const tried = join(parent(rel), stem.join('') + end);
    if (!taken(fold(tried))) return tried;
  }
}
