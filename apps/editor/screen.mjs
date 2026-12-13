import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import { gallery, openEditor } from './browser.mjs';
import { viewerAccess } from './http.mjs';
import { screenFiles } from './screen-files.mjs';
import { screenInput } from './screen-input.mjs';

const hello = z.strictObject({
  type: z.literal('join'),
  key: z.string().length(64),
  projectId: z.string().min(1).max(512).nullable(),
});
const shell =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Sniptale</title><body style="margin:0;background:#141417;color:white;font:16px system-ui">' +
  '<script type="module" src="/viewer.mjs"></script>';

function servePage(req, res, host, script, files) {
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
  if (files && (req.url.startsWith('/upload/') || req.url.startsWith('/download/'))) {
    if (
      req.headers['sec-fetch-site'] !== 'same-origin' ||
      (req.method === 'POST' && req.headers.origin !== 'http://' + host)
    )
      return res.writeHead(403).end();
    return void files.handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(403).end();
      else res.destroy();
    });
  }
  if (req.method !== 'GET') return res.writeHead(403).end();
  const path = req.url.split('?')[0];
  if (path === '/viewer.mjs')
    return res.writeHead(200, { 'content-type': 'text/javascript' }).end(script);
  if (path !== gallery && path !== '/') return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': 'text/html;charset=utf-8' }).end(shell);
}

function send(socket, value) {
  if (socket.readyState === 1) socket.send(JSON.stringify(value));
}

async function mirror(editor, dispatch, server, host, access, clients) {
  const { page } = editor;
  await page.setViewportSize({ width: 1280, height: 720 });
  const files = screenFiles(page, clients);
  const controls = screenInput(page, files);
  const cdp = await page.context().newCDPSession(page);

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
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
  let last;
  let running = false;
  let polling;
  let latest;
  async function sync() {
    if (running) return;
    running = true;
    try {
      const projectId = await active();
      if (last !== projectId) for (const client of clients) send(client, { projectId });
      last = projectId;
    } finally {
      running = false;
    }
  }
  let capture = Promise.resolve();
  function refresh() {
    capture = capture
      .then(async () => {
        await page.evaluate((enabled) => {
          globalThis.sniptaleListening = enabled;
        }, clients.size > 0);
        if (clients.size) {
          await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
        } else {
          await cdp.send('Page.stopScreencast');
          latest = undefined;
        }
      })
      .catch(() => {
        for (const socket of clients) socket.close();
      });
  }
  cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
    if (!clients.size) return;
    latest = Buffer.from(data, 'base64');
    for (const socket of clients)
      if (socket.readyState === 1 && socket.bufferedAmount < 1024 * 1024) socket.send(latest);
  });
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
    const current = await active();
    if (socket.readyState !== 1) return;
    clients.add(socket);
    send(socket, { projectId: current, ...(launch ? { key: access.key } : {}) });
    if (clients.size === 1) {
      polling = setInterval(() => void sync().catch(() => undefined), 350);
      refresh();
    } else if (latest) socket.send(latest);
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
        else if (packet?.type !== 'resize' || clients.size === 1)
          await controls.send(socket, packet);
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
      files.disconnect(socket);
      void controls.disconnect(socket).catch(() => undefined);
      if (!clients.size) {
        clearInterval(polling);
        refresh();
      }
    });
  });
  server.on('upgrade', (req, socket, head) => {
    if (req.headers.host !== host || req.headers.origin !== 'http://' + host || req.url !== '/view')
      return socket.destroy();
    sockets.handleUpgrade(req, socket, head, (ws) => sockets.emit('connection', ws));
  });
  return {
    url,
    files,
    close() {
      clearInterval(polling);
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
    },
  };
}

export async function serveScreen(options) {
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
    server.on('request', (req, res) => servePage(req, res, host, script, screen?.files));
    const viewers = new Set();
    editor = await openEditor({ ...options, headless: true, viewers });
    const dispatch = options.dispatch(editor);
    screen = await mirror(editor, dispatch, server, host, access, viewers);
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
      link: async () => (await screen.url()) + '#' + access.key,
      async present(settings) {
        if (settings)
          await editor.page.evaluate(() =>
            globalThis.dispatchEvent(new Event('sniptale-open-settings'))
          );
        await access.present(await screen.url());
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
