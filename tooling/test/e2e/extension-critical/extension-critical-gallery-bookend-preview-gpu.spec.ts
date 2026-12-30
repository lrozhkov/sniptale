import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { resolveMediaFitFrame } from '../../../../apps/extension/src/features/video/project/window-geometry';
import type { QuickEditPresentationSettings } from '../../../../apps/extension/src/features/video/review/advanced/presentation';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { enableGpuPreviewProof } from '../support/gpu-preview-proof';
import { chooseInspectorValue, openPreviewDiagnostics } from '../support/inspector-utilities';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

enableGpuPreviewProof();

type VideoSlot = Extract<QuickEditPresentationSettings['intro'], { mode: 'video' }>;
const grid = 64;
async function persisted(page: Page) {
  const workspace = await readNativeReviewWorkspace(page, 'recording:beta-v1-recording');
  if (!workspace) throw new Error('Gallery bookend workspace was not persisted');
  const operation = workspace.history
    .slice(0, workspace.cursor)
    .findLast((entry) => entry.target === 'advancedContent');
  const presentation =
    operation?.target === 'advancedContent'
      ? operation.after.presentation
      : workspace.advanced.presentation;
  if (!presentation) throw new Error('Gallery presentation settings are unavailable');
  return { presentation, history: { cursor: workspace.cursor, operations: workspace.history } };
}
async function pixels(front: Locator) {
  return front.evaluate((canvas: HTMLCanvasElement, size) => {
    const sample = document.createElement('canvas');
    sample.width = sample.height = size;
    try {
      const context = sample.getContext('2d');
      if (!context) throw new Error('Gallery bookend readback is unavailable');
      context.drawImage(canvas, 0, 0, size, size);
      return [...context.getImageData(0, 0, size, size).data];
    } finally {
      sample.width = sample.height = 0;
    }
  }, grid);
}
function meanError(a: number[], b: number[]) {
  expect(a.length).toBe(b.length);
  return a.reduce((sum, channel, index) => sum + Math.abs(channel - b[index]!), 0) / a.length;
}
async function normalizedReference(
  page: Page,
  bytes: Buffer,
  slot: VideoSlot,
  front: Locator,
  time: number
) {
  const output = await front.evaluate((canvas: HTMLCanvasElement) => ({
    width: canvas.width,
    height: canvas.height,
  }));
  const frame = resolveMediaFitFrame({
    source: slot.video.source,
    output,
    fit: slot.video.fit,
    crop: slot.video.crop,
  });
  const reference = await page.evaluate(
    async ({ encoded, output, frame, time, fill, grid }) => {
      const video = document.createElement('video');
      video.muted = true;
      video.preload = 'auto';
      const url = URL.createObjectURL(
        new Blob([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], { type: 'video/mp4' })
      );
      const raster = document.createElement('canvas'),
        normalized = document.createElement('canvas'),
        sample = document.createElement('canvas');
      try {
        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve();
          video.onerror = () => reject(new Error('Normalized video reference decode failed'));
          video.src = url;
        });
        await new Promise<void>((resolve) => {
          video.onseeked = () => resolve();
          video.currentTime = time;
        });
        normalized.width = video.videoWidth;
        normalized.height = video.videoHeight;
        raster.width = output.width;
        raster.height = output.height;
        sample.width = sample.height = grid;
        const context = raster.getContext('2d'),
          sourceContext = normalized.getContext('2d'),
          small = sample.getContext('2d');
        if (!context || !sourceContext || !small)
          throw new Error('Normalized video reference canvas is unavailable');
        context.fillStyle = fill;
        context.fillRect(0, 0, raster.width, raster.height);
        // HTMLvideo applies container display rotation; raw VideoFrame pixels are not the reference.
        sourceContext.drawImage(video, 0, 0, normalized.width, normalized.height);
        context.drawImage(normalized, frame.x, frame.y, frame.width, frame.height);
        small.drawImage(raster, 0, 0, grid, grid);
        const metadataFrame = new VideoFrame(video);
        let decodedMetadata;
        try {
          decodedMetadata = {
            timestamp: metadataFrame.timestamp,
            colorSpace: {
              fullRange: metadataFrame.colorSpace.fullRange,
              matrix: metadataFrame.colorSpace.matrix,
              primaries: metadataFrame.colorSpace.primaries,
              transfer: metadataFrame.colorSpace.transfer,
            },
          };
        } finally {
          metadataFrame.close();
        }
        return {
          decodedMetadata,
          pixels: [...small.getImageData(0, 0, grid, grid).data],
          displayWidth: video.videoWidth,
          displayHeight: video.videoHeight,
          mediaTime: video.currentTime,
        };
      } finally {
        video.pause();
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(url);
        raster.width =
          raster.height =
          normalized.width =
          normalized.height =
          sample.width =
          sample.height =
            0;
      }
    },
    { encoded: bytes.toString('base64'), output, frame, time, fill: slot.video.fillColor, grid }
  );
  return { ...reference, output, frame };
}
function videoError(
  expected: number[],
  actual: number[],
  frame: ReturnType<typeof resolveMediaFitFrame>,
  output: { width: number; height: number }
) {
  let total = 0,
    content = 0,
    bottom = 0,
    count = 0,
    contentCount = 0,
    bottomCount = 0,
    max = 0;
  const left = Math.max(0, (frame.x / output.width) * grid);
  const right = Math.min(grid, ((frame.x + frame.width) / output.width) * grid);
  const top = Math.max(0, (frame.y / output.height) * grid);
  const end = Math.min(grid, ((frame.y + frame.height) / output.height) * grid);
  for (let y = 0; y < grid; y++)
    for (let x = 0; x < grid; x++)
      for (let c = 0; c < 3; c++) {
        const i = (y * grid + x) * 4 + c,
          delta = Math.abs(expected[i]! - actual[i]!);
        total += delta;
        count++;
        max = Math.max(max, delta);
        if (
          x >= Math.ceil(left) &&
          x < Math.floor(right) &&
          y >= Math.ceil(top) &&
          y < Math.floor(end)
        ) {
          content += delta;
          contentCount++;
          if (y >= Math.floor(end) - 4) {
            bottom += delta;
            bottomCount++;
          }
        }
      }
  if (!contentCount || !bottomCount) throw new Error('Video reference content coverage is empty');
  return {
    mean: total / count,
    contentMean: content / contentCount,
    bottomMean: bottom / bottomCount,
    max,
  };
}

