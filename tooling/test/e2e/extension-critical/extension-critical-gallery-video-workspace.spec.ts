import { expect, test, type Page, type Locator } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { VideoMessageType } from '@sniptale/runtime-contracts/video/messages';
import { DEFAULT_VIDEO_SETTINGS } from '@sniptale/runtime-contracts/video/types/defaults';
import {
  DEFAULT_VIDEO_CURSOR_EFFECTS,
  VideoResolutionPreset,
} from '@sniptale/runtime-contracts/video/types/types';
import { parseRuntimeResponseForMessage } from '../../../../apps/extension/src/contracts/messaging/parsers/boundary';
import {
  evaluateInTarget,
  sendRuntimeMessage,
  triggerExtensionAction,
} from '../support/recording-action';
import { openDesignReview } from './extension-critical-page-toolbar.helpers';
import { closeExtensionBrowser, launchExtensionBrowser } from '../support/extension-browser-launch';
import { translate } from '../support/catalog-fixture';
import { startHostServer } from '../support/host-server';
import {
  addReviewFocus,
  seedReviewVideo,
  clickReviewExport,
  expectTimelineSelection,
  recordingCount,
} from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

for (const variant of [
  { locale: 'ru', theme: 'light' },
  { locale: 'en', theme: 'dark' },
] as const) {
  test(`quick editor advanced workspace (${variant.locale}, ${variant.theme})`, async ({
    page,
  }, testInfo) => {
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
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
      await expect(page.locator('html')).toHaveAttribute('data-theme', variant.theme);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(
        page,
        'review-vp8-opus.webm',
        { width: 160, height: 90, duration: 12 },
        false,
        true
      );
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('dialog');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      await expect(button('gallery.videoReview.cutMode')).toBeEnabled();
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.workspaceTools"] button')
      ).toHaveCount(2);
      await expect(button('gallery.videoReview.telemetry')).toHaveAttribute('aria-pressed', 'true');
      await page.screenshot({ path: testInfo.outputPath('basic.png') });
      await button('gallery.videoReview.advancedEditing').click();
      const inspectorTabs = dialog.locator('[data-ui="gallery.videoReview.inspectorNavigation"]');
      const sceneTab = inspectorTabs.getByRole('button', {
        name: label('gallery.videoReview.scene'),
        exact: true,
      });
      const sceneText = sceneTab.locator('span');
      const sceneTextX = (await sceneText.boundingBox())!.x;
      await inspectorTabs
        .getByRole('button', { name: label('gallery.videoReview.comments'), exact: true })
        .click();
      expect((await sceneText.boundingBox())!.x).toBeCloseTo(sceneTextX, 1);
      await sceneTab.click();
      expect((await sceneText.boundingBox())!.x).toBeCloseTo(sceneTextX, 1);
      await expect(sceneTab).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(sceneTab).toHaveCSS('min-height', '36px');
      const laneControls = dialog.locator('[data-ui="gallery.videoReview.trackControls"]');
      await expect(laneControls).toBeInViewport();
      await expect(laneControls.getByRole('button')).toHaveCount(3);
      await button('gallery.videoReview.trackSettings').click();
      const focusSwitch = dialog.locator('[data-review-header-track="zoom"]').getByRole('switch');
      await expect(focusSwitch).toHaveAttribute('aria-checked', 'true');
      for (const track of ['voiceover', 'music']) {
        await expect(
          dialog.locator(`[data-review-header-track="${track}"]`).getByRole('switch')
        ).toHaveAttribute('aria-checked', 'true');
      }
      await button('gallery.videoReview.trackSettings').click();
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.workspaceTools"] button')
      ).toHaveCount(0);
      await expect(button('gallery.videoReview.advancedEditing')).toBeInViewport();
      await expect(
        button('gallery.videoReview.advancedEditing').locator('[data-review-toolbar-label]')
      ).toBeHidden();
      await expect(dialog.locator('[data-ui="gallery.videoReview.audioLane"]')).toHaveCount(3);
      await addReviewFocus(page);
      const undo = button('gallery.videoReview.undo');
      await undo.hover();
      await expect(undo).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(undo).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
      await undo.focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Shift+Tab');
      await expect(undo).toBeFocused();
      await expect(undo).toHaveCSS('outline-width', '2px');

      const zoomRegion = dialog
        .locator('[data-ui="gallery.videoReview.zoomLane"] [role="button"]')
        .first();
      await expectTimelineSelection(zoomRegion);
      await expect(dialog.locator('[data-ui="gallery.videoReview.zoomInspector"]')).toBeVisible();
      await expect(
        dialog.locator('[data-ui="gallery.videoReview.backgroundInspector"]')
      ).toHaveCount(0);
      await button('gallery.videoReview.scene').click();
      await page.mouse.move(0, 0);
      const backgroundKinds = dialog.locator('.review-background-kinds');
      const backgroundNone = backgroundKinds.getByRole('button', {
        name: label('gallery.videoReview.backgroundNone'),
        exact: true,
      });
      const backgroundMode = (await backgroundNone.count())
        ? backgroundNone
        : backgroundKinds.getByRole('button', {
            name: label('gallery.videoReview.background'),
            exact: true,
          });
      await backgroundMode.hover();
      const backgroundHoverSurface =
        (await backgroundMode.getAttribute('aria-haspopup')) === 'listbox'
          ? backgroundMode.locator(
              'xpath=ancestor::*[contains(@class,"sniptale-parameter-row")][1]'
            )
          : backgroundMode;
      await expect(backgroundHoverSurface).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      const image = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 16;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#4488bb';
        context.fillRect(0, 0, 16, 16);
        return canvas.toDataURL('image/png').split(',')[1]!;
      });
      const imageMode = backgroundKinds.getByRole('button', {
        name: label('gallery.videoReview.backgroundImage'),
        exact: true,
      });
      if (await imageMode.count()) await imageMode.click();
      else {
        await backgroundMode.click();
        await page
          .getByRole('option', { name: label('gallery.videoReview.backgroundImage'), exact: true })
          .click();
      }
      await dialog.locator('input[type="file"][accept*="image/png"]').setInputFiles({
        name: 'background.png',
        mimeType: 'image/png',
        buffer: Buffer.from(image, 'base64'),
      });
      await expect(dialog.locator('[data-ui="gallery.videoReview.stage"] img')).toHaveCount(1);
      await dialog
        .getByRole('textbox', {
          name: label('gallery.videoReview.backgroundPadding'),
          exact: true,
        })
        .fill('8');
      await dialog
        .getByRole('textbox', { name: label('gallery.videoReview.backgroundPadding'), exact: true })
        .press('Tab');
      const mode = button('gallery.videoReview.advancedEditing');
      await page.mouse.move(0, 0);
      await expect(mode).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(mode).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
      const idleModeColor = await mode.evaluate((node) => getComputedStyle(node).color);
      await mode.hover();
      await expect(mode).not.toHaveCSS('color', idleModeColor);
      await expect(mode).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
      await expect(mode).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await page.mouse.move(0, 0);
      await expect(mode).toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      const heading = inspector.locator('header h2');
      const titleBox = await heading.boundingBox();
      const closeBox = await button('common.actions.close').boundingBox();
      expect(
        Math.abs(closeBox!.y + closeBox!.height / 2 - titleBox!.y - titleBox!.height / 2)
      ).toBeLessThan(2);
      expect(closeBox!.x).toBeGreaterThan(titleBox!.x + titleBox!.width);
      const format = button('videoEditor.sidebar.canvasFormatLabel');
      const formatRow = format.locator(
        'xpath=ancestor::*[contains(@class,"sniptale-parameter-row")][1]'
      );
      expect((await formatRow.boundingBox())!.height).toBeLessThan(40);
      const padding = inspector.getByRole('textbox', {
        name: label('gallery.videoReview.backgroundPadding'),
        exact: true,
      });
      await expect(padding).toHaveCSS('font-size', '13px');
      await expect(format).toHaveCSS('font-size', '13px');
      await expect(formatRow.locator('.sniptale-parameter-name')).toHaveCSS('font-size', '13px');
      await exerciseWorkspaceAudio(page, dialog, label, (name) => testInfo.outputPath(name));
      const playhead = dialog.locator('[data-ui="gallery.videoReview.playhead"]');
      expect((await playhead.boundingBox())!.height).toBeGreaterThan(150);
      const timePlane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
      await timePlane.focus();
      await page.keyboard.press('Space');
      await expect(button('gallery.videoReview.pause')).toBeVisible();
      await expect(timePlane).toHaveCSS('outline-style', 'none');
      await expect(timePlane).toHaveCSS('box-shadow', 'none');
      await page.keyboard.press('Space');
      await expect(button('gallery.videoReview.addOverlayComment')).toHaveCount(0);
      await expect(button('gallery.videoReview.copyReport')).toHaveCount(0);
      await button('gallery.videoReview.comments').click();
      const addNote = button('gallery.videoReview.addComment').and(dialog.locator('aside button'));
      const noteBounds = (await addNote.boundingBox())!;
      const listBounds = (await dialog.locator('.review-inspector-list').boundingBox())!;
      expect(noteBounds.width).toBeCloseTo(listBounds.width, 0);
      await expect(addNote).toHaveCSS('justify-content', 'center');
      await addNote.click();
      const noteText = dialog.getByRole('textbox', {
        name: label('gallery.videoReview.commentText'),
        exact: true,
      });
      await expect(noteText).toBeFocused();
      await noteText.fill('Discarded draft');
      await dialog
        .getByRole('button', {
          name: label('shared.ui.clearField').replace(
            '{field}',
            label('gallery.videoReview.commentText')
          ),
          exact: true,
        })
        .click();
      await expect(noteText).toHaveValue('');
      await expect(noteText).toBeFocused();
      await expect(button('gallery.videoReview.save')).toBeDisabled();
      await noteText.fill('Explicit note');
      await button('gallery.videoReview.save').click();
      await expect(dialog.locator('.review-inspector-list')).toContainText('Explicit note');
      await page.screenshot({ path: testInfo.outputPath('advanced.png') });
      await page.setViewportSize({ width: 1280, height: 720 });
      await expect(button('common.actions.close')).toBeInViewport();
      await expect(button('gallery.videoReview.advancedEditing')).toBeInViewport();
      const stage = await dialog.locator('[data-ui="gallery.videoReview.stage"]').boundingBox();
      expect(stage!.height).toBeGreaterThan(140);
      const navigation = dialog.locator('[data-ui="gallery.videoReview.inspectorNavigation"]');
      expect((await navigation.boundingBox())!.height).toBeGreaterThanOrEqual(36);
      await expect(
        dialog.locator('.review-inspector-list').getByText('Explicit note', { exact: true })
      ).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath('minimum.png') });
      await button('gallery.videoReview.advancedEditing').click();
      await expect(dialog.locator('[data-ui="gallery.videoReview.stage"] img')).toHaveCount(0);
      await button('common.actions.close').click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await button('gallery.videoReview.advancedEditing').click();
      await expect(dialog.locator('[data-ui="gallery.videoReview.stage"] img')).toHaveCount(1);
      await clickReviewExport(button, 'gallery.videoReview.exportVideo');
      await expect.poll(() => recordingCount(page)).toBe(2);
      await expect(button('common.actions.close')).toBeEnabled();
      await button('common.actions.close').click();
      await expect(page.locator('[data-ui="gallery.videoReview.dialog"]')).toHaveCount(0);
      await expect(page.locator('[data-ui="gallery.videoReview.enter"]')).toBeVisible();
      await page.getByRole('button', { name: label('common.actions.close'), exact: true }).click();
      await expect(page.locator('[data-ui="gallery.videoReview.enter"]')).toHaveCount(0);
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

