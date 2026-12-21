import { settingsAccess } from './settings-access.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import { gallery, openEditor } from './browser.mjs';
import { assets, viewerAccess } from './http.mjs';
import { connectProjects } from './project-clients.mjs';
import { originalMedia } from './project-media.mjs';
import { projectDownloads } from './project-downloads.mjs';
import { projectUploads } from './project-uploads.mjs';
import { receive } from './screen-files.mjs';

const hello = z.strictObject({
  type: z.literal('join'),
  protocol: z.literal(1),
  tab: z.uuid(),
  resume: z
    .strictObject({ generation: z.uuid(), sequence: z.number().int().nonnegative() })
    .optional(),
  key: z.string().length(64),
  projectId: z.string().min(1).max(512).nullable(),
});
function servePage(req, res, host, script, screen) {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('cross-origin-opener-policy', 'same-origin');
  res.setHeader(
    'content-security-policy',
    "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; " +
      "img-src blob:; frame-ancestors 'none'; base-uri 'none'; connect-src 'self' ws://" +
      host
  );
  if (req.headers.host !== host) return res.writeHead(403).end();
  if (screen && req.url.startsWith('/original/')) return void screen.media.handle(req, res);
  if (screen && (req.url.startsWith('/upload/') || req.url.startsWith('/download/'))) {
    if (
      req.headers['sec-fetch-site'] !== 'same-origin' ||
      (['POST', 'DELETE'].includes(req.method) && req.headers.origin !== 'http://' + host)
    )
      return res.writeHead(403).end();
    if (screen.uploads && req.url.startsWith('/upload/')) {
      if (req.method === 'DELETE') {
        screen.uploads.discard(req.url.slice(8));
        return res.writeHead(204).end();
      }
      if (req.method !== 'POST') return res.writeHead(403).end();
      return void screen.uploads.receive(req.url.slice(8), req).then(
        () => res.writeHead(204).end(),
        () => res.writeHead(403).end()
      );
    }
    return void screen.downloads.handle(req, res);
  }
  if (req.method !== 'GET') return res.writeHead(403).end();
  const path = req.url.split('?')[0];
  if (path === '/viewer.mjs')
    return res.writeHead(200, { 'content-type': 'text/javascript' }).end(script);
  if (!screen) return res.writeHead(503).end();
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  const url = new URL('http://' + host + req.url);
  return void assets(req, res, url, screen.settings).catch(() => res.writeHead(404).end());
}

function send(socket, value) {
  if (socket.readyState === 1) socket.send(JSON.stringify(value));
}

async function connectSession(editor, dispatch, server, host, access, clients) {
  const { page } = editor;
  await page.setViewportSize({ width: 1280, height: 720 });
  const media = originalMedia(page);
  const uploads = projectUploads(
    () => page.evaluate(() => globalThis.sniptaleLibraryCommand.session()),
    (req, signal) => receive(page, req, signal)
  );
  const downloads = projectDownloads();
  const settings = settingsAccess();
  const projects = await connectProjects(page, media, uploads, downloads, settings);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  const active = () => page.evaluate(() => globalThis.sniptaleGalleryCommand?.projectId ?? null);
  const url = async () => {
    const id = await active();
    return (
      'http://' +
      host +
      gallery +
      (id ? '?mediaId=' + encodeURIComponent(id) + '&mode=edit' : '?managed')
    );
  };
  async function join(socket, packet) {
    const { projectId, key: provided } = hello.parse(packet);
    const launch = provided !== access.key;
    if (launch && !access.redeem(provided)) throw Error('denied');
    if (!launch && projectId && projectId !== (await active())) {
      if (await page.evaluate(() => Boolean(globalThis.sniptaleGalleryCommand?.health().client)))
        throw Error('busy');
      const state = await dispatch({ type: 'project.list' });
      if (state.active !== projectId) {
        if (socket.readyState !== 1) return;
        await dispatch({
          type: 'project.open',
          version: state.version,
          requestId: randomUUID(),
          projectId,
        });
      }
    }
    if (socket.readyState !== 1) return;
    clients.add(socket);
    await projects.join(socket, launch ? access.key : undefined, packet.tab, packet.resume);
  }
  sockets.on('connection', (socket) => {
    let joining = false;
    const deadline = setTimeout(() => {
      if (!clients.has(socket)) socket.terminate();
    }, 30000);
    socket.on('error', () => socket.terminate());
    socket.on('message', async (bytes, binary) => {
      try {
        if (binary) throw Error('invalid-input');
        const packet = JSON.parse(bytes.toString());
        if (!joining) {
          joining = true;
          await join(socket, packet);
        } else if (!clients.has(socket)) throw Error('invalid-input');
        else {
          const result = await projects.request(socket, packet);
          if (result && clients.has(socket)) send(socket, { reply: result });
        }
      } catch (error) {
        if (!clients.has(socket))
          send(socket, {
            error: ['stale', 'busy', 'save-required', 'project-unavailable'].includes(error.message)
              ? error.message
              : 'denied',
          });
        socket.close();
      }
    });
    socket.once('close', () => {
      clearTimeout(deadline);
      if (!clients.delete(socket)) return;
      projects.disconnect(socket);
    });
  });
  server.on('upgrade', (req, socket, head) => {
    if (req.headers.host !== host || req.headers.origin !== 'http://' + host || req.url !== '/view')
      return socket.destroy();
    sockets.handleUpgrade(req, socket, head, (ws) => sockets.emit('connection', ws));
  });
  return {
    url,
    media,
    uploads,
    downloads,
    settings,
    close() {
      downloads?.close();
      uploads?.close();
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
    },
  };
}

export async function serveSession(options) {
  const { directory, port, journal } = options;
  const script = await readFile(new URL('./web/viewer.mjs', import.meta.url));
  const server = createServer();
  const access = viewerAccess(directory);
  let engineClosed;
  let editor,
    screen,
    closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    access.close();
    screen?.close();
    server.closeAllConnections();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await editor?.context.close();
  }
  try {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    const host = '127.0.0.1:' + server.address().port;
    server.on('request', (req, res) => servePage(req, res, host, script, screen));
    const viewers = new Set();
    editor = await openEditor({ ...options, headless: true, projectHost: true });
    const dispatch = options.dispatch(editor);
    screen = await connectSession(editor, dispatch, server, host, access, viewers);
    const viewerUrl = async () => (await screen.url()) + (options.editorOnly ? '&editor-only' : '');
    journal.connected(true);
    editor.context.once('close', () => {
      journal.connected(false);
      if (!closing) {
        engineClosed?.();
        void close();
      }
    });
    return {
      dispatch,
      clips: options.audio,
      importVideo: editor.importVideo,
      close,
      onEngineClose(callback) {
        engineClosed = callback;
      },
      ticket: async () => (await viewerUrl()) + '#' + access.ticket(),
      link: async () => (await viewerUrl()) + '#' + access.key,
      async present(settings) {
        await access.present((await viewerUrl()) + (settings ? '&settings' : ''));
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
