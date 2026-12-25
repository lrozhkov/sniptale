import { expect, test, type Page } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { reopenFixtureReview, seedReviewVideo } from '../support/quick-editor-media-fixture';

async function rulerDrag(page: Page, start: number, end: number) {
  const ruler = page.locator('[data-ui="gallery.videoReview.ruler"]');
  await ruler.scrollIntoViewIfNeeded();
  const rect = (await ruler.boundingBox())!;
  const duration = Number(await ruler.getAttribute('aria-valuemax'));
  await page.mouse.move(rect.x + (rect.width * start) / duration, rect.y + 15);
  await page.mouse.down();
  await page.mouse.move(rect.x + (rect.width * end) / duration, rect.y + 15, { steps: 6 });
  await page.mouse.up();
}

function transport(page: Page) {
  const toolbar = page.locator('[data-ui="gallery.videoReview.toolbar"]');
  const head = page.locator('[data-ui="gallery.videoReview.rulerPlayhead"]');
  return {
    playing: (active: boolean) =>
      expect(toolbar.locator('[data-play-toggle]')).toHaveAttribute('data-playing', String(active)),
    position: () => head.evaluate((node) => node.getBoundingClientRect().x),
  };
}

async function proveToolbarBoundary(page: Page, outputPath: (name: string) => string) {
  const original = page.viewportSize()!;
  const toolbar = page.locator('[data-ui="gallery.videoReview.toolbar"]');
  const stateAt = async (width: number) => {
    await page.setViewportSize({ width, height: original.height });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
    return toolbar.evaluate(
      (node) => `${node.getAttribute('data-layout')}:${node.getAttribute('data-labels')}`
    );
  };
  let low = 1280,
    high = 1920;
  const first = await stateAt(low);
  if ((await stateAt(high)) !== first) {
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if ((await stateAt(mid)) === first) low = mid;
      else high = mid;
    }
    for (const width of [high - 1, high, high + 1]) {
      await stateAt(width);
      const clear = page.locator('[data-ui="gallery.videoReview.loopSummary"] button');
      await expect(clear).toBeInViewport();
      expect(await toolbar.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: outputPath(`toolbar-boundary-${width}.png`), fullPage: false });
    }
  }
  await page.setViewportSize(original);
}

