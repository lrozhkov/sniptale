import {
  editingMaterialExtension,
  localRenderProfile,
} from '@sniptale/runtime-contracts/video/editing';
import { executeEditing, openedProject, waitForProject } from './commands.mjs';
import { bindRenderBridge } from './render-bridge.mjs';
import { createRenderEngine, hasPackagedRenderer } from './render-snapshot.mjs';
import { providerRelay } from './provider.mjs';
import { chromium } from 'playwright';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stat, open, link, rm } from 'node:fs/promises';

const origin = 'http://127.0.0.1:41419';
const web = fileURLToPath(new URL('./web/', import.meta.url));
export const gallery = '/apps/extension/src/gallery/index.html';

// The client never supplies a filesystem path. Only a granted job may publish into its profile.
export function outputSink(directory, createFile = open, publishFile = link) {
  const grants = new Map();
  let closed = false;

  async function discard(job) {
    // The request reports I/O failures. Cleanup must still wait for the last operation.
    await job.pending?.catch(() => undefined);
    try {
      if (!job.file) return;
      try {
        if (!job.closing) await job.file.close();
      } finally {
        await rm(job.path, { force: true });
      }
    } finally {
      // Only the adapter keeps the receipt. Retain the spent ID until this session ends.
      if (job.local && !closed) grants.set(job.id, null);
      else grants.delete(job.id);
    }
  }

  function revoke(id, job = grants.get(id)) {
    if (!job || grants.get(id) !== job) return;
    job.retiring ??= discard(job);
    return job.retiring;
  }

  async function append(job, data) {
    job.file ??= await createFile(job.path, 'wx', 0o600);
    if (!job.retiring) await job.file.writeFile(data);
  }

  async function write(job, route) {
    const data = route.request().postDataBuffer();
    if (!data || data.length > 2 ** 20) throw new Error('invalid-chunk');
    await append(job, data);
  }

  async function publish(job, extension, signal) {
    if (!job.file || !job.extensions.includes(extension)) throw new Error('invalid-output');
    const destination = job.path.slice(0, -4) + extension;
    await job.file.sync();
    job.closing = job.file.close();
    await job.closing;
    if (job.retiring) return;
    signal?.throwIfAborted();
    // Once link starts, revocation waits for its outcome and only removes the temporary name.
    await publishFile(job.path, destination);
    return destination;
  }

  // The trusted adapter verifies the output. Snapshot its bytes before the first filesystem await.
  async function commitLocal(job, data, signal) {
    if (
      !(signal instanceof AbortSignal) ||
      !(data instanceof Uint8Array) ||
      !data.byteLength ||
      data.byteLength > job.local.maxBytes
    )
      throw new Error('invalid-output');
    signal.throwIfAborted();
    await append(job, new Uint8Array(data));
    if (job.retiring) throw new Error('closed');
    signal.throwIfAborted();
    const file = await publish(job, job.local.container, signal);
    if (!file || closed || job.forgotten) throw new Error('closed');
    job.published = file;
  }

  function publication(job) {
    return {
      async commit(data, signal) {
        if (closed || job.forgotten || job.retiring || job.pending) throw new Error('closed');
        try {
          job.pending = commitLocal(job, data, signal);
          await job.pending;
        } finally {
          await revoke(job.id, job);
        }
        if (closed || job.forgotten) throw new Error('closed');
        return job.published;
      },
      async read() {
        if (closed || job.forgotten || !job.pending) return;
        // A failed cleanup or lost reply cannot undo an exclusive link.
        await job.pending.catch(() => undefined);
        await job.retiring?.catch(() => undefined);
        if (!closed) return job.published;
      },
      forget() {
        job.forgotten = true;
        job.published = undefined;
      },
    };
  }

  async function accept(job, action, route) {
    if (action === 'abort') {
      await revoke(job.id, job);
      return 'ok';
    }
    try {
      job.pending = action === 'write' ? write(job, route) : publish(job, action);
      const destination = await job.pending;
      if (action === 'write' && !job.retiring) {
        job.pending = undefined;
        return 'ok';
      }
      return destination;
    } finally {
      if (job.pending) await revoke(job.id, job);
    }
  }

  async function receive(route, path) {
    const [, , id, action, extra] = path.split('/');
    const job = grants.get(id);
    if (!job || job.local || extra !== undefined || job.pending || job.retiring)
      return route.abort();
    let body;
    try {
      body = await accept(job, action, route);
    } catch {
      return route.fulfill({ status: 500 });
    }
    return body ? route.fulfill({ body }) : route.abort();
  }

  function grant(command) {
    if (closed) throw new Error('closed');
    const { requestId, format, material, destination, render } = command;
    // A replay cannot replace the original writer or acquire its revocation handle.
    if (destination === 'gallery' || grants.has(requestId)) return;
    const local = localRenderProfile(command)?.profile;
    // A refused server request must never acquire a browser upload grant.
    if (render?.provider === 'server' && !local) return;
    const container = local?.container ?? command.container;
    const extensions =
      format === 'archive'
        ? ['zip']
        : format === 'material'
          ? [editingMaterialExtension(material)]
          : container
            ? [container]
            : ['webm', 'mp4'];
    const job = {
      id: requestId,
      local,
      extensions,
      path: resolve(directory, crypto.randomUUID() + '.part'),
    };
    grants.set(requestId, job);
    return () => revoke(requestId, job);
  }

  async function withGrant(command, send) {
    if (command.type !== 'export.start') return send();
    const release = grant(command);
    if (!release) return send();
    const job = grants.get(command.requestId);
    let result;
    try {
      result = job.local ? await send(publication(job)) : await send();
      return result;
    } finally {
      if (result?.state !== 'running') await release();
    }
  }

  return {
    receive,
    revoke,
    grant,
    withGrant,
    close() {
      closed = true;
      return Promise.all([...grants.keys()].map((id) => revoke(id))).then(() => grants.clear());
    },
  };
}

