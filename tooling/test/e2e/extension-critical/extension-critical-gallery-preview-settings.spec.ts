import {
  chooseInspectorValue,
  expectInspectorValue,
  openPreviewDiagnostics,
} from '../support/inspector-utilities';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import {
  addReviewFocus,
  persistedFocus,
  readFixtureReviewWorkspace,
  seedReviewVideo,
} from '../support/quick-editor-media-fixture';
import { provisionQuickPreviewPerformanceFixture } from '../support/quick-preview-performance-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

type Message = Parameters<typeof translate>[0];
const variants = [
  { width: 1280, height: 560, locale: 'ru', theme: 'dark' },
  { width: 1920, height: 900, locale: 'en', theme: 'light' },
  { width: 960, height: 560, locale: 'en', theme: 'dark' },
] as const;
test.use({ deviceScaleFactor: 1 });

async function proveInspectorBreakpoints(page: Page, info: TestInfo) {
  const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const inspector = review.locator('[data-ui="gallery.videoReview.inspector"]');
  const handle = review.locator('[data-ui="gallery.videoReview.resizeInspector"]');
  const gear = review.locator('[data-ui="gallery.videoReview.previewSettings"]');
  const panel = review.locator('[data-ui="gallery.videoReview.previewInspector"]');
  const source = review.locator('[data-review-header-track="source"] [data-review-track-select]');
  const canvasTab = panel.getByRole('tab', { name: 'Canvas', exact: true });
  const previewTab = panel.getByRole('tab', { name: 'Preview', exact: true });
  const resolution = panel.getByRole('button', { name: 'Resolution', exact: true });
  const frameRate = panel.getByRole('button', { name: 'Frame rate', exact: true });
  await panel.press('Escape');
  await expect(gear).toBeFocused();
  await source.click();
  await gear.click();
  await expect(previewTab).toHaveAttribute('aria-selected', 'true');
  await canvasTab.click();
  await expect(canvasTab).toHaveAttribute('aria-selected', 'true');
  await previewTab.click();
  const width = () =>
    inspector.evaluate((node) => {
      const style = getComputedStyle(node);
      return (
        node.getBoundingClientRect().width -
        parseFloat(style.borderLeftWidth) -
        parseFloat(style.borderRightWidth) -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight)
      );
    });
  const evidence = [];
  for (const target of [523, 524, 525]) {
    for (let attempt = 0; attempt < 4 && Math.abs((await width()) - target) > 0.5; attempt++) {
      const current = await width();
      const box = await handle.boundingBox();
      if (!box) throw new Error('Missing inspector resize handle');
      await page.mouse.move(box.x + box.width / 2, box.y + 20);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + current - target, box.y + 20, { steps: 4 });
      await page.mouse.up();
    }
    await expect.poll(async () => Math.abs((await width()) - target)).toBeLessThanOrEqual(0.5);
    await expect(resolution).toBeInViewport({ ratio: 1 });
    await expect(frameRate).toBeInViewport({ ratio: 1 });
    const [resolutionBox, frameRateBox] = await Promise.all([
      resolution.boundingBox(),
      frameRate.boundingBox(),
    ]);
    expect(resolutionBox!.width).toBeCloseTo(frameRateBox!.width, 0);
    expect(resolutionBox!.height).toBeCloseTo(frameRateBox!.height, 0);
    expect(resolutionBox!.x).toBeCloseTo(frameRateBox!.x, 0);
    await resolution.click();
    await expect(page.getByRole('option', { name: '360p', exact: true })).toBeVisible();
    await page.getByRole('option', { name: '360p', exact: true }).click();
    await openPreviewDiagnostics(panel);
    const reset = panel.getByRole('button', {
      name: translate('gallery.videoReview.previewReset', 'en'),
      exact: true,
    });
    await reset.scrollIntoViewIfNeeded();
    await expect(reset).toBeInViewport();
    evidence.push({ target, measuredContainerWidth: await width(), resolutionBox, frameRateBox });
    await page.screenshot({
      path: info.outputPath(`preview-container-${target}.png`),
      fullPage: false,
    });
    await panel.press('Escape');
    await expect(gear).toBeFocused();
    await expect(panel).toBeHidden();
    await gear.click();
    await expect(panel).toBeFocused();
    await expect(previewTab).toHaveAttribute('aria-selected', 'true');
  }
  await writeFile(
    info.outputPath('preview-container-breakpoints.json'),
    JSON.stringify(evidence, null, 2)
  );
}

