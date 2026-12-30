import { readFile } from 'node:fs/promises';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { expect, test, type Page } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { numericControl, openNumericControl } from '../support/inspector-numeric';
import { openReviewExport } from '../support/inspector-utilities';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

for (const variant of [
  { locale: 'ru' as const, theme: 'light' as const },
  { locale: 'en' as const, theme: 'dark' as const },
]) {
  test(`quick editor unified export navigation at HD in ${variant.locale}/${variant.theme}`, async ({
    page,
  }, testInfo) => {
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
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
      const dialog = page.locator('dialog');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      const toolbar = dialog.locator('[data-ui="gallery.videoReview.toolbar"]');
      const more = toolbar.locator('[data-ui="gallery.videoReview.moreActions"]');
      const menu = page.locator('[data-ui="gallery.videoReview.utilityMenu"]');
      const exportItem = menu.getByRole('menuitem', {
        name: label('gallery.videoReview.exportSection'),
        exact: true,
      });
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      const clips = dialog.locator('[data-review-video-clip]');
      await expect(clips).toHaveCount(1);
      await clips.click();
      const exporting = inspector.locator('[data-ui="gallery.videoReview.exportSection"]');
      const close = inspector.getByRole('button', {
        name: label('common.actions.close'),
        exact: true,
      });
      const closeIdleColor = await close.evaluate((node) => getComputedStyle(node).color);
      await close.hover();
      await expect(close).not.toHaveCSS('color', closeIdleColor);
      const hovered = await close.evaluate((node) => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--sniptale-color-text-primary-strong)';
        probe.style.backgroundColor = 'var(--sniptale-color-surface-hover)';
        node.appendChild(probe);
        const { color, backgroundColor } = getComputedStyle(probe);
        probe.remove();
        return { color, backgroundColor };
      });
      await expect(close).toHaveCSS('color', hovered.color);
      await expect(close).toHaveCSS('background-color', hovered.backgroundColor);
      await expect(close).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
      await page.screenshot({ path: testInfo.outputPath('close-hover.png'), fullPage: false });

      const title = inspector.locator('header h2 .review-track-heading-title');
      const clipName = (number: number) =>
        label('gallery.videoReview.sequenceClip').replace('{number}', String(number));
      await expect(title).toHaveText(clipName(1));
      await expect(title).toHaveCSS('text-overflow', 'ellipsis');
      await expect(title).not.toHaveAttribute('title');
      const heading = inspector.locator('header h2:visible');
      await expect(heading).toHaveAttribute('title', /^beta-v1\.webm\n/);
      const hint = (await heading.getAttribute('title'))!;
      await expect(heading).toHaveAttribute('aria-description', hint);
      const exportLabel = label('gallery.videoReview.exportSection');
      await expect(inspector.getByRole('button', { name: exportLabel, exact: true })).toHaveCount(
        0
      );
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await more.press('Enter');
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      await expect(exportItem).toBeVisible();
      await expect(exportItem).not.toHaveClass(/sniptale-popover-item-selected/);
      const commands = menu.getByRole('menuitem').and(page.locator('button:enabled'));
      await expect(commands.first()).toBeFocused();
      const exportIndex = await commands.evaluateAll((items) =>
        items.findIndex((item) => item.querySelector('[data-ui="gallery.videoReview.openExport"]'))
      );
      expect(exportIndex).toBeGreaterThanOrEqual(0);
      for (let index = 0; index < exportIndex; index++) await page.keyboard.press('ArrowDown');
      await expect(exportItem).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await expect(exporting).toBeVisible();
      await expect(heading).toHaveText(exportLabel);
      await expect(exporting.getByRole('heading', { name: exportLabel, exact: true })).toHaveCount(
        0
      );
      const checkMenu = async (active: boolean) => {
        await more.click();
        await expect(exportItem).toBeInViewport({ ratio: 1 });
        if (active) await expect(exportItem).toHaveClass(/sniptale-popover-item-selected/);
        else await expect(exportItem).not.toHaveClass(/sniptale-popover-item-selected/);
        await expect(exportItem).toHaveCSS(
          'color',
          await exportItem.evaluate((item) => {
            const probe = document.createElement('span');
            probe.style.color = 'var(--sniptale-color-accent-emphasis)';
            item.append(probe);
            const color = getComputedStyle(probe).color;
            probe.remove();
            return color;
          })
        );
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await expect(more).toBeFocused();
      };
      await checkMenu(true);
      await expect(exporting.locator('[data-ui="gallery.videoReview.exportSettings"]')).toHaveCount(
        0
      );
      await expect(exporting.locator('[data-ui="gallery.videoReview.exportActions"]')).toHaveCSS(
        'border-top-width',
        '0px'
      );
      await page.screenshot({ path: testInfo.outputPath('basic-export.png'), fullPage: false });
      await expect(button('gallery.videoReview.exportVideo')).toBeEnabled();
      await expect(button('gallery.videoReview.downloadVideo')).toBeEnabled();
      await expect(dialog.locator('[data-ui="gallery.videoReview.exportFooter"]')).toHaveCount(0);
      const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      const drag = async (start: number, end: number) => {
        const bounds = (await ruler.boundingBox())!;
        const duration = Number(await ruler.getAttribute('aria-valuemax'));
        const x = (seconds: number) => bounds.x + (bounds.width * seconds) / duration;
        await page.mouse.move(x(start), bounds.y + 12);
        await page.mouse.down();
        await page.mouse.move(x(end), bounds.y + 12, { steps: 8 });
        await page.mouse.up();
        await expect(dialog.locator('[data-ui="gallery.videoReview.loopSummary"]')).toBeVisible();
      };
      const rateLabel = label('gallery.videoReview.rampAverage');
      await drag(2.1, 4.1);
      await toolbar.locator('[data-ui="gallery.videoReview.sequenceCut"]').click();
      // A ripple cut discards the interval. Its two surviving clips meet at the cut.
      await expect(clips).toHaveCount(2);
      await expect
        .poll(async () => Number(await ruler.getAttribute('aria-valuemax')))
        .toBeLessThan(12);
      const afterCut = clips.nth(1);
      await afterCut.click();
      await expect(title).toHaveText(clipName(2));
      await expect(numericControl(inspector, rateLabel)).toBeVisible();
      await openReviewExport(page);
      await expect(exporting).toBeVisible();
      await afterCut.click();
      await expect(exporting).toHaveCount(0);
      await checkMenu(false);
      await expect(title).toHaveText(clipName(2));
      await expect(numericControl(inspector, rateLabel)).toBeVisible();
      await button('gallery.videoReview.advancedEditing').click();
      await openReviewExport(page);
      const settings = exporting.locator('[data-ui="gallery.videoReview.exportSettings"]');
      await expect(settings).toBeVisible();
      await expect(exporting.locator('[data-ui="gallery.videoReview.exportActions"]')).toHaveCSS(
        'border-top-width',
        '1px'
      );
      await button('gallery.videoReview.exportQuality').click();
      await page
        .getByRole('option', { name: label('videoEditor.exportDialog.qualityMedium'), exact: true })
        .click();
      await expect(button('gallery.videoReview.exportQuality')).toContainText(
        label('videoEditor.exportDialog.qualityMedium')
      );
      await button('gallery.videoReview.exportFrameRate').click();
      await page.getByRole('option', { name: '30', exact: true }).click();
      const tabs = exporting.getByRole('tablist');
      await expect(tabs).toHaveCount(1);
      await expect(tabs.getByRole('tab')).toHaveCount(4);
      await expect(tabs.locator('[role="tab"] svg')).toHaveCount(4);
      const parameters = (await exporting.getByRole('tabpanel').boundingBox())!;
      const navigationBounds = (await tabs.boundingBox())!;
      expect(parameters.y - navigationBounds.y - navigationBounds.height).toBeLessThanOrEqual(12);
      const firstField = (await settings.locator('.sniptale-parameter-row').first().boundingBox())!;
      expect(firstField.y - parameters.y).toBeLessThanOrEqual(8);
      await expect(settings.locator('[role="tablist"]')).toHaveCount(0);
      const destinations = exporting.locator('.review-export-destinations > button');
      await expect(destinations).toHaveCount(2);
      await expect
        .poll(() =>
          destinations.evaluateAll((nodes) => {
            const [download, gallery] = nodes.map((node) => node.getBoundingClientRect());
            return (
              download?.top === gallery?.top &&
              nodes.every((node) => node.scrollWidth <= node.clientWidth)
            );
          })
        )
        .toBe(true);
      const codec = button('gallery.videoReview.exportCodec');
      await expect(codec).toBeHidden();
      await tabs.getByRole('tab').first().press('ArrowRight');
      await expect(
        exporting.locator('[data-ui="gallery.videoReview.materialExport.frame"]')
      ).toBeVisible();
      await tabs.getByRole('tab').nth(1).press('ArrowLeft');
      await expect(settings).toBeVisible();
      await dialog.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
      const project = inspector.locator('[data-ui="gallery.videoReview.projectWorkspace"]');
      await project.locator('[role="tab"][aria-controls$="-canvas"]').click();
      await expect(project.locator('[data-ui="gallery.videoReview.canvasSettings"]')).toBeVisible();
      await checkMenu(false);
      const structure = toolbar.locator('[data-structure-tools] button');
      await structure.click();
      const tasks = inspector.getByRole('tab', {
        name: label('gallery.videoReview.comments'),
        exact: true,
      });
      await tasks.click();
      await expect(tasks).toHaveAttribute('aria-selected', 'true');
      await checkMenu(false);
      await openReviewExport(page);
      await expect(heading).toHaveText(exportLabel);
      await checkMenu(true);
      await expect(button('gallery.videoReview.exportFrameRate')).toContainText('30');
      await expect(button('gallery.videoReview.exportQuality')).toContainText(
        label('videoEditor.exportDialog.qualityMedium')
      );
      await afterCut.click();
      await expect(exporting).toHaveCount(0);
      await expect(title).toHaveText(clipName(2));
      await inspector
        .locator('summary')
        .filter({ hasText: label('gallery.videoReview.clipTimingExact') })
        .click();
      const start = await openNumericControl(
        inspector,
        label('gallery.videoReview.sequenceTrimStart')
      );
      expect(Number(await start.inputValue())).toBeGreaterThan(0);
      await openReviewExport(page);
      await expect(button('gallery.videoReview.exportQuality')).toContainText(
        label('videoEditor.exportDialog.qualityMedium')
      );
      const history = toolbar.locator('[data-ui="gallery.videoReview.noteHistoryTools"]');
      const historyButtons = history.getByRole('button');
      await expect(historyButtons.first()).toHaveAccessibleName(label('gallery.videoReview.undo'));
      await expect(historyButtons.nth(1)).toHaveAccessibleName(label('gallery.videoReview.redo'));
      expect(
        await historyButtons
          .first()
          .evaluate((node) => node.previousElementSibling?.getAttribute('data-ui'))
      ).toBe('gallery.videoReview.toolbar.separator');
      for (const [width, height, fullHeight] of [
        [1280, 560, false],
        [1920, 900, false],
        [1200, 560, false],
        [1280, 560, true],
      ] as const) {
        await page.setViewportSize({ width, height });
        if (fullHeight) await button('videoEditor.app.panelFullHeight').click();
        const scroll = dialog.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
        // The flexible stage and inspector must fit together even below 1280 px.
        await expect
          .poll(() => scroll.evaluate((node) => node.scrollWidth - node.clientWidth))
          .toBe(0);
        await scroll.evaluate((node) => {
          node.scrollLeft = node.scrollWidth;
        });
        expect(await scroll.evaluate((node) => node.scrollLeft)).toBe(0);
        await expect
          .poll(async () => toolbar.evaluate((node) => node.scrollWidth - node.clientWidth))
          .toBeLessThanOrEqual(1);
        expect(await toolbar.locator('button').last().getAttribute('data-ui')).toBe(
          'gallery.videoReview.moreActions'
        );
        await expect(more).toBeInViewport({ ratio: 1 });
        await expect(more).toHaveAccessibleName(label('gallery.videoReview.moreActions'));
        await expect(structure).toBeInViewport({ ratio: 1 });
        if (width === 1920)
          await expect(structure.locator('[data-review-toolbar-label]')).toBeVisible();
        await checkMenu(true);
        const autosaveSpacing = await toolbar.evaluate((node) => {
          const autosave = node.querySelector('[data-ui="autosave-control"]')!;
          const next = node.querySelector(
            '[data-toolbar-viewport] :is(button,input[type="range"])'
          );
          const divider = node.querySelector('[data-compact-only]')!;
          return {
            folded: node.getAttribute('data-viewport-folded') === 'true',
            gap: next
              ? next.getBoundingClientRect().left - autosave.getBoundingClientRect().right
              : null,
            visible: getComputedStyle(divider).display !== 'none',
          };
        });
        if (autosaveSpacing.folded) expect(autosaveSpacing.visible).toBe(false);
        else {
          expect(autosaveSpacing.gap).not.toBeNull();
          if (autosaveSpacing.gap! <= 16) expect(autosaveSpacing.visible).toBe(true);
          if (autosaveSpacing.gap! >= 32) expect(autosaveSpacing.visible).toBe(false);
        }
        expect(
          await more.evaluate((node) => {
            const right = node.getBoundingClientRect().right;
            return Array.from(
              node.closest('[data-ui="gallery.videoReview.toolbar"]')!.querySelectorAll('button')
            ).every((button) => button.getBoundingClientRect().right <= right + 1);
          })
        ).toBe(true);
        const order = await exporting.evaluate((node) => {
          const settings = node.querySelector('[data-ui="gallery.videoReview.exportSettings"]')!;
          const mode = node.querySelector('[data-ui="gallery.videoReview.exportMode"]')!;
          const actions = node.querySelector('[data-ui="gallery.videoReview.exportActions"]')!;
          return (
            !!(mode.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING) &&
            !!(settings.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING)
          );
        });
        expect(order).toBe(true);
        for (const destination of [
          'gallery.videoReview.exportVideo',
          'gallery.videoReview.downloadVideo',
        ] as const) {
          await expect(async () => {
            await button(destination).scrollIntoViewIfNeeded();
            await expect(button(destination)).toBeInViewport({ ratio: 1, timeout: 100 });
          }).toPass({ timeout: 10_000 });
          await expect(button(destination)).toBeEnabled();
        }
        await expect(heading).toBeInViewport();
        await page.screenshot({
          path: testInfo.outputPath(`export-${width}-${fullHeight}.png`),
          fullPage: false,
        });
      }
      await button('videoEditor.app.panelRestoreHeight').click();
      await drag(4, 6);
      const interval = inspector.locator('[data-ui="gallery.videoReview.sequenceSpeed"]');
      const rate = await openNumericControl(interval, rateLabel);
      await rate.fill('2');
      await rate.press('Enter');
      await interval.locator('[data-ui="gallery.videoReview.sequenceSpeedApply"]').click();
      const speed = clips.and(dialog.locator('[aria-label*=" · 2× · "]'));
      await expect(speed).toHaveCount(1);
      await speed.click();
      await expect(await openNumericControl(inspector, rateLabel)).toHaveValue('2');
      await openReviewExport(page);
      await speed.click();
      await expect(exporting).toHaveCount(0);
      await checkMenu(false);
      await expect(await openNumericControl(inspector, rateLabel)).toHaveValue('2');
      await expect(inspector.getByRole('button', { name: exportLabel, exact: true })).toHaveCount(
        0
      );
      await openReviewExport(page);
      await expect(button('gallery.videoReview.exportQuality')).toContainText(
        label('videoEditor.exportDialog.qualityMedium')
      );
      await expect(button('gallery.videoReview.exportFrameRate')).toContainText('30');
      await more.click();
      await page
        .getByRole('menuitem', { name: label('common.actions.close'), exact: true })
        .click();
      await expect(dialog).toBeHidden();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

// Synthetic 1904x984 H.264 fixture: non-macroblock-aligned visible height, color swatches,
// fine text/grid and 440 Hz AAC. Its coded padding must never become a colored content edge.
test('quick editor export profiles preserve colors, padded edges and format-specific audio', async ({
  page,
}, testInfo) => {
  const host = await startHostServer();
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'ru', 'sniptale-theme-preference': 'light' },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-avc-padded-color.mp4', {
      width: 1904,
      height: 984,
      duration: 2,
    });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    const dialog = page.locator('dialog');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    await button('gallery.videoReview.advancedEditing').click();
    await dialog.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
    const project = dialog.locator('[data-ui="gallery.videoReview.projectWorkspace"]');
    await project.locator('[role="tab"][aria-controls$="-canvas"]').click();
    await button('videoEditor.sidebar.canvasFormatLabel').click();
    await page.getByRole('option', { name: '16:9', exact: true }).click();
    await button('videoEditor.sidebar.canvasResolutionLabel').click();
    await page.getByRole('option', { name: '1920 × 1080', exact: true }).click();
    await dialog
      .locator('[data-review-header-track="composition"] [data-review-track-select]')
      .click();
    const composition = dialog.locator('[data-ui="gallery.videoReview.sequencePositionInspector"]');
    await composition.locator('[role="tab"][aria-controls$="-sequence-background"]').click();
    const solid = button('gallery.videoReview.backgroundSolid');
    if (await solid.count()) {
      await solid.click();
      await expect(solid).toHaveAttribute('aria-pressed', 'true');
    } else {
      const background = dialog.locator('.review-background-kinds').getByRole('button', {
        name: label('gallery.videoReview.background'),
        exact: true,
      });
      await background.click();
      await page
        .getByRole('option', { name: label('gallery.videoReview.backgroundSolid'), exact: true })
        .click();
      await expect(background).toContainText(label('gallery.videoReview.backgroundSolid'));
    }
    await composition.locator('[role="tab"][aria-controls$="-sequence-layout"]').click();
    await composition
      .locator('summary')
      .filter({ hasText: label('gallery.videoReview.sequenceSpacing') })
      .click();
    const padding = await openNumericControl(
      composition,
      label('gallery.videoReview.sequenceOuterPadding')
    );
    // Spacing accepts tenths of a percent of the short side. 48 px at 1080p rounds to 4.4%.
    const paddingPercent = 4.4;
    await padding.fill(String(paddingPercent));
    await padding.press('Enter');
    await expect(padding).toHaveValue(String(paddingPercent));
    await openReviewExport(page);
    await dialog
      .locator('[data-ui="gallery.videoReview.exportSettings"]')
      .getByRole('button', { name: label('videoEditor.exportDialog.resolutionLabel'), exact: true })
      .click();
    await page.getByRole('option', { name: '720p', exact: true }).click();
    await button('gallery.videoReview.exportFrameRate').click();
    await page.getByRole('option', { name: '30', exact: true }).click();
    await expect(button('gallery.videoReview.exportQuality')).toContainText(
      label('videoEditor.exportDialog.qualityHigh')
    );
    const nativeAacSupported = await page.evaluate(async () => {
      if (typeof AudioEncoder === 'undefined') return false;
      const support = await AudioEncoder.isConfigSupported({
        codec: 'mp4a.40.2',
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 128_000,
      });
      return support.supported === true;
    });
    for (const format of ['mp4', 'webm'] as const) {
      await button('videoEditor.exportDialog.formatLabel').click();
      await page
        .getByRole('option', { name: format === 'mp4' ? 'MP4' : 'WebM', exact: true })
        .click();
      await dialog.locator('[data-ui="gallery.videoReview.profileDetails"] summary').click();
      await expect(button('gallery.videoReview.exportCodec')).toContainText(
        format === 'mp4' ? 'H.264' : 'VP9'
      );
      await dialog.locator('[data-ui="gallery.videoReview.profileDetails"] summary').click();
      await page.screenshot({ path: testInfo.outputPath(`export-profile-${format}.png`) });
      if (format === 'mp4' && !nativeAacSupported) {
        await expect(button('gallery.videoReview.downloadVideo')).toBeDisabled();
        await expect(
          dialog.getByRole('status').filter({
            hasText: label('gallery.videoReview.exportBlockerAudioEncoder'),
          })
        ).toBeVisible();
        await page.screenshot({
          path: testInfo.outputPath('export-profile-mp4-unavailable.png'),
          fullPage: false,
        });
        continue;
      }
      await expect(button('gallery.videoReview.downloadVideo')).toBeEnabled();
      const downloading = page.waitForEvent('download');
      await button('gallery.videoReview.downloadVideo').click();
      const download = await downloading;
      expect(download.suggestedFilename().endsWith(`.${format}`)).toBe(true);
      await download.saveAs(testInfo.outputPath(`color-export.${format}`));
      const bytes = await readFile(await download.path());
      const input = new Input({ source: new BlobSource(new Blob([bytes])), formats: ALL_FORMATS });
      try {
        expect((await input.getPrimaryVideoTrack())?.codec).toBe(format === 'mp4' ? 'avc' : 'vp9');
        expect((await input.getPrimaryAudioTrack())?.codec).toBe(format === 'mp4' ? 'aac' : 'opus');
      } finally {
        input.dispose();
      }
      const sourceBytes = await readFile(
        new URL('../fixtures/review-avc-padded-color.mp4', import.meta.url)
      );
      const measured = await measureColorExport(
        page,
        bytes.toString('base64'),
        sourceBytes.toString('base64'),
        paddingPercent
      );
      expect(measured.width).toBe(1280);
      expect(measured.height).toBe(720);
      expect(measured.duration).toBeCloseTo(2, 1);
      expect(measured.rms).toBeGreaterThan(0.01);
      // Last fully covered content row: the neutral source edge must stay neutral, not green.
      expect(Math.abs(measured.edge[0]! - 184)).toBeLessThan(8);
      expect(Math.abs(measured.edge[1]! - 194)).toBeLessThan(8);
      expect(Math.abs(measured.edge[2]! - 201)).toBeLessThan(8);
      for (const [actual, expected] of measured.swatches.map(
        (value, index) => [value, measured.reference[index]!] as const
      ))
        for (let channel = 0; channel < 3; channel++)
          expect(
            Math.abs(actual[channel]! - expected[channel]!),
            JSON.stringify(measured)
          ).toBeLessThan(9);
    }
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

