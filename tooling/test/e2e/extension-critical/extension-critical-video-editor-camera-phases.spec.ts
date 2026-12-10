import { hydrateVideoProject } from '../../../../apps/extension/src/features/video/project/hydration';
import { readFile, writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import {
  createVideoProjectFromRecording,
  createVideoProjectAsset,
  createVideoProjectTrack,
} from '../../../../apps/extension/src/features/video/project/factories/creation';
import { createVideoClipFromAsset } from '../../../../apps/extension/src/features/video/project/factories/clip';
import { DEFAULT_WINDOW_HEADER } from '../../../../packages/runtime-contracts/src/window-header';
import { translate } from '../support/catalog-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { readNativeVideoProject } from '../support/native-video-project';
import { checkInspectorPaintedFont } from '../support/inspector-utilities';
import { startHostServer } from '../support/host-server';
import {
  applyHarnessBootstrap,
  GALLERY_HARNESS_PATH,
  VIDEO_EDITOR_HARNESS_PATH,
  OFFSCREEN_HARNESS_PATH,
  emitTrustedOffscreenHarnessRuntimeMessage,
  getRuntimeMessagesByType,
  VideoMessageType,
} from '../extension-critical.helpers';

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#22d3ee"/></svg>';

// At .05 the smooth entry places the cyan edge at x=204.375; both cubic and linear miss this pair.
// The disabled phases hold the second camera target through its former exit window.
const cameraLandmarks = [
  [0.05, 198, 'smooth-left', false],
  [0.05, 211, 'smooth-right', true],
  [0.3, 226, 'linear-exit-left', false],
  [0.3, 240, 'linear-exit-right', true],
  [0.9, 100, 'none-enter', true],
  [1.125, 100, 'none-exit', true],
] as const;

async function openFixture(
  page: Page,
  origin: string,
  locale: 'en' | 'ru' = 'en',
  theme = 'dark',
  authored = false
) {
  const bytes = await readFile(new URL('../fixtures/review-vp8-opus.webm', import.meta.url));
  const project = createVideoProjectFromRecording({
    recordingId: 'beta-v1-recording',
    filename: 'beta-v1.webm',
    width: 160,
    height: 90,
    duration: 12,
    mimeType: 'video/webm',
    size: bytes.length,
  });
  project.width = 320;
  project.height = 180;
  project.duration = 1.2;
  project.version = 16;
  project.motionRegions = [
    {
      id: 'motion-first',
      startTime: 0,
      duration: 0.35,
      scale: 2.2,
      focusMode: 'MANUAL',
      focusPoint: { x: 100, y: 70 },
      targetAction: null,
      easing: 'EASE_IN_OUT',
      zoomInDuration: 0.2,
      zoomOutDuration: 0.15,
      motionBlurAmount: 0.45,
    },
    {
      id: 'motion-second',
      startTime: 0.85,
      duration: 0.35,
      scale: 1.7,
      focusMode: 'MANUAL',
      focusPoint: { x: 220, y: 110 },
      targetAction: null,
      easing: 'LINEAR',
      zoomInDuration: 0.15,
      zoomOutDuration: 0.15,
      motionBlurAmount: 0,
      incomingConnection: { fromRegionId: 'motion-first', easing: 'LINEAR' },
    },
  ];
  if (authored) {
    project.version = 18;
    project.fps = 40;
    project.motionRegions[0]!.phaseTransitions = { enter: 'ease-in-out', exit: 'linear' };
    project.motionRegions[1]!.phaseTransitions = { enter: 'none', exit: 'none' };
    for (const region of project.motionRegions) {
      region.motionBlurAmount = 0;
      delete region.incomingConnection;
    }
  }
  project.backgroundColor = '#123456';
  project.sceneBackground = { kind: 'solid', color: '#123456' };
  const video = project.clips.find((clip) => clip.type === 'VIDEO')!;
  if (video.type !== 'VIDEO') throw new Error('Missing video');
  Object.assign(video, {
    duration: 1.2,
    sourceDuration: 1.2,
    fitMode: 'STRETCH',
    windowCornerRadius: 0,
    windowHeader: { ...DEFAULT_WINDOW_HEADER, title: 'Window' },
    sourceCrop: { x: 0.25, y: 0, width: 0.5, height: 1 },
    transform: { ...video.transform, x: 20, y: 30, width: 140, height: 120, opacity: 0.37 },
  });
  const track = createVideoProjectTrack('Image', 1, 'PRIMARY');
  const imageAsset = createVideoProjectAsset(
    'Image',
    'IMAGE',
    { kind: 'project-asset', projectAssetId: 'radius-image' },
    {
      width: 100,
      height: 100,
      duration: null,
      mimeType: 'image/svg+xml',
      size: new TextEncoder().encode(svg).length,
      hasAudio: false,
      audioPeaks: null,
    }
  );
  const image = createVideoClipFromAsset(track.id, imageAsset, 320, 180);
  if (image.type !== 'IMAGE') throw new Error('Missing image');
  image.duration = 1.2;
  image.windowCornerRadius = 0;
  image.windowHeader = { ...DEFAULT_WINDOW_HEADER };
  image.transform.opacity = 0.61;
  image.fitMode = 'STRETCH';
  image.transform = { ...image.transform, x: 180, y: 40, width: 120, height: 100 };
  project.tracks.push(track);
  project.assets.push(imageAsset);
  project.clips.push(image);
  Object.assign(project, hydrateVideoProject(project));
  await applyHarnessBootstrap(page, {
    preserveMediaLibrary: true,
    videoProjects: [project],
    storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
  });
  await page.addInitScript((language) => {
    localStorage.setItem('sniptale-locale-preference', language);
    if (sessionStorage.getItem('motion-blur-seeded')) {
      const bootstrap: unknown = Reflect.get(window, '__sniptaleHarnessBootstrap');
      if (typeof bootstrap === 'object' && bootstrap !== null)
        Reflect.deleteProperty(bootstrap, 'videoProjects');
    }
  }, locale);
  await page.goto(`${origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
  await page.evaluate(async (svg) => {
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const objects = await (
      await (await navigator.storage.getDirectory()).getDirectoryHandle('sniptale-assets')
    ).getDirectoryHandle('objects');
    const file = await objects.getFileHandle('radius-image-bytes', { create: true });
    const writer = await file.createWritable();
    await writer.write(blob);
    await writer.close();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('sniptale-db');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const tx = db.transaction(['project_assets', 'asset_refs', 'asset_owners'], 'readwrite');
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    tx.objectStore('project_assets').put({
      id: 'radius-image',
      assetId: 'radius-image-bytes',
      mimeType: blob.type,
      size: blob.size,
      createdAt: 1,
    });
    tx.objectStore('asset_refs').put({
      assetId: 'radius-image-bytes',
      location: { kind: 'opfs', objectKey: 'objects/radius-image-bytes' },
      mimeType: blob.type,
      size: blob.size,
      createdAt: 1,
      sha256: null,
    });
    tx.objectStore('asset_owners').put({
      assetId: 'radius-image-bytes',
      ownerKind: 'project-asset',
      ownerId: 'radius-image',
      role: 'body',
    });
    await done;
    db.close();
    sessionStorage.setItem('motion-blur-seeded', 'true');
  }, svg);
  await page.goto(`${origin}${VIDEO_EDITOR_HARNESS_PATH}?project=${project.id}&theme=${theme}`);
  await expect(page.locator('[data-ui="video-editor.timeline.surface"]')).toBeVisible();
  return { project, video, image };
}

for (const [index, viewport] of PRIMARY_BROWSER_VIEWPORTS.entries()) {
  const locale = index === 0 ? 'en' : 'ru',
    theme = index === 0 ? 'dark' : 'light';
  test(`independent camera phase inspector ${viewport.size.width} ${locale}`, async ({
    page,
  }, info) => {
    test.setTimeout(180000);
    await page.setViewportSize({ ...viewport.size });
    await page.emulateMedia({ colorScheme: theme });
    const host = await startHostServer(),
      errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    const read = async () => (await readNativeVideoProject(page))!;
    const first = async () =>
      (await read()).motionRegions!.find((region) => region.id === 'motion-first')!;
    const phase = (name: string) =>
      page.locator(`[data-ui="video-editor.motion.transition"][data-phase="${name}"]`);
    const duration = (name: string) =>
      phase(name).getByRole('textbox', {
        name: label('gallery.videoReview.zoomTransitionDuration'),
        exact: true,
      });
    const choose = async (name: string, key: Parameters<typeof translate>[0]) => {
      const field = phase(name),
        text = label(key);
      await field.scrollIntoViewIfNeeded();
      const menu = field.locator('button[aria-haspopup="listbox"]');
      if (await menu.isVisible()) {
        await menu.click();
        await page.getByRole('option', { name: text, exact: true }).click();
      } else await field.getByRole('button', { name: text, exact: true }).click();
    };
    const selectFirst = async () => {
      await page
        .locator('[data-timeline-effect-segment="motion-first"]')
        .getByRole('button', {
          name: label('videoEditor.timeline.motionSegment') + ' · 2.20x',
          exact: true,
        })
        .click();
      const group = page.getByRole('button', {
        name: label('videoEditor.sidebar.inspectorGroupAnimation'),
        exact: true,
      });
      if (await group.isVisible()) await group.click();
    };
    try {
      await openFixture(page, host.origin, locale, theme);
      const before = await read();
      await selectFirst();
      await choose('enter', 'gallery.videoReview.transitionSmooth');
      await expect
        .poll(async () => (await first()).phaseTransitions)
        .toEqual({ enter: 'ease-in-out' });
      const authored = await read();
      const rememberedExit = (await first()).zoomOutDuration;
      await choose('enter', 'gallery.videoReview.transitionSmooth');
      expect(await read()).toEqual(authored);
      await choose('exit', 'gallery.videoReview.transitionNone');
      await expect(duration('exit')).toBeDisabled();
      await expect(duration('exit')).toHaveValue('0');
      await expect.poll(async () => (await first()).zoomOutDuration).toBe(rememberedExit);
      await expect.poll(async () => (await first()).phaseTransitions?.exit).toBe('none');
      await page.locator('[data-ui="video-editor.timeline.toolbar.undo"]').click();
      await expect(duration('exit')).toBeEnabled();
      await expect(duration('exit')).toHaveValue(String(rememberedExit));
      await expect
        .poll(async () => (await first()).phaseTransitions)
        .toEqual({ enter: 'ease-in-out' });
      await page.locator('[data-ui="video-editor.timeline.toolbar.redo"]').click();
      await expect(duration('exit')).toBeDisabled();
      await expect.poll(async () => (await first()).zoomOutDuration).toBe(rememberedExit);
      await choose('exit', 'gallery.videoReview.transitionLinear');
      await expect(duration('exit')).toHaveValue(String(rememberedExit));
      await duration('exit').fill('0.11');
      await duration('exit').press('Enter');
      await expect.poll(async () => (await first()).zoomOutDuration).toBe(0.11);
      await duration('enter').fill('0.18');
      await duration('enter').press('Enter');
      await expect.poll(async () => (await first()).zoomInDuration).toBe(0.18);
      const unchanged = await read();
      await duration('enter').fill('0.18');
      await duration('enter').press('Enter');
      expect(await read()).toEqual(unchanged);
      await checkInspectorPaintedFont(page, duration('enter'), 'camera-enter');
      await duration('enter').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('camera-phases.png'), fullPage: false });
      const close = page.locator('[data-ui="video-editor.materials.close"]');
      if (await close.isVisible()) await close.click();
      const inspector = page.locator('[data-ui="video-editor.floating.context-inspector"]'),
        handle = page.locator('[data-ui="video-editor.floating.context-inspector.resize"]'),
        rail = inspector.locator('[data-ui="video-editor.inspector.categories"] > nav');
      for (const size of [520, 359, 360, 361]) {
        const current = (await inspector.boundingBox())!.width,
          box = (await handle.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + 12);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + current - size, box.y + 12);
        await page.mouse.up();
        await expect
          .poll(async () => Math.round((await inspector.boundingBox())!.width))
          .toBe(size);
        await duration('exit').scrollIntoViewIfNeeded();
        const position = await rail.boundingBox();
        await duration('enter').scrollIntoViewIfNeeded();
        expect((await rail.boundingBox())?.y).toBe(position?.y);
        expect(await inspector.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(
          true
        );
        const curve = phase('enter').getByRole('button', {
          name: label('gallery.videoReview.zoomTransitionType'),
          exact: true,
        });
        await expect(curve).toHaveAttribute('aria-haspopup', 'listbox');
        await expect(curve).toHaveText(label('gallery.videoReview.transitionSmooth'));
        await page.screenshot({
          path: info.outputPath(`camera-phases-${size}.png`),
          fullPage: false,
        });
      }
      await page.locator('[data-ui="video-editor.inspector.presentation-toggle"]').click();
      await duration('enter').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('camera-phases-all.png'), fullPage: false });
      await page.locator('[data-ui="video-editor.inspector.presentation-toggle"]').click();
      const accepted = await read();
      expect(accepted.version).toBe(18);
      expect(accepted.clips).toEqual(before.clips);
      expect(accepted.assets).toEqual(before.assets);
      expect(accepted.motionRegions![1]).toEqual(before.motionRegions![1]);
      expect(accepted.motionRegions![0]!.motionBlurAmount).toBe(
        before.motionRegions![0]!.motionBlurAmount
      );
      expect(accepted.transitions).toEqual(before.transitions);
      await page.reload();
      await expect(page.locator('[data-ui="video-editor.timeline.surface"]')).toBeVisible();
      await selectFirst();
      await expect(duration('enter')).toHaveValue('0.18');
      await expect(duration('exit')).toHaveValue('0.11');
      expect((await first()).phaseTransitions).toEqual({ enter: 'ease-in-out', exit: 'linear' });
      if (index === 0) {
        await page.setViewportSize({ width: 1200, height: 560 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true
        );
      }
      await writeFile(
        info.outputPath('camera-phases-proof.json'),
        JSON.stringify(
          { accepted, history: true, unchangedEnter: true, otherRegionRetained: true },
          null,
          2
        )
      );
      expect(errors).toEqual([]);
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const format of ['MP4', 'WEBM'] as const)
  test(`encoded ${format} matches independent camera phase landmarks`, async ({ page }, info) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width: 1280, height: 560 });
    const host = await startHostServer();
    try {
      await openFixture(page, host.origin, 'en', 'dark', true);
      await expect.poll(async () => (await readNativeVideoProject(page))?.version).toBe(18);
      const project = (await readNativeVideoProject(page))!;
      const playhead = page.locator('[data-ui="video-editor.timeline.playhead-handle"]');
      const front = page.locator('[data-preview-stage-canvas]');
      await playhead.press('Home');
      const liveSamples: number[][] = [];
      let frame = 0;
      for (const [time, x, phase, cyan] of cameraLandmarks) {
        while (frame < Math.round(time * project.fps)) {
          await playhead.press('ArrowRight');
          frame++;
        }
        await expect
          .poll(async () => Number(await playhead.getAttribute('aria-valuenow')))
          .toBeCloseTo(time, 3);
        const expected = cyan ? [28, 149, 179] : [18, 52, 86];
        let pixel: number[] = [];
        await expect
          .poll(
            async () => {
              pixel = await front.evaluate((source: HTMLCanvasElement, x) => {
                const canvas = document.createElement('canvas');
                canvas.width = 320;
                canvas.height = 180;
                const context = canvas.getContext('2d')!;
                context.drawImage(source, 0, 0, canvas.width, canvas.height);
                return Array.from(context.getImageData(x, 100, 1, 1).data);
              }, x);
              return Math.max(...expected.map((value, i) => Math.abs(value - pixel[i]!)));
            },
            { message: phase }
          )
          .toBeLessThanOrEqual(8);
        liveSamples.push(pixel);
      }
      await page.goto(`${host.origin}${OFFSCREEN_HARNESS_PATH}`);
      await page.locator('[data-ui="offscreen.harness.root"][data-state="ready"]').waitFor();
      const jobId = `camera-phases-${format}`;
      const input = await page.evaluate(
        async ({ jobId, project }) => {
          if (!window.__sniptaleOffscreenHarness) throw new Error('Missing export bridge');
          return window.__sniptaleOffscreenHarness.stageProjectExportInput(jobId, project);
        },
        { jobId, project }
      );
      await emitTrustedOffscreenHarnessRuntimeMessage(page, {
        input,
        jobId,
        type: VideoMessageType.OFFSCREEN_START_PROJECT_EXPORT,
        settings: {
          burnInSubtitles: false,
          downloadAfterExport: false,
          format,
          fps: 40,
          width: 320,
          height: 180,
          quality: 'MEDIUM',
          resolution: 'SOURCE',
          scope: 'project',
          subtitleSidecarFormats: [],
          ...(format === 'MP4' ? { mp4VideoCodec: 'VP9' } : { webmVideoCodec: 'VP9' }),
        },
      });
      await expect
        .poll(
          async () => {
            const failed = await getRuntimeMessagesByType(
              page,
              VideoMessageType.PROJECT_EXPORT_FAILED
            );
            if (failed.some((message) => message.jobId === jobId))
              throw new Error(JSON.stringify(failed));
            return (
              await getRuntimeMessagesByType(page, VideoMessageType.PROJECT_EXPORT_COMPLETED)
            ).some((message) => message.jobId === jobId);
          },
          { timeout: 120000 }
        )
        .toBe(true);
      const completion = (
        await getRuntimeMessagesByType(page, VideoMessageType.PROJECT_EXPORT_COMPLETED)
      ).find((message) => message.jobId === jobId)!;
      if (typeof completion.exportId !== 'string') throw new Error('Missing export identity');
      const sampleRequest = { exportId: completion.exportId, landmarks: cameraLandmarks };
      const proof = await page.evaluate(async ({ exportId, landmarks }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('sniptale-db');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const entry: unknown = await new Promise((resolve, reject) => {
          const request = db
            .transaction('project_exports')
            .objectStore('project_exports')
            .get(exportId);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        db.close();
        if (
          typeof entry !== 'object' ||
          entry === null ||
          !('assetId' in entry) ||
          typeof entry.assetId !== 'string'
        )
          throw new Error('Missing export asset');
        const objects = await (
          await (await navigator.storage.getDirectory()).getDirectoryHandle('sniptale-assets')
        ).getDirectoryHandle('objects');
        const file = await (await objects.getFileHandle(entry.assetId)).getFile();
        const video = document.createElement('video'),
          url = URL.createObjectURL(file);
        video.muted = true;
        document.body.append(video);
        video.src = url;
        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve();
          video.onerror = () => reject(new Error('Decode failed'));
        });
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 180;
        const context = canvas.getContext('2d')!;
        const samples = [];
        try {
          for (const [time, x, phase, cyan] of landmarks) {
            if (video.currentTime !== time)
              await new Promise<void>((resolve) => {
                const presented: VideoFrameRequestCallback = (_now, metadata) => {
                  if (Math.abs(metadata.mediaTime - time) < 0.012501) resolve();
                  else video.requestVideoFrameCallback(presented);
                };
                video.requestVideoFrameCallback(presented);
                video.currentTime = time;
              });
            context.drawImage(video, 0, 0);
            const pixel = Array.from(context.getImageData(x, 100, 1, 1).data),
              expected = [18, 52, 86].map((value, i) =>
                cyan ? value + 0.61 * ([34, 211, 238][i]! - value) : value
              );
            samples.push({
              time,
              x,
              phase,
              pixel,
              expected,
              error: expected.reduce((sum, value, i) => sum + Math.abs(pixel[i]! - value), 0) / 3,
            });
          }
          return {
            width: video.videoWidth,
            height: video.videoHeight,
            duration: video.duration,
            size: file.size,
            samples,
          };
        } finally {
          video.removeAttribute('src');
          video.remove();
          URL.revokeObjectURL(url);
        }
      }, sampleRequest);
      await writeFile(
        info.outputPath(`camera-phases-${format}.json`),
        JSON.stringify({ ...proof, liveSamples }, null, 2)
      );
      expect(proof.width).toBe(320);
      expect(proof.height).toBe(180);
      expect(proof.size).toBeGreaterThan(1000);
      expect(Math.abs(proof.duration - 1.2)).toBeLessThan(0.025001);
      for (const [index, sample] of proof.samples.entries()) {
        expect(sample.pixel[3]).toBe(255);
        expect(sample.error, JSON.stringify(sample)).toBeLessThan(14);
        const live = liveSamples[index]!;
        const error =
          sample.expected.reduce((sum, _, i) => sum + Math.abs(live[i]! - sample.pixel[i]!), 0) / 3;
        expect(error, sample.phase).toBeLessThan(14);
      }
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
