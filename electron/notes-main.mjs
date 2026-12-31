// The notes window in the main process: what its page may ask, and what the read view wants. The work is in src/notes.mjs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { clipboard, shell } from 'electron';
import { ingredientsOf, isPeople, message, selected, splitLine } from '../src/ingredients.mjs';
import { isExternal, percentDecode } from '../src/links.mjs';
import { base, fold, isNote } from '../src/names.mjs';
import { Notes } from '../src/notes.mjs';
import { answerReader, forgetPictures, wanted, webPicture, READER } from './reader.mjs';

/** Opened by the system; any other file is shown in its folder, as it could be a program. */
const HARMLESS = /\.(png|jpe?g|gif|webp|bmp|avif|heic|pdf)$/i;

/**
 * @param o.dir, o.bridge, o.t
 * @param o.on    (name, work): answers a call of the page
 * @param o.sure  (message, detail, action) => whether the user agrees
 * @param o.tell  (channel, what): to the page, when there is one
 */
export function notesWindow({ dir, bridge, t, on, sure, tell }) {
  let telling = null;
  const changed = () => {
    telling ??= setTimeout(() => {
      telling = null;
      if (notes.root) tell('notes', state());
    }, 150);
  };
  const notes = new Notes({
    dir, changed, log: (m) => console.log(m), trash: (f) => shell.trashItem(f),
    locked: (name) => bridge.isEncrypted(name), shared: (name) => bridge.isShared(fold(name)),
  });
  const state = () => ({ folder: notes.root, ...notes.state(), recipe: notes.recipe() });
  /** Only the program and the page know it: a link written in a note cannot tick a box. */
  const token = crypto.randomUUID();
  let shown = null; // the note in the read view
  const noteShown = () => notes.opened.get(shown)?.rel;

  answerReader(({ link, name }) => {
    const rel = noteShown();
    const file = rel && (link !== null ? notes.follow(rel, link) : name !== null ? notes.followWiki(rel, name) : null);
    return file ? notes.at(file) : null;
  });

  // ── what the read view wants ─────────────────────────────────────────────

  const say = (what) => tell('reader', { say: what });

  async function external(link) {
    let url;
    try {
      url = new URL(link.startsWith('//') ? `https:${link}` : link);
    } catch {
      return say(t('linkRefused'));
    }
    if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) return say(t('linkRefused'));
    if (await sure(t('openLink'), url.href.slice(0, 1500), t('open'))) await shell.openExternal(url.href);
  }

  async function answer(want) {
    if ('tick' in want) {
      if (want.tick === token) tell('reader', { line: want.line, checked: want.checked });
    } else if ('web' in want) {
      try {
        tell('reader', { url: want.web, key: await webPicture(want.web) });
      } catch (e) {
        say(t(e.code === 'webHttp' ? 'webHttp' : 'webFailed'));
      }
    } else {
      const rel = noteShown();
      if (!rel) return;
      if (want.link !== null && (isExternal(want.link) || want.link.startsWith('//'))) return external(want.link);
      const file = want.link !== null ? notes.follow(rel, want.link) : notes.followWiki(rel, want.name ?? '');
      if (!file) return say(`${t('missingFile')}: ${want.link !== null ? percentDecode(want.link) : want.name}`);
      if (isNote(file)) tell('reader', { open: file });
      else if (HARMLESS.test(file)) await shell.openPath(notes.at(file));
      else shell.showItemInFolder(notes.at(file));
    }
  }

  /** The frame of the read view goes nowhere: where it wants to go says what the user clicked. */
  function keep(window) {
    window.webContents.on('will-frame-navigate', (event) => {
      if (event.isMainFrame || event.url === READER) return;
      event.preventDefault();
      const want = wanted(event.url);
      if (want) answer(want).catch((e) => console.error(`read view: ${e.code ?? e.name}`));
    });
  }

  // ── what the page may ask ────────────────────────────────────────────────

  const text = (s) => (typeof s === 'string' ? s : '');
  const item = (i) => ({ name: text(i?.name).trim(), quantity: text(i?.quantity).trim() });
  /** Asked before something goes to where others can read it, or away from them. */
  async function mayCross(rel, folder) {
    const name = base(rel).replace(/\.md$/i, '');
    const said = notes.crossing(rel, folder).map((c) => t({ unlocks: 'moveUnlocks', out: 'moveOut', in: 'moveIn' }[c], { name, from: rel.split('/')[0], to: folder.split('/')[0] }));
    return !said.length || sure(t('moveTitle', { name }), said.join('\n\n'), t('move'));
  }
  const done = async (rel) => {
    await notes.scan();
    return { rel };
  };

  on('notesState', () => ({ ...state(), token, reader: READER }));
  on('notesList', (o) => notes.list({ folder: o?.folder ?? null, sort: ['title', 'created'].includes(o?.sort) ? o.sort : 'modified', most: Number(o?.most) || 200 }));
  on('notesSearch', (query) => ({ hits: notes.search(text(query)) }));
  on('notesRefresh', () => notes.refresh());
  on('noteOpen', (rel) => notes.open(rel));
  on('notePut', (id, now) => notes.put(id, text(now)));
  on('notePutBack', (id, now) => notes.putBack(id, text(now)));
  on('noteTick', (id, line, checked) => notes.tick(id, line, !!checked));
  on('noteClose', (id) => notes.close(id));
  on('noteView', (id, now) => {
    shown = id;
    return notes.view(text(now));
  });
  on('noteNew', (folder, name) => done(notes.create(text(folder), name)));
  on('folderNew', (folder, name) => done(notes.createFolder(text(folder), name)));
  on('noteRename', (rel, name) => done(notes.move(rel, text(rel).split('/').slice(0, -1).join('/'), name)));
  on('noteMove', async (rel, folder) => ((await mayCross(text(rel), text(folder))) ? done(notes.move(rel, text(folder))) : {}));
  on('folderRename', (rel, name) => done(notes.moveFolder(rel, text(rel).split('/').slice(0, -1).join('/'), name)));
  on('folderMove', async (rel, folder) => {
    notes.movable(text(rel));
    return (await mayCross(text(rel), text(folder))) ? done(notes.moveFolder(rel, text(folder))) : {};
  });
  on('noteDelete', async (rel) => {
    if (!(await sure(t('deleteNote', { name: base(text(rel)).replace(/\.md$/i, '') }), t('deleteWhere'), t('delete')))) return {};
    await notes.remove(rel);
    return { done: true };
  });
  on('folderDelete', async (rel) => {
    if (!(await sure(t('deleteFolder', { name: base(text(rel)), ...notes.counts(text(rel)) }), t('deleteWhere') + (bridge.isShared(fold(text(rel).split('/')[0])) ? `\n\n${t('deleteOthers')}` : ''), t('delete')))) return {};
    await notes.remove(rel);
    return { done: true };
  });
  on('noteShow', (rel) => { shell.showItemInFolder(notes.at(rel)); });
  on('recipePropose', (typed) => ({ names: notes.propose(text(typed)) }));
  on('recipeQuantities', (name) => ({ all: notes.quantities(text(name)) }));
  /** "For 4 people", as the note says it. */
  const forPeople = (typed) => (!typed || !isPeople(typed) ? '' : Number(typed) === 1 ? t('forOne') : t('forPeople', { count: Number(typed) }));
  on('recipeKeep', (form) => notes.keepRecipe(form ? { folder: text(form.folder), name: text(form.name), people: text(form.people), items: (form.items ?? []).map(item), steps: text(form.steps) } : null));
  on('recipeSave', (form) => done(notes.createRecipe({ folder: text(form?.folder), name: text(form?.name), items: (form?.items ?? []).map(item).filter((i) => i.name), steps: text(form?.steps), people: forPeople(text(form?.people)) }, { ingredients: t('ingredients'), steps: t('recipe') })));
  on('ingredients', (now, piece) => ({ items: (piece ? selected(text(piece)) : ingredientsOf(text(now))).map(splitLine) }));
  on('ingredientsCopy', (items) => { clipboard.writeText(message((items ?? []).map(item).filter((i) => i.name))); });
  on('licences', () => ({ text: fs.readFileSync(path.join(import.meta.dirname, 'vendor/licences.txt'), 'utf8') }));

  return {
    keep,
    changed,
    /** Shows this folder; null when the window is closed, and nothing is kept in memory then. */
    use(folder) {
      if (!folder) {
        shown = null;
        forgetPictures();
      }
      return notes.use(folder).catch((e) => console.error(`notes: ${e.code ?? e.name}`));
    },
  };
}