/** Source controls, imported audio and speed geometry share the Advanced workspace transaction. */
async function exerciseWorkspaceAudio(
  page: Page,
  dialog: Locator,
  label: (key: Parameters<typeof translate>[0]) => string,
  outputPath: (name: string) => string
) {
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  const mute = button('gallery.videoReview.muteSourceAudio');
  const enabledColor = await mute.evaluate((node) => getComputedStyle(node).color);
  await mute.click();
  const restore = button('gallery.videoReview.restoreSourceAudio');
  await expect(restore).toHaveAttribute('aria-pressed', 'false');
  await expect
    .poll(() => restore.evaluate((node) => getComputedStyle(node).color))
    .not.toBe(enabledColor);
  await restore.click();
  await expect(mute).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(0, 0);
  await expect(mute).toHaveCSS('color', enabledColor);
  await dialog
    .locator('[data-ui="gallery.videoReview.inspector"]')
    .locator('[data-ui="gallery.videoReview.canvasSettings"]')
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: outputPath('scene-inspector.png') });
  const trackSettings = button('gallery.videoReview.trackSettings');
  await trackSettings.click();
  for (const track of ['voiceover', 'music'])
    await dialog.locator(`[data-review-header-track="${track}"]`).getByRole('switch').click();
  await trackSettings.click();
  await expect(dialog.locator('[data-ui="gallery.videoReview.audioLane"]')).toHaveCount(1);
  await expect(dialog.locator('[data-audio-lane="music"]')).toHaveCount(0);
  await trackSettings.click();
  for (const track of ['voiceover', 'music'])
    await dialog.locator(`[data-review-header-track="${track}"]`).getByRole('switch').click();
  await trackSettings.click();
  await expect(dialog.locator('[data-audio-lane="music"]')).toBeVisible();

  const headers = dialog.locator('[data-ui="gallery.videoReview.trackHeader"]');
  const originalWave = dialog
    .locator('[data-ui="gallery.videoReview.audioLane"]')
    .first()
    .locator('path');
  await expect
    .poll(async () => (await originalWave.getAttribute('d'))?.length ?? 0)
    .toBeGreaterThan(100);
  const wav = Buffer.alloc(44 + 48000 * 2 * 2);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(48000, 24);
  wav.writeUInt32LE(96000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 0; i < 96000; i++)
    wav.writeInt16LE(
      Math.round(Math.sin((i / 48000) * 440 * Math.PI * 2) * (i < 48000 ? 4000 : 12000)),
      44 + i * 2
    );
  await dialog
    .locator('input[accept="audio/*"]')
    .first()
    .setInputFiles({ name: 'peaks.wav', mimeType: 'audio/wav', buffer: wav });
  const music = dialog.locator('[data-ui="gallery.videoReview.audioLane"]').last();
  await expect
    .poll(async () => (await music.locator('path').getAttribute('d'))?.length ?? 0)
    .toBeGreaterThan(100);
  const audioClip = music.locator('[role="button"]').first();
  await expect(audioClip).toHaveAttribute('title', 'peaks.wav');
  await expect(audioClip).toHaveText('');
  const originalClipBox = (await audioClip.boundingBox())!;
  const handle = audioClip.locator('[data-audio-edge="end"]');
  await expect(handle.locator('span')).toBeVisible();
  const handleBox = (await handle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + 150, handleBox.y + handleBox.height / 2, { steps: 3 });
  expect((await audioClip.boundingBox())!.width).toBeLessThanOrEqual(originalClipBox.width + 1);
  await page.mouse.up();
  expect((await audioClip.boundingBox())!.width).toBeLessThanOrEqual(originalClipBox.width + 1);
  await audioClip.click();
  await expectTimelineSelection(audioClip, audioClip.locator(':scope > div').first());
  const clipMute = button('gallery.videoReview.audioClipMute');
  await clipMute.click();
  await page.mouse.move(0, 0);
  await expect(clipMute).toHaveAttribute('aria-pressed', 'true');
  await expect(clipMute).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await clipMute.hover();
  await expect(clipMute).not.toHaveCSS('border-color', 'rgba(0, 0, 0, 0)');
  await clipMute.click();
  const zoomControl = dialog.getByRole('slider', {
    name: label('videoEditor.timeline.zoom'),
    exact: true,
  });
  await zoomControl.focus();
  await zoomControl.press('End');
  const headerX = (await headers.last().boundingBox())!.x;
  const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
  await viewport.evaluate((node) => {
    node.scrollLeft = 120;
  });
  expect((await headers.last().boundingBox())!.x).toBeCloseTo(headerX, 1);
  await viewport.evaluate((node) => {
    node.scrollLeft = 0;
  });
  await button('gallery.videoReview.fit').click();
  await button('gallery.videoReview.audioImport').first().click();
  const library = page.getByRole('dialog', {
    name: label('gallery.videoReview.musicLibrary'),
    exact: true,
  });
  await library
    .getByRole('button', { name: label('gallery.videoReview.musicFilter'), exact: true })
    .click();
  await expect(page.getByRole('listbox')).toHaveCSS('font-family', /Sniptale Interface/);
  await expect(page.getByRole('listbox')).toHaveCSS('border-radius', '4px');
  await page.screenshot({ path: outputPath('audio-library-menu.png'), fullPage: false });
  await page.keyboard.press('Escape');
  const [voiceFile] = await Promise.all([
    page.waitForEvent('filechooser'),
    library
      .getByRole('button', { name: label('gallery.videoReview.musicUpload'), exact: true })
      .click(),
  ]);
  await voiceFile.setFiles({ name: 'voice.wav', mimeType: 'audio/wav', buffer: wav });
  const voice = dialog.locator('[data-audio-lane="voiceover"] [role="button"]');
  await expect(voice).toHaveCount(1);
  const voiceBefore = (await voice.boundingBox())!;
  await button('gallery.videoReview.speedMode').click();
  const sourceBox = (await dialog
    .locator('[data-ui="gallery.videoReview.sourceLane"]')
    .boundingBox())!;
  await page.mouse.move(sourceBox.x + 1, sourceBox.y + sourceBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(sourceBox.x + sourceBox.width * 0.6, sourceBox.y + sourceBox.height / 2, {
    steps: 4,
  });
  await page.mouse.up();
  await expect
    .poll(async () => (await voice.boundingBox())!.width)
    .toBeGreaterThan(voiceBefore.width * 1.9);
  await button('gallery.videoReview.pointerTool').click();
  await voice.scrollIntoViewIfNeeded();
  const voiceBox = (await voice.boundingBox())!;
  await expect
    .poll(async () => (await voice.locator('path').getAttribute('d'))?.length ?? 0)
    .toBeGreaterThan(100);
  const loudStart = async () =>
    voice.locator('path').evaluate((node) => {
      const bars = [...(node.getAttribute('d') ?? '').matchAll(/M([\d.]+) ([\d.]+)V/g)];
      return Number(bars.find((bar) => Number(bar[2]) < 40)?.[1] ?? -1);
    });
  const voicePeakStart = await loudStart();
  expect(voicePeakStart).toBeGreaterThan(45);
  expect(voicePeakStart).toBeLessThan(55);
  await page.mouse.move(voiceBox.x + voiceBox.width / 2, voiceBox.y + voiceBox.height / 2);
  await page.keyboard.down('Alt');
  await page.mouse.down();
  await page.mouse.move(voiceBox.x + voiceBox.width / 2 + 25, voiceBox.y + voiceBox.height / 2, {
    steps: 3,
  });
  expect((await voice.boundingBox())!.x).toBeGreaterThan(voiceBox.x + 20);
  expect(Math.abs((await loudStart()) - voicePeakStart)).toBeLessThan(1);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.keyboard.up('Alt');
  expect((await voice.boundingBox())!.x).toBeCloseTo(voiceBox.x, 0);
  await page.screenshot({ path: outputPath('voiceover-speed-preview.png') });
}

