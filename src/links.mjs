// Names, paths and links in notes, by the phone's rules: core/.../Paths.kt, and Names and Links of Keep.kt. A rule is
// changed in both. Paths are relative to the notes folder, '' being the folder itself.
import { split } from './merge.mjs';
import { base, fold, isNote, join, parent } from './names.mjs';

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]+:/;
const safeName = (name) => name !== '' && name !== '.' && name !== '..' && !/[/\\\u0000-\u001f]/.test(name);

/** The name shown: that of the file, without ".md". */
export const title = (rel) => (isNote(rel) ? base(rel).slice(0, -3) : base(rel));

/** Whether [rel] is [folder] or in it, at any depth. */
export const within = (rel, folder) => rel === folder || rel.startsWith(`${folder}/`);

/** A link with a scheme (http:, mailto:, data:...): not a file of the notes folder. */
export const isExternal = (link) => SCHEME.test(link.trim());

/** UTF-8 "%XX" sequences; anything else, a lone "%" included, stays as it is. */
export const percentDecode = (text) => text.replace(/(?:%[0-9a-f]{2})+/gi, (hex) => Buffer.from(hex.replaceAll('%', ''), 'hex').toString('utf8'));

/**
 * The path that [link], written in a note of [folder], points to; null when it leaves the notes folder or is not a
 * file link. A leading "/" means from the notes folder.
 */
export function resolve(folder, link, decode = true) {
  let target = link.trim();
  if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1);
  if (isExternal(target) || target.startsWith('//')) return null;
  target = target.split('#')[0].split('?')[0];
  if (decode) target = percentDecode(target);
  if (!target) return null;
  const out = target.startsWith('/') || !folder ? [] : folder.split('/');
  for (const part of target.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (!out.length) return null;
      out.pop();
    } else if (safeName(part)) out.push(part);
    else return null;
  }
  return out.join('/') || null;
}

/** Both readings of a link, decoded first: the caller takes the one that exists. */
export const candidates = (folder, link) => [...new Set([resolve(folder, link), resolve(folder, link, false)].filter(Boolean))];

/**
 * The file a "[[name]]" written in a note of [folder] means, among [files] (a Set): next to the note, then from the
 * notes folder, then anywhere by name (the shortest path wins). ".md" may be left out.
 */
export function wiki(folder, target, files) {
  const name = target.split('|')[0].split('#')[0].trim();
  if (!name) return null;
  const wanted = [name, `${name}.md`];
  for (const from of [folder, '']) {
    for (const w of wanted) {
      const at = resolve(from, w, false);
      if (at && files.has(at)) return at;
    }
  }
  if (name.includes('/')) return null;
  const low = wanted.map((w) => w.toLowerCase());
  const depth = (p) => p.split('/').length;
  return [...files].filter((p) => low.includes(base(p).toLowerCase())).sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : 1))[0] ?? null;
}

/** A name the user typed, made safe for the server and for computers; null when nothing is left. */
export function clean(typed) {
  const name = typed.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim().replace(/^\.+|\.+$/g, '').trim();
  return name && name.length <= 200 ? name : null;
}

/** [rel], or "name (2).ext" and so on until one that is not [taken]. */
export function free(rel, taken) {
  if (!taken(rel)) return rel;
  const name = base(rel);
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot <= 0 ? [name, ''] : [name.slice(0, dot), name.slice(dot)];
  for (let n = 2; ; n++) {
    const tried = join(parent(rel), `${stem} (${n})${ext}`);
    if (!taken(tried)) return tried;
  }
}

const encode = (name) => name.replace(/[ %()<>#?"]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The link to [target] to write in a note of [folder]. */
export function relative(folder, target) {
  const from = folder ? folder.split('/') : [];
  const to = target.split('/');
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => '..'), ...to.slice(common).map(encode)].join('/');
}

const LINK = /(!?\[[^\]]*\]\(\s*)(<[^>]*>|(?:[^()\n]|\([^()\n]*\))*?)(\s+"[^"]*")?(\s*\))/g;
const FENCE = /^ {0,3}(```|~~~)/;

/**
 * [text], a note going from [from] to [to], with its links to files of [files] (a Set) written so that they still lead
 * there. Code blocks are left alone. [moved]: where a file is afterwards, when others move along; a link that still
 * leads there is then left as it is written.
 */
export function rebase(text, from, to, files, moved = null) {
  if (from === to && !moved) return text;
  let fenced = false;
  return split(text).map((line) => {
    if (FENCE.test(line)) fenced = !fenced;
    if (fenced) return line;
    return line.replace(LINK, (all, before, link, name = '', after) => {
      const old = candidates(from, link).find((c) => files.has(c));
      const target = old && moved ? moved(old) : old;
      if (!target || (link.startsWith('/') && !moved) || (moved && candidates(to, link).includes(target))) return all;
      const bare = link.replace(/>$/, '');
      const anchor = bare.includes('#') ? bare.slice(bare.indexOf('#')) : '';
      return before + relative(to, target) + anchor + name + after;
    });
  }).join('');
}

/** Whether two paths are one on many computers. */
export const alike = (a, b) => fold(a) === fold(b);