async function measureColorExport(
  page: Page,
  encoded: string,
  sourceEncoded: string,
  paddingPercent: number
) {
  return page.evaluate(
    async ({ encoded, sourceEncoded, paddingPercent }) => {
      const data = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([data]));
      const video = document.createElement('video');
      const audio = new AudioContext();
      try {
        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve();
          video.onerror = () => reject(new Error('Export decode failed'));
          video.src = url;
        });
        await new Promise<void>((resolve) => {
          video.onseeked = () => resolve();
          video.currentTime = 1;
        });
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext('2d')!;
        context.drawImage(video, 0, 0);
        const pixel = (x: number, y: number) =>
          Array.from(context.getImageData(x, y, 1, 1).data).slice(0, 3);
        const left = (720 * paddingPercent) / 100;
        const width = 1280 - 2 * left;
        const height = (984 * width) / 1904;
        const top = (720 - height) / 2;
        const sampleX = [255, 605, 955].map((x) => Math.round(left + (x * width) / 1904));
        const sampleY = Math.round(top + (230 * width) / 1904);
        const swatches = sampleX.map((x) => pixel(x, sampleY));
        const edge = pixel(1000, Math.floor(top + height) - 1);
        const original = document.createElement('video');
        const originalUrl = URL.createObjectURL(
          new Blob([Uint8Array.from(atob(sourceEncoded), (c) => c.charCodeAt(0))])
        );
        let reference: number[][];
        try {
          await new Promise<void>((resolve, reject) => {
            original.onloadeddata = () => resolve();
            original.onerror = () => reject(new Error('Source decode failed'));
            original.src = originalUrl;
          });
          await new Promise<void>((resolve) => {
            original.onseeked = () => resolve();
            original.currentTime = 1;
          });
          const c = document.createElement('canvas');
          c.width = original.videoWidth;
          c.height = original.videoHeight;
          const cx = c.getContext('2d')!;
          cx.drawImage(original, 0, 0);
          const scaled = document.createElement('canvas');
          scaled.width = 1280;
          scaled.height = 720;
          const target = scaled.getContext('2d')!;
          target.fillStyle = '#000';
          target.fillRect(0, 0, 1280, 720);
          target.imageSmoothingQuality = 'high';
          target.drawImage(c, left, top, width, height);
          reference = sampleX.map((x) =>
            Array.from(target.getImageData(x, sampleY, 1, 1).data).slice(0, 3)
          );
        } finally {
          original.removeAttribute('src');
          original.load();
          URL.revokeObjectURL(originalUrl);
        }

        const buffer = await audio.decodeAudioData(data.buffer);
        const values = buffer.getChannelData(0).slice(1000, 5000);
        const rms = Math.sqrt(values.reduce((sum, x) => sum + x * x, 0) / values.length);
        return {
          width: video.videoWidth,
          height: video.videoHeight,
          duration: video.duration,
          edge,
          swatches,
          reference,
          rms,
        };
      } finally {
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(url);
        await audio.close();
      }
    },
    { encoded, sourceEncoded, paddingPercent }
  );
}

