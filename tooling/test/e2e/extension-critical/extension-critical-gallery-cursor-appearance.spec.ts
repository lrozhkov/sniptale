import { readNativeVideoProject } from '../support/native-video-project';
import { encodedNativeVideoSamples } from '../support/native-video-export-proof';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { normalizeVideoProjectCursorSkin } from '../../../../apps/extension/src/features/video/project/cursor';
import { betaV1Fixture } from '../../../../apps/extension/src/composition/persistence/infrastructure/indexed-db/fixtures/beta-v1';
import {
  applyHarnessBootstrap,
  GALLERY_HARNESS_PATH,
  VIDEO_EDITOR_HARNESS_PATH,
} from '../extension-critical.helpers';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { clickReviewExport, seedReviewVideo } from '../support/quick-editor-media-fixture';
import { webcamVideoPixels } from '../support/quick-editor-webcam-proof';
import { persistedReviewContent } from '../support/voiceover-speech-fixture';

const trackAppearanceSelector = '[data-ui="gallery.videoReview.cursorAppearanceEditor"]';
const inspectorSelector = '[data-ui="gallery.videoReview.inspector"]';
const sourceMedia = new URL('../fixtures/review-vp8-opus.webm', import.meta.url);

async function seedObservedCursor(page: Page) {
  const recordingId = betaV1Fixture.records.recordings[0]!.id;
  const samples = [0, 2, 4, 6, 8, 10, 12].map((time, index) => ({
    id: `appearance-observed-${index}`,
    time,
    x: 51,
    y: 45,
    recordingPoint: { x: 0.32, y: 0.5 },
    visible: true,
    observation: 'observed' as const,
    captureSegment: 0,
  }));
  await page.evaluate(
    async ({ databaseName, recordingId, samples, skin }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(databaseName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const tx = db.transaction('recording_telemetry', 'readwrite');
        const done = new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        });
        tx.objectStore('recording_telemetry').put({
          recordingId,
          captureMode: 'TAB',
          createdAt: 1,
          updatedAt: 1,
          viewport: null,
          signals: [],
          cursorTrack: { captureMode: 'separate', skin, samples },
          actionEvents: [],
        });
        await done;
      } finally {
        db.close();
      }
    },
    {
      databaseName: betaV1Fixture.databaseName,
      recordingId,
      samples,
      skin: normalizeVideoProjectCursorSkin(undefined),
    }
  );
}

async function openEditor(page: Page, origin: string, locale: 'en' | 'ru') {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  await page.goto(`${origin}${GALLERY_HARNESS_PATH}`);
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  const sourceId = betaV1Fixture.records.media_library[0]!.id;
  await page
    .locator(`[data-gallery-keyboard-id="${sourceId}"]`)
    .getByRole('button', { name: 'beta-v1.webm', exact: true })
    .first()
    .click();
  await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  const advanced = button('gallery.videoReview.advancedEditing');
  if ((await advanced.getAttribute('aria-pressed')) !== 'true') await advanced.click();
  const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
  const inspector = dialog.locator(inspectorSelector);
  const seek = async (time: number) => {
    const box = (await plane.locator('[data-ui="gallery.videoReview.ruler"]').boundingBox())!;
    const duration = Number(await plane.getAttribute('aria-valuemax'));
    await page.mouse.click(box.x + (box.width * time) / duration, box.y + 12);
  };
  const openTrackAppearance = async () => {
    const track = dialog.locator(
      '[data-review-header-track="cursorMotion"] [data-review-track-select]'
    );
    await track.scrollIntoViewIfNeeded();
    await track.click();
    const panel = inspector.locator(trackAppearanceSelector);
    if (!(await panel.isVisible())) {
      await inspector
        .getByRole('tab', {
          name: label('gallery.videoReview.cursorAppearanceTitle'),
          exact: true,
        })
        .click();
    }
    await expect(panel).toBeVisible();
    return panel;
  };
  return { dialog, button, label, inspector, seek, openTrackAppearance };
}

