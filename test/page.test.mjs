// The texts of the page and the calls between the page and the program.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { compareTexts } from 'pond-desktop/texts';
import { catalogues } from '../electron/texts.mjs';

const read = (name) => fs.readFileSync(path.join(import.meta.dirname, '../electron', name), 'utf8');
const main = read('main.mjs') + read('notes-main.mjs');
const page = read('page.js') + read('notes.js');
const [preload, html, readerHtml] = ['preload.cjs', 'index.html', 'reader/index.html'].map(read);

test('every text is in both languages, and used', () => {
  assert.deepEqual(compareTexts(catalogues), []);
  const said = main + page;
  const made = /^(hold|stop|refuse|cannot|told)[A-Z]/; // put together from a code
  for (const key of Object.keys(catalogues.en)) assert.ok(made.test(key) || said.includes(`'${key}'`), `not used: ${key}`);
  for (const [, key] of said.matchAll(/\bt\('(\w+)'/g)) assert.ok(catalogues.en[key], `no such text: ${key}`);
});

test('there is a text for each code that the modules give', () => {
  const src = fs.readdirSync(path.join(import.meta.dirname, '../src')).map((n) => fs.readFileSync(path.join(import.meta.dirname, '../src', n), 'utf8')).join('\n');
  const big = (s) => s[0].toUpperCase() + s.slice(1);
  const codes = (re) => [...new Set([...src.matchAll(re)].map((m) => m[1]))];
  const has = (kind, list, least) => {
    assert.ok(list.length >= least, `${kind}: ${list}`);
    for (const c of list) assert.ok(catalogues.en[`${kind}${big(c)}`], `${kind}: ${c}`);
  };
  has('stop', codes(/new Stopped\('(\w+)'\)/g), 6);
  has('refuse', codes(/refuse: '(\w+)'/g), 4);
  has('cannot', codes(/new Refused\('(\w+)'\)/g), 7);
  has('told', ['moved', 'back', 'merged', 'conflict'], 4);
  has('hold', ['noKey', 'noMarker', 'older', 'notProven', 'unproven', 'clash', 'unusable', 'gone'], 8);
});

test('the phone’s button is named as in LilyPad Notes', () => {
  assert.match(catalogues.en.phone1, /LilyPad Notes > menu > “Associated device” > “Pair LilyPad Notes Desktop…”/);
  assert.match(catalogues.en.phone1Older, /older than 0\.1\.0-beta18: scan the code with the phone’s camera app/);
  assert.match(catalogues.en.forgetText, /menu > “Associated device” > “Unpair…”/);
  assert.match(catalogues.fr.phone1, /LilyPad Notes > menu > «\sAppareil associé\s» > «\sAssocier LilyPad Notes Desktop…\s»/);
  assert.match(catalogues.fr.phone1Older, /0\.1\.0-beta18\s: scannez le code avec l’appareil photo du téléphone/);
  assert.match(catalogues.fr.forgetText, /menu > «\sAppareil associé\s» > «\sDissocier…\s»/);
});

test('the page asks only what the program answers, and is shut in', () => {
  const answered = [...main.matchAll(/^ {2}on\('(\w+)'/gm)].map((m) => m[1]).sort();
  const offered = [...(/names = \[([^\]]*)\]/.exec(preload)[1]).matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(offered, answered);
  for (const [, name] of page.matchAll(/ask\('(\w+)'/g)) assert.ok(answered.includes(name), name);
  assert.match(html, /default-src 'none'; script-src 'self'; style-src 'self'/);
  assert.ok(!/unsafe|https?:/.test(html));
  // The read view: a frame without an origin, that loads nothing from the web.
  assert.match(html, /frame-src lilypad-reader:;/);
  assert.match(page, /sandbox: 'allow-scripts',/);
  const policy = /POLICY = "([^"]+)"/.exec(read('reader.mjs'))[1];
  assert.ok(readerHtml.includes(`content="${policy}"`), 'the same policy in the page and with each answer');
  assert.match(policy, /default-src 'none'; script-src 'self';.*connect-src 'none'; frame-src 'none'; form-action 'none'/);
  assert.ok(!/https?:|\*|unsafe-eval/.test(policy));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|\beval\b|\.style\b/.test(page));
});
