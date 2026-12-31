'use strict';
/* The page: drawn anew from the state each time it changes. All texts are put in as text, never as HTML. */

const SIGNS = {
  find: 'M10,3a7,7 0 1,0 4.3,12.5l5,5 1.6,-1.6 -5,-5A7,7 0 0,0 10,3zM10,5.2a4.8,4.8 0 1,1 0,9.6a4.8,4.8 0 0,1 0,-9.6z',
  folder: 'M10,4H4a2,2 0 0,0 -2,2v12a2,2 0 0,0 2,2h16a2,2 0 0,0 2,-2V8a2,2 0 0,0 -2,-2h-8z',
  locked: 'M7,10 V7 a5,5 0 0 1 10,0 v3 h1 a2,2 0 0 1 2,2 v7 a2,2 0 0 1 -2,2 H6 a2,2 0 0 1 -2,-2 v-7 a2,2 0 0 1 2,-2 z M9,10 h6 V7 a3,3 0 0 0 -6,0 z',
  shared: 'M16,11c1.66,0 2.99,-1.34 2.99,-3S17.66,5 16,5s-3,1.34 -3,3 1.34,3 3,3zM8,11c1.66,0 2.99,-1.34 2.99,-3S9.66,5 8,5 5,6.34 5,8s1.34,3 3,3zM8,13c-2.33,0 -7,1.17 -7,3.5V19h14v-2.5C15,14.17 10.33,13 8,13zM16,13c-0.29,0 -0.62,0.02 -0.97,0.05 1.16,0.84 1.97,1.97 1.97,3.45V19h6v-2.5c0,-2.33 -4.67,-3.5 -7,-3.5z',
};
const main = document.getElementById('main');
let texts;
let state;
const ui = { view: null, settings: false, other: false, pairing: null, later: false, refused: null, typed: {} };
let drawn = '';

const t = (key, values = {}) => (texts.all[key] ?? key).replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all);

