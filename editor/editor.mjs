// CodeMirror 6 as the notes window uses it. scripts/bundle.mjs makes one file of it, with the global name Editor.
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { ChangeSet, EditorState, Transaction } from '@codemirror/state';
import { EditorView, drawSelection, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { diff, split } from '../src/merge.mjs';
import { apply, difference } from './actions.mjs';

// The colours are those of the page, light or dark, by its own variables.
const look = EditorView.theme({
  '&': { height: '100%', color: 'var(--ink)', backgroundColor: 'var(--card)', fontSize: '15px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'ui-monospace, "Cascadia Mono", Consolas, "Ubuntu Mono", monospace', lineHeight: '1.6' },
  '.cm-content': { padding: '14px 18px 40vh', caretColor: 'var(--ink)' },
  '.cm-line': { padding: '0' },
  '.cm-cursor': { borderLeftColor: 'var(--ink)', borderLeftWidth: '2px' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: 'var(--water)' },
  '.cm-panels': { backgroundColor: 'var(--bg)', color: 'var(--ink)', borderColor: 'var(--line)', fontFamily: 'inherit' },
  '.cm-panels button, .cm-panels input.cm-textfield': { backgroundImage: 'none', backgroundColor: 'var(--card)', color: 'var(--ink)', border: '1px solid var(--soft)', borderRadius: '6px', fontSize: '13px', padding: '4px 8px' },
  '.cm-panel.cm-search [name=close]': { color: 'var(--ink)', fontSize: '18px' },
  '.cm-searchMatch': { backgroundColor: 'var(--mark)', color: 'var(--mark-ink)' },
  '.cm-searchMatch-selected': { outline: '2px solid var(--link)' },
});
const colours = HighlightStyle.define([
  { tag: tags.heading, fontWeight: '700', color: 'var(--link)' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--link)' },
  { tag: [tags.monospace, tags.quote, tags.processingInstruction, tags.contentSeparator, tags.labelName], color: 'var(--soft)' },
]);

/**
 * An editor in [parent], in a shadow root: its styles are then constructed sheets, which the page's policy allows.
 * [phrases]: its own words, translated. [changed] is called when the user changed the text.
 */
export function create({ parent, text, label, phrases, changed }) {
  const root = parent.shadowRoot ?? parent.attachShadow({ mode: 'open' });
  let since = null; // what the user changed since send()
  const view = new EditorView({
    root,
    parent: root,
    state: EditorState.create({
      doc: text,
      extensions: [
        // Only "\n": a lone "\r" of a file stays what it is.
        EditorState.lineSeparator.of('\n'),
        EditorState.phrases.of(phrases),
        history(), drawSelection(), EditorView.lineWrapping, search({ top: true }),
        markdown({ base: markdownLanguage, completeHTMLTags: false }), syntaxHighlighting(colours), look,
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        EditorView.contentAttributes.of({ 'aria-label': label }),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged) return;
          if (since) since = since.compose(u.changes);
          if (u.transactions.some((tr) => tr.docChanged && !tr.annotation(Transaction.remote))) changed();
        }),
      ],
    }),
  });
  const now = () => view.state.doc.toString();
  let sent = text;

  return {
    text: now,
    focus: () => view.focus(),
    destroy: () => view.destroy(),
    undo: () => undo(view),
    redo: () => redo(view),
    find: () => openSearchPanel(view),
    /** The text to save. What is typed from here on is not in the answer that land() brings. */
    send() {
      sent = now();
      since = ChangeSet.empty(sent.length);
      return sent;
    },
    /** What was sent became [text]: changes that came from the disk are put in, around what was typed meanwhile. */
    land(text_) {
      const local = since;
      since = null;
      if (text_ === sent || !local) return;
      const old = split(sent);
      const starts = [0];
      for (const line of old) starts.push(starts.at(-1) + line.length);
      const theirs = ChangeSet.of(diff(old, split(text_)).map((c) => ({ from: starts[c.start], to: starts[c.end], insert: c.lines.join('') })), sent.length, '\n');
      view.dispatch({ changes: theirs.map(local), annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)] });
    },
    /** A button of the bar. */
    act(action) {
      const { from, to } = view.state.selection.main;
      const old = now();
      const next = apply(old, from, to, action);
      view.dispatch({ changes: difference(old, next.text), selection: { anchor: next.start, head: next.end }, userEvent: 'input', scrollIntoView: true });
      view.focus();
    },
    /** The selected lines, whole; '' without a selection. */
    selected() {
      const { from, to, empty } = view.state.selection.main;
      return empty ? '' : view.state.sliceDoc(view.state.doc.lineAt(from).from, view.state.doc.lineAt(to).to);
    },
  };
}
