import { chromium } from 'playwright';
import { basename, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stat, open, link, rm } from 'node:fs/promises';

const origin = 'http://127.0.0.1:41419';
const web = fileURLToPath(new URL('./web/', import.meta.url));
const gallery = '/apps/extension/src/gallery/index.html';

// The client never supplies a filesystem path. Only a granted job may publish into its profile.
function outputSink(directory) {
  const grants = new Map();
  async function revoke(id) {
    const job = grants.get(id);
    grants.delete(id);
    if (job?.file) {
      await job.file.close();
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
        job.file ??= await open(job.path, 'wx', 0o600);
        await job.file.writeFile(data);
      } else if (action === 'abort') {
        await revoke(id);
      } else {
        if (
          !job.file ||
          !(job.format === 'archive' ? action === 'zip' : ['webm', 'mp4'].includes(action))
        )
          throw new Error('invalid-output');
        const destination = job.path.slice(0, -4) + action;
        await job.file.sync();
        await job.file.close();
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

async function assets(context, output, page, audio) {
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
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
async function openFile(page, path) {
  if (!(await stat(path)).isFile()) throw new Error('invalid-input');
  const picker = await page.evaluateHandle(() => {
    const element = globalThis.document.createElement('input');
    element.type = 'file';
    element.hidden = true;
    return globalThis.document.body.appendChild(element);
  });
  try {
    await picker.setInputFiles(path);
    return await picker.evaluate((element) => {
      const file = element.files[0];
      element.remove();
      if (!file) throw new Error('input-unavailable');
      return globalThis.sniptaleOpenReview({ file });
    });
  } finally {
    await picker.dispose();
  }
}

async function mount(context, { input, projectId, directory, audio }) {
  const page = context.pages()[0] ?? (await context.newPage());
  const output = outputSink(directory);
  context.once('close', () => output.close());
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
  await assets(context, output, page, files);
  await page.goto(origin + gallery + '?managed');
  await page.waitForFunction(() => typeof globalThis.sniptaleOpenReview === 'function');
  const target = input
    ? await openFile(page, input)
    : await page.evaluate((id) => globalThis.sniptaleOpenReview({ projectId: id }), projectId);
  const handle = await page.waitForFunction(() => globalThis.sniptaleGalleryCommand);
  const active = () =>
    handle.evaluate((fn) => fn === globalThis.sniptaleGalleryCommand).catch(() => false);
  const execute = async (command) => {
    if (command.type === 'export.start') output.grant(command);
    const result = await handle
      .evaluate(async (fn, request) => {
        if (fn !== globalThis.sniptaleGalleryCommand) return { error: 'closed' };
        try {
          return { value: await fn(request) };
        } catch (error) {
          return { error: error.message || 'unknown-result' };
        }
      }, command)
      .catch(() => ({ error: 'unknown-result' }));
    if (result.error) {
      if (command.type === 'export.start') await output.revoke(command.requestId);
      throw new Error(result.error);
    }
    return result.value;
  };
  const deadline = Date.now() + 30000;
  for (;;) {
    const info = await execute({ type: 'project.inspect' });
    if (info.projectId !== target) throw new Error('closed');
    if (info.mode === 'advanced' && !info.pending && !info.dirty) break;
    if (info.error || Date.now() > deadline) throw new Error('editor-unavailable');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return { active, execute, page, projectId: target };
}

export async function openEditor(options) {
  const context = await chromium.launchPersistentContext(resolve(options.directory, 'chromium'), {
    channel: 'chromium',
    headless: options.headless,
    serviceWorkers: 'block',
    viewport: null,
  });
  try {
    return { ...(await mount(context, options)), context };
  } catch (error) {
    await context.close();
    throw error;
  }
}
