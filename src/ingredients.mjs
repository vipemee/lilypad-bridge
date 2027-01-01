// Recipes, by the phone's rules: core/.../Ingredients.kt and Templates.kt. A rule is changed in both.
import { BOM } from './note-text.mjs';
import { foldText, normalize } from './search.mjs';

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
/** "Ingredients", "Ingrédients (4 personnes)", also in bold or after a sign. */
const TITLE = /^[^\p{L}]*ingr[eé]dients?(?!\p{L}).*$/iu;
const FENCE = /^\s*(```|~~~)/;
const MARKER = /^\s*(?:>\s*)*(?:(?:[-*+•]|\d+[.)])(?:\s+|$))?(?:\[[ xX]?\]\s*|[☐☑☒]\s*)?/u;
const LISTED = /^\s*(?:>\s*)*(?:[-*+•]|\d+[.)])\s+.*$|^\s*[☐☑☒].*$/u;
/** "For 4 people" alone on its line, as recipe() writes it. */
const FOR_PEOPLE = /^[^\p{L}\d]*(?:pour|for)\s+\d{1,3}\s+(?:personnes?|people|persons?)[^\p{L}\d]*$/iu;
const RULE = /^\s*\|?[\s:|-]*-[\s:|-]*$/;

/** A bullet, a box or a line of dashes alone says nothing. */
const said = (value) => /[\p{L}\p{Nd}]/u.test(value);
const rowsOf = (text) => text.split(/\r\n|\n|\r/);

const plain = (text) => text
  .replace(/\\([*_~+.=-])/g, '$1')
  .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)|<[^>]*>/g, '')
  .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\*\*|__|~~|==|`/g, '')
  .replace(/(?<![\p{L}\d])[*_]|[*_](?![\p{L}\d])/gu, '')
  .trim();

function body(text) {
  const rows = rowsOf(text.startsWith(BOM) ? text.slice(1) : text);
  if (rows[0].trim() !== '---') return rows;
  const end = rows.findIndex((r, i) => i > 0 && r.trim() === '---');
  return end < 0 ? rows : rows.slice(end + 1);
}

/** With lists, the other lines are prose; without any, each line is an ingredient. Table rows count. */
function lines(rows) {
  // An item left empty, as in a new recipe, does not turn the lines around it into prose.
  const listed = rows.some((r) => r.trim().startsWith('|') || (LISTED.test(r) && said(plain(r.replace(MARKER, '')))));
  const out = [];
  rows.forEach((row, i) => {
    const trimmed = row.trim();
    let value;
    if (trimmed.startsWith('|')) {
      // The line of dashes and the titles above it say nothing to buy.
      if (RULE.test(row) || (i + 1 < rows.length && RULE.test(rows[i + 1]))) return;
      value = trimmed.replace(/^\|+|\|+$/g, '').split('|').map(plain).filter(Boolean).join(' : ');
    } else if (LISTED.test(row) || !listed) value = plain(row.replace(MARKER, ''));
    else return;
    // "For the dough:" announces, it is not bought.
    if (said(value) && !value.endsWith(':') && !FOR_PEOPLE.test(value)) out.push(value);
  });
  return out;
}

/** A recipe is a note with an "Ingredients" heading, even with nothing under it yet: no mark to set, none to lose. */
export function isRecipe(text) {
  let fenced = false;
  return body(text).some((row) => {
    if (FENCE.test(row)) fenced = !fenced;
    const heading = !fenced && HEADING.exec(row);
    return !!heading && TITLE.test(heading[2]);
  });
}

/** What is under the "Ingredients" headings of the note, sub-headings included; empty without one. */
export function ingredientsOf(text) {
  const found = [];
  let level = 0;
  let section = [];
  let fenced = false;
  const end = () => {
    found.push(...lines(section));
    section = [];
  };
  for (const row of body(text)) {
    if (FENCE.test(row)) fenced = !fenced;
    const heading = fenced ? null : HEADING.exec(row);
    if (heading) {
      const depth = heading[1].length;
      if (level > 0 && depth > level) continue;
      end();
      level = TITLE.test(heading[2]) ? depth : 0;
    } else if (level > 0 && !fenced) section.push(row);
  }
  end();
  return found;
}

