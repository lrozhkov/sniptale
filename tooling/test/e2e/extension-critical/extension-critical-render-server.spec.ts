import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { createScene, width, height, fps, length } from '../../harness/export-quality/scene';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { launchExtensionBrowser, closeExtensionBrowser } from '../support/extension-browser-launch';
import { buildEditorRender } from '../../../release/package/server-render.mjs';
import { startRenderHost } from '../../../../apps/editor/render-host.mjs';
import { createRenderEngine } from '../../../../apps/editor/render-snapshot.mjs';
import { createRenderService } from '../../../../apps/editor/render-service.mjs';

const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');

const execute = promisify(execFile);

// Use the same synthetic screen as the composition measurements. Never import user media.
async function sizeFixture(path: string) {
  const draw = createScene();
  const child = spawn(
    '/usr/bin/ffmpeg',
    [
      '-nostdin',
      '-n',
      '-loglevel',
      'error',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'yuv420p',
      '-s',
      width + 'x' + height,
      '-r',
      String(fps),
      '-i',
      'pipe:0',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=if(lt(mod(t\\,1)\\,0.05)\\,0.2*sin(2*PI*880*t)\\,0):s=48000:d=30',
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c:v',
      'libx264',
      '-threads',
      '2',
      '-crf',
      '16',
      '-profile:v',
      'main',
      '-level',
      '4.0',
      '-preset',
      'veryfast',
      '-bf',
      '0',
      '-g',
      '60',
      '-keyint_min',
      '60',
      '-sc_threshold',
      '0',
      '-colorspace',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-video_track_timescale',
      '30000',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-movflags',
      '+faststart',
      '-map_metadata',
      '-1',
      path,
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] }
  );
  const done = once(child, 'close');
  async function* frames() {
    for (let i = 0; i < 900; i++) yield draw(i % length);
  }
  try {
    const [[code]] = await Promise.all([done, pipeline(frames(), child.stdin)]);
    expect(code).toBe(0);
  } finally {
    if (child.exitCode === null) child.kill();
  }
  return (await stat(path)).size;
}

async function checkSizeMedia(input: string, path: string, info: TestInfo) {
  const packets = async (file: string, stream: string) => {
    const { stdout } = await execute('/usr/bin/ffprobe', [
      '-v',
      'error',
      '-select_streams',
      stream,
      '-show_entries',
      'packet=pts_time,dts_time,duration_time,data_hash',
      '-show_data_hash',
      'sha256',
      '-of',
      'json',
      file,
    ]);
    return (JSON.parse(stdout) as { packets: { pts_time: string; dts_time: string }[] }).packets;
  };
  const video = await packets(path, 'v');
  expect(video).toHaveLength(900);
  const drift = Math.max(
    ...video.map((p, i) =>
      Math.max(Math.abs(+p.pts_time - i / fps), Math.abs(+p.dts_time - i / fps))
    )
  );
  expect(drift).toBeLessThanOrEqual(1 / 30000);
  const audio = await packets(path, 'a');
  expect(audio).toHaveLength(1408);
  expect(audio).toEqual(await packets(input, 'a'));
  const { stdout } = await execute(
    '/usr/bin/ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-threads',
      '2',
      '-i',
      path,
      '-vf',
      'select=eq(n\\,0)+eq(n\\,350)+eq(n\\,899),scale=192:108',
      '-fps_mode',
      'passthrough',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { encoding: 'buffer' }
  );
  expect(stdout.length).toBe(3 * 192 * 108 * 3);
  const samples = [0, 350, 899].map((frame, i) => {
    let backgroundError = 0;
    let ink = 0;
    for (let y = 0; y < 108; y++) {
      for (let x = 0; x < 192; x++) {
        const at = ((i * 108 + y) * 192 + x) * 3;
        const error = Math.max(
          ...[32, 48, 64].map((expected, c) => Math.abs(stdout[at + c]! - expected))
        );
        // The Window command puts a 24% insert at 73% on each axis. Omit the filtered edge.
        if (x < 138 || y < 76) backgroundError = Math.max(error, backgroundError);
        if (x > 143 && x < 184 && y > 80 && y < 103 && error > 20) ink++;
      }
    }
    return { frame, backgroundError, ink };
  });
  await writeFile(
    info.outputPath('media.json'),
    JSON.stringify({ frames: video.length, aac: audio.length, drift, samples })
  );
  for (const sample of samples) {
    // Allow quantization and YUV rounding in the uniform background. Require visible source pixels too.
    expect(sample.backgroundError).toBeLessThanOrEqual(8);
    expect(sample.ink).toBeGreaterThan(50);
  }
}

