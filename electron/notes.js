'use strict';
/* The notes: folders, list, and the note, read or written. It uses the helpers of page.js; what is said of a note is
   put in as text, never as HTML. The read view is a frame of its own, and the editor comes from vendor/editor.js. */

const Notebook = (() => {
  const { bridge } = window;
  const by = (id) => document.getElementById(id);
  const PART = 200; // notes drawn at once
  let all = null; // the state of the notes, as the program says it
  let where = { folder: null, sort: 'modified', most: PART };
  let query = '';
  let note = null; // the one that is open: { id, rel, title, text, fixed, recipe, state, editing }
  let editor = null;
  let form = null; // the recipe being written: { folder, name, people, items, steps, second }
  let parts;
  let starting = false;

  // ── small parts ──────────────────────────────────────────────────────────

  const folderName = (rel) => (rel === null ? t('allNotes') : rel === '' ? t('loose') : rel.split('/').at(-1));
  const iconButton = (text, label, what, more = {}) => el('button.icon', { type: 'button', title: label, 'aria-label': label, onclick: what, ...more }, text);

  /** A button that opens a list of actions: [text, what to do, class] or null. [actions] may be asked for each time. */
  function menu(label, actions, { text = label, kind = '' } = {}) {
    const list = el('div.menu', { role: 'menu', hidden: true });
    const box = el('div.menu-box', {}, el(`button${kind}`, { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': label, title: label }, text), list);
    const [opener] = box.children;
    const close = (back) => {
      list.hidden = true;
      opener.setAttribute('aria-expanded', 'false');
      if (back) opener.focus();
    };
    opener.onclick = async () => {
      if (!list.hidden) return close(true);
      const items = (await actions()).filter(Boolean);
      if (!items.length) return;
      list.replaceChildren(...items.map(([name, what, more = '']) => el(`button${more && `.${more}`}`, { type: 'button', role: 'menuitem', onclick: () => { close(true); what(); } }, name)));
      list.hidden = false;
      opener.setAttribute('aria-expanded', 'true');
      list.firstChild.focus();
    };
    box.addEventListener('focusout', (e) => { if (!box.contains(e.relatedTarget)) close(false); });
    box.addEventListener('keydown', (e) => {
      if (list.hidden) return;
      if (e.key === 'Escape') close(true);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = [...list.children];
        items[(items.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
    return box;
  }

  /** The folders to choose from, in a <select>. */
  const folderChoice = (chosen, but = () => false) => el('select', { id: 'f-folder' }, ...[{ rel: '', depth: 0 }, ...all.folders].filter((f) => !but(f.rel))
    .map((f) => el('option', { value: f.rel, selected: f.rel === chosen }, `${'\u2003'.repeat(f.depth)}${folderName(f.rel)}`)));

  /** Asks for a name, and for a folder when [folder] is given. Resolves with { name, folder }, or null. */
  function askName(title, value, folder) {
    const name = el('input', { id: 'f-name', value, maxLength: 200, spellcheck: false, autocomplete: 'off' });
    const choice = folder !== undefined && folderChoice(folder);
    return dialog(title, [el('label', {}, el('span', {}, t('name')), name), choice && el('label', {}, el('span', {}, t('folders')), choice)], t('ok'), () => {
      name.select();
      return () => (name.value.trim() ? { name: name.value, folder: choice ? choice.value : undefined } : null);
    });
  }

  // ── folders and list ─────────────────────────────────────────────────────

  function drawFolders() {
    const row = (rel, count, f = {}) => el(`button.folder-row.d${Math.min(f.depth ?? 0, 6)}`, { type: 'button', 'aria-current': rel === where.folder && !query ? 'true' : 'false', 'data-rel': rel ?? ' ', onclick: () => choose(rel) },
      el('span.name', {}, folderName(rel)), f.shared && sign('shared', '', t('shared')), f.encrypted && sign('locked', '', t('encrypted')), el('span.count', {}, String(count)));
    const focus = parts.folders.contains(document.activeElement) ? document.activeElement.dataset.rel : null;
    parts.folders.replaceChildren(...[
      row(null, all.all), all.loose > 0 && row('', all.loose), ...all.folders.map((f) => row(f.rel, f.notes, f)),
      state.needsPhone && el('button.quiet.small', { type: 'button', onclick: () => showView('sync') }, t('encryptedAway')),
    ].filter(Boolean));
    if (focus !== null) [...parts.folders.children].find((b) => b.dataset.rel === focus)?.focus();
  }

  function choose(rel) {
    where = { ...where, folder: rel, most: PART };
    setQuery('');
    parts.list.scrollTop = 0;
    drawFolders();
    drawHead();
    list();
  }

  function setQuery(text) {
    query = text;
    if (parts.search.value !== text) parts.search.value = text;
  }

  const day = (at) => {
    const d = new Date(at);
    return d.toLocaleString(texts.dates, d.toDateString() === new Date().toDateString() ? { timeStyle: 'short' } : { dateStyle: 'medium' });
  };

  function marked(text, marks) {
    const out = [];
    let at = 0;
    for (const [from, to] of marks) {
      if (from < at) continue;
      out.push(text.slice(at, from), el('mark', {}, text.slice(from, to)));
      at = to;
    }
    return [...out, text.slice(at)];
  }

  function drawHead() {
    const { folder } = where;
    const own = folder && !query;
    const sort = el('select', { id: 'sort', 'aria-label': t('sort'), title: t('sort'), onchange: (e) => { where.sort = e.target.value; list(); } },
      ...[['modified', 'sortModified'], ['title', 'sortTitle'], ['created', 'sortCreated']].map(([v, k]) => el('option', { value: v, selected: v === where.sort }, t(k))));
    parts.head.replaceChildren(...[el('h2', {}, query ? t('found', { n: shownList.total }) : folderName(folder)), !query && sort, own && menu(`${t('menu')}: ${folderName(folder)}`, () => [
      [t('rename'), () => renameFolder(folder)], [t('moveTo'), () => moveTo(folder, true)], [t('showInFolder'), () => ask('noteShow', folder)], [t('delete'), () => removeFolder(folder), 'bad'],
    ], { text: '⋯', kind: '.icon' })].filter(Boolean));
  }

  let shownList = { total: 0, items: [] };
  let turn = 0;
  let drawnList = '';

  /** Asks for the list again, and draws it when it is another. */
  async function list() {
    const mine = ++turn;
    const asked = query;
    const r = asked ? await ask('notesSearch', asked) : await ask('notesList', where);
    if (mine !== turn || r.error) return;
    shownList = asked ? { total: r.hits.length, items: r.hits } : { total: r.total, items: r.notes };
    if (asked) drawHead();
    drawList();
  }

  function drawList() {
    const now = JSON.stringify([shownList, query, where, note?.rel, all.ready, all.gone, all.drafts, all.recipe, !!form, state.working && !shownList.total]);
    if (now === drawnList) return;
    drawnList = now;
    const card = (n) => el('li', {}, el('button.note-card', { type: 'button', 'data-rel': n.rel, 'aria-current': n.rel === note?.rel ? 'true' : 'false', onclick: () => openNote(n.rel, { words: n.words }) },
      el('span.name', {}, n.title), n.folder && (query || n.folder !== where.folder) ? el('span.in', {}, n.folder) : null,
      n.extract !== undefined ? el('span.lines', {}, ...marked(n.extract, n.marks)) : n.lines.length ? el('span.lines', {}, n.lines.join(' · ')) : null,
      n.at && el('span.when', {}, day(n.at))));
    const empty = query ? t('noResult') : !all.ready ? t('reading') : all.gone ? t('stopLocalGone') : state.working && !all.all ? t('coming') : !all.all ? t('noFolders') : t('emptyFolder');
    const notices = [
      ...all.drafts.filter((d) => d.rel !== note?.rel).map((d) => el('div.note', {}, el('p', {}, t('draft', { name: d.title })), el('div.row', {}, button(t('open'), () => openNote(d.rel, { edit: true }))))),
      all.recipe && !form && el('div.note', {}, el('p', {}, t('unfinished', { name: all.recipe.name })), el('div.row', {}, button(t('goOn'), () => startRecipe(all.recipe)))),
    ].filter(Boolean);
    const focus = parts.list.contains(document.activeElement) ? document.activeElement.dataset.rel : null;
    const at = parts.list.scrollTop;
    parts.list.replaceChildren(...[...notices, shownList.items.length ? el('ul.cards', {}, ...shownList.items.map(card)) : el('p.soft.empty', {}, empty),
      !query && shownList.items.length < shownList.total && button(t('more'), more)].filter(Boolean));
    parts.list.scrollTop = at;
    if (focus) cards().find((c) => c.dataset.rel === focus)?.focus();
  }

  const cards = () => [...parts.list.querySelectorAll('.note-card')];
  function more() {
    where.most += PART;
    return list();
  }

  /** Up and down in the list; and from the search field into it. */
  function walk(e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = cards();
    const next = rows.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1);
    if (e.target === parts.search && e.key === 'ArrowUp') return;
    e.preventDefault();
    if (next < 0) parts.search.focus();
    else if (rows[next]) rows[next].focus();
    else if (shownList.items.length < shownList.total && !query) more().then(() => cards()[next]?.focus());
  }

  // ── the read view ────────────────────────────────────────────────────────

  const reader = (() => {
    const waiting = new Map();
    let ready = null;
    let done;
    let count = 0;
    window.addEventListener('message', (e) => {
      if (e.source !== parts.frame.contentWindow) return;
      const m = e.data;
      if (m?.ready) done();
      else if (m?.key) keys({ key: String(m.key), ctrlKey: !!m.ctrl, preventDefault() {} });
      else {
        waiting.get(m?.id)?.(m.result);
        waiting.delete(m?.id);
      }
    });
    const start = () => (ready ??= new Promise((r) => {
      done = r;
      parts.frame.src = all.reader;
    }));
    return {
      async call(call, args = [], top = false) {
        await start();
        const id = ++count;
        const answer = new Promise((r) => { waiting.set(id, r); });
        parts.frame.contentWindow.postMessage({ id, call, args, top }, '*');
        return answer;
      },
    };
  })();
  const darkness = matchMedia('(prefers-color-scheme: dark)');

  /** Draws the note as it is; [words]: found by the search. [top]: from its beginning. */
  async function render({ words = [], top = false } = {}) {
    const mine = note;
    const seen = await ask('noteView', mine.id, mine.text);
    if (mine !== note || mine.editing || seen.error) return;
    mine.recipe = seen.recipe;
    reader.call('render', [{ body: seen.body, dark: darkness.matches, words, tick: mine.fixed ? '' : all.token, labels: { broken: t('missingFile'), web: t('showWeb') } }], top);
    if (words.length) finder(words.join(' '));
  }

  /** The bar to find in the note; [text]: what the search found already. */
  function finder(text = null) {
    parts.find.hidden = false;
    const field = by('f-find');
    if (text !== null) {
      field.value = text;
      by('find-at').textContent = '';
      reader.call('step', [1]).then(() => reader.call('step', [-1])).then((at) => { by('find-at').textContent = at; });
    } else {
      field.focus();
      field.select();
    }
  }
  const step = (n) => reader.call('step', [n]).then((at) => { by('find-at').textContent = at; });
  async function find(text) {
    await reader.call('find', [[text], false]);
    await step(1);
  }
  function closeFind() {
    if (parts.find.hidden) return false;
    parts.find.hidden = true;
    by('f-find').value = '';
    by('find-at').textContent = '';
    reader.call('clearFind');
    return true;
  }

  async function outline() {
    const headings = await reader.call('outline');
    if (!Array.isArray(headings) || !headings.length) {
      say(t('noHeading'));
      return [];
    }
    return headings.map((h, i) => [String(h.text), () => { reader.call('goHeading', [i]); }, `h${Number(h.level)}`]);
  }

  // ── the note ─────────────────────────────────────────────────────────────

  /** What is on the right: 'nothing', 'note' or 'form'. On a narrow window, it takes the place of the list. */
  function show(what) {
    by('notes').classList.toggle('has-note', what !== 'nothing');
    parts.empty.hidden = what !== 'nothing';
    parts.form.hidden = what !== 'form';
    parts.bar.hidden = what !== 'note';
    parts.tools.hidden = !(what === 'note' && note.editing);
    parts.edit.hidden = !(what === 'note' && note.editing);
    parts.frame.hidden = !(what === 'note' && !note.editing);
    if (what !== 'note' || note.editing) parts.find.hidden = true;
    parts.gone.hidden = !(what === 'note' && note.state === 'gone');
  }

  function drawBar() {
    parts.title.textContent = note.title;
    parts.title.title = note.rel;
    parts.mode.textContent = t(note.editing ? 'read' : 'edit');
    parts.finding.hidden = false;
    parts.outline.hidden = note.editing;
    parts.gone.hidden = note.state !== 'gone';
    drawSaved();
  }

  function drawSaved() {
    const kept = note.state === 'kept' && !note.soon;
    parts.saved.className = kept ? 'bad small' : 'soft small';
    parts.saved.textContent = kept ? t('notSaved') : !note.editing || note.state === 'gone' ? '' : t(first ? 'saving' : 'saved');
  }

  async function openNote(rel, { words = [], edit = false } = {}) {
    if (note?.rel === rel && !edit) {
      if (words.length && !note.editing) render({ words });
      return;
    }
    await leave();
    const r = await ask('noteOpen', rel);
    if (r.error) return;
    if (!r.id) return say(t('cannotGone'));
    if (note) await leave(); // another was opened meanwhile
    form = null;
    note = { ...r, state: 'saved', editing: false };
    if (r.draft) await save();
    if (!note) return;
    closeFind();
    if ((edit || r.draft) && !note.fixed) startEditing();
    else {
      show('note');
      drawBar();
      render({ words, top: true });
    }
    drawList();
  }

  /** The note is saved and let go. */
  async function leave() {
    const mine = note;
    if (!mine) return;
    await save();
    if (note !== mine) return;
    clearTimeout(timer);
    stopEditing();
    note = null;
    ask('noteClose', mine.id);
  }

  async function closeNote({ saved = true } = {}) {
    const from = note?.rel;
    if (saved) await leave();
    else if (note) {
      clearTimeout(timer);
      stopEditing();
      ask('noteClose', note.id);
      note = null;
    }
    show('nothing');
    drawList();
    cards().find((c) => c.dataset.rel === from)?.focus();
  }

  // ── writing ──────────────────────────────────────────────────────────────

  let timer = null;
  let first = 0; // when what is not saved yet began
  let saving = null;
  let again = false;

  function startEditing() {
    stopEditing();
    note.editing = true;
    show('note');
    drawBar();
    editor = Editor.create({
      parent: parts.edit, text: note.text, label: t('editorLabel'), changed: typed,
      phrases: {
        Find: t('findInNote'), next: t('nextMatch'), previous: t('previousMatch'), all: t('allMatches'), 'match case': t('matchCase'), regexp: t('regexp'), 'by word': t('byWord'),
        Replace: t('replaceWord'), replace: t('replaceWord'), 'replace all': t('replaceAll'), close: t('close'),
      },
    });
    editor.focus();
  }

  function stopEditing() {
    editor?.destroy();
    editor = null;
    first = 0;
    if (note) note.editing = false;
  }

  async function toggle() {
    if (!note) return;
    if (!note.editing) {
      if (note.fixed) return say(t('notText'));
      closeFind();
      return startEditing();
    }
    const mine = note;
    await save();
    if (mine !== note) return;
    clearTimeout(timer);
    stopEditing();
    show('note');
    drawBar();
    render({ top: true });
    parts.mode.focus();
  }

  /** Saved soon after the last key, and not much later than the first. */
  function typed() {
    const now = Date.now();
    if (!first) {
      first = now;
      drawSaved();
    }
    clearTimeout(timer);
    timer = setTimeout(save, Math.max(0, Math.min(700, first + 3000 - now)));
  }

  /** The file holds what is here, and this shows what the file has: also asked for when the file may have changed. */
  function save() {
    if (saving) again = true;
    else {
      saving = (async () => {
        do {
          again = false;
          await once();
        } while (again);
      })().finally(() => { saving = null; });
    }
    return saving;
  }

  async function once() {
    const mine = note;
    if (!mine || mine.leaving) return;
    clearTimeout(timer);
    const began = first;
    first = 0;
    const sent = editor ? editor.send() : mine.text;
    const r = await bridge.notePut(mine.id, sent).catch(() => ({ error: 'other' }));
    if (mine !== note) return;
    if (r.error) {
      // It was not even put aside: it stays in the editor and is tried again.
      first ||= began || Date.now();
      Object.assign(mine, { state: 'kept', soon: false });
      editor?.land(sent);
      timer = setTimeout(save, 4000);
      return drawBar();
    }
    take(sent, r);
  }

  /** What the program answered to the text [sent]. */
  function take(sent, r) {
    if (r.state === 'closed') return closeNote({ saved: false });
    editor?.land(r.text);
    const other = r.text !== note.text;
    const moved = r.rel !== note.rel;
    Object.assign(note, { rel: r.rel, title: r.title, text: r.text, fixed: r.fixed, state: r.state, soon: r.soon });
    if (r.told) say(t(`told${big(r.told)}`, { name: r.title, copy: r.copy }));
    if (r.soon || r.state === 'kept') timer = setTimeout(save, r.soon ? 500 : 4000);
    if (note.fixed && note.editing) { // replaced by something that is not text
      stopEditing();
      show('note');
      say(t('notText'));
    }
    drawBar();
    if (!note.editing && (other || moved)) render();
    if (moved) drawList();
  }

  async function putBack() {
    const sent = editor ? editor.send() : note.text;
    const r = await ask('notePutBack', note.id, sent);
    if (!r.error && note) take(sent, r);
  }

  async function tick({ line, checked }) {
    const mine = note;
    if (!mine || mine.editing) return;
    if (saving) await saving;
    const r = await ask('noteTick', mine.id, line, checked);
    if (mine !== note) return;
    if (r.error) return render();
    // The box shows it already: the note is not drawn again.
    if (r.ticked) {
      Object.assign(mine, { text: r.text, state: r.state, soon: r.soon });
      if (r.state === 'kept') timer = setTimeout(save, r.soon ? 500 : 4000);
      drawBar();
    } else {
      take(mine.text, r);
      render();
    }
  }

  // ── new, rename, move, delete ────────────────────────────────────────────

  async function add(kind) {
    const title = t({ note: 'blankNote', recipe: 'recipe', folder: 'addFolder' }[kind]);
    const got = await askName(title, '', where.folder ?? '');
    if (!got) return;
    if (kind === 'recipe') return startRecipe({ ...got, people: '', items: [], steps: '' });
    const r = await ask(kind === 'folder' ? 'folderNew' : 'noteNew', got.folder, got.name);
    if (r.error) return;
    if (kind === 'folder') choose(r.rel);
    else openNote(r.rel, { edit: true });
  }

  /** Renamed or moved by the program: what is shown follows. */
  async function follow(r) {
    if (r.error || !r.rel) return;
    if (note) await save();
    list();
  }

  async function renameNote() {
    const got = await askName(t('rename'), note.title);
    if (!got) return;
    await save();
    follow(await ask('noteRename', note.rel, got.name));
  }

  async function renameFolder(rel) {
    const got = await askName(t('rename'), folderName(rel));
    if (got) followFolder(rel, await ask('folderRename', rel, got.name));
  }

  async function followFolder(rel, r) {
    if (r.error || !r.rel || r.rel === rel) return;
    choose(r.rel);
    await follow(r);
    say(t('mayAsk'));
  }

  async function moveTo(rel, isFolder) {
    const from = rel.split('/').slice(0, -1).join('/');
    const but = (f) => f === from || (isFolder && (f === rel || f.startsWith(`${rel}/`)));
    if (!['', ...all.folders.map((f) => f.rel)].some((f) => !but(f))) return say(t('noOtherFolder'));
    const choice = folderChoice(null, but);
    const to = await dialog(t('moveTo'), [el('label', {}, el('span', {}, t('folders')), choice)], t('move'), () => () => ({ folder: choice.value }));
    if (!to) return;
    await save();
    if (isFolder) followFolder(rel, await ask('folderMove', rel, to.folder));
    else if (note) follow(await ask('noteMove', note.rel, to.folder)); // its name since save()
  }

  async function removeNote() {
    const mine = note;
    await save(); // the trash gets the last text
    mine.leaving = true;
    const r = await ask('noteDelete', mine.rel);
    mine.leaving = false;
    if (r.done && mine === note) closeNote({ saved: false });
  }

  async function removeFolder(rel) {
    const mine = note?.rel.startsWith(`${rel}/`) ? note : null;
    await save();
    if (mine) mine.leaving = true;
    const r = await ask('folderDelete', rel);
    if (mine) mine.leaving = false;
    if (!r.done) return;
    if (mine) closeNote({ saved: false });
    choose(null);
    say(t('mayAsk'));
  }

  // ── recipes ──────────────────────────────────────────────────────────────

  async function sendIngredients() {
    const text = editor ? editor.text() : note.text;
    const r = await ask('ingredients', text, editor?.selected() ?? '');
    if (r.error) return;
    if (!r.items.length) return say(t('noIngredients'));
    const boxes = r.items.map((i) => el('input', { type: 'checkbox', checked: true }));
    const chosen = await dialog(t('sendIngredients'), [el('p.soft.small', {}, t('sendHow')), el('div.ticks', {}, ...r.items.map((i, n) => el('label.check', {}, boxes[n], i.quantity ? `${i.name} – ${i.quantity}` : i.name)))],
      t('copy'), () => () => r.items.filter((_, n) => boxes[n].checked));
    if (!chosen?.length) return;
    if (!(await ask('ingredientsCopy', chosen)).error) say(t('copied'));
  }

  /** A field that proposes: [find] gives the names for what is typed; [picked] is called once one was taken. */
  function proposing(field, find, picked) {
    const id = `${field.id}-list`;
    const options = el('div.options', { id, role: 'listbox', hidden: true });
    let at = -1;
    let mine = 0;
    const close = () => {
      options.hidden = true;
      at = -1;
      field.setAttribute('aria-expanded', 'false');
      field.removeAttribute('aria-activedescendant');
    };
    const pick = (text) => {
      field.value = text;
      field.dispatchEvent(new Event('change'));
      close();
      picked();
    };
    const offer = async () => {
      const turn_ = ++mine;
      const found = (await find(field.value)).filter((f) => f !== field.value);
      if (turn_ !== mine || document.activeElement !== field) return;
      options.replaceChildren(...found.map((f, n) => el('div', { id: `${id}-${n}`, role: 'option', onmousedown: (e) => { e.preventDefault(); pick(f); } }, f)));
      at = -1;
      options.hidden = !found.length;
      field.setAttribute('aria-expanded', String(!!found.length));
    };
    const move = (n) => {
      const all_ = [...options.children];
      at = (at + n + all_.length) % all_.length;
      all_.forEach((o, i) => o.setAttribute('aria-selected', String(i === at)));
      field.setAttribute('aria-activedescendant', all_[at].id);
      all_[at].scrollIntoView({ block: 'nearest' });
    };
    for (const [k, v] of Object.entries({ role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': id })) field.setAttribute(k, v);
    field.addEventListener('input', offer);
    field.addEventListener('focus', offer);
    field.addEventListener('blur', () => { mine++; close(); });
    field.addEventListener('keydown', (e) => {
      if (options.hidden) {
        if (e.key === 'Enter') { e.preventDefault(); picked(); }
        return;
      }
      if (e.key === 'ArrowDown') move(1);
      else if (e.key === 'ArrowUp') move(at < 0 ? 0 : -1);
      else if (e.key === 'Enter') {
        if (at >= 0) pick(options.children[at].textContent);
        else { close(); picked(); }
      } else if (e.key === 'Escape') close();
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
    return el('div.combo', {}, field, options);
  }

  let rows = 0;
  let keeping = null;
  function keepForm(now = false) {
    clearTimeout(keeping);
    keeping = null;
    if (!form) return undefined;
    if (now) return ask('recipeKeep', form);
    keeping = setTimeout(() => keepForm(true), 500);
    return undefined;
  }

  async function startRecipe(what) {
    await leave();
    form = { ...what, people: what.people ?? '', items: what.items.length ? what.items : [{ name: '', quantity: '' }], second: false };
    drawForm();
    drawList();
    (form.people || form.items[0].name ? parts.form.querySelector('.ingredient input') : by('f-people'))?.focus();
  }

  function ingredientRow(item) {
    const n = ++rows;
    const field = (key, label) => {
      const f = el('input', { id: `f-${key}-${n}`, value: item[key], placeholder: label, 'aria-label': label, spellcheck: false, autocomplete: 'off' });
      const set = () => { item[key] = f.value; keepForm(); };
      f.addEventListener('input', set);
      f.addEventListener('change', set);
      return f;
    };
    const [name, quantity] = [field('name', t('ingredient')), field('quantity', t('quantity'))];
    const line = el('div.ingredient', {},
      proposing(name, async (typed_) => (typed_ ? (await ask('recipePropose', typed_)).names ?? [] : []), () => quantity.focus()),
      // Every quantity known for this ingredient, before anything is typed.
      proposing(quantity, async (typed_) => ((await ask('recipeQuantities', name.value)).all ?? []).filter((q) => q.toLowerCase().startsWith(typed_.toLowerCase())), () => {
        const next = line.nextElementSibling ?? addIngredient();
        next.querySelector('input').focus();
      }),
      iconButton('✕', t('removeIngredient'), () => {
        form.items.splice(form.items.indexOf(item), 1);
        const near = line.nextElementSibling ?? line.previousElementSibling;
        line.remove();
        (near ?? addIngredient()).querySelector('input').focus();
        keepForm();
      }));
    return line;
  }

  function addIngredient() {
    const item = { name: '', quantity: '' };
    form.items.push(item);
    const line = ingredientRow(item);
    by('ingredients').append(line);
    return line;
  }

  function drawForm() {
    show('form');
    const steps = el('textarea', { id: 'f-steps', value: form.steps, placeholder: t('stepsHint'), 'aria-label': t('askSteps'), oninput: (e) => { form.steps = e.target.value; keepForm(); } });
    const people = el('input', {
      id: 'f-people', value: form.people, inputMode: 'numeric', maxLength: 3, placeholder: t('peopleNumber'), 'aria-label': t('askPeople'), autocomplete: 'off',
      oninput: (e) => { form.people = e.target.value.trim(); keepForm(); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); parts.form.querySelector('.ingredient input').focus(); } },
    });
    const turnTo = (second) => {
      // A recipe may not say for how many it is, but "0" or "a few" is no number. As isPeople.
      if (second && form.people && !(/^\d{1,3}$/.test(form.people) && Number(form.people) > 0)) {
        people.focus();
        say(t('peopleInvalid'));
        return;
      }
      form.second = second;
      drawForm();
      (second ? by('f-steps') : parts.form.querySelector('.ingredient input'))?.focus();
    };
    parts.form.replaceChildren(
      el('h2', {}, form.name),
      ...(form.second ? [el('h3', {}, t('askSteps')), steps] : [
        el('h3', {}, t('askPeople')), el('p.soft.small', {}, t('askPeopleHow')), people,
        el('h3', {}, t('askIngredients')), el('p.soft.small', {}, t('askIngredientsHow')), el('div', { id: 'ingredients' }, ...form.items.map(ingredientRow)),
        el('div.row', {}, button(t('addIngredient'), () => addIngredient().querySelector('input').focus())),
      ]),
      el('div.row.end', {}, button(t('cancel'), dropRecipe, 'quiet'), el('span.grow'), form.second && button(t('tourBack'), () => turnTo(false)),
        form.second ? button(t('save'), saveRecipe, 'main', { id: 'recipe-save' }) : button(t('tourNext'), () => turnTo(true), 'main')));
  }

  async function dropRecipe() {
    const said = form.people || form.steps.trim() || form.items.some((i) => i.name.trim() || i.quantity.trim());
    if (said && !(await dialog(t('leaveRecipe'), [], t('leave'), () => () => true))) return;
    form = null;
    clearTimeout(keeping);
    await ask('recipeKeep', null);
    all.recipe = null;
    show('nothing');
    drawList();
  }

  async function saveRecipe() {
    const unnamed = form.items.findIndex((i) => !i.name.trim() && i.quantity.trim());
    if (unnamed >= 0) {
      form.second = false;
      drawForm();
      by('ingredients').children[unnamed].querySelector('input').focus();
      return say(t('noIngredientName'));
    }
    clearTimeout(keeping);
    const r = await ask('recipeSave', form);
    if (r.error) return undefined;
    form = null;
    all.recipe = null;
    return openNote(r.rel);
  }

  // ── keys ─────────────────────────────────────────────────────────────────

  function keys(e) {
    if (by('notes').hidden || document.querySelector('dialog[open]')) return;
    const key = e.key.toLowerCase();
    const does = e.ctrlKey || e.metaKey ? {
      k: () => { parts.search.focus(); parts.search.select(); }, n: () => add('note'), s: () => save(),
      e: note && toggle, f: note && (() => (note.editing ? editor.find() : finder())),
    }[key] : { f2: note && renameNote, escape: () => (closeFind() ? undefined : query && (setQuery(''), choose(where.folder))) }[key];
    if (!does || e.altKey || e.defaultPrevented) return;
    e.preventDefault();
    does();
  }

  // ── all together ─────────────────────────────────────────────────────────

  function build() {
    const tool = (text, label, what, more) => iconButton(text, t(label), what, more);
    const act = (text, label, action) => tool(text, label, () => editor.act(action));
    parts = {
      folders: el('nav.folder-list', { 'aria-label': t('folders') }),
      search: el('input', { id: 'f-search', type: 'search', placeholder: t('searchHint'), 'aria-label': t('searchHint'), spellcheck: false }),
      head: el('div.list-head'),
      list: el('div.list', { id: 'list' }),
      title: el('h2'),
      saved: el('span.soft.small', { id: 'saved' }),
      mode: button('', toggle, 'main', { id: 'mode' }),
      finding: tool(sign('find'), 'findInNote', () => (note.editing ? editor.find() : finder())),
      outline: menu(t('outline'), outline, { text: '☰', kind: '.icon' }),
      empty: el('div.nothing', {}, el('p', {}, t('chooseNote')), el('p.soft.small', {}, t('shortcuts'))),
      gone: el('div.note', { role: 'alert' }, el('p', {}, t('noteGone')), el('div.row', {}, button(t('putBack'), putBack, 'main'), button(t('close'), () => closeNote()))),
      tools: el('div.tools', { role: 'toolbar', 'aria-label': t('edit') },
        tool('↶', 'undo', () => editor.undo()), tool('↷', 'redo', () => editor.redo()), act('H', 'toolHeading', 'heading'), act('B', 'toolBold', 'bold'), act('•', 'toolList', 'list'),
        act('☑', 'toolCheckbox', 'checkbox'), act('▦', 'toolTable', 'table'), act('</>', 'toolCode', 'code'), act('🔗\uFE0E', 'toolLink', 'link')),
      find: el('div.tools', { hidden: true },
        el('input', { id: 'f-find', 'aria-label': t('findInNote'), placeholder: t('findInNote'), spellcheck: false, oninput: (e) => find(e.target.value), onkeydown: (e) => { if (e.key === 'Enter') step(e.shiftKey ? -1 : 1); } }),
        el('span.soft.small', { id: 'find-at', role: 'status' }), tool('↑', 'previousMatch', () => step(-1)), tool('↓', 'nextMatch', () => step(1)), tool('✕', 'close', closeFind)),
      // Nothing but scripts, and those of the program only: see docs/DESIGN.md, "The read view, apart".
      frame: el('iframe', { id: 'reader', sandbox: 'allow-scripts', title: t('editorLabel'), hidden: true }),
      edit: el('div', { id: 'editor', hidden: true }),
      form: el('div.form', { hidden: true }),
    };
    parts.bar = el('div.note-bar', {}, tool('‹', 'backToList', () => closeNote(), { id: 'back' }), el('div.grow', {}, parts.title, parts.saved), parts.finding, parts.outline, parts.mode,
      menu(t('menu'), async () => {
        const text = editor ? editor.text() : note.text;
        const { recipe } = await ask('noteView', note.id, text);
        const folds = !note.editing && [[t('foldAll'), () => reader.call('foldAll', [true])], [t('unfoldAll'), () => reader.call('foldAll', [false])]];
        return [recipe && [t('sendIngredients'), sendIngredients], [t('rename'), renameNote], [t('moveTo'), () => moveTo(note.rel, false)], ...(folds || []), [t('showInFolder'), () => ask('noteShow', note.rel)], [t('delete'), removeNote, 'bad']];
      }, { text: '⋯', kind: '.icon' }));
    parts.search.addEventListener('input', () => {
      const had = !!query;
      setQuery(parts.search.value);
      if (had !== !!query) drawFolders();
      if (!query) drawHead();
      list();
    });
    parts.search.addEventListener('keydown', (e) => { if (e.key === 'Enter') cards()[0]?.click(); });
    const middle = el('section.middle', { 'aria-label': t('title') }, el('div.search', {}, parts.search), parts.head, parts.list);
    middle.addEventListener('keydown', walk);
    by('notes').replaceChildren(
      el('section.side', {}, menu(t('addNew'), () => [[t('blankNote'), () => add('note')], [t('recipe'), () => add('recipe')], [t('addFolder'), () => add('folder')]], { text: `+ ${t('addNew')}`, kind: '.main' }), parts.folders),
      middle, el('section.right', { 'aria-label': t('editorLabel') }, parts.bar, parts.gone, parts.tools, parts.find, parts.empty, parts.frame, parts.edit, parts.form));
  }

  function told(now) {
    const other = all.folder !== now.folder;
    all = { ...all, ...now };
    if (other) {
      closeNote({ saved: false });
      form = null;
      where = { ...where, folder: null, most: PART };
      setQuery('');
    }
    if (where.folder && !all.folders.some((f) => f.rel === where.folder)) where.folder = null;
    drawFolders();
    drawHead();
    list();
    if (note) save(); // the file may have changed
  }

  async function wants(m) {
    if (m.say) say(m.say);
    else if (m.open) openNote(m.open);
    else if (m.key) reader.call('webImage', [m.url, m.key]);
    else if ('line' in m) tick(m);
  }

  return {
    async start() {
      if (starting) return;
      starting = true;
      all = await ask('notesState');
      build();
      show('nothing');
      drawFolders();
      drawHead();
      list();
      bridge.onNotes(told);
      bridge.onReader(wants);
      document.addEventListener('keydown', keys);
      darkness.addEventListener('change', () => { if (note && !note.editing) render(); });
      window.addEventListener('focus', () => { ask('notesRefresh'); });
      window.addEventListener('blur', () => { if (first) save(); });
    },
    /** Before something else is shown or done, and before the window closes. */
    async save() {
      await save();
      await keepForm(true);
    },
    /** The folder is no longer used. */
    stop() {
      if (parts && note) closeNote({ saved: false });
    },
    /** The state of the account changed. */
    redraw() {
      if (!parts) return;
      drawFolders();
      drawList();
    },
  };
})();
