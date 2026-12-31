// Makes what the window loads from other projects: CodeMirror in one file, and the libraries of the read view as their
// authors publish them, the same versions as LilyPad Notes. With their licences. Run by npm before start, test:e2e and
// dist; nothing of it is in the repository.
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.join(import.meta.dirname, '..');
const modules = path.join(root, 'node_modules');
const editorOut = path.join(root, 'electron/vendor');
const readerOut = path.join(root, 'electron/reader/vendor');
for (const dir of [editorOut, readerOut]) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

const { metafile } = await build({
  absWorkingDir: root, entryPoints: ['editor/editor.mjs'], outfile: path.join(editorOut, 'editor.js'),
  bundle: true, minify: true, format: 'iife', globalName: 'Editor', target: 'chrome140', charset: 'utf8', legalComments: 'none', metafile: true, logLevel: 'warning',
});

const copies = {
  'markdown-it/dist/markdown-it.min.js': 'markdown-it.min.js',
  'katex/dist/katex.min.js': 'katex/katex.min.js',
  'katex/dist/katex.min.css': 'katex/katex.min.css',
  'mermaid/dist/mermaid.min.js': 'mermaid.min.js',
  '@highlightjs/cdn-assets/highlight.min.js': 'highlight.min.js',
  '@highlightjs/cdn-assets/styles/github.min.css': 'github.min.css',
  '@highlightjs/cdn-assets/styles/github-dark.min.css': 'github-dark.min.css',
};
const fonts = 'katex/dist/fonts';
for (const name of fs.readdirSync(path.join(modules, fonts))) if (name.endsWith('.woff2')) copies[`${fonts}/${name}`] = `katex/fonts/${name}`;
for (const [from, to] of Object.entries(copies)) {
  const at = path.join(readerOut, to);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.copyFileSync(path.join(modules, from), at);
}

// Every package that is in these files.
const packageOf = (file) => /node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!.*node_modules\/)/.exec(file.replaceAll('\\', '/'))?.[1];
const names = [...new Set([...Object.keys(metafile.inputs).map(packageOf).filter(Boolean), 'markdown-it', 'katex', 'mermaid', '@highlightjs/cdn-assets'])].sort();
const licences = names.map((name) => {
  const dir = path.join(modules, name);
  const { version, license } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const file = fs.readdirSync(dir).find((n) => /^licen[cs]e/i.test(n));
  if (!file) throw new Error(`no licence: ${name}`);
  return `${name} ${version} (${license})\n\n${fs.readFileSync(path.join(dir, file), 'utf8').trim()}`;
});
fs.writeFileSync(path.join(editorOut, 'licences.txt'), `${licences.join('\n\n\n')}\n\n\nmermaid.min.js holds other libraries: their notices are in that file. The fonts of KaTeX are under the SIL Open Font License 1.1.\n`);