test('applies same-mode palettes without discarding the video workspace color preview', async ({}, info) => {
  const instance = await launchExtensionBrowser({ viewport: { width: 1280, height: 560 } });
  try {
    const { context, extensionId } = instance;
    const base = `chrome-extension://${extensionId}/apps/extension/src`;
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await page.goto(base + '/gallery/index.html');
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await page.evaluate(() =>
      chrome.storage.local.set({
        'sniptale-locale-preference': 'en',
        'sniptale-theme-preference': 'dark',
      })
    );
    await seedReviewVideo(
      page,
      'review-vp8-opus.webm',
      { width: 160, height: 90, duration: 12 },
      false,
      false,
      undefined,
      undefined,
      { modeChoice: 'manual' }
    );
    const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    const generation = await page.evaluate(() => crypto.randomUUID());
    let revision = 0;
    const change = (selected: 'sniptale' | 'warm' | 'nature', mode = 'dark') =>
      page.evaluate(
        ({ selected, generation, revision, mode }) =>
          chrome.storage.local.set({
            'sniptale-theme-preference': mode,
            'sniptale-interface-palettes': {
              generation,
              revision,
              palettes: {
                schemaVersion: 1,
                dark: { selected, overrides: {} },
                light: { selected: 'neutral', overrides: {} },
              },
            },
          }),
        { selected, generation, revision: ++revision, mode }
      );
    for (const entry of ['gallery', 'tab']) {
      await change('sniptale');
      if (entry === 'gallery') {
        await page.reload();
        await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
        await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      } else {
        await page.setViewportSize({ width: 1920, height: 900 });
        await page.goto(base + '/video-editor/index.html?id=beta-v1-recording');
      }
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      await dialog.locator('[data-ui="gallery.videoReview.modeChoice.advanced"]').click();
      // The advanced editor can present decoded frames without advancing the source video element.
      const clock = dialog.getByRole('timer');
      const play = dialog.locator('[data-play-toggle]').first();
      const stage = dialog.locator('[data-ui="gallery.videoReview.stage"]');
      const movie = await stage.elementHandle();
      if (!movie) throw new Error('Review stage did not mount');
      const presented = () =>
        stage
          .locator('canvas[data-preview-front=true]')
          .first()
          .evaluate((canvas: HTMLCanvasElement) => {
            const ctx = document.createElement('canvas').getContext('2d')!;
            ctx.drawImage(canvas, 0, 0, 64, 36);
            const pixels = ctx.getImageData(0, 0, 64, 36).data;
            if (
              !pixels.some(
                (v, i) => i % 4 === 0 && v > 150 && pixels[i + 1]! < 100 && pixels[i + 2]! < 100
              )
            )
              return null;
            return Array.from(pixels);
          });
      await play.click();
      await expect(clock).toHaveAttribute('aria-label', /^0:0[2-9]\./);
      await play.click();
      await expect.poll(presented).not.toBeNull();
      const before = await clock.getAttribute('aria-label');
      const frame = await presented();
      const surface = dialog.locator('[data-ui="gallery.videoReview.workspaceSurface"]');
      const field = dialog
        .locator('[data-ui="shared.ui.compact-inspector.color-field"]')
        .filter({ hasText: label('gallery.videoReview.workspaceColor') });
      const open = () =>
        field.locator('[data-ui="shared.ui.color-selector.picker-trigger"]').click();
      const hex = page.getByRole('textbox', {
        name: label('shared.ui.colorSelectorHex'),
        exact: true,
      });
      const canvas = () =>
        surface.evaluate((el) =>
          getComputedStyle(el)
            .getPropertyValue('--sniptale-color-surface-canvas')
            .trim()
            .toUpperCase()
        );
      await dialog.locator('[data-ui="gallery.videoReview.previewSettings"]').click();
      await expect(surface).toHaveCSS('background-color', 'rgb(21, 23, 32)');
      await open();
      await hex.fill('#c83456');
      await expect(surface).toHaveCSS('background-color', 'rgb(200, 52, 86)');
      await change('nature');
      await expect.poll(canvas).toBe('#11191B');
      await expect(hex).toBeFocused();
      await expect(surface).toHaveCSS('background-color', 'rgb(200, 52, 86)');
      await page.screenshot({ path: info.outputPath(entry + '-picker.png'), fullPage: false });
      await page.keyboard.press('Escape');
      await expect(surface).toHaveCSS('background-color', 'rgb(17, 25, 27)');
      await open();
      await hex.fill('#123456');
      await page
        .getByRole('button', { name: label('shared.ui.colorSelectorApply'), exact: true })
        .click();
      await change('warm');
      await expect.poll(canvas).toBe('#1E1A18');
      await expect(surface).toHaveCSS('background-color', 'rgb(18, 52, 86)');
      await open();
      await hex.fill('#abcdef');
      await change('warm', 'light');
      await expect(hex).toHaveCount(0);
      await expect(surface).toHaveCSS('background-color', 'rgb(241, 242, 243)');
      await change('warm');
      await expect(surface).toHaveCSS('background-color', 'rgb(18, 52, 86)');
      await dialog
        .getByRole('button', {
          name: label('gallery.videoReview.workspaceColorAutomatic'),
          exact: true,
        })
        .click();
      await expect(surface).toHaveCSS('background-color', 'rgb(30, 26, 24)');
      const inspector = dialog.locator('[data-ui="gallery.videoReview.previewInspector"]');
      await expect(inspector).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(inspector).toBeHidden();
      const fullscreen = dialog.locator('[data-ui="gallery.videoReview.fullscreen"]');
      // Loading an unpacked extension can open a foreground welcome tab.
      await page.bringToFront();
      await expect
        .poll(() => page.evaluate(() => document.hasFocus() && document.fullscreenEnabled))
        .toBe(true);
      await fullscreen.click();
      await expect
        .poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('data-ui')))
        .toBe('gallery.videoReview.previewFrame');
      await change('nature');
      await expect.poll(canvas).toBe('#11191B');
      await page.screenshot({ path: info.outputPath(entry + '-fullscreen.png'), fullPage: false });
      await fullscreen.click();
      await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
      await expect(surface).toHaveCSS('background-color', 'rgb(17, 25, 27)');
      expect(await movie.evaluate((node) => node.isConnected)).toBe(true);
      expect(await clock.getAttribute('aria-label')).toBe(before);
      expect(await presented()).toEqual(frame);
      await play.click();
      await expect.poll(() => clock.getAttribute('aria-label')).not.toBe(before);
      await play.click();
      await page.screenshot({ path: info.outputPath(entry + '-auto.png'), fullPage: false });
    }
  } finally {
    await closeExtensionBrowser(instance, { removeUserDataDir: true });
  }
});

