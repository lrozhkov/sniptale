import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { translate } from '../support/catalog-fixture';
import { enableGpuPreviewProof } from '../support/gpu-preview-proof';
import { startHostServer } from '../support/host-server';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import { builtAudioRuntimes } from '../support/quick-review-annotation-bundle';

enableGpuPreviewProof();
const execute = promisify(execFile);

// This isolated browser grants only the synthetic recipient. The shipped hello stays unchanged.
const entry = `
import { createSetReceiver } from './apps/extension/src/background/capture/native-app/recording-set';
import { parseRecordingSetMessage } from './apps/extension/src/contracts/native-app/parser-recording-set';
import { listVideoWorkspaceSummaries } from './apps/extension/src/composition/persistence/review-workspaces/summaries';
import { bytesToHex } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';

export async function publish(materials) {
  const files = materials.map(text => Uint8Array.from(atob(text), ch => ch.charCodeAt(0)));
  const digest = bytes => bytesToHex(sha256(bytes));
  const chunkBytes = 1024;
  const deliveryId = 'c'.repeat(32);
  const primaryKey = '1'.repeat(32);
  const members = files.map((bytes, i) => ({
    key: String(i + 1).repeat(32), role: ['screen', 'window', 'camera'][i],
    width: 320, height: 180, fpsNum: 12, fpsDen: 1, fileDurationUs: i === 2 ? 2000000 : 4000000,
    audio: 'none', totalBytes: bytes.length, chunkCount: Math.ceil(bytes.length / chunkBytes),
    sha256: digest(bytes),
    runs: i === 2
      ? [[500000,1500000,0,1000000],[2500000,3500000,1000000,2000000]]
      : [[0,4000000,0,4000000]],
    audioRuns: [],
  }));
  const manifestJson = JSON.stringify({
    version: 1, deliveryId, revision: 1, primaryKey, durationUs: 4000000, chunkBytes,
    openEditor: false, members, cursor: null, events: null,
  });
  const messages = [];
  const receive = createSetReceiver({
    recipient: { hostName:'test', clientId:'a'.repeat(64), extensionId:'test',
      browserFamily:'chrome', profileKey:'synthetic' },
    limits: { maxChunkBytes: chunkBytes, maxFps: 60, maxHeight: 2160, maxRecordingBytes: 2**30,
      maxScreenshotBytes: 1024, maxWidth: 3840 },
    permit: {signal:new AbortController().signal, assertCurrent() {}, async verify() {}},
    post: message => messages.push(message),
  });
  const post = async value => {
    const result = parseRecordingSetMessage(value);
    if (!result.ok) throw Error('Invalid synthetic envelope');
    await receive(result.value);
    const reply = messages.shift();
    if (!reply || messages.length || reply.reason) throw Error('Delivery refused ' + reply?.reason);
    return reply;
  };
  const offer = { protocolVersion: 2, controllerLeaseId:'lease', deliveryId, revision:1,
    manifestSha256: digest(new TextEncoder().encode(manifestJson)),
    acceptId:null, type:'app.recording.set.offer', manifestJson };
  let reply = await post(offer);
  const total = members.reduce((sum, m) => sum + m.chunkCount, 0);
  for (let n = 0; n < total; n++) {
    if (reply.type !== 'extension.recording.set.chunkRequest') throw Error('Premature receipt');
    const file = files[members.findIndex(m => m.key === reply.key)];
    const offset = reply.chunkIndex * chunkBytes;
    const bytes = file.slice(offset, offset + chunkBytes);
    reply = await post({ ...reply, type:'app.recording.set.chunk', chunkByteOffset:offset,
      chunkRawBytes:bytes.length, chunkSha256:digest(bytes), base64:btoa(String.fromCharCode(...bytes)) });
  }
  if (reply.type !== 'extension.recording.set.ack' || reply.receipt.members.length !== 3 ||
       reply.receipt.members.some((item,i)=>item.sha256!==members[i].sha256)) throw Error('Incomplete receipt');
  const again = await post({...offer, acceptId:reply.acceptId});
  if (JSON.stringify(reply) !== JSON.stringify(again)) throw Error('Inconsistent retry');
  const projects = await listVideoWorkspaceSummaries();
  if (projects.length !== 1) throw Error('Expected exactly one saved set project');
  return { id: projects[0].aggregateId, chunks: members[0].chunkCount };
}
`;

