// The text of a note, by the phone's rules: core/.../Note.kt, and Editable and Tasks of Text.kt. A rule is changed in both.
import { diff, split } from './merge.mjs';

const FENCE = /^ {0,3}(```|~~~)/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const IMAGE = /!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]|!\[[^\]]*\]\(\s*(<[^>]*>|[^)]*?)(?:\s+"[^"]*")?\s*\)/g;
const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+/;
const BULLET = /^\s*[-*+]\s+/;
const QUOTE = /^\s*(?:>\s?)+(?:\[![A-Za-z]+\]\s*)?/;
const LINK = /\[([^\]]*)\]\((?:<[^>]*>|[^)]*)\)/g;
const WIKI = /\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g;
const EMPHASIS = /\*\*|__|~~|`|(?<![\p{L}\p{N}])[*_](?=\S)|(?<=\S)[*_](?![\p{L}\p{N}])/gu;
const RULE = /^\s*([-*_=]\s*){3,}$|^[\s|:-]+$/;
const TAG = /<!--.*?-->|<\/?[A-Za-z][^>]*>/g;

export const BOM = '\uFEFF';
const plainLines = (text) => (text.startsWith(BOM) ? text.slice(1) : text).replaceAll('\r\n', '\n');

/** The "key: value" lines between two "---" at the very start, and the rest: { meta, body }. */
export function frontMatter(text) {
  const none = { meta: {}, body: text };
  if (!text.startsWith('---\n')) return none;
  const lines = text.split('\n');
  const end = lines.findIndex((l, i) => i > 0 && ['---', '...'].includes(l.trimEnd()));
  if (end < 0) return none;
  const block = lines.slice(1, end);
  // Two rules with text between them are not front matter.
  if (!block.every((l) => !l.trim() || /^[ #-]/.test(l) || l.includes(':'))) return none;
  const meta = {};
  for (const l of block) {
    const at = l.indexOf(':');
    if (at >= 0 && !l.startsWith(' ')) meta[l.slice(0, at).trim().toLowerCase()] = l.slice(at + 1).trim().replace(/^["']+|["']+$/g, '');
  }
  return { meta, body: lines.slice(end + 1).join('\n') };
}

function date(value) {
  const v = value?.trim().replace(' ', 'T') ?? '';
  if (!/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/.test(v)) return null;
  const at = new Date(v.length === 10 ? `${v}T00:00` : v).getTime();
  return Number.isNaN(at) ? null : at;
}

const inline = (text) => text
  .replace(IMAGE, '')
  .replace(WIKI, (_, target, shown) => shown || target)
  .replace(LINK, '$1')
  .replace(TAG, '')
  .replace(EMPHASIS, '')
  .trim();

/** Lines { text, heading } of a text as it is read, without its marks. */
export function excerpt(body, most, code = false) {
  const out = [];
  let fenced = false;
  for (const line of split(body)) {
    if (out.length >= most) break;
    const row = line.replace(/\n$/, '');
    if (FENCE.test(row)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) {
      if (code && row.trim()) out.push({ text: row.trim(), heading: false });
      continue;
    }
    if (RULE.test(row)) continue;
    const heading = HEADING.exec(row);
    let text = heading ? heading[2] : row.replace(QUOTE, '');
    let mark = '';
    const task = TASK.exec(text);
    if (task) {
      mark = task[1] === ' ' ? '\u2610 ' : '\u2611 ';
      text = text.slice(task[0].length);
    } else if (BULLET.test(text)) {
      mark = '\u2022 ';
      text = text.replace(BULLET, '');
    }
    if (text.trimStart().startsWith('|')) text = text.trim().replace(/^\|+|\|+$/g, '').split('|').map((c) => c.trim()).join('  ');
    text = inline(text);
    if (text && text !== '$$') out.push({ text: mark + text, heading: !!heading });
  }
  return out;
}

/** What the list and the search need of a note: { body (without front matter), headings, created (ms, or null) }. */
export function parseNote(text) {
  const { meta, body } = frontMatter(plainLines(text));
  const headings = [];
  let fenced = false;
  for (const line of body.split('\n')) {
    if (FENCE.test(line)) fenced = !fenced;
    else if (!fenced) {
      const heading = HEADING.exec(line);
      const said = heading && inline(heading[2]);
      if (said) headings.push(said);
    }
  }
  return { body, headings, created: date(meta.created) };
}

/** The body as plain text, for the search and its extracts. */
export const plain = (body) => excerpt(body, Infinity, true).map((l) => l.text).join('\n');

/** The text of a file, or null when it is not plain UTF-8: such a file is shown but never rewritten. */
export function decode(data) {
  const text = data.toString('utf8');
  return Buffer.from(text, 'utf8').equals(data) ? text : null;
}

/**
 * The text of a note as the editor shows it (no byte order mark, "\n" only), and back to the file with its mark and
 * each untouched line's ending as they were.
 */
export class Editable {
  constructor(original) {
    this.original = original;
    this.mark = original.startsWith(BOM) ? BOM : '';
    this.body = original.slice(this.mark.length);
    this.text = this.body.replaceAll('\r\n', '\n');
  }

  restore(edited) {
    if (edited === this.text) return this.original;
    if (!this.body.includes('\r\n')) return this.mark + edited;
    const before = split(this.body);
    const crlf = before.filter((l) => l.endsWith('\r\n')).length;
    const usual = crlf * 2 >= before.filter((l) => l.endsWith('\n')).length ? '\r\n' : '\n';
    let out = this.mark;
    let at = 0;
    for (const change of diff(before.map((l) => l.replace('\r\n', '\n')), split(edited))) {
      out += before.slice(at, change.start).join('') + change.lines.map((l) => (l.endsWith('\n') ? l.slice(0, -1) + usual : l)).join('');
      at = change.end;
    }
    return out + before.slice(at).join('');
  }
}

const BOX = /^(\s*(?:>\s?)*\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(?=\](?:\s|$))/;

/**
 * [text] with the checkbox of one line set to [checked]; null when that line has none. [line] counts from 0 in the
 * text without its front matter, as the read view gets it. Nothing else changes.
 */
export function tick(text, line, checked) {
  const whole = plainLines(text);
  const skipped = whole.split('\n').length - frontMatter(whole).body.split('\n').length;
  const lines = split(text);
  const at = line + skipped;
  if (!Number.isInteger(line) || line < 0 || at >= lines.length) return null;
  const mark = at === 0 && lines[at].startsWith(BOM) ? 1 : 0;
  const box = BOX.exec(lines[at].slice(mark).replace(/[\r\n]+$/, ''));
  if (!box) return null;
  const index = mark + box[1].length;
  lines[at] = lines[at].slice(0, index) + (checked ? 'x' : ' ') + lines[at].slice(index + 1);
  return lines.join('');
}
