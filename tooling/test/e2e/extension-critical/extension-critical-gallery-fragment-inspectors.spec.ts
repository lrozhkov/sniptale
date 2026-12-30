import { expect, test, type Locator, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import { numericControl, openNumericControl } from '../support/inspector-numeric';
import { chooseInspectorValue } from '../support/inspector-utilities';
import {
  addReviewFocus,
  readFixtureReviewWorkspace,
  seedReviewVideo,
} from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import {
  installSpeechPortFixture,
  persistedReviewContent,
  speechModelResponse,
  syntheticSpeechWav,
} from '../support/voiceover-speech-fixture';

const label = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');

async function expectDocumentWidth(page: Page, width: number) {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        width: window.innerWidth,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }))
    )
    .toEqual({ width, overflow: 0 });
}

for (const { width, height, theme } of [
  { width: 1280, height: 560, theme: 'light' },
  { width: 1920, height: 900, theme: 'dark' },
  { width: 1024, height: 560, theme: 'dark' },
] as const) {
  test(`selected item tabs keep their positions at ${width}×${height}`, async ({ page }, info) => {
    const host = await startHostServer();
    try {
      await page.setViewportSize({ width, height });
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': 'ru', 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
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
      await dialog
        .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
        .click();
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.annotationTextAdd'), exact: true })
        .click();
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.annotationTextInspector"]')
      ).toBeVisible();

      const inspector = page.locator('[data-ui="gallery.videoReview.inspector"]');
      const scroll = inspector.locator('.review-inspector-scroll');
      const sections = scroll.locator('[data-ui="gallery.videoReview.inspectorSections"]').first();
      const row = sections.getByRole('tablist').first();
      const toggle = inspector.locator('[data-ui="gallery.videoReview.inspectorPresentation"]');
      const breadcrumb = inspector.locator(
        '[data-ui="gallery.videoReview.selectedHeadingSection"]'
      );
      if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click();
      await expect(sections).toHaveAttribute('data-presentation', 'tabs');
      const contentWidth = () =>
        scroll.evaluate((node) => {
          const style = getComputedStyle(node);
          return node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        });
      const resizeTo = async (target: number) => {
        const change = target - (await contentWidth());
        const handle = (await page
          .getByRole('separator', { name: label('videoEditor.sidebar.resizeInspector') })
          .boundingBox())!;
        await page.mouse.move(handle.x + 2, handle.y + 12);
        await page.mouse.down();
        await page.mouse.move(handle.x + 2 - change, handle.y + 12);
        await page.mouse.up();
        await expect.poll(contentWidth).toBe(target);
      };
      const first = row.getByRole('tab').first();
      const last = row.getByRole('tab').last();
      await expect(row.getByRole('tab')).toHaveCount(4);
      const sampleSelection = async (byKey: boolean) => {
        const target = byKey ? first : last;
        await target.scrollIntoViewIfNeeded();
        await row.evaluate(
          (node, eventName) => {
            const capture = () =>
              [...node.querySelectorAll('[role="tab"]')].flatMap((tab) => {
                const { x, y, width, height } = tab.getBoundingClientRect();
                return [x, y, width, height];
              });
            const baseline = capture();
            node.removeAttribute('data-proof-tab-movement');
            node.addEventListener(
              eventName,
              () => {
                let frame = 0;
                let movement = 0;
                const sample = () => {
                  capture().forEach((value, index) => {
                    movement = Math.max(movement, Math.abs(value - baseline[index]!));
                  });
                  if (++frame < 12) requestAnimationFrame(sample);
                  else node.setAttribute('data-proof-tab-movement', String(movement));
                };
                requestAnimationFrame(sample);
              },
              { once: true, capture: true }
            );
          },
          byKey ? 'keydown' : 'click'
        );
        if (byKey) await last.press('Home');
        else await last.click();
        await expect(target).toHaveAttribute('aria-selected', 'true');
        await expect(target).toBeFocused();
        await expect(row).toHaveAttribute('data-proof-tab-movement', /.+/);
        expect(Number(await row.getAttribute('data-proof-tab-movement'))).toBeLessThanOrEqual(1);
        const caption = target.locator('.review-inspector-tab-label');
        const clipped = await caption.evaluate(
          (node) => node.clientWidth === 0 || node.scrollWidth > node.clientWidth
        );
        if (clipped)
          await expect(breadcrumb).toHaveText((await target.getAttribute('aria-label'))!);
        else await expect(breadcrumb).toHaveCount(0);
      };
      await expect(first).toHaveAttribute('aria-selected', 'true');
      const expectFullCaptions = async () => {
        await expect
          .poll(() =>
            row
              .locator('.review-inspector-tab-label')
              .evaluateAll(
                (nodes) =>
                  nodes.filter(
                    (node) => node.clientWidth > 0 && node.scrollWidth <= node.clientWidth
                  ).length
              )
          )
          .toBe(4);
      };
      await expectFullCaptions();
      if (width === 1920) {
        for (const target of [523, 524, 525]) {
          await resizeTo(target);
          await expectFullCaptions();
          await sampleSelection(false);
          await sampleSelection(true);
        }
      } else {
        await sampleSelection(false);
        await sampleSelection(true);
      }
      await page.mouse.move(0, 0);
      await page.screenshot({ path: info.outputPath('item-tabs.png'), fullPage: false });
      await toggle.click();
      await expect(sections).toHaveAttribute('data-presentation', 'all');
      await expect(row).toHaveCount(0);
      await expect(breadcrumb).toHaveCount(0);
      await toggle.click();
      await expect(first).toHaveAttribute('aria-selected', 'true');
      await expectDocumentWidth(page, width);
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

async function captureInspectorComposition(root: Locator, path: string, page: Page) {
  await expect(root).toBeVisible();
  const inventory = await root.evaluate(async (node) => {
    let scrollOwner: Element | null = node;
    while (scrollOwner && !['auto', 'scroll'].includes(getComputedStyle(scrollOwner).overflowY)) {
      scrollOwner = scrollOwner.parentElement;
    }
    if (!scrollOwner) throw new Error('Inspector panel has no scroll owner');
    scrollOwner.scrollTop = 0;
    await document.fonts.ready;
    const motion = node.closest('[data-nav-body]')?.getAnimations() ?? [];
    await Promise.allSettled(
      motion
        .filter(
          (item) =>
            item instanceof CSSAnimation && item.animationName.startsWith('review-inspector-nav-')
        )
        .map((item) => item.finished)
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
    const ownerBounds = scrollOwner.getBoundingClientRect();
    const panelBounds = node.getBoundingClientRect();
    const left = Math.max(ownerBounds.left, panelBounds.left);
    const right = Math.min(ownerBounds.right, panelBounds.right);
    const rows = [...node.querySelectorAll('.sniptale-parameter-row')].flatMap((row) => {
      const bounds = row.getBoundingClientRect();
      return bounds.width === 0
        ? []
        : [{ text: row.textContent?.trim(), left: bounds.left, right: bounds.right }];
    });
    return {
      clientWidth: scrollOwner.clientWidth,
      scrollWidth: scrollOwner.scrollWidth,
      left,
      right,
      rows,
    };
  });
  await writeFile(path + '.json', JSON.stringify(inventory, null, 2));
  expect(inventory.scrollWidth).toBeLessThanOrEqual(inventory.clientWidth + 1);
  expect(inventory.rows.length).toBeGreaterThan(0);
  for (const row of inventory.rows) {
    expect(row.left, row.text).toBeGreaterThanOrEqual(inventory.left - 1);
    expect(row.right, row.text).toBeLessThanOrEqual(inventory.right + 1);
  }
  await page.screenshot({ path: path + '.png', fullPage: false });
}

for (const theme of ['light', 'dark'] as const) {
  for (const viewport of [
    { width: 1280, height: 560 },
    { width: 1920, height: 900 },
  ]) {
    test(`fragment inspector composition ${theme} ${viewport.width}`, async ({ page }, info) => {
      const host = await startHostServer();
      try {
        await page.setViewportSize(viewport);
        await applyHarnessBootstrap(page, {
          preserveMediaLibrary: true,
          storage: { 'sniptale-locale-preference': 'ru', 'sniptale-theme-preference': theme },
          runtimeResponses: {
            AI_SETTINGS_QUERY: { ...speechModelResponse, scenarioSelection: null },
            AI_SETTINGS_MUTATION: { success: true },
          },
        });
        await page.goto(host.origin + GALLERY_HARNESS_PATH + '?theme=' + theme);
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        await seedReviewVideo(page, 'review-vp8-opus.webm', {
          width: 160,
          height: 90,
          duration: 12,
        });
        await page.reload();
        await installSpeechPortFixture(page);
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
        const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
        const button = (key: Parameters<typeof label>[0]) =>
          dialog.getByRole('button', { name: label(key), exact: true });
        await button('gallery.videoReview.advancedEditing').click();

        const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
        const capture = (name: string, root: Locator) =>
          captureInspectorComposition(root, info.outputPath(name), page);
        const drawer = inspector.locator('[data-ui="gallery.videoReview.presetDrawer"]');
        const settings = dialog.locator('[data-ui="gallery.videoReview.previewSettings"]');
        const preview = inspector.locator('[data-ui="gallery.videoReview.previewInspector"]');
        await settings.click();
        const canvasName = label('gallery.videoReview.canvas');
        await preview.getByRole('tab', { name: canvasName, exact: true }).click();
        const canvas = preview.getByRole('tabpanel', { name: canvasName, exact: true });
        await capture('canvas', canvas);
        if (viewport.width === 1920) {
          const contentWidth = () =>
            canvas.evaluate((node) => {
              const style = getComputedStyle(node);
              return (
                node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
              );
            });
          const delta = 600 - (await contentWidth());
          const handle = (await page
            .getByRole('separator', { name: label('videoEditor.sidebar.resizeInspector') })
            .boundingBox())!;
          await page.mouse.move(handle.x + 2, handle.y + 12);
          await page.mouse.down();
          await page.mouse.move(handle.x + 2 - delta, handle.y + 12);
          await page.mouse.up();
          await expect.poll(contentWidth).toBe(600);
          await capture('canvas-wide', canvas);
        }

        await preview.press('Escape');
        await expect(settings).toBeFocused();
        const clips = dialog.locator('[data-review-video-clip]');
        const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
        const selectInterval = async (start: number, end: number) => {
          await ruler.scrollIntoViewIfNeeded();
          const box = (await ruler.boundingBox())!;
          const duration = Number(await ruler.getAttribute('aria-valuemax'));
          const x = (time: number) => box.x + (box.width * time) / duration;
          await page.mouse.move(x(start), box.y + 12);
          await page.mouse.down();
          await page.mouse.move(x(end), box.y + 12, { steps: 8 });
          await page.mouse.up();
        };
        const source = dialog.locator(
          '[data-review-header-track="source"] [data-review-track-select]'
        );
        await source.click();
        await expect(clips).toHaveCount(1);
        const originalDuration = (await ruler.getAttribute('aria-valuemax'))!;
        await selectInterval(2, 6);
        await dialog.locator('[data-ui="gallery.videoReview.sequenceCut"]').click();
        await expect(clips).toHaveCount(2);
        const join = dialog.locator('[data-ui="gallery.videoReview.sequenceJoin"]');
        await expect(join).toHaveCount(1);
        await join.click();
        const transition = inspector.locator(
          '[data-ui="gallery.videoReview.sequenceJoinInspector"]'
        );
        const trigger = transition.getByRole('button', {
          name: label('gallery.videoReview.cutTransition'),
          exact: true,
        });
        await trigger.click();
        const preset = label('gallery.videoReview.cutDissolve');
        await drawer.getByRole('button', { name: preset, exact: true }).dblclick();
        await expect(drawer).toHaveCount(0);
        await expect(trigger).toContainText(preset);
        await expect(dialog.locator('.review-join-window')).toBeVisible();
        await capture('cutMode', transition);
        const undo = button('gallery.videoReview.undo');
        await undo.click();
        await expect(dialog.locator('.review-join-window')).toHaveCount(0);
        await expect(join).toHaveCount(1);
        await undo.click();
        await expect(join).toHaveCount(0);
        await expect(clips).toHaveCount(1);
        await expect(ruler).toHaveAttribute('aria-valuemax', originalDuration);

        await source.click();
        await selectInterval(2, 6);
        const speed = inspector.locator('[data-ui="gallery.videoReview.sequenceSpeed"]');
        const applySpeed = speed.locator('[data-ui="gallery.videoReview.sequenceSpeedApply"]');
        await expect(applySpeed).toBeDisabled();
        await chooseInspectorValue(
          page,
          speed,
          label('gallery.videoReview.speedNeighbours'),
          label('gallery.videoReview.rampRipple')
        );
        const average = label('gallery.videoReview.rampAverage');
        const rate = await openNumericControl(speed, average);
        await rate.fill('2');
        await rate.press('Enter');
        await expect(applySpeed).toBeEnabled();
        await expect(clips).toHaveCount(1);
        await applySpeed.click();
        await expect(clips).toHaveCount(3);
        await clips.nth(1).click({ position: { x: 22, y: 15 } });
        const timing = inspector.getByRole('tabpanel', {
          name: label('videoEditor.sidebar.inspectorGroupTiming'),
          exact: true,
        });
        await expect(numericControl(timing, average)).toHaveValue('2');
        await expect(timing.locator('[data-ramp-duration]')).toBeVisible();
        await capture('speedMode', timing);
        await undo.click();
        await expect(clips).toHaveCount(1);
        await expect(join).toHaveCount(0);
        await expect(ruler).toHaveAttribute('aria-valuemax', originalDuration);

        await dialog
          .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
          .click();
        await selectInterval(1, 7);
        await button('gallery.videoReview.annotationEffectsAdd').click();
        await drawer.getByRole('button', { name: 'Главная мысль', exact: true }).dblclick();
        const annotation = inspector.locator('[data-ui="gallery.videoReview.annotationInspector"]');
        await expect(drawer).toHaveCount(0);
        await capture('annotation', annotation);
        await undo.click();
        await expect(annotation).toHaveCount(0);

        for (const lane of ['voiceover', 'music'] as const) {
          await dialog
            .locator(`[data-review-header-track="${lane}"] [data-review-track-select]`)
            .click();
          const importName = label(
            lane === 'voiceover'
              ? 'gallery.videoReview.audioImport'
              : 'gallery.videoReview.musicLibrary'
          );
          await dialog
            .locator('[data-ui="gallery.videoReview.timeline"]')
            .getByRole('button', { name: importName, exact: true })
            .click();
          const audioDrawer = drawer.locator('[data-ui="music.library.drawer"]');
          await expect(audioDrawer).toBeVisible();
          await audioDrawer.locator('input[type="file"]').setInputFiles({
            name: 'Длинное пользовательское название звуковой дорожки для проверки границ.wav',
            mimeType: 'audio/wav',
            buffer: syntheticSpeechWav(lane === 'voiceover' ? 3 : 6),
          });
          await expect(audioDrawer).toHaveCount(0);
          await dialog.locator(`[data-audio-lane="${lane}"] [data-audio-id]`).last().click();
          const audio = inspector.locator('[data-ui="gallery.videoReview.audioInspector"]');
          await capture(lane, audio);
          await expect
            .poll(() => inspector.getByRole('heading', { level: 2 }).getAttribute('title'))
            .toContain(label('gallery.videoReview.resultInterval'));
        }

        const music = inspector.locator('[data-ui="gallery.videoReview.audioInspector"]');
        const volume = label('gallery.videoReview.audioClipVolume');
        const level = numericControl(music, volume);
        await (await openNumericControl(music, volume)).fill('75');
        await level.press('Enter');
        await expect
          .poll(async () => (await persistedReviewContent(page))?.audio.music[0]?.volume)
          .toBe(0.75);
        await (await openNumericControl(music, volume)).fill('150');
        await level.press('Escape');
        await expect(level).toHaveValue('75');
        const muteTrack = dialog
          .locator('[data-review-header-track="music"]')
          .getByRole('button', { name: label('gallery.videoReview.audioEnabled'), exact: true });
        // Track visibility and the selected clip's mute switch are independent.
        const musicOutput = async () => {
          const workspace = await readFixtureReviewWorkspace(page);
          return workspace && workspace.advanced.ui.outputVisibility?.music !== false;
        };
        await muteTrack.click();
        await expect(muteTrack).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(musicOutput).toBe(false);
        expect((await persistedReviewContent(page))?.audio.music[0]?.muted).toBe(false);
        await muteTrack.press('Enter');
        await expect(muteTrack).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(musicOutput).toBe(true);
        expect((await persistedReviewContent(page))?.audio.music[0]?.muted).toBe(false);

        await dialog.locator('[data-audio-lane="voiceover"] [data-audio-id]').last().click();
        const speech = inspector.locator('[data-ui="gallery.videoReview.speechPanel"]');
        const recognition = label('gallery.videoReview.recognitionTitle');
        await speech.getByRole('tab', { name: recognition, exact: true }).click();
        const recognitionPanel = speech.getByRole('tabpanel', { name: recognition, exact: true });
        const recognize = recognitionPanel.getByRole('button', {
          name: label('gallery.videoReview.recognitionStart'),
          exact: true,
        });
        await expect(recognize).toBeEnabled();
        await recognize.click();
        await recognitionPanel
          .getByRole('button', {
            name: label('gallery.videoReview.speechConsentContinue'),
            exact: true,
          })
          .click();
        await expect(
          recognitionPanel.locator('[data-ui="gallery.videoReview.textPhrase"]')
        ).toHaveCount(3);
        await capture('recognition', recognitionPanel);

        await addReviewFocus(page, 'ru');
        const zoom = inspector.locator('[data-ui="gallery.videoReview.zoomInspector"]');
        await capture('focus', zoom);
        await settings.click();
        const previewName = label('gallery.videoReview.previewSection');
        await preview.getByRole('tab', { name: previewName, exact: true }).click();
        const previewPanel = preview.getByRole('tabpanel', { name: previewName, exact: true });
        const raster = previewPanel.getByLabel(label('gallery.videoReview.previewActualRaster'));
        await expect(raster).toHaveText(/^[1-9]\d* × [1-9]\d*$/u);
        await expect(raster).toHaveCSS('text-align', 'right');
        await capture('preview', previewPanel);
        await expectDocumentWidth(page, viewport.width);
      } finally {
        host.server.closeAllConnections();
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    });
  }
}

async function captureSettledScreenshot(page: Page, path: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const transitions = document.getAnimations().filter((animation) => {
      if (
        !(animation instanceof CSSTransition) ||
        animation.playState !== 'running' ||
        animation.timeline !== document.timeline ||
        animation.playbackRate <= 0
      ) {
        return false;
      }
      const endTime = animation.effect?.getComputedTiming().endTime;
      if (typeof endTime !== 'number' || !Number.isFinite(endTime)) return false;
      const currentTime = typeof animation.currentTime === 'number' ? animation.currentTime : 0;
      const remaining = (endTime - currentTime) / animation.playbackRate;
      return Number.isFinite(remaining) && remaining <= 1000;
    });
    if (transitions.length > 0) {
      let timer: number | undefined;
      try {
        await Promise.race([
          Promise.allSettled(transitions.map((animation) => animation.finished)),
          new Promise<void>((resolve) => {
            timer = window.setTimeout(resolve, 1000);
          }),
        ]);
      } finally {
        if (timer !== undefined) window.clearTimeout(timer);
      }
    }
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
  });
  await page.screenshot({ path, fullPage: false });
}

for (const variant of [
  { locale: 'ru' as const, theme: 'light' as const, viewport: { width: 1280, height: 560 } },
  { locale: 'en' as const, theme: 'dark' as const, viewport: { width: 1920, height: 900 } },
]) {
  test(
    `inspector header icon and Back, overflow-only titles, and focus modality ` +
      `(${variant.locale}, ${variant.viewport.width}×${variant.viewport.height})`,
    async ({ page }, info) => {
      const host = await startHostServer();
      const tr = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
      try {
        await page.setViewportSize(variant.viewport);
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

        const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
        const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
        const back = inspector.locator('[data-ui="gallery.videoReview.inspectorBack"]');
        const checkHeaderIcon = async (kind: 'shapes' | 'type') => {
          const icon = inspector.locator('header h2 > svg');
          await expect(icon).toHaveCount(1);
          await expect(icon).toBeVisible();
          await expect(icon).toHaveClass(kind === 'type' ? /\blucide-type\b/ : /\blucide-shapes\b/);
          await expect(icon).toHaveAttribute('aria-hidden', 'true');
          await expect(icon).toHaveCSS('width', '18px');
          await expect(icon).toHaveCSS('height', '18px');
          if (kind === 'type') {
            await expect(back).toBeVisible();
            await expect(back.locator('svg.lucide-arrow-left')).toBeVisible();
            await expect
              .poll(() =>
                back.evaluate((button) => {
                  const glyph = button.nextElementSibling?.querySelector('h2 > svg');
                  if (!glyph) return null;
                  return glyph.getBoundingClientRect().left - button.getBoundingClientRect().right;
                })
              )
              .toBe(6);
          } else await expect(back).toHaveCount(0);
        };
        const trackHeading = inspector.locator('[data-ui="gallery.videoReview.trackHeading"]');

        await dialog
          .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
          .click();
        await expect(trackHeading).toBeVisible();
        await checkHeaderIcon('shapes');

        const trackTitle = trackHeading.locator('.review-track-heading-title');
        expect(await trackTitle.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(
          true
        );
        await expect(trackTitle).not.toHaveAttribute('title');

        const longName =
          variant.locale === 'ru'
            ? 'Длинное пользовательское название текстового элемента для проверки границ'
            : 'Long custom text annotation title for overflow-only title verification';
        await dialog
          .getByRole('button', { name: tr('gallery.videoReview.annotationTextAdd'), exact: true })
          .click();
        const textInspector = inspector.locator(
          '[data-ui="gallery.videoReview.annotationTextInspector"]'
        );
        await expect(textInspector).toBeVisible();
        const textInput = textInspector.locator('textarea').first();
        await textInput.fill(longName);
        await textInput.blur();
        await checkHeaderIcon('type');
        await back.click();

        const rowTitle = inspector
          .locator('[data-ui="gallery.videoReview.trackItems"] .review-history-target')
          .first();
        await expect(rowTitle).toBeVisible();
        await expect(rowTitle).toHaveText(longName);
        expect(await rowTitle.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
        await expect(rowTitle).toHaveAttribute('title', longName);
        await captureSettledScreenshot(page, info.outputPath('lane-heading-icon-overflow.png'));

        if (variant.viewport.width === 1920) {
          const resize = dialog.getByRole('separator', {
            name: tr('videoEditor.sidebar.resizeInspector'),
          });
          await resize.press('End');
          await expect
            .poll(() => rowTitle.evaluate((node) => node.scrollWidth <= node.clientWidth))
            .toBe(true);
          await expect(rowTitle).not.toHaveAttribute('title');
          await resize.press('Home');
          await expect
            .poll(() => rowTitle.evaluate((node) => node.scrollWidth > node.clientWidth))
            .toBe(true);
          await expect(rowTitle).toHaveAttribute('title', longName);
        }

        const openRow = inspector
          .locator('[data-ui="gallery.videoReview.trackItems"] .review-track-items-open')
          .first();
        await openRow.click();
        await expect(trackHeading).toHaveCount(0);
        await checkHeaderIcon('type');
        await expect(back).toHaveCSS('outline-style', 'none');
        const selectedTitle = inspector.locator('header h2 .review-track-heading-title');
        if (await selectedTitle.evaluate((node) => node.scrollWidth <= node.clientWidth)) {
          await expect(selectedTitle).not.toHaveAttribute('title');
        } else {
          await expect(selectedTitle).toHaveAttribute('title', /.+/);
        }
        if (variant.viewport.height <= 560) {
          const scroll = inspector.locator('.review-inspector-scroll');
          await scroll.evaluate((node) => {
            node.scrollTop = node.scrollHeight;
          });
          await expect(back).toBeInViewport({ ratio: 1 });
        }
        await captureSettledScreenshot(page, info.outputPath('selected-item-back-pointer.png'));

        await back.click();
        await expect(trackHeading).toBeVisible();
        await checkHeaderIcon('shapes');

        await openRow.focus();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        await expect(openRow).toBeFocused();
        await page.keyboard.press('Enter');
        await checkHeaderIcon('type');
        await expect(back).toBeFocused();
        await expect(back).toHaveCSS('outline-style', 'solid');
        await expect(back).toHaveCSS('outline-width', '2px');
        await captureSettledScreenshot(page, info.outputPath('selected-item-back-keyboard.png'));

        await page.keyboard.press('Escape');
        await expect(trackHeading).toBeVisible();
        await checkHeaderIcon('shapes');
        await expect(openRow).toBeFocused();

        if (variant.viewport.width === 1280) {
          await page.setViewportSize({ width: 1200, height: 560 });
          const workspaceScroll = dialog.locator('[data-ui="gallery.videoReview.workspaceScroll"]');
          await expect
            .poll(() => workspaceScroll.evaluate((node) => node.scrollWidth - node.clientWidth))
            .toBeGreaterThan(0);
          await workspaceScroll.evaluate((node) => {
            node.scrollLeft = node.scrollWidth;
          });
          await expect(trackHeading).toBeInViewport({ ratio: 1 });
          await expectDocumentWidth(page, 1200);
          await captureSettledScreenshot(page, info.outputPath('inspector-below-1280.png'));
        }
      } finally {
        host.server.closeAllConnections();
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
}
