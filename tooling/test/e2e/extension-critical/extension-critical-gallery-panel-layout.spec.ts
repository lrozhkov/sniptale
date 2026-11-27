import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import {
  addReviewFocus,
  seedReviewVideo,
  seedReviewWebcamBundle,
  seedReviewHistory,
} from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

for (const variant of [
  { locale: 'en', theme: 'light' },
  { locale: 'ru', theme: 'dark' },
  { locale: 'en', theme: 'light', viewport: { width: 1200, height: 560 } },
] as const) {
  test(
    [
      'panel resize preserves transport and Basic docking (',
      String(variant.locale),
      String('viewport' in variant ? ', narrow' : ''),
      ')',
    ].join(''),
    async ({ page }, info) => {
      if ('viewport' in variant) await page.setViewportSize(variant.viewport);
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
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        await seedReviewVideo(page, 'review-vp8-opus.webm', {
          width: 160,
          height: 90,
          duration: 12,
        });
        await page.reload();
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
        const scroll = dialog.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
        const width = dialog.getByRole('separator', {
          name: label('videoEditor.sidebar.resizeInspector'),
        });
        const height = dialog.getByRole('separator', {
          name: label('gallery.videoReview.resizeTimeline'),
        });
        await expect(dialog.getByRole('separator')).toHaveCount(0);
        await button('videoEditor.app.panelFullHeight').click();
        await expect(inspector).toHaveCSS('grid-row-end', 'span 2');
        await button('videoEditor.app.panelRestoreHeight').click();
        await button('gallery.videoReview.advancedEditing').click();
        await expect(width).toBeVisible();
        for (const handle of [width, height]) {
          await handle.hover();
          const feedback = await handle.evaluate((node) => {
            const animation = node.getAnimations()[0]!;
            animation.pause();
            animation.currentTime = 35;
            const early = getComputedStyle(node).cursor;
            animation.currentTime = 70;
            return { early, ready: getComputedStyle(node).cursor };
          });
          expect(feedback.early).toBe('default');
          expect(feedback.ready).toBe(handle === width ? 'col-resize' : 'row-resize');
          await page.mouse.move(1, 1);
          await expect(handle).toHaveCSS('cursor', 'default');
        }
        const seam = (await inspector.boundingBox())!.x;
        const resizeBox = (await width.boundingBox())!;
        expect(Math.abs(resizeBox.x + resizeBox.width / 2 - seam)).toBeLessThanOrEqual(1);
        // The left half remains reachable outside the inspector, not clipped by its scroll owner.
        expect(
          await width.evaluate((node) => {
            const rect = node.getBoundingClientRect();
            return document.elementFromPoint(rect.x + 1, rect.y + 20) === node;
          })
        ).toBe(true);
        await width.focus();
        const time = await dialog
          .locator('[data-ui="gallery.videoReview.timePlane"]')
          .getAttribute('aria-valuenow');
        await width.press('End');
        const preferredWidth = await width.getAttribute('aria-valuenow');
        expect(Number(preferredWidth)).toBeGreaterThan(700);
        await expect(width).toBeFocused();
        await expect(width).toHaveCSS('outline-style', 'solid');
        await height.focus();
        await height.press('End');
        const preferredHeight = await height.getAttribute('aria-valuenow');
        await expect(dialog.locator('[data-ui="gallery.videoReview.timePlane"]')).toHaveAttribute(
          'aria-valuenow',
          time!
        );
        await expect
          .poll(() =>
            dialog
              .locator('video')
              .first()
              .evaluate((node) => node instanceof HTMLVideoElement && node.paused)
          )
          .toBe(true);
        const preview = dialog.locator('main');
        expect((await preview.boundingBox())!.height).toBeGreaterThanOrEqual(219);
        await button('videoEditor.app.panelFullHeight').click();
        await button('gallery.videoReview.advancedEditing').click();
        await expect(dialog.getByRole('separator')).toHaveCount(0);
        expect((await inspector.boundingBox())!.width).toBeCloseTo(320, 0);
        await expect(inspector).toHaveCSS('grid-row-end', 'span 2');
        await button('gallery.videoReview.advancedEditing').click();
        await expect(width).toHaveAttribute('aria-valuenow', preferredWidth!);
        await expect(height).toHaveAttribute('aria-valuenow', preferredHeight!);
        await height.press('Enter');
        await expect(height).not.toHaveAttribute('aria-valuenow', preferredHeight!);
        const natural = Number(await height.getAttribute('aria-valuenow'));
        await height.scrollIntoViewIfNeeded();
        const box = (await height.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2, box.y - 40, { steps: 4 });
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(height).toHaveAttribute('aria-valuenow', String(natural));
        await expect(dialog).toBeVisible();
        await height.press('Home');
        await expect(height).toHaveAttribute('aria-valuenow', '120');
        const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
        expect((await viewport.boundingBox())!.height).toBeGreaterThanOrEqual(24);
        await viewport.evaluate((node) => {
          node.scrollTop = node.scrollHeight;
        });
        await expect.poll(() => viewport.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
        await height.press('End');
        if ('viewport' in variant) {
          await expect
            .poll(() => scroll.evaluate((node) => node.scrollWidth - node.clientWidth))
            .toBeGreaterThan(0);
          await scroll.evaluate((node) => {
            node.scrollLeft = node.scrollWidth;
          });
          await expect(button('common.actions.close')).toBeInViewport();
          await scroll.evaluate((node) => {
            node.scrollLeft = 0;
          });
          await expect(preview).toBeInViewport();
        } else expect(await scroll.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
        await scroll.evaluate((node) => {
          node.scrollLeft = node.scrollWidth;
        });
        await button('gallery.videoReview.scene').click();
        const sections = inspector.locator('[data-ui="gallery.videoReview.inspectorSections"]');
        if ((await sections.getAttribute('data-presentation')) !== 'all')
          await button('scenario.editor.inspectorShowAll').click();
        const sectionIds = await sections
          .locator('.review-inspector-section')
          .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-section')));
        expect(sectionIds).toEqual([
          'canvas',
          'window-header',
          'background',
          'presentation',
          'watermark',
          'captions',
          'audio',
          'cursor-path',
        ]);
        const resizeContent = async (target: typeof sections, size: number) => {
          const current = (await target.boundingBox())!.width;
          const handle = (await width.boundingBox())!;
          await page.mouse.move(handle.x + handle.width / 2, handle.y + 10);
          await page.mouse.down();
          await page.mouse.move(handle.x + handle.width / 2 + current - size, handle.y + 10);
          await page.mouse.up();
          await expect.poll(async () => Math.round((await target.boundingBox())!.width)).toBe(size);
        };
        const tabs = inspector.locator('.review-inspector-navigation > [role="group"]');
        for (const size of [523, 524, 525]) {
          await resizeContent(sections, size);
          const columns = await sections.evaluate(
            (node) => getComputedStyle(node).gridTemplateColumns.split(' ').length
          );
          expect(columns).toBe(size < 524 ? 1 : 2);
          const nav = (await tabs.boundingBox())!;
          const first = (await sections
            .locator('.review-inspector-section')
            .first()
            .boundingBox())!;
          expect(Math.abs(nav.width - first.width)).toBeLessThanOrEqual(1);
          expect(Math.abs(nav.x - first.x)).toBeLessThanOrEqual(1);
        }

        for (const fullHeight of [true, false]) {
          if (!fullHeight) await button('videoEditor.app.panelRestoreHeight').click();
          await button('scenario.editor.inspectorShowSections').click();
          await sections
            .getByRole('button', { name: label('gallery.videoReview.canvas'), exact: true })
            .click();
          const canvas = inspector.locator('[data-section="canvas"] .review-inspector-columns');
          for (const size of [523, 524, 525]) {
            await resizeContent(canvas, size);
            await expect
              .poll(() =>
                canvas.evaluate(
                  (node) => getComputedStyle(node).gridTemplateColumns.split(' ').length
                )
              )
              .toBe(size < 524 ? 1 : 2);
          }
          await button('scenario.editor.inspectorShowAll').click();
          await expect(sections.locator('.review-inspector-section')).toHaveCount(8);
        }
        await width.press('End');
        const sectionNodes = sections.locator('.review-inspector-section');
        const firstBox = (await sectionNodes.first().boundingBox())!;
        const boxes = await sectionNodes.evaluateAll((nodes) =>
          nodes.map((node) => {
            const rect = node.getBoundingClientRect();
            return { x: rect.x, y: rect.y };
          })
        );
        const nextLeft = sectionNodes.nth(
          boxes.findIndex((box, index) => index > 0 && Math.abs(box.x - firstBox.x) < 1)
        );
        const beforeCollapse = (await nextLeft.boundingBox())!.y;
        const disclosure = sectionNodes.first().locator('summary').first();
        await disclosure.click();
        await expect
          .poll(async () => {
            const collapsed = (await sectionNodes.first().boundingBox())!;
            return Math.abs(
              beforeCollapse -
                (await nextLeft.boundingBox())!.y -
                (firstBox.height - collapsed.height)
            );
          })
          .toBeLessThanOrEqual(1);
        await disclosure.click();
        await page.screenshot({ path: info.outputPath('resized-panels.png'), fullPage: false });
        await button('videoEditor.app.panelFullHeight').click();
        await height.press('Home');
        await expect(height).toHaveAttribute('aria-valuenow', '120');
        await height.press('End');
        await expect(height).not.toHaveAttribute('aria-valuenow', '120');
        await addReviewFocus(page);
        const focus = inspector.locator('[data-ui="gallery.videoReview.zoomInspector"]');
        for (const kind of [
          'gallery.videoReview.zoomRegionLabel',
          'gallery.videoReview.focusSpotlight',
          'gallery.videoReview.focusBorder',
        ] as const) {
          await focus
            .locator('[data-ui="gallery.videoReview.focusType"]')
            .getByRole('button', { name: label(kind), exact: true })
            .click();
          await width.press('End');
          const framing = focus.locator('[data-section="framing"]');
          await expect(framing).toBeVisible();
          await expect(
            focus.locator('[data-ui="gallery.videoReview.zoomPreview"]')
          ).toHaveAttribute('data-status', 'ready');
          const previewCanvas = focus.locator('[data-ui="gallery.videoReview.zoomPreview"] canvas');
          await expect(focus.locator('[data-ui="gallery.videoReview.zoomPreview"]')).toHaveCount(1);
          const retainedCanvases = await previewCanvas.elementHandles();
          expect(retainedCanvases.length).toBeGreaterThan(0);
          await width.press('Home');
          await width.press('End');
          await expect(previewCanvas).toHaveCount(retainedCanvases.length);
          for (const canvas of retainedCanvases)
            expect(await canvas.evaluate((node) => node.isConnected)).toBe(true);
          await button('scenario.editor.inspectorShowSections').click();
          await expect(
            focus.locator('[data-section="framing"] .review-inspector-columns').first()
          ).toHaveCSS('display', 'grid');
          await button('scenario.editor.inspectorShowAll').click();
        }
        const interval = focus.locator('[data-ui="gallery.videoReview.interval"]');
        const reset = button('gallery.videoReview.zoomResetPosition');
        const copy = button('gallery.videoReview.focusDuplicate');
        const remove = button('gallery.videoReview.zoomDelete');
        await remove.scrollIntoViewIfNeeded();
        const a = (await reset.boundingBox())!;
        const b = (await remove.boundingBox())!;
        expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1);
        const copied = (await copy.boundingBox())!;
        expect(b.x).toBeCloseTo(a.x, 0);
        expect(copied.x).toBeCloseTo(a.x, 0);
        expect(copied.y - a.y - a.height).toBeCloseTo(8, 0);
        expect(b.y - copied.y - copied.height).toBeCloseTo(12, 0);
        expect((await interval.boundingBox())!.width).toBeCloseTo(a.width, 0);
        await page.screenshot({ path: info.outputPath('wide-actions.png'), fullPage: false });
        await width.press('Home');
        expect((await remove.boundingBox())!.x).toBeCloseTo((await reset.boundingBox())!.x, 0);
        await width.press('End');
        const fullscreen = dialog.locator('[data-ui="gallery.videoReview.fullscreen"]');
        await expect(fullscreen).toHaveCSS('width', '32px');
        await expect(fullscreen).toHaveCSS('height', '32px');
        await expect(fullscreen.locator('svg')).toHaveClass(/lucide-maximize$/);
        const transport = dialog.locator('[data-toolbar-transport]');
        expect(
          await transport.evaluate((node) => node.scrollWidth - node.clientWidth)
        ).toBeLessThanOrEqual(1);
        const clock = transport.locator('.review-playback-clock-value');
        expect(
          await clock.evaluate((node) => {
            const box = node.getBoundingClientRect();
            return node
              .closest('[data-toolbar-transport]')!
              .contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          })
        ).toBe(true);
        await page.screenshot({ path: info.outputPath('wide-focus.png'), fullPage: false });
        await button('gallery.videoReview.scene').click();
        const header = inspector.locator('[data-ui="window-header-settings"]');
        await header
          .getByRole('button', { name: label('windowHeader.browser'), exact: true })
          .click();
        const title = header.getByRole('textbox', {
          name: label('windowHeader.tabTitle'),
          exact: true,
        });
        await title.fill('Panel layout proof');
        const originalViewport = page.viewportSize()!;
        const titleNode = await title.elementHandle();
        await width.press('End');
        await title.focus();
        for (const size of [
          { width: 1536, height: 700 },
          { width: 2560, height: 1280 },
          originalViewport,
        ]) {
          await page.setViewportSize(size);
          await expect(title).toBeFocused();
          await expect(title).toHaveValue('Panel layout proof');
          expect(await titleNode!.evaluate((node) => node.isConnected)).toBe(true);
        }
        await width.press('Home');
        await expect(title).toHaveValue('Panel layout proof');
        await width.press('End');
        await dialog.locator('[data-ui="gallery.videoReview.openExport"]').click();
        const exportGroups = inspector.locator(
          '[data-ui="gallery.videoReview.exportSettings"] fieldset'
        );
        await expect(exportGroups).toHaveCSS('display', 'grid');
        const exportColumns = await exportGroups.locator(':scope > div').evaluateAll((nodes) =>
          nodes.map((node) => ({
            x: node.getBoundingClientRect().x,
            y: node.getBoundingClientRect().y,
            width: node.getBoundingClientRect().width,
          }))
        );
        expect(exportColumns).toHaveLength(2);
        expect(exportColumns[0]!.y).toBeCloseTo(exportColumns[1]!.y, 0);
        expect(exportColumns[1]!.x).toBeGreaterThan(exportColumns[0]!.x + 290);
        const quality = button('gallery.videoReview.exportQuality');
        await quality.click();
        const option = page.getByRole('option', {
          name: label('videoEditor.exportDialog.qualityHigh'),
          exact: true,
        });
        await expect(option).toBeInViewport({ ratio: 1 });
        await option.click();
        await button('videoEditor.app.panelRestoreHeight').click();
        await height.press('End');
        await button('gallery.videoReview.exportVideo').scrollIntoViewIfNeeded();
        await expect(button('gallery.videoReview.exportVideo')).toBeInViewport({ ratio: 1 });
        await expect(inspector.locator('header')).toBeInViewport({ ratio: 1 });
        await quality.scrollIntoViewIfNeeded();
        await quality.click();
        await expect(option).toBeInViewport({ ratio: 1 });
        await page.keyboard.press('Escape');
        await page.screenshot({ path: info.outputPath('bounded-export.png'), fullPage: false });
        await button('gallery.videoReview.recordVoiceover').click();
        const strip = dialog.locator('[data-ui="gallery.videoReview.voiceoverInspector"]');
        await expect(strip).toBeVisible();
        await strip
          .getByRole('button', { name: label('videoEditor.app.recordAudioStart'), exact: true })
          .scrollIntoViewIfNeeded();
        await expect(
          strip.getByRole('button', {
            name: label('videoEditor.app.recordAudioStart'),
            exact: true,
          })
        ).toBeInViewport({ ratio: 1 });
        expect((await preview.boundingBox())!.height).toBeGreaterThanOrEqual(219);
        await strip
          .getByRole('button', { name: label('common.actions.close'), exact: true })
          .click();
        await expect(strip).toHaveCount(0);
        await button('videoEditor.app.panelFullHeight').click();
        await height.press('Home');
        for (const lane of [
          'gallery.videoReview.audioVoiceover',
          'gallery.videoReview.audioMusic',
        ] as const) {
          await height.press('End');
          const track = dialog
            .locator('[data-ui="gallery.videoReview.trackHeader"]')
            .filter({ hasText: label(lane) });
          const chooser = page.waitForEvent('filechooser');
          await track
            .getByRole('button', {
              name: label(
                lane === 'gallery.videoReview.audioMusic'
                  ? 'gallery.videoReview.musicLibrary'
                  : 'gallery.videoReview.audioImport'
              ),
              exact: true,
            })
            .click();
          await page
            .locator('[data-ui="music.library.drawer"]')
            .getByRole('button', { name: label('gallery.videoReview.musicUpload'), exact: true })
            .click();
          await (
            await chooser
          ).setFiles(resolve('tooling/test/e2e/fixtures/review-voice-speech.wav'));
          const laneKey = lane === 'gallery.videoReview.audioMusic' ? 'music' : 'voiceover';
          const clip = dialog.locator(`[data-audio-lane="${laneKey}"]`).getByRole('button');
          await expect(clip).toHaveCount(1);
          await clip.click();
          await height.press('Home');
          const fade = inspector.getByRole('textbox', {
            name: label('gallery.videoReview.audioFadeIn'),
            exact: true,
          });
          await fade.fill('0.2');
          await fade.press('Enter');
          await width.press('Home');
          await width.press('End');
          await expect(fade).toHaveValue('0.2');
          await button('gallery.videoReview.audioClipDelete').scrollIntoViewIfNeeded();
          await expect(button('gallery.videoReview.audioClipDelete')).toBeInViewport({ ratio: 1 });
        }
        await button('gallery.videoReview.comments').click();
        await button('gallery.videoReview.addComment').first().click();
        const note = inspector.locator('textarea');
        await note.fill('A retained note draft');
        await width.press('Home');
        await width.press('End');
        await expect(note).toHaveValue('A retained note draft');
        await button('gallery.videoReview.save').click();
        await expect(inspector.getByText('A retained note draft', { exact: true })).toBeVisible();
        await page.screenshot({ path: info.outputPath('wide-note.png'), fullPage: false });
        await button('videoEditor.app.panelRestoreHeight').click();
        await height.press('End');
        for (const [tool, start, end] of [
          ['gallery.videoReview.speedMode', 1, 2],
          ['gallery.videoReview.cutMode', 3, 4],
          ['gallery.videoReview.originalAudioRange', 5, 6],
        ] as const) {
          await dialog
            .locator(
              `[data-review-header-track="` +
                `${
                  tool === 'gallery.videoReview.originalAudioRange' ? 'originalAudio' : 'source'
                }"] [data-review-track-select]`
            )
            .click();
          if (await button('gallery.videoReview.clearPlaybackRange').count())
            await button('gallery.videoReview.clearPlaybackRange').click();
          await button('gallery.videoReview.pointerTool').click();
          const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
          const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
          const box = (await ruler.boundingBox())!;
          const duration = Number(await plane.getAttribute('aria-valuemax'));
          await page.mouse.move(box.x + (box.width * start) / duration, box.y + 12);
          await page.mouse.down();
          await page.mouse.move(box.x + (box.width * end) / duration, box.y + 12, { steps: 6 });
          await page.mouse.up();
          await button(tool).first().click();
          const rangeStart = inspector.getByRole('textbox', {
            name: label('gallery.videoReview.rangeStart'),
            exact: true,
          });
          if (tool !== 'gallery.videoReview.originalAudioRange') {
            await expect(rangeStart).toHaveValue(String(start));
            await width.press('Home');
            await width.press('End');
            await expect(rangeStart).toHaveValue(String(start));
            await button('gallery.videoReview.deleteSelected').scrollIntoViewIfNeeded();
            await expect(button('gallery.videoReview.deleteSelected')).toBeInViewport({ ratio: 1 });
          } else {
            await expect(
              inspector.getByRole('textbox', {
                name: label('gallery.videoReview.volume'),
                exact: true,
              })
            ).toBeVisible();
          }
          await page.screenshot({
            path: info.outputPath(`selected-${tool.split('.').at(-1)}.png`),
            fullPage: false,
          });
        }
      } finally {
        await new Promise<void>((resolve, reject) =>
          host.server.close((error) => (error ? reject(error) : resolve()))
        );
      }
    }
  );
}