const cursorViewport = { width: 1280, height: 720 };
const cursorPoint = { x: 640, y: 384 };
const cursorBackdrops = ['light', 'dark', 'pattern'] as const;
const cursorColors = {
  default: '#7868ef',
  halo: '#16a34ab3',
  click: '#ef4444cc',
};

async function cursorSwatches(
  page: Page,
  popup: Page,
  mode: 'default' | 'choose' | 'explicit',
  output?: (name: string) => string
) {
  const panel = page.locator('[data-ui="content.toolbar.video-recording.cursor-panel"]');
  const swatch = panel.locator('[data-ui="shared.ui.color-selector.picker-trigger"]');
  await page.locator('[data-ui="content.toolbar.video-recording.cursor-settings"]').click();
  for (const effect of ['halo', 'click'] as const) {
    await panel
      .locator('nav button')
      .nth(effect === 'halo' ? 1 : 0)
      .click();
    await expect(panel.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    const custom = cursorColors[effect];
    if (mode === 'choose') {
      await swatch.click();
      const picker = page.locator('[data-ui="shared.ui.color-selector.picker-layer"]');
      await picker.getByRole('textbox', { name: 'HEX', exact: true }).fill(custom.slice(0, 7));
      const alpha = picker
        .locator('[data-ui="shared.ui.color-selector.opacity"]')
        .getByRole('spinbutton');
      await alpha.fill(effect === 'halo' ? '70' : '80');
      await alpha.press('Enter');
      await picker
        .getByRole('button', { name: translate('shared.ui.colorSelectorApply', 'en'), exact: true })
        .click();
      await expect(picker).toHaveCount(0);
    }
    const color = mode === 'default' ? cursorColors.default : custom;
    await expect
      .poll(() =>
        popup.evaluate(async (key) => {
          const storage = await chrome.storage.local.get('sniptale_video_settings');
          return storage.sniptale_video_settings.recordingSurface.cursorEffects[key];
        }, effect + 'Color')
      )
      .toBe(mode === 'default' ? undefined : custom);
    await expect(swatch).toHaveAttribute('title', color.toUpperCase());
    const sample = await swatch.locator('span').evaluate((node, value) => {
      const probe = document.createElement('span');
      probe.style.backgroundImage = 'linear-gradient(' + value + ', ' + value + ')';
      return getComputedStyle(node).backgroundImage.startsWith(probe.style.backgroundImage + ',');
    }, color);
    expect(sample, effect + ' swatch').toBe(true);
    if (output) {
      await swatch.scrollIntoViewIfNeeded();
      await expect(swatch).toBeInViewport({ ratio: 1 });
      await expect(panel.locator('[data-settings-action="close"]')).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: output(effect), fullPage: false });
    }
  }
  await panel.locator('[data-settings-action="close"]').click();
  await expect(panel).toBeHidden();
}

