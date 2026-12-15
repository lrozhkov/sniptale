import { createServer } from 'node:http';
import { once } from 'node:events';
import { open, readFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { gallery, loadAudio } from './browser.mjs';
import { connections, secret } from './connection.mjs';

const root = fileURLToPath(new URL('./web/', import.meta.url));
const types = new Map(
  Object.entries({
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.html': 'text/html; charset=utf-8',
    '.json': 'application/json',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.jpg': 'image/jpeg',
    '.avif': 'image/avif',
    '.wasm': 'application/wasm',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.zip': 'application/zip',
  })
);
const frames = [
  '/apps/extension/src/settings/index.html',
  '/apps/extension/src/effect-runtime-sandbox/index.html',
];

function fail(res, status = 403) {
  if (res.headersSent) return res.destroy();
  res.writeHead(status).end();
}

export async function assets(req, res, url, connected = false) {
  const path = decodeURIComponent(url.pathname);
  if (path === '/favicon.ico') return res.writeHead(204).end();
  if (req.method !== 'GET' || /[\\:\0]/.test(path)) return fail(res);
  if (path === '/') return res.writeHead(302, { location: gallery + '?managed' }).end();
  const file = resolve(root, '.' + path);
  const ext = extname(file);
  if (!file.startsWith(root) || file.endsWith(sep)) return fail(res);
  if (ext === '.html') {
    if (path === gallery && (connected || url.search === '?managed')) {
      res.setHeader(
        'content-security-policy',
        "frame-ancestors 'none'; base-uri 'none'; object-src 'none'; connect-src 'self' ws://" +
          url.host +
          ' blob: data:'
      );
      const html = await readFile(file, 'utf8');
      if (!html.includes('../../../../assets/gallery.js')) throw new Error('missing-entry');
      return res
        .writeHead(200, { 'content-type': types.get(ext) })
        .end(
          html.replace('../../../../assets/gallery.js', connected ? '/viewer.mjs' : '/client.mjs')
        );
    }
    if (!frames.includes(path) || req.headers['sec-fetch-dest'] !== 'iframe') return fail(res);
    res.setHeader('content-security-policy', "frame-ancestors 'self'");
    if (connected && path === frames[0]) {
      const html = await readFile(file, 'utf8');
      const challenge = connected.challenge(req);
      const entry =
        '<script type="module" crossorigin src="../../../../assets/settings.js"></script>';
      if (!html.includes(entry)) throw Error('missing-settings');
      res.setHeader(
        'content-security-policy',
        "frame-ancestors 'self'; base-uri 'none'; object-src 'none'; connect-src 'self' blob: data:"
      );
      return res.writeHead(200, { 'content-type': types.get(ext) }).end(
        html.replace(
          entry,
          `<script type="module">
        if(window.parent===window.top && window.frameElement?.matches('iframe[data-editor-settings]') &&
           window.parent.document.querySelector('iframe[data-editor-settings]')===window.frameElement &&
           window.parent.sniptaleConnectedGallery){
          const connected = window.parent.sniptaleConnectedGallery;
          window.sniptaleConnectedGallery=await connected.enterSettings(window,${JSON.stringify(challenge)});
          await import('/assets/settings.js');
        }
      </script>`
        )
      );
    }
  }
  if (req.headers.origin === 'null' && path.startsWith('/assets/'))
    res.setHeader('access-control-allow-origin', 'null');
  const bytes = await readFile(file);
  res.writeHead(200, { 'content-type': types.get(ext) ?? 'application/octet-stream' }).end(bytes);
}

async function route(req, res, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('too-large');
    chunks.push(chunk);
  }
  const bytes = size ? Buffer.concat(chunks) : undefined;
  return {
    request: () => ({
      method: () => req.method,
      headers: () => req.headers,
      postDataBuffer: () => bytes,
    }),
    abort: async () => {
      res.relayFailure = true;
      fail(res, 502);
    },
    fulfill: async ({ status = 200, contentType = 'text/plain', body }) => {
      res.upstream = true;
      res.writeHead(status, { 'content-type': contentType }).end(body);
    },
  };
}

async function resources(req, res, path, session, audio, inputs, images) {
  if (!session || req.headers['sec-fetch-site'] !== 'same-origin') return fail(res);
  if (req.method === 'GET' && path.startsWith('/media/')) {
    const data = images?.get(path.slice(7));
    if (data?.part) {
      const part = await data.part(req.headers['x-sniptale-offset']).catch(() => null);
      return part ? res.writeHead(200, part.headers).end(part.body) : fail(res);
    }
    return data ? res.end(data) : fail(res);
  }
  if (req.method === 'GET' && path.startsWith('/audio/')) {
    const data = audio.get(path.slice(7));
    return data ? res.end(data) : fail(res);
  }
  if (req.method === 'GET' && path.startsWith('/input/')) {
    const key = path.slice(7);
    const file = inputs.get(key);
    if (!file) return fail(res);
    inputs.delete(key);
    const stream = file.createReadStream();
    stream.on('error', () => res.destroy());
    res.once('close', () => stream.destroy());
    return stream.pipe(res);
  }
  if (req.method === 'POST' && path.startsWith('/output/'))
    return session.output.receive(await route(req, res, 2 ** 20), path);
  if (path.startsWith('/provider/'))
    return session.provider.handle(await route(req, res, 64 * 2 ** 20), path);
  return fail(res);
}