/** The lines of a selected piece of text. */
export const selected = (text) => lines(rowsOf(text).filter((r) => !HEADING.test(r)));

// ── quantities ─────────────────────────────────────────────────────────────

const NUMBER = String.raw`(?:\d+(?:[.,]\d+)?(?:\s*/\s*\d+)?(?:\s*[½¼¾⅓⅔])?|[½¼¾⅓⅔])`;
const SPOON = String.raw`c(?:uill?(?:[eè]res?|\.)?)?\.?[\s-]*[àa][\s-]*(?:soupe|caf[eé]|th[eé]|s\.?|c\.?)`;
const UNIT = String.raw`(?:kg|gr?|mg|cl|ml|dl|l|litres?|liters?|grammes?|grams?|${SPOON}|càs|càc|cas|cac|cs|cc|`
  + 'tbsp|tsp|tablespoons?|teaspoons?|cups?|tasses?|verres?|pincées?|pinch(?:es)?|gousses?|cloves?|tranches?|slices?|'
  + 'sachets?|bo[iî]tes?|cans?|tins?|pots?|briques?|bottes?|bunch(?:es)?|brins?|sprigs?|feuilles?|leaves|poignées?|handfuls?|'
  + String.raw`oz|lbs?|paquets?|packets?|rouleaux?|noix|noisettes?|doses?|bouchons?|traits?|filets?|gouttes?|drops?|cm)(?![\p{L}])\.?`;
const AMOUNT = String.raw`${NUMBER}(?:\s*(?:-|–|à|to)\s*${NUMBER})?`;
const MEASURE = String.raw`${AMOUNT}(?:\s*${UNIT})?`;
const OF = String.raw`(?:(?:de|of)\s+|d['’]\s*)?`;

const LEADING = new RegExp(String.raw`^(${MEASURE}(?:\s*\+\s*${MEASURE}(?=\s+(?:de\s|d['’])))?(?:\s*\([^)]*\)(?=\s+(?:de\s|d['’])))?)(?![\p{L}\d*])\s*${OF}(.*)$`, 'iu');
const ARTICLE = new RegExp(String.raw`^(?:une?|an?)\s+(${UNIT})\s*${OF}(.+)$`, 'iu');
const WRITTEN = /^(.*?\S)\s+[:×]\s+(\S.*)$/u;
const TRAILING = new RegExp(String.raw`^(.*?\p{L}.*?)\s*(?::\s*|\()(${MEASURE})\)?$`, 'iu');
const MEASURED = new RegExp(String.raw`^(.*?\p{L}.*?)\s+(${AMOUNT}\s*${UNIT}|\d+\s*\*\s*\d+\s*=\s*\d+)$`, 'iu');

/**
 * What a line needs and how much, { name, quantity }: "Farine : 200 g", as the app writes it, or as people do ("200 g
 * de farine", "Sucre 45 g"). A line that does not read so is a name as a whole.
 */
export function splitLine(line) {
  const text = line.trim().replace(/[.,;]+$/, '').trim();
  const is = (name, quantity = '') => ({ name, quantity });
  let m = WRITTEN.exec(text);
  if (m) return is(m[1], m[2]);
  m = ARTICLE.exec(text);
  if (m) return is(m[2].trim(), `1 ${m[1]}`);
  m = LEADING.exec(text);
  if (m) {
    if (m[2].trim()) return is(m[2].trim(), m[1].trim());
    // "2 noix": the word taken for a unit is what is wanted.
    const [number, ...word] = m[1].split(' ');
    if (word.length) return is(word.join(' '), number);
  }
  m = TRAILING.exec(text) ?? MEASURED.exec(text);
  return m ? is(m[1].trim(), m[2].trim()) : is(text);
}