async function changeCursorPalette(page: Page, mode: 'light' | 'dark', edit?: 'accent' | 'family') {
  await page.bringToFront();
  if (!edit) {
    const group = page.getByRole('group', {
      name: translate('settings.appearance.themeModeLabel', 'en'),
      exact: true,
    });
    const button = group.getByRole('button', {
      name: translate(`settings.appearance.${mode}Option`, 'en'),
      exact: true,
    });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    return;
  }
  await page.locator(`[data-ui="settings.palette.open"][data-mode="${mode}"]`).click();
  if (edit === 'accent') {
    const field = page.locator('[data-ui="settings.palette.field"][data-field="accent"]');
    await field.locator('[data-ui="shared.ui.color-selector.value-trigger"]').click();
    await field.locator('input').fill(mode === 'light' ? '#8F381A' : '#8DEEC2');
    await field.locator('input').press('Enter');
  } else {
    await page.locator('[data-ui="settings.palette.family"][data-family="nature"]').click();
  }
  await page.locator('[data-ui="settings.palette.apply"]').click();
  await expect(page.locator('[data-ui="settings.palette.editor"]')).toBeHidden();
  await expect(page.locator('[data-ui="settings.palette.saved"]')).toBeVisible();
}

// The page supplies the background, codec references and stamp. Only the extension
// paints at the pointer. Hold its actual linear press animation at 25% (opacity 0.7).
async function paintCursorStamp(
  page: Page,
  id: number,
  backdrop: (typeof cursorBackdrops)[number]
) {
  await page.evaluate(
    async ({ id, backdrop, colors, point }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('#cursor-scene')!;
      const ctx = canvas.getContext('2d')!;
      const { x, y } = point;
      if (backdrop === 'pattern') {
        const tiles = ['#ffe766', '#80344f', '#113650', '#72cce2'];
        for (let i = 0; i * 32 - 16 < canvas.width; i++) {
          for (let j = 0; j * 32 - 16 < canvas.height; j++) {
            ctx.fillStyle = tiles[(i + j) % 4]!;
            ctx.fillRect(i * 32 - 16, j * 32 - 16, 32, 32);
          }
        }
      } else {
        ctx.fillStyle = backdrop === 'light' ? '#fff' : '#151720';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      for (const effect of ['halo', 'click'] as const) {
        ctx.globalAlpha = effect === 'halo' ? 1 : 0.7;
        const top = y - (effect === 'halo' ? 56 : 0) - 8;
        ctx.fillStyle = colors.default;
        ctx.fillRect(x + 128 - 8, top, 16, 16);
        ctx.fillStyle = colors[effect];
        ctx.fillRect(x + 256 - 8, top, 16, 16);
      }
      ctx.globalAlpha = 1;
      // The top three bits and the inverse row reject unmarked transition frames.
      const tag = 0b10100000 | id;
      for (let bit = 0; bit < 8; bit++) {
        const white = tag & (1 << bit);
        ctx.fillStyle = white ? '#fff' : '#000';
        ctx.fillRect(x - 128 + bit * 16, y - 160, 16, 16);
        ctx.fillStyle = white ? '#000' : '#fff';
        ctx.fillRect(x - 128 + bit * 16, y - 144, 16, 16);
      }
      for (let tick = 0; tick < 12; tick++) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        ctx.fillStyle = tick % 2 ? '#fff' : '#000';
        ctx.fillRect(x + 16, y - 160, 16, 16);
      }
    },
    { id, backdrop, colors: cursorColors, point: cursorPoint }
  );
}

