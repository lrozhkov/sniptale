import { executeEditing, waitForProject } from './commands.mjs';
import { providerRelay } from './provider.mjs';
import { chromium } from 'playwright';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stat, open, link, rm } from 'node:fs/promises';

const origin = 'http://127.0.0.1:41419';
const web = fileURLToPath(new URL('./web/', import.meta.url));
export const gallery = '/apps/extension/src/gallery/index.html';

// The client never supplies a filesystem path. Only a granted job may publish into its profile.
export function outputSink(directory, createFile = open) {
  const grants = new Map();
  async function revoke(id) {
    const job = grants.get(id);
    grants.delete(id);
    // A disconnected tab can lose its grant while exclusive creation is in flight.
    const file = await job?.opening?.catch(() => undefined);
    if (!file) return;
    try {
      await file.close();
    } finally {
      await rm(job.path, { force: true });
    }
  }
  async function receive(route, path) {
    const [, , id, action, extra] = path.split('/');
    const job = grants.get(id);
    if (!job || extra !== undefined || job.busy) return route.abort();
    job.busy = true;
    try {
      if (action === 'write') {
        const data = route.request().postDataBuffer();
        if (!data || data.length > 2 ** 20) throw new Error('invalid-chunk');
        job.opening ??= createFile(job.path, 'wx', 0o600);
        const file = await job.opening;
        if (grants.get(id) !== job) return route.abort();
        await file.writeFile(data);
      } else if (action === 'abort') {
        await revoke(id);
      } else {
        if (
          !job.opening ||
          !(job.format === 'archive' ? action === 'zip' : ['webm', 'mp4'].includes(action))
        )
          throw new Error('invalid-output');
        const destination = job.path.slice(0, -4) + action;
        const file = await job.opening;
        await file.sync();
        await file.close();
        if (grants.get(id) !== job) return route.abort();
        await link(job.path, destination);
        await revoke(id);
        return route.fulfill({ body: destination });
      }
      return route.fulfill({ body: 'ok' });
    } catch {
      await revoke(id);
      return route.fulfill({ status: 500 });
    } finally {
      job.busy = false;
    }
  }
  return {
    receive,
    revoke,
    grant: ({ requestId, format }) =>
      grants.set(requestId, { format, path: resolve(directory, crypto.randomUUID() + '.part') }),
    close: () => Promise.all([...grants.keys()].map(revoke)),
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
  await page.goto(origin + gallery + '?managed');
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
  const execute = async (command) => {
    if (command.type === 'export.start') output.grant(command);
    const result = await page
      .evaluate(executeEditing, command)
      .catch(() => ({ error: 'unknown-result' }));
    if (result.error) {
      if (command.type === 'export.start') await output.revoke(command.requestId);
      throw new Error(result.error);
    }
    if (command.type === 'project.open') await ready(command.projectId);
    return result.value;
  };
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
