// What the buttons of the editor do, as on the phone (Editing in core/.../Text.kt; a rule is changed in both).

/** The new text and where the selection goes, { text, start, end }. [action]: heading, bold, list, checkbox, table, code or link. */
export function apply(text, start, end, action) {
  const selected = text.slice(start, end);
  const replace = (by, from, to) => ({ text: text.slice(0, start) + by + text.slice(end), start: start + from, end: start + to });
  const wrap = (before, after) => replace(before + selected + after, before.length, before.length + selected.length);
  const lines = (change) => {
    const from = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
    const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
    const next = text.indexOf('\n', last);
    const to = next < 0 ? text.length : next;
    const changed = text.slice(from, to).split('\n').map(change).join('\n');
    const head = text.slice(0, from);
    const cursor = head.length + changed.length;
    return { text: head + changed + text.slice(to), start: start === end ? cursor : head.length, end: cursor };
  };
  switch (action) {
    case 'bold': return wrap('**', '**');
    case 'code': return selected.includes('\n') ? wrap('```\n', '\n```') : wrap('`', '`');
    case 'link': return replace(`[${selected}](https://)`, selected ? selected.length + 3 : 1, selected ? selected.length + 11 : 1);
    case 'heading': return lines((line) => {
      const level = /^#*/.exec(line)[0].length;
      const rest = line.slice(level).trimStart();
      return level >= 3 ? rest : `${'#'.repeat(level + 1)} ${rest}`;
    });
    case 'list': return lines((line) => (line.startsWith('- ') ? line.slice(2) : `- ${line}`));
    case 'checkbox': return lines((line) => (/^- \[[ x]\] /.test(line) ? line.slice(6) : line.startsWith('- ') ? `- [ ] ${line.slice(2)}` : `- [ ] ${line}`));
    case 'table': {
      const lead = start === 0 || text[start - 1] === '\n' ? '' : '\n';
      return replace(`${lead}|  |  |\n| --- | --- |\n|  |  |\n`, lead.length + 2, lead.length + 2);
    }
    default: throw new Error(action);
  }
}

/** The one place where two texts differ: { from, to, insert } on the first. */
export function difference(old, now) {
  let from = 0;
  while (from < old.length && from < now.length && old[from] === now[from]) from++;
  let tail = 0;
  while (tail < old.length - from && tail < now.length - from && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  return { from, to: old.length - tail, insert: now.slice(from, now.length - tail) };
}
