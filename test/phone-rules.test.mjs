// The phone's rules for texts, links, search and recipes, with the phone's own tests: CoreTest.kt, WriteTest.kt and
// IngredientsTest.kt of LilyPad Notes. A case is added in both.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ingredientsOf, isPeople, isRecipe, known, message, propose, quantities, recipe, selected, splitLine } from '../src/ingredients.mjs';
import { candidates, clean, free, rebase, relative, resolve, title, wiki, within } from '../src/links.mjs';
import { Editable, decode, excerpt, parseNote, plain, tick } from '../src/note-text.mjs';
import { SearchIndex, byTitle, close, distance, extract, foldText, sorted, terms, words } from '../src/search.mjs';

// ── links ──────────────────────────────────────────────────────────────────

test('links are read from the note’s folder', () => {
  assert.equal(resolve('work/meetings', '../resources/a%20b.png'), 'work/resources/a b.png');
  assert.equal(resolve('work/meetings', '../resources/a b.png'), 'work/resources/a b.png');
  assert.equal(resolve('work/meetings', './%C3%A9t%C3%A9.md#part'), 'work/meetings/été.md');
  assert.equal(resolve('work', '/top.md'), 'top.md');
  assert.equal(resolve('work', '<x.png>'), 'work/x.png');
  assert.equal(resolve('', '100%.png'), '100%.png');
  assert.deepEqual(candidates('', 'a%20b.md'), ['a b.md', 'a%20b.md']);
});

test('no link leads outside the notes folder', () => {
  for (const bad of ['../x', 'a/../../x', '/../x', '%2e%2e/x', '..%2Fx', '%2e%2e%2f%2e%2e%2fx', 'a%5C..%5Cx', 'a\\..\\x', 'a%00b', '//host/x', '', '.', '#top']) assert.equal(resolve('', bad), null, bad);
  assert.equal(resolve('work', '../../Documents/x'), null);
  for (const out of ['https://example.org/a.png', 'mailto:a@example.org', 'data:image/png;base64,AA', 'file:///etc/passwd', 'content://x']) assert.equal(resolve('work', out), null, out);
});

test('a [[name]] is found near first', () => {
  const files = new Set(['Plan.md', 'work/Plan.md', 'work/deep/Other.md', 'work/img one.png']);
  assert.equal(wiki('work', 'Plan', files), 'work/Plan.md');
  assert.equal(wiki('', 'Plan|the plan', files), 'Plan.md');
  assert.equal(wiki('', 'other#x', files), 'work/deep/Other.md');
  assert.equal(wiki('work', 'img one.png', files), 'work/img one.png');
  assert.equal(wiki('', 'Missing', files), null);
  assert.equal(wiki('', '../../etc/passwd', files), null);
});

test('a moved note still leads to its files', () => {
  assert.equal(relative('a/b', 'a/resources/a b(.png'), '../resources/a%20b%28.png');
  assert.equal(relative('', 'resources/p.png'), 'resources/p.png');
  const files = new Set(['resources/a b.png', 'a/note.md', 'a/other.md']);
  const text = '![x](../resources/a%20b.png) [o](other.md#top "t") [w](https://x.org) [gone](no.md)\r\n```\n[o](other.md)\n```\n';
  assert.equal(rebase(text, 'a', 'a/sub', files), '![x](../../resources/a%20b.png) [o](../other.md#top "t") [w](https://x.org) [gone](no.md)\r\n```\n[o](other.md)\n```\n');
  assert.equal(rebase(text, 'a', 'a', files), text);
  // A folder that moves: what is in it moves along.
  const all = new Set(['Trip/a.md', 'Trip/b.md', 'Other.md']);
  const moved = (f) => (within(f, 'Trip') ? `Old/${f}` : f);
  assert.equal(rebase('[b](b.md) [o](../Other.md)', 'Trip', 'Old/Trip', all, moved), '[b](b.md) [o](../../Other.md)');
});

