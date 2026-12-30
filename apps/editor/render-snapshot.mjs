import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withEditorInput } from './file-input.mjs';
import { inspectSystemMp4 } from './render-ffmpeg.mjs';

const origin = 'https://sniptale-render.invalid';
const documentUrl = origin + '/index.html';
const engineUrl = origin + '/engine.js';
const packaged = fileURLToPath(new URL('./render/', import.meta.url));

async function resource(directory, name) {
  return withEditorInput(join(directory, name), 'invalid-render-resource', (input) =>
    input.readFile()
  );
}

async function renderPage(context, directory, job, signal) {
  if (!(await lstat(directory)).isDirectory()) throw new Error('invalid-render-resource');
  const html = await resource(directory, 'index.html');
  const script = await resource(directory, 'engine.js');
  signal.throwIfAborted();
  const page = await context.newPage();
  const outcome = Promise.withResolvers();
  let active = true;
  let navigated = false;
  let documentSent = false;
  let scriptSent = false;
  let idle;

  function finish(ok) {
    active = false;
    clearTimeout(idle);
    outcome.resolve(ok);
  }
  const fail = () => finish(false);
  const current = () =>
    active && !signal.aborted && navigated && !page.isClosed() && page.url() === documentUrl;
  page.once('close', fail);
  page.once('crash', fail);
  page.once('pageerror', fail);
  page.once('frameattached', fail);
  context.once('page', fail);
  page.on('framenavigated', (frame) => {
    if (navigated || frame !== page.mainFrame() || frame.url() !== documentUrl) return fail();
    navigated = true;
  });
  await context.routeWebSocket('**/*', (socket) => socket.close());
  await context.route('**/*', async (route) => {
    const request = route.request();
    try {
      if (
        active &&
        !signal.aborted &&
        request.method() === 'GET' &&
        request.frame() === page.mainFrame()
      ) {
        if (!documentSent && request.isNavigationRequest() && request.url() === documentUrl) {
          documentSent = true;
          return await route.fulfill({
            contentType: 'text/html',
            body: html,
            headers: {
              'Content-Security-Policy':
                "default-src 'none'; script-src 'self'; base-uri 'none'; form-action 'none'; " +
                "frame-ancestors 'none'; sandbox allow-same-origin allow-scripts",
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store',
            },
          });
        }
        if (
          documentSent &&
          !scriptSent &&
          request.resourceType() === 'script' &&
          request.url() === engineUrl
        ) {
          scriptSent = true;
          return await route.fulfill({ contentType: 'text/javascript', body: script });
        }
      }
      if (request.isNavigationRequest()) fail();
    } catch {
      fail();
    }
    await route.abort().catch(() => undefined);
  });

  // One trusted main document can exchange data with exactly one admitted job.
  signal.throwIfAborted();
  if (!active || page.context() !== context || page.isClosed() || page.url() !== 'about:blank')
    throw new Error('render-failed');
  let exchanging = false;
  await page.exposeBinding('__sniptaleRenderExchange', async (source, ...args) => {
    try {
      if (
        !current() ||
        !scriptSent ||
        exchanging ||
        args.length !== 1 ||
        source.context !== context ||
        source.page !== page ||
        source.frame !== page.mainFrame()
      )
        throw new Error('denied');
      exchanging = true;
      clearTimeout(idle);
      const result = await job.exchange(args[0]);
      if (!current() || !Object.hasOwn(result, 'reply')) throw new Error('denied');
      if (result.finished !== undefined) finish(result.finished === 'complete');
      else idle = setTimeout(fail, 30000);
      exchanging = false;
      return result.reply;
    } catch {
      fail();
      throw new Error('render-exchange-failed');
    }
  });
  signal.throwIfAborted();
  signal.addEventListener('abort', fail, { once: true });
  try {
    // A module which exits without a final reply must not keep an idle browser forever.
    idle = setTimeout(fail, 30000);
    void page.goto(documentUrl).catch(fail);
    if (!(await outcome.promise)) throw new Error('render-failed');
  } finally {
    signal.removeEventListener('abort', fail);
    clearTimeout(idle);
  }
}

function snapshot(browser, directory, job, signal, remove) {
  const controller = new AbortController();
  const lifetime = AbortSignal.any([controller.signal, signal]);
  let running;
  let closing;
  async function execute() {
    let context;
    try {
      lifetime.throwIfAborted();
      const instance = await browser();
      lifetime.throwIfAborted();
      context = await instance.newContext({
        serviceWorkers: 'block',
        acceptDownloads: false,
        offline: true,
      });
      lifetime.throwIfAborted();
      await renderPage(context, directory, job, lifetime);
      lifetime.throwIfAborted();
    } catch {
      throw new Error(lifetime.aborted ? 'cancelled' : 'render-failed');
    } finally {
      await context?.close();
    }
  }
  function close() {
    controller.abort();
    closing ??= (running ?? Promise.resolve()).catch(() => undefined).finally(remove);
    return closing;
  }
  return {
    run() {
      if (lifetime.aborted) return Promise.reject(new Error('cancelled'));
      running ??= execute().finally(remove);
      return running;
    },
    cancel: close,
    close,
  };
}

export async function hasPackagedRenderer() {
  try {
    if (!(await lstat(packaged)).isDirectory()) return false;
    for (const name of ['index.html', 'engine.js']) {
      const file = await lstat(join(packaged, name));
      if (!file.isFile() || file.size === 0) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** A renderer uses private, disposable contexts and never opens an editor profile. */
export function createRenderEngine(
  directory = packaged,
  sharedBrowser,
  inspect = inspectSystemMp4
) {
  const sessions = new Set();
  const shutdown = new AbortController();
  let checking;
  let instance;
  let closing;
  async function launch() {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({
      channel: 'chromium',
      headless: true,
      handleSIGINT: false,
      handleSIGTERM: false,
    });
    browser.once('disconnected', () => {
      instance = undefined;
    });
    return browser;
  }
  function browser() {
    if (sharedBrowser) return sharedBrowser;
    instance ??= launch().catch((error) => {
      instance = undefined;
      throw error;
    });
    return instance;
  }
  async function probeSystemMp4(signal) {
    if (shutdown.signal.aborted) throw new Error('closed');
    if (checking) throw new Error('busy');
    const active = AbortSignal.any([signal, shutdown.signal]);
    active.throwIfAborted();
    checking = Promise.resolve().then(() => {
      active.throwIfAborted();
      return inspect(active);
    });
    try {
      const result = await checking;
      active.throwIfAborted();
      return result;
    } finally {
      checking = undefined;
    }
  }

  async function stop() {
    shutdown.abort();
    await Promise.all([...sessions].map((session) => session.close()));
    await checking?.catch(() => undefined);
    const current = await instance?.catch(() => undefined);
    await current?.close();
  }
  return {
    probeSystemMp4,
    async openSnapshot(job, signal) {
      if (closing) throw new Error('closed');
      signal.throwIfAborted();
      if (typeof job?.exchange !== 'function') throw new Error('invalid-render-job');
      const session = snapshot(browser, directory, job, signal, () => sessions.delete(session));
      sessions.add(session);
      return session;
    },
    close() {
      closing ??= stop();
      return closing;
    },
  };
}