async function sampleCursorStage(page: Page, explicit: boolean, stage: number, path: string) {
  const halo = page.locator('[data-ui="content.video-recording.spotlight-halo"]');
  const press = page.locator(
    '[data-ui="content.video-recording.spotlight-click"][data-effect="press"]'
  );
  const { x, y } = cursorPoint;
  await page.mouse.move(x + 80, y);
  await page.mouse.click(x, y);
  await press.evaluate(async (node) => {
    const animation = node.getAnimations()[0]!;
    await animation.ready;
    animation.pause();
    animation.currentTime = 300;
    await animation.ready;
  });
  const purple = 'rgb(120, 104, 239)';
  await expect(halo).toHaveCSS('border-top-color', explicit ? 'rgba(22, 163, 74, 0.7)' : purple);
  await expect(halo).toHaveCSS('border-top-width', '8px');
  await expect(halo).toHaveCSS('opacity', '1');
  await expect
    .poll(async () => {
      const rect = await halo.boundingBox();
      return [rect?.x, rect?.y];
    })
    .toEqual([x - 60, y - 60]);
  await expect(press).toHaveCSS('background-color', explicit ? 'rgba(239, 68, 68, 0.8)' : purple);
  await expect(press).toHaveCSS('opacity', '0.7');
  for (const [index, backdrop] of cursorBackdrops.entries()) {
    await paintCursorStamp(page, stage * cursorBackdrops.length + index + 1, backdrop);
  }
  await page.screenshot({ path, fullPage: false });
  await page.locator('#cursor-scene').evaluate((node, point) => {
    (node as HTMLCanvasElement).getContext('2d')!.clearRect(point.x - 128, point.y - 160, 128, 32);
  }, cursorPoint);
  await press.evaluate((node) => node.getAnimations()[0]!.play());
  await expect(press).toHaveCount(0);
}

