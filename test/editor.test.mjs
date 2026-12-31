// What the buttons of the editor do: the phone's own test (WriteTest.kt), and a little more.
import assert from 'node:assert/strict';
import test from 'node:test';
import { apply, difference } from '../editor/actions.mjs';

const run = (text, a, b, action) => apply(text, a, b, action).text;

test('the buttons, as on the phone', () => {
  assert.equal(run('a bc d', 2, 4, 'bold'), 'a **bc** d');
  assert.equal(run('one\ntwo', 1, 1, 'heading'), '# one\ntwo');
  assert.equal(run('### one', 4, 4, 'heading'), 'one');
  assert.equal(run('one\ntwo', 0, 7, 'list'), '- one\n- two');
  assert.equal(run('- one', 2, 2, 'checkbox'), '- [ ] one');
  assert.equal(run('a', 1, 1, 'table'), 'a\n|  |  |\n| --- | --- |\n|  |  |\n');
  assert.equal(run('x', 0, 1, 'code'), '`x`');
  const link = apply('see', 0, 3, 'link');
  assert.equal(link.text, '[see](https://)');
  assert.equal(link.text.slice(link.start, link.end), 'https://');
});

test('at the start of a text, on an empty line, and on whole lines', () => {
  assert.equal(run('\n\nb', 0, 0, 'list'), '- \n\nb');
  assert.equal(run('a\n\nb', 2, 2, 'heading'), 'a\n#  \nb'.replace('#  ', '# '));
  assert.equal(run('one\ntwo\nthree', 0, 4, 'list'), '- one\ntwo\nthree', 'not the line after the selection');
  assert.equal(run('- [x] one', 6, 6, 'checkbox'), 'one');
});

test('only what differs is changed', () => {
  for (const [a, b] of [['abc', 'abXc'], ['aaa', 'aa'], ['', 'x'], ['same', 'same'], ['abab', 'ab']]) {
    const { from, to, insert } = difference(a, b);
    assert.equal(a.slice(0, from) + insert + a.slice(to), b);
  }
  assert.deepEqual(difference('one two', 'one, two'), { from: 3, to: 3, insert: ',' });
});