/** el('button.main', { onclick }, 'text', child, null...) */
function el(what, more = {}, ...inside) {
  const [tag, ...classes] = what.split('.');
  const e = document.createElement(tag);
  if (classes.length) e.className = classes.join(' ');
  for (const [k, v] of Object.entries(more)) {
    if (k.startsWith('on') || k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...inside.filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}

/** A sign, with a label beside it, or with a [title] only. */
function sign(name, label, title) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', SIGNS[name]);
  svg.append(path);
  if (title) return el(`span.chip.bare.${name}`, { role: 'img', 'aria-label': title, title }, svg);
  return label ? el(`span.chip.${name}`, {}, svg, label) : svg;
}

let quiet;
function say(text) {
  const said = document.getElementById('said');
  said.textContent = text;
  clearTimeout(quiet);
  quiet = setTimeout(() => { said.textContent = ''; }, 9000);
}

const big = (s) => s[0].toUpperCase() + s.slice(1);
const problem = (code) => texts.all[`cannot${big(code)}`] ?? t(/^E(BUSY|PERM|ACCES|EXIST|NOENT|NOTEMPTY|ROFS)$/.test(code) ? 'cannotNow' : { offline: 'stopOffline', denied: 'stopDenied', busy: 'stopBusy', server: 'stopServer' }[code] ?? 'stopOther');

/** A question of the page itself. Resolves with what [opened]'s own answer gives, or null; [only]: nothing to cancel. */
function dialog(title, inside, action, opened, only = false) {
  return new Promise((done) => {
    let value = null;
    let answer;
    const box = el('dialog', { 'aria-label': title, onclose: () => { box.remove(); done(value); } },
      el('form', { onsubmit: (e) => {
        e.preventDefault();
        value = answer();
        if (value) box.close();
      } }, el('h2', {}, title), ...inside, el('div.row.end', {}, !only && el('button', { type: 'button', onclick: () => box.close() }, t('cancel')), el('button.main', { type: 'submit' }, action))));
    document.body.append(box);
    box.showModal();
    answer = opened();
  });
}

/** Asks the program; an error is told. */
async function ask(name, ...args) {
  const r = await window.bridge[name](...args);
  if (r.error) say(problem(r.error));
  return r;
}

const button = (text, what, kind = '', more = {}) => el(`button${kind && `.${kind}`}`, { type: 'button', id: `b-${text.replace(/\W+/g, '-')}`, onclick: what, ...more }, text);

async function choose(how) {
  const r = await ask(how);
  ui.refused = r.refuse ? t(`refuse${r.refuse[0].toUpperCase()}${r.refuse.slice(1)}`) : null;
  draw(true);
}

async function pair() {
  ui.pairing = await ask('pair');
  if (ui.pairing.error) ui.pairing = null;
  ui.settings = false;
  draw(true);
}

function endPairing() {
  ui.pairing = null;
  ask('pairShown', false);
  draw(true);
}

// ── the first steps ────────────────────────────────────────────────────────

const heading = (n, title) => [el('p.step', {}, t('step', { n })), el('h2', {}, title)];
const done = (text) => el('section.card.done', {}, el('h2', {}, `✓ ${text}`));
const later = (n, title) => el('section.card.done', {}, el('p.step', {}, t('step', { n })), el('h2', {}, title));

const field = (key, label, more = {}) => el('label', {}, el('span', {}, label), el('input', { id: `f-${key}`, value: ui.typed[key] ?? '', spellcheck: false, oninput: (e) => { ui.typed[key] = e.target.value; }, ...more }));

function signInCard() {
  if (state.signingIn) return el('section.card', {}, ...heading(1, t('signInTitle')), el('p', {}, t('signInWait')), button(t('cancel'), () => ask('giveUp')));
  return el('section.card', {}, ...heading(1, t('signInTitle')), el('p', {}, t('signInText')),
    el('div.row', {}, button(t('signIn'), () => ask('signIn', ui.typed.server), 'main')),
    el('details', { open: ui.other, ontoggle: (e) => { ui.other = e.target.open; } }, el('summary', {}, t('otherWay')),
      field('server', t('server'), { placeholder: 'https://murena.io' }), field('login', t('login'), { autocomplete: 'off' }), field('password', t('appPassword'), { type: 'password', autocomplete: 'off' }),
      button(t('signInWith'), async () => {
        const { server, login, password } = ui.typed;
        const r = await ask('signInWith', { server, login, password });
        if (!r.error) ui.typed = {};
      })));
}

function folderCard(first = true) {
  return el('section.card', {}, ...(first ? heading(2, t('folderTitle')) : [el('h2', {}, t('folderTitle'))]), el('p', {}, t('folderText')),
    ui.refused && el('p.bad', { role: 'alert' }, ui.refused),
    state.suggested && el('p.path', {}, state.suggested),
    el('div.row', {}, state.suggested && button(t('folderUse'), () => choose('useSuggested'), 'main'), button(t('folderPick'), () => choose('pickFolder'), state.suggested ? '' : 'main')),
    el('p.soft.small', {}, t('folderNot')),
    state.oldCopy && el('p.soft.small', {}, t('oldCopy', { folder: state.oldCopy })));
}

function pairCard() {
  return el('section.card', {}, ...(state.needsPhone ? heading(3, t('phoneTitle')) : [el('h2', {}, t('phoneTitle'))]),
    state.needsPhone && el('p', {}, t('phoneNeed')),
    el('div.pair', {}, el('img', { src: ui.pairing.qr, alt: t('qrAlt') }),
      el('ol', {}, el('li', {}, t('phone1'), el('p.other', {}, t('phone1Older'))), el('li', {}, t('phone2'), el('span.code', {}, `${ui.pairing.code.slice(0, 3)} ${ui.pairing.code.slice(3)}`)), el('li', {}, t('phone3')))),
    el('div.row', {}, el('span.soft.grow', { role: 'status' }, t('phoneWait')), button(t('phoneLater'), () => { ui.later = true; endPairing(); })));
}

// ── the notes ──────────────────────────────────────────────────────────────

function holdText(f) {
  if (f.hold === 'noKey') return t(state.paired ? 'holdNoKeyPaired' : 'holdNoKey');
  return t(`hold${big(f.hold)}`);
}

function lines(f) {
  const out = [];
  const add = (text, kind = 'state') => out.push(el(`p.${kind}`, {}, text));
  if (f.hold) add(holdText(f));
  else if (f.state === 'error') add(t('error', { why: f.error === 'full' ? t('stopFull') : problem(f.error) }), 'bad');
  else if (f.question) add(t('question'));
  else if (f.waiting) add(t('waiting', { n: f.waiting }));
  else if (f.strays) add(t('waitingPhone'));
  else if (!f.conflicts) add(t('ok'), 'state.ok');
  if (f.conflicts) add(t('conflicts', { n: f.conflicts }));
  if (f.foreign) add(t('foreign', { n: f.foreign }), 'soft.small');
  if (f.skipped.length) out.push(el('details', {}, el('summary', {}, t('skipped', { n: f.skipped.length })), el('ul', {}, ...f.skipped.slice(0, 50).map((n) => el('li.path', {}, n)))));
  if (f.hold === 'unproven') out.push(button(t('trust'), () => ask('answer', f.id, 'trust')));
  const q = f.question;
  if (q) {
    const text = q.here && q.account ? t('askBoth', { here: q.here, there: q.account }) : q.here ? t('askHere', { n: q.here }) : t('askThere', { n: q.account });
    out.push(el('div.note', {}, el('p', {}, q.whole ? `${t('askWhole')} ` : '', text, f.shared && q.account ? ` ${t('askShared')}` : ''),
      el('div.row', {}, q.back && button(t('restore'), () => ask('answer', f.id, 'restore'), 'main', { id: `restore-${f.id}` }), button(t('allow'), () => ask('answer', f.id, 'allow'), '', { id: `allow-${f.id}` }))));
  }
  return out;
}

/** "4 notes · 2 other files" */
const counts = ({ notes, others }) => [
  notes === 1 ? t('notes1') : t('notes', { n: notes }),
  others && (others === 1 ? t('others1') : t('others', { n: others })),
].filter(Boolean).join(' · ');

const folderRow = (f) => el('li', {}, el('span.folder', {}, sign('folder')),
  el('div.top', {}, el('span.name', {}, f.id ? f.name : t('loose')), f.shared && sign('shared', t('shared')), f.encrypted && sign('locked', t('encrypted')),
    f.notes || f.others ? el('span.soft.small', {}, counts(f)) : null),
  el('div.rest', {}, ...lines(f)));

function stoppedNote() {
  const { stopped: s, notes } = state;
  if (!s) return null;
  const key = `stop${big(s)}`;
  const what = { denied: [t('signInAgain'), () => ask('signIn', state.account.url)], localEmpty: [t('fillAgain'), () => ask('fillAgain')], localGone: [t('newFolder'), () => choose('pickFolder')], notesMoved: [t('newFolder'), () => choose('pickFolder')] }[s];
  return el('div.note', { role: 'alert' }, el('p', {}, texts.all[key] ? t(key, { notes }) : t('stopOther')), ui.refused && el('p', {}, ui.refused),
    state.signingIn ? el('p', {}, t('signInWait')) : what && el('div.row', {}, button(what[0], what[1], 'main')));
}

function when() {
  if (state.working) return state.progress?.of ? t('syncingOf', state.progress) : t('syncing');
  if (!state.at) return t('never');
  const at = new Date(state.at);
  const today = at.toDateString() === new Date().toDateString();
  return t('lastSync', { time: at.toLocaleString(texts.dates, today ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' }) });
}

function notesView() {
  return [
    state.unpaired && el('div.note', {}, el('p', {}, t('phoneUnpaired'))),
    stoppedNote(),
    ui.pairing && pairCard(),
    !ui.pairing && state.needsPhone && el('section.card', {}, ...heading(3, t('phoneTitle')), el('p', {}, ui.later ? t('phoneNeedShort') : t('phoneNeed')), el('div.row', {}, button(t('phonePair'), pair, 'main'))),
    el('div.row', {}, el('h2.grow', {}, t('title')), button(t('openFolder'), () => ask('openFolder'), 'main'), button(t('syncNow'), () => ask('syncNow'), '', { disabled: state.working })),
    el('p.soft.small', { id: 'when' }, when()),
    state.folders.length ? el('ul.folders', {}, ...[...state.folders].sort((a, b) => !a.id - !b.id || a.name.localeCompare(b.name, texts.lang)).map(folderRow)) : state.at && !state.working ? el('p', {}, t('noFolders')) : null,
    settings(),
  ];
}

function settings() {
  const minutes = el('select', { id: 'minutes', onchange: (e) => ask('setMinutes', Number(e.target.value)) },
    ...[1, 5, 15, 60].map((n) => el('option', { value: n, selected: n === state.minutes }, n === 1 ? t('everyMinute') : n === 60 ? t('everyHour') : t('everyMinutes', { n }))));
  return el('details', { id: 'settings', open: ui.settings, ontoggle: (e) => { ui.settings = e.target.open; } }, el('summary', {}, t('settings')),
    el('section.card.settings', {},
      el('h3', {}, t('localFolder')), el('p.path', {}, state.folder), el('p.soft.small', {}, t('readable')),
      el('div.row', {}, button(t('remove'), () => ask('removeCopy'))),
      el('h3', {}, t('account')), el('p', {}, `${state.account.login} (${state.account.server})`),
      el('div.row', {}, button(t('signOut'), async () => { if ((await ask('signOut')).left === false) say(t('signOutLeft')); })),
      el('h3', {}, t('phone')), el('p', {}, t(state.paired ? 'phonePaired' : 'phoneNot')),
      el('div.row', {}, state.paired ? button(t('forget'), () => ask('forgetPhone')) : button(t('phonePair'), pair, '', { id: 'pair-too' })),
      el('label', {}, el('span', {}, t('every')), minutes), el('p.soft.small', {}, t('everyHelp')),
      el('label.check', {}, el('input', { type: 'checkbox', id: 'autostart', checked: state.autostart.on, disabled: !state.autostart.possible, onchange: (e) => ask('setAutostart', e.target.checked) }), t('autostart')),
      !state.autostart.possible && el('p.soft.small', {}, t('autostartNot')),
      field('notes', t('notesFolder'), { value: ui.typed.notes ?? state.notes ?? '' }), el('p.soft.small', {}, t('notesFolderHelp')),
      el('div.row', {}, button(t('save'), async () => {
        const r = await ask('setNotes', document.getElementById('f-notes').value);
        if (!r.done) return say(t('notesBad'));
        delete ui.typed.notes;
        return draw(true);
      })),
      state.oldCopy && el('p.soft.small', {}, t('oldCopy', { folder: state.oldCopy }))));
}

/** Says in one line, above the notes too, how the sync is. */
function drawBar() {
  const ready = !!state.folder;
  document.getElementById('tabs').hidden = !ready;
  for (const view of ['notes', 'sync']) document.getElementById(`tab-${view}`).setAttribute('aria-current', view === ui.view ? 'page' : 'false');
  const has = (what) => state.folders.some(what);
  const [text, kind] = !state.account || state.stopped ? [t('barStopped'), 'asks'] : has((f) => f.question) ? [t('barQuestion'), 'asks']
    : has((f) => f.hold || f.state === 'error' || f.skipped.length) || state.unpaired ? [t('barProblem'), 'asks'] : state.working ? [when(), ''] : state.at ? [t('barOk'), 'ok'] : [when(), ''];
  const bar = document.getElementById('bar');
  bar.hidden = !ready;
  bar.className = kind;
  bar.textContent = text;
  bar.title = when();
}

async function showView(view) {
  if (view !== ui.view && ui.view === 'notes') await Notebook.save();
  ui.view = view;
  document.body.classList.toggle('notes-view', view === 'notes');
  document.getElementById('notes').hidden = view !== 'notes';
  main.hidden = view === 'notes';
  drawBar();
}

function draw(always = false) {
  if (ui.pairing && state.paired) endPairing();
  const now = JSON.stringify(state);
  if (!always && now === drawn) return;
  drawn = now;
  if (!state.folder) Notebook.stop();
  else Notebook.start();
  const view = !state.folder ? 'sync' : ui.view ?? (state.account ? 'notes' : 'sync');
  if (view !== ui.view) showView(view);
  drawBar();
  Notebook.redraw();
  const focus = main.contains(document.activeElement) ? document.activeElement.id : null;
  const at = window.scrollY;
  const first = !state.account || !state.folder;
  main.replaceChildren(...[
    first && el('p.lead', {}, `${t('what')} ${t('why')}`),
    ...(!state.account ? [signInCard(), later(2, t('folderTitle')), later(3, t('phoneTitle'))]
      : !state.folder ? [stoppedNote(), done(state.account.login), folderCard(), later(3, t('phoneTitle')), el('div.row', {}, button(t('signOut'), () => ask('signOut'), 'quiet'))]
        : notesView()),
    el('p.soft.small', {}, first ? null : t('closing')),
    el('div.row', {}, el('span.soft.small', {}, t('version', { version: state.version })), button(t('releases'), () => ask('releases'), 'quiet.small'), button(t('licences'), async () => { const { text } = await ask('licences'); if (text) dialog(t('licences'), [el('pre', { tabIndex: 0 }, text)], t('close'), () => () => true, true); }, 'quiet.small'), el('span.grow'), button(t('quit'), () => ask('quit'), 'quiet.small')),
  ].filter(Boolean));
  if (focus) document.getElementById(focus)?.focus();
  window.scrollTo(0, at);
}

(async () => {
  texts = await window.bridge.texts();
  document.documentElement.lang = texts.lang;
  for (const [view, name] of [['notes', t('notesTab')], ['sync', t('syncTab')]]) {
    const tab = document.getElementById(`tab-${view}`);
    tab.textContent = name;
    tab.onclick = () => showView(view);
  }
  document.getElementById('bar').onclick = () => showView('sync');
  window.bridge.onFlush(() => Notebook.save().finally(() => window.bridge.flushed()));
  window.bridge.onState((s) => {
    state = s;
    draw();
  });
  state = await window.bridge.state();
  draw();
})();