async function openComposition(page: Page, extensionId: string, input: string, sized: boolean) {
  await page.goto(`chrome-extension://${extensionId}/apps/extension/src/gallery/index.html`);
  await page.locator('input[type="file"][multiple]').first().setInputFiles(input);
  const item = page
    .locator('[data-gallery-keyboard-id]')
    .getByRole('button', { name: 'review-avc-aac.mp4', exact: true })
    .first();
  await item.click();
  await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
  await review
    .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
    .click();
  await review.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
  await review.locator('[data-inspector-tab-motion="presentation"] [role="tab"]').click();
  const edges = review.locator('[data-ui="gallery.videoReview.presentationInspector"]');
  const none = edges.getByRole('button', {
    name: label('gallery.videoReview.presentationNoEffect'),
    exact: true,
  });
  await none.click();
  await expect(edges).toHaveAttribute('aria-busy', 'false');
  await edges.getByRole('tab', { name: label('gallery.videoReview.presentationOutro') }).click();
  await none.click();
  await expect(edges).toHaveAttribute('aria-busy', 'false');
  await review
    .locator('[data-review-header-track="composition"] [data-review-track-select]')
    .click();
  await review.locator('[data-inspector-tab-motion="sequence-background"] [role="tab"]').click();
  const inspector = review.locator('[data-ui="gallery.videoReview.inspector"]');
  await inspector
    .getByRole('button', { name: label('gallery.videoReview.backgroundSolid'), exact: true })
    .click();
  await inspector.locator('[data-ui="shared.ui.color-selector.value-trigger"]').first().click();
  const hex = inspector.getByRole('textbox', { name: /· HEX$/u }).first();
  await hex.fill('203040');
  await hex.press('Enter');
  if (sized) {
    const saved = review.getByRole('button', { name: 'Autosave: Saved', exact: true });
    await expect(saved).toBeVisible();
    const tab = review.locator('[data-inspector-tab-motion="sequence-layout"] [role="tab"]');
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(saved).toBeVisible();
    const layout = review.locator('[data-ui="gallery.videoReview.sequenceLayout"]');
    const window = layout.getByRole('button', {
      name: label('gallery.videoReview.sequenceLayoutWindow'),
      exact: true,
    });
    await window.click();
    await expect(window).toHaveAttribute('aria-pressed', 'true');
    await expect(saved).toBeVisible();
  }
  await review.locator('[data-ui="gallery.videoReview.moreActions"]').click();
  await page.locator('[data-ui="gallery.videoReview.openExport"]').click();
  return review;
}

async function library(page: Page, mp4 = false) {
  return page.evaluate(async (mp4) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('sniptale-db');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const tx = db.transaction(['recordings', 'state_manager']);
      const records = tx.objectStore('recordings').getAll();
      const pending = tx.objectStore('state_manager').get(['native-render-job', 'server']);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      const source = records.result.find(
        (item) => item.mimeType === 'video/mp4' && item.filename === 'review-avc-aac.mp4'
      );
      const result = records.result.find(
        (item) => item !== source && item.mimeType === (mp4 ? 'video/mp4' : 'video/webm')
      );
      const snapshot = {
        count: records.result.length,
        phase: pending.result?.value.stage ?? null,
        original: source?.size,
        sha: '',
        size: result?.size,
      };
      if (result) {
        const root = await navigator.storage.getDirectory();
        const assets = await root.getDirectoryHandle('sniptale-assets');
        const objects = await assets.getDirectoryHandle('objects');
        const handle = await objects.getFileHandle(result.assetId);
        const file = await handle.getFile();
        const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        snapshot.sha = Array.from(new Uint8Array(hash), (byte) =>
          byte.toString(16).padStart(2, '0')
        ).join('');
      }
      return snapshot;
    } finally {
      db.close();
    }
  }, mp4);
}