test('names', () => {
  assert.equal(clean('  a/b: c? '), 'a-b- c-');
  assert.equal(clean('..'), null);
  assert.equal(clean('x'.repeat(201)), null);
  assert.equal(title('a/Été.MD'), 'Été');
  assert.equal(title('a/p.png'), 'p.png');
  const taken = new Set(['a/n.md', 'a/n (2).md']);
  assert.equal(free('a/n.md', (p) => taken.has(p)), 'a/n (3).md');
});

// ── the text of a note ─────────────────────────────────────────────────────

const TRIP = '---\r\ncreated: 2024-05-06T07:08:09Z\r\ntags: a\r\n---\r\n# Trip **plan**\r\n\r\nSee [the map](maps/a.md) and [[Other|that one]].\r\n'
  + '![web](https://example.org/a.png)\r\n![photo](<resources/my photo.jpg>)\r\n\r\n- [ ] pack\r\n- [x] book\r\n\r\n| a | b |\r\n|---|---|\r\n| 1 | 2 |\r\n'
  + '```\r\n# not a heading\r\n```\r\n## Day_1 notes ##\r\n';

test('headings, date and excerpt', () => {
  const note = parseNote(TRIP);
  assert.deepEqual(note.headings, ['Trip plan', 'Day_1 notes']);
  assert.equal(note.created, 1714979289000);
  assert.deepEqual(excerpt(note.body, 20).map((l) => l.text), ['Trip plan', 'See the map and that one.', '\u2610 pack', '\u2611 book', 'a  b', '1  2', 'Day_1 notes']);
  assert.equal(excerpt(note.body, 1)[0].heading, true);
  assert.ok(plain(note.body).includes('# not a heading'));
  const rule = parseNote('---\nJust text\n---\nmore');
  assert.equal(rule.created, null);
  assert.deepEqual(excerpt(rule.body, 5).map((l) => l.text), ['Just text', 'more']);
});

test('line endings and the mark at the start stay as they were', () => {
  const text = '\uFEFFone\r\ntwo\nthree\r\nfour';
  const e = new Editable(text);
  assert.equal(e.text, 'one\ntwo\nthree\nfour');
  assert.equal(e.restore(e.text), text);
  assert.equal(e.restore('one\ntwo\nTHREE\nfour\nfive\n'), '\uFEFFone\r\ntwo\nTHREE\r\nfour\r\nfive\r\n');
  assert.equal(new Editable('a\nb').restore('a\nc'), 'a\nc');
  assert.equal(new Editable('a\rb\r\n').text, 'a\rb\n');
  assert.equal(decode(Buffer.from([0x61, 0xe9])), null);
  assert.equal(decode(Buffer.from('é')), 'é');
});

test('a box is ticked, and nothing else changes', () => {
  const text = '\uFEFF---\r\ntitle: x\r\n---\r\n- [ ] a\r\n> - [x] b\n1. [X] c\ntext [ ] d';
  assert.equal(tick(text, 0, true), text.replace('- [ ] a', '- [x] a'));
  assert.equal(tick(text, 1, false), text.replace('[x] b', '[ ] b'));
  assert.equal(tick(text, 2, false), text.replace('[X] c', '[ ] c'));
  for (const line of [3, 4, -1, 1.5, NaN]) assert.equal(tick(text, line, true), null, String(line));
  assert.equal(tick('\uFEFF- [ ] a', 0, true), '\uFEFF- [x] a');
});

// ── search ─────────────────────────────────────────────────────────────────

test('folding keeps the positions', () => {
  const text = "Été À l'ÎLE, ça marche";
  assert.equal(foldText(text), "ete a l'ile, ca marche");
  assert.deepEqual(words(foldText(text)), ['ete', 'a', 'l', 'ile', 'ca', 'marche']);
  assert.equal(foldText('İ😀').length, 3);
  assert.deepEqual(terms('Été ete ÉTÉ!'), ['ete']);
});

test('typos follow the length', () => {
  const all = ['garden', 'gardening', 'warden', 'gadren', 'go', 'ga', 'harbour'];
  assert.deepEqual(close('garden', all, 10), ['gadren', 'warden']);
  assert.deepEqual(close('go', all, 10), []);
  assert.deepEqual(close('gardenning', all, 10), ['gardening']);
  assert.equal(distance('abcdef', 'uvwxyz', 2), 3);
});