// A persistent browser may create other tabs. Only this page can own the profile's AI service.
export function admittedDocument(request, page) {
  const url = new URL(request.url());
  if (url.origin !== origin) return false;
  try {
    const frame = request.frame();
    if (frame === page.mainFrame()) return url.pathname === gallery && url.search === '?managed';
    if (frame.page() !== page) return false;
    if (url.pathname === '/apps/extension/src/settings/index.html')
      return frame.parentFrame() === page.mainFrame();
    return url.pathname === '/apps/extension/src/effect-runtime-sandbox/index.html';
  } catch {
    // A popup can start a navigation before its frame is attached.
    return false;
  }
}

async function assets(context, output, page, audio, images) {
  const relay = providerRelay(page);
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (req.isNavigationRequest() && !admittedDocument(req, page)) return route.abort();
    if (url.pathname.startsWith('/provider/')) return relay(route, url.pathname);
    if (
      req.method() === 'POST' &&
      url.pathname.startsWith('/output/') &&
      req.frame() === page.mainFrame()
    )
      return output.receive(route, url.pathname);
    if (req.method() !== 'GET') return route.abort();
    const headers = {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    };
    if (url.pathname.startsWith('/media/') && req.frame() === page.mainFrame()) {
      const file = images?.get(url.pathname.slice(7));
      if (file?.part) {
        const part = await file.part(req.headers()['x-sniptale-offset']).catch(() => null);
        return part ? route.fulfill(part) : route.fulfill({ status: 403 });
      }
      return file ? route.fulfill({ body: file, headers }) : route.fulfill({ status: 403 });
    }
    if (url.pathname.startsWith('/audio/') && req.frame() === page.mainFrame()) {
      const file = audio.get(url.pathname.slice(7));
      return file ? route.fulfill({ body: file, headers }) : route.fulfill({ status: 403 });
    }
    const path = resolve(web, '.' + url.pathname);
    if (
      !path.startsWith(web) ||
      path.endsWith(sep) ||
      !(await stat(path).catch(() => null))?.isFile()
    )
      return route.fulfill({ status: 404 });
    if (req.headers().origin === 'null' && url.pathname.startsWith('/assets/'))
      headers['Access-Control-Allow-Origin'] = 'null';
    return route.fulfill({ path, headers });
  });
}

// Chromium keeps a file-backed Blob so Gallery can check size before reading media or ZIP data.
async function openFile(page, path, input, collect = false) {
  if (!(await stat(path)).isFile()) throw new Error('invalid-input');
  const picker = await page.evaluateHandle(() => {
    const element = globalThis.document.createElement('input');
    element.type = 'file';
    element.hidden = true;
    return globalThis.document.body.appendChild(element);
  });
  try {
    await picker.setInputFiles(path);
    if (collect) return await picker.evaluateHandle((element) => element.files[0]);
    return await picker.evaluate((element, request) => {
      const file = element.files[0];
      element.remove();
      if (!file) throw new Error('input-unavailable');
      if (request)
        return globalThis.sniptaleLibraryCommand.importVideo(
          file,
          request.version,
          request.replace
        );
      return globalThis.sniptaleOpenReview({ file });
    }, input);
  } finally {
    await picker.dispose();
  }
}