async function deliver(page: Page, origin: string, materials: string[]) {
  const bundle = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: 'ts' },
    plugins: [builtAudioRuntimes(origin)],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    write: false,
    loader: { '.svg': 'text', '.woff2': 'dataurl', '.bin': 'dataurl' },
    define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
  });
  return page.evaluate(
    async ({ text, files }) => {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
      try {
        const probe: { publish(values: string[]): Promise<{ id: string; chunks: number }> } =
          await import(url);
        return await probe.publish(files);
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    { text: bundle.outputFiles[0]!.text, files: materials }
  );
}

async function seek(page: Page, seconds: number) {
  const plane = page.locator('[data-ui="gallery.videoReview.timePlane"]');
  const box = await plane.locator('[data-ui="gallery.videoReview.ruler"]').boundingBox();
  if (!box) throw Error('Missing recording set ruler.');
  const duration = Number(await plane.getAttribute('aria-valuemax'));
  expect(duration).toBeCloseTo(4);
  await page.mouse.click(box.x + (box.width * seconds) / duration, box.y + 12);
}

function coloredPixels(bytes: Uint8Array) {
  let red = 0,
    blue = 0,
    green = 0,
    yellow = 0;
  for (let index = 0; index < bytes.length; index += 3) {
    const r = bytes[index]!,
      g = bytes[index + 1]!,
      b = bytes[index + 2]!;
    // The preview can dim saturated blue to (0, 9, 159). Measure hue by channel separation.
    if (Math.min(r, g) - b > 100) yellow++;
    if (r - Math.max(g, b) > 100) red++;
    if (g - Math.max(b, r) > 100) green++;
    if (b - Math.max(r, g) > 100) blue++;
  }
  return { red, green, blue, yellow };
}

async function pixels(page: Page) {
  const picture = page.locator(
    '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
  );
  const png = await picture.screenshot({ timeout: 5000 });
  const rgb = await page.evaluate(async (text) => {
    const image = await createImageBitmap(
      new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))])
    );
    const ctx = new OffscreenCanvas(160, 90).getContext('2d')!;
    ctx.drawImage(image, 0, 0, 160, 90);
    image.close();
    return Array.from(ctx.getImageData(0, 0, 160, 90).data).filter((_, i) => i % 4 !== 3);
  }, png.toString('base64'));
  return coloredPixels(Uint8Array.from(rgb));
}

async function exportedPixels(path: string, seconds: number) {
  const { stdout } = await execute(
    '/usr/bin/ffmpeg',
    [
      '-v',
      'error',
      '-ss',
      String(seconds),
      '-i',
      path,
      '-vf',
      'scale=160:90',
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      'pipe:1',
    ],
    { encoding: 'buffer' }
  );
  expect(stdout.byteLength).toBe(160 * 90 * 3);
  return coloredPixels(stdout);
}

