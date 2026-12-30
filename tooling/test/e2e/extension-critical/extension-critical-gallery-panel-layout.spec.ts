import { expect, test, type Locator } from '@playwright/test';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { openNumericControl } from '../support/inspector-numeric';
import { chooseInspectorValue, openReviewExport } from '../support/inspector-utilities';
import {
  addReviewFocus,
  readReviewPlaybackTime,
  seedReviewVideo,
  seedReviewWebcamBundle,
  seedReviewHistory,
} from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

async function checkWorkspaceWidth(workspace: Locator, width: number) {
  const page = workspace.page();
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
    )
    .toBe(0);
  await expect
    .poll(() => workspace.evaluate((node) => node.clientWidth - node.parentElement!.clientWidth))
    .toBe(0);
}

async function inspectorLimit(workspace: Locator) {
  return workspace.evaluate((node) => {
    const style = getComputedStyle(node);
    const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    return Math.min(
      800,
      Math.floor(node.clientWidth - padding - parseFloat(style.columnGap) - 512)
    );
  });
}

function visibleTrackHeight(viewport: Locator) {
  return viewport.evaluate((node) => {
    const row = node.querySelector('[data-ui="gallery.videoReview.rulerRow"]');
    const height = row?.getBoundingClientRect().height;
    return height ? node.clientHeight - height : 0;
  });
}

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
          const grip = handle.locator('span');
          const scale = handle === width ? '1.25 1.5' : '1.5 1.25';
          await expect(handle).toHaveCSS('cursor', handle === width ? 'col-resize' : 'row-resize');
          await expect(grip).toHaveCSS('transition-delay', '0.06s');
          await expect(grip).toHaveCSS('scale', scale);
          await page.mouse.move(1, 1);
          await expect(grip).toHaveCSS('scale', 'none');
        }
        const seam = (await inspector.boundingBox())!.x;
        const resizeBox = (await width.boundingBox())!;
        expect(Math.abs(resizeBox.x + resizeBox.width - seam)).toBeLessThanOrEqual(1);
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
        const workspace = dialog.locator('[data-ui="gallery.videoReview.workspace"]');
        expect(Number(preferredWidth)).toBe(await inspectorLimit(workspace));
        await expect(width).toBeFocused();
        await expect(width.locator('span')).toHaveCSS('outline-style', 'solid');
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
        const visibleTracks = () => visibleTrackHeight(viewport);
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
        await checkWorkspaceWidth(workspace, variant.viewport.width);
        expect(await scroll.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
        await expect(inspector.locator('.review-inspector-header')).toBeInViewport();
        await expect(button('videoEditor.app.panelRestoreHeight')).toBeInViewport();
        await expect(preview).toBeInViewport();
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
          .locator('[data-review-header-detail="style"] [data-review-track-select]')
          .click();
        await inspector
          .locator('[data-ui="gallery.videoReview.trackWorkspace"]')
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
        await openReviewExport(page);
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
        await expect(inspector.locator('.review-inspector-header')).toBeInViewport({ ratio: 1 });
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
        await button('gallery.videoReview.structurePanel.title').click();
        const story = inspector.locator('.structure-panel');
        await story.getByRole('tab', { name: label('gallery.videoReview.comments') }).click();
        await inspector.locator('[data-ui="gallery.videoReview.feedAddComment"]').click();
        const note = inspector.locator('textarea.review-note-editor');
        await note.fill('A retained note draft');
        await width.press('Home');
        await width.press('End');
        await expect(note).toHaveValue('A retained note draft');
        await note.press('Enter');
        await expect(inspector.locator('.review-note-text')).toHaveText('A retained note draft');
        await story.locator('.story-head button').first().click();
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
          const clips = dialog.locator('[data-review-clip-target]');
          const joins = dialog.locator('[data-ui="gallery.videoReview.sequenceJoin"]');
          if (tool === 'gallery.videoReview.speedMode') {
            const speed = inspector.locator('[data-ui="gallery.videoReview.sequenceSpeed"]');
            await chooseInspectorValue(
              page,
              speed,
              label('gallery.videoReview.speedNeighbours'),
              label('gallery.videoReview.rampRipple')
            );
            const rate = await openNumericControl(speed, label('gallery.videoReview.rampAverage'));
            await rate.fill('2');
            await rate.press('Enter');
            await speed.locator('[data-ui="gallery.videoReview.sequenceSpeedApply"]').click();
            await expect(clips).toHaveCount(3);
            const clip = clips.nth(1);
            const selected = clip.locator('[data-review-video-clip]');
            await selected.click();
            await expect(selected).toHaveAttribute('aria-pressed', 'true');
            const id = await selected.getAttribute('data-review-video-clip');
            expect(id).toBeTruthy();
            const snapStart = await clip.getAttribute('data-review-snap-start');
            const snapEnd = await clip.getAttribute('data-review-snap-end');
            expect(Number(snapStart)).toBeCloseTo(start, 1);
            expect(Number(snapEnd)).toBeCloseTo(start + (end - start) / 2, 1);
            for (const [edge, key] of [
              ['start', 'gallery.videoReview.sequenceTrimStart'],
              ['end', 'gallery.videoReview.sequenceTrimEnd'],
            ] as const) {
              await expect(
                clip.getByRole('button', { name: label(key), exact: true })
              ).toHaveAttribute('data-edge', edge);
            }
            const graph = inspector.locator('[data-ramp-rate]');
            await expect(graph).toHaveAttribute('data-ramp-rate', '2');
            await width.press('Home');
            await width.press('End');
            await expect(selected).toHaveAttribute('data-review-video-clip', id!);
            await expect(selected).toHaveAttribute('aria-pressed', 'true');
            await expect(clip).toHaveAttribute('data-review-snap-start', snapStart!);
            await expect(clip).toHaveAttribute('data-review-snap-end', snapEnd!);
            await expect(graph).toHaveAttribute('data-ramp-rate', '2');
            await actionMenuTrigger.click();
            await expect(
              actionMenu.getByRole('menuitem', {
                name: label('gallery.videoReview.sequenceGap'),
                exact: true,
              })
            ).toBeInViewport({ ratio: 1 });
            await page.keyboard.press('Escape');
          } else if (tool === 'gallery.videoReview.cutMode') {
            await dialog.locator('[data-ui="gallery.videoReview.sequenceCut"]').click();
            await expect(clips).toHaveCount(4);
            await expect(joins).toHaveCount(3);
            const seam = joins.last();
            await seam.click();
            const join = inspector.locator('[data-ui="gallery.videoReview.sequenceJoinInspector"]');
            await expect(join).toBeVisible();
            const left = clips.nth(2);
            const right = clips.last();
            const cutStart = await left.getAttribute('data-review-snap-end');
            const cutEnd = await right.getAttribute('data-review-snap-start');
            expect(Number(cutStart)).toBeCloseTo(start, 1);
            expect(Number(cutEnd)).toBeCloseTo(start, 1);
            expect(Number(await right.getAttribute('data-review-snap-end'))).toBeCloseTo(
              duration - (end - start),
              1
            );
            await width.press('Home');
            await width.press('End');
            await expect(seam).toHaveAttribute('aria-pressed', 'true');
            await expect(left).toHaveAttribute('data-review-snap-end', cutStart!);
            await expect(right).toHaveAttribute('data-review-snap-start', cutEnd!);
            await expect(
              join.locator('[data-ui="gallery.videoReview.cutTransition"]')
            ).toBeVisible();
          } else {
            await button(tool).first().click();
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
      const camera = dialog
        .locator('[data-review-header-track="source"]:not([data-review-header-detail])')
        .filter({
          has: page.getByText(translate('gallery.videoReview.webcam', 'en'), { exact: true }),
        });
      const expand = camera.locator('[data-ui="gallery.videoReview.sequenceExpand"]');
      if ((await expand.getAttribute('aria-expanded')) === 'false') await expand.click();
      const position = dialog.locator('[data-review-header-detail="position"]');
      await expect(position).toHaveAttribute(
        'data-review-header-owner',
        (await camera.getAttribute('data-review-header-owner'))!
      );
      await position.locator('[data-review-track-select]').click();
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      await inspector.getByRole('tab', { name: 'Position', exact: true }).click();
      await inspector
        .getByRole('button', {
          name: translate('scenario.editor.inspectorShowAll', 'en'),
          exact: true,
        })
        .click();
      const grid = inspector.locator(
        '[data-presentation="all"]:has([data-section="webcam-placement"])'
      );
      const groups = grid.locator(':scope > .review-inspector-section-column:visible');
      await expect(groups).toHaveCount(2);
      await expect(groups.first().locator('[data-section="webcam-placement"]')).toBeVisible();
      await expect(groups.last().locator('[data-section="webcam-crop"]')).toBeVisible();
      const geometry = () =>
        groups.evaluateAll(([first, second]) => {
          const firstBox = first!.getBoundingClientRect();
          const secondBox = second!.getBoundingClientRect();
          const scroll = first!.closest('.review-inspector-scroll')!;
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

test('Gallery workspace keeps the inspector accessible across desktop widths', async ({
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
      await checkWorkspaceWidth(workspace, width);
      await expect
        .poll(() => scroll.evaluate((node) => node.scrollWidth - node.clientWidth))
        .toBe(0);
      if (width >= 1280) await expect(toolbar).toHaveAttribute('data-layout', 'balanced');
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
        ).toHaveAttribute('aria-valuemax', String(await inspectorLimit(workspace)));
      }
      await scroll.evaluate((node) => {
        node.scrollLeft = node.scrollWidth;
      });
      await dialog.locator('[data-ui="gallery.videoReview.previewSettings"]').first().click();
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
      const visibleTracks = () => visibleTrackHeight(viewport);
      const scrollbarHeight = () =>
        viewport.evaluate((node) => node.offsetHeight - node.clientHeight);
      await button('videoEditor.app.panelFullHeight').click();
      await width.press('End');
      await height.press('Home');
      await expect.poll(scrollbarHeight).toBe(0);
      await expect
        .poll(async () => Number(await height.getAttribute('aria-valuemin')))
        .toBeGreaterThan(120);
      const chrome = dialog.locator('[data-ui="gallery.videoReview.timelineChrome"]');
      const chromeHeight = await chrome.evaluate((node) =>
        Math.ceil(node.getBoundingClientRect().height)
      );
      const rulerHeight = await viewport
        .locator('[data-ui="gallery.videoReview.rulerRow"]')
        .evaluate((node) => Math.ceil(node.getBoundingClientRect().height));
      const dockedMin = chromeHeight + 1 + rulerHeight + 24;
      expect(dockedMin).toBeGreaterThan(120);
      await expect(height).toHaveAttribute('aria-valuemin', String(dockedMin));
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

      // Keep the Home preference as the scene strip appears above the scale.
      await button('videoEditor.app.panelFullHeight').click();
      await expect(height).toHaveAttribute('aria-valuenow', String(dockedMin));
      await button('gallery.videoReview.structurePanel.title').click();
      await dialog
        .locator('.structure-panel')
        .getByRole('button', {
          name: label('gallery.videoReview.structurePanel.newScene'),
          exact: true,
        })
        .click();
      await expect(viewport.locator('.story-slots')).toBeVisible();
      await expect.poll(visibleTracks).toBeGreaterThanOrEqual(24);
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
    `selected cut transition sides drag independently, sync timeline, undo, and settle paused preview ` +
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
        const main = dialog.locator('main');
        const activeCanvas = main
          .locator(
            '[data-ui="gallery.videoReview.cutTransitionCanvas"], ' +
              '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
          )
          .first();
        const elapsed = () => dialog.getByRole('timer').evaluate(readReviewPlaybackTime);
        const frame = async () => {
          const image = await activeCanvas.evaluate((node: HTMLCanvasElement) => node.toDataURL());
          return createHash('sha256').update(image).digest('hex');
        };
        // Cutting seconds 4–6 must move the same source frame from 9 s to 7 s.
        await expect(activeCanvas).toBeVisible();
        const opening = await frame();
        await page.mouse.click(rulerX(9), rulerBox.y + 12);
        await expect.poll(elapsed).toBe(9);
        await expect.poll(frame).not.toBe(opening);
        const sourceFrame = await frame();

        await page.mouse.move(rulerX(4), rulerBox.y + 12);
        await page.mouse.down();
        await page.mouse.move(rulerX(6), rulerBox.y + 12, { steps: 6 });
        await page.mouse.up();
        await dialog.locator('[data-ui="gallery.videoReview.sequenceCut"]').click();
        const clips = dialog.locator('[data-review-clip-target]');
        await expect(clips).toHaveCount(2);
        const seam = dialog.locator('[data-ui="gallery.videoReview.sequenceJoin"]');
        await seam.click();
        await expect(seam).toHaveAttribute('aria-pressed', 'true');
        const join = inspector.locator('[data-ui="gallery.videoReview.sequenceJoinInspector"]');
        const cutTransition = join.locator('[data-ui="gallery.videoReview.cutTransition"]');
        await expect(cutTransition).toBeVisible();
        await cutTransition
          .getByRole('button', { name: label('gallery.videoReview.cutTransition'), exact: true })
          .click();
        const drawer = inspector.locator('[data-ui="gallery.videoReview.presetDrawer"]');
        await drawer
          .getByRole('button', { name: label('gallery.videoReview.cutDissolve'), exact: true })
          .dblclick();
        await expect(drawer).toHaveCount(0);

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
        const seconds = async (input: Locator) =>
          Number((await input.inputValue()).replace(',', '.'));
        const before0 = await seconds(beforeInput);
        const after0 = await seconds(afterInput);
        expect(before0).toBeCloseTo(0.25, 2);
        expect(after0).toBeCloseTo(0.25, 2);
        const joinWindow = dialog.locator('.review-join-window');
        const checkWindow = async (before: number, after: number) => {
          await expect(joinWindow).toBeVisible();
          const lane = (await ruler.boundingBox())!;
          const joinBox = (await seam.boundingBox())!;
          const bounds = (await joinWindow.boundingBox())!;
          const center = joinBox.x + joinBox.width / 2;
          const scale = lane.width / Number(await ruler.getAttribute('aria-valuemax'));
          expect(Math.abs(center - bounds.x - scale * before)).toBeLessThanOrEqual(2);
          expect(Math.abs(bounds.x + bounds.width - center - scale * after)).toBeLessThanOrEqual(2);
          await expect(joinWindow).toHaveCSS('border-left-width', '1px');
          await expect(joinWindow).toHaveCSS('border-right-width', '1px');
          await expect(joinWindow).toHaveCSS('pointer-events', 'none');
        };
        await checkWindow(before0, after0);
        const dragSide = async (input: Locator, initial: number) => {
          await input.hover();
          const box = (await input.boundingBox())!;
          await page.mouse.down();
          await page.mouse.move(box.x + box.width / 2 + 48, box.y + box.height / 2, { steps: 6 });
          await page.mouse.up();
          await expect.poll(() => seconds(input)).toBeGreaterThan(initial + 0.1);
          await expect(cutTransition).toHaveAttribute('aria-busy', 'false');
          return seconds(input);
        };
        const beforeDragged = await dragSide(beforeInput, before0);
        expect(await seconds(afterInput)).toBeCloseTo(after0, 3);
        await checkWindow(beforeDragged, after0);
        const afterDragged = await dragSide(afterInput, after0);
        expect(await seconds(beforeInput)).toBeCloseTo(beforeDragged, 3);
        await checkWindow(beforeDragged, afterDragged);
        await beforeInput.fill('0.6');
        await beforeInput.press('Enter');
        await expect(cutTransition).toHaveAttribute('aria-busy', 'false');
        await expect.poll(() => seconds(beforeInput)).toBeCloseTo(0.6, 2);
        expect(await seconds(afterInput)).toBeCloseTo(afterDragged, 2);
        await checkWindow(0.6, afterDragged);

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
          const iconSize = viewportFolded ? 14 : 16;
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
          expect(Math.abs(svgBox.width - iconSize), `${toggleId} icon width`).toBeLessThanOrEqual(
            0.5
          );
          expect(Math.abs(svgBox.height - iconSize), `${toggleId} icon height`).toBeLessThanOrEqual(
            0.5
          );
          expect(
            Math.abs(svgCss.width - iconSize),
            `${toggleId} computed width`
          ).toBeLessThanOrEqual(0.5);
          expect(
            Math.abs(svgCss.height - iconSize),
            `${toggleId} computed height`
          ).toBeLessThanOrEqual(0.5);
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

        for (const [before, after] of [
          [beforeDragged, afterDragged],
          [beforeDragged, after0],
          [before0, after0],
        ] as const) {
          await button('gallery.videoReview.undo').click();
          await expect.poll(() => seconds(beforeInput)).toBeCloseTo(before, 2);
          await expect.poll(() => seconds(afterInput)).toBeCloseTo(after, 2);
          await checkWindow(before, after);
        }

        const video = dialog.locator('video').first();
        const play = toolbar.locator('[data-play-toggle]');
        const expectPausedPreviewSettled = async (seekTime: number) => {
          const settledRuler = (await ruler.boundingBox())!;
          const resultDuration = Number(await ruler.getAttribute('aria-valuemax'));
          await page.mouse.click(
            settledRuler.x + (settledRuler.width * seekTime) / resultDuration,
            settledRuler.y + 12
          );
          await expect.poll(elapsed).toBe(seekTime);
          await expect(play).toHaveAttribute('data-playing', 'false');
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

        await expectPausedPreviewSettled(4);
        await page.screenshot({
          path: info.outputPath('cut-inside-paused-preview.png'),
          fullPage: false,
        });

        await expectPausedPreviewSettled(7.0);
        await expect.poll(frame).toBe(sourceFrame);
      } finally {
        host.server.closeAllConnections();
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
}

test('clip sound disclosures keep the neighbouring inspector column stationary', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  const host = await startHostServer();
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'light' },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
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
    const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
    const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
    const resize = dialog.getByRole('separator', {
      name: label('videoEditor.sidebar.resizeInspector'),
    });
    await resize.press('End');
    await dialog.getByRole('button', { name: /^beta-v1\.webm ·/u }).click();
    await inspector
      .getByRole('tab', { name: label('videoEditor.sidebar.inspectorGroupAudio') })
      .click();
    const sound = inspector.locator('[data-ui="gallery.videoReview.sequenceClipSound"]');
    const header = (name: string) => sound.locator('summary').filter({ hasText: name }).first();
    const mixer = header(label('gallery.videoReview.audioOriginal'));
    const fades = header(label('gallery.videoReview.audioFades'));
    const detach = header(label('gallery.videoReview.sequenceDetach'));
    await expect(detach).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const position = (group: Locator) =>
      group.evaluate((node) => {
        const panel = node.closest('[role="tabpanel"]')!;
        const box = node.getBoundingClientRect();
        const origin = panel.getBoundingClientRect();
        return { x: box.left - origin.left, y: box.top - origin.top + panel.scrollTop };
      });
    const chevronX = (summary: Locator) =>
      summary.locator(':scope > svg:last-child').evaluate(async (node) => {
        // A rotating square has a wider bounding box until the disclosure transition ends.
        await Promise.all(node.getAnimations().map((animation) => animation.finished));
        return node.getBoundingClientRect().x;
      });
    expect(await chevronX(mixer)).toBe(await chevronX(detach));
    const mute = sound.locator('.review-mixer-mute');
    const muteBox = (await mute.boundingBox())!;
    expect(muteBox.x + muteBox.width).toBeLessThanOrEqual(await chevronX(mixer));
    await mixer.click();
    await expect(mixer.locator('..')).not.toHaveAttribute('open', '');
    await expect(mute).toBeVisible();
    expect(await chevronX(mixer)).toBe(await chevronX(detach));
    await expect(fades.locator('..')).toHaveAttribute('open', '');
    const before = await position(detach);
    expect(before.x).toBe((await position(mixer)).x);
    expect((await position(fades)).x).toBeGreaterThan(before.x);
    await fades.click();
    await expect(fades.locator('..')).not.toHaveAttribute('open', '');
    expect(await position(detach)).toEqual(before);
    await fades.press('Enter');
    await expect(fades.locator('..')).toHaveAttribute('open', '');
    expect(await position(detach)).toEqual(before);
    await mixer.click();
    await expect(mixer.locator('..')).toHaveAttribute('open', '');
    await expect(detach).toBeVisible();
    await expect(fades).toBeVisible();
    await page.screenshot({
      path: info.outputPath('inspector-independent-groups.png'),
      fullPage: false,
    });
    const exerciseColumns = async (container: Locator, threshold: number) => {
      const width = () => container.evaluate((node) => node.clientWidth);
      // Two columns with 12px disclosure padding reach the dial's 280px field width.
      const dialBoundary = 2 * (280 + 24) + 16;
      const targets = [threshold - 1, threshold, threshold + 1];
      if (container === sound) targets.push(dialBoundary - 1, dialBoundary, dialBoundary + 1);
      for (const target of targets) {
        const handle = (await resize.boundingBox())!;
        const x = handle.x + handle.width / 2;
        const y = handle.y + 12;
        const delta = target - (await width());
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x - delta, y);
        await page.mouse.up();
        await expect.poll(width).toBe(target);
        await expect
          .poll(() =>
            container.evaluate((node) => {
              const columns = [...node.children].map((child) => child.getBoundingClientRect().x);
              return new Set(columns).size;
            })
          )
          .toBe(target < threshold ? 1 : 2);
        await expect
          .poll(() => container.evaluate((node) => node.scrollWidth - node.clientWidth))
          .toBe(0);
        if (container === sound) {
          const wrapped = await sound
            .locator('.sniptale-parameter-name:visible')
            .evaluateAll((nodes) =>
              nodes
                .filter((node) => {
                  const text = node.querySelector(':scope > span:first-child');
                  if (!text?.firstChild) return false;
                  const range = document.createRange();
                  range.selectNodeContents(text.firstChild);
                  return new Set([...range.getClientRects()].map((box) => box.top)).size > 1;
                })
                .map((node) => node.textContent)
            );
          expect(wrapped).toEqual([]);
          const range = sound.locator('input[type="range"]').first();
          // The slider must leave at least two control widths for dragging.
          const sizes = await range.evaluate((input) => ({
            width: input.clientWidth,
            height: input.closest('.sniptale-numeric-dial')!.clientHeight,
          }));
          expect(sizes.width).toBeGreaterThanOrEqual(2 * sizes.height);
        }
        const group = container.locator('.sniptale-inspector-column').first();
        const rows = await group.locator('.sniptale-parameter-row:visible').evaluateAll((fields) =>
          fields.flatMap((field) => {
            const label = field.querySelector(':scope > .sniptale-parameter-name');
            const value = field.querySelector(':scope > .sniptale-parameter-value');
            if (!label || !value) return [];
            const a = label.getBoundingClientRect();
            const b = value.getBoundingClientRect();
            return [
              {
                label: label.textContent,
                left: a.left,
                value: b.left,
                end: b.right,
                centre: a.top + a.height / 2 - b.top - b.height / 2,
              },
            ];
          })
        );
        expect(rows.length).toBeGreaterThanOrEqual(2);
        for (const row of rows) {
          expect(row.left, row.label ?? '').toBeCloseTo(rows[0]!.left, 0);
          expect(row.value, row.label ?? '').toBeCloseTo(rows[0]!.value, 0);
          expect(row.end, row.label ?? '').toBeCloseTo(rows[0]!.end, 0);
          expect(row.centre, row.label ?? '').toBeCloseTo(0, 0);
        }
        await inspector.screenshot({ path: info.outputPath('inspector-' + target + '.png') });
      }
    };
    await exerciseColumns(sound, 524);
    await inspector.locator('[role="tab"][aria-controls$="-clip-framing"]').click();
    const placement = inspector.locator('[data-ui="gallery.videoReview.clipFraming"]');
    const auto = placement.getByRole('button', {
      name: label('gallery.videoReview.sequenceAuto'),
      exact: true,
    });
    const inherited = label('gallery.videoReview.framingAutoFit').replace(
      '{fit}',
      label('gallery.videoReview.sequenceFit')
    );
    await resize.press('End');
    await expect(auto).toHaveAttribute('aria-pressed', 'true');
    await expect(auto).toHaveAccessibleDescription(inherited);
    const description = placement.getByText(inherited, { exact: true });
    await expect(description).toHaveCount(1);
    await expect(description).toBeHidden();
    await inspector
      .getByRole('tab', { name: label('videoEditor.sidebar.inspectorGroupTiming') })
      .click();
    const timing = inspector
      .locator('[role="tabpanel"][data-section="timing"] .review-inspector-columns')
      .first();
    await exerciseColumns(timing, 656);
    await expect(timing.locator('[data-ramp-duration]')).toHaveCount(0);
    await expect(
      timing.getByRole('textbox', { name: label('gallery.videoReview.rampDuration') })
    ).toHaveCount(0);
    await expect(
      timing
        .locator('summary')
        .filter({ hasText: label('gallery.videoReview.clipTimingExact') })
        .locator('..')
    ).not.toHaveAttribute('open', '');
    await resize.press('Home');
    await inspector.screenshot({ path: info.outputPath('clip-narrow.png') });
    await resize.press('End');
    await inspector.screenshot({ path: info.outputPath('clip-wide.png') });
  } finally {
    host.server.closeAllConnections();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

async function checkStoryColumns(
  inspector: Locator,
  resize: Locator,
  panel: Locator,
  note: Locator,
  target: number
) {
  const page = inspector.page();
  const box = (await resize.boundingBox())!;
  const x = box.x + box.width / 2;
  const delta = (await inspector.boundingBox())!.width - target;
  await page.mouse.move(x, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(x + delta, box.y + 12);
  await page.mouse.up();
  await expect.poll(async () => (await inspector.boundingBox())!.width).toBe(target);
  const chapters = panel.locator('summary').filter({
    hasText: translate('gallery.videoReview.structurePanel.chapters', 'en'),
  });
  const tasks = panel.locator('summary').filter({
    hasText: translate('gallery.videoReview.comments', 'en'),
  });
  const start = (await note.boundingBox())!;
  expect((await chapters.boundingBox())!.x).toBeGreaterThan(start.x + start.width);
  // With both first groups empty, neither hint should force a second line.
  expect((await chapters.boundingBox())!.y).toBe((await tasks.boundingBox())!.y);
  await chapters.press('Enter');
  await expect(chapters.locator('..')).toHaveAttribute('open', '');
  await expect.poll(() => note.boundingBox()).toEqual(start);
  const select = chapters.locator('..').getByRole('button', {
    name: translate('gallery.videoReview.structurePanel.chapterSource', 'en'),
    exact: true,
  });
  await expect(select).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(
    await select
      .locator('.truncate')
      .first()
      .evaluate((n) => n.scrollWidth <= n.clientWidth)
  ).toBe(true);
  await chapters.press('Enter');
  await expect(chapters.locator('..')).not.toHaveAttribute('open', '');
  expect(await note.boundingBox()).toEqual(start);
}

async function checkStructurePresentation(inspector: Locator, toggle: Locator, resize: Locator) {
  const page = inspector.page();
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  await page
    .getByRole('button', { name: label('gallery.videoReview.structurePanel.title'), exact: true })
    .click();
  await resize.press('End');
  await toggle.click();
  const panel = inspector.locator('.structure-panel');
  const scene = panel.getByRole('button', {
    name: label('gallery.videoReview.structurePanel.newScene'),
    exact: true,
  });
  const marker = panel.getByRole('button', {
    name: label('gallery.videoReview.structurePanel.add'),
    exact: true,
  });
  await expect(marker).toHaveAttribute('aria-keyshortcuts', 'M');
  await page.evaluate(() => document.fonts.ready);
  const measure = (button: Locator) =>
    button.evaluate((element) => {
      const group = element.closest('details')!.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      const icon = element.querySelector('svg')!;
      const glyph = icon.getBoundingClientRect();
      const hint = element.closest('details')!.querySelector('p')!.getBoundingClientRect();
      return {
        icon: glyph.width,
        height: glyph.height,
        offset: glyph.left - group.left,
        top: glyph.top - group.top,
        stroke: getComputedStyle(icon).strokeWidth,
        width: box.width,
        row: box.height,
        hint: hint.top - box.bottom,
        bottom: Math.round(group.bottom - hint.bottom),
      };
    });
  const header = panel.getByRole('heading', {
    name: label('gallery.videoReview.structurePanel.title'),
    exact: true,
  });
  await expect(header.locator('svg.lucide-clapperboard')).toHaveCSS('width', '18px');
  const primary = await measure(scene);
  expect(await measure(marker)).toEqual(primary);
  expect(primary.icon).toBe(16);
  await expect(
    panel.locator('.story-scroll > .review-inspector-columns summary:visible')
  ).toHaveCount(4);
  const duration = panel.locator('.story-footer time');
  const all = panel.locator('.story-footer button');
  for (const key of ['Home', 'End']) {
    await resize.press(key);
    const fit = (await all.boundingBox())!;
    const time = (await duration.boundingBox())!;
    expect(time.y + time.height / 2).toBeCloseTo(fit.y + fit.height / 2, 0);
    expect(time.x - fit.x - fit.width).toBeLessThan(time.width * 2);
  }
  const tasks = panel.locator('summary').filter({ hasText: label('gallery.videoReview.comments') });
  await tasks.press('Enter');
  const add = panel.locator('[data-ui="gallery.videoReview.feedAddComment"]');
  await expect(add).toBeVisible();
  await add.click();
  const composer = panel.locator('textarea.review-note-editor');
  await expect(composer).toBeFocused();
  await composer.fill('Check the cut');
  await composer.press('Enter');
  const note = panel.locator('[data-note-row]').filter({ hasText: 'Check the cut' });
  await expect(note).toBeVisible();
  await expect(header).toBeVisible();
  await expect(inspector.locator('[data-note-row]')).toHaveCount(1);
  await note.dblclick();
  await expect(composer).toBeFocused();
  await composer.fill('Unconfirmed change');
  await composer.press('Escape');
  await expect(note).toBeFocused();
  await expect(scene).toBeVisible();
  await expect(panel.locator('.review-note-text')).toHaveText('Check the cut');
  for (const width of [668, 548]) {
    await checkStoryColumns(inspector, resize, panel, note, width);
  }
  await resize.press('End');
  await toggle.click();
  await panel.locator('.story-head button').first().click();
  await page.locator('[data-ui="gallery.videoReview.previewSettings"]').first().click();
  await toggle.click();
  const settings = inspector.locator('[data-ui="gallery.videoReview.previewInspector"]');
  for (const name of ['projectSound', 'projectInfo']) {
    const block = settings.locator('[data-ui="gallery.videoReview.' + name + '"]');
    const group = block.locator('xpath=ancestor::details[1]');
    if (!(await group.evaluate((node) => node.hasAttribute('open'))))
      await group.locator(':scope > summary').click();
    const label = group.locator(':scope > summary h3');
    const first = block.locator('.sniptale-parameter-name, h3').first();
    await expect(first).toBeVisible();
    expect((await first.boundingBox())!.x, name).toBeCloseTo((await label.boundingBox())!.x, 0);
  }
  await toggle.click();
}

test('track and clip presentations share local choices across clips and browser reload', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  const host = await startHostServer();
  const url = host.origin + GALLERY_HARNESS_PATH;
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en' },
    });
    await page.goto(url);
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
    const inspector = page.locator('[data-ui="gallery.videoReview.inspector"]');
    const toggle = inspector.locator(
      '[data-ui="gallery.videoReview.inspectorPresentation"]:visible'
    );
    const track = (key: string) =>
      page.locator('[data-review-header-track="' + key + '"] [data-review-track-select]').first();
    const resize = page.getByRole('separator', {
      name: label('videoEditor.sidebar.resizeInspector'),
    });
    await checkStructurePresentation(inspector, toggle, resize);
    await track('cursorMotion').click();
    const appearance = inspector.getByRole('tab', {
      name: label('videoEditor.effectsLibrary.objectAppearance'),
      exact: true,
    });
    await appearance.click();
    const palette = inspector.locator('[data-ui="gallery.videoReview.cursorStyleFields"]');
    for (const key of ['Home', 'End']) {
      await resize.press(key);
      await expect(palette).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const positions = await palette
        .locator('.sniptale-parameter-row:visible')
        .evaluateAll((rows) =>
          rows.map((row) => {
            const label = row
              .querySelector(':scope > .sniptale-parameter-name')!
              .getBoundingClientRect();
            const field = row
              .querySelector(':scope > .sniptale-parameter-value')!
              .getBoundingClientRect();
            return [
              label.left,
              field.left,
              field.right,
              label.top + label.height / 2 - field.top - field.height / 2,
            ];
          })
        );
      expect(positions.length).toBeGreaterThanOrEqual(5);
      for (const row of positions) {
        expect(row.slice(0, 3)).toEqual(positions[0]!.slice(0, 3));
        expect(row[3]).toBeCloseTo(0, 0);
      }
    }
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const list = inspector.locator('[data-section="list"] h3 button');
    await expect(list).toHaveAttribute('aria-expanded', 'true');
    const top = await palette.evaluate((el) => el.getBoundingClientRect().top);
    await list.click();
    await expect(list).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(() => palette.evaluate((el) => el.getBoundingClientRect().top)).toBe(top);
    await toggle.click();
    await expect(appearance).toHaveAttribute('aria-selected', 'true');
    await toggle.click();
    await expect(list).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await track('source').click();
    const plane = page.locator('[data-ui="gallery.videoReview.timePlane"]');
    const ruler = plane.locator('[data-ui="gallery.videoReview.ruler"]');
    const box = (await ruler.boundingBox())!;
    await ruler.click({ position: { x: box.width / 3, y: 12 } });
    const clips = page.locator('[data-review-video-clip]');
    await clips.first().click();
    await page.locator('[data-ui="gallery.videoReview.sequenceSplit"]').first().click();
    await expect(clips).toHaveCount(2);
    const speed = inspector
      .locator('summary')
      .filter({ hasText: label('gallery.videoReview.speedMode') })
      .first();
    await clips.first().click();
    await expect(speed.locator('..')).toHaveAttribute('open', '');
    await speed.click();
    await expect(speed.locator('..')).not.toHaveAttribute('open', '');
    await clips.last().click();
    await expect(speed).toBeVisible();
    await expect(speed.locator('..')).not.toHaveAttribute('open', '');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const saved = await page.evaluate(() => window.__sniptaleHarness!.getStorageState());
    // Each harness page has a new storage mock. Reuse exactly the browser values it saved.
    const reloaded = await page.context().newPage();
    try {
      await page.close();
      await applyHarnessBootstrap(reloaded, { preserveMediaLibrary: true, storage: saved });
      await reloaded.goto(url);
      await reloaded.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await reloaded.locator('[data-ui="gallery.videoReview.enter"]').click();
      const restored = reloaded.locator('[data-ui="gallery.videoReview.inspector"]');
      await reloaded.locator('[data-review-video-clip]').first().click();
      const mode = restored.locator(
        '[data-ui="gallery.videoReview.inspectorPresentation"]:visible'
      );
      await expect(mode).toHaveAttribute('aria-pressed', 'true');
      await mode.click();
      const heading = restored
        .locator('summary')
        .filter({ hasText: label('gallery.videoReview.speedMode') })
        .first();
      await expect(heading).toBeVisible();
      await expect(heading.locator('..')).not.toHaveAttribute('open', '');
      await restored.screenshot({ path: info.outputPath('restored-clip.png') });
    } finally {
      await reloaded.close();
    }
  } finally {
    host.server.closeAllConnections();
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