function projectTab(review: Locator, key: 'presentation' | 'previewSection') {
  return review
    .locator('[data-ui="gallery.videoReview.previewInspector"]')
    .getByRole('tab', { name: translate(`gallery.videoReview.${key}`, 'en'), exact: true });
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`Gallery GPU bookend image and normalized video ${viewport.name}`, async ({
    page,
  }, info) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ ...viewport.size });
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const fields = review.locator('[data-ui="gallery.videoReview.presentationInspector"]');
    const intro = fields.locator(
      `section[aria-label="${label('gallery.videoReview.presentationIntro')}"]`
    );
    const preview = intro.locator('[data-ui="gallery.videoReview.presentationMediaPreview"]');
    const front = preview.locator(
      '[data-ui="gallery.videoReview.presentationMedia.gpuHost"] [data-preview-inspector-canvas]'
    );
    const main = review.locator('[data-ui="gallery.videoReview.stage"] video').first();
    const transport = () =>
      main.evaluate((video: HTMLVideoElement) => ({
        time: video.currentTime,
        paused: video.paused,
        rate: video.playbackRate,
        source: video.currentSrc,
      }));
    const chooseLibrary = async (filename: string) => {
      await intro
        .getByRole('button', {
          name: label('gallery.videoReview.presentationLibrary'),
          exact: true,
        })
        .click();
      const drawer = page.locator('[data-ui="gallery.videoReview.presentationLibrary.drawer"]');
      await drawer.locator(`button[title=${JSON.stringify(filename)}]`).click();
      await expect(drawer).toHaveCount(0);
      await expect(fields).toHaveAttribute('aria-busy', 'false');
    };
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': 'en',
          'sniptale-theme-preference': 'light',
          sniptale_quick_preview_preferences: {
            renderer: 'gpu',
            rasterPreset: 'current',
            frameRate: 'current',
            pausedQuality: 'same',
            showFrameRate: false,
          },
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      const encoded = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 641;
        canvas.height = 201;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Bookend PNG fixture failed');
        context.fillStyle = '#ff0000';
        context.fillRect(0, 0, 321, 201);
        context.fillStyle = '#00ffff';
        context.fillRect(321, 0, 320, 201);
        return canvas.toDataURL('image/png').split(',')[1]!;
      });
      const imageName = 'Two-tone Gallery bookend.png';
      const videos = await Promise.all(
        ['review-avc-rotated.mp4', 'review-avc-padded-color.mp4'].map(async (name) => ({
          name,
          bytes: await readFile(new URL(`../fixtures/${name}`, import.meta.url)),
        }))
      );
      await page
        .locator('input[type="file"][multiple]')
        .setInputFiles([
          { name: imageName, mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64') },
          ...videos.map(({ name, bytes }) => ({ name, mimeType: 'video/mp4', buffer: bytes })),
        ]);
      for (const name of [imageName, ...videos.map((video) => video.name)])
        await expect(page.getByRole('button', { name, exact: true }).first()).toBeVisible();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await review
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await review.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
      await projectTab(review, 'presentation').click();
      await intro
        .getByRole('button', {
          name: label('gallery.videoReview.presentationBookend'),
          exact: true,
        })
        .click();
      await chooseLibrary(imageName);
      await expect
        .poll(async () => (await persisted(page)).presentation.intro.image?.filename)
        .toBe(imageName);
      await expect(preview).toHaveAttribute('aria-busy', 'false');
      await expect(front).toHaveCount(1);
      await expect
        .poll(() =>
          front.evaluate((canvas: HTMLCanvasElement) => {
            try {
              return canvas.getContext('2d') === null;
            } catch (error) {
              if (error instanceof DOMException && error.name === 'InvalidStateError') return true;
              throw error;
            }
          })
        )
        .toBe(true);
      await expect
        .poll(async () => {
          const data = await pixels(front),
            left = (32 * grid + 16) * 4,
            right = (32 * grid + 48) * 4;
          return (
            data[left]! > 240 && data[left + 1]! < 15 && data[right]! < 15 && data[right + 1]! > 240
          );
        })
        .toBe(true);
      const contained = await pixels(front);
      expect(Math.min(...contained.filter((_, index) => index % 4 === 3))).toBeGreaterThanOrEqual(
        254
      );
      const framing = intro
        .locator('summary')
        .filter({ hasText: label('gallery.videoReview.presentationFraming') });
      if ((await framing.locator('..').getAttribute('open')) === null) await framing.click();
      await chooseInspectorValue(
        page,
        intro,
        label('gallery.videoReview.presentationFit'),
        label('gallery.videoReview.presentationCover')
      );
      await expect
        .poll(async () => (await persisted(page)).presentation.intro.image?.fit)
        .toBe('cover');
      await expect.poll(async () => meanError(contained, await pixels(front))).toBeGreaterThan(4);
      const accepted = await pixels(front),
        baseline = await persisted(page),
        pinned = await transport();
      const pan = intro.getByRole('textbox', {
        name: label('gallery.videoReview.presentationPanX'),
        exact: true,
      });
      const drag = async () => {
        await pan.hover();
        const box = (await pan.boundingBox())!;
        await page.mouse.down();
        // Drag upward for +60 percentage points without crossing the right edge.
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 150, { steps: 4 });
      };
      await drag();
      await expect.poll(async () => meanError(accepted, await pixels(front))).toBeGreaterThan(4);
      expect((await persisted(page)).history).toEqual(baseline.history);
      expect(await transport()).toEqual(pinned);
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect
        .poll(async () => meanError(accepted, await pixels(front)))
        .toBeLessThanOrEqual(1);
      expect((await persisted(page)).history).toEqual(baseline.history);
      await drag();
      await expect.poll(async () => meanError(accepted, await pixels(front))).toBeGreaterThan(4);
      await page.mouse.up();
      await expect
        .poll(async () => (await persisted(page)).history.cursor)
        .toBe(baseline.history.cursor + 1);
      expect((await persisted(page)).history.operations).toHaveLength(
        baseline.history.operations.length + 1
      );
      await review
        .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
        .click();
      await expect
        .poll(async () => (await persisted(page)).history.cursor)
        .toBe(baseline.history.cursor);
      expect((await persisted(page)).presentation).toEqual(baseline.presentation);
      expect(await transport()).toEqual(pinned);
      await expect
        .poll(async () => meanError(accepted, await pixels(front)))
        .toBeLessThanOrEqual(1);
      await preview.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath('gallery-bookend-image-gpu.png'),
        fullPage: false,
      });
      for (const { name, bytes } of videos) {
        await chooseLibrary(name);
        await expect
          .poll(async () => (await persisted(page)).presentation.intro.video?.filename)
          .toBe(name);
        const beforeSeek = await persisted(page),
          beforeTransport = await transport();
        const position = preview.getByRole('textbox', {
          name: label('gallery.videoReview.presentationMediaPosition'),
          exact: true,
        });
        await expect(preview).toHaveAttribute('aria-busy', 'false');
        await expect(front).toHaveCount(1);
        const previousFront = await front.elementHandle();
        if (!previousFront) throw new Error('Initial GPU video front is unavailable');
        try {
          await position.fill('0.75');
          await position.press('Enter');
          await expect
            .poll(() => front.evaluate((canvas, previous) => canvas !== previous, previousFront))
            .toBe(true);
        } finally {
          await previousFront.dispose();
        }
        await expect.poll(async () => Number(await position.inputValue())).toBe(0.75);
        await expect(preview).toHaveAttribute('aria-busy', 'false');
        expect((await persisted(page)).history).toEqual(beforeSeek.history);
        expect(await transport()).toEqual(beforeTransport);
        const slot = (await persisted(page)).presentation.intro;
        if (slot.mode !== 'video') throw new Error('Gallery video bookend mode was not retained');
        const reference = await normalizedReference(page, bytes, slot, front, 0.75);
        const heldGpuPixels = await pixels(front);
        const historyBeforeRenderer = (await persisted(page)).history;
        const transportBeforeRenderer = await transport();
        const changeRenderer = async (mode: 'gpu' | 'legacy') => {
          await projectTab(review, 'previewSection').click();
          await openPreviewDiagnostics(review);
          await chooseInspectorValue(
            page,
            review.locator('[data-ui="gallery.videoReview.previewInspector"]'),
            label('editor.scene.previewRenderer'),
            label(
              mode === 'gpu'
                ? 'editor.scene.previewRendererGpu'
                : 'editor.scene.previewRendererLegacy'
            )
          );
          await projectTab(review, 'presentation').click();
          await expect(preview).toHaveAttribute('aria-busy', 'false');
          await position.fill('0.75');
          await position.press('Enter');
          await expect.poll(async () => Number(await position.inputValue())).toBe(0.75);
        };
        const fallback = preview.locator('canvas[data-preview-inspector-canvas]');
        let legacyPixels: number[] = [],
          legacyFailure: unknown;
        let baselineComparison: ReturnType<typeof videoError> | null = null;
        try {
          await changeRenderer('legacy');
          await expect(fallback).toHaveCount(1);
          await expect
            .poll(() =>
              fallback.evaluate((canvas: HTMLCanvasElement) => {
                try {
                  return canvas.getContext('2d') !== null;
                } catch (error) {
                  if (error instanceof DOMException && error.name === 'InvalidStateError')
                    return false;
                  throw error;
                }
              })
            )
            .toBe(true);
          await expect
            .poll(async () => {
              legacyPixels = await pixels(fallback);
              baselineComparison = videoError(
                legacyPixels,
                heldGpuPixels,
                reference.frame,
                reference.output
              );
              return baselineComparison.contentMean;
            })
            .toBeLessThanOrEqual(5);
        } catch (error) {
          legacyFailure = error;
        } finally {
          const diagnostic = info.outputPath(name.replace('.mp4', '-legacy-baseline.json'));
          await writeFile(
            diagnostic,
            JSON.stringify(
              {
                requestedTime: 0.75,
                gpuOutput: reference.output,
                fit: reference.frame,
                comparison: baselineComparison,
                heldGpuPixels,
                legacyPixels,
              },
              null,
              2
            )
          );
          await info.attach(name + '-legacy-baseline', {
            path: diagnostic,
            contentType: 'application/json',
          });
          await changeRenderer('gpu');
          await expect(front).toHaveCount(1);
          await expect
            .poll(async () => meanError(heldGpuPixels, await pixels(front)))
            .toBeLessThanOrEqual(1);
        }
        expect((await persisted(page)).history).toEqual(historyBeforeRenderer);
        expect(await transport()).toEqual(transportBeforeRenderer);
        if (legacyFailure) throw legacyFailure;
        if (legacyPixels.length !== grid * grid * 4)
          throw new Error('Legacy video baseline was not captured');
        const capturedBaseline = videoError(
          legacyPixels,
          heldGpuPixels,
          reference.frame,
          reference.output
        );
        expect(capturedBaseline.mean).toBeLessThanOrEqual(5);
        expect(capturedBaseline.bottomMean).toBeLessThanOrEqual(5);

        if (name === 'review-avc-rotated.mp4') {
          expect([slot.video.source.width, slot.video.source.height]).toEqual([90, 160]);
          expect([reference.displayWidth, reference.displayHeight]).toEqual([90, 160]);
        }
        let comparison = videoError(
          reference.pixels,
          await pixels(front),
          reference.frame,
          reference.output
        );
        try {
          await expect
            .poll(async () => {
              comparison = videoError(
                reference.pixels,
                await pixels(front),
                reference.frame,
                reference.output
              );
              return comparison.contentMean;
            })
            .toBeLessThanOrEqual(5);
        } finally {
          const diagnostic = info.outputPath(name.replace('.mp4', '-pixels.json'));
          await writeFile(
            diagnostic,
            JSON.stringify(
              {
                requestedTime: 0.75,
                source: slot.video.source,
                reference: {
                  width: reference.displayWidth,
                  height: reference.displayHeight,
                  time: reference.mediaTime,
                  decodedMetadata: reference.decodedMetadata,
                },
                gpuOutput: reference.output,
                fit: reference.frame,
                comparison,
              },
              null,
              2
            )
          );
          await info.attach(name + '-pixels', {
            path: diagnostic,
            contentType: 'application/json',
          });
        }
        expect(comparison.mean).toBeLessThanOrEqual(5);
        expect(comparison.bottomMean).toBeLessThanOrEqual(5);
        await preview.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: info.outputPath(name.replace('.mp4', '-gpu.png')),
          fullPage: false,
        });
      }
    } finally {
      await page.mouse.up().catch(() => {});
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

/** Encode twenty colored frames, then remux PTS while retaining their shorter nominal duration. */
function createVfrBookendControl(output: string, leading: number) {
  const source = join(dirname(output), 'source-cfr.webm');
  execFileSync(
    '/usr/bin/ffmpeg',
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=160x90:r=10:d=1',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=160x90:r=10:d=1',
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1:a=0[v]',
      '-map',
      '[v]',
      '-r',
      '10',
      '-frames:v',
      '20',
      '-c:v',
      'libvpx',
      '-deadline',
      'realtime',
      '-cpu-used',
      '8',
      '-threads',
      '1',
      '-g',
      '10',
      '-b:v',
      '200k',
      '-an',
      '-fflags',
      '+bitexact',
      '-flags:v',
      '+bitexact',
      '-y',
      source,
    ],
    { timeout: 10_000 }
  );
  execFileSync(
    '/usr/bin/ffmpeg',
    [
      '-v',
      'error',
      '-i',
      source,
      '-map',
      '0:v:0',
      '-an',
      '-c:v',
      'copy',
      '-bsf:v',
      'setts=pts=3*PTS:dts=3*DTS',
      '-output_ts_offset',
      String(leading),
      '-fflags',
      '+bitexact',
      '-y',
      output,
    ],
    { timeout: 10_000 }
  );
  const probe: unknown = JSON.parse(
    execFileSync(
      '/usr/bin/ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_packets',
        '-show_entries',
        'packet=pts_time,duration_time',
        '-of',
        'json',
        output,
      ],
      { encoding: 'utf8', timeout: 10_000, maxBuffer: 128 * 1024 }
    )
  );
  if (!probe || typeof probe !== 'object' || !('packets' in probe) || !Array.isArray(probe.packets))
    throw new Error('The VFR control packet inventory is unavailable');
  const packets = probe.packets
    .map((packet: unknown) => {
      if (
        !packet ||
        typeof packet !== 'object' ||
        !('pts_time' in packet) ||
        !('duration_time' in packet) ||
        typeof packet.pts_time !== 'string' ||
        !packet.pts_time.trim() ||
        typeof packet.duration_time !== 'string' ||
        !packet.duration_time.trim()
      )
        throw new Error('The VFR control packet metadata is invalid');
      const timestamp = Number(packet.pts_time),
        duration = Number(packet.duration_time);
      if (!Number.isFinite(timestamp) || !Number.isFinite(duration) || duration <= 0)
        throw new Error('The VFR control packet time is invalid');
      return { timestamp, duration };
    })
    .sort((left, right) => left.timestamp - right.timestamp);
  expect(packets.map((packet) => packet.timestamp)).toEqual(
    Array.from({ length: 20 }, (_, index) => (index * 300 + Math.round(leading * 1000)) / 1000)
  );
  expect(packets.every((packet) => packet.duration === 0.1)).toBe(true);
  return {
    packetCount: packets.length,
    firstPTS: leading,
    nominalDuration: 0.1,
    presentationGap: 0.3,
    heldPTS: (2700 + Math.round(leading * 1000)) / 1000,
    nextPTS: (3000 + Math.round(leading * 1000)) / 1000,
  };
}