test('Gallery reopens a Desktop recording set and exports its camera gap', async ({
  page,
}, info) => {
  test.setTimeout(85_000);
  const host = await startHostServer();
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en' },
    });
    const root = host.origin + GALLERY_HARNESS_PATH;
    expect((await page.goto(root))?.ok()).toBe(true);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    const materials: string[] = [];
    for (const [i, color] of ['blue', 'lime', 'red'].entries()) {
      const file = info.outputPath('source-' + i + '.mp4');
      await execute('/usr/bin/ffmpeg', [
        '-v',
        'error',
        '-n',
        '-f',
        'lavfi',
        '-i',
        'color=c=' + color + ':size=320x180:rate=12:duration=' + (i === 2 ? 2 : 4),
        ...(i === 0
          ? ['-vf', "drawbox=x=0:y=0:w=iw/2:h=ih/2:c=yellow:t=fill:enable='eq(n,47)'"]
          : []),
        '-an',
        '-c:v',
        'libx264',
        '-threads',
        '1',
        '-bf',
        '0',
        '-pix_fmt',
        'yuv420p',
        '-g',
        '12',
        '-movflags',
        '+faststart',
        file,
      ]);
      materials.push((await readFile(file)).toString('base64'));
    }
    const { id, chunks } = await deliver(page, host.origin, materials);
    expect(chunks).toBeGreaterThan(1);
    const workspace = await readNativeReviewWorkspace(page, id);
    const tracks = workspace!.baseline!.sequence!.tracks;
    expect(tracks.map((track) => track.visible)).toEqual([true, false, false]);
    await page.goto(root + '?mediaId=' + encodeURIComponent(id) + '&mode=edit');
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    await expect(dialog).toBeVisible();
    await expect(
      dialog
        .locator('[role="alert"]')
        .or(dialog.locator('[data-ui="gallery.videoReview.timePlane"]'))
        .first()
    ).toBeVisible();
    await expect(dialog.locator('[role="alert"]')).toHaveCount(0);
    const eye = (index: number) =>
      dialog.locator(
        '[data-review-header-owner="' +
          tracks[index]!.id +
          '"] [data-ui="gallery.videoReview.sequenceVisibility"]'
      );
    await expect(eye(2)).toHaveAttribute('aria-pressed', 'true');
    await seek(page, 1);
    await expect.poll(async () => (await pixels(page)).blue).toBeGreaterThan(500);
    await eye(1).click();
    await expect.poll(async () => (await pixels(page)).green).toBeGreaterThan(500);
    await eye(1).click();
    await expect.poll(async () => (await pixels(page)).blue).toBeGreaterThan(500);
    await eye(2).click();
    await expect.poll(async () => (await pixels(page)).red).toBeGreaterThan(20);
    const samples = [
      [0.25, false],
      [1, true],
      [2, false],
      [3, true],
    ] as const;
    for (const [time, camera] of samples) {
      await seek(page, time);
      await expect
        .poll(
          async () => {
            const { red, blue } = await pixels(page);
            return blue > 500 && (camera ? red > 20 : red === 0);
          },
          { message: 'Preview at ' + time }
        )
        .toBe(true);
      await page.screenshot({ path: info.outputPath('preview-' + time + '.png'), fullPage: false });
    }
    await expect
      .poll(async () => (await readNativeReviewWorkspace(page, id))?.cursor)
      .toBeGreaterThanOrEqual(3);
    await page.reload();
    await expect(eye(2)).toHaveAttribute('aria-pressed', 'false');
    await expect(eye(1)).toHaveAttribute('aria-pressed', 'true');
    await seek(page, 3);
    await expect.poll(async () => (await pixels(page)).red).toBeGreaterThan(20);

    // The default outro fades the last frame to black. Inspect the material without the fade.
    await dialog.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
    await dialog.locator('[data-inspector-tab-motion="presentation"] [role="tab"]').click();
    const edges = dialog.locator('[data-ui="gallery.videoReview.presentationInspector"]');
    for (const key of [
      'gallery.videoReview.presentationIntro',
      'gallery.videoReview.presentationOutro',
    ] as const) {
      await edges.getByRole('tab', { name: translate(key, 'en'), exact: true }).click();
      await edges
        .getByRole('button', {
          name: translate('gallery.videoReview.presentationNoEffect', 'en'),
          exact: true,
        })
        .click();
      await expect(edges).toHaveAttribute('aria-busy', 'false');
    }
    await seek(page, 3.85);
    await expect.poll(async () => (await pixels(page)).yellow).toBe(0);
    await seek(page, 3.96);
    await expect.poll(async () => (await pixels(page)).yellow).toBeGreaterThan(200);
    await page.screenshot({ path: info.outputPath('reopened.png'), fullPage: false });
    await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
    await page.locator('[data-ui="gallery.videoReview.openExport"]').click();
    const download = dialog.getByRole('button', {
      name: translate('gallery.videoReview.downloadVideo', 'en'),
      exact: true,
    });
    await expect(download).toBeEnabled();
    const downloading = page.waitForEvent('download', { timeout: 30_000 });
    await download.click();
    const output = info.outputPath('reopened.mp4');
    await (await downloading).saveAs(output);
    const bytes = await readFile(output);
    const input = new Input({
      source: new BlobSource(new Blob([new Uint8Array(bytes)])),
      formats: ALL_FORMATS,
    });
    try {
      expect(await input.getPrimaryAudioTrack()).toBeNull();
      expect(await input.computeDuration()).toBeCloseTo(4, 2);
    } finally {
      input.dispose();
    }
    expect((await exportedPixels(output, 3.8)).yellow).toBe(0);
    expect((await exportedPixels(output, 47 / 12)).yellow).toBeGreaterThan(200);
    for (const [time, camera] of samples) {
      const { red, blue, green } = await exportedPixels(output, time);
      expect(blue).toBeGreaterThan(500);
      expect(green).toBe(0);
      if (camera) expect(red).toBeGreaterThan(20);
      else expect(red).toBe(0);
    }
  } finally {
    host.server.close();
  }
});