/** One line of a recipe; splitLine gives the same ingredient back. */
export function writeLine(item) {
  const name = item.name.replace(/\s+/g, ' ').replace(/ [:×] /g, ' - ').trim();
  const quantity = item.quantity.replace(/\s+/g, ' ').trim();
  return quantity ? `${name} : ${quantity}` : name;
}

/** As a Markdown list, which list apps read line by line; the quantity is set apart as FrogTick reads it. */
export const message = (items) => items.map((i) => (i.quantity ? `- ${i.name} × ${i.quantity}` : `- ${i.name}`)).join('\n');

/** For how many a recipe can be: a number from 1 to 999, or '' when it does not say. */
export const isPeople = (typed) => typed === '' || (/^\d{1,3}$/.test(typed) && Number(typed) > 0);

/** What a text with Markdown of its own has somewhere: a list, a heading, a quote, a table, a picture, a fence, a rule. */
const MARKED = /^\s*(?:[-*+•]\s|\d+[.)]\s|#{1,6}\s|[>|☐☑☒]|!\[|```|~~~|-{3,}\s*$)/u;

/** One step a line, numbered; a single one, or a text that has its own Markdown, stays as it was typed. */
function numbered(text) {
  const rows = rowsOf(text.trim());
  const steps = rows.map((r) => r.trim()).filter(Boolean);
  if (!steps.length) return '';
  if (steps.length === 1 || rows.some((r) => MARKED.test(r))) return `${text.trim()}\n`;
  return steps.map((s, i) => `${i + 1}. ${s}\n`).join('');
}

/**
 * A title, the ingredients as a list, then the recipe itself. [words]: the headings, { ingredients, steps }. [people]:
 * "For 4 people", as the phone reads it; never taken for an ingredient. The signs are only in the headings and that
 * line: one in an ingredient would go to the list app.
 */
export function recipe(title, words, items, steps, people = '') {
  const list = items.map(writeLine).filter(Boolean).map((l) => `- ${l}\n`).join('');
  return `# 🍽️ ${title}\n\n## 🛒 ${words.ingredients}\n\n${people && `👥 **${people}**\n\n`}${list}\n## 🍳 ${words.steps}\n\n${numbered(steps)}`;
}

// ── proposals ──────────────────────────────────────────────────────────────

const typedKey = (name) => foldText(normalize(name)).trim().replaceAll('œ', 'oe');
/** What names are compared by: no case, no accent, no final "s". */
function key(name) {
  const k = typedKey(name);
  return k.length > 3 && k.endsWith('s') ? k.slice(0, -1) : k;
}

function usual(all) {
  const count = new Map();
  for (const a of all) count.set(a, (count.get(a) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]).map(([a]) => a);
}

/** Every ingredient { name, quantities } of [lines], those of all recipes: the most used first. */
export function known(all) {
  const groups = new Map();
  for (const item of all.map(splitLine).filter((i) => said(i.name))) {
    const k = key(item.name);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(item);
  }
  return [...groups].sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1))
    .map(([, same]) => ({ name: usual(same.map((i) => i.name))[0], quantities: usual(same.map((i) => i.quantity).filter(Boolean)) }));
}

/** Those with a word that starts as [typed]; the names that start so come first. */
export function propose(all, typed) {
  const start = typedKey(typed);
  if (!start) return all;
  const first = (k) => key(k.name).startsWith(start);
  const found = all.filter((k) => first(k) || ` ${key(k.name).replace(/['’]/g, ' ')}`.includes(` ${start}`));
  return [...found.filter(first), ...found.filter((k) => !first(k))];
}

/** The quantities the other recipes give for [name]. */
export const quantities = (all, name) => all.find((k) => key(k.name) === key(name))?.quantities ?? [];