/** A test-only TLS edge. It has no dynamic destination or project commands. */
async function startTestProxy(home: string, backend: () => number | undefined) {
  const key = join(home, 'key.pem');
  const cert = join(home, 'cert.pem');
  await execute('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=127.0.0.1',
    '-addext',
    'subjectAltName=IP:127.0.0.1',
    '-keyout',
    key,
    '-out',
    cert,
  ]);
  const token = randomBytes(32).toString('hex');
  let authority = '';
  let pairs = 0;
  let exchanges = 0;
  const tls = createServer(
    { key: await readFile(key), cert: await readFile(cert) },
    (input, response) => {
      const port = backend();
      if (
        !port ||
        !authority ||
        input.headers.host !== authority ||
        input.method !== 'POST' ||
        (input.url !== '/render-jobs-v1/pair' && input.url !== '/render-jobs-v1/exchange') ||
        input.headers['x-sniptale-render-proxy'] ||
        input.headers.cookie ||
        input.headers.authorization
      ) {
        response.writeHead(403).end();
        return;
      }
      if (input.url === '/render-jobs-v1/pair') pairs++;
      else exchanges++;
      const upstream = request(
        {
          host: '127.0.0.1',
          port,
          path: input.url,
          method: 'POST',
          headers: {
            ...input.headers,
            host: authority,
            'x-sniptale-render-proxy': token,
            connection: 'close',
          },
        },
        (result) => {
          response.writeHead(result.statusCode ?? 502, result.headers);
          result.on('error', () => response.destroy());
          result.pipe(response);
        }
      );
      response.on('close', () => upstream.destroy());
      upstream.on('error', () => response.destroy());
      input.pipe(upstream);
    }
  );
  tls.listen(0, '127.0.0.1');
  await once(tls, 'listening');
  const address = tls.address();
  if (!address || typeof address === 'string') throw Error('Expected a TCP listener');
  authority = '127.0.0.1:' + address.port;
  return {
    config: { httpsOrigin: 'https://' + authority, token },
    traffic: () => ({ pairs, exchanges }),
    async close() {
      const closed = new Promise<void>((resolve) => tls.close(() => resolve()));
      tls.closeAllConnections();
      await closed;
    },
  };
}

test('pairs the local renderer and publishes its accepted WebM once after browser restart', async ({}, info) =>
  pairedExport(info, false));
test('publishes the size-target MP4 window once after reopening Gallery', async ({}, info) =>
  pairedExport(info, true));

const httpsRecovery =
  'pairs over HTTPS and recovers the approved render after browser restart without duplicate publication';
test(httpsRecovery, async ({}, info) => pairedExport(info, false, true));