for (const variant of [
  { locale: 'en', theme: 'light' },
  { locale: 'ru', theme: 'dark' },
  { locale: 'en', theme: 'light', viewport: { width: 1200, height: 560 } },
] as const) {
  test(`quick editor ruler loop and tool lanes (${variant.locale}${'viewport' in variant ? ', narrow' : ''})`, async ({
    page,
  }, info) => {
    if ('viewport' in variant) await page.setViewportSize(variant.viewport);
    const server = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
        },
      });
      await page.goto(`${server.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', {
        width: 160,
        height: 90,
        duration: 12.01,
      });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('dialog');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog
          .getByRole('button', { name: label(key), exact: true })
          .and(dialog.locator('[aria-label]:not([data-audio-id])'));
      const clock = transport(page);
      const video = dialog.locator('video').first();
      await expect.poll(() => video.evaluate((node) => node.readyState)).toBeGreaterThan(1);
      const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      const time = async () => {
        const rect = (await ruler.boundingBox())!;
        return (
          (((await clock.position()) + 5 - rect.x) *
            Number(await ruler.getAttribute('aria-valuemax'))) /
          rect.width
        );
      };
      const cut = dialog.locator('[data-ui="gallery.videoReview.sequenceCut"]');
      await expect(cut).toHaveCount(0);
      const toolbar = dialog.locator('[data-ui="gallery.videoReview.toolbar"]');
      const toolbarHeight = (await toolbar.boundingBox())!.height;
      await rulerDrag(page, 1.25, 1.85);
      const summary = dialog.locator('[data-ui="gallery.videoReview.loopSummary"]');
      await expect(summary).toContainText('0:01.25');
      expect((await toolbar.boundingBox())!.height).toBe(toolbarHeight);
      const clear = button('gallery.videoReview.clearPlaybackRange');
      await expect(clear).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
      expect((await clear.boundingBox())!.height).toBeLessThanOrEqual(28);
      await clock.playing(false);
      await expect.poll(time).toBeCloseTo(1.25, 1);
      await expect(cut).toBeEnabled();
      await expect(dialog.locator('[data-review-video-clip]')).toHaveCount(1);
      await expect(button('gallery.videoReview.undo')).toBeDisabled();
      const overlay = dialog.locator('[data-ui="gallery.videoReview.playbackRangeOverlay"]');
      await expect(overlay).toHaveCSS('pointer-events', 'none');
      await expect.poll(async () => (await overlay.boundingBox())!.height).toBeGreaterThan(60);
      await expect(overlay).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await button('gallery.videoReview.play').click();
      // Count actual playhead returns, not merely a paused frame inside the range.
      await expect
        .poll(
          () =>
            dialog
              .locator('[data-ui="gallery.videoReview.rulerPlayhead"]')
              .evaluate(async (node) => {
                let previous = node.getBoundingClientRect().x;
                let wraps = 0;
                const until = performance.now() + 1600;
                while (performance.now() < until) {
                  await new Promise((resolve) => setTimeout(resolve, 25));
                  const now = node.getBoundingClientRect().x;
                  if (now < previous - 5) wraps++;
                  previous = now;
                }
                return wraps;
              }),
          { timeout: 6000 }
        )
        .toBeGreaterThanOrEqual(2);
      await rulerDrag(page, 3.6, 3);
      await expect(summary).toContainText('0:03.00');
      // A committed range is a seek. The transport parks on its first frame.
      await clock.playing(false);
      await expect.poll(time).toBeCloseTo(3, 1);
      await button('gallery.videoReview.play').click();
      await clock.playing(true);
      await button('gallery.videoReview.pause').click();
      await button('gallery.videoReview.clearPlaybackRange').press('Enter');
      await expect(summary).toHaveCount(0);
      await expect(overlay).toHaveCount(0);
      await expect(button('gallery.videoReview.undo')).toBeDisabled();
      await button('gallery.videoReview.advancedEditing').click();
      await rulerDrag(page, 0.5, 6.5);
      const track = async (id: string) => {
        const header = dialog.locator(`[data-review-header-track="${id}"]`);
        await header.locator('[data-review-track-select]').click();
        await expect(header).toHaveAttribute('data-review-header-selected', 'true');
      };
      await track('zoom');
      const focus = dialog.locator('[data-ui="gallery.videoReview.zoomLane"]');
      const zoomTool = button('gallery.videoReview.zoomRegionLabel');
      await zoomTool.click();
      await expect(focus).toBeInViewport();
      await expect(focus.locator('[role="button"]')).toHaveCount(1);
      await expect(summary).toBeVisible();
      await expect(zoomTool).toBeDisabled();
      await expect(zoomTool).toHaveAttribute(
        'title',
        label('gallery.videoReview.placement_occupied')
      );
      await page.screenshot({ path: info.outputPath('focus-tool-lane.png'), fullPage: false });
      if (variant.locale === 'en' && !('viewport' in variant))
        await proveToolbarBoundary(page, (name) => info.outputPath(name));
      for (const kind of ['focusSpotlight', 'focusBorder'] as const) {
        await track('annotationEffects');
        const tool = button(`gallery.videoReview.${kind}`);
        await expect(tool).toBeEnabled();
        await tool.click();
        await expect(summary).toBeVisible();
      }
      await track('originalAudio');
      const volume = button('gallery.videoReview.originalAudioRange');
      await volume.click();
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.originalAudioRange"]')
      ).toHaveCount(1);
      await expect(volume).toBeDisabled();
      await expect(volume).toHaveAttribute(
        'title',
        label('gallery.videoReview.placement_occupied')
      );
      await page.screenshot({ path: info.outputPath('loop-all-lanes.png'), fullPage: false });
      // Zoomed and horizontally scrolled ruler preserves source coordinates.
      const menu = dialog.locator('[data-ui="gallery.videoReview.viewportMenuTrigger"]');
      if (await menu.isVisible()) await menu.click();
      const zoom = page.getByRole('slider', {
        name: label('videoEditor.timeline.zoom'),
        exact: true,
      });
      await zoom.fill('50');
      await zoom.dispatchEvent('input');
      const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
      await viewport.evaluate((node) => {
        node.scrollLeft = node.scrollWidth / 2;
      });
      const rect = (await ruler.boundingBox())!;
      const view = (await viewport.boundingBox())!;
      const duration = Number(await ruler.getAttribute('aria-valuemax'));
      const x = view.x + view.width * 0.7;
      const from = ((x - rect.x) / rect.width) * duration;
      await page.mouse.move(x, rect.y + 15);
      await page.mouse.down();
      await page.mouse.move(x + 35, rect.y + 15);
      await page.mouse.up();
      await expect.poll(time).toBeCloseTo(from, 1);
      if (await menu.isVisible()) await menu.click();
      await page
        .getByRole('button', { name: label('gallery.videoReview.fit'), exact: true })
        .click();
      await button('gallery.videoReview.clearPlaybackRange').click();
      await track('source');
      await rulerDrag(page, 7, 9);
      const speed = dialog.locator('[data-ui="gallery.videoReview.sequenceSpeed"]');
      const rate = speed.getByRole('button', {
        name: label('gallery.videoReview.speedRate'),
        exact: true,
      });
      const apply = speed.locator('[data-ui="gallery.videoReview.sequenceSpeedApply"]');
      await expect(apply).toBeDisabled();
      await rate.click();
      await expect(page.getByRole('listbox')).toBeInViewport();
      await page.keyboard.press('Escape');
      await expect(rate).toBeFocused();
      await rate.click();
      await page.getByRole('option', { name: '2×', exact: true }).click();
      await expect(speed.locator('[data-review-speed-piece]')).toContainText('0:02.000 → 0:01.000');
      await expect(apply).toBeEnabled();
      await page.screenshot({ path: info.outputPath('speed-group.png'), fullPage: false });
      await apply.click();
      await expect(dialog.locator('[data-review-video-clip]')).toHaveCount(3);
      await expect
        .poll(async () => Number(await ruler.getAttribute('aria-valuemax')))
        .toBeCloseTo(11.01, 1);
      await rulerDrag(page, 9, 9.5);
      await expect(cut).toBeEnabled();
      await cut.click();
      await expect(summary).toHaveCount(0);
      await expect
        .poll(async () => Number(await ruler.getAttribute('aria-valuemax')))
        .toBeCloseTo(10.51, 1);
      await rulerDrag(page, 1, 4);
      await page.screenshot({ path: info.outputPath('loop-with-speed.png'), fullPage: false });
      await reopenFixtureReview(page, variant.locale);
      await expect(dialog.locator('[data-review-video-clip]')).toHaveCount(4);
      await expect(dialog.locator('[data-ui="gallery.videoReview.loopSummary"]')).toHaveCount(0);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

test('quick editor Space keeps transport priority after buttons and closed selectors', async ({
  page,
}) => {
  const server = await startHostServer();
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en' },
    });
    await page.goto(`${server.origin}${GALLERY_HARNESS_PATH}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', {
      width: 160,
      height: 90,
      duration: 12.01,
    });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const clock = transport(page);
    const video = dialog.locator('video').first();
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    await expect.poll(() => video.evaluate((node) => node.readyState)).toBeGreaterThan(1);
    // Sequence projects expose speed in the inspector for the selected range.
    await rulerDrag(page, 1, 7);
    const speed = dialog.locator('[data-ui="gallery.videoReview.sequenceSpeed"]');
    await expect(speed).toBeVisible();
    const cut = dialog.locator('[data-ui="gallery.videoReview.sequenceCut"]');
    const initial = await clock.position();
    await cut.focus();
    await expect(cut).toBeFocused();
    await page.keyboard.press('Space');
    await clock.playing(true);
    await expect.poll(clock.position).not.toBe(initial);
    await expect(cut).toBeEnabled();
    await page.keyboard.press('Space');
    await clock.playing(false);
    const rate = button('gallery.videoReview.speedRate');
    await rate.focus();
    await page.keyboard.down('Space');
    await clock.playing(true);
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await clock.playing(true);
    await expect(rate).toBeFocused();
    await expect(rate).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Space');
    await clock.playing(false);
    await rate.press('Enter');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await clock.playing(false);
    const viewportMenu = dialog.locator('[data-ui="gallery.videoReview.viewportMenuTrigger"]');
    const folded = await viewportMenu.isVisible();
    if (folded) await viewportMenu.click();
    const zoom = page.getByRole('slider', {
      name: label('videoEditor.timeline.zoom'),
      exact: true,
    });
    const value = await zoom.inputValue();
    await zoom.focus();
    await page.keyboard.press('Space');
    // The open popover owns Space. The inline slider delegates to transport.
    await clock.playing(!folded);
    await expect(zoom).toHaveValue(value);
    if (folded) await page.keyboard.press('Escape');
    else await page.keyboard.press('Space');
    await clock.playing(false);
    const more = button('gallery.videoReview.moreActions');
    await more.focus();
    await page.keyboard.press('ArrowDown');
    const menu = page.getByRole('menu', {
      name: label('gallery.videoReview.moreActions'),
      exact: true,
    });
    const keyboard = menu.getByRole('menuitem', {
      name: label('gallery.keyboard.title'),
      exact: true,
    });
    await keyboard.focus();
    await page.keyboard.press('Enter');
    const help = dialog.locator('[data-ui="gallery.videoReview.keyboardHelp"]');
    await help
      .getByRole('button', { name: label('common.actions.close'), exact: true })
      .press('Space');
    await expect(help).toHaveCount(0);
    await expect(more).toBeFocused();
    await clock.playing(false);
    await button('common.actions.close').click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