for (const [width, height] of [
  [1280, 560],
  [1920, 900],
] as const) {
  test(`webcam position groups use available inspector width at ${width}x${height}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    const host = await startHostServer();
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'light' },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewWebcamBundle(page);
      await seedReviewHistory(page, true, 12, 0.1);
      await page.reload();
      await page
        .getByRole('button', { name: /: Screen$/u })
        .first()
        .click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      await dialog
        .getByRole('button', {
          name: translate('gallery.videoReview.advancedEditing', 'en'),
          exact: true,
        })
        .click();
      await dialog
        .locator('[data-review-header-track="webcam"] [data-review-track-select]')
        .click();
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      await inspector.getByRole('tab', { name: 'Position', exact: true }).click();
      const groups = inspector
        .getByRole('tabpanel')
        .filter({ visible: true })
        .locator('.review-inspector-columns > :visible');
      await expect(groups).toHaveCount(2);
      const grid = inspector.locator('.review-inspector-columns:visible');
      const geometry = () =>
        groups.evaluateAll(([first, second]) => {
          const firstBox = first!.getBoundingClientRect();
          const secondBox = second!.getBoundingClientRect();
          const scroll = first!.closest('[role="tabpanel"]')!;
          return {
            sideBySide: Math.abs(firstBox.top - secondBox.top) <= 1,
            separated: secondBox.left >= firstBox.right - 1,
            horizontalOverflow: scroll.scrollWidth - scroll.clientWidth,
          };
        });
      const resize = dialog.getByRole('separator', {
        name: translate('videoEditor.sidebar.resizeInspector', 'en'),
      });
      await resize.press('Home');
      await expect.poll(geometry).toMatchObject({ sideBySide: false, horizontalOverflow: 0 });
      await page.screenshot({
        path: info.outputPath('webcam-position-narrow.png'),
        fullPage: false,
      });
      await resize.press('End');
      await expect
        .poll(geometry)
        .toEqual({ sideBySide: true, separated: true, horizontalOverflow: 0 });
      await page.screenshot({ path: info.outputPath('webcam-position-wide.png'), fullPage: false });
      for (const targetWidth of [523, 524, 525]) {
        const handle = (await resize.boundingBox())!;
        const gridWidth = (await grid.boundingBox())!.width;
        const x = handle.x + handle.width / 2;
        const y = handle.y + 80;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + gridWidth - targetWidth, y);
        await page.mouse.up();
        await expect
          .poll(async () => (await grid.boundingBox())!.width)
          .toBeCloseTo(targetWidth, 0);
        await expect
          .poll(geometry)
          .toMatchObject({ sideBySide: targetWidth >= 524, horizontalOverflow: 0 });
      }
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

test('Gallery workspace keeps the inspector accessible below its desktop minimum', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const host = await startHostServer();
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'light' },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const scroll = dialog.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
    const workspace = dialog.locator('[data-ui="gallery.videoReview.workspace"]');
    const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
    const toolbar = dialog.locator('.review-timeline-toolbar');
    for (const [width, height] of [
      [1279, 560],
      [1280, 560],
      [1281, 560],
      [1200, 560],
      [1024, 560],
      [1280, 720],
      [1920, 900],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(async () => (await workspace.boundingBox())!.width)
        .toBeGreaterThanOrEqual(1254);
      const range = await scroll.evaluate((node) => node.scrollWidth - node.clientWidth);
      if (width >= 1280) {
        expect(range).toBe(0);
        await expect(toolbar).toHaveAttribute('data-layout', 'balanced');
        continue;
      }
      expect(range).toBeGreaterThan(0);
      await scroll.evaluate((node) => {
        node.scrollLeft = node.scrollWidth;
      });
      await expect
        .poll(async () => {
          const inspectorBox = (await inspector.boundingBox())!;
          const viewport = (await scroll.boundingBox())!;
          return inspectorBox.x + inspectorBox.width - viewport.x - viewport.width;
        })
        .toBeLessThanOrEqual(1);
    }
    for (const mode of ['basic', 'advanced'] as const) {
      await page.setViewportSize({ width: 1024, height: 560 });
      if (mode === 'advanced') {
        await toolbar
          .getByRole('button', {
            name: translate('gallery.videoReview.advancedEditing', 'en'),
            exact: true,
          })
          .click();
        await expect(
          dialog.getByRole('separator', {
            name: translate('videoEditor.sidebar.resizeInspector', 'en'),
          })
        ).toHaveAttribute('aria-valuemax', '742');
      }
      await scroll.evaluate((node) => {
        node.scrollLeft = node.scrollWidth;
      });
      await inspector.getByRole('tab', { name: 'About project', exact: true }).click();
      await expect(
        inspector.getByRole('tab', { name: 'About project', exact: true })
      ).toHaveAttribute('aria-selected', 'true');
      await page.screenshot({
        path: info.outputPath(`workspace-1024-${mode}.png`),
        fullPage: false,
      });
    }
  } finally {
    host.server.closeAllConnections();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
