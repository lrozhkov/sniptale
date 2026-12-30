import { createVideoProjectCursorTrack } from '../../../../apps/extension/src/features/video/project/defaults';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { translate } from '../support/catalog-fixture';
import { syntheticSpeechWav, speechModelResponse } from '../support/voiceover-speech-fixture';
import { startHostServer } from '../support/host-server';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import {
  addReviewFocus,
  seedReviewVideo,
  persistedFocus,
} from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`gallery lens framing matches the shared field layout at ${viewport.name}`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    const locale = viewport.size.width === 1280 ? 'en' : 'ru';
    const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
    const dialog = page.locator('dialog');
    try {
      await page.setViewportSize(viewport.size);
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': locale,
          'sniptale-theme-preference': 'light',
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing') })
        .click();
      await dialog.locator('[data-review-header-track="zoom"] [data-review-track-select]').click();
      const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
      await ruler.scrollIntoViewIfNeeded();
      const rulerBox = (await ruler.boundingBox())!;
      await page.mouse.move(rulerBox.x + 1, rulerBox.y + 15);
      await page.mouse.down();
      await page.mouse.move(rulerBox.x + rulerBox.width / 6, rulerBox.y + 15, { steps: 8 });
      await page.mouse.up();
      await dialog
        .locator('[data-ui="gallery.videoReview.focusTools"]')
        .getByRole('button', {
          name: label('gallery.videoReview.focusLens'),
          exact: true,
        })
        .click();
      const shape = dialog.getByRole('group', {
        name: label('gallery.videoReview.clickLensShape'),
        exact: true,
      });
      await expect(shape.locator('button > svg')).toHaveCount(2);
      const framing = dialog
        .locator('.review-focus-framing')
        .filter({ has: page.locator('.review-lens-shape') });
      const preview = framing.locator('[data-ui="gallery.videoReview.zoomPreview"]');
      await expect(preview).toBeVisible();
      const bounds = (await preview.boundingBox())!;
      const choice = (await shape.boundingBox())!;
      // The preview and fields can stack or occupy independent columns.
      expect(bounds.y + bounds.height <= choice.y || bounds.x + bounds.width <= choice.x).toBe(
        true
      );
      await expect(framing.locator('.review-lens-shape')).toBeVisible();
      const position = framing
        .locator('details > summary')
        .filter({ hasText: label('gallery.videoReview.precisePosition') });
      const field = framing.locator('.sniptale-parameter-name:visible').first();
      const origin = async (node: Locator) => (await node.boundingBox())!.x;
      await expect(position).toBeVisible();
      await expect.poll(() => origin(position.locator('h4'))).toBeCloseTo(await origin(field), 0);
      await position.press('Enter');
      const detail = position.locator('..').locator('.sniptale-parameter-name:visible').first();
      await expect(detail).toBeVisible();
      expect(await origin(detail)).toBeCloseTo(await origin(field), 0);
      await position.press('Enter');
      await shape
        .getByRole('button', {
          name: label('gallery.videoReview.focusLensRounded'),
          exact: true,
        })
        .click();
      const width = dialog.getByRole('textbox', {
        name: label('gallery.videoReview.focusAreaWidth'),
      });
      await expect(width).toBeVisible();
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.clickLensOptics_optical') })
        .click();
      const rim = dialog.getByRole('slider', {
        name: label('gallery.videoReview.clickLensEdgeWidth'),
      });
      await expect(rim).toBeVisible();
      await rim.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('gallery-lens-framing.png'), fullPage: false });

      const resize = dialog.locator('[data-ui="gallery.videoReview.resizeInspector"]');
      const grip = (await resize.boundingBox())!;
      await page.mouse.move(grip.x + grip.width / 2, grip.y + 20);
      await page.mouse.down();
      await page.mouse.move(grip.x - 234, grip.y + 20, { steps: 10 });
      await page.mouse.up();
      await dialog.locator('[data-ui="gallery.videoReview.inspectorPresentation"]').click();
      const allSections = dialog.locator(
        '[data-ui="gallery.videoReview.inspectorSections"][data-presentation="all"]'
      );
      await expect(allSections).toBeVisible();
      await expect
        .poll(() =>
          allSections.evaluate(
            (node) => getComputedStyle(node).gridTemplateColumns.split(' ').length
          )
        )
        .toBe(2);
      const placement = allSections.locator(
        '[data-ui="camera.followTarget"] .sniptale-parameter-row'
      );
      await expect(placement).toHaveAttribute('data-layout', 'inline');
      const target = placement.getByRole('button', {
        name: label('editor.scene.cameraFollowTarget'),
        exact: true,
      });
      const names = [
        label('editor.scene.cameraFollowManual'),
        label('editor.scene.cameraFollowCursor'),
      ];
      if (await target.isVisible()) {
        await expect(target).toHaveText(names[0]!);
        await target.click();
        await expect(page.getByRole('option')).toHaveText(names);
        await page.keyboard.press('Escape');
      } else {
        await expect(placement.getByRole('button')).toHaveText(names);
      }
      const phases = allSections.locator('.review-inspector-phase');
      await expect(phases).toHaveCount(2);
      for (const phase of await phases.all()) {
        for (const key of [
          'gallery.videoReview.focusCurveType',
          'gallery.videoReview.spotlightRevealLabel',
        ] as const) {
          const field = phase.locator('.sniptale-parameter-row').filter({
            has: page
              .getByRole('group', { name: label(key), exact: true })
              .or(page.getByRole('button', { name: label(key), exact: true })),
          });
          await expect(field).toHaveCount(1);
          await expect(field).toHaveAttribute('data-layout', 'inline');
        }
      }
      await page.screenshot({
        path: info.outputPath('gallery-lens-two-columns.png'),
        fullPage: false,
      });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const variant of [
  { locale: 'ru' as const, theme: 'light' as const },
  { locale: 'en' as const, theme: 'dark' as const },
]) {
  test(`quick editor Focus area corners and hover at HD (${variant.locale}/${variant.theme})`, async ({
    page,
  }, testInfo) => {
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    const dialog = page.locator('dialog');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    try {
      await page.setViewportSize({ width: 1280, height: 720 });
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
      await button('gallery.videoReview.advancedEditing').click();
      await addReviewFocus(page, variant.locale);
      const type = dialog.locator('[data-ui="gallery.videoReview.focusType"]');
      await expect(type.getByRole('button')).toHaveCount(4);
      await type
        .getByRole('button', { name: label('gallery.videoReview.focusLens'), exact: true })
        .click();
      await expect
        .poll(async () => (await persistedFocus(page))?.spotlight?.effect)
        .toBe('magnify');
      await expect(
        dialog.getByRole('group', { name: label('gallery.videoReview.clickLensOptics') })
      ).toBeVisible();
      await type
        .getByRole('button', { name: label('gallery.videoReview.zoomRegionLabel'), exact: true })
        .click();
      await expect
        .poll(async () => {
          const region = await persistedFocus(page);
          return !!region && !region.spotlight && !region.border;
        })
        .toBe(true);
      const preview = dialog.locator('[data-ui="gallery.videoReview.zoomPreview"]');
      await expect(preview).toHaveAttribute('data-status', 'ready');
      const frame = preview.locator('[data-focus-frame]');
      await expect
        .poll(async () => (await persistedFocus(page))?.transform.scale)
        .toBeGreaterThan(1);
      await page.mouse.move(5, 5);
      await expect(frame).toHaveAttribute('data-controls-visible', 'true');
      const tracks = dialog.locator('[data-ui="gallery.videoReview.trackControls"] button');
      for (const control of await tracks.all()) {
        const before = (await control.boundingBox())!;
        await control.hover();
        await expect(control).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
        const after = (await control.boundingBox())!;
        expect(after).toEqual(before);
      }
      const initial = (await persistedFocus(page))!.transform;
      for (const corner of ['nw', 'ne', 'sw', 'se']) {
        const before = (await persistedFocus(page))!.transform;
        await frame.hover();
        const grip = frame.locator(`[data-resize="${corner}"]`);
        await expect(grip).toHaveCSS(
          'cursor',
          corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize'
        );
        await expect(grip).toHaveCSS('opacity', '1');
        const box = (await grip.boundingBox())!;
        const x = box.x + box.width / 2,
          y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(
          x + (corner.endsWith('w') ? 8 : -8),
          y + (corner.startsWith('n') ? 5 : -5),
          { steps: 5 }
        );
        await page.mouse.up();
        await expect
          .poll(async () => (await persistedFocus(page))?.transform.scale)
          .toBeGreaterThan(before.scale);
        await button('gallery.videoReview.undo').click();
        await expect
          .poll(async () => (await persistedFocus(page))?.transform.scale)
          .toBeCloseTo(before.scale);
      }
      await frame.hover();
      const grip = frame.locator('[data-resize="se"]');
      const box = (await grip.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(5, 5);
      await expect(frame).toHaveAttribute('data-controls-visible', 'true');
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect(frame).toHaveAttribute('data-controls-visible', 'true');
      await expect(grip).toHaveCSS('opacity', '1');
      await expect.poll(async () => (await persistedFocus(page))?.transform).toEqual(initial);
      const canvas = preview.locator('canvas');
      await button('gallery.videoReview.zoomPreviewResult').click();
      await expect(frame).toHaveCount(0);
      await button('gallery.videoReview.zoomPreviewArea').click();
      await canvas.focus();
      await page.keyboard.press('ArrowRight');
      await expect(frame.locator('[data-resize="nw"]')).toHaveCSS('opacity', '1');
      await button('gallery.videoReview.undo').click();
      await type
        .getByRole('button', { name: label('gallery.videoReview.focusSpotlight'), exact: true })
        .click();
      await expect
        .poll(async () => (await persistedFocus(page))?.spotlight?.area.width)
        .toBeCloseTo(0.5);
      await expect(frame).toHaveAttribute('role', 'group');
      await expect(frame.locator('[data-resize]')).toHaveCount(4);
      await frame.hover();
      const nw = frame.locator('[data-resize="nw"]');
      const spotBox = (await nw.boundingBox())!;
      await page.mouse.move(spotBox.x + spotBox.width / 2, spotBox.y + spotBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(spotBox.x - 8, spotBox.y - 5, { steps: 5 });
      await page.mouse.up();
      await expect
        .poll(async () => (await persistedFocus(page))?.spotlight?.area.width)
        .toBeGreaterThan(0.5);
      const saved = (await persistedFocus(page))!.spotlight;
      await page.mouse.move(5, 5);
      await expect(frame).toHaveAttribute('data-controls-visible', 'true');
      await expect(nw).toHaveCSS('opacity', '1');
      await frame.hover();
      await expect(nw).toHaveCSS('opacity', '1');
      await page.screenshot({
        path: testInfo.outputPath(`focus-frame-${variant.locale}-${variant.theme}.png`),
      });
      await button('common.actions.close').click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await dialog
        .locator('[data-ui="gallery.videoReview.zoomLane"] [role="button"]')
        .first()
        .click();
      await expect(
        type.getByRole('button', { name: label('gallery.videoReview.focusSpotlight'), exact: true })
      ).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(async () => (await persistedFocus(page))?.spotlight).toEqual(saved);
      await button('gallery.videoReview.undo').click();
      await expect
        .poll(async () => (await persistedFocus(page))?.spotlight?.area.width)
        .toBeCloseTo(0.5);
      await dialog
        .locator('summary')
        .filter({ hasText: label('gallery.videoReview.preciseArea') })
        .click();
      for (const key of ['focusAreaWidth', 'focusAreaHeight'] as const) {
        const input = dialog.getByRole('textbox', {
          name: label(`gallery.videoReview.${key}`),
          exact: true,
        });
        await input.fill('1');
        await input.press('Enter');
      }
      await expect
        .poll(async () => (await persistedFocus(page))?.spotlight?.area.width)
        .toBeCloseTo(0.01);
      await frame.hover();
      const grips = await frame.locator('[data-resize]').evaluateAll((nodes) =>
        nodes.map((node) => {
          const bounds = node.getBoundingClientRect();
          return {
            corner: node.getAttribute('data-resize'),
            left: bounds.left,
            right: bounds.right,
            top: bounds.top,
            bottom: bounds.bottom,
          };
        })
      );
      const nwBounds = grips.find((item) => item.corner === 'nw')!;
      const neBounds = grips.find((item) => item.corner === 'ne')!;
      const swBounds = grips.find((item) => item.corner === 'sw')!;
      expect(nwBounds.right).toBeLessThanOrEqual(neBounds.left + 0.1);
      expect(nwBounds.bottom).toBeLessThanOrEqual(swBounds.top + 0.1);
      await button('common.actions.close').click();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const variant of [
  { locale: 'ru' as const, theme: 'light' as const },
  { locale: 'en' as const, theme: 'dark' as const },
]) {
  test(`selected element Actions menu (${variant.locale}/${variant.theme})`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    const dialog = page.locator('dialog');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.advancedEditing').click();
      await addReviewFocus(page, variant.locale);
      const trigger = dialog.locator('[data-ui="gallery.videoReview.inspectorActionMenuTrigger"]');
      const actions = dialog.locator('[data-ui="gallery.videoReview.inspectorActionMenu"]');
      const item = (key: Parameters<typeof translate>[0]) =>
        actions.getByRole('menuitem', { name: label(key), exact: true });
      await expect(trigger).toHaveAccessibleName(label('gallery.videoReview.actionActions'));
      await trigger.press('ArrowDown');
      const duplicate = item('gallery.videoReview.focusDuplicate');
      await expect(duplicate).toBeEnabled();
      await expect(duplicate).toHaveAttribute('aria-keyshortcuts', /\+D/);
      const remove = item('gallery.videoReview.zoomDelete');
      await expect(remove).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(actions).toBeHidden();
      await expect(trigger).toBeFocused();
      for (const target of [523, 524, 525]) {
        await resizeReviewInspector(page, target);
        await trigger.click();
        await expect(remove).toBeVisible();
        const bounds = (await actions.boundingBox())!;
        const menu = actions.locator('xpath=ancestor::*[@role="menu"][1]');
        await expect(menu).toHaveCSS('width', '248px');
        expect(bounds.width).toBe((await menu.boundingBox())!.width - 10);
        for (const command of await actions.getByRole('menuitem').all()) {
          const box = (await command.boundingBox())!;
          expect(box.height).toBe(28);
          expect(box.width).toBeCloseTo(bounds.width, 0);
          expect(box.x).toBeGreaterThanOrEqual(bounds.x);
          expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width + 0.5);
          await expect(command.locator('svg').first()).toHaveCSS('width', '16px');
        }
        await page.screenshot({ path: info.outputPath(`actions-${target}.png`), fullPage: false });
        await page.keyboard.press('Escape');
      }
      await button('scenario.editor.inspectorShowAll').click();
      await trigger.click();
      await item('gallery.videoReview.zoomResetPosition').click();
      await expect.poll(async () => (await persistedFocus(page))?.transform.scale).toBe(1.5);
      await trigger.click();
      await page.screenshot({ path: info.outputPath('actions-category.png'), fullPage: false });
      await remove.click();
      await expect.poll(async () => await persistedFocus(page)).toBeUndefined();
      await button('gallery.videoReview.undo').click();
      await expect.poll(async () => await persistedFocus(page)).not.toBeUndefined();
      await page.setViewportSize({ width: 1100, height: 560 });
      await page.screenshot({ path: info.outputPath('actions-narrow.png'), fullPage: false });
      await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
      await page
        .getByRole('menuitem', { name: label('common.actions.close'), exact: true })
        .click();
      await expect(dialog).toBeHidden();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

test('voiceover actions retain their menu width', async ({ page }, info) => {
  const host = await startHostServer();
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  const dialog = page.locator('dialog');
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: {
        'sniptale-locale-preference': 'en',
        'sniptale-theme-preference': 'light',
      },
      runtimeResponses: { AI_SETTINGS_QUERY: speechModelResponse },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    await dialog
      .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
      .click();
    const chooser = page.waitForEvent('filechooser');
    const voice = dialog.locator(
      '[data-review-header-track="voiceover"] [data-review-track-select]'
    );
    await voice.click();
    await dialog
      .getByRole('button', { name: label('gallery.videoReview.audioImport'), exact: true })
      .click();
    await page
      .getByRole('button', { name: label('gallery.videoReview.musicUpload'), exact: true })
      .click();
    await (
      await chooser
    ).setFiles({ name: 'nested-voice.wav', mimeType: 'audio/wav', buffer: syntheticSpeechWav(6) });
    const clip = dialog.locator('[data-audio-lane="voiceover"] [data-audio-id]').first();
    await expect(clip).toBeVisible();
    await clip.click();
    const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
    const trigger = inspector.locator('[data-ui="gallery.videoReview.inspectorActionMenuTrigger"]');
    const actions = inspector.locator('[data-ui="gallery.videoReview.inspectorActionMenu"]');
    const remove = actions.getByRole('menuitem', {
      name: label('gallery.videoReview.audioClipDelete'),
      exact: true,
    });
    for (const target of [523, 524, 525]) {
      await resizeReviewInspector(page, target);
      await trigger.click();
      await expect(remove).toBeVisible();
      const menu = actions.locator('xpath=ancestor::*[@role="menu"][1]');
      await expect(menu).toHaveCSS('width', '248px');
      expect((await actions.boundingBox())!.width).toBe((await menu.boundingBox())!.width - 10);
      expect((await remove.boundingBox())!.width).toBeCloseTo(
        (await actions.boundingBox())!.width,
        0
      );
      expect((await remove.boundingBox())!.height).toBe(28);
      await page.screenshot({
        path: info.outputPath(`embedded-actions-${target}.png`),
        fullPage: false,
      });
      if (target !== 525) await page.keyboard.press('Escape');
    }
    await remove.click();
    await expect(clip).toHaveCount(0);
    await dialog
      .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
      .click();
    await expect(dialog.locator('[data-audio-id]')).toBeVisible();
    await expect(clip).toBeVisible();
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

/** Exercise the real inspector divider at its container breakpoint. */
async function resizeReviewInspector(page: Page, target: number) {
  const scroll = page.locator('dialog').locator('.review-inspector-scroll:visible');
  const width = () =>
    scroll.evaluate((node) => {
      const style = getComputedStyle(node);
      return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    });
  const handle = page.locator('dialog').getByRole('separator', { name: /inspector|инспектор/i });
  for (let attempt = 0; attempt < 3 && Math.abs((await width()) - target) > 0.5; attempt++) {
    const current = await width();
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + current - target, box.y + 20, { steps: 4 });
    await page.mouse.up();
  }
  await expect.poll(width).toBe(target);
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`local camera cursor follow persists independently (${viewport.name})`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');
    try {
      await page.setViewportSize(viewport.size);
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': 'ru', 'sniptale-theme-preference': 'light' },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(
        page,
        'review-vp8-opus.webm',
        { width: 160, height: 90, duration: 12 },
        false,
        true
      );
      await page.evaluate(
        async (track) => {
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const open = indexedDB.open('sniptale-db');
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
          });
          try {
            const tx = db.transaction('recording_telemetry', 'readwrite');
            const table = tx.objectStore('recording_telemetry');
            const request = table.getAll();
            await new Promise<void>((resolve, reject) => {
              request.onsuccess = () => table.put({ ...request.result[0], cursorTrack: track });
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error);
            });
          } finally {
            db.close();
          }
        },
        {
          ...createVideoProjectCursorTrack('embedded-fallback'),
          samples: [
            {
              id: 'cursor-start',
              time: 0,
              x: 32,
              y: 36,
              visible: true,
              recordingPoint: { x: 0.2, y: 0.4 },
            },
            {
              id: 'cursor-end',
              time: 12,
              x: 128,
              y: 36,
              visible: true,
              recordingPoint: { x: 0.8, y: 0.4 },
            },
          ],
        }
      );
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('dialog');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await addReviewFocus(page, 'ru');
      const inspector = dialog.locator('[data-ui="gallery.videoReview.zoomInspector"]');
      const focus = async () => {
        const workspaceId = new URL(page.url()).searchParams.get('mediaId');
        if (!workspaceId) return undefined;
        const workspace = await readNativeReviewWorkspace(page, workspaceId);
        const latest = workspace?.history
          .slice(0, workspace.cursor)
          .findLast((operation) => operation.target === 'advancedContent');
        return latest?.target === 'advancedContent' ? latest.after.zoom.regions.at(-1) : undefined;
      };
      const mode = inspector.locator('[data-ui="camera.followTarget"]');
      const follow = mode.getByRole('button', {
        name: label('editor.scene.cameraFollowCursor'),
        exact: true,
      });
      const manual = mode.getByRole('button', {
        name: label('editor.scene.cameraFollowManual'),
        exact: true,
      });
      const preview = inspector.locator('[data-ui="gallery.videoReview.zoomPreview"]');
      const scale = inspector.getByRole('slider', {
        name: label('shared.ui.numericSliderLabel').replace(
          '{field}',
          label('gallery.videoReview.zoomScale')
        ),
        exact: true,
      });
      await expect(preview).toBeVisible();
      await expect(scale).toBeVisible();
      expect((await preview.boundingBox())!.y).toBeLessThan((await scale.boundingBox())!.y);
      expect((await scale.boundingBox())!.y).toBeLessThan((await mode.boundingBox())!.y);
      await expect(mode.getByRole('button')).toHaveText([
        label('editor.scene.cameraFollowManual'),
        label('editor.scene.cameraFollowCursor'),
      ]);
      await expect(follow).toBeEnabled();
      await follow.click();
      await expect.poll(async () => (await focus())?.followCursor).toBe(true);
      await expect(
        inspector
          .locator('summary')
          .filter({ hasText: label('gallery.videoReview.precisePosition') })
      ).toHaveCount(0);
      await expect(scale).toBeEnabled();
      await inspector
        .locator('summary')
        .filter({ hasText: label('videoEditor.sidebar.cameraInherited') })
        .click();
      const policy = inspector.locator('[data-ui="cameraFollow.settings"]');
      await expect(policy).toBeVisible();
      const defaults = policy.getByRole('button', {
        name: label('videoEditor.sidebar.cameraResetPolicy'),
        exact: true,
      });
      await expect(defaults).toBeDisabled();
      await policy
        .locator('summary')
        .filter({ hasText: label('videoEditor.sidebar.framingFineTune') })
        .click();
      const expansion = policy.getByRole('switch', {
        name: label('videoEditor.sidebar.cameraAllowExpansion'),
        exact: true,
      });
      await expansion.click();
      await expect(defaults).toBeEnabled();
      await expect.poll(async () => (await focus())?.cameraFollow).toBeTruthy();
      await defaults.click();
      await expect(defaults).toBeDisabled();
      await mode.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('local-camera-follow.png'), fullPage: false });
      if (viewport.size.width === 1920)
        for (const width of [523, 524, 525]) {
          await resizeReviewInspector(page, width);
          await mode.scrollIntoViewIfNeeded();
          await page.screenshot({
            path: info.outputPath(`local-camera-${width}.png`),
            fullPage: false,
          });
        }
      await page.setViewportSize({ width: 1100, height: 560 });
      await dialog
        .getByRole('slider', { name: label('videoEditor.timeline.zoom'), exact: true })
        .and(dialog.locator('input[max="100"]'))
        .press('End');
      const timelineViewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
      await expect
        .poll(() => timelineViewport.evaluate((node) => node.scrollWidth - node.clientWidth))
        .toBeGreaterThan(100);
      await timelineViewport.evaluate((node) => {
        node.scrollLeft = 100;
      });
      await expect
        .poll(() => timelineViewport.evaluate((node) => node.scrollLeft))
        .toBeGreaterThan(0);
      await mode.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('local-camera-narrow.png'), fullPage: false });
      await page.setViewportSize(viewport.size);
      await mode.scrollIntoViewIfNeeded();
      await manual.click();
      await expect.poll(async () => (await focus())?.followCursor).toBe(false);
      await expect(manual).toHaveAttribute('aria-pressed', 'true');
      await expect(policy).toHaveCount(0);
      await follow.click();
      await expect.poll(async () => (await focus())?.followCursor).toBe(true);
      await page.reload();
      await expect(dialog).toBeVisible();
      await dialog.locator('[data-review-removal-key^="focus:"]').first().click();
      await expect(follow).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(async () => (await focus())?.followCursor).toBe(true);
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