test('title, then heading, then body; exact, then prefix, then typo', () => {
  const index = new SearchIndex();
  const put = (id, name, body, headings = [], modified = 0) => index.put(id, { title: name, headings, body, modified });
  put('body', 'x', 'a frog here');
  put('heading', 'x', 'text', ['Frog']);
  put('titlePrefix', 'Frogs', 'text');
  put('title', 'Frog', 'text');
  assert.deepEqual(index.search('frog').map((h) => h.id), ['title', 'titlePrefix', 'heading', 'body']);
  put('bodyTypo', 'x', 'forg');
  put('none', 'x', 'toad');
  assert.deepEqual(index.search('frog').map((h) => h.id), ['title', 'titlePrefix', 'heading', 'body', 'bodyTypo']);
  put('bodyPrefix', 'x', 'frogs');
  assert.deepEqual(index.search('frog').map((h) => h.id), ['title', 'titlePrefix', 'heading', 'body', 'bodyPrefix'], 'enough of them: no guess');
  index.remove('title');
  put('heading', 'x', 'nothing left');
  assert.deepEqual(index.search('frog').map((h) => h.id), ['titlePrefix', 'body', 'bodyPrefix', 'bodyTypo']);
  assert.deepEqual(index.search(' ,; '), []);
});

test('every word is needed, and the extract shows the first one', () => {
  const index = new SearchIndex();
  index.put('a', { title: 'Walk', headings: [], modified: 0, body: `${'start '.repeat(40)}the Étang near the old mill ${'end '.repeat(40)}` });
  index.put('b', { title: 'Walk', headings: [], modified: 0, body: 'etang only' });
  const [hit, ...more] = index.search('etang MILL', { length: 80 });
  assert.deepEqual([hit.id, more], ['a', []]);
  assert.deepEqual(hit.marks.map(([from, to]) => hit.extract.slice(from, to)), ['Étang', 'mill']);
  assert.ok(hit.extract.startsWith('\u2026'));
  assert.deepEqual(hit.words, ['etang', 'mill']);
  assert.equal(extract('short', ['x'], 80).text, 'short');
});

test('sorting: numbers by value, dates newest first', () => {
  const notes = [{ id: 'a', title: 'Note 10', modified: 3, created: 1 }, { id: 'b', title: 'note 2', modified: 1, created: 3 }, { id: 'c', title: 'Écran', modified: 2, created: 2 }];
  const order = (sort) => sorted(notes, sort).map((n) => n.id).join('');
  assert.deepEqual([order('title'), order('modified'), order('created')], ['cba', 'acb', 'bca']);
  assert.ok(byTitle('a', 'A') !== 0);
});

// ── recipes ────────────────────────────────────────────────────────────────

test('what is under the heading and its sub-headings', () => {
  const note = `---
title: Cake
---
# Cake
Some words.
## Ingrédients (6 personnes)
- 200 g de **farine**
- [ ] 3 [oeufs](eggs.md)
### Pour la [[cream|crème]]
Pour servir :
1. 20 cl de crème
![](cake.png)
* _sel_
## Préparation
- mix
`;
  assert.deepEqual(ingredientsOf(note), ['200 g de farine', '3 oeufs', '20 cl de crème', 'sel']);
  assert.deepEqual(ingredientsOf('## INGREDIENTS:\nflour\r\n\n2 eggs\n# Method\nstir\n'), ['flour', '2 eggs']);
  assert.deepEqual(ingredientsOf('# Ingredients\n| what | how much |\n|---|---|\n| flour | 200 g |\n| milk |  |\n'), ['flour : 200 g', 'milk']);
  assert.deepEqual(ingredientsOf('# Shopping\n- milk\n```\n## Ingredients\n- not one\n```\n'), []);
  assert.deepEqual(ingredientsOf('## Ingredientsless\n- x\n'), []);
});

const FR = { ingredients: 'Ingrédients', steps: 'Recette' };