export async function loadAudio(audio) {
  const files = new Map();
  let bytes = 0;
  for (const name of audio) {
    const key = encodeURIComponent(basename(name));
    const file = await open(name, 'r');
    try {
      const info = await file.stat();
      bytes += info.size;
      if (
        files.has(key) ||
        !info.isFile() ||
        bytes > 256 * 2 ** 20 ||
        !/[.](wav|mp3|ogg|webm|flac|m4a)$/i.test(name)
      )
        throw new Error('invalid-audio-grant');
      files.set(key, await file.readFile());
    } finally {
      await file.close();
    }
  }
  return files;
}

async function mount(
  context,
  { input, projectId, directory, audio, images, headless, archives = [], projectHost }
) {
  const page = context.pages()[0] ?? (await context.newPage());
  const output = outputSink(directory);
  context.once('close', () => output.close());
  await assets(context, output, page, audio, images);
  if (projectHost)
    await page.addInitScript(() => {
      if (globalThis.top === globalThis) globalThis.sniptaleProjectHost = true;
    });
  const documentUrl = origin + gallery + '?managed';
  const render = (await hasPackagedRenderer())
    ? await bindRenderBridge(
        page,
        documentUrl,
        output,
        createRenderEngine(undefined, context.browser())
      )
    : undefined;
  await page.goto(documentUrl);
  await page.waitForFunction(() => typeof globalThis.sniptaleOpenReview === 'function');
  async function restore() {
    const files = [];
    try {
      for (const path of archives) files.push(await openFile(page, path, undefined, true));
      return await page.evaluate(
        ({ files, projectId }) => globalThis.sniptaleOpenReview({ archives: files, projectId }),
        { files, projectId }
      );
    } finally {
      await Promise.all(files.map((file) => file.dispose()));
    }
  }
  const target = archives.length
    ? await restore()
    : input
      ? await openFile(page, input)
      : await page.evaluate(
          (id) => globalThis.sniptaleOpenReview(id ? { projectId: id } : null),
          projectId
        );
  // A reload starts at the library and never repeats a file import.
  page.on('load', () => {
    void page
      .waitForFunction(() => typeof globalThis.sniptaleOpenReview === 'function')
      .then(() => page.evaluate(() => globalThis.sniptaleOpenReview(null)))
      .catch(() => undefined);
  });
  const active = () =>
    page.evaluate(() => globalThis.sniptaleLibraryCommand?.session()).catch(() => null);
  async function present(settings) {
    if (headless) throw new Error('headless');
    if (!(await active())) throw new Error('closed');
    await page.bringToFront();
    if (settings)
      await page.evaluate(() => globalThis.dispatchEvent(new Event('sniptale-open-settings')));
  }
  const send = async (command) => {
    const result = await page
      .evaluate(executeEditing, command)
      .catch(() => ({ error: 'unknown-result' }));
    if (result.error) throw new Error(result.error);
    const target = openedProject(command, result.value);
    if (target) await ready(target);
    return result.value;
  };
  const execute = (command) =>
    output.withGrant(command, async (publication) => {
      if (render) return render(command, publication, send);
      if (publication) {
        await output.revoke(command.requestId);
        publication.forget();
      }
      return send(command);
    });
  async function ready(id) {
    await page.waitForFunction(() => globalThis.sniptaleGalleryCommand);
    await waitForProject(execute, id);
  }
  if (target) await ready(target);
  async function importVideo(input) {
    if (
      typeof input?.path !== 'string' ||
      !/\.(webm|mp4|mov|zip)$/i.test(input.path) ||
      typeof input.version !== 'string'
    )
      throw new Error('invalid-input');
    const active = await openFile(page, input.path, {
      version: input.version,
      replace: input.replace === true,
    });
    await ready(active);
    return { active };
  }
  return { active, execute, page, present, projectId: target, importVideo };
}

export async function launchEditorBrowser(options) {
  const context = await chromium.launchPersistentContext(resolve(options.directory, 'chromium'), {
    channel: 'chromium',
    headless: options.headless,
    serviceWorkers: 'block',
    viewport: null,
  });
  try {
    if (options.projectHost) return context;
    // Playwright otherwise redirects UI downloads to temporary GUID files removed on close.
    const session = await context.newCDPSession(context.pages()[0] ?? (await context.newPage()));
    await session.send('Browser.setDownloadBehavior', { behavior: 'default' });
    await session.detach();
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function openEditor(options) {
  const context = await launchEditorBrowser(options);
  try {
    return { ...(await mount(context, options)), context };
  } catch (error) {
    await context.close();
    throw error;
  }
}
