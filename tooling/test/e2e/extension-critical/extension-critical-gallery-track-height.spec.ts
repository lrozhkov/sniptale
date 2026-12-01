import { expect, test, type Page, type Locator, type TestInfo } from '@playwright/test';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import { addReviewFocus, seedReviewVideo } from '../support/quick-editor-media-fixture';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';

for (const [width, height, theme] of [
  [1280, 560, 'light'],
  [1280, 720, 'dark'],
  [1920, 900, 'light'],
] as const) {
  test(`pinned timeline surfaces cover scrolling rows at ${width}x${height} ${theme}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': 'en',
          'sniptale-theme-preference': theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      await dialog
        .getByRole('button', {
          name: translate('gallery.videoReview.advancedEditing', 'en'),
          exact: true,
        })
        .click();
      const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
      const pinned = viewport.locator('[data-review-track="source"][data-review-track-pinned]');
      const keyboard = viewport.locator('[data-review-track="keyboard"]');
      const list = dialog.locator('[data-ui="gallery.videoReview.trackListViewport"]');
      await expect(pinned).toBeVisible();
      const beforeTop = (await pinned.boundingBox())!.y;
      const bounds = (await viewport.boundingBox())!;
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height - 10);
      await page.mouse.wheel(0, 38);
      await expect.poll(() => viewport.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
      await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
      const pinnedBox = (await pinned.boundingBox())!;
      const keyboardBox = (await keyboard.boundingBox())!;
      expect(Math.abs(pinnedBox.y - beforeTop)).toBeLessThanOrEqual(1);
      expect(keyboardBox.y).toBeLessThan(pinnedBox.y + pinnedBox.height);
      expect(keyboardBox.y + keyboardBox.height).toBeGreaterThan(pinnedBox.y);

      const backgroundAlpha = (locator: Locator, pseudoElement?: '::before') =>
        locator.evaluate((node, pseudo) => {
          const canvas = document.createElement('canvas');
          const graphics = canvas.getContext('2d', { willReadFrequently: true })!;
          graphics.fillStyle = getComputedStyle(node, pseudo).backgroundColor;
          graphics.fillRect(0, 0, 1, 1);
          return graphics.getImageData(0, 0, 1, 1).data[3];
        }, pseudoElement);
      await page.screenshot({ path: info.outputPath('pinned-track-scroll.png'), fullPage: false });
      expect(await backgroundAlpha(pinned)).toBe(255);
      expect(await backgroundAlpha(pinned, '::before')).toBe(255);
      expect(await backgroundAlpha(list.locator('[data-review-track-group="pinned"]'))).toBe(255);
      expect(await backgroundAlpha(list.locator(':scope > div').first())).toBe(255);
      expect(
        await backgroundAlpha(viewport.locator('[data-ui="gallery.videoReview.rulerRow"]'))
      ).toBe(255);
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const viewport of [
  { width: 1280, height: 560 },
  { width: 1920, height: 900 },
]) {
  test(`quick editor track settings finish saving and preserve lane spacing (${viewport.width})`, async ({
    page,
  }, info) => {
    page.setDefaultTimeout(15000);
    await page.setViewportSize(viewport);
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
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
      const dialog = page.locator('dialog');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      await button('gallery.videoReview.advancedEditing').click();
      await button('gallery.videoReview.trackSettings').click();
      const toggles = dialog.locator('[data-review-header-track] [role="switch"]');
      await expect
        .poll(() =>
          dialog.locator('[data-ui="autosave-control"] > button').getAttribute('aria-label')
        )
        .toContain(label('common.states.saved'));
      expect(await toggles.count()).toBeGreaterThan(4);
      for (const toggle of await toggles.all()) {
        const trackId = await toggle.evaluate((node) =>
          node.closest('[data-review-header-track]')?.getAttribute('data-review-header-track')
        );
        if (trackId === 'source') {
          await expect(toggle).toBeDisabled();
          await expect(toggle).toBeChecked();
          continue;
        }
        if (
          (await toggle.getAttribute('aria-label'))?.includes(label('gallery.videoReview.webcam'))
        )
          continue;
        await expect(toggle).toBeEnabled();
        const name = await toggle.getAttribute('aria-label');
        await test.step(`toggle ${name}`, async () => {
          const checked = await toggle.isChecked();
          await toggle.click();
          await expect(toggle).toBeChecked({ checked: !checked });
          await expect(toggle).toBeEnabled();
          const track = await toggle.evaluate((node) =>
            node.closest('[data-review-header-track]')?.getAttribute('data-review-header-track')
          );
          const row = dialog.locator(`[data-review-track="${track}"]`);
          if (checked) {
            await expect(row).toHaveAttribute('data-review-track-muted', 'true');
            expect(
              await row
                .locator('[data-review-track-content]')
                .evaluate((node) => getComputedStyle(node, '::after').backgroundImage)
            ).toContain('repeating-linear-gradient');
          }
          const tool =
            track === 'zoom'
              ? 'gallery.videoReview.focusRangeTool'
              : track === 'annotationEffects'
                ? 'gallery.videoReview.annotationEffectsAdd'
                : track === 'originalAudio'
                  ? 'gallery.videoReview.originalAudioRange'
                  : null;
          if (tool && checked) await expect(button(tool)).toHaveCount(0);
          await expect
            .poll(() =>
              dialog.locator('[data-ui="autosave-control"] > button').getAttribute('aria-label')
            )
            .toContain(label('common.states.saved'));
          await toggle.click();
          await expect(toggle).toBeChecked({ checked });
          await expect(toggle).toBeEnabled();
        });
      }
      const focusHeader = dialog.locator('[data-review-header-track="zoom"]');
      const sourceHeader = dialog.locator('[data-review-header-track="source"]');
      await focusHeader.locator('[data-review-track-select]').click();
      await expect(focusHeader).toHaveAttribute('data-review-header-selected', 'true');
      await expect(sourceHeader).toHaveAttribute('data-review-header-selected', 'false');
      const selectedColor = await focusHeader.evaluate(
        (node) => getComputedStyle(node).backgroundColor
      );
      const idleColor = await sourceHeader.evaluate(
        (node) => getComputedStyle(node).backgroundColor
      );
      expect(selectedColor).not.toBe(idleColor);
      expect(await focusHeader.evaluate((node) => getComputedStyle(node).boxShadow)).toBe('none');
      await expect(focusHeader.locator('[data-review-track-select]')).toHaveCSS(
        'background-color',
        'rgba(0, 0, 0, 0)'
      );
      await page.screenshot({ path: info.outputPath('track-settings-saved.png'), fullPage: false });
      await dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]').evaluate((node) => {
        node.scrollTop = 0;
      });
      await expect
        .poll(() =>
          dialog
            .locator('[data-ui="gallery.videoReview.trackListViewport"]')
            .evaluate((node) => node.scrollTop)
        )
        .toBe(0);
      const gaps = await dialog
        .locator('[data-review-track] > [data-review-track-content]')
        .evaluateAll((nodes) => {
          const rects = nodes
            .map((node) => (node.firstElementChild ?? node).getBoundingClientRect())
            .filter((rect) => rect.height > 0);
          return rects.slice(1).map((rect, index) => rect.top - rects[index]!.bottom);
        });
      expect(gaps.length).toBeGreaterThan(4);
      for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(4);
      const alignment = await dialog.locator('[data-review-track]').evaluateAll((rows) =>
        rows.map((row) => {
          const track = row.getAttribute('data-review-track');
          const header = document.querySelector(`[data-review-header-track="${track}"]`);
          return header
            ? Math.abs(
                header.getBoundingClientRect().top -
                  (
                    row.querySelector('[data-ui="gallery.videoReview.sourceLane"]') ?? row
                  ).getBoundingClientRect().top
              )
            : Infinity;
        })
      );
      for (const delta of alignment) expect(delta).toBeLessThanOrEqual(1);
      await verifySourceHeaderPaint(page, dialog, info);
      await button('gallery.videoReview.trackSettings').click();
      for (let i = 0; i < 2; i++) {
        await returnToBasicMode(page, dialog, label);
        await button('gallery.videoReview.advancedEditing').click();
      }
      await button('gallery.videoReview.trackSettings').click();
      const focusToggle = dialog.locator('[data-review-header-track="zoom"] [role="switch"]');
      await dialog.locator('[data-review-header-track="zoom"] [data-review-track-select]').click();
      const zoomTool = button('gallery.videoReview.zoomRegionLabel');
      await zoomTool.click();
      await expect(dialog.locator('[data-zoom-edge="start"]')).toHaveCount(1);
      await focusToggle.click();
      await expect(focusToggle).not.toBeChecked();
      await expect(zoomTool).toHaveCount(0);
      for (const toggle of await toggles.all()) {
        const trackId = await toggle.evaluate((node) =>
          node.closest('[data-review-header-track]')?.getAttribute('data-review-header-track')
        );
        if (trackId === 'source') {
          await expect(toggle).toBeDisabled();
          await expect(toggle).toBeChecked();
          continue;
        }
        if (trackId === 'webcam') {
          await expect(toggle).toBeDisabled();
          continue;
        }
        if (await toggle.isChecked()) {
          await expect(toggle).toBeEnabled();
          await toggle.click();
          await expect(toggle).not.toBeChecked();
        }
      }
      await expect(button('gallery.videoReview.annotationEffectsAdd')).toHaveCount(0);
      await expect(button('gallery.videoReview.originalAudioRange')).toHaveCount(0);
      await expect(button('gallery.videoReview.cutMode')).toBeVisible();
      await expect(button('gallery.videoReview.speedMode')).toBeVisible();
      await dialog.locator('[data-review-track="annotationEffects"]').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('disabled-tracks.png'), fullPage: false });
      await expect
        .poll(() =>
          dialog.locator('[data-ui="autosave-control"] > button').getAttribute('aria-label')
        )
        .toContain(label('common.states.saved'));
      await page.reload();
      // The editor URL resumes this same source project after reload.
      await expect(dialog).toBeVisible();
      await button('gallery.videoReview.trackSettings').click();
      await expect(focusToggle).not.toBeChecked();
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

for (const variant of [
  { locale: 'en', theme: 'light' },
  { locale: 'ru', theme: 'dark' },
  { locale: 'en', theme: 'light', viewport: { width: 1200, height: 560 } },
] as const) {
  test(`quick editor compact track geometry (${variant.locale}${'viewport' in variant ? ', narrow' : ''})`, async ({
    page,
  }, info) => {
    if ('viewport' in variant) await page.setViewportSize(variant.viewport);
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
        dialog.getByRole('button', { name: label(key), exact: true });
      const source = dialog.locator('[data-ui="gallery.videoReview.sourceLane"]');
      const focus = dialog.locator('[data-ui="gallery.videoReview.zoomLane"]');
      await button('gallery.videoReview.advancedEditing').click();
      const density = dialog
        .locator('[data-ui="gallery.videoReview.trackControls"]')
        .getByRole('button', {
          name: label('gallery.videoReview.compactTrackHeight'),
          exact: true,
        });
      await expect(
        dialog.getByRole('button', {
          name: label('gallery.videoReview.compactTrackHeight'),
          exact: true,
        })
      ).toHaveCount(1);
      await expect(source).toHaveCSS('height', '48px');
      await density.click();
      await expect(source).toHaveCSS('height', '32px');
      await expect(density).toHaveAttribute('aria-pressed', 'true');
      await button('gallery.videoReview.speedMode').click();
      await source.scrollIntoViewIfNeeded();
      const sourceRect = (await source.boundingBox())!;
      await page.mouse.move(sourceRect.x + sourceRect.width * 0.2, sourceRect.y + 16);
      await page.mouse.down();
      await page.mouse.move(sourceRect.x + sourceRect.width * 0.4, sourceRect.y + 16, { steps: 4 });
      await page.mouse.up();
      await expect(source.locator('[data-ui="gallery.videoReview.editBlock"]')).toBeVisible();
      await page.screenshot({
        path: info.outputPath('compact-source-selection.png'),
        fullPage: false,
      });
      await button('gallery.videoReview.undo').click();
      await expect(source.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(0);
      const seek = async (time: number) => {
        const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
        await ruler.scrollIntoViewIfNeeded();
        const rect = (await ruler.boundingBox())!;
        const duration = Number(
          await dialog
            .locator('[data-ui="gallery.videoReview.timePlane"]')
            .getAttribute('aria-valuemax')
        );
        await page.mouse.click(rect.x + (rect.width * time) / duration, rect.y + 12);
      };
      await density.click();
      await seek(0.5);
      await addReviewFocus(page, variant.locale);
      await seek(6);
      await addReviewFocus(page, variant.locale);
      await focus.locator('[role="button"][aria-pressed]').first().click();
      const link = focus.locator('[data-ui="gallery.videoReview.zoomLink"]');
      await expect(link).toHaveCount(1);
      await link.click();
      await expect(link).toHaveAttribute('data-connected', 'true');
      await seek(6);
      await addReviewFocus(page, variant.locale, 'border');
      const blocks = focus.locator('[role="button"]');
      await expect(blocks).toHaveCount(3);
      await expect(focus).toHaveCSS('height', '72px');
      await expect(blocks.last()).toHaveCSS('height', '32px');
      await page.screenshot({ path: info.outputPath('normal-focus-height.png'), fullPage: false });
      const leftBefore = await blocks
        .last()
        .evaluate((node) => ({ left: node.style.left, width: node.style.width }));
      await density.click();
      await expect(focus).toHaveCSS('height', '56px');
      await expect(blocks.last()).toHaveCSS('height', '24px');
      expect(
        await blocks.last().evaluate((node) => ({ left: node.style.left, width: node.style.width }))
      ).toEqual(leftBefore);
      await expect(blocks.last()).toHaveAttribute('aria-pressed', 'true');
      await blocks.first().click();
      await expect(link).toHaveAttribute('data-connected', 'true');
      await expect(link).toHaveCSS('height', '20px');
      await expect(link).toHaveCSS('top', '4px');
      await density.click();
      await expect(source).toHaveCSS('height', '48px');
      await expect(focus).toHaveCSS('height', '72px');
      await density.click();
      await button('gallery.videoReview.trackSettings').click();
      const visibility = dialog.locator('[data-review-header-track="zoom"] [role="switch"]');
      await visibility.click();
      await button('gallery.videoReview.trackSettings').click();
      await expect(focus).toHaveCount(0);
      await button('gallery.videoReview.trackSettings').click();
      await visibility.click();
      await button('gallery.videoReview.trackSettings').click();
      await expect(focus).toHaveCSS('height', '56px');
      await returnToBasicMode(page, dialog, label);
      await expect(source).toHaveCSS('height', '32px');
      await expect(density).toHaveCount(0);
      await button('gallery.videoReview.advancedEditing').click();
      await expect(focus).toHaveCSS('height', '56px');
      await expect(
        dialog.getByRole('button', {
          name: label('gallery.videoReview.compactTrackHeight'),
          exact: true,
        })
      ).toHaveCount(1);
      await dialog.locator('[data-ui="gallery.videoReview.resizeTimeline"]').press('End');
      const border = blocks.filter({ hasText: label('gallery.videoReview.focusBorder') });
      await border.scrollIntoViewIfNeeded();
      const aggregateId = new URL(page.url()).searchParams.get('mediaId');
      if (!aggregateId) throw new Error('The Gallery workspace is not open');
      const readBorderStart = async () => {
        const workspace = await readNativeReviewWorkspace(page, aggregateId);
        if (!workspace) return undefined;
        const document = replayReviewHistory(
          workspace.history,
          workspace.cursor,
          workspace.source,
          reviewDocumentBaseline(workspace)
        );
        return document.advancedContent.zoom.regions.find((region) => region.border)?.start;
      };
      await expect.poll(readBorderStart).toBeGreaterThan(5);
      const before = (await readBorderStart())!;
      const block = (await border.boundingBox())!;
      await expect
        .poll(() =>
          border.evaluate((node) => {
            const rect = node.getBoundingClientRect();
            return node.contains(
              document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
            );
          })
        )
        .toBe(true);
      await page.mouse.move(block.x + block.width / 2, block.y + block.height / 2);
      await page.mouse.down();
      await page.keyboard.down('Alt');
      await page.mouse.move(block.x + block.width / 2 + 25, block.y + block.height / 2, {
        steps: 4,
      });
      await page.mouse.up();
      await page.keyboard.up('Alt');
      await expect.poll(async () => (await readBorderStart()) ?? before).toBeGreaterThan(before);
      await blocks.first().click();
      await expect(link).toHaveAttribute('data-connected', 'true');
      await expect(link).toHaveAttribute('aria-pressed', 'false');
      await expect(link).toHaveAttribute(
        'aria-label',
        label('gallery.videoReview.zoomLinkSettings')
      );
      const beforeLinkReopen = await readNativeReviewWorkspace(page, aggregateId);
      if (!beforeLinkReopen) throw new Error('The saved Gallery workspace is unavailable');
      const linkInspector = dialog.locator('[data-ui="gallery.videoReview.zoomLinkInspector"]');
      await link.click();
      await expect(linkInspector).toBeVisible();
      await expect(link).toHaveAttribute('data-connected', 'true');
      await expect(link).toHaveAttribute('aria-pressed', 'true');
      for (const key of ['Enter', 'Space'] as const) {
        await blocks.first().click();
        await expect(linkInspector).toHaveCount(0);
        await link.press(key);
        await expect(linkInspector).toBeVisible();
        await expect(link).toHaveAttribute('data-connected', 'true');
        await expect(link).toHaveAttribute('aria-pressed', 'true');
      }
      await dialog.locator('[data-ui="gallery.videoReview.inspectorActionMenuTrigger"]').click();
      await dialog
        .getByRole('menuitem', { name: label('gallery.videoReview.zoomLinkRemove'), exact: true })
        .click();
      await expect(linkInspector).toHaveCount(0);
      await blocks.first().click();
      await expect(link).toHaveAttribute('data-connected', 'false');
      const readCursor = async () => (await readNativeReviewWorkspace(page, aggregateId))?.cursor;
      await expect.poll(readCursor).toBe(beforeLinkReopen.cursor + 1);
      await button('gallery.videoReview.undo').click();
      await blocks.first().click();
      await expect(link).toHaveAttribute('data-connected', 'true');
      await link.click();
      await expect(linkInspector).toBeVisible();
      await expect(link).toHaveAttribute('aria-pressed', 'true');
      await page.screenshot({ path: info.outputPath('compact-track-height.png'), fullPage: false });
      const selectRange = async (start: number, end: number) => {
        const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
        const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
        await ruler.scrollIntoViewIfNeeded();
        const rect = (await ruler.boundingBox())!;
        const duration = Number(await plane.getAttribute('aria-valuemax'));
        await page.mouse.move(rect.x + (rect.width * start) / duration, rect.y + 12);
        await page.mouse.down();
        await page.mouse.move(rect.x + (rect.width * end) / duration, rect.y + 12, { steps: 5 });
        await page.mouse.up();
        await expect(
          dialog.locator('[data-ui="gallery.videoReview.playbackRangeOverlay"]')
        ).toBeVisible();
      };
      await dialog
        .locator('[data-review-header-track="source"] [data-review-track-select]')
        .click();
      await selectRange(5, 9);
      await button('gallery.videoReview.speedMode').click();
      await expect(source.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(1);
      await selectRange(4, 6.5);
      await button('gallery.videoReview.cutMode').click();
      const edits = source.locator('[data-ui="gallery.videoReview.editBlock"]');
      await expect(edits).toHaveCount(2);
      for (const edit of await edits.all()) await expect(edit).toHaveCSS('height', '24px');
      await expect(source).toHaveCSS('height', '60px');
      await page.screenshot({ path: info.outputPath('compact-overlap.png'), fullPage: false });
      await density.click();
      await expect(source).toHaveCSS('height', '60px');
      for (const edit of await edits.all()) await expect(edit).toHaveCSS('height', '24px');
      await expect(focus).toHaveCSS('height', '72px');
      for (const control of [density]) {
        const fit = await control.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          const parent = node
            .closest('[data-ui="gallery.videoReview.trackControls"]')!
            .getBoundingClientRect();
          return (
            rect.left >= parent.left &&
            rect.right <= parent.right &&
            rect.top >= parent.top &&
            rect.bottom <= parent.bottom
          );
        });
        expect(fit).toBe(true);
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

async function returnToBasicMode(
  page: Page,
  dialog: Locator,
  label: (key: Parameters<typeof translate>[0]) => string
) {
  await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
  await page
    .getByRole('menuitem', { name: label('gallery.videoReview.returnBasicMode'), exact: true })
    .click();
}

/** The annotation strip is separate from the selected video row in either density. */
async function verifySourceHeaderPaint(page: Page, dialog: Locator, info: TestInfo) {
  const header = dialog.locator('[data-review-header-track="source"]');
  const lane = dialog.locator('[data-ui="gallery.videoReview.sourceLane"]');
  const select = header.locator('[data-review-track-select]');
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', {
      name: translate(key, 'en'),
      exact: true,
    });
  const aligned = async () => {
    const strip = (await lane.boundingBox())!;
    const box = (await header.boundingBox())!;
    expect(Math.abs(box.y - strip.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(box.height - strip.height)).toBeLessThanOrEqual(0.5);
    const right = await dialog
      .locator('[data-ui="gallery.videoReview.trackListViewport"]')
      .evaluate((node) => node.getBoundingClientRect().x + node.clientLeft + node.clientWidth);
    expect(Math.abs(box.x + box.width - right)).toBeLessThanOrEqual(0.5);
  };
  const paint = async () => {
    await expect(header).toHaveAttribute('data-review-header-selected', 'true');
    const fill = await header.evaluate((node) => getComputedStyle(node).backgroundColor);
    for (const target of [select.locator('svg'), select.locator('[data-track-label]')]) {
      await target.hover();
      await expect(header).toHaveCSS('background-color', fill);
      await expect(select).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    const pressedPin = header.locator('.review-track-pin[aria-pressed="true"]');
    for (const pin of await pressedPin.all()) {
      await expect(pin).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    const ordinaryButtons = header.locator('button:not(.review-track-pin[aria-pressed="true"])');
    for (const button of await ordinaryButtons.all()) {
      await expect(button).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    await page.mouse.move(0, 0);
  };
  await select.click();
  await aligned();
  await paint();
  await header.locator('.review-track-pin').focus();
  await page.keyboard.press('Tab');
  await expect(select).toBeFocused();
  await expect(select).toHaveCSS('outline-width', '1px');
  await expect(select).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await button('gallery.videoReview.trackSettings').click();
  await aligned();
  await paint();
  await page.screenshot({ path: info.outputPath('whole-source-selection.png'), fullPage: false });
  await button('gallery.videoReview.trackSettings').click();
  await button('gallery.videoReview.comments').click();
  await dialog.locator('[data-ui="gallery.videoReview.feedAddComment"]').click();
  await dialog
    .getByRole('textbox', { name: translate('gallery.videoReview.commentText', 'en'), exact: true })
    .fill('Header alignment note');
  await button('gallery.videoReview.save').click();
  await expect(lane).toHaveCSS('margin-top', '24px');
  await select.click();
  await aligned();
  await paint();
  await page.screenshot({
    path: info.outputPath('source-selection-with-note.png'),
    fullPage: false,
  });
  await button('gallery.videoReview.compactTrackHeight').click();
  await aligned();
  await paint();
  await button('gallery.videoReview.compactTrackHeight').click();
  await aligned();
}

for (const [width, height, theme] of [
  [1280, 560, 'light'],
  [1280, 720, 'dark'],
  [1920, 900, 'light'],
] as const) {
  test(`annotation visibility keeps timeline observation stable at ${width}x${height} ${theme}`, async ({
    page,
  }, info) => {
    await page.addInitScript(() => {
      const observe = ResizeObserver.prototype.observe;
      const disconnect = ResizeObserver.prototype.disconnect;
      const tracked = new WeakSet<ResizeObserver>();
      let disconnects = 0;
      let observingLayout = false;
      ResizeObserver.prototype.observe = function (target, options) {
        if (target.getAttribute('data-ui') === 'gallery.videoReview.timelinePanes') {
          observingLayout = true;
          tracked.add(this);
        }
        return observe.call(this, target, options);
      };
      ResizeObserver.prototype.disconnect = function () {
        if (tracked.has(this)) disconnects++;
        return disconnect.call(this);
      };
      Reflect.set(window, 'readPaneObservation', () => ({ disconnects, observingLayout }));
    });
    await page.setViewportSize({ width, height });
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': 'en',
          'sniptale-theme-preference': theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      await dialog
        .getByRole('button', {
          name: translate('gallery.videoReview.advancedEditing', 'en'),
          exact: true,
        })
        .click();
      await dialog
        .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
        .click();
      const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      await ruler.scrollIntoViewIfNeeded();
      const bounds = (await ruler.boundingBox())!;
      await page.mouse.move(bounds.x + bounds.width / 12, bounds.y + 15);
      await page.mouse.down();
      await page.mouse.move(bounds.x + (bounds.width * 11) / 12, bounds.y + 15, { steps: 8 });
      await page.mouse.up();
      await dialog
        .getByRole('button', {
          name: translate('gallery.videoReview.annotationEffectsAdd', 'en'),
          exact: true,
        })
        .click();
      await dialog
        .locator('[data-ui="gallery.videoReview.presetDrawer"]')
        .getByRole('button', { name: 'Title', exact: true })
        .dblclick();
      await expect(dialog.locator('[data-annotation-effect-id]')).toHaveCount(1);
      const toggle = dialog.locator(
        '[data-review-header-track="annotationEffects"] [data-track-controls] button[aria-pressed]'
      );
      await expect(toggle).toBeEnabled();
      await toggle.scrollIntoViewIfNeeded();
      const settledCount = () =>
        page.evaluate(async () => {
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          );
          return Reflect.get(window, 'readPaneObservation')() as {
            disconnects: number;
            observingLayout: boolean;
          };
        });
      const row = dialog.locator('[data-review-track="annotationEffects"]');
      const header = dialog.locator('[data-review-header-track="annotationEffects"]');
      const aligned = async () => {
        const bodyBox = (await row.boundingBox())!;
        const headerBox = (await header.boundingBox())!;
        expect(Math.abs(bodyBox.y - headerBox.y)).toBeLessThanOrEqual(1);
        expect(Math.abs(bodyBox.height - headerBox.height)).toBeLessThanOrEqual(1);
      };
      const before = await settledCount();
      expect(before.observingLayout).toBe(true);
      const initial = await toggle.getAttribute('aria-pressed');
      for (const next of [initial === 'true' ? 'false' : 'true', initial!]) {
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-pressed', next);
        expect.soft((await settledCount()).disconnects).toBe(before.disconnects);
        await aligned();
      }
      await dialog
        .getByRole('button', {
          name: translate('gallery.videoReview.trackSettings', 'en'),
          exact: true,
        })
        .click();
      const pin = header.locator('.review-track-pin');
      await pin.click();
      await expect(row).toHaveAttribute('data-review-track-pinned');
      await aligned();
      await pin.click();
      await expect(row).not.toHaveAttribute('data-review-track-pinned');
      await aligned();
      await page.screenshot({
        path: info.outputPath('annotation-visibility.png'),
        fullPage: false,
      });
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