async function cursorUpperArmPixels(preview: Locator) {
  const screenshot = (await preview.screenshot()).toString('base64');
  return preview.page().evaluate(async (encoded) => {
    const frame = new Image();
    frame.src = `data:image/png;base64,${encoded}`;
    await frame.decode();
    const bitmap = new OffscreenCanvas(frame.width, frame.height);
    const context = bitmap.getContext('2d')!;
    context.drawImage(frame, 0, 0);
    const pixels = context.getImageData(
      Math.round(frame.width * 0.32) - 2,
      Math.round(frame.height * 0.42) - 2,
      5,
      5
    );
    return [...pixels.data];
  }, screenshot);
}

async function prepareRecordedEditor(page: Page, origin: string, locale: 'en' | 'ru') {
  await applyHarnessBootstrap(page, {
    preserveMediaLibrary: true,
    storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': 'light' },
  });
  await page.goto(origin + GALLERY_HARNESS_PATH);
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  await seedReviewVideo(page, 'review-vp8-opus.webm', {
    width: 160,
    height: 90,
    duration: 12.01,
  });
  await seedObservedCursor(page);
  return openEditor(page, origin, locale);
}

test('renders and exports an explicit cursor appearance on recorded coordinates', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  const host = await startHostServer();
  try {
    const editor = await prepareRecordedEditor(page, host.origin, 'en');
    const panel = await editor.openTrackAppearance();
    const mode = (key: Parameters<typeof translate>[0]) =>
      panel.getByRole('button', { name: editor.label(key), exact: true });
    await expect(panel).toHaveAttribute('data-cursor-recorded-supported', 'true');
    await expect(mode('gallery.videoReview.cursorAppearanceRecorded')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await mode('gallery.videoReview.cursorAppearanceDynamic').click();
    await expect
      .poll(async () => (await persistedReviewContent(page))?.cursorAppearance?.mode)
      .toBe('dynamic');
    await mode('gallery.videoReview.cursorAppearanceFixed').click();
    await panel
      .getByRole('button', { name: editor.label('gallery.videoReview.cursorShapeCrosshair') })
      .click();
    await expect
      .poll(async () => (await persistedReviewContent(page))?.cursorAppearance)
      .toMatchObject({ mode: 'fixed', shape: 'crosshair' });
    const trackPane = editor.inspector.getByRole('tabpanel', {
      name: editor.label('gallery.videoReview.cursorAppearanceTitle'),
      exact: true,
    });
    const resizeHandle = editor.dialog.locator('[data-ui="gallery.videoReview.resizeInspector"]');
    const contentWidth = () =>
      editor.inspector.evaluate((node) => {
        const style = getComputedStyle(node);
        return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      });
    for (const target of [523, 524, 525]) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const current = await contentWidth();
        if (Math.abs(current - target) <= 0.5) break;
        const box = (await resizeHandle.boundingBox())!;
        const center = box.x + box.width / 2;
        await page.mouse.move(center, box.y + 20);
        await page.mouse.down();
        await page.mouse.move(center + current - target, box.y + 20, { steps: 4 });
        await page.mouse.up();
      }
      await expect
        .poll(async () => Math.abs((await contentWidth()) - target))
        .toBeLessThanOrEqual(1);
      expect(
        await trackPane.evaluate((node) => node.scrollWidth - node.clientWidth)
      ).toBeLessThanOrEqual(1);
    }
    await editor.seek(2.5);
    const preview = editor.dialog.locator(
      '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
    );
    await expect(preview).toBeVisible();
    await page.screenshot({ path: info.outputPath('cursor-track-recorded.png'), fullPage: false });
    const downloading = page.waitForEvent('download');
    await clickReviewExport(editor.button, 'gallery.videoReview.downloadVideo');
    const download = await downloading;
    const exportPath = info.outputPath('cursor-track-recorded.webm');
    await download.saveAs(exportPath);
    expect(await download.failure()).toBeNull();

    const source = (await readFile(sourceMedia)).toString('base64');
    const exported = (await readFile(exportPath)).toString('base64');
    const samples = [0.3, 0.32, 0.34, 0.36].flatMap((x) =>
      [0.47, 0.5, 0.53, 0.56].map((y) => ({ time: 2.5, x, y }))
    );
    const baseline = await webcamVideoPixels(page, source, samples);
    const result = await webcamVideoPixels(page, exported, samples);
    expect([result.width, result.height]).toEqual([baseline.width, baseline.height]);
    const changed = result.pixels.filter((pixel, index) =>
      pixel
        .slice(0, 3)
        .some((value, channel) => Math.abs(value - baseline.pixels[index]![channel]!) > 85)
    );
    expect(changed.length).toBeGreaterThan(1);

    await editor.openTrackAppearance();
    await editor.seek(8);
    const crosshair = await cursorUpperArmPixels(preview);
    await editor.seek(7);
    await editor.button('gallery.videoReview.cursorMotionAdd').click();
    const motion = editor.inspector.locator(
      '[data-ui="gallery.videoReview.cursorMotionInspector"]'
    );
    const readMotion = async () => (await persistedReviewContent(page))?.cursorMotions?.[0];
    await expect(motion).toHaveAttribute('data-cursor-appearance-mode', 'inherit');
    await expect(motion).toHaveAttribute('data-cursor-path-mode', 'manual');
    await expect.poll(async () => (await readMotion())?.inherit).toEqual({ appearance: true });
    const before = await readMotion();
    await motion
      .getByRole('tab', {
        name: editor.label('gallery.videoReview.cursorAppearanceTitle'),
        exact: true,
      })
      .click();
    await motion
      .getByRole('button', {
        name: editor.label('gallery.videoReview.styleModeCustom'),
        exact: true,
      })
      .click();
    await motion
      .getByRole('button', {
        name: editor.label('gallery.videoReview.cursorShapeArrow'),
        exact: true,
      })
      .click();
    await motion
      .getByRole('tab', {
        name: editor.label('gallery.videoReview.cursorMotionPathTitle'),
        exact: true,
      })
      .click();
    const pathMode = motion.locator('[data-ui="gallery.videoReview.cursorMotionPathMode"]');
    const recorded = pathMode.getByRole('button', {
      name: editor.label('gallery.videoReview.cursorPathRecorded'),
      exact: true,
    });
    await recorded.click();
    await expect
      .poll(readMotion)
      .toMatchObject({ shape: 'arrow', inherit: { path: true }, points: before?.points });
    const addPoint = editor.dialog.locator('[data-ui="gallery.videoReview.cursorMotionAddPoint"]');
    await expect(addPoint).toBeDisabled();
    await expect(editor.dialog.locator('[data-motion-point]')).toHaveCount(0);
    await editor.seek(8);
    await expect
      .poll(
        async () =>
          (await cursorUpperArmPixels(preview)).filter(
            (value, index) => index % 4 !== 3 && Math.abs(value - crosshair[index]!) > 85
          ).length
      )
      .toBeGreaterThan(8);
    await page.screenshot({
      path: info.outputPath('cursor-motion-recorded-path.png'),
      fullPage: false,
    });
    await pathMode
      .getByRole('button', {
        name: editor.label('gallery.videoReview.cursorPathManual'),
        exact: true,
      })
      .click();
    await expect.poll(async () => (await readMotion())?.inherit).toBeUndefined();
    expect((await readMotion())?.points).toEqual(before?.points);
    await recorded.click();
    await expect.poll(async () => (await readMotion())?.inherit).toEqual({ path: true });

    await page.reload();
    await expect(editor.dialog).toBeVisible();
    await editor.openTrackAppearance();
    await expect
      .poll(async () => (await persistedReviewContent(page))?.cursorAppearance)
      .toMatchObject({ mode: 'fixed', shape: 'crosshair' });
    expect((await readMotion())?.inherit).toEqual({ path: true });
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

test('opens recorded cursor settings and previews a recorded path at 1280x560', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const host = await startHostServer();
  try {
    const editor = await prepareRecordedEditor(page, host.origin, 'ru');
    const panel = await editor.openTrackAppearance();
    const mode = (key: Parameters<typeof translate>[0]) =>
      panel.getByRole('button', { name: editor.label(key), exact: true });
    await expect(mode('gallery.videoReview.cursorAppearanceRecorded')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await mode('gallery.videoReview.cursorAppearanceDynamic').click();
    await expect(mode('gallery.videoReview.cursorAppearanceDynamic')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await mode('gallery.videoReview.cursorAppearanceFixed').click();
    await panel
      .getByRole('button', { name: editor.label('gallery.videoReview.cursorShapeCrosshair') })
      .click();
    await editor.seek(2.5);
    const preview = editor.dialog.locator(
      '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
    );
    await expect(preview).toBeVisible();
    await expect
      .poll(async () => (await persistedReviewContent(page))?.cursorAppearance?.shape)
      .toBe('crosshair');
    await page.screenshot({ path: info.outputPath('cursor-track-recorded.png'), fullPage: false });
    await editor.seek(7);
    await editor.button('gallery.videoReview.cursorMotionAdd').click();
    const motion = editor.inspector.locator(
      '[data-ui="gallery.videoReview.cursorMotionInspector"]'
    );
    await motion
      .getByRole('tab', { name: editor.label('gallery.videoReview.cursorMotionPathTitle') })
      .click();
    await motion
      .getByRole('button', { name: editor.label('gallery.videoReview.cursorPathRecorded') })
      .click();
    await expect(motion).toHaveAttribute('data-cursor-path-mode', 'recorded');
    await expect
      .poll(async () => (await persistedReviewContent(page))?.cursorMotions?.[0]?.inherit)
      .toEqual({ appearance: true, path: true });
    await editor.seek(8);
    await expect(preview).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      1280
    );
    await page.screenshot({
      path: info.outputPath('cursor-motion-recorded-path.png'),
      fullPage: false,
    });
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

for (const viewport of [
  ...PRIMARY_BROWSER_VIEWPORTS,
  { name: '1024x560', size: { width: 1024, height: 560 } },
]) {
  const locale = viewport.size.width === 1280 ? 'ru' : 'en';
  test(`inherits fixed track appearance on an imported video ${viewport.name}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport.size);
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': 'light' },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', {
        width: 160,
        height: 90,
        duration: 12.01,
      });
      const editor = await openEditor(page, host.origin, locale);
      const panel = await editor.openTrackAppearance();
      await expect
        .poll(async () => (await persistedReviewContent(page))?.cursorAppearance)
        .toBeUndefined();
      await expect(panel).toHaveAttribute('data-cursor-recorded-supported', 'false');
      await expect(panel.getByRole('button', { name: /dynamic|динамическ/i })).toHaveCount(0);
      await page.screenshot({
        path: info.outputPath('cursor-track-unrecorded.png'),
        fullPage: false,
      });

      await panel
        .getByRole('button', { name: editor.label('gallery.videoReview.cursorShapeCrosshair') })
        .click();
      await expect
        .poll(async () => (await persistedReviewContent(page))?.cursorAppearance)
        .toMatchObject({ mode: 'fixed', shape: 'crosshair' });
      await editor.seek(2);
      await editor.button('gallery.videoReview.cursorMotionAdd').click();
      await expect(
        editor.dialog.locator('[data-review-removal-key^="cursor-motion:"]')
      ).toHaveCount(1);
      await expect
        .poll(async () => (await persistedReviewContent(page))?.cursorMotions?.[0]?.inherit)
        .toEqual({ appearance: true });
      await expect(
        editor.inspector.locator('[data-ui="gallery.videoReview.cursorMotionInspector"]')
      ).toBeVisible();
      await page.screenshot({
        path: info.outputPath('cursor-motion-inherited.png'),
        fullPage: false,
      });
      const motion = (await persistedReviewContent(page))?.cursorMotions?.[0];
      const reopened = await editor.openTrackAppearance();
      await reopened
        .getByRole('button', { name: editor.label('gallery.videoReview.cursorShapeArrow') })
        .click();
      await expect
        .poll(async () => (await persistedReviewContent(page))?.cursorAppearance?.shape)
        .toBe('arrow');
      expect((await persistedReviewContent(page))?.cursorMotions?.[0]).toEqual(motion);
      await editor.button('gallery.videoReview.undo').click();
      await expect
        .poll(async () => (await persistedReviewContent(page))?.cursorAppearance?.shape)
        .toBe('crosshair');
      await editor.button('gallery.videoReview.redo').click();
      await expect
        .poll(async () => (await persistedReviewContent(page))?.cursorAppearance?.shape)
        .toBe('arrow');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        viewport.size.width
      );
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

test('Native cursor appearance follows recorded coordinates and accepts manual points', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const host = await startHostServer();
  try {
    const editor = await prepareRecordedEditor(page, host.origin, 'en');
    const { dialog, label } = editor;
    const track = await editor.openTrackAppearance();
    await track
      .getByRole('button', {
        name: label('gallery.videoReview.cursorAppearanceFixed'),
        exact: true,
      })
      .click();
    await track
      .getByRole('button', { name: label('gallery.videoReview.cursorShapeCrosshair') })
      .click();
    await editor.seek(7);
    await editor.button('gallery.videoReview.cursorMotionAdd').click();
    await expect
      .poll(async () => (await persistedReviewContent(page))?.cursorMotions?.[0]?.inherit)
      .toEqual({ appearance: true });
    await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
    await page
      .getByRole('menuitem', { name: label('gallery.videoReview.openVideoEditor') })
      .click();
    await expect
      .poll(() => page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().length))
      .toBe(1);
    const tab = await page.evaluate(() => window.__sniptaleHarness!.getCreatedTabs()[0]!);
    await page.goto(host.origin + VIDEO_EDITOR_HARNESS_PATH + new URL(tab.url!).search);
    await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor({ timeout: 10000 });
    const project = (await readNativeVideoProject(page))!;
    const clip = project.clips.find((item) => item.type === 'VIDEO')!;
    const item = page.locator(`[data-project-timeline-clip="${clip.id}"]`);
    await item.click();
    const saved = async () => (await readNativeVideoProject(page))?.sourceInteractionDocuments?.[0];
    expect(await saved()).toMatchObject({
      cursorAppearance: { shape: 'crosshair' },
      cursorMotions: [{ inherit: { appearance: true } }],
    });
    await page
      .getByText(label('gallery.videoReview.cursorMotionTrack'), { exact: true })
      .first()
      .click({ timeout: 5000 });
    const panel = page.locator('[data-ui="video-editor.source-cursor"]');
    await panel
      .getByRole('button', {
        name: label('gallery.videoReview.cursorAppearanceDynamic'),
        exact: true,
      })
      .click({ timeout: 5000 });
    await expect.poll(saved).toMatchObject({ cursorAppearance: { mode: 'dynamic' } });
    await page.keyboard.press('Control+z');
    await expect.poll(saved).toMatchObject({ cursorAppearance: { mode: 'fixed' } });
    await panel
      .getByRole('button', { name: label('gallery.videoReview.focusKeyHold'), exact: true })
      .click({ timeout: 5000 });
    await expect
      .poll(async () => (await saved())?.cursorMotions[0]?.points[0]?.easing)
      .toBe('hold');
    await page.screenshot({ path: info.outputPath('cursor-native.png'), fullPage: false });
    await page.reload();
    const bounds = (await item.boundingBox())!;
    const ruler = (await page.locator('[data-ui="video-editor.timeline.ruler"]').boundingBox())!;
    await page.mouse.click(bounds.x + (bounds.width * 2.5) / clip.duration, ruler.y + 10);
    await expect
      .poll(async () => (await saved())?.cursorMotions[0]?.points[0]?.easing)
      .toBe('hold');
    const points = [0.3, 0.32, 0.34, 0.36].flatMap((x) =>
      [0.47, 0.5, 0.53, 0.56].map((y) => ({ time: 2.5, x, y }))
    );
    const baseline = await webcamVideoPixels(
      page,
      (await readFile(sourceMedia)).toString('base64'),
      points
    );
    const probes = points.map(({ x, y, time }, i) => ({
      x: Math.floor(x * project.width),
      y: Math.floor(y * project.height),
      time,
      expected: baseline.pixels[i]!.slice(0, 3),
    }));
    await expect
      .poll(() =>
        page.locator('[data-preview-stage-canvas]').evaluate((node: HTMLCanvasElement, samples) => {
          const ctx = document.createElement('canvas').getContext('2d')!;
          ctx.drawImage(node, 0, 0, 160, 90);
          return samples.filter(({ x, y, expected }) =>
            expected.some((v, i) => Math.abs(ctx.getImageData(x, y, 1, 1).data[i]! - v) > 85)
          ).length;
        }, probes)
      )
      .toBeGreaterThan(1);
    const exported = await encodedNativeVideoSamples(
      page,
      host.origin,
      (await readNativeVideoProject(page))!,
      'WEBM',
      probes,
      { start: 0, end: 3 }
    );
    expect(exported.samples.filter((sample) => sample.error > 28).length).toBeGreaterThan(1);
  } finally {
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});