for (const leading of [0, 0.017]) {
  test(`Gallery bookend VFR long hold and changed source keep GPU pixels${leading ? ' with leading PTS' : ''}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    const fixtureDirectory = await mkdtemp(join(tmpdir(), 'sniptale-bookend-vfr-'));
    const host = await startHostServer().catch(async (error: unknown) => {
      await rm(fixtureDirectory, { recursive: true, force: true });
      throw error;
    });
    const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const fields = review.locator('[data-ui="gallery.videoReview.presentationInspector"]');
    const intro = fields.locator(
      `section[aria-label="${label('gallery.videoReview.presentationIntro')}"]`
    );
    const preview = intro.locator('[data-ui="gallery.videoReview.presentationMediaPreview"]');
    const front = preview.locator(
      '[data-ui="gallery.videoReview.presentationMedia.gpuHost"] [data-preview-inspector-canvas]'
    );
    const main = review.locator('[data-ui="gallery.videoReview.stage"] video').first();
    const transport = () =>
      main.evaluate((video: HTMLVideoElement) => ({
        time: video.currentTime,
        paused: video.paused,
        rate: video.playbackRate,
        source: video.currentSrc,
      }));
    const fixture = join(fixtureDirectory, 'bookend-vfr.webm');
    const reference = (frameIndex: number) => {
      const bytes = execFileSync(
        '/usr/bin/ffmpeg',
        [
          '-v',
          'error',
          '-i',
          fixture,
          '-vf',
          `select=eq(n\\,${frameIndex})`,
          '-fps_mode',
          'passthrough',
          '-frames:v',
          '1',
          '-f',
          'rawvideo',
          '-pix_fmt',
          'rgb24',
          'pipe:1',
        ],
        { timeout: 10_000, maxBuffer: 128 * 1024 }
      );
      expect(bytes.byteLength).toBe(160 * 90 * 3);
      return [
        [20, 70],
        [70, 80],
        [40, 82],
      ].map(([x, y]) => [...bytes.subarray((y! * 160 + x!) * 3, (y! * 160 + x!) * 3 + 3)]);
    };
    const error = (a: number[][], b: number[][]) =>
      Math.max(
        ...a.flatMap((color, index) =>
          color.map((value, channel) => Math.abs(value - b[index]![channel]!))
        )
      );
    const colors = async () => {
      const data = await pixels(front);
      return [
        [20 / 160, 70 / 90],
        [70 / 160, 80 / 90],
        [40 / 160, 82 / 90],
      ].map(([x, y]) => {
        const offset = (Math.floor(y! * grid) * grid + Math.floor(x! * grid)) * 4;
        return data.slice(offset, offset + 3);
      });
    };
    try {
      const fixtureFacts = createVfrBookendControl(fixture, leading);
      const bytes = await readFile(fixture);
      const red = reference(9),
        blue = reference(10);
      expect(error(red, blue)).toBeGreaterThan(128);
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'light' },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      const filename = 'VFR bookend.webm';
      await page
        .locator('input[type="file"][multiple]')
        .setInputFiles([{ name: filename, mimeType: 'video/webm', buffer: bytes }]);
      await expect(page.getByRole('button', { name: filename, exact: true }).first()).toBeVisible();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await review
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await review.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
      await projectTab(review, 'presentation').click();
      await intro
        .getByRole('button', {
          name: label('gallery.videoReview.presentationBookend'),
          exact: true,
        })
        .click();
      await intro
        .getByRole('button', {
          name: label('gallery.videoReview.presentationLibrary'),
          exact: true,
        })
        .click();
      const drawer = page.locator('[data-ui="gallery.videoReview.presentationLibrary.drawer"]');
      await drawer.locator(`button[title="${filename}"]`).click();
      await expect(drawer).toHaveCount(0);
      await expect(fields).toHaveAttribute('aria-busy', 'false');
      await expect(preview).toHaveAttribute('aria-busy', 'false');
      await expect(front).toBeVisible();
      const initial = await persisted(page),
        mainClock = await transport();
      const position = preview.getByRole('textbox', {
        name: label('gallery.videoReview.presentationMediaPosition'),
        exact: true,
      });
      const seek = async (time: number) => {
        const before = await front.elementHandle();
        if (!before) throw new Error('Previous bookend publication is unavailable');
        try {
          await position.fill(String(time));
          await position.press('Enter');
          await expect
            .poll(() => front.evaluate((canvas, previous) => canvas !== previous, before), {
              message: 'A valid VFR source interval must produce a new accepted GPU publication',
            })
            .toBe(true);
          await expect(preview.getByRole('alert')).toHaveCount(0);
          await expect(front).toBeVisible();
          await expect.poll(async () => Number(await position.inputValue())).toBe(time);
        } finally {
          await before.dispose();
        }
      };
      await seek(2.91);
      await expect.poll(async () => error(red, await colors())).toBeLessThan(4);
      const held = await colors();
      await seek(3.02);
      await expect.poll(async () => error(blue, await colors())).toBeLessThan(4);
      const changed = await colors();
      expect(error(held, changed)).toBeGreaterThan(128);
      expect((await persisted(page)).history).toEqual(initial.history);
      expect(await transport()).toEqual(mainClock);
      await writeFile(
        info.outputPath('gallery-bookend-vfr-source.json'),
        JSON.stringify(
          {
            viewport: page.viewportSize(),
            fixtureFacts,
            source: {
              generator:
                'Twenty synthetic frames; PTS remux x3; nominal duration100ms, actual gap300ms',
              width: 160,
              height: 90,
              sha256: createHash('sha256').update(bytes).digest('hex'),
            },
            actualRaster: await front.evaluate((canvas: HTMLCanvasElement) => ({
              width: canvas.width,
              height: canvas.height,
            })),
            held: {
              target: 2.91,
              expectedPTS: fixtureFacts.heldPTS,
              nextPTS: fixtureFacts.nextPTS,
              packetDuration: fixtureFacts.nominalDuration,
              reference: red,
              actual: held,
            },
            changed: {
              target: 3.02,
              expectedPTS: fixtureFacts.nextPTS,
              nextPTS: (3300 + Math.round(leading * 1000)) / 1000,
              reference: blue,
              actual: changed,
            },
            maximumRGBDifference: Math.max(error(red, held), error(blue, changed)),
            limitation:
              'Independent FFmpeg pixels and actual accepted GPU publication. Controlled ' +
              'provider/owner proof establishes source intervals and lifetime. No FPS ' +
              'claim.',
          },
          null,
          2
        )
      );
      await preview.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath('gallery-bookend-vfr-source.png'),
        fullPage: false,
      });
    } finally {
      try {
        await new Promise<void>((resolve, reject) =>
          host.server.close((error) => (error ? reject(error) : resolve()))
        );
      } finally {
        await rm(fixtureDirectory, { recursive: true, force: true });
      }
    }
  });
}