async function expectCurrentPresentation(
  review: import('@playwright/test').Locator,
  canvas: import('@playwright/test').Locator,
  manual: import('@playwright/test').Locator
) {
  const completeComposition = await review.evaluate(() => !!navigator.gpu);
  if (completeComposition) {
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveAttribute('data-preview-front', 'true');
    await expect
      .poll(() => canvas.evaluate((node: HTMLCanvasElement) => node.width > 0 && node.height > 0))
      .toBe(true);
  } else await expect(manual).toBeHidden();
}

async function proveDetailedHandoff(
  review: import('@playwright/test').Locator,
  canvas: import('@playwright/test').Locator,
  manual: import('@playwright/test').Locator,
  label: (key: Message) => string,
  choose: (key: Message, option: string) => Promise<void>,
  field: (key: Message) => import('@playwright/test').Locator
) {
  await choose(
    'gallery.videoReview.previewPaused',
    label('gallery.videoReview.previewPausedDetailed')
  );
  await expect(canvas).toBeVisible();
  await review
    .getByRole('button', { name: label('gallery.videoReview.play'), exact: true })
    .click();
  await expectCurrentPresentation(review, canvas, manual);
  await review
    .getByRole('button', { name: label('gallery.videoReview.pause'), exact: true })
    .click();
  await expect(canvas).toBeVisible();
  await openPreviewDiagnostics(review.locator('[data-ui="gallery.videoReview.previewInspector"]'));
  await field('gallery.videoReview.previewReset').click();
  await expectCurrentPresentation(review, canvas, manual);
}