async function decodeCursorRecording(page: Page, recording: string) {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { Input, BlobSource, ALL_FORMATS, VideoSampleSink } from 'mediabunny';
        globalThis.visitCursorFrames = async (file, visit) => {
          const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
          try {
            const track = await input.getPrimaryVideoTrack();
            if (!track) throw new Error('Missing TAB video track');
            for await (const sample of new VideoSampleSink(track).samples()) {
              const frame = sample.toVideoFrame();
              try { visit(frame, sample.timestamp); }
              finally { frame.close(); sample.close(); }
            }
          } finally { input.dispose(); }
        };`,
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    write: false,
  });
  await page.evaluate(bundle.outputFiles[0]!.text);
  return page.evaluate(
    async ({ recording, point, viewport }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('sniptale-db');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const read = <T>(store: string, key: string) =>
        new Promise<T>((resolve, reject) => {
          const request = db.transaction(store).objectStore(store).get(key);
          request.onsuccess = () =>
            request.result ? resolve(request.result) : reject(new Error('Missing ' + store));
          request.onerror = () => reject(request.error);
        });
      let key: string;
      try {
        const row = await read<{ assetId: string }>('recordings', recording);
        const ref = await read<{ location: { objectKey: string } }>('asset_refs', row.assetId);
        key = ref.location.objectKey;
      } finally {
        db.close();
      }
      const parts = key.split('/');
      const name = parts.pop()!;
      let directory = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle('sniptale-assets');
      for (const part of parts) directory = await directory.getDirectoryHandle(part);
      const file = await (await directory.getFileHandle(name)).getFile();
      const canvas = new OffscreenCanvas(viewport.width, viewport.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      const { x, y } = point;
      const rgb = (left: number, top: number) => {
        const pixels = ctx.getImageData(left - 4, top - 2, 8, 4).data;
        return [0, 1, 2].map((channel) => {
          let sum = 0;
          for (let i = channel; i < pixels.length; i += 4) sum += pixels[i]!;
          return sum / (pixels.length / 4);
        });
      };
      const region = (top: number) => ({
        actual: rgb(x, top),
        backdrop: rgb(x - 128, top),
        standard: rgb(x + 128, top),
        chosen: rgb(x + 256, top),
      });
      type Sample = ReturnType<typeof region>;
      const frames: { id: number; time: number; halo: Sample; click: Sample }[] = [];
      await Reflect.get(window, 'visitCursorFrames')(file, (frame: VideoFrame, time: number) => {
        ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
        const tag = ctx.getImageData(x - 128, y - 160, 128, 32).data;
        let code = 0;
        for (let bit = 0; bit < 8; bit++) {
          const offset = (8 * 128 + bit * 16 + 8) * 4;
          const white = tag[offset]! >= 128;
          if (white === tag[offset + 16 * 128 * 4]! >= 128) return;
          if (white) code |= 1 << bit;
        }
        if (code >> 5 !== 0b101) return;
        frames.push({ id: code & 31, time, halo: region(y - 56), click: region(y) });
      });
      return frames;
    },
    { recording, point: cursorPoint, viewport: cursorViewport }
  );
}

function expectCursorRecording(
  frames: Awaited<ReturnType<typeof decodeCursorRecording>>,
  stages: readonly { explicit: boolean; accent: string }[]
) {
  const distance = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]!));
  const baseline = new Map<string, number[]>();
  let time = -1;
  for (const [stage, { explicit, accent }] of stages.entries()) {
    for (const [index, backdrop] of cursorBackdrops.entries()) {
      const id = stage * cursorBackdrops.length + index + 1;
      const matches = frames.filter((frame) => frame.id === id);
      const description = [id, accent, explicit ? 'explicit' : 'default', backdrop].join(' ');
      expect(matches.length, description).toBeGreaterThan(0);
      const frame = matches[Math.floor(matches.length / 2)]!;
      expect(frame.time, description).toBeGreaterThan(time);
      time = frame.time;
      for (const effect of ['halo', 'click'] as const) {
        const sample = frame[effect];
        const target = explicit ? sample.chosen : sample.standard;
        // Bound codec error by half the measured separation to the nearest
        // competing color on this very frame (other choice or bare page).
        const radius =
          Math.min(distance(sample.standard, sample.chosen), distance(sample.backdrop, target)) / 2;
        const label = description + ' ' + effect;
        expect(distance(sample.actual, target), label).toBeLessThan(radius);
        const key = effect + backdrop;
        const initial = baseline.get(key + explicit);
        if (initial) expect(distance(sample.actual, initial), label).toBeLessThan(radius);
        else baseline.set(key + explicit, sample.actual);
        if (explicit) {
          expect(distance(sample.actual, baseline.get(key + false)!), label).toBeGreaterThan(
            radius
          );
        }
      }
    }
  }
}

test('TAB recording keeps default and translucent cursor colors through live palette changes', async ({}, info) => {
  test.setTimeout(120_000);
  const host = await startHostServer();
  let instance: Awaited<ReturnType<typeof launchExtensionBrowser>> | undefined;
  try {
    instance = await launchExtensionBrowser({ viewport: cursorViewport });
    const { context, extensionId } = instance;
    context.setDefaultTimeout(10_000);
    const { page, popup } = await openDesignReview(
      context,
      extensionId,
      host.origin,
      cursorViewport
    );
    await popup.evaluate(
      (defaults) =>
        chrome.storage.local.set({
          'sniptale-theme-preference': 'light',
          'sniptale-locale-preference': 'en',
          sniptale_video_ui_state: { captureMode: 'TAB', viewportPresetId: null },
          sniptale_video_settings: defaults,
        }),
      {
        ...DEFAULT_VIDEO_SETTINGS,
        microphoneEnabled: false,
        webcamEnabled: false,
        systemAudioEnabled: false,
        warnWithoutMicrophone: false,
        countdownSeconds: 0,
        qualityProfileId: null,
        outputProfile: {
          ...DEFAULT_VIDEO_SETTINGS.outputProfile,
          resolution: VideoResolutionPreset.SOURCE,
        },
        recordingSurface: {
          ...DEFAULT_VIDEO_SETTINGS.recordingSurface,
          cursorSpotlightEnabled: true,
          cursorClickAnimationEnabled: true,
          cursorDimmingEnabled: false,
          cursorEffects: {
            ...DEFAULT_VIDEO_CURSOR_EFFECTS,
            haloSize: 120,
            haloStroke: 8,
            haloGlow: 0,
            haloOpacity: 100,
            clickSize: 120,
            clickDuration: 1200,
            clickEffect: 'press',
            clickEasing: 'linear',
            clickPulses: 1,
          },
        },
      }
    );
    const [settings] = await Promise.all([
      context.waitForEvent('page'),
      popup.evaluate(async () => {
        await chrome.windows.create({
          type: 'normal',
          url: chrome.runtime.getURL(
            'apps/extension/src/settings/index.html?section=interface-browser&view=interface'
          ),
        });
      }),
    ]);
    await settings.setViewportSize(cursorViewport);
    await expect(
      settings.locator('[data-ui="settings.palette.open"][data-mode="light"]')
    ).toBeVisible();
    await page.bringToFront();
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.id = 'cursor-scene';
      canvas.width = innerWidth;
      canvas.height = innerHeight;
      canvas.style.cssText = 'position:fixed;inset:0;z-index:9999;cursor:none;background:white';
      document.body.append(canvas);
    });
    await page.locator('[data-ui="content.toolbar.mode-selector-button"]').click();
    await page.locator('[data-ui="content.toolbar.mode-option.video-recording"]').click();
    const action = await triggerExtensionAction(context, extensionId, page);
    await evaluateInTarget(context, action, 'window.close()').catch(() => undefined);
    await page.bringToFront();
    const read = async () =>
      parseRuntimeResponseForMessage(
        VideoMessageType.GET_RECORDING_STATE,
        await sendRuntimeMessage(popup, { type: VideoMessageType.GET_RECORDING_STATE })
      );
    await page.locator('[data-ui="content.toolbar.video-recording.start"]').click();
    await expect(page.locator('[data-ui="content.toolbar.video-recording.pause"]')).toBeVisible({
      timeout: 30_000,
    });
    const active = { status: 'RECORDING', captureMode: 'TAB', error: null };
    await expect.poll(async () => (await read()).state).toMatchObject(active);
    const stages = [
      { explicit: false, accent: '#4D49C5', change: null },
      {
        explicit: false,
        accent: '#8F381A',
        change: () => changeCursorPalette(settings, 'light', 'accent'),
      },
      {
        explicit: false,
        accent: '#17654C',
        change: () => changeCursorPalette(settings, 'light', 'family'),
      },
      { explicit: false, accent: '#B4B2FF', change: () => changeCursorPalette(settings, 'dark') },
      { explicit: true, accent: '#B4B2FF', change: () => cursorSwatches(page, popup, 'choose') },
      {
        explicit: true,
        accent: '#8DEEC2',
        change: () => changeCursorPalette(settings, 'dark', 'accent'),
      },
      {
        explicit: true,
        accent: '#74E2C1',
        change: () => changeCursorPalette(settings, 'dark', 'family'),
      },
      { explicit: true, accent: '#17654C', change: () => changeCursorPalette(settings, 'light') },
    ];
    const toolbar = page.locator('[data-ui="content.toolbar.root"]');
    for (const [index, stage] of stages.entries()) {
      await stage.change?.();
      await page.bringToFront();
      await expect
        .poll(() =>
          toolbar.evaluate((node) =>
            getComputedStyle(node).getPropertyValue('--sniptale-color-accent').trim().toUpperCase()
          )
        )
        .toBe(stage.accent);
      expect((await read()).state).toMatchObject(active);
      const captureMenu = [0, 3, 4, 7].includes(index);
      await cursorSwatches(
        page,
        popup,
        stage.explicit ? 'explicit' : 'default',
        captureMenu
          ? (name) => info.outputPath('cursor-menu-' + index + '-' + name + '.png')
          : undefined
      );
      await sampleCursorStage(
        page,
        stage.explicit,
        index,
        info.outputPath('cursor-' + index + '.png')
      );
    }
    await page.locator('[data-ui="content.toolbar.video-recording.stop"]').click();
    await expect
      .poll(async () => (await read()).postRecordResult?.primaryRecordingId, { timeout: 30_000 })
      .toBeTruthy();
    const saved = (await read()).postRecordResult!;
    const frames = await decodeCursorRecording(popup, saved.primaryRecordingId);
    await writeFile(
      info.outputPath('decoded-cursor-samples.json'),
      JSON.stringify({
        cursorViewport,
        cursorColors,
        cursorBackdrops,
        stages: stages.map(({ accent, explicit }) => ({ accent, explicit })),
        frames,
      })
    );
    expectCursorRecording(frames, stages);
  } finally {
    if (instance) await closeExtensionBrowser(instance, { removeUserDataDir: true });
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