test('a recipe is a note with an “Ingredients” heading', () => {
  const recipes = ['# Crêpes\n\n## Ingrédients (4 personnes)\n- lait\n', '**x**\r\n### 🛒 INGREDIENTS:\r\n', '---\ntitle: x\n---\n# Ingredient\n', recipe('Crêpes', FR, [], '')];
  for (const r of recipes) assert.equal(isRecipe(r), true, r);
  const others = ['', '# Shopping\n- milk\n', 'The ingredients:\n- milk\n', '- ingredients\n', '```\n## Ingredients\n```\n', '## Ingredientsless\n', '---\n# Ingredients\n---\ntext\n'];
  for (const o of others) assert.equal(isRecipe(o), false, o);
});

test('nothing empty is ever sent', () => {
  assert.equal(recipe('Crêpes', FR, [], ' \n'), '# 🍽️ Crêpes\n\n## 🛒 Ingrédients\n\n\n## 🍳 Recette\n\n');
  for (const empty of ['-', '- ', '*', '+ ', '1.', '- [ ]', '- [ ] ', '- [x]', '[ ]', '> -', '---', '***', '- **  **', '☐']) {
    assert.deepEqual(ingredientsOf(`## Ingredients\n\n${empty}\n\n## Recipe\nstir\n`), [], empty);
    assert.deepEqual(selected(empty), [], empty);
    assert.deepEqual(ingredientsOf(`## Ingredients\n- milk\n${empty}\n`), ['milk'], empty);
    assert.deepEqual(ingredientsOf(`## Ingredients\n${empty}\n\nflour\n2 eggs\n`), ['flour', '2 eggs'], empty);
  }
});

const item = (name, quantity = '') => ({ name, quantity });

test('a recipe is written and read back with its quantities', () => {
  const items = [item('Farine', '250 g'), item('Sel'), item('Pâte : la meilleure', 'un  peu'), item(' '), item('2 grosses tomates', '1 kg')];
  const note = recipe('Crêpes', FR, items, 'Mélanger.\n\nCuire.\n');
  assert.equal(note, '# 🍽️ Crêpes\n\n## 🛒 Ingrédients\n\n- Farine : 250 g\n- Sel\n- Pâte - la meilleure : un peu\n- 2 grosses tomates : 1 kg\n\n## 🍳 Recette\n\n1. Mélanger.\n2. Cuire.\n');
  const read = ingredientsOf(note).map(splitLine);
  assert.deepEqual(read, [item('Farine', '250 g'), item('Sel'), item('Pâte - la meilleure', 'un peu'), item('2 grosses tomates', '1 kg')]);
  assert.equal(message(read.slice(0, 2)), '- Farine × 250 g\n- Sel');
});

test('steps are numbered unless they have their own marks', () => {
  const steps = (text) => recipe('Crêpes', FR, [], text).split('Recette\n\n')[1];
  assert.equal(steps('\n Mélanger 3 œufs.\r\n\r\n**Cuire** 1 h. \n'), '1. Mélanger 3 œufs.\n2. **Cuire** 1 h.\n');
  assert.equal(steps('200 g de farine suffisent.'), '200 g de farine suffisent.\n');
  for (const own of ['- Mélanger.\n- Cuire.', '1. Mélanger.\n2. Cuire.', '### Pâte\nMélanger.', 'Mélanger.\n\n> Un conseil', 'Cuire.\n![[photo.jpg]]']) assert.equal(steps(own), `${own}\n`);
});

test('a recipe says for how many it is, never as an ingredient', () => {
  for (const people of ['👥 **Pour 4 personnes**', 'For 1 person', 'Pour 6 personnes :']) {
    assert.deepEqual(ingredientsOf(`## Ingrédients\n\n${people}\n\nfarine\n2 parts de fromage\n`), ['farine', '2 parts de fromage'], people);
  }
  assert.equal(recipe('Crêpes', FR, [item('Sel')], 'Cuire.', 'Pour 4 personnes'), '# 🍽️ Crêpes\n\n## 🛒 Ingrédients\n\n👥 **Pour 4 personnes**\n\n- Sel\n\n## 🍳 Recette\n\nCuire.\n');
  assert.deepEqual(ingredientsOf(recipe('Crêpes', FR, [], '', 'Pour 4 personnes')), []);
  for (const good of ['', '1', '12', '999', '04']) assert.equal(isPeople(good), true, good);
  for (const bad of ['0', '000', '1000', '-1', '2,5', 'x', ' ']) assert.equal(isPeople(bad), false, bad);
});