test('advanced export options and actions remain reachable in a short viewport', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    await page.setViewportSize({ width: 1280, height: 560 });
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: {
        'sniptale-locale-preference': 'en',
        'sniptale-theme-preference': 'dark',
      },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=dark`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    const review = page.locator('dialog');
    await review
      .getByRole('button', {
        name: translate('gallery.videoReview.advancedEditing', 'en'),
        exact: true,
      })
      .click();
    await openReviewExport(page);
    const section = review.locator('[data-ui="gallery.videoReview.exportSection"]');
    const settings = section.locator('[data-ui="gallery.videoReview.exportSettings"]');
    const quality = settings.getByRole('button', {
      name: translate('gallery.videoReview.exportQuality', 'en'),
      exact: true,
    });
    await expect(quality).toBeVisible();
    await quality.click();
    const mediumLabel = translate('videoEditor.exportDialog.qualityMedium', 'en');
    const medium = page.getByRole('option', { name: mediumLabel, exact: true });
    await expect(medium).toBeVisible();
    await page.screenshot({
      path: info.outputPath('short-export-quality.png'),
      fullPage: false,
      animations: 'disabled',
    });
    await medium.click();
    await expect(quality).toHaveText(mediumLabel);
    await quality.click();
    await expect(medium).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(medium).toBeHidden();
    await expect(quality).toBeFocused();
    await expect(quality).toHaveCSS('outline-width', '1px');
    const accent = await quality.evaluate((button) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--sniptale-color-accent)';
      button.append(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      return expected;
    });
    await expect(quality).not.toHaveCSS('outline-color', accent);
    const exportVideo = section.getByRole('button', {
      name: translate('gallery.videoReview.exportVideo', 'en'),
      exact: true,
    });
    await exportVideo.scrollIntoViewIfNeeded();
    await expect(exportVideo).toBeInViewport({ ratio: 1 });
    await expect(exportVideo).toBeEnabled();
    await page.screenshot({ path: info.outputPath('short-export-actions.png'), fullPage: false });
  } finally {
    host.server.close();
  }
});