async function pairedExport(info: TestInfo, sized: boolean, external = false) {
  test.setTimeout(sized ? 390000 : 150000);
  const home = await mkdtemp(join(tmpdir(), 'sniptale-server-'));
  const directory = join(home, 'render');
  const userDataDir = join(home, 'profile');
  let permit = Promise.withResolvers<void>();
  const checks: string[] = [];
  const terminal = Promise.withResolvers<boolean>();
  let compare = '';
  let launched: Awaited<ReturnType<typeof launchExtensionBrowser>> | undefined;
  let proxy: Awaited<ReturnType<typeof startTestProxy>> | undefined;
  let host: { port: number; close(): Promise<void> } | undefined;
  let db: DatabaseSync | undefined;
  const engine = createRenderEngine(directory);
  try {
    const input = sized
      ? join(home, 'review-avc-aac.mp4')
      : 'tooling/test/e2e/fixtures/review-avc-aac.mp4';
    const original = sized ? await sizeFixture(input) : 130293;
    await buildEditorRender(directory);
    if (external) proxy = await startTestProxy(home, () => host?.port);
    host = await startRenderHost({
      home,
      ...(proxy ? { proxy: proxy.config } : {}),
      createRenderService: ({
        storage,
        httpsOrigin,
      }: {
        storage: { root: string };
        httpsOrigin?: string;
      }) =>
        createRenderService({
          storage,
          ...(httpsOrigin ? { httpsOrigin } : {}),
          engine: {
            ready: async () => true,
            async probeSystemMp4(signal: AbortSignal) {
              const reply = await engine.probeSystemMp4(signal);
              checks.push(reply.status);
              return reply;
            },
            async openSnapshot(job: unknown, signal: AbortSignal) {
              // Numeric size probes do not create a job and must finish before the user can submit.
              if (!sized || db?.prepare("SELECT 1 FROM jobs WHERE phase='running'").get())
                await permit.promise;
              return engine.openSnapshot(job, signal);
            },
          },
          confirmPairing(input: { comparison: string }) {
            compare = input.comparison;
            return terminal.promise;
          },
        }),
    });
    db = new DatabaseSync(join(home, '.sniptale-render', 'external', 'jobs', 'render.sqlite'), {
      readOnly: true,
    });
    const row = () =>
      db?.prepare('SELECT phase, receipt FROM jobs ORDER BY rowid DESC LIMIT 1').get();
    const [small, large] = PRIMARY_BROWSER_VIEWPORTS;
    launched = await launchExtensionBrowser({
      userDataDir,
      ignoreHTTPSErrors: external,
      viewport: small.size,
    });
    const { extensionId } = launched;
    const page = await launched.context.newPage();
    const base = `chrome-extension://${extensionId}/apps/extension/src/`;
    const settings = base + 'settings/index.html?section=media-quality&view=video';
    await page.goto(settings);
    const form = page.locator('[data-ui="common.renderServer"]');
    const button = (key: Parameters<typeof translate>[0]) =>
      form.getByRole('button', { name: label(key), exact: true });
    await button('common.renderServer.connect').click();
    const field = form.getByRole('textbox', { name: label('common.renderServer.port') });
    await field.fill('80');
    await button('common.renderServer.pair').click();
    await expect(form.getByRole('alert')).toHaveText(label('common.renderServer.invalid'));
    expect(compare).toBe('');
    if (proxy) {
      await button('common.renderServer.useHttps').click();
      const address = form.getByRole('textbox', { name: label('common.renderServer.address') });
      await address.fill(proxy.config.httpsOrigin + '/private');
      await button('common.renderServer.pair').click();
      await expect(form.getByRole('alert')).toHaveText(label('common.renderServer.invalidAddress'));
      expect(proxy.traffic()).toEqual({ pairs: 0, exchanges: 0 });
      await address.fill(proxy.config.httpsOrigin);
      await button('common.renderServer.pair').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('address.png'), fullPage: false });
    } else await field.fill(String(host.port));
    await button('common.renderServer.pair').click();
    await expect(form).toHaveAttribute('data-render-connection', 'pairing');
    if (proxy) {
      await expect(form).toContainText(proxy.config.httpsOrigin);
      await expect(form).toContainText(extensionId);
      expect(proxy.traffic()).toEqual({ pairs: 1, exchanges: 0 });
    }
    const code = await form.locator('[data-render-comparison]').innerText();
    expect(compare.length === 16 && compare === code.replaceAll(' ', '')).toBe(true);
    await button('common.renderServer.match').scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath('comparison.png'),
      fullPage: false,
      mask: [form.locator('[data-render-comparison]')],
    });
    await button('common.renderServer.match').click();
    await expect(form).toHaveAttribute('data-render-connection', 'pairing');
    terminal.resolve(true);
    await expect(form).toHaveAttribute('data-render-connection', 'connected');
    expect(row()).toBeUndefined();
    await page.setViewportSize(large.size);
    const review = await openComposition(page, extensionId, input, sized);
    await expect(form).toHaveAttribute('data-render-connection', 'connected');
    const section = review.locator('[data-ui="gallery.videoReview.server"]');
    if (sized) {
      const targetBytes = 8 * 1024 * 1024;
      const buttonInReview = (key: Parameters<typeof translate>[0]) =>
        review.getByRole('button', { name: label(key), exact: true });
      await buttonInReview('gallery.videoReview.renderProfile.label').click();
      await page
        .getByRole('option', { name: label('gallery.videoReview.renderProfile.size'), exact: true })
        .click();
      const target = review.locator(
        '[data-ui="gallery.videoReview.sizeTarget"] input[type="text"]'
      );
      await target.fill('8');
      await target.press('Enter');
      const check = buttonInReview('gallery.videoReview.server.sizeCheck');
      const submit = buttonInReview('gallery.videoReview.server.mp4Start');
      await expect(section).toContainText(targetBytes + ' bytes', { timeout: 15000 });
      await expect(check).toBeEnabled();
      await expect(submit).toHaveCount(0);
      expect(row()).toBeUndefined();
      await check.click();
      await expect(submit).toBeEnabled({ timeout: 20000 });
      expect(row()).toBeUndefined();
      for (const { name, size } of [
        large,
        { name: '1024x560', size: { width: 1024, height: 560 } },
        small,
      ]) {
        await page.setViewportSize(size);
        await submit.scrollIntoViewIfNeeded();
        await expect(submit).toBeInViewport();
        await expect(section).toContainText(original + ' bytes');
        await expect(section).toContainText(targetBytes + ' bytes');
        expect(await section.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(
          true
        );
        await page.mouse.move(0, 0);
        await page.screenshot({
          path: info.outputPath('approval-' + name + '.png'),
          animations: 'disabled',
          fullPage: false,
        });
      }
      expect(row()).toBeUndefined();
      const submitted = Date.now();
      await submit.click();
      await expect(section.locator('[data-server-render="running"]')).toBeVisible({
        timeout: 45000,
      });
      expect(row()?.phase).toBe('running');
      expect(await library(page)).toMatchObject({ count: 1, original, phase: 'running' });
      const started = Date.now();
      await closeExtensionBrowser(launched);
      launched = undefined;
      const resumed = Date.now();
      permit.resolve();
      await expect.poll(() => row()?.phase, { timeout: 185000 }).toBe('ready');
      const ready = Date.now();
      const receipt = JSON.parse(String(row()?.receipt));
      expect(receipt).toMatchObject({
        container: 'mp4',
        video: 'avc',
        audio: 'aac',
        audioReencoded: false,
        videoReencoded: true,
        durationUs: 30000000,
      });
      const result = db.prepare("SELECT output FROM jobs WHERE phase='ready'").get()?.output;
      if (!(result instanceof Uint8Array)) throw Error('Missing ready MP4');
      const file = info.outputPath('server-size.mp4');
      await writeFile(file, result);
      launched = await launchExtensionBrowser({
        userDataDir,
        ignoreHTTPSErrors: external,
        viewport: large.size,
      });
      const reopened = await launched.context.newPage();
      await reopened.goto(base + 'gallery/index.html');
      const expected = {
        count: 2,
        original,
        phase: null,
        sha: receipt.sha256,
        size: receipt.bytes,
      };
      await expect.poll(() => library(reopened, true), { timeout: 60000 }).toMatchObject(expected);
      await expect.poll(() => row()?.phase).toBe('released');
      const published = Date.now();
      await reopened.reload();
      await expect(reopened.locator('[data-gallery-keyboard-id]').first()).toBeVisible();
      expect(await library(reopened, true)).toMatchObject(expected);
      expect(db.prepare('SELECT count(*) AS total FROM jobs').get()?.total).toBe(1);
      expect(checks).toEqual([]);
      await writeFile(
        info.outputPath('delivery.json'),
        JSON.stringify({
          original,
          targetBytes,
          bytes: receipt.bytes,
          sha256: receipt.sha256,
          startMs: started - submitted,
          renderMs: ready - resumed,
          restoreMs: published - ready,
          totalMs: published - submitted,
        })
      );
      await checkSizeMedia(input, file, info);
      return;
    }
    const start = section.getByRole('button', { name: label('gallery.videoReview.server.start') });
    await expect(start).toBeEnabled();
    for (const { name, size } of [
      large,
      { name: '1024x560', size: { width: 1024, height: 560 } },
      small,
    ]) {
      await page.setViewportSize(size);
      await start.scrollIntoViewIfNeeded();
      await expect(start).toBeInViewport();
      await expect(section).toContainText('130293 bytes');
      await expect(section).toContainText('4096 bytes');
      expect(await section.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: info.outputPath(name + '.png'), fullPage: false });
    }
    if (proxy) {
      await expect(section).toContainText(proxy.config.httpsOrigin);
      expect(row()).toBeUndefined();
      expect(proxy.traffic().exchanges).toBeGreaterThan(0);
    }
    await start.click();
    await expect(section.locator('[data-server-render="running"]')).toBeVisible({ timeout: 20000 });
    expect(row()?.phase).toBe('running');
    expect(await library(page)).toMatchObject({ count: 1, original: 130293, phase: 'running' });
    await closeExtensionBrowser(launched);
    launched = undefined;
    permit.resolve();
    await expect.poll(() => row()?.phase, { timeout: 45000 }).toBe('ready');
    const receipt = JSON.parse(String(row()?.receipt));
    expect(receipt).toMatchObject({
      container: 'webm',
      video: 'vp9',
      audio: 'opus',
      durationUs: 12000000,
    });
    launched = await launchExtensionBrowser({
      userDataDir,
      ignoreHTTPSErrors: external,
      viewport: large.size,
    });
    let reopened = await launched.context.newPage();
    await reopened.goto(base + 'gallery/index.html');
    await expect
      .poll(() => library(reopened), { timeout: 30000 })
      .toMatchObject({
        count: 2,
        original: 130293,
        phase: null,
        sha: receipt.sha256,
        size: receipt.bytes,
      });
    expect(row()?.phase).toBe('released');
    await reopened.reload();
    await expect(reopened.locator('[data-gallery-keyboard-id]').first()).toBeVisible();
    expect(await library(reopened)).toMatchObject({ count: 2, sha: receipt.sha256, phase: null });
    expect(checks).toEqual([]);

    // Keep using the paired connection, the saved composition and the same approved source.
    await reopened.getByRole('button', { name: 'review-avc-aac.mp4', exact: true }).first().click();
    await reopened.locator('[data-ui="gallery.videoReview.enter"]').click();
    const dialog = reopened.locator('[data-ui="gallery.videoReview.dialog"]');
    const advanced = dialog.getByRole('button', {
      name: label('gallery.videoReview.advancedEditing'),
      exact: true,
    });
    const inspector = dialog.locator('[data-ui="gallery.videoReview.previewSettings"]');
    await expect(advanced.or(inspector).first()).toBeVisible();
    if (await advanced.isVisible()) await advanced.click();
    await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
    await reopened.locator('[data-ui="gallery.videoReview.openExport"]').click();
    const panel = dialog.locator('[data-ui="gallery.videoReview.server"]');
    const check = panel.getByRole('button', { name: label('gallery.videoReview.server.mp4Check') });
    const mp4Start = panel.getByRole('button', {
      name: label('gallery.videoReview.server.mp4Start'),
    });
    await expect(check).toBeEnabled();
    await expect(mp4Start).toHaveCount(0);
    expect(checks).toEqual([]);
    await check.click();
    await expect.poll(() => checks.length, { timeout: 20000 }).toBe(1);
    expect(row()?.phase).toBe('released');
    if (checks[0] === 'verified') {
      await expect(mp4Start).toBeEnabled();
      for (const { size, name } of [
        large,
        { name: '1024x560', size: { width: 1024, height: 560 } },
        small,
      ]) {
        await reopened.setViewportSize(size);
        await mp4Start.scrollIntoViewIfNeeded();
        await expect(mp4Start).toBeInViewport();
        await expect(panel).toContainText(label('gallery.videoReview.server.mp4Profile'));
        expect(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
        await reopened.screenshot({
          path: info.outputPath('mp4-' + name + '.png'),
          fullPage: false,
        });
      }
      permit = Promise.withResolvers<void>();
      await mp4Start.click();
      await expect(panel.locator('[data-server-render="running"]')).toBeVisible({ timeout: 30000 });
      expect(checks).toEqual(['verified', 'verified']);
      expect(row()?.phase).toBe('running');
      expect(await library(reopened)).toMatchObject({
        count: 2,
        phase: 'running',
        sha: receipt.sha256,
      });
      await closeExtensionBrowser(launched);
      launched = undefined;
      permit.resolve();
      await expect.poll(() => row()?.phase, { timeout: 45000 }).toBe('ready');
      const mp4 = JSON.parse(String(row()?.receipt));
      expect(mp4).toMatchObject({
        container: 'mp4',
        video: 'avc',
        audio: 'aac',
        audioReencoded: false,
        videoReencoded: true,
        durationUs: 12000000,
      });
      const data = db.prepare("SELECT output FROM jobs WHERE phase='ready'").get()?.output;
      if (!(data instanceof Uint8Array)) throw Error('Missing ready MP4');
      await writeFile(info.outputPath('server.mp4'), data);
      launched = await launchExtensionBrowser({
        userDataDir,
        ignoreHTTPSErrors: external,
        viewport: small.size,
      });
      reopened = await launched.context.newPage();
      await reopened.goto(base + 'gallery/index.html');
      const published = {
        count: 3,
        original: 130293,
        phase: null,
        sha: mp4.sha256,
        size: mp4.bytes,
      };
      await expect.poll(() => library(reopened, true), { timeout: 30000 }).toMatchObject(published);
      expect(row()?.phase).toBe('released');
      await reopened.reload();
      await expect(reopened.locator('[data-gallery-keyboard-id]').first()).toBeVisible();
      expect(await library(reopened, true)).toMatchObject(published);
      expect(await library(reopened)).toMatchObject({ count: 3, sha: receipt.sha256, phase: null });
      expect(checks).toHaveLength(2);
    } else {
      await expect(panel).toContainText(label('gallery.videoReview.server.mp4Unavailable'));
      await expect(mp4Start).toHaveCount(0);
      await expect(
        panel.getByRole('button', { name: label('gallery.videoReview.server.start') })
      ).toBeEnabled();
      expect(row()?.phase).toBe('released');
    }
    await reopened.goto(settings);
    const restored = reopened.locator('[data-ui="common.renderServer"]');
    await expect(restored).toHaveAttribute('data-render-connection', 'connected');
    if (proxy) {
      await expect(restored).toContainText(proxy.config.httpsOrigin);
      expect(proxy.traffic().pairs).toBe(1);
    }
    await restored.getByRole('button', { name: label('common.renderServer.revoke') }).click();
    await expect(restored).toHaveAttribute('data-render-connection', 'unconfigured');
    await reopened.reload();
    await expect(
      restored.getByRole('button', { name: label('common.renderServer.connect') })
    ).toBeVisible();
  } catch (error) {
    const gallery = launched?.context
      .pages()
      .find((tab) => tab.url().includes('/gallery/index.html'));
    if (sized && gallery && !gallery.isClosed()) {
      await gallery
        .screenshot({
          path: info.outputPath('editor-failure.png'),
          fullPage: false,
          mask: [gallery.locator('[data-render-comparison]')],
        })
        .catch(() => undefined);
    }
    throw error;
  } finally {
    permit.resolve();
    terminal.resolve(false);
    if (launched) await closeExtensionBrowser(launched);
    db?.close();
    await proxy?.close();
    await host?.close();
    await engine.close();
    await rm(home, { recursive: true, force: true });
  }
}