for (const panel of ['inspector', 'timeline'] as const) {
  test(`quick editor Space controls playback after dragging the ${panel} divider`, async ({
    page,
  }) => {
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': 'en' },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', {
        width: 160,
        height: 90,
        duration: 12.01,
      });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const advanced = dialog.getByRole('button', {
        name: translate('gallery.videoReview.advancedEditing', 'en'),
        exact: true,
      });
      if ((await advanced.getAttribute('aria-pressed')) !== 'true') await advanced.click();
      const video = dialog.locator('video').first();
      await expect.poll(() => video.evaluate((node) => node.readyState)).toBeGreaterThan(1);
      const clock = transport(page);
      const divider = dialog.locator(`[data-review-panel-resize="${panel}"]`);
      await divider.scrollIntoViewIfNeeded();
      const box = (await divider.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const size = await divider.getAttribute('aria-valuenow');
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(panel === 'inspector' ? x - 36 : x, panel === 'timeline' ? y - 36 : y, {
        steps: 4,
      });
      await page.mouse.up();
      await expect(divider).not.toHaveAttribute('aria-valuenow', size!);
      await page.keyboard.press('Space');
      await clock.playing(true);
      await page.keyboard.press('Space');
      await clock.playing(false);
      await divider.focus();
      await expect(divider).toBeFocused();
      const resized = Number(await divider.getAttribute('aria-valuenow'));
      await page.keyboard.press(panel === 'inspector' ? 'ArrowRight' : 'ArrowDown');
      await expect(divider).toHaveAttribute('aria-valuenow', String(resized - 24));
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}
