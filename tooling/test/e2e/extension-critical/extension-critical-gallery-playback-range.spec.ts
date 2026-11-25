import { expect, test, type Page } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';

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

async function proveToolGroup(page: Page, selectorLabel: string, outputPath: string) {
  const toolbar = page.locator('[data-ui="gallery.videoReview.toolbar"]');
  const group = toolbar.locator('[data-ui="gallery.videoReview.toolGroup"][data-active]');
  await expect(group).toHaveCount(1);
  await expect(group).toHaveAttribute('role', 'group');
  await expect(group).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const controls = group.locator('button');
  const bounds = (await group.boundingBox())!;
  expect(bounds.height).toBe(32);
  for (const control of await controls.all()) {
    const rect = (await control.boundingBox())!;
    await expect(control).toHaveCSS(
      'border-radius',
      await group.evaluate((node) => getComputedStyle(node).borderRadius)
    );
    expect(rect.y).toBe(bounds.y);
    expect(rect.height).toBe(bounds.height);
    expect(rect.x).toBeGreaterThanOrEqual(bounds.x);
    expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
  }
  await page.screenshot({ path: outputPath, fullPage: false });
  const selector = group.getByRole('button', { name: selectorLabel, exact: true });
  await expect(selector).toBeEnabled();
  await selector.focus();
  await selector.press('Enter');
  await expect(selector).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('listbox')).toBeInViewport();
  await page.screenshot({ path: outputPath.replace('.png', '-menu.png'), fullPage: false });
  await page.keyboard.press('Escape');
  await expect(selector).toBeFocused();
  await expect(selector).toHaveAttribute('aria-expanded', 'false');
  await selector.hover();
  await expect(selector).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  await expect(selector).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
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
      const video = dialog.locator('video').first();
      await expect.poll(() => video.evaluate((node) => node.readyState)).toBeGreaterThan(1);
      // Ruler looping works even when basic Cut would snap edits to distant keyframes.
      await button('gallery.videoReview.cutMode').click();
      const toolbar = dialog.locator('[data-ui="gallery.videoReview.toolbar"]');
      const toolbarHeight = (await toolbar.boundingBox())!.height;
      await rulerDrag(page, 1.25, 1.85);
      const summary = dialog.locator('[data-ui="gallery.videoReview.loopSummary"]');
      await expect(summary).toContainText('0:01.25');
      expect((await toolbar.boundingBox())!.height).toBe(toolbarHeight);
      const clear = button('gallery.videoReview.clearPlaybackRange');
      await expect(clear).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
      expect((await clear.boundingBox())!.height).toBeLessThanOrEqual(28);
      await expect(video).toHaveJSProperty('paused', true);
      await expect.poll(() => video.evaluate((node) => node.currentTime)).toBeCloseTo(1.25, 1);
      await expect(dialog.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(0);
      await expect(button('gallery.videoReview.undo')).toBeDisabled();
      const overlay = dialog.locator('[data-ui="gallery.videoReview.playbackRangeOverlay"]');
      const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
      await expect(overlay).toHaveCSS('pointer-events', 'none');
      await expect.poll(async () => (await overlay.boundingBox())!.height).toBeGreaterThan(60);
      await expect(overlay).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await button('gallery.videoReview.play').click();
      // Count actual source-clock returns, not merely a paused frame inside the range.
      await expect
        .poll(
          () =>
            video.evaluate(async (node) => {
              let previous = node.currentTime;
              let wraps = 0;
              const until = performance.now() + 1600;
              while (performance.now() < until) {
                await new Promise((resolve) => setTimeout(resolve, 25));
                const now = node.currentTime;
                if (now < previous - 0.15) wraps++;
                previous = now;
              }
              return wraps;
            }),
          { timeout: 6000 }
        )
        .toBeGreaterThanOrEqual(2);
      await rulerDrag(page, 3.6, 3);
      await expect(summary).toContainText('0:03.00');
      await expect(video).toHaveJSProperty('paused', false);
      await button('gallery.videoReview.pause').click();
      await button('gallery.videoReview.clearPlaybackRange').press('Enter');
      await expect(summary).toHaveCount(0);
      await expect(overlay).toHaveCount(0);
      await expect(button('gallery.videoReview.undo')).toBeDisabled();
      await button('gallery.videoReview.advancedEditing').click();
      await rulerDrag(page, 0.5, 6.5);
      await dialog.locator('[data-review-header-track="zoom"] [data-review-track-select]').click();
      await button('gallery.videoReview.focusRangeTool').click();
      await expect(plane).toHaveAttribute('data-active-tool-lane', 'focus');
      const focus = dialog.locator('[data-ui="gallery.videoReview.zoomLane"]');
      await expect(focus).toBeInViewport();
      await expect(focus).toHaveCSS('box-shadow', 'none');
      const focusHeader = dialog.locator('[data-review-header-track="zoom"]');
      await expect(focusHeader).toHaveAttribute('data-review-header-selected', 'true');
      await expect(focusHeader.locator('[data-review-track-select]')).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      await expect(focusHeader).toHaveCSS('box-shadow', 'none');
      await page.screenshot({ path: info.outputPath('focus-tool-lane.png'), fullPage: false });
      await expect(summary).toBeVisible();
      await expect(focus.locator('[role="button"]')).toHaveCount(1);
      await expect(button('gallery.videoReview.focusRangeTool')).toBeDisabled();
      await expect(button('gallery.videoReview.focusRangeTool')).toHaveAttribute(
        'title',
        label('gallery.videoReview.placement_occupied')
      );
      await expect(button('gallery.videoReview.zoomAdd')).toHaveCount(0);
      await proveToolGroup(
        page,
        label('gallery.videoReview.focusType'),
        info.outputPath('focus-group.png')
      );
      if (variant.locale === 'en' && !('viewport' in variant))
        await proveToolbarBoundary(page, (name) => info.outputPath(`focus-${name}`));
      for (const kind of ['focusSpotlight', 'focusBorder'] as const) {
        await button('gallery.videoReview.focusType').click();
        await page
          .getByRole('option', { name: label(`gallery.videoReview.${kind}`), exact: true })
          .click();
        await expect(button('gallery.videoReview.focusRangeTool')).toBeEnabled();
        await dialog
          .locator('[data-review-header-track="zoom"] [data-review-track-select]')
          .click();
        await button('gallery.videoReview.focusRangeTool').click();
      }
      await expect(focus.locator('[role="button"]')).toHaveCount(3);

      await dialog
        .locator('[data-review-header-track="source"] [data-review-track-select]')
        .click();
      await button('gallery.videoReview.speedMode').click();
      await expect(dialog.locator('[data-review-header-track="source"]')).toHaveAttribute(
        'data-review-header-selected',
        'true'
      );
      await expect(plane).not.toHaveAttribute('data-active-tool-lane');
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.editBlock"] button[aria-pressed]')
      ).toHaveAttribute('aria-pressed', 'true');
      const source = dialog.locator('[data-ui="gallery.videoReview.sourceLane"]');
      await expect(source).toBeInViewport();
      await expect(dialog.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(1);
      await expect(button('gallery.videoReview.speedMode')).toBeDisabled();
      const timing = dialog.locator('[data-ui="gallery.videoReview.interval"]');
      await expect(timing).toContainText(variant.locale === 'ru' ? '6 с' : '6 s');
      await expect(timing.locator('[data-ui="gallery.videoReview.intervalResult"]')).toContainText(
        variant.locale === 'ru' ? '3 с' : '3 s'
      );
      expect((await timing.boundingBox())!.height).toBe(32);
      await expect(timing).toContainText(label('gallery.videoReview.interval'));
      const rangeText = (await timing
        .locator('[data-ui="gallery.videoReview.intervalRange"]')
        .boundingBox())!;
      const durationText = (await timing
        .locator('[data-ui="gallery.videoReview.intervalDuration"]')
        .boundingBox())!;
      expect(durationText.x - rangeText.x - rangeText.width).toBeLessThanOrEqual(8);

      expect(await timing.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      const remove = dialog
        .locator('aside')
        .getByRole('button', { name: label('gallery.videoReview.deleteSelected'), exact: true });
      await remove.scrollIntoViewIfNeeded();
      const idleColor = await remove.evaluate((node) => getComputedStyle(node).color);
      await remove.hover();
      await expect(remove).not.toHaveCSS('color', idleColor);
      await expect(remove).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(remove).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
      await expect
        .poll(() =>
          remove.evaluate((node) => {
            const probe = document.createElement('span');
            probe.style.color = 'var(--sniptale-color-danger)';
            node.append(probe);
            const danger = getComputedStyle(probe).color;
            probe.remove();
            return getComputedStyle(node).color === danger;
          })
        )
        .toBe(true);
      await page.screenshot({
        path: info.outputPath('duration-delete-hover.png'),
        fullPage: false,
      });

      const speedBounds = (await dialog
        .locator('[data-ui="gallery.videoReview.editBlock"]')
        .boundingBox())!;
      const rangeBounds = (await overlay.boundingBox())!;
      expect(Math.abs(speedBounds.x - rangeBounds.x)).toBeLessThan(2);
      expect(Math.abs(speedBounds.width - rangeBounds.width)).toBeLessThan(2);

      await expect(button('gallery.videoReview.speedMode')).toHaveAttribute(
        'title',
        label('gallery.videoReview.placement_occupied')
      );
      await expect(
        toolbar.locator('[title="' + label('gallery.videoReview.resultDuration') + '"]')
      ).toHaveCount(0);
      await dialog
        .locator('[data-review-header-track="originalAudio"] [data-review-track-select]')
        .click();
      await expect(button('gallery.videoReview.originalAudioRange')).toHaveAttribute(
        'title',
        variant.locale === 'ru'
          ? 'Выделите участок исходного аудио, чтобы создать изменение громкости'
          : 'Drag a range on the source audio to add a volume change'
      );
      await dialog
        .locator('[data-review-header-track="originalAudio"] [data-review-track-select]')
        .click();
      await button('gallery.videoReview.originalAudioRange').click();
      await expect(plane).toHaveAttribute('data-active-tool-lane', 'original');
      await proveToolGroup(
        page,
        label('gallery.videoReview.volume'),
        info.outputPath('volume-group.png')
      );
      await expect(dialog.locator('[data-original-audio-lane]')).toBeInViewport();
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.originalAudioRange"]')
      ).toHaveCount(1);
      await expect(button('gallery.videoReview.originalAudioRange')).toBeDisabled();
      await expect(button('gallery.videoReview.originalAudioRange')).toHaveAttribute(
        'title',
        label('gallery.videoReview.placement_occupied')
      );
      await button('gallery.videoReview.pointerTool').click();
      await expect(
        toolbar.locator('[data-ui="gallery.videoReview.toolGroup"][data-active]')
      ).toHaveCount(0);
      await dialog.locator('[data-ui="gallery.videoReview.ruler"]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('loop-all-lanes.png'), fullPage: false });
      if (variant.locale === 'en' && !('viewport' in variant))
        await proveToolbarBoundary(page, (name) => info.outputPath(name));
      // Zoomed and horizontally scrolled ruler preserves source coordinates.
      const zoom = dialog.getByRole('slider', {
        name: label('videoEditor.timeline.zoom'),
        exact: true,
      });
      await zoom.fill('50');
      await zoom.dispatchEvent('input');
      const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
      await viewport.evaluate((node) => {
        node.scrollLeft = node.scrollWidth / 2;
      });
      const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      const rect = (await ruler.boundingBox())!;
      const view = (await viewport.boundingBox())!;
      const duration = Number(await ruler.getAttribute('aria-valuemax'));
      const x = view.x + view.width * 0.7;
      const from = ((x - rect.x) / rect.width) * duration;
      await page.mouse.move(x, rect.y + 15);
      await page.mouse.down();
      await page.mouse.move(x + 35, rect.y + 15);
      await page.mouse.up();
      await expect.poll(() => video.evaluate((node) => node.currentTime)).toBeCloseTo(from, 1);
      await button('gallery.videoReview.fit').click();
      await button('gallery.videoReview.clearPlaybackRange').click();
      // Existing source-lane drawing still creates an edit.
      await dialog
        .locator('[data-review-header-track="source"] [data-review-track-select]')
        .click();
      await button('gallery.videoReview.speedMode').click();
      await expect(plane).toHaveAttribute('data-active-tool-lane', 'source');
      await proveToolGroup(
        page,
        label('gallery.videoReview.speedRate'),
        info.outputPath('speed-group.png')
      );
      if (variant.locale === 'en' && !('viewport' in variant))
        await proveToolbarBoundary(page, (name) => info.outputPath(`speed-${name}`));
      await source.hover({ position: { x: 10, y: 40 } });
      await expect(plane).toHaveCSS('cursor', /^url\("data:image\/svg\+xml,.*"\) 4 16, cell$/u);
      await source.scrollIntoViewIfNeeded();
      const sourceRect = (await source.boundingBox())!;
      // The sticky ruler can cover the upper part of a scrolled source row.
      const sourceY = sourceRect.y + sourceRect.height - 8;
      await page.mouse.move(sourceRect.x + sourceRect.width * 0.65, sourceY);
      await page.mouse.down();
      await page.mouse.move(sourceRect.x + sourceRect.width * 0.8, sourceY, { steps: 5 });
      await page.mouse.up();
      await expect(dialog.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(2);
      await rulerDrag(page, 11, 11.5);
      await button('gallery.videoReview.cutMode').click();
      await expect(dialog.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(3);
      await expect(summary).toHaveCount(0);
      await rulerDrag(page, 10.8, 11.7);
      for (const [track, key] of [
        ['source', 'cutMode'],
        ['source', 'speedMode'],
        ['zoom', 'focusRangeTool'],
        ['originalAudio', 'originalAudioRange'],
      ] as const) {
        await dialog
          .locator(`[data-review-header-track="${track}"] [data-review-track-select]`)
          .click();
        await expect(button(`gallery.videoReview.${key}`)).toBeDisabled();
        await expect(button(`gallery.videoReview.${key}`)).toHaveAttribute(
          'title',
          label('gallery.videoReview.placement_cut')
        );
      }
      await rulerDrag(page, 1, 4);
      await page.screenshot({ path: info.outputPath('loop-with-speed.png'), fullPage: false });
      await dialog
        .getByRole('button', { name: label('common.actions.close'), exact: true })
        .click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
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
    const video = dialog.locator('video').first();
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    await expect.poll(() => video.evaluate((node) => node.readyState)).toBeGreaterThan(1);
    const speed = button('gallery.videoReview.speedMode');
    await speed.click();
    await expect(speed).toBeFocused();
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', false);
    await expect(speed).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', true);
    const rate = button('gallery.videoReview.speedRate');
    await rate.focus();
    await page.keyboard.down('Space');
    await expect(video).toHaveJSProperty('paused', false);
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await expect(video).toHaveJSProperty('paused', false);
    await expect(rate).toBeFocused();
    await expect(rate).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', true);
    await rate.press('Enter');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Space');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(video).toHaveJSProperty('paused', true);
    const zoom = dialog.getByRole('slider', {
      name: label('videoEditor.timeline.zoom'),
      exact: true,
    });
    const value = await zoom.inputValue();
    await zoom.focus();
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', false);
    await expect(zoom).toHaveValue(value);
    await page.keyboard.press('Space');
    await expect(video).toHaveJSProperty('paused', true);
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
    await help.getByRole('button').press('Space');
    await expect(help).toHaveCount(0);
    await expect(more).toBeFocused();
    await expect(video).toHaveJSProperty('paused', true);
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
      await expect(video).toHaveJSProperty('paused', false);
      await page.keyboard.press('Space');
      await expect(video).toHaveJSProperty('paused', true);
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