for (const variant of variants) {
  test(`connected preview preferences preserve the scene ${variant.width}`, async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    page.setDefaultTimeout(15_000);
    await page.setViewportSize({ width: variant.width, height: variant.height });
    const fixture = await provisionQuickPreviewPerformanceFixture({
      width: 1280,
      height: 720,
      fps: 30,
    });
    const host = await startHostServer();
    const label = (key: Message) => translate(key, variant.locale);
    const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const panel = review.locator('[data-ui="gallery.videoReview.previewInspector"]');
    const gear = review.locator('[data-ui="gallery.videoReview.previewSettings"]');
    const video = review.locator('[data-ui="gallery.videoReview.stage"] video').first();
    const manual = review.locator('[data-ui="gallery.videoReview.manualPreview"]');
    const canvas = manual.locator('canvas[data-preview-front="true"]');
    const field = (key: Message) => panel.getByRole('button', { name: label(key), exact: true });
    const showFrameRate = panel.getByRole('switch', {
      name: label('gallery.videoReview.previewShowFrameRate'),
      exact: true,
    });
    const choose = async (key: Message, option: string) => {
      await chooseInspectorValue(page, panel, label(key), option);
      await expectInspectorValue(panel, label(key), option);
    };
    const open = async (recordingCardId: string) => {
      await page
        .locator(`[data-gallery-keyboard-id=${JSON.stringify(recordingCardId)}]`)
        .getByRole('button', { name: 'beta-v1.webm', exact: true })
        .first()
        .click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await expect
        .poll(() => video.evaluate((node: HTMLVideoElement) => node.readyState))
        .toBeGreaterThanOrEqual(2);
      await expect
        .poll(() => video.evaluate((node) => node.getBoundingClientRect().width))
        .toBeGreaterThan(100);
      await expect(
        review.getByText(label('gallery.videoReview.previewFailed'), { exact: true })
      ).toHaveCount(0);
    };
    const dimensions = () =>
      canvas.evaluate((node: HTMLCanvasElement) => ({ width: node.width, height: node.height }));
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', fixture, false, false, {
        bytes: fixture.bytes,
        mimeType: 'video/webm',
      });
      await page.reload();
      const recordingCardId = await page
        .getByRole('button', { name: 'beta-v1.webm', exact: true })
        .first()
        .evaluate((node) =>
          node.closest('[data-gallery-keyboard-id]')?.getAttribute('data-gallery-keyboard-id')
        );
      if (!recordingCardId) throw new Error('Missing recording card identity');
      await open(recordingCardId);
      await gear.click();
      await expect(field('gallery.videoReview.previewResolution')).toHaveText(
        label('gallery.videoReview.previewCurrent')
      );
      await expect(field('gallery.videoReview.previewFrameRate')).toHaveText('≤ 30 FPS');
      await expectInspectorValue(
        panel,
        label('gallery.videoReview.previewPaused'),
        label('gallery.videoReview.previewPausedSame')
      );
      await expect(showFrameRate).toHaveAttribute('aria-checked', 'false');
      await expectCurrentPresentation(review, canvas, manual);
      await panel.press('Escape');
      await expect(gear).toBeFocused();
      await review
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await review.locator('[data-review-disclosure][aria-expanded="false"]').first().click();
      await addReviewFocus(page, variant.locale);
      await expect(page).toHaveURL(/mediaId=recording%3Aquick-project%3A/);
      await expect
        .poll(async () => (await readFixtureReviewWorkspace(page))?.advanced.ui.mode)
        .toBe('advanced');
      await expect.poll(async () => (await persistedFocus(page))?.id).toBeTruthy();
      const withFocus = await readFixtureReviewWorkspace(page);
      if (!withFocus) throw new Error('Missing saved Gallery project after adding Focus');
      await review
        .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
        .click();
      await expect(review.locator('[data-zoom-edge="start"]')).toHaveCount(0);
      await expect
        .poll(async () => (await readFixtureReviewWorkspace(page))?.cursor)
        .toBe(withFocus.cursor - 1);
      // New projects fade in from black; sample preview pixels after that authored edge.
      await video.evaluate((node: HTMLVideoElement) => {
        node.currentTime = 1;
      });
      await expect
        .poll(() =>
          video.evaluate((node: HTMLVideoElement) => !node.seeking && node.currentTime === 1)
        )
        .toBe(true);
      const baseline = await readFixtureReviewWorkspace(page);
      expect(baseline).not.toBeNull();
      const clock = review.getByRole('timer');
      const readTime = async () => {
        const [minutes, seconds] = (await clock.getAttribute('aria-label'))!
          .split('/')[0]!
          .split(':');
        return Number(minutes) * 60 + Number(seconds);
      };
      const pausedTime = await readTime();
      await gear.click();
      await choose('gallery.videoReview.previewResolution', '360p');
      await choose('gallery.videoReview.previewFrameRate', '≤ 15 FPS');
      await expect(canvas).toBeVisible();
      await expect.poll(dimensions).toEqual({ width: 640, height: 360 });
      await expect(
        review.getByText(label('gallery.videoReview.previewFailed'), { exact: true })
      ).toHaveCount(0);
      // Testsrc2 has distinct opaque colors across the frame; an allocated but blank canvas fails.
      await expect
        .poll(() =>
          canvas.evaluate((node: HTMLCanvasElement) => {
            const context = node.getContext('2d');
            if (!context) return 0;
            const colors = new Set<string>();
            for (const x of [0.2, 0.4, 0.6, 0.8])
              for (const y of [0.2, 0.5, 0.8]) {
                const pixel = context.getImageData(
                  Math.floor(node.width * x),
                  Math.floor(node.height * y),
                  1,
                  1
                ).data;
                if (pixel[3] === 255) colors.add(`${pixel[0]},${pixel[1]},${pixel[2]}`);
              }
            return colors.size;
          })
        )
        .toBeGreaterThan(3);
      await expect(panel.getByLabel(label('gallery.videoReview.previewActualRaster'))).toHaveText(
        '640 × 360'
      );
      await showFrameRate.click();
      const fps = review.locator('[data-ui="gallery.videoReview.previewFPS"]');
      await expect(fps).toHaveText('— FPS');
      await expect(fps).toHaveAttribute(
        'title',
        label('gallery.videoReview.previewPresentedFrameRate')
      );
      // Native transport remains the clock; the displayed composition cadence is a separate status.
      await review
        .getByRole('button', { name: label('gallery.videoReview.play'), exact: true })
        .click();
      await expect.poll(readTime).toBeGreaterThan(pausedTime);
      await expect(fps).toHaveText(/\d+\.\d FPS/);
      await review
        .getByRole('button', { name: label('gallery.videoReview.pause'), exact: true })
        .click();
      await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.paused)).toBe(true);
      await expect(fps).toHaveText('— FPS');
      const stoppedAt = await readTime();
      await choose(
        'gallery.videoReview.previewPaused',
        label('gallery.videoReview.previewPausedDetailed')
      );
      await expect.poll(async () => (await dimensions()).height).toBeGreaterThan(360);
      expect(await readTime()).toBe(stoppedAt);
      expect(await readFixtureReviewWorkspace(page)).toEqual(baseline);
      if (variant.width < 1280) {
        const scroll = review.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
        expect(await scroll.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
        await field('gallery.videoReview.previewResolution').scrollIntoViewIfNeeded();
      }
      await page.screenshot({
        path: info.outputPath('preview-settings-manual.png'),
        fullPage: false,
      });
      if (variant.width === 1920) {
        await proveInspectorBreakpoints(page, info);
        expect(await readFixtureReviewWorkspace(page)).toEqual(baseline);
        expect(await readTime()).toBe(stoppedAt);
      }
      const preferenceKey = 'sniptale_quick_preview_preferences';
      await expect
        .poll(() =>
          page.evaluate((key) => window.__sniptaleHarness?.getStorageState()[key], preferenceKey)
        )
        .toEqual({
          renderer: 'gpu',
          rasterPreset: '360p',
          frameRate: '15',
          pausedQuality: 'detailed',
          showFrameRate: true,
        });
      const savedStorage = await page.evaluate(() => {
        if (!window.__sniptaleHarness) throw new Error('Harness storage unavailable');
        return window.__sniptaleHarness.getStorageState();
      });
      await page.reload();
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      // Harness reload clears its in-memory chrome.storage mock even with preserveMediaLibrary.
      // Restore the actual saved payload, not an authored preference fixture, before editor hydration.
      await page.evaluate(async (stored) => {
        await chrome.storage.local.set(stored);
      }, savedStorage);
      // The persisted editor session restores the open review after reload.
      await expect(video).toBeVisible();
      await gear.click();
      await expect(field('gallery.videoReview.previewResolution')).toHaveText('360p');
      await expect(field('gallery.videoReview.previewFrameRate')).toHaveText('≤ 15 FPS');
      await expectInspectorValue(
        panel,
        label('gallery.videoReview.previewPaused'),
        label('gallery.videoReview.previewPausedDetailed')
      );
      await expect(showFrameRate).toHaveAttribute('aria-checked', 'true');
      await openPreviewDiagnostics(
        review.locator('[data-ui="gallery.videoReview.previewInspector"]')
      );
      await field('gallery.videoReview.previewReset').click();
      await expect(field('gallery.videoReview.previewResolution')).toHaveText(
        label('gallery.videoReview.previewCurrent')
      );
      await expect(field('gallery.videoReview.previewFrameRate')).toHaveText('≤ 30 FPS');
      await expectCurrentPresentation(review, canvas, manual);
      await expect(fps).toBeHidden();
      await proveDetailedHandoff(review, canvas, manual, label, choose, field);
      await panel.press('Escape');
      await expect(gear).toBeFocused();
      const beforeExit = await readTime();
      await review.locator('[data-ui="gallery.videoReview.fullscreen"]').click();
      await expect
        .poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-ui')))
        .toBe('gallery.videoReview.previewFrame');
      await expect(gear).toBeHidden();
      await review.locator('[data-ui="gallery.videoReview.fullscreen"]').click();
      await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
      await gear.click();
      await expect(panel).toBeVisible();
      await expect(panel).toBeFocused();
      expect(await readTime()).toBe(beforeExit);
      await panel.press('Escape');
      await expect(gear).toBeFocused();
      expect(await readFixtureReviewWorkspace(page)).toEqual(baseline);
      await page.screenshot({
        path: info.outputPath('preview-settings-restored.png'),
        fullPage: false,
      });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const variant of [variants[0], variants[1]]) {
  test(`preview resolution uses the same compact field as frame rate at ${variant.width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: variant.width, height: variant.height });
    const host = await startHostServer();
    const label = (key: Message) => translate(key, variant.locale);
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
      if (variant.width === 1920) {
        await review
          .getByRole('button', {
            name: label('gallery.videoReview.advancedEditing'),
            exact: true,
          })
          .click();
      }
      const gear = review.locator('[data-ui="gallery.videoReview.previewSettings"]');
      await gear.click();
      const panel = review.locator('[data-ui="gallery.videoReview.previewInspector"]');
      const field = (key: Message) =>
        panel
          .locator('[data-ui="shared.ui.compact-inspector.select-field"]')
          .getByRole('button', { name: label(key), exact: true });
      const resolution = field('gallery.videoReview.previewResolution');
      const frameRate = field('gallery.videoReview.previewFrameRate');
      const fieldAlignmentError = async () => {
        const [resolutionBox, frameRateBox] = await Promise.all([
          resolution.boundingBox(),
          frameRate.boundingBox(),
        ]);
        if (!resolutionBox || !frameRateBox) return Infinity;
        const resolutionRight = resolutionBox.x + resolutionBox.width;
        const frameRateRight = frameRateBox.x + frameRateBox.width;
        return Math.max(
          Math.abs(resolutionBox.height - frameRateBox.height),
          Math.abs(resolutionBox.width - frameRateBox.width),
          Math.abs(resolutionRight - frameRateRight)
        );
      };
      await expect.poll(fieldAlignmentError).toBeLessThanOrEqual(0.5);
      await resolution.click();
      const choice = page.getByRole('option', { name: '360p', exact: true });
      await expect(choice).toBeVisible();
      await page.screenshot({
        path: info.outputPath('preview-resolution-menu.png'),
        fullPage: false,
        animations: 'disabled',
      });
      await choice.click();
      await expect(resolution).toHaveText('360p');
      if (variant.width === 1920) {
        const inspector = review.locator('[data-ui="gallery.videoReview.inspector"]');
        const handle = review.locator('[data-ui="gallery.videoReview.resizeInspector"]');
        const handleBox = (await handle.boundingBox())!;
        const initial = (await inspector.boundingBox())!;
        const x = handleBox.x + handleBox.width / 2;
        const y = handleBox.y + 20;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - 220, y, { steps: 6 });
        await page.mouse.up();
        await expect
          .poll(async () => (await inspector.boundingBox())!.width)
          .toBeGreaterThan(initial.width + 180);
        await expect.poll(fieldAlignmentError).toBeLessThanOrEqual(0.5);
        await page.screenshot({ path: info.outputPath('preview-wide-value.png'), fullPage: false });
      }
      await resolution.press('ArrowDown');
      await expect(choice).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(choice).toBeHidden();
      await expect(resolution).toBeFocused();
      await expect(resolution).toHaveText('360p');
    } finally {
      host.server.close();
    }
  });
}
