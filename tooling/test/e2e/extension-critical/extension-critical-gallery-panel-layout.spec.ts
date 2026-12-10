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

const nativeScrollbarTest = test.extend({
  launchOptions: {
    ignoreDefaultArgs: ['--hide-scrollbars'],
  },
});

for (const variant of [
  { locale: 'en', theme: 'light', viewport: { width: 1280, height: 560 }, narrow: false },
  { locale: 'ru', theme: 'dark', viewport: { width: 1920, height: 900 }, narrow: false },
  { locale: 'en', theme: 'light', viewport: { width: 1200, height: 560 }, narrow: true },
] as const) {
  test(
    [
      'panel resize preserves transport and Basic docking (',
      String(variant.locale),
      variant.narrow ? ', narrow' : '',
      ')',
    ].join(''),
    async ({ page }, info) => {
      await page.setViewportSize(variant.viewport);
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
        await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
        await page
          .getByRole('menuitem', {
            name: label('gallery.videoReview.returnBasicMode'),
            exact: true,
          })
          .click();
        await expect(dialog.getByRole('separator')).toHaveCount(0);
        expect((await inspector.boundingBox())!.width).toBeCloseTo(320, 0);
        await expect(inspector).toHaveCSS('grid-row-end', 'span 2');
        await button('gallery.videoReview.advancedEditing').click();
        await expect(width).toHaveAttribute('aria-valuenow', preferredWidth!);
        await expect(height).toHaveAttribute('aria-valuenow', preferredHeight!);
        const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
        const visibleTracks = () =>
          viewport.evaluate(
            (node) =>
              node.clientHeight -
              (node.querySelector('[data-ui="gallery.videoReview.ruler"]')?.getBoundingClientRect()
                .height ?? 0)
          );
        await height.press('Enter');
        await expect(height).not.toHaveAttribute('aria-valuenow', preferredHeight!);
        await expect.poll(visibleTracks).toBeGreaterThanOrEqual(24);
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
        await expect(height).toHaveAttribute(
          'aria-valuenow',
          (await height.getAttribute('aria-valuemin'))!
        );
        await expect.poll(visibleTracks).toBeGreaterThanOrEqual(24);
        await viewport.evaluate((node) => {
          node.scrollTop = node.scrollHeight;
        });
        await expect.poll(() => viewport.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
        await height.press('End');
        if (variant.narrow) {
          await expect
            .poll(() => scroll.evaluate((node) => node.scrollWidth - node.clientWidth))
            .toBeGreaterThan(0);
          await scroll.evaluate((node) => {
            node.scrollLeft = node.scrollWidth;
          });
          await expect(inspector.locator('header')).toBeInViewport();
          await expect(button('videoEditor.app.panelRestoreHeight')).toBeInViewport();
          await scroll.evaluate((node) => {
            node.scrollLeft = 0;
          });
          await expect(preview).toBeInViewport();
          await expect
            .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
            .toBe(variant.viewport.width);
        } else expect(await scroll.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
        await scroll.evaluate((node) => {
          node.scrollLeft = node.scrollWidth;
        });
        await page.screenshot({ path: info.outputPath('resized-panels.png'), fullPage: false });
        await expect(inspector).toHaveCSS('grid-row-end', 'span 2');
        await height.press('Home');
        await expect(height).toHaveAttribute(
          'aria-valuenow',
          (await height.getAttribute('aria-valuemin'))!
        );
        await height.press('End');
        await expect(height).toHaveAttribute(
          'aria-valuenow',
          (await height.getAttribute('aria-valuemax'))!
        );
        await addReviewFocus(page, variant.locale);
        const focus = inspector.locator('[data-ui="gallery.videoReview.zoomInspector"]');
        await width.press('End');
        const framing = focus.locator('[data-section="framing"]');
        await expect(framing).toBeVisible();
        await expect(focus.locator('[data-ui="gallery.videoReview.zoomPreview"]')).toHaveAttribute(
          'data-status',
          'ready'
        );
        const previewCanvas = focus.locator('[data-ui="gallery.videoReview.zoomPreview"] canvas');
        await expect(focus.locator('[data-ui="gallery.videoReview.zoomPreview"]')).toHaveCount(1);
        const retainedCanvases = await previewCanvas.elementHandles();
        expect(retainedCanvases.length).toBeGreaterThan(0);
        await width.press('Home');
        await width.press('End');
        await expect(previewCanvas).toHaveCount(retainedCanvases.length);
        for (const canvas of retainedCanvases)
          expect(await canvas.evaluate((node) => node.isConnected)).toBe(true);
        const focusSections = focus.locator('[data-ui="gallery.videoReview.inspectorSections"]');
        await expect(focusSections).toHaveAttribute('data-presentation', 'tabs');
        await button('scenario.editor.inspectorShowAll').click();
        await expect(focusSections).toHaveAttribute('data-presentation', 'all');
        await expect(framing).toBeVisible();
        await button('scenario.editor.inspectorShowSections').click();
        await expect(focusSections).toHaveAttribute('data-presentation', 'tabs');
        await expect(framing).toBeVisible();
        const actionMenuTrigger = inspector.locator(
          '[data-ui="gallery.videoReview.inspectorActionMenuTrigger"]'
        );
        const actionMenu = inspector.locator('[data-ui="gallery.videoReview.inspectorActionMenu"]');
        await expect(actionMenuTrigger).toBeVisible();
        await actionMenuTrigger.click();
        await expect(
          actionMenu.getByRole('menuitem', {
            name: label('gallery.videoReview.zoomResetPosition'),
            exact: true,
          })
        ).toBeVisible();
        await expect(
          actionMenu.getByRole('menuitem', {
            name: label('gallery.videoReview.focusDuplicate'),
            exact: true,
          })
        ).toBeVisible();
        await expect(
          actionMenu.getByRole('menuitem', {
            name: label('gallery.videoReview.zoomDelete'),
            exact: true,
          })
        ).toBeVisible();
        await page.keyboard.press('Escape');
        const fullscreen = dialog.locator('[data-ui="gallery.videoReview.fullscreen"]');
        await expect(fullscreen).toHaveCSS('width', '32px');
        await expect(fullscreen).toHaveCSS('height', '32px');
        await expect(fullscreen.locator('svg')).toHaveClass(/lucide-maximize$/);
        const toolbar = dialog.locator('[data-ui="gallery.videoReview.toolbar"]');
        const transport = toolbar.locator('[data-toolbar-transport]');
        expect(
          await transport.evaluate((node) => node.scrollWidth - node.clientWidth)
        ).toBeLessThanOrEqual(1);
        const play = transport.locator('[data-play-toggle]');
        await expect(play).toBeInViewport({ ratio: 1 });
        const clock = transport.locator('.review-playback-clock-value');
        if (await toolbar.getAttribute('data-transport')) {
          await expect(clock).toBeHidden();
          await play.hover();
          await expect(page.getByRole('tooltip')).toContainText(
            /\d+:\d{2}\.\d{2} \/ \d+:\d{2}\.\d{2}/u
          );
        } else {
          await expect(clock).toBeVisible();
          expect(
            await clock.evaluate((node) => {
              const box = node.getBoundingClientRect();
              return node
                .closest('[data-toolbar-transport]')!
                .contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
            })
          ).toBe(true);
        }
        await page.screenshot({ path: info.outputPath('wide-focus.png'), fullPage: false });
        await dialog
          .locator('[data-review-header-track="source"] [data-review-track-select]')
          .click();
        await inspector
          .locator('[data-ui="gallery.videoReview.trackWorkspace"]')
          .getByRole('tablist')
          .first()
          .getByRole('tab', {
            name: label('videoEditor.sidebar.inspectorGroupStyle'),
            exact: true,
          })
          .click();
        await inspector
          .locator('[data-ui="gallery.videoReview.sourceStyleInspector"]')
          .getByRole('tablist')
          .getByRole('tab', {
            name: label('gallery.videoReview.styleHeader'),
            exact: true,
          })
          .click();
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
        expect(await titleNode!.evaluate((node) => node.isConnected)).toBe(true);
        await width.press('End');
        if (variant.narrow) {
          await scroll.evaluate((node) => {
            node.scrollLeft = node.scrollWidth;
          });
        }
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
        await dialog
          .locator('[data-review-header-track="voiceover"] [data-review-track-select]')
          .click();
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
        const back = inspector.locator('[data-ui="gallery.videoReview.inspectorBack"]');
        await expect(back).toBeVisible();
        await back.click();
        await expect(strip).toHaveCount(0);
        await button('videoEditor.app.panelFullHeight').click();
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
          const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
          const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
          const box = (await ruler.boundingBox())!;
          const duration = Number(await plane.getAttribute('aria-valuemax'));
          await page.mouse.move(box.x + (box.width * start) / duration, box.y + 12);
          await page.mouse.down();
          await page.mouse.move(box.x + (box.width * end) / duration, box.y + 12, { steps: 6 });
          await page.mouse.up();
          await button(tool).first().click();
          if (tool !== 'gallery.videoReview.originalAudioRange') {
            const rangeName =
              tool === 'gallery.videoReview.speedMode'
                ? `${label('gallery.videoReview.speedMode')} 2× · ${start.toFixed(1)} – ${end.toFixed(1)}`
                : `${label('gallery.videoReview.cutLabel')} · ${start.toFixed(1)} – ${end.toFixed(1)}`;
            const editBlock = dialog
              .locator(
                '[data-ui="gallery.videoReview.sourceLane"] [data-ui="gallery.videoReview.editBlock"]'
              )
              .filter({
                has: page.getByRole('button', { name: rangeName, exact: true }),
              });
            await expect(editBlock).toHaveCount(1);
            await expect(
              editBlock.getByRole('button', { name: rangeName, exact: true })
            ).toHaveAttribute('aria-pressed', 'true');
            await expect(
              editBlock.getByRole('button', {
                name: label('gallery.videoReview.resizeStart'),
                exact: true,
              })
            ).toHaveAttribute('data-edge', 'start');
            await expect(
              editBlock.getByRole('button', {
                name: label('gallery.videoReview.resizeEnd'),
                exact: true,
              })
            ).toHaveAttribute('data-edge', 'end');
            const editIdentity = await editBlock.getAttribute('data-review-removal-key');
            const snapStart = await editBlock.getAttribute('data-review-snap-start');
            const snapEnd = await editBlock.getAttribute('data-review-snap-end');
            expect(editIdentity).toMatch(/^edit:/);
            expect(Number(snapStart)).toBeCloseTo(start, 1);
            expect(Number(snapEnd)).toBeCloseTo(end, 1);
            const inspectorControl =
              tool === 'gallery.videoReview.speedMode'
                ? inspector.getByRole('button', {
                    name: label('gallery.videoReview.speedRate'),
                    exact: true,
                  })
                : inspector.locator('[data-ui="gallery.videoReview.cutTransition"]');
            await expect(inspectorControl).toBeVisible();
            await width.press('Home');
            await width.press('End');
            const retainedEditBlock = dialog.locator(
              '[data-ui="gallery.videoReview.sourceLane"] ' +
                `[data-ui="gallery.videoReview.editBlock"][data-review-removal-key="${editIdentity}"]`
            );
            await expect(retainedEditBlock).toHaveCount(1);
            await expect(retainedEditBlock).toHaveAttribute('data-review-snap-start', snapStart!);
            await expect(retainedEditBlock).toHaveAttribute('data-review-snap-end', snapEnd!);
            await expect(
              retainedEditBlock.getByRole('button', { name: rangeName, exact: true })
            ).toHaveAttribute('aria-pressed', 'true');
            await expect(inspectorControl).toBeVisible();
            await actionMenuTrigger.scrollIntoViewIfNeeded();
            await actionMenuTrigger.click();
            await expect(
              actionMenu.getByRole('menuitem', {
                name: label('gallery.videoReview.deleteSelected'),
                exact: true,
              })
            ).toBeInViewport({ ratio: 1 });
            await page.keyboard.press('Escape');
          } else {
            const audioRange = dialog.locator(
              '[data-ui="gallery.videoReview.originalAudioRange"][aria-pressed="true"]'
            );
            await expect(audioRange).toHaveCount(1);
            expect(Number(await audioRange.getAttribute('data-review-snap-start'))).toBeCloseTo(
              start,
              1
            );
            expect(Number(await audioRange.getAttribute('data-review-snap-end'))).toBeCloseTo(
              end,
              1
            );
            await expect(
              inspector.getByRole('slider', {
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
        if (await button('gallery.videoReview.clearPlaybackRange').count())
          await button('gallery.videoReview.clearPlaybackRange').click();
        await button('videoEditor.app.panelFullHeight').click();
        for (const lane of ['voiceover', 'music'] as const) {
          await height.press('End');
          await dialog
            .locator(`[data-review-header-track="${lane}"] [data-review-track-select]`)
            .click();
          await button(
            lane === 'music'
              ? 'gallery.videoReview.musicLibrary'
              : 'gallery.videoReview.audioImport'
          )
            .first()
            .click();
          const drawer = page.locator('[data-ui="music.library.drawer"]');
          await drawer
            .locator('input[type="file"]')
            .setInputFiles(resolve('tooling/test/e2e/fixtures/review-voice-speech.wav'));
          await expect(drawer).toHaveCount(0);
          const clip = dialog.locator(`[data-audio-lane="${lane}"] [data-audio-id]`).last();
          await expect(clip).toBeVisible();
          await clip.click();
          await height.press('Home');
          const audioInspector = inspector.locator(
            '[data-ui="gallery.videoReview.audioInspector"]'
          );
          await expect(audioInspector).toBeVisible();
          await audioInspector
            .getByRole('tab', { name: label('gallery.videoReview.audioFades'), exact: true })
            .click();
          const fade = audioInspector.getByRole('textbox', {
            name: label('gallery.videoReview.audioFadeIn'),
            exact: true,
          });
          await fade.fill('0.2');
          await fade.press('Enter');
          await width.press('Home');
          await width.press('End');
          await expect(fade).toHaveValue('0.2');
          await actionMenuTrigger.scrollIntoViewIfNeeded();
          await actionMenuTrigger.click();
          await expect(
            actionMenu.getByRole('menuitem', {
              name: label('gallery.videoReview.audioClipDelete'),
              exact: true,
            })
          ).toBeInViewport({ ratio: 1 });
          await page.keyboard.press('Escape');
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

nativeScrollbarTest(
  'docked timeline preserves preference across no-ops and accounts for horizontal scrollbar',
  async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 560 });
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'dark' },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=dark`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.advancedEditing').click();
      const width = dialog.getByRole('separator', {
        name: label('videoEditor.sidebar.resizeInspector'),
      });
      const height = dialog.getByRole('separator', {
        name: label('gallery.videoReview.resizeTimeline'),
      });
      const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
      const visibleTracks = () =>
        viewport.evaluate(
          (node) =>
            node.clientHeight -
            (node.querySelector('[data-ui="gallery.videoReview.ruler"]')?.getBoundingClientRect()
              .height ?? 0)
        );
      const scrollbarHeight = () =>
        viewport.evaluate((node) => node.offsetHeight - node.clientHeight);
      await button('videoEditor.app.panelFullHeight').click();
      await width.press('End');
      await height.press('Home');
      await expect.poll(scrollbarHeight).toBe(0);
      const dockedMin = Number(await height.getAttribute('aria-valuemin'));
      expect(dockedMin).toBeGreaterThanOrEqual(274);
      await expect(height).toHaveAttribute('aria-valuenow', String(dockedMin));
      await expect.poll(visibleTracks).toBeGreaterThanOrEqual(24);

      // Directional ArrowDown at docked minimum must not overwrite the 120px preference.
      await height.press('ArrowDown');
      await expect(height).toHaveAttribute('aria-valuenow', String(dockedMin));
      await button('videoEditor.app.panelRestoreHeight').click();
      await expect(height).toHaveAttribute('aria-valuenow', '120');

      // Downward drag and drag-up-then-back-down at docked minimum must preserve 120px.
      await button('videoEditor.app.panelFullHeight').click();
      await expect(height).toHaveAttribute('aria-valuenow', String(dockedMin));
      const handleBox = (await height.boundingBox())!;
      const cx = handleBox.x + handleBox.width / 2;
      const cy = handleBox.y + handleBox.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx, cy + 30, { steps: 3 });
      await page.mouse.up();
      await expect(height).toHaveAttribute('aria-valuenow', String(dockedMin));
      await button('videoEditor.app.panelRestoreHeight').click();
      await expect(height).toHaveAttribute('aria-valuenow', '120');

      await button('videoEditor.app.panelFullHeight').click();
      await expect(height).toHaveAttribute('aria-valuenow', String(dockedMin));
      const handleBox2 = (await height.boundingBox())!;
      const cx2 = handleBox2.x + handleBox2.width / 2;
      const cy2 = handleBox2.y + handleBox2.height / 2;
      await page.mouse.move(cx2, cy2);
      await page.mouse.down();
      await page.mouse.move(cx2, cy2 - 32, { steps: 3 });
      await expect
        .poll(async () => Number(await height.getAttribute('aria-valuenow')))
        .toBeGreaterThan(dockedMin);
      await page.mouse.move(cx2, cy2 + 12, { steps: 3 });
      await page.mouse.up();
      await expect(height).toHaveAttribute('aria-valuenow', String(dockedMin));
      await button('videoEditor.app.panelRestoreHeight').click();
      await expect(height).toHaveAttribute('aria-valuenow', '120');

      // Native horizontal scrollbar height is measured and added to the minimum when zoomed > Fit.
      await button('videoEditor.app.panelFullHeight').click();
      await expect(height).toHaveAttribute('aria-valuenow', String(dockedMin));
      const zoomSlider = dialog.getByRole('slider', { name: label('videoEditor.timeline.zoom') });
      if (!(await zoomSlider.isVisible())) {
        await dialog
          .getByRole('button', { name: label('gallery.videoReview.timelineZoom'), exact: true })
          .click();
      }
      await zoomSlider.press('End');
      await expect
        .poll(() => viewport.evaluate((node) => node.scrollWidth > node.clientWidth))
        .toBe(true);
      await expect.poll(scrollbarHeight).toBeGreaterThan(0);
      const measuredScrollbar = await scrollbarHeight();
      expect(measuredScrollbar).toBeGreaterThan(0);
      await expect(height).toHaveAttribute('aria-valuemin', String(dockedMin + measuredScrollbar));
      await expect(height).toHaveAttribute('aria-valuenow', String(dockedMin + measuredScrollbar));
      await expect.poll(visibleTracks).toBeGreaterThanOrEqual(24);
      // Verify stability across animation frames without jitter.
      const zoomedSamples = await height.evaluate(
        (node) =>
          new Promise<string[]>((resolve) => {
            const samples: string[] = [];
            const tick = () => {
              samples.push(node.getAttribute('aria-valuenow') ?? '');
              if (samples.length === 4) resolve(samples);
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          })
      );
      expect(zoomedSamples).toEqual(Array(4).fill(String(dockedMin + measuredScrollbar)));
      await page.screenshot({
        path: info.outputPath('docked-zoomed-scrollbar.png'),
        fullPage: false,
      });

      // Switching back to Fit removes the horizontal scrollbar and returns to Fit minimum without jitter.
      await zoomSlider.press('Home');
      await expect.poll(scrollbarHeight).toBe(0);
      await expect(height).toHaveAttribute('aria-valuemin', String(dockedMin));
      await expect(height).toHaveAttribute('aria-valuenow', String(dockedMin));
      await button('videoEditor.app.panelRestoreHeight').click();
      await expect(height).toHaveAttribute('aria-valuenow', '120');
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  }
);

for (const variant of [
  { locale: 'ru' as const, theme: 'light' as const, viewport: { width: 1280, height: 560 } },
  { locale: 'en' as const, theme: 'dark' as const, viewport: { width: 1920, height: 900 } },
]) {
  test(
    `selected cut transition handles drag independently, sync inspector, undo, and settle paused preview ` +
      `(${variant.locale}, ${variant.viewport.width}×${variant.viewport.height})`,
    async ({ page }, info) => {
      await page.setViewportSize(variant.viewport);
      const host = await startHostServer();
      const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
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
        await seedReviewVideo(
          page,
          'review-vp8-opus.webm',
          { width: 160, height: 90, duration: 12 },
          false,
          false,
          undefined,
          undefined,
          { modeChoice: 'advanced' }
        );
        await page.reload();
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();

        const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
        const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
        const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');

        await dialog
          .locator('[data-review-header-track="source"] [data-review-track-select]')
          .click();
        const rulerBox = (await ruler.boundingBox())!;
        const duration = Number(await plane.getAttribute('aria-valuemax'));
        const rulerX = (time: number) => rulerBox.x + (rulerBox.width * time) / duration;
        await page.mouse.move(rulerX(4), rulerBox.y + 12);
        await page.mouse.down();
        await page.mouse.move(rulerX(6), rulerBox.y + 12, { steps: 6 });
        await page.mouse.up();
        await button('gallery.videoReview.cutMode').first().click();
        if (await button('gallery.videoReview.clearPlaybackRange').count())
          await button('gallery.videoReview.clearPlaybackRange').click();

        const cutBlock = dialog.locator(
          '[data-ui="gallery.videoReview.sourceLane"] [data-ui="gallery.videoReview.editBlock"]'
        );
        await expect(cutBlock).toHaveCount(1);
        const cutTransition = inspector.locator('[data-ui="gallery.videoReview.cutTransition"]');
        await expect(cutTransition).toBeVisible();
        await cutTransition
          .getByRole('button', { name: label('gallery.videoReview.cutTransition'), exact: true })
          .click();
        const drawer = inspector.locator('[data-ui="gallery.videoReview.presetDrawer"]');
        await drawer
          .getByRole('button', { name: label('gallery.videoReview.cutDissolve'), exact: true })
          .dblclick();
        await expect(drawer).toHaveCount(0);

        const beforeHandle = dialog.locator(
          '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
        );
        const afterHandle = dialog.locator(
          '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="after"]'
        );
        await expect(beforeHandle).toBeVisible();
        await expect(afterHandle).toBeVisible();
        const before0 = Number(await beforeHandle.getAttribute('aria-valuenow'));
        const after0 = Number(await afterHandle.getAttribute('aria-valuenow'));
        expect(before0).toBeCloseTo(0.25, 2);
        expect(after0).toBeCloseTo(0.25, 2);

        const dragHandle = async (handle: typeof beforeHandle, deltaX: number) => {
          await handle.scrollIntoViewIfNeeded();
          const box = (await handle.boundingBox())!;
          const cx = box.x + box.width / 2;
          const cy = box.y + box.height / 2;
          await page.mouse.move(cx, cy);
          await page.mouse.down();
          await page.mouse.move(cx + deltaX, cy, { steps: 6 });
          await page.mouse.up();
        };

        await dragHandle(beforeHandle, -48);
        await expect
          .poll(async () => Number(await beforeHandle.getAttribute('aria-valuenow')))
          .toBeGreaterThan(before0 + 0.1);
        const beforeDragged = Number(await beforeHandle.getAttribute('aria-valuenow'));
        expect(Number(await afterHandle.getAttribute('aria-valuenow'))).toBeCloseTo(after0, 3);

        await dragHandle(afterHandle, 48);
        await expect
          .poll(async () => Number(await afterHandle.getAttribute('aria-valuenow')))
          .toBeGreaterThan(after0 + 0.1);
        const afterDragged = Number(await afterHandle.getAttribute('aria-valuenow'));
        expect(Number(await beforeHandle.getAttribute('aria-valuenow'))).toBeCloseTo(
          beforeDragged,
          3
        );

        const timingDetails = cutTransition.locator('details').filter({
          hasText: label('gallery.videoReview.presentationJoinTiming'),
        });
        await timingDetails.scrollIntoViewIfNeeded();
        if ((await timingDetails.getAttribute('open')) === null) {
          await timingDetails.locator(':scope > summary').click();
        }
        const beforeInput = cutTransition.getByRole('textbox', {
          name: label('gallery.videoReview.cutTransitionBefore'),
          exact: true,
        });
        const afterInput = cutTransition.getByRole('textbox', {
          name: label('gallery.videoReview.cutTransitionAfter'),
          exact: true,
        });
        await beforeInput.scrollIntoViewIfNeeded();
        expect(Number((await beforeInput.inputValue()).replace(',', '.'))).toBeCloseTo(
          beforeDragged,
          2
        );
        expect(Number((await afterInput.inputValue()).replace(',', '.'))).toBeCloseTo(
          afterDragged,
          2
        );

        await beforeInput.click();
        await beforeInput.fill('0.6');
        await beforeInput.press('Enter');
        await expect
          .poll(async () => Number(await beforeHandle.getAttribute('aria-valuenow')))
          .toBeCloseTo(0.6, 2);
        expect(Number(await afterHandle.getAttribute('aria-valuenow'))).toBeCloseTo(
          afterDragged,
          2
        );

        // Cut transition wings render as a thin orange horizontal line to the handle without box fill or border.
        for (const [side, handle] of [
          ['before', beforeHandle],
          ['after', afterHandle],
        ] as const) {
          const wing = dialog.locator(
            `[data-ui="gallery.videoReview.cutTransitionWing"][data-cut-transition-side="${side}"]`
          );
          await expect(wing).toBeVisible();
          const [cutBox, handleBox] = await Promise.all([
            cutBlock.boundingBox(),
            handle.boundingBox(),
          ]);
          expect(cutBox).not.toBeNull();
          expect(handleBox).not.toBeNull();
          const wingGeometry = await wing.evaluate((node) => {
            const parseColor = (value: string) => {
              const normalized = value
                .replaceAll('\t', ' ')
                .replaceAll('\n', ' ')
                .replaceAll('\r', ' ')
                .trim()
                .toLowerCase();
              const parseChannels = (body: string, scale: number) => {
                const parts = body
                  .replaceAll(',', ' ')
                  .replaceAll('/', ' ')
                  .split(' ')
                  .filter(Boolean);
                if (parts.length !== 3 && parts.length !== 4) {
                  return null;
                }
                const [r, g, b, a = 1] = parts.map((part) => Number(part));
                if (
                  r === undefined ||
                  g === undefined ||
                  b === undefined ||
                  !Number.isFinite(r) ||
                  !Number.isFinite(g) ||
                  !Number.isFinite(b) ||
                  !Number.isFinite(a)
                ) {
                  return null;
                }
                return {
                  r: r * scale,
                  g: g * scale,
                  b: b * scale,
                  a,
                };
              };
              if (
                (normalized.startsWith('rgb(') || normalized.startsWith('rgba(')) &&
                normalized.endsWith(')')
              ) {
                const openParen = normalized.indexOf('(');
                return parseChannels(normalized.slice(openParen + 1, -1), 1);
              }
              if (normalized.startsWith('color(') && normalized.endsWith(')')) {
                const inner = normalized.slice('color('.length, -1).trim();
                const firstSpace = inner.indexOf(' ');
                if (firstSpace !== -1 && inner.slice(0, firstSpace) === 'srgb') {
                  return parseChannels(inner.slice(firstSpace + 1), 255);
                }
              }
              return null;
            };
            const isOrange = (value: string) => {
              const color = parseColor(value);
              return !!color && color.a > 0 && color.r > color.g && color.r > color.b;
            };
            const style = getComputedStyle(node);
            const rect = node.getBoundingClientRect();
            const borderWidths = [
              parseFloat(style.borderTopWidth) || 0,
              parseFloat(style.borderRightWidth) || 0,
              parseFloat(style.borderBottomWidth) || 0,
              parseFloat(style.borderLeftWidth) || 0,
            ];
            const bg = parseColor(style.backgroundColor);
            const hasBoxFill = rect.height > 4 && !!bg && bg.a > 0;
            let lineHeight = 0;
            let lineOrange = false;
            let lineCenterY: number | null = null;
            if (rect.height <= 4) {
              lineHeight = rect.height;
              lineOrange = isOrange(style.backgroundColor);
              lineCenterY = rect.top + rect.height / 2;
            } else {
              for (const pseudo of ['::before', '::after'] as const) {
                const ps = getComputedStyle(node, pseudo);
                if (ps.content === 'none' || ps.content === 'normal') continue;
                const h = parseFloat(ps.height) || 0;
                if (h > 0) {
                  lineHeight = h;
                  lineOrange = isOrange(ps.backgroundColor);
                  const top = parseFloat(ps.top);
                  lineCenterY = Number.isFinite(top) ? rect.top + top : rect.top + rect.height / 2;
                  break;
                }
              }
              if (!lineHeight && node.firstElementChild) {
                const cs = getComputedStyle(node.firstElementChild);
                const cr = node.firstElementChild.getBoundingClientRect();
                lineHeight = cr.height;
                lineOrange = isOrange(cs.backgroundColor);
                lineCenterY = cr.top + cr.height / 2;
              }
            }
            return {
              left: rect.left,
              right: rect.right,
              maxBorderWidth: Math.max(...borderWidths),
              hasBoxFill,
              lineHeight,
              lineOrange,
              lineCenterY,
            };
          });
          expect(wingGeometry.maxBorderWidth, `${side} wing border`).toBe(0);
          expect(wingGeometry.hasBoxFill, `${side} wing fill`).toBe(false);
          expect(wingGeometry.lineHeight, `${side} wing line thickness`).toBeGreaterThanOrEqual(1);
          expect(wingGeometry.lineHeight, `${side} wing line thickness`).toBeLessThanOrEqual(3);
          expect(wingGeometry.lineOrange, `${side} wing orange line`).toBe(true);
          const handleCenterX = handleBox!.x + handleBox!.width / 2;
          const handleCenterY = handleBox!.y + handleBox!.height / 2;
          expect(
            Math.abs((wingGeometry.lineCenterY ?? -999) - handleCenterY),
            `${side} wing vertical alignment`
          ).toBeLessThanOrEqual(2);
          if (side === 'before') {
            expect(
              Math.abs(wingGeometry.left - handleCenterX),
              'before wing reaches handle'
            ).toBeLessThanOrEqual(2);
            expect(
              Math.abs(wingGeometry.right - cutBox!.x),
              'before wing reaches cut start'
            ).toBeLessThanOrEqual(2);
          } else {
            expect(
              Math.abs(wingGeometry.left - (cutBox!.x + cutBox!.width)),
              'after wing reaches cut end'
            ).toBeLessThanOrEqual(2);
            expect(
              Math.abs(wingGeometry.right - handleCenterX),
              'after wing reaches handle'
            ).toBeLessThanOrEqual(2);
          }
        }

        // Magnet and hover preview toolbar toggles use 14px icons inside their unchanged hit area
        // (32x32px inline in the toolbar, or full-width >=32px rows when folded into the viewport popover).
        const toolbar = dialog.locator('[data-ui="gallery.videoReview.toolbar"]');
        const viewportTrigger = toolbar.locator(
          '[data-ui="gallery.videoReview.viewportMenuTrigger"]'
        );
        const viewportPopover = page.locator('[data-ui="gallery.videoReview.viewportPopover"]');
        const inlineMagnet = toolbar.locator(
          '[data-ui="gallery.videoReview.annotationMagnetToggle"]'
        );
        const viewportFolded = !(await inlineMagnet.isVisible());
        let popoverActionsBox: { x: number; y: number; width: number; height: number } | null =
          null;
        if (viewportFolded) {
          await expect(toolbar).toHaveAttribute('data-viewport-folded', 'true');
          await expect(viewportTrigger).toBeVisible();
          await viewportTrigger.click();
          await expect(viewportTrigger).toHaveAttribute('aria-expanded', 'true');
          await expect(viewportPopover).toBeVisible();
          popoverActionsBox = await viewportPopover
            .locator('.review-viewport-popover-actions')
            .boundingBox();
          expect(popoverActionsBox).not.toBeNull();
        }
        const viewportControls = viewportFolded ? viewportPopover : toolbar;
        for (const toggleId of [
          'gallery.videoReview.annotationMagnetToggle',
          'gallery.videoReview.liveSeekToggle',
        ] as const) {
          const toggle = viewportControls.locator(`[data-ui="${toggleId}"]`);
          await expect(toggle).toBeVisible();
          const toggleBox = (await toggle.boundingBox())!;
          const svg = toggle.locator('svg').first();
          await expect(svg).toBeVisible();
          const svgBox = (await svg.boundingBox())!;
          const svgCss = await svg.evaluate((node) => {
            const style = getComputedStyle(node);
            return { width: parseFloat(style.width), height: parseFloat(style.height) };
          });
          if (viewportFolded) {
            expect(toggleBox.width, `${toggleId} popover hit width`).toBeGreaterThanOrEqual(32);
            expect(
              Math.abs(toggleBox.width - popoverActionsBox!.width),
              `${toggleId} popover row width`
            ).toBeLessThanOrEqual(1);
            expect(toggleBox.height, `${toggleId} popover hit height`).toBeGreaterThanOrEqual(31.5);
            expect(svgBox.x, `${toggleId} icon inside left bound`).toBeGreaterThanOrEqual(
              toggleBox.x
            );
            expect(
              svgBox.x + svgBox.width,
              `${toggleId} icon inside right bound`
            ).toBeLessThanOrEqual(toggleBox.x + toggleBox.width);
          } else {
            expect(Math.abs(toggleBox.width - 32), `${toggleId} hit width`).toBeLessThanOrEqual(
              0.5
            );
            expect(Math.abs(toggleBox.height - 32), `${toggleId} hit height`).toBeLessThanOrEqual(
              0.5
            );
            expect(
              Math.abs(svgBox.x + svgBox.width / 2 - (toggleBox.x + toggleBox.width / 2)),
              `${toggleId} icon horizontal center`
            ).toBeLessThanOrEqual(1);
          }
          expect(Math.abs(svgBox.width - 14), `${toggleId} icon width`).toBeLessThanOrEqual(0.5);
          expect(Math.abs(svgBox.height - 14), `${toggleId} icon height`).toBeLessThanOrEqual(0.5);
          expect(Math.abs(svgCss.width - 14), `${toggleId} computed width`).toBeLessThanOrEqual(
            0.5
          );
          expect(Math.abs(svgCss.height - 14), `${toggleId} computed height`).toBeLessThanOrEqual(
            0.5
          );
          expect(
            Math.abs(svgBox.y + svgBox.height / 2 - (toggleBox.y + toggleBox.height / 2)),
            `${toggleId} icon vertical center`
          ).toBeLessThanOrEqual(1);
        }
        const fitSvgBox = (await viewportControls
          .getByRole('button', { name: label('gallery.videoReview.fit'), exact: true })
          .locator('svg')
          .first()
          .boundingBox())!;
        expect(Math.abs(fitSvgBox.width - 16), 'fit icon width stays 16px').toBeLessThanOrEqual(
          0.5
        );
        expect(Math.abs(fitSvgBox.height - 16), 'fit icon height stays 16px').toBeLessThanOrEqual(
          0.5
        );
        if (viewportFolded) {
          await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            );
          });
          await page.screenshot({
            path: info.outputPath('toolbar-viewport-popover.png'),
            fullPage: false,
          });
          await page.keyboard.press('Escape');
          await expect(viewportPopover).toHaveCount(0);
          await expect(viewportTrigger).toHaveAttribute('aria-expanded', 'false');
        }

        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          );
        });
        await page.screenshot({
          path: info.outputPath('cut-transition-handles.png'),
          fullPage: false,
        });

        await button('gallery.videoReview.undo').click();
        await expect
          .poll(async () => Number(await beforeHandle.getAttribute('aria-valuenow')))
          .toBeCloseTo(beforeDragged, 2);
        expect(Number(await afterHandle.getAttribute('aria-valuenow'))).toBeCloseTo(
          afterDragged,
          2
        );

        await button('gallery.videoReview.undo').click();
        await expect
          .poll(async () => Number(await afterHandle.getAttribute('aria-valuenow')))
          .toBeCloseTo(after0, 2);
        expect(Number(await beforeHandle.getAttribute('aria-valuenow'))).toBeCloseTo(
          beforeDragged,
          2
        );

        await button('gallery.videoReview.undo').click();
        await expect
          .poll(async () => Number(await beforeHandle.getAttribute('aria-valuenow')))
          .toBeCloseTo(before0, 2);
        expect(Number(await afterHandle.getAttribute('aria-valuenow'))).toBeCloseTo(after0, 2);

        const video = dialog.locator('video').first();
        const main = dialog.locator('main');
        const activeCanvas = main
          .locator(
            '[data-ui="gallery.videoReview.cutTransitionCanvas"], ' +
              '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
          )
          .first();
        const expectPausedPreviewSettled = async (seekTime: number) => {
          const settledRuler = (await ruler.boundingBox())!;
          await page.mouse.click(
            settledRuler.x + (settledRuler.width * seekTime) / duration,
            settledRuler.y + 12
          );
          await expect
            .poll(() =>
              video.evaluate(
                (node) => node instanceof HTMLVideoElement && node.paused && !node.seeking
              )
            )
            .toBe(true);
          await expect(main).toHaveAttribute('aria-busy', 'false');
          await expect(
            main.locator('[data-ui="gallery.videoReview.previewLoadingOverlay"]')
          ).toHaveCount(0);
          await expect(main.locator('[role="status"]')).toHaveCount(0);
          await expect(main.locator('[role="alert"]')).toHaveCount(0);
          await expect(activeCanvas).toBeVisible();
          await expect
            .poll(() =>
              activeCanvas.evaluate(
                (node) => node instanceof HTMLCanvasElement && node.width > 0 && node.height > 0
              )
            )
            .toBe(true);
          await page.evaluate(async () => {
            await document.fonts.ready;
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            );
          });
          await expect(main).toHaveAttribute('aria-busy', 'false');
          await expect(
            main.locator('[data-ui="gallery.videoReview.previewLoadingOverlay"]')
          ).toHaveCount(0);
          await expect(main.locator('[role="status"]')).toHaveCount(0);
          await expect(main.locator('[role="alert"]')).toHaveCount(0);
        };

        await expectPausedPreviewSettled(3.9);
        await page.screenshot({
          path: info.outputPath('cut-transition-paused-preview.png'),
          fullPage: false,
        });

        await expectPausedPreviewSettled(5.0);
        await page.screenshot({
          path: info.outputPath('cut-inside-paused-preview.png'),
          fullPage: false,
        });

        await expectPausedPreviewSettled(7.0);
        await expect
          .poll(() =>
            video.evaluate((node) => (node instanceof HTMLVideoElement ? node.currentTime : 0))
          )
          .toBeGreaterThan(6);
      } finally {
        host.server.closeAllConnections();
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
}
