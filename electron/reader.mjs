// What answers the read view, a frame of its own in the notes window: see docs/DESIGN.md, "The read view, apart". Its
// address exists nowhere: every request is answered here, from the program's files or the notes folder.
import fs from 'node:fs';
import path from 'node:path';
import { protocol } from 'electron';

const SCHEME = 'lilypad-reader';
const HOST = 'notes';
export const READER = `${SCHEME}://${HOST}/reader/index.html`;
const here = path.join(import.meta.dirname, 'reader');

// Before the program is ready: Electron asks for it. corsEnabled is for the fonts, as the frame has no origin.
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, corsEnabled: true } }]);

/** The same as in the page itself, and as on the phone. */
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2' };
const PICTURES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif' };
const ending = (name) => path.extname(name).slice(1).toLowerCase();

const reply = (type, data) => new Response(data, { headers: { 'Content-Type': type, 'Content-Security-Policy': POLICY, 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
const missing = () => new Response('', { status: 404, headers: { 'Content-Security-Policy': POLICY } });

/** Web pictures that the user asked for: key -> { type, data }. */
const web = new Map();

/** [picture]: ({ link, name }) => the file that a link, or a [[name]], of the note shown leads to, or null. */
export function answerReader(picture) {
  protocol.handle(SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      if (request.method !== 'GET' || url.host !== HOST) return missing();
      if (url.pathname.startsWith('/reader/')) {
        const names = url.pathname.slice('/reader/'.length).split('/');
        const type = TYPES[ending(url.pathname)];
        if (!type || !names.every((n) => /^[\w-][\w.-]*$/.test(n))) return missing();
        return reply(type, await fs.promises.readFile(path.join(here, ...names)));
      }
      if (url.pathname === '/file') {
        const file = picture({ link: url.searchParams.get('p'), name: url.searchParams.get('w') });
        const type = file && PICTURES[ending(file)];
        return type ? reply(type, await fs.promises.readFile(file)) : missing();
      }
      const got = url.pathname.startsWith('/web/') && web.get(url.pathname.slice('/web/'.length));
      return got ? reply(got.type, got.data) : missing();
    } catch {
      return missing();
    }
  });
}

/** What the frame wants, said by an address it goes to and that is never followed; null when it is none of its own. */
export function wanted(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== `${SCHEME}:` || url.host !== HOST) return null;
  const get = (name) => url.searchParams.get(name);
  switch (url.pathname) {
    case '/tick': return { tick: get('k'), line: Number(get('l') ?? NaN), checked: get('c') === '1' };
    case '/link': return { link: get('h'), name: get('w') };
    case '/webimage': return { web: get('u') ?? '' };
    default: return null;
  }
}

const LARGEST = 25 * 1024 * 1024;

/** Fetches a web picture because the user asked: without the account, and only by HTTPS. Returns its key. */
export async function webPicture(address) {
  let url = new URL(address.startsWith('//') ? `https:${address}` : address);
  const signal = AbortSignal.timeout(30_000);
  for (let step = 0; ; step++) {
    if (url.protocol !== 'https:') throw Object.assign(new Error('not https'), { code: 'webHttp' });
    const r = await fetch(url, { redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    const next = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (next && step < 5) {
      await r.body?.cancel();
      url = new URL(next, url);
      continue;
    }
    const type = (r.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!r.ok || !Object.values(PICTURES).includes(type)) throw new Error('not a picture');
    const parts = [];
    let size = 0;
    for await (const part of r.body) {
      size += part.length;
      if (size > LARGEST) throw new Error('too large');
      parts.push(part);
    }
    const key = String(web.size + 1);
    web.set(key, { type, data: Buffer.concat(parts) });
    return key;
  }
}

export const forgetPictures = () => web.clear();