async function openLink(url) {
  const [file, ...args] =
    process.platform === 'win32'
      ? ['rundll32.exe', 'url.dll,FileProtocolHandler']
      : [process.platform === 'darwin' ? 'open' : 'xdg-open'];
  const child = spawn(file, [...args, url], { detached: true, stdio: 'ignore' });
  await once(child, 'spawn');
  child.unref();
}

// Other accounts can see process arguments. Only the private file contains the ticket.
function launch(directory, url, issue, opener) {
  const path = resolve(directory, 'launch-' + secret() + '.html');
  let created = false;
  const token = issue(() => {
    if (!created) return;
    try {
      rmSync(path, { force: true });
    } catch {
      console.error('launch-cleanup-failed');
    }
  });
  const html =
    '<!doctype html><meta name="referrer" content="no-referrer">' +
    '<meta http-equiv="refresh" content="0;url=' +
    url +
    '#' +
    token +
    '">';
  writeFileSync(path, html, { flag: 'wx', mode: 0o600 });
  created = true;
  return opener(pathToFileURL(path).href);
}

// A redirect file carries a single-use ticket, never the reusable viewer key.
export function viewerAccess(directory, opener = openLink) {
  const key = secret();
  const tickets = new Map();
  function issue(remove) {
    const ticket = secret();
    const expires = Date.now() + 60000;
    const discard = () => {
      clearTimeout(timer);
      tickets.delete(ticket);
      remove();
    };
    const timer = setTimeout(discard, 60000).unref();
    tickets.set(ticket, { expires, discard });
    return ticket;
  }
  return {
    key,
    ticket: () => issue(() => {}),
    present: (url) => launch(directory, url, issue, opener),
    redeem(ticket) {
      const entry = tickets.get(ticket);
      if (!entry) return false;
      entry.discard();
      return Date.now() < entry.expires;
    },
    close() {
      for (const entry of tickets.values()) entry.discard();
    },
  };
}

export async function serveBrowser({
  directory,
  profile,
  port,
  input,
  archives,
  projectId,
  audio,
  images,
  dispatch,
  journal,
  opener = openLink,
}) {
  const clips = audio instanceof Map ? audio : await loadAudio(audio);
  const inputs = new Map();
  const files = [];
  const server = createServer();
  try {
    for (const path of input ? [input] : archives) {
      const key = secret();
      const handle = await open(path, 'r');
      inputs.set(key, handle);
      if (!(await handle.stat()).isFile()) throw new Error('invalid-input');
      files.push({ key, name: basename(path), mime: types.get(extname(path).toLowerCase()) });
    }
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) {
    for (const file of inputs.values()) await file.close();
    throw error;
  }
  const host = '127.0.0.1:' + server.address().port;
  const origin = 'http://' + host;
  const sessions = connections({
    server,
    origin,
    directory,
    dispatch,
    journal,
    profile,
    startup: { files, projectId, restore: archives.length > 0 },
  });
  server.on('request', async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cross-origin-opener-policy', 'same-origin');
    res.setHeader('cross-origin-embedder-policy', 'require-corp');
    try {
      if (req.headers.host !== host || !req.url?.startsWith('/')) return fail(res);
      const url = new URL(req.url, origin);
      if (url.origin !== origin) return fail(res);
      if (url.pathname === '/handoff') {
        if (
          req.method !== 'POST' ||
          req.headers.origin !== origin ||
          req.headers['sec-fetch-site'] !== 'same-origin' ||
          !sessions.allowsTransfer(req.headers['x-sniptale-proof'])
        )
          return fail(res);
        return res.writeHead(204).end();
      }
      if (/^\/(provider|audio|media|output|input)\//.test(url.pathname)) {
        if (req.headers.origin && req.headers.origin !== origin) return fail(res);
        if (url.pathname.startsWith('/provider/'))
          res.once('finish', () =>
            journal?.record(
              'ai',
              res.relayFailure
                ? 'provider-relay-failed'
                : [401, 402, 403, 429].includes(res.statusCode) && res.upstream
                  ? 'provider-http-' + res.statusCode
                  : 'provider',
              res.statusCode >= 400 ? 'error' : 'info'
            )
          );
        await resources(req, res, url.pathname, sessions.authorized(req), clips, inputs, images);
      } else await assets(req, res, url);
    } catch {
      fail(res, 404);
    }
  });
  const url = origin + gallery + '?managed';
  const link = () => url + '#' + sessions.issue();
  return {
    url,
    link,
    clips,
    dispatch: sessions.run,
    async importVideo({ path, version }, dispatchImport) {
      if (
        typeof path !== 'string' ||
        !isAbsolute(path) ||
        !/\.(webm|mp4|mov|zip)$/i.test(path) ||
        typeof version !== 'string'
      )
        throw new Error('invalid-input');
      const key = secret();
      const handle = await open(path, 'r');
      try {
        if (!(await handle.stat()).isFile()) throw new Error('invalid-input');
        inputs.set(key, handle);
        return await dispatchImport({
          key,
          name: basename(path),
          mime: types.get(extname(path).toLowerCase()),
        });
      } finally {
        inputs.delete(key);
        await handle.close();
      }
    },
    present: (settings) =>
      sessions.present(() => launch(directory, url, sessions.issue, opener), settings),
    async close() {
      sessions.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      for (const file of inputs.values()) await file.close();
    },
  };
}
