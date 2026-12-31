// Search and sorting by the phone's rules (core/.../Search.kt; a rule is changed in both): accents and case ignored;
// title before heading before body, exact before prefix before typo. The index is in memory.

const folded = new Map();

/** Lower case without accents, one character for one: positions in the result are positions in [text]. */
export function foldText(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const code = text.charCodeAt(i);
    if (code < 128) out += c.toLowerCase();
    else if (code >= 0xd800 && code <= 0xdfff) out += c;
    else {
      let f = folded.get(c);
      if (f === undefined) {
        f = c.normalize('NFD')[0].toLowerCase();
        if (f.length !== 1) f = c;
        folded.set(c, f);
      }
      out += f;
    }
  }
  return out;
}

export const normalize = (text) => text.normalize('NFC');
/** Words of a text already folded. */
export const words = (text) => text.match(/[\p{L}\p{Nd}]+/gu) ?? [];
export const terms = (query) => [...new Set(words(foldText(normalize(query))))];

/** How many letters may differ: none for short words, one, then two for long ones. */
const allowedTypos = (term) => (term.length < 4 ? 0 : term.length < 8 ? 1 : 2);

/** Edits (a swap of neighbours counts as one), or [limit] + 1 when there are more than [limit]. */
export function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let before = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2] + 1);
      current[j] = d;
      best = Math.min(best, d);
    }
    if (best > limit) return limit + 1;
    before = previous;
    previous = current;
  }
  return Math.min(previous[b.length], limit + 1);
}

/** Words of [vocabulary] close to [term], which are not simply words that start with it. */
export function close(term, vocabulary, most) {
  const allowed = allowedTypos(term);
  if (!allowed) return [];
  const found = [];
  for (const word of vocabulary) {
    if (word.startsWith(term) || word.length < term.length - allowed) continue;
    // Also against the start of the word, so that a typo in a word not typed to its end is found.
    const d = Math.min(distance(term, word, allowed), distance(term, word.slice(0, term.length), allowed));
    if (d <= allowed) found.push([word, d]);
  }
  return found.sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1)).slice(0, most).map(([w]) => w);
}

/** Where the words of [found] start a word of [text] (folded): [start, end] pairs. */
export function matches(text, found) {
  const out = [];
  for (const word of found) {
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
      if (at === 0 || !/[\p{L}\p{Nd}]/u.test(text[at - 1])) out.push([at, at + word.length]);
    }
  }
  return out.sort((x, y) => x[0] - y[0]);
}

/** About [length] characters around the first match of [text], on one line: { text, marks }. */
export function extract(text, found, length) {
  const flat = text.replaceAll('\n', ' ');
  const first = matches(foldText(flat), found)[0]?.[0] ?? 0;
  let start = Math.max(0, first - Math.floor(length / 4));
  if (start > 0) {
    const space = flat.lastIndexOf(' ', start);
    if (space >= 0) start = space + 1;
  }
  let end = Math.min(flat.length, start + length);
  if (end < flat.length) {
    const space = flat.indexOf(' ', end);
    if (space >= 0 && space <= end + 20) end = space;
  }
  const cut = (start > 0 ? '\u2026' : '') + flat.slice(start, end) + (end < flat.length ? '\u2026' : '');
  return { text: cut, marks: matches(foldText(cut), found) };
}

const FEW = 5; // close words are tried below this many notes
const CLOSE = 8;
const [EXACT, PREFIX, TYPO] = [3, 2, 1];

export class SearchIndex {
  constructor() {
    this.docs = new Map(); // id -> { title, body, modified, fields }
    this.where = new Map(); // word -> the ids of the notes that have it
  }

  put(id, { title, headings, body, modified }) {
    this.remove(id);
    const of = (text) => new Set(words(foldText(normalize(text))));
    const fields = [of(title), of(headings.join('\n')), of(body)];
    this.docs.set(id, { title, body: normalize(body), modified, fields });
    for (const f of fields) {
      for (const w of f) {
        if (!this.where.has(w)) this.where.set(w, new Set());
        this.where.get(w).add(id);
      }
    }
  }

  remove(id) {
    const doc = this.docs.get(id);
    if (!doc) return;
    this.docs.delete(id);
    for (const f of doc.fields) {
      for (const w of f) {
        const ids = this.where.get(w);
        ids?.delete(id);
        if (ids && !ids.size) this.where.delete(w);
      }
    }
  }

  /** The notes that hold every word of [query], best first: { id, title, extract, marks, words }. */
  search(query, { most = 100, length = 160 } = {}) {
    const wanted = terms(query);
    if (!wanted.length) return [];
    let ids = null;
    const ways = wanted.map((term) => {
      const quality = new Map(); // word -> how well it fits
      for (const w of this.where.keys()) if (w.startsWith(term)) quality.set(w, w === term ? EXACT : PREFIX);
      const holds = new Set([...quality.keys()].flatMap((w) => [...this.where.get(w)]));
      if (holds.size < FEW) {
        for (const w of close(term, this.where.keys(), CLOSE)) {
          quality.set(w, TYPO);
          for (const id of this.where.get(w)) holds.add(id);
        }
      }
      ids = ids ? new Set([...ids].filter((id) => holds.has(id))) : holds;
      return { term, quality };
    });
    const hits = [];
    for (const id of ids) {
      const doc = this.docs.get(id);
      let score = 0;
      const found = new Set();
      for (const { term, quality } of ways) {
        let best = 0;
        for (const [w, q] of quality) {
          const field = doc.fields.findIndex((f) => f.has(w));
          if (field < 0) continue;
          found.add(q === TYPO ? w : term);
          best = Math.max(best, (3 - field) * 10 + q);
        }
        score += best;
      }
      hits.push({ id, score, found: [...found], doc });
    }
    hits.sort((a, b) => b.score - a.score || b.doc.modified - a.doc.modified || (a.id < b.id ? -1 : 1));
    return hits.slice(0, most).map(({ id, found, doc }) => {
      const cut = extract(doc.body, found, length);
      return { id, title: doc.title, extract: cut.text, marks: cut.marks, words: found };
    });
  }
}

/** By title as a person would: case and accents ignored, numbers by value ("Note 2" before "Note 10"). */
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export const byTitle = (a, b) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/** [notes] in the order [sort]: 'modified', 'created' (newest first) or 'title'. */
export function sorted(notes, sort) {
  const title = (a, b) => byTitle(a.title, b.title);
  return [...notes].sort(sort === 'title' ? title : (a, b) => b[sort] - a[sort] || title(a, b));
}