test('quantities are taken apart, as recipes are written by hand', () => {
  const all = {
    '200 g de farine': ['farine', '200 g'], '150g sucre': ['sucre', '150g'], '360gr de haricots rouges': ['haricots rouges', '360gr'], '3 oeufs': ['oeufs', '3'],
    '2 grosses pommes': ['grosses pommes', '2'], "4 blancs d'œufs": ["blancs d'œufs", '4'], '1 c. à s. d’huile d’olive': ['huile d’olive', '1 c. à s.'],
    "4 cuil. à soupe huile d'olive": ["huile d'olive", '4 cuil. à soupe'], '1cuillère à café d’extrait de vanille': ['extrait de vanille', '1cuillère à café'],
    "6c. à soupe de flocons d'avoine": ["flocons d'avoine", '6c. à soupe'], '2 c a soupe de sucre': ['sucre', '2 c a soupe'], '1 c-a-cafe de sel': ['sel', '1 c-a-cafe'],
    '4 C à S de crème fraîche': ['crème fraîche', '4 C à S'], 'Cacao en poudre 4 c à s': ['Cacao en poudre', '4 c à s'], '2 gousse de vanilles': ['vanilles', '2 gousse'],
    "1/2 sachet d'agar agar": ['agar agar', '1/2 sachet'], '2.5 doses de vodka': ['vodka', '2.5 doses'], "12,5 cl + 25 cl d'eau": ['eau', '12,5 cl + 25 cl'],
    '70 g (environ 3,5 cuillères à soupe) de miel': ['miel', '70 g (environ 3,5 cuillères à soupe)'], '2 chorizo (1 fort 1 doux)': ['chorizo (1 fort 1 doux)', '2'],
    '1 jus de citron vert': ['jus de citron vert', '1'], 'Un bouchon de rhum': ['rhum', '1 bouchon'], 'Sucre 45 g': ['Sucre', '45 g'], 'Crème liquide 20 cl': ['Crème liquide', '20 cl'],
    'Lait 10\\*2=20': ['Lait', '10*2=20'], 'Pousse(s) de soja:200 g': ['Pousse(s) de soja', '200 g'], 'Sucre (50 g)': ['Sucre', '50 g'], 'Sel, poivre': ['Sel, poivre', ''],
    'Spaghetti (pour servir)': ['Spaghetti (pour servir)', ''], '7up': ['7up', ''], '2 noix': ['noix', '2'],
  };
  for (const [line, [name, quantity]] of Object.entries(all)) assert.deepEqual(splitLine(ingredientsOf(`## Ingredients\n- ${line}\n`)[0]), { name, quantity }, line);
});

test('the other recipes are proposed', () => {
  const notes = [
    "# Crêpes\n## Ingrédients\n- 250 g de farine\n- 3 œufs\n- 1 c. à s. d'huile d'olive\n", '# Cake\n## Ingrédients\n- Farine : 200 g\n- 3 oeufs\n- Olives vertes\n',
    '# Pain\n## Ingrédients\n- farine : 250 g\n- sel\n', '# Courses\n- 12 bougies\n',
  ];
  const all = known(notes.flatMap(ingredientsOf));
  assert.deepEqual(all.map((k) => k.name), ['farine', 'œufs', "huile d'olive", 'Olives vertes', 'sel']);
  assert.deepEqual(quantities(all, 'Farine'), ['250 g', '200 g']);
  assert.deepEqual(quantities(all, 'Oeuf'), ['3']);
  assert.deepEqual(quantities(all, 'sel'), []);
  assert.deepEqual(propose(all, 'Oli').map((k) => k.name), ['Olives vertes', "huile d'olive"]);
  assert.deepEqual(propose(all, 'oe').map((k) => k.name), ['œufs']);
  assert.equal(propose(all, '').length, 5);
});

test('a selection is taken as it is', () => {
  assert.deepEqual(selected('## Cream\n- milk\n- [x] 2 eggs\n'), ['milk', '2 eggs']);
  assert.deepEqual(selected('salt\npepper'), ['salt', 'pepper']);
});
