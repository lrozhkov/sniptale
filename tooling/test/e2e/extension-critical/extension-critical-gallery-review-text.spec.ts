import { chooseInspectorValue } from '../support/inspector-utilities';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { translate } from '../support/catalog-fixture';
import { seedReviewVideo } from '../support/quick-editor-media-fixture';
import { startHostServer } from '../support/host-server';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';
import {
  installSpeechPortFixture,
  persistedSpeech,
  persistedReviewContent,
  syntheticSpeechWav,
} from '../support/voiceover-speech-fixture';
import {
  installTextPortFixture,
  releaseTextRewrite,
  textModelResponse,
} from '../support/text-rewrite-fixture';

async function parseNativeSubtitles(page: Page, text: string) {
  return page.evaluate(async (content) => {
    const video = document.createElement('video');
    const track = document.createElement('track');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/vtt' }));
    track.src = url;
    video.append(track);
    document.body.append(video);
    track.track.mode = 'hidden';
    try {
      await new Promise<void>((resolve, reject) => {
        track.onload = () => resolve();
        track.onerror = () => reject(new Error('Native WebVTT parser refused downloaded file'));
      });
      return [...(track.track.cues ?? [])].map((cue) => {
        if (!(cue instanceof VTTCue)) throw new Error('Unexpected native subtitle cue');
        return { start: cue.startTime, end: cue.endTime, text: cue.getCueAsHTML().textContent };
      });
    } finally {
      video.remove();
      URL.revokeObjectURL(url);
    }
  }, text);
}

async function checkSubtitles(
  page: Page,
  dialog: Locator,
  label: (key: Parameters<typeof translate>[0]) => string,
  outputPath: (name: string) => string,
  height: number
) {
  const document = dialog.locator('[data-ui="gallery.videoReview.textDocument"]:visible');
  const second = document.locator('[data-ui="gallery.videoReview.textPhrase"]').nth(1);
  const open = second.locator('[data-text-open]');
  await open.click();
  const detail = dialog.locator(
    '[data-ui="gallery.videoReview.textPhraseDrawer"], [data-ui="gallery.videoReview.textSplitDetail"]'
  );
  const literal = 'Вторая фраза — Łukasz 中文 <b>& -->\n\nСледующая строка';
  await detail
    .getByRole('textbox', { name: label('gallery.videoReview.speechText'), exact: true })
    .fill(literal);
  await expect
    .poll(async () => (await persistedReviewContent(page))!.text!.fragments[1]!.text)
    .toBe(literal);
  const before = (await persistedReviewContent(page))!;
  await detail.getByRole('button', { name: label('gallery.videoReview.textPhraseBack') }).click();
  await expect(open).toBeFocused();
  await document.getByRole('searchbox').fill('Вторая');
  await document
    .getByRole('button', { name: label('gallery.videoReview.subtitlesTitle'), exact: true })
    .click();
  const form = dialog.locator('[data-ui="gallery.videoReview.textSubtitles"]');
  await expect(document.locator('xpath=ancestor::*[@inert][1]')).toHaveCount(1);
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.textVoiceBack'), exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({ path: outputPath('subtitles-options.png'), fullPage: false });
  await expect(form).toContainText(
    label('gallery.videoReview.subtitlesCount').replace('{count}', '2')
  );
  await form
    .locator('summary')
    .filter({ hasText: label('gallery.videoReview.subtitlesPreview') })
    .click();
  await expect(form.locator('pre')).toContainText('Первая фраза');
  for (const width of [523, 524, 525]) {
    await resizeInspectorContent(page, dialog, width);
    await dialog
      .getByRole('button', { name: label('gallery.videoReview.subtitlesDownload'), exact: true })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: outputPath(`subtitles-inspector-${width}.png`),
      fullPage: false,
    });
  }
  const launch = dialog.getByRole('button', {
    name: label('gallery.videoReview.subtitlesDownload'),
    exact: true,
  });
  await launch.scrollIntoViewIfNeeded();
  const box = (await launch.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(height);
  const downloaded = page.waitForEvent('download');
  await launch.click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe('subtitles.vtt');
  await file.saveAs(outputPath('subtitles.vtt'));
  const text = await readFile(outputPath('subtitles.vtt'), 'utf8');
  const cues = await parseNativeSubtitles(page, text);
  expect(cues).toHaveLength(2);
  expect(cues.map((cue) => cue.text?.replace(/\u00a0/g, ''))).toEqual(
    before.text!.fragments.map((fragment) => fragment.text)
  );
  expect(cues[0]).toMatchObject({
    start: before.text!.fragments[0]!.start,
    end: before.text!.fragments[0]!.end,
  });
  await expect(launch).toBeEnabled();
  await form
    .getByRole('button', { name: label('gallery.videoReview.subtitlesFormat'), exact: true })
    .click();
  await page.getByRole('option', { name: 'SRT', exact: true }).click();
  await expect(form).toContainText(label('gallery.videoReview.subtitlesOverlap'));
  await form
    .getByRole('switch', { name: label('gallery.videoReview.subtitlesNormalize'), exact: true })
    .click();
  await expect(form).toContainText(label('gallery.videoReview.subtitlesNormalized'));
  const srtDownload = page.waitForEvent('download');
  await launch.click();
  const srt = await srtDownload;
  await srt.saveAs(outputPath('subtitles.srt'));
  expect(await readFile(outputPath('subtitles.srt'), 'utf8')).toContain(
    'Первая фраза\nВторая фраза'
  );
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.textVoiceBack'), exact: true })
    .click();
  await expect(
    document.getByRole('button', { name: label('gallery.videoReview.subtitlesTitle'), exact: true })
  ).toBeFocused();
  await expect(document.getByRole('searchbox')).toHaveValue('Вторая');
  await document.getByRole('searchbox').fill('');
  expect((await persistedReviewContent(page))!.text).toEqual(before.text);
  expect((await persistedReviewContent(page))!.audio).toEqual(before.audio);
}

async function checkFullTextRewrite(
  page: Page,
  dialog: Locator,
  label: (key: Parameters<typeof translate>[0]) => string,
  capture: (name: string) => Promise<unknown>
) {
  const document = dialog.locator('[data-ui="gallery.videoReview.textDocument"]:visible');
  const before = await persistedReviewContent(page);
  await document.getByRole('searchbox').fill('Вторая');
  await expect(document.locator('[data-ui="gallery.videoReview.textPhrase"]')).toHaveCount(1);
  await document
    .getByRole('button', { name: label('gallery.videoReview.textRewriteAll'), exact: true })
    .click();
  const form = dialog.locator('[data-ui="gallery.videoReview.textRewrite"]');
  await expect(form).toContainText(
    label('gallery.videoReview.textRewriteAllScope').replace('{count}', '2')
  );
  await form
    .getByRole('textbox', { name: label('gallery.videoReview.textRewritePrompt'), exact: true })
    .fill('Перепиши весь сценарий');
  await chooseInspectorValue(
    page,
    form,
    label('gallery.videoReview.textRewriteMode'),
    label('gallery.videoReview.textRewriteScript')
  );

  await expect(
    form.getByRole('switch', {
      name: label('gallery.videoReview.textRewriteStructure'),
      exact: true,
    })
  ).toHaveCount(0);
  await form
    .getByRole('switch', { name: label('gallery.videoReview.textRewriteTiming'), exact: true })
    .click();
  const structure = form.getByRole('switch', {
    name: label('gallery.videoReview.textRewriteStructure'),
    exact: true,
  });
  await expect(structure).toHaveAttribute('aria-checked', 'false');
  const rangeLabels = [
    label('gallery.videoReview.textRewriteWindow'),
    label('gallery.videoReview.textRewriteTiming'),
    label('gallery.videoReview.selectionStart'),
    label('gallery.videoReview.selectionEnd'),
  ];
  const rangeStart = form.getByRole('textbox', {
    name: label('gallery.videoReview.selectionStart'),
    exact: true,
  });
  const rangeEnd = form.getByRole('textbox', {
    name: label('gallery.videoReview.selectionEnd'),
    exact: true,
  });
  await rangeStart.scrollIntoViewIfNeeded();
  await expect(rangeStart).toBeInViewport();
  const acceptedStart = await rangeStart.inputValue();
  await rangeStart.fill('1');
  await rangeStart.press('Escape');
  await expect(rangeStart).toHaveValue(acceptedStart);
  await expect(rangeStart).toBeFocused();
  await rangeStart.fill('1');
  await rangeStart.press('Enter');
  await expect(rangeStart).toHaveValue('1');
  await rangeStart.fill(acceptedStart);
  await rangeStart.press('Enter');
  await expect(rangeStart).toHaveValue(acceptedStart);
  const initialWidth = await inspectorContentWidth(dialog);
  for (const width of new Set([initialWidth, 523, 524, 525])) {
    if (width !== initialWidth) await resizeInspectorContent(page, dialog, width);
    await rangeEnd.scrollIntoViewIfNeeded();
    await expect(form.getByText(rangeLabels[0]!, { exact: true })).toBeInViewport();
    await expect(rangeStart).toBeInViewport();
    await expect(rangeEnd).toBeInViewport();
    const labelEdges = await Promise.all(
      rangeLabels.map((text) =>
        form.getByText(text, { exact: true }).evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getBoundingClientRect().left;
        })
      )
    );
    expect(Math.max(...labelEdges) - Math.min(...labelEdges)).toBeLessThanOrEqual(1);
    await capture(`text-rewrite-window-${width}.png`);
  }
  await resizeInspectorContent(page, dialog, initialWidth);
  await structure.click();
  await expect(structure).toHaveAttribute('aria-checked', 'true');
  await capture('text-rewrite-permissions.png');
  await installTextPortFixture(page, true);
  const drawer = dialog.locator('[data-ui="gallery.videoReview.textOperationDrawer"]');
  await drawer
    .locator(':scope > footer')
    .getByRole('button', { name: label('gallery.videoReview.textRewriteStart'), exact: true })
    .click();
  const back = drawer.getByRole('button', {
    name: label('gallery.videoReview.textVoiceBack'),
    exact: true,
  });
  const cancel = form.getByRole('button', { name: label('common.actions.cancel'), exact: true });
  await expect(cancel).toBeVisible();
  await expect(back).toBeDisabled();
  await cancel.press('Escape');
  await expect(drawer).toBeVisible();
  await expect(cancel).toBeVisible();
  await releaseTextRewrite(page);
  await expect(form).toContainText(
    label('gallery.videoReview.textRewritePreview').replace('{count}', '1')
  );
  await form
    .locator('summary')
    .filter({ hasText: label('gallery.videoReview.textRewriteMapping') })
    .click();
  const sourceName = label('gallery.videoReview.textRewriteSource').replace('{index}', '1');
  await expect(form.getByRole('button', { name: sourceName, exact: true })).toHaveCount(2);
  await form
    .getByRole('button', {
      name: label('gallery.videoReview.textRewriteSourceRemove').replace('{index}', '1'),
      exact: true,
    })
    .nth(1)
    .click();
  await form
    .getByRole('button', {
      name: label('gallery.videoReview.textRewriteSourceAdd').replace('{index}', '1'),
      exact: true,
    })
    .click();
  await page.getByRole('option').filter({ hasText: before!.text!.fragments[1]!.text }).click();
  await expect(form.getByRole('button', { name: sourceName, exact: true })).toHaveCount(2);
  await capture('text-rewrite-mapping.png');
  await form
    .getByRole('button', { name: label('gallery.videoReview.textRewriteVariant'), exact: true })
    .click();
  await expect(form).toContainText(label('gallery.videoReview.textRewriteApplied'));
  const after = (await persistedReviewContent(page))!;
  expect(after.audio).toEqual(before!.audio);
  expect(after.text!.fragments.slice(0, 2)).toEqual(before!.text!.fragments);
  expect(after.text!.fragments[2]).toMatchObject({
    showInVideo: false,
    timeDomain: 'result',
    derivedFrom: before!.text!.fragments.map((fragment) => fragment.id),
  });
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.textVoiceBack'), exact: true })
    .click();
  await expect(document.getByRole('searchbox')).toHaveValue('Вторая');
  await document.getByRole('searchbox').fill('');
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
    .click();
  await expect
    .poll(async () => (await persistedReviewContent(page))!.text!.fragments.length)
    .toBe(2);
}

async function checkTextRewrite(
  page: Page,
  dialog: Locator,
  label: (key: Parameters<typeof translate>[0]) => string,
  capture: (name: string) => Promise<unknown>,
  viewportHeight: number
) {
  const before = await persistedReviewContent(page);
  const audio = structuredClone(before!.audio);
  const originalText = before!.text!.fragments[0]!.text;
  const rewrite = dialog.getByRole('button', {
    name: label('gallery.videoReview.textRewriteTitle'),
    exact: true,
  });
  await rewrite.click();
  const form = dialog.locator('[data-ui="gallery.videoReview.textRewrite"]');
  const prompt = form.getByRole('textbox', {
    name: label('gallery.videoReview.textRewritePrompt'),
    exact: true,
  });
  await prompt.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveJSProperty('open', true);
  await expect(form).toHaveCount(0);
  await expect(rewrite).toBeFocused();
  await rewrite.click();
  await expect(form).toBeVisible();
  await expect(form).not.toContainText(
    label('gallery.videoReview.textRewriteSelectedScope').replace('{count}', '1')
  );
  await expect(form).toContainText(label('gallery.videoReview.textRewriteDisclosure'));
  await expect(
    form.getByText(label('gallery.videoReview.textRewriteDisclosure'), { exact: true })
  ).toContainText(/В истории AI|AI history/);
  await expect(form.locator('pre')).toHaveCount(0);
  await expect(dialog.locator('[data-ui="gallery.videoReview.textVoice"]')).toHaveCount(0);
  await expect(
    form.getByRole('switch', { name: label('gallery.videoReview.textRewriteTiming'), exact: true })
  ).toHaveAttribute('aria-checked', 'false');
  await expect(
    form.getByRole('switch', {
      name: label('gallery.videoReview.textRewriteStructure'),
      exact: true,
    })
  ).toHaveCount(0);
  await prompt.fill('Сократи текст');
  const start = form.getByRole('button', {
    name: label('gallery.videoReview.textRewriteStart'),
    exact: true,
  });
  await expect(start).toBeEnabled();
  await capture('text-rewrite-form.png');
  await installTextPortFixture(page, true);
  await start.click();
  const cancel = form.getByRole('button', { name: label('common.actions.cancel'), exact: true });
  await cancel.press('Escape');
  await expect(cancel).toBeVisible();
  await expect(dialog).toHaveJSProperty('open', true);
  await cancel.click();
  await releaseTextRewrite(page);
  await expect(form.locator('svg.animate-spin')).toHaveCount(0);
  await expect(start).toBeEnabled();
  await start.click();
  await expect(form.locator('svg.animate-spin')).toBeVisible();
  await capture('text-rewrite-waiting.png');
  const result = form.getByRole('textbox', {
    name: label('gallery.videoReview.textRewriteResult').replace('{index}', '1'),
    exact: true,
  });
  await expect(result).toHaveValue(`AI: ${originalText}`);
  expect((await persistedReviewContent(page))!.text).toEqual(before!.text);
  const replacement = `Изменено: ${originalText}`;
  await result.fill(replacement);
  const replace = form.getByRole('button', {
    name: label('gallery.videoReview.textRewriteReplace'),
    exact: true,
  });
  await replace.scrollIntoViewIfNeeded();
  const box = (await replace.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(viewportHeight);
  await capture('text-rewrite-preview.png');
  await replace.click();
  await expect(form).toContainText(label('gallery.videoReview.textRewriteApplied'));
  const after = (await persistedReviewContent(page))!;
  expect(after.audio).toEqual(audio);
  expect(after.text!.fragments[0]!.text).toBe(replacement);
  expect(after.text!.fragments[0]!.id).toBe(before!.text!.fragments[0]!.id);
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.textVoiceBack'), exact: true })
    .click();
  await expect(
    dialog.getByRole('button', { name: label('gallery.videoReview.textRewriteTitle'), exact: true })
  ).toBeFocused();
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
    .click();
  await expect(
    dialog.getByRole('textbox', { name: label('gallery.videoReview.speechText'), exact: true })
  ).toHaveValue(originalText);
  await expect.poll(async () => (await persistedReviewContent(page))!.text).toEqual(before!.text);
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.textRewriteTitle'), exact: true })
    .click();
  await form
    .getByRole('textbox', { name: label('gallery.videoReview.textRewritePrompt'), exact: true })
    .fill('Предложи альтернативу');
  await start.click();
  await expect(result).toHaveValue(`AI: ${originalText}`);
  await form
    .getByRole('button', { name: label('gallery.videoReview.textRewriteVariant'), exact: true })
    .click();
  await expect(form).toContainText(label('gallery.videoReview.textRewriteApplied'));
  const alternative = (await persistedReviewContent(page))!;
  expect(alternative.audio).toEqual(audio);
  expect(alternative.text!.fragments.slice(0, 2)).toEqual(before!.text!.fragments);
  expect(alternative.text!.fragments[2]!.showInVideo).toBe(false);
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.textVoiceBack'), exact: true })
    .click();
  await dialog
    .getByRole('button', { name: label('gallery.videoReview.undo'), exact: true })
    .click();
  await expect
    .poll(async () => (await persistedReviewContent(page))!.text!.fragments.length)
    .toBe(2);
  expect((await persistedReviewContent(page))!.text).toEqual(before!.text);
}

async function installTestMicrophone(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      value: async () => {
        const context = new AudioContext();
        const oscillator = context.createOscillator();
        const destination = context.createMediaStreamDestination();
        oscillator.connect(destination);
        oscillator.start();
        return destination.stream;
      },
    });
  });
}

async function checkLocalTakes(
  page: Page,
  voice: Locator,
  takes: Locator,
  label: (key: Parameters<typeof translate>[0]) => string,
  capture: (name: string) => Promise<unknown>
) {
  const button = (key: Parameters<typeof translate>[0]) =>
    voice.getByRole('button', { name: label(key), exact: true });
  const muteSource = voice.getByRole('switch', {
    name: label('gallery.videoReview.textVoiceMuteSource'),
    exact: true,
  });
  await expect(muteSource).toBeEnabled();
  if ((await muteSource.getAttribute('aria-checked')) === 'false') await muteSource.click();
  await button('gallery.videoReview.textVoiceMicrophone').click();
  const recording = voice.locator('[data-ui="gallery.videoReview.textVoiceRecording"]');
  await expect(recording).toBeVisible();
  await expect(recording.locator('dialog')).toHaveCount(0);
  await installTestMicrophone(page);
  await button('videoEditor.app.recordAudioStart').click();
  await expect(recording.getByRole('meter')).toBeVisible();
  await button('videoEditor.app.recordAudioPause').click();
  const dialog = voice.locator('xpath=ancestor::dialog[1]');
  const inspectorWidth = await inspectorContentWidth(dialog);
  for (const width of [420, 640, inspectorWidth]) {
    await resizeInspectorContent(page, dialog, width);
    await expect(recording.getByRole('meter')).toBeVisible();
  }
  await button('videoEditor.app.recordAudioResume').click();
  // MediaRecorder needs elapsed media time to produce an actual decodable take.
  await page.waitForTimeout(1200);
  await button('videoEditor.app.recordAudioStop').click();
  const apply = button('gallery.videoReview.textVoiceLocalSave');
  await expect(apply).toBeEnabled();
  await apply.scrollIntoViewIfNeeded();
  await capture('text-voice-microphone.png');
  await expect(takes).toHaveCount(1);
  await apply.click();
  await expect(takes).toHaveCount(2);
  await button('gallery.videoReview.textVoiceAudioFile').click();
  await button('gallery.videoReview.textVoiceChooseAudio').click();
  const drawer = dialog.locator('[data-ui="music.library.drawer"]');
  await expect(drawer).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await drawer
    .getByRole('button', { name: label('gallery.videoReview.musicUpload'), exact: true })
    .click();
  await (
    await chooser
  ).setFiles({
    name: 'text-gallery.wav',
    mimeType: 'audio/wav',
    buffer: syntheticSpeechWav(1),
  });
  await expect(drawer).toHaveCount(0);
  await expect(takes).toHaveCount(2);
  await voice
    .getByRole('button', { name: label('gallery.videoReview.speechApply'), exact: true })
    .click();
  await expect(takes).toHaveCount(3);
  await button('gallery.videoReview.textVoiceReplaceAudio').click();
  await expect(drawer).toBeVisible();
  await drawer.getByRole('searchbox').fill('text-gallery');
  const row = drawer.getByRole('listitem').filter({ hasText: 'text-gallery.wav' });
  await expect(row).toHaveCount(1);
  const play = drawer.getByRole('button', {
    name: `${label('gallery.videoReview.musicPlay')}: text-gallery.wav`,
    exact: true,
  });
  await play.click();
  await expect(
    drawer.getByRole('button', {
      name: `${label('gallery.videoReview.musicStop')}: text-gallery.wav`,
      exact: true,
    })
  ).toBeVisible();
  await capture('text-voice-gallery.png');
  await row.locator('.review-preset-card').click();
  await drawer.locator('.review-preset-footer-apply').click();
  await expect(drawer).toHaveCount(0);
  await expect(takes).toHaveCount(3);
  await voice
    .getByRole('button', { name: label('gallery.videoReview.speechApply'), exact: true })
    .click();
  await expect(takes).toHaveCount(4);
  for (const width of [420, 640, inspectorWidth]) {
    await resizeInspectorContent(page, dialog, width);
    await expect(takes).toHaveCount(4);
  }
  const persisted = await persistedSpeech(page);
  expect(persisted?.clips.map((clip) => clip.textSnapshot?.kind)).toEqual([
    'ai',
    'microphone',
    'gallery',
    'gallery',
  ]);
  expect(persisted?.clips[3]?.assetId).toBe(persisted?.clips[2]?.assetId);
  const sourceRanges = page.locator('[data-original-audio-lane] button[data-audio-id]');
  await expect(sourceRanges).toHaveCount(4);
  const rectangles = await sourceRanges.evaluateAll((items) =>
    items.map((item) => {
      const { x, y, width, height } = item.getBoundingClientRect();
      return { x, y, width, height };
    })
  );
  for (const [index, rectangle] of rectangles.entries())
    for (const other of rectangles.slice(index + 1)) {
      if (rectangle.x < other.x + other.width && other.x < rectangle.x + rectangle.width)
        expect(
          rectangle.y + rectangle.height <= other.y || other.y + other.height <= rectangle.y
        ).toBe(true);
    }
  const lowest = await sourceRanges.evaluateAll(
    (items) =>
      items.reduce(
        (chosen, item, index) =>
          Number.parseFloat((item as HTMLElement).style.top) > chosen.top
            ? { index, top: Number.parseFloat((item as HTMLElement).style.top) }
            : chosen,
        { index: 0, top: -1 }
      ).index
  );
  await sourceRanges.nth(lowest).scrollIntoViewIfNeeded();
  await expect(sourceRanges.nth(lowest)).toBeInViewport();
  await capture('text-voice-source-mute-rows.png');
  expect(
    persisted?.clips.slice(1).every((clip) => clip.textSnapshot?.text === 'Первая фраза')
  ).toBe(true);
}

async function checkTextGesture(page: Page, block: Locator, undo: Locator, redo: Locator) {
  await page.locator('[data-ui="gallery.videoReview.resizeTimeline"]').press('End');
  await block.scrollIntoViewIfNeeded();
  await block.evaluate((element) => {
    const viewport = element.closest<HTMLElement>(
      '[data-ui="gallery.videoReview.timelineViewport"]'
    )!;
    const ruler = viewport.querySelector<HTMLElement>('[data-ui="gallery.videoReview.rulerRow"]')!;
    viewport.scrollLeft = 0;
    const clip = viewport.getBoundingClientRect();
    const safeTop = Math.max(
      ruler.getBoundingClientRect().bottom,
      ...Array.from(
        viewport.querySelectorAll('[data-review-track-pinned]'),
        (lane) => lane.getBoundingClientRect().bottom
      )
    );
    const block = element.getBoundingClientRect();
    viewport.scrollTop += (block.top + block.bottom - safeTop - clip.bottom) / 2;
  });
  const hitPoint = () =>
    block.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const viewport = element.closest('[data-ui="gallery.videoReview.timelineViewport"]')!;
      const clip = viewport.getBoundingClientRect();
      const left = Math.max(rect.left + 12, clip.left);
      const right = Math.min(rect.right - 12, clip.right);
      const top = Math.max(rect.top, clip.top);
      const bottom = Math.min(rect.bottom, clip.bottom);
      if (left >= right || top >= bottom) return null;
      const point = { x: (left + right) / 2, y: (top + bottom) / 2 };
      return element.contains(document.elementFromPoint(point.x, point.y)) ? point : null;
    });
  await expect.poll(hitPoint).not.toBeNull();
  const initial = (await block.boundingBox())!;
  const start = (await hitPoint())!;
  const drag = async () => {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 30, start.y, { steps: 5 });
  };
  await drag();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(async () => (await block.boundingBox())!.x).toBeCloseTo(initial.x, 0);
  await drag();
  await page.mouse.up();
  await expect.poll(async () => (await block.boundingBox())!.x).toBeGreaterThan(initial.x + 20);
  await undo.click();
  await expect.poll(async () => (await block.boundingBox())!.x).toBeCloseTo(initial.x, 0);
  await redo.click();
  await expect.poll(async () => (await block.boundingBox())!.x).toBeGreaterThan(initial.x + 20);
}

function inspectorContentWidth(dialog: Locator) {
  return dialog.locator('[data-ui="gallery.videoReview.inspector"]').evaluate((element) => {
    const style = getComputedStyle(element);
    return element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  });
}

async function resizeInspectorContent(
  page: Page,
  dialog: Locator,
  width: number,
  content?: Locator
) {
  const readWidth = () =>
    content
      ? content.evaluate((element) => Number.parseFloat(getComputedStyle(element).width))
      : inspectorContentWidth(dialog);
  const current = await readWidth();
  const handle = (await dialog
    .locator('[data-ui="gallery.videoReview.resizeInspector"]')
    .boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 20);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 - (width - current), handle.y + 20, {
    steps: 12,
  });
  await page.mouse.up();
  await expect.poll(readWidth).toBe(width);
}

async function expectTextSearchPlaceholderFits(search: Locator) {
  const { available, caption } = await search.evaluate((node: HTMLInputElement) => {
    const style = getComputedStyle(node);
    const context = node.ownerDocument.createElement('canvas').getContext('2d')!;
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return {
      available: node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      caption: context.measureText(node.placeholder).width,
    };
  });
  expect(available).toBeGreaterThanOrEqual(caption - 1);
}

async function inspectTextSearch(
  document: Locator,
  page: Page,
  locale: 'ru' | 'en',
  screenshot: string
) {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const search = document.getByRole('searchbox');
  const commands = [
    'gallery.videoReview.subtitlesTitle',
    'gallery.videoReview.textFragmentAdd',
  ] as const;
  const searchBox = (await search.boundingBox())!;
  const commandGroup = document.locator('.review-text-document-commands');
  const groupBox = (await commandGroup.boundingBox())!;
  const sharesRow =
    Math.abs(groupBox.y + groupBox.height / 2 - searchBox.y - searchBox.height / 2) <= 1;
  if (sharesRow) {
    expect(groupBox.x).toBeGreaterThan(searchBox.x + searchBox.width);
  } else {
    expect(groupBox.y).toBeGreaterThanOrEqual(searchBox.y + searchBox.height - 1);
  }
  for (const key of commands) {
    const command = commandGroup.getByRole('button', { name: label(key), exact: true });
    const box = (await command.boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - groupBox.y - groupBox.height / 2)).toBeLessThanOrEqual(
      1
    );
    await expect(command).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  }
  await expect(search).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(search).toHaveCSS('border-top-width', '0px');
  const geometry = await search.evaluate((node) => {
    const parent = node.parentElement!;
    const style = getComputedStyle(parent);
    const [iconSlot] = style.gridTemplateColumns.split(' ');
    return {
      width: node.getBoundingClientRect().width,
      available:
        parent.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight) -
        parseFloat(iconSlot!) -
        24,
    };
  });
  expect(Math.abs(geometry.width - geometry.available)).toBeLessThanOrEqual(1);
  await expectTextSearchPlaceholderFits(search);
  const toggle = document.getByRole('button', {
    name: label('gallery.videoReview.textFragmentFilters'),
    exact: true,
  });
  const dot = toggle.locator('.review-history-filter-dot');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).not.toHaveAttribute('data-active', 'true');
  await expect(dot).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('data-active', 'true');
  await expect(dot).toHaveCount(0);
  await search.fill('Длинный поисковый запрос для проверки ширины');
  expect((await search.boundingBox())!.width).toBe(searchBox.width);
  await expect(dot).toBeVisible();
  await expect(toggle).toHaveAttribute(
    'aria-description',
    label('gallery.videoReview.historyFiltersActive')
  );
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).not.toHaveAttribute('data-active', 'true');
  await expect(dot).toBeVisible();
  await expect(search).toHaveValue('Длинный поисковый запрос для проверки ширины');
  await search.hover();
  await document
    .getByRole('button', { name: label('gallery.videoReview.historySearchClear'), exact: true })
    .click();
  await expect(search).toBeFocused();
  await expect(dot).toHaveCount(0);
  await toggle.click();
  await search.focus();
  const activeColor = await toggle.evaluate((node) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--sniptale-color-text-primary)';
    node.append(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return expected;
  });
  await expect(toggle).toHaveCSS('color', activeColor);
  await expect(search).toHaveCSS('outline-style', 'none');
  await page.screenshot({ path: screenshot, fullPage: false });
  await toggle.click();
}

test('subtitle document keeps a multiline phrase selectable through blank lines', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  const host = await startHostServer();
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en' },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    const dialog = page.locator('dialog');
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    await button('gallery.videoReview.advancedEditing').click();
    await dialog.locator('[data-review-header-track="text"] [data-review-track-select]').click();
    await dialog
      .locator('[data-ui="gallery.videoReview.textDocument"]')
      .locator('[data-text-add-trigger]')
      .click();
    const field = dialog.getByRole('textbox', {
      name: label('gallery.videoReview.speechText'),
      exact: true,
    });
    await field.fill('First line\n\nFinal line');
    await dialog.getByRole('button', { name: label('gallery.videoReview.textPhraseBack') }).click();
    const prose = dialog.locator('[data-ui="text-document"]:visible');
    const phrase = prose.locator('[data-text-phrase-id]');
    await expect(phrase).toContainText('Final line');
    await phrase.scrollIntoViewIfNeeded();
    const geometry = await phrase.evaluate((element) => {
      function bounds(start: number, end: number) {
        const range = document.createRange();
        range.setStart(element.firstChild!, start);
        range.setEnd(element.firstChild!, end);
        const { x, y, height } = range.getBoundingClientRect();
        return { x: x + 1, y: y + height / 2 };
      }
      return { first: bounds(0, 5), final: bounds(12, 17) };
    });
    const beforeSelection = (await phrase.boundingBox())!;
    const middle = { x: geometry.first.x + 12, y: (geometry.first.y + geometry.final.y) / 2 };
    await page.mouse.move(middle.x, middle.y);
    const target = await page.evaluate(({ x, y }) => {
      const node = document.elementFromPoint(x, y);
      return {
        cursor: node && getComputedStyle(node).cursor,
        phrase: !!node?.closest('[data-text-phrase-id]'),
      };
    }, middle);
    expect(target).toEqual({ cursor: 'text', phrase: true });
    await page.mouse.move(geometry.first.x, geometry.first.y);
    await page.mouse.down();
    await page.mouse.move(middle.x, middle.y, { steps: 6 });
    await page.mouse.move(geometry.final.x + 39, geometry.final.y, { steps: 6 });
    await page.mouse.up();
    await expect
      .poll(() => page.evaluate(() => window.getSelection()?.toString()))
      .toMatch(/First line\s+Final/);
    await expect(phrase).toHaveAttribute('aria-pressed', 'true');
    expect((await phrase.boundingBox())!.y).toBeCloseTo(beforeSelection.y, 0);
    await page.screenshot({ path: info.outputPath('document-selection.png'), fullPage: false });
    await phrase.press('Enter');
    await expect(field).toHaveValue('First line\n\nFinal line');
    await field.press('Escape');
    await expect(phrase).toBeFocused();

    await dialog
      .locator('[data-ui="gallery.videoReview.textDocument"]')
      .locator('[data-text-add-trigger]')
      .click();
    await field.fill('    Second phrase');
    await button('gallery.videoReview.textPhraseBack').click();
    await expect(phrase).toHaveCount(2);
    const point = (index: number, offset: number) =>
      phrase.nth(index).evaluate((element, position) => {
        const range = document.createRange();
        range.setStart(element.firstChild!, position);
        range.collapse(true);
        const { x, y, height } = range.getBoundingClientRect();
        return { x, y: y + height / 2 };
      }, offset);
    const start = await point(0, 12);
    const indent = await point(1, 2);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(indent.x, indent.y, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(() => page.evaluate(() => window.getSelection()?.toString()))
      .toMatch(/Final line {2}$/);
    await expect(phrase.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(phrase.last()).toHaveAttribute('aria-pressed', 'false');

    await phrase.first().press('Enter');
    await field.fill(
      Array.from(
        { length: 63 },
        (_, index) => `Fragment ${String(index + 1).padStart(2, '0')}`
      ).join(' ')
    );
    await button('gallery.videoReview.textPhraseBack').click();
    await phrase.last().press('Enter');
    const wrappedText =
      'Final marker anchor-64 with a long title in the inspector\nSecond line of the source text';
    await field.fill(wrappedText);
    await button('gallery.videoReview.textPhraseBack').click();
    const wrapped = phrase.last();
    await wrapped.scrollIntoViewIfNeeded();
    const wrappedPoints = await wrapped.evaluate((element) => {
      const text = element.lastChild!;
      function point(start: number, end: number) {
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, end);
        const box = range.getBoundingClientRect();
        return { x: box.x + 1, right: box.right - 1, y: box.y + box.height / 2 };
      }
      const secondLine = text.textContent!.indexOf('\n') + 1;
      return { start: point(0, 5), end: point(secondLine, secondLine + 8) };
    });
    await page.mouse.move(wrappedPoints.start.x, wrappedPoints.start.y);
    await page.mouse.down();
    await page.mouse.move(wrappedPoints.end.right, wrappedPoints.end.y, { steps: 12 });
    await page.mouse.up();
    await expect
      .poll(() => page.evaluate(() => window.getSelection()?.toString()))
      .toMatch(/Final marker anchor-64.*\nSecond/u);
    await expect(wrapped).toHaveAttribute('aria-pressed', 'true');
    await page.screenshot({
      path: info.outputPath('document-wrap-selection.png'),
      fullPage: false,
    });
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

for (const variant of [
  { width: 1280, height: 560, locale: 'ru', theme: 'light' },
  { width: 1920, height: 900, locale: 'en', theme: 'dark' },
] as const) {
  test(`speech footer stays compact at 150% text size and ${variant.width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: variant.width, height: variant.height });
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
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      await dialog.locator('[data-review-header-track="text"] [data-review-track-select]').click();
      await dialog
        .locator('[data-ui="gallery.videoReview.textDocument"] [data-text-add-trigger]')
        .click();
      const phrase = dialog.locator('[data-ui="gallery.videoReview.textPhraseDrawer"]');
      await phrase.getByRole('textbox').fill('Caption');
      await phrase.locator('[data-phrase-form="voice"]').click();
      const footer = dialog.locator('[data-ui="gallery.videoReview.textOperationDrawer"] > footer');
      const generate = footer.getByRole('button', {
        name: label('gallery.videoReview.speechGenerate'),
        exact: true,
      });
      await page.locator('html').evaluate((node) => {
        node.style.fontSize = '150%';
      });
      await expect(generate).toBeInViewport();
      await expect
        .poll(() => generate.evaluate((node) => node.getBoundingClientRect().height))
        .toBe(32);
      await page.screenshot({ path: info.outputPath('speech-footer-150.png'), fullPage: false });
    } finally {
      host.server.closeAllConnections();
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });

  test(`subtitle audio file previews and applies after a rejected upload at ${variant.width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: variant.width, height: variant.height });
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
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const button = (key: Parameters<typeof translate>[0], root = dialog) =>
        root.getByRole('button', { name: label(key), exact: true });
      await button('gallery.videoReview.advancedEditing').click();
      await dialog.locator('[data-review-header-track="text"] [data-review-track-select]').click();
      const document = dialog.locator('[data-ui="gallery.videoReview.textDocument"]:visible');
      await document.locator('[data-text-add-trigger]').click();
      const field = dialog.getByRole('textbox', {
        name: label('gallery.videoReview.speechText'),
        exact: true,
      });
      await field.fill('Narrate this caption.');
      await button('gallery.videoReview.textPhraseBack').click();
      await dialog.locator('[data-ui="text-document"]:visible [data-text-phrase-id]').click();
      await button('gallery.videoReview.speechGenerateSelected', document).click();
      const voice = dialog.locator('[data-ui="gallery.videoReview.textVoice"]');
      await button('gallery.videoReview.textVoiceAudioFile', dialog).click();
      await button('gallery.videoReview.textVoiceChooseAudio', voice).click();
      const library = dialog.getByRole('region').filter({
        has: page.getByRole('heading', {
          name: label('gallery.videoReview.textVoiceAudioGallery'),
          exact: true,
        }),
      });
      await expect(library).toBeVisible();
      await expect(library.getByRole('searchbox')).toBeFocused();
      await expect(
        library.getByText(label('gallery.videoReview.musicLibraryEmpty'), { exact: true })
      ).toBeVisible();
      await expect(button('gallery.videoReview.musicFilter', library)).toHaveCount(0);
      const input = library.locator('input[type="file"]');
      await input.setInputFiles({
        name: 'overrun.wav',
        mimeType: 'audio/wav',
        buffer: syntheticSpeechWav(13),
      });
      await expect(library.getByRole('alert')).toContainText(
        label('gallery.videoReview.textVoiceAudioTooLong')
      );
      const upload = button('gallery.videoReview.musicUpload', library);
      await expect(upload).toHaveCSS('height', '32px');
      expect(
        await upload
          .locator('.review-preset-audio-reference-label')
          .evaluate((node) => node.scrollWidth - node.clientWidth)
      ).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: info.outputPath('subtitle-audio-rejected.png'),
        fullPage: false,
        animations: 'disabled',
      });
      const takes = dialog.locator('[data-audio-lane="voiceover"] [data-audio-id]');
      await expect(takes).toHaveCount(0);
      await input.setInputFiles({
        name: 'caption-audio.wav',
        mimeType: 'audio/wav',
        buffer: syntheticSpeechWav(1),
      });
      await expect(library).toBeHidden();
      const audio = voice.locator('audio');
      await expect
        .poll(() => audio.evaluate((node: HTMLAudioElement) => node.duration))
        .toBeCloseTo(1, 1);
      await audio.evaluate((node: HTMLAudioElement) => node.play());
      await expect
        .poll(() => audio.evaluate((node: HTMLAudioElement) => node.currentTime))
        .toBeGreaterThan(0);
      await expect(takes).toHaveCount(0);
      await button('gallery.videoReview.speechApply', voice).click();
      await expect(takes).toHaveCount(1);
      await expect
        .poll(async () => (await persistedSpeech(page))?.clip.textSnapshot?.kind)
        .toBe('gallery');
      await page.screenshot({
        path: info.outputPath('subtitle-audio-applied.png'),
        fullPage: false,
      });

      await installTestMicrophone(page);
      await button('gallery.videoReview.textVoiceMicrophone', dialog).click();
      const recording = voice.locator('[data-ui="gallery.videoReview.textVoiceRecording"]');
      await expect(voice.locator('audio')).toHaveCount(0);
      const initialWidth = await inspectorContentWidth(dialog);
      const operationDrawer = dialog.locator('[data-ui="gallery.videoReview.textOperationDrawer"]');
      const footer = operationDrawer.locator(':scope > footer');
      for (const width of [523, 524, 525, 640, initialWidth]) {
        await resizeInspectorContent(page, dialog, width);
        const bounds = (await operationDrawer.boundingBox())!;
        const setup = recording.locator('[data-ui="audio-recording.setup"]');
        const buttonBounds = (await button(
          'videoEditor.app.recordAudioStart',
          footer
        ).boundingBox())!;
        const setupBounds = (await setup.boundingBox())!;
        expect(setupBounds.x).toBeGreaterThanOrEqual(bounds.x - 1);
        expect(buttonBounds.x + buttonBounds.width).toBeLessThanOrEqual(
          bounds.x + bounds.width + 1
        );
        if (width === 640) {
          const level = (await recording.locator('.review-voiceover-meter-strip').boundingBox())!;
          expect(level.x).toBeGreaterThanOrEqual(setupBounds.x + setupBounds.width - 1);
          expect(level.x + level.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
          await page.screenshot({
            path: info.outputPath('subtitle-microphone-wide.png'),
            fullPage: false,
            animations: 'disabled',
          });
        }
      }
      const start = button('videoEditor.app.recordAudioStart', dialog);
      const microphone = button(
        'gallery.videoReview.textVoiceMicrophone',
        operationDrawer.locator(':scope > .review-preset-chrome')
      );
      await expect(start).toBeInViewport();
      await expect(microphone).toBeInViewport();
      await page.screenshot({
        path: info.outputPath('subtitle-microphone-ready.png'),
        fullPage: false,
        animations: 'disabled',
      });
      await start.click();
      await expect(recording.getByRole('meter')).toBeVisible();
      const voiceBack = button('gallery.videoReview.textVoiceBack');
      await voiceBack.press('Escape');
      const discard = page.getByRole('alertdialog', {
        name: label('videoEditor.app.recordAudioDiscardTitle'),
      });
      await expect(discard).toBeVisible();
      const keep = button('videoEditor.app.recordAudioKeep', discard);
      const discardTake = button('videoEditor.app.recordAudioDiscard', discard);
      await expect(keep).toBeFocused();
      for (const action of [keep, discardTake]) {
        await expect
          .poll(() =>
            action.evaluate((node) => {
              const { x, y, width, height } = node.getBoundingClientRect();
              const hit = document.elementFromPoint(x + width / 2, y + height / 2);
              return node.contains(hit);
            })
          )
          .toBe(true);
      }
      const toolbar = dialog.locator('[data-ui="gallery.videoReview.toolbar"]');
      expect(
        await toolbar.evaluate((node) => {
          const { x, y, width, height } = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        })
      ).toBe(false);
      await page.screenshot({
        path: info.outputPath('subtitle-microphone-confirmation.png'),
        fullPage: false,
        animations: 'disabled',
      });
      await keep.click();
      await expect(discard).toBeHidden();
      await expect(voiceBack).toBeFocused();
      await expect(recording.getByRole('meter')).toBeVisible();
      const resume = button('videoEditor.app.recordAudioResume', dialog);
      if (await resume.isVisible()) await resume.click();
      // MediaRecorder requires enough elapsed time to produce a decodable take.
      await page.waitForTimeout(1200);
      const stop = button('videoEditor.app.recordAudioStop', dialog);
      await expect(stop).toBeInViewport();
      await stop.click();
      const apply = button('gallery.videoReview.textVoiceLocalSave', dialog);
      await expect(apply).toBeInViewport();
      await expect(microphone).toBeInViewport();
      await page.screenshot({ path: info.outputPath('subtitle-microphone.png'), fullPage: false });
      await apply.click();
      await expect(takes).toHaveCount(2);
      await expect
        .poll(async () =>
          (await persistedSpeech(page))?.clips.map((clip) => clip.textSnapshot?.kind)
        )
        .toEqual(['gallery', 'microphone']);
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const variant of [
  { width: 1280, height: 560, locale: 'ru', theme: 'light' },
  { width: 1920, height: 900, locale: 'en', theme: 'dark' },
  { width: 1280, height: 560, locale: 'ru', theme: 'dark' },
  { width: 1920, height: 900, locale: 'en', theme: 'light' },
  { width: 960, height: 560, locale: 'ru', theme: 'dark' },
] as const) {
  test(`text search filters ${variant.width} ${variant.locale} ${variant.theme}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: variant.width, height: variant.height });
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
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      const textTrack = dialog.locator(
        '[data-review-header-track="text"] [data-review-track-select]'
      );
      await textTrack.scrollIntoViewIfNeeded();
      const hitGeometry = await textTrack.evaluate((button) => {
        const box = button.getBoundingClientRect();
        const hit = button.ownerDocument.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2
        );
        return {
          reachable: button.contains(hit),
          hit: hit?.closest('[data-ui]')?.getAttribute('data-ui'),
          lane: { top: box.top, bottom: box.bottom },
          layout: [
            ...button.ownerDocument.querySelectorAll<HTMLElement>(
              ['timelinePanes', 'timeline', 'toolbar', 'trackListViewport']
                .map((name) => `[data-ui="gallery.videoReview.${name}"]`)
                .join(', ')
            ),
          ].map((node) => ({
            name: node.dataset.ui,
            top: node.getBoundingClientRect().top,
            height: node.getBoundingClientRect().height,
            client: node.clientHeight,
            scroll: node.scrollTop,
          })),
        };
      });
      expect(hitGeometry.reachable, JSON.stringify(hitGeometry)).toBe(true);
      await textTrack.click();
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.textViewList'), exact: true })
        .click();
      await inspectTextSearch(
        dialog.locator('[data-ui="gallery.videoReview.textDocument"]:visible'),
        page,
        variant.locale,
        info.outputPath('text-search-filters.png')
      );
      const document = dialog.locator('[data-ui="gallery.videoReview.textDocument"]:visible');
      for (const text of ['Первая фраза', 'Вторая фраза с длинным названием']) {
        await document.locator('[data-text-add-trigger]').click();
        const field = dialog.getByRole('textbox', {
          name: label('gallery.videoReview.speechText'),
          exact: true,
        });
        await field.fill(text);
        const back = dialog.getByRole('button', {
          name: label('gallery.videoReview.textPhraseBack'),
        });
        await back.click();
      }
      const cards = document.locator('[data-ui="gallery.videoReview.textPhrase"]');
      if (variant.width === 1920) {
        const search = document.getByRole('searchbox');
        await search.fill('No matching text in this fixture');
        await expect(
          document.getByText(label('gallery.videoReview.textFragmentEmpty'))
        ).toBeVisible();
        await page.screenshot({
          path: info.outputPath('subtitles-no-matches.png'),
          fullPage: false,
          animations: 'disabled',
        });
        await search.clear();
      }
      const second = cards.nth(1);
      const open = second.locator('[data-text-open]');
      const detail = dialog.locator('[data-ui="gallery.videoReview.textPhraseDrawer"]');
      await open.focus();
      await open.press('Enter');
      await expect(detail.getByRole('textbox')).toHaveValue('Вторая фраза с длинным названием');
      const steps = detail.locator('.review-detail-nav-button');
      await expect(steps).toHaveCount(2);
      await steps.first().click();
      await expect(detail.getByRole('textbox')).toHaveValue('Первая фраза');
      await steps.last().click();
      await expect(detail.getByRole('textbox')).toHaveValue('Вторая фраза с длинным названием');
      const back = detail.getByRole('button', {
        name: label('gallery.videoReview.textPhraseBack'),
      });
      await back.press('Escape');
      await expect(detail).toHaveCount(0);
      await expect(open).toBeFocused();
      const jump = second.getByRole('button', {
        name: label('gallery.videoReview.speechJump'),
        exact: true,
      });
      await expect(jump).toContainText('2');
      await expect(jump).toHaveAccessibleDescription(/^2 · \d{2}:/);
      await expect(jump).toContainText(/\d{2}:\d{2}\.\d{2}–\d{2}:\d{2}\.\d{2}/);
      await jump.click();
      await expect(detail).toHaveCount(0);
      const inspector = dialog
        .locator('[data-ui="gallery.videoReview.trackWorkspace"]')
        .locator('[role="tabpanel"]:visible');
      const initialWidth = await inspector.evaluate((node) =>
        Number.parseFloat(getComputedStyle(node).width)
      );
      for (const width of [initialWidth, 523, 524, 525]) {
        if (variant.width !== 1920 && width !== initialWidth) continue;
        if (width !== initialWidth) await resizeInspectorContent(page, dialog, width, inspector);
        await jump.scrollIntoViewIfNeeded();
        const bounds = (await inspector.boundingBox())!;
        for (const control of [jump, open]) {
          const box = (await control.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(bounds.x);
          expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
        }
      }
      if (variant.width === 1920) {
        const field = dialog.getByRole('textbox', {
          name: label('gallery.videoReview.speechText'),
          exact: true,
        });
        const split = dialog.getByRole('button', {
          name: label('gallery.videoReview.textFragmentSplit'),
          exact: true,
        });
        const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
        const ruler = (await plane.locator('[data-ui="gallery.videoReview.ruler"]').boundingBox())!;
        const duration = Number(await plane.getAttribute('aria-valuemax'));
        await page.mouse.click(ruler.x + ruler.width / duration, ruler.y + 12);
        await resizeInspectorContent(page, dialog, 523);
        await open.click();
        await expect(detail).toBeVisible();
        await field.fill('Текст сохранён при изменении ширины');
        await field.press('Home');
        await field.press('ArrowRight');
        await expect(split).toBeEnabled();
        await resizeInspectorContent(page, dialog, 524);
        await expect(detail).toHaveCount(0);
        await expect(field).toHaveCount(1);
        await expect(field).toHaveValue('Текст сохранён при изменении ширины');
        await expect(split).toBeEnabled();
        await expect
          .poll(() => field.evaluate((node: HTMLTextAreaElement) => node.selectionStart))
          .toBe(1);
        const [listBounds, fieldBounds] = await Promise.all([
          open.boundingBox(),
          field.boundingBox(),
        ]);
        expect(fieldBounds!.x).toBeGreaterThanOrEqual(listBounds!.x + listBounds!.width - 1);
        const searchRow = document.locator('.review-text-search-row');
        await expectTextSearchPlaceholderFits(searchRow.getByRole('searchbox'));
        const searchBounds = (await searchRow.boundingBox())!;
        for (const command of await searchRow.locator('button:visible').all()) {
          const commandBounds = (await command.boundingBox())!;
          expect(commandBounds.x + commandBounds.width).toBeLessThanOrEqual(
            searchBounds.x + searchBounds.width + 1
          );
        }
        await expect
          .poll(() => document.evaluate((panel) => panel.closest('[role="tabpanel"]')?.scrollLeft))
          .toBe(0);
        await resizeInspectorContent(page, dialog, 525);
        await expect(field).toHaveValue('Текст сохранён при изменении ширины');
        await page.screenshot({
          path: info.outputPath('subtitles-wide-detail.png'),
          fullPage: false,
          animations: 'disabled',
        });
        const previousFontSize = await page.evaluate(async () => {
          const root = window.document.documentElement;
          const previous = root.style.fontSize;
          root.style.fontSize = '125%';
          await window.document.fonts.ready;
          return previous;
        });
        await resizeInspectorContent(page, dialog, 650);
        const wideSearch = searchRow.getByRole('searchbox');
        await expectTextSearchPlaceholderFits(wideSearch);
        const wideSearchBounds = (await wideSearch.boundingBox())!;
        const wideCommands = searchRow.locator('.review-text-document-commands > button');
        await expect(wideCommands).toHaveCount(3);
        for (const command of await wideCommands.all()) {
          const box = (await command.boundingBox())!;
          expect(
            Math.abs(box.y + box.height / 2 - wideSearchBounds.y - wideSearchBounds.height / 2)
          ).toBeLessThanOrEqual(1);
        }
        await page.evaluate((fontSize) => {
          window.document.documentElement.style.fontSize = fontSize;
        }, previousFontSize);
        await resizeInspectorContent(page, dialog, 525);
        const splitDetail = dialog.locator('[data-ui="gallery.videoReview.textSplitDetail"]');
        await dialog
          .getByRole('tab', { name: label('gallery.videoReview.captions'), exact: true })
          .click();
        await expect(document).toHaveCount(0);
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        );
        await expect(detail).toHaveCount(0);
        const captions = dialog
          .locator('[data-ui="gallery.videoReview.captionScene"]')
          .getByRole('switch', { name: label('gallery.videoReview.captionsEnabled'), exact: true });
        await captions.click();
        await expect(captions).toHaveAttribute('aria-checked', 'true');
        await dialog
          .getByRole('tab', { name: label('gallery.videoReview.trackTab'), exact: true })
          .click();
        await expect(field).toHaveValue('Текст сохранён при изменении ширины');
        await expect(split).toBeEnabled();
        await resizeInspectorContent(page, dialog, 523);
        await expect(detail).toBeVisible();
        await expect(split).toBeEnabled();
        await expect
          .poll(() => field.evaluate((node: HTMLTextAreaElement) => node.selectionStart))
          .toBe(1);
        await resizeInspectorContent(page, dialog, 525);
        await splitDetail
          .getByRole('button', { name: label('gallery.videoReview.textPhraseBack') })
          .click();
        await expect(open).toBeFocused();
        await expect(splitDetail).toHaveText('');
        await page.screenshot({
          path: info.outputPath('subtitles-wide-idle.png'),
          fullPage: false,
          animations: 'disabled',
        });
        const batch = document.getByRole('button', {
          name: label('gallery.videoReview.speechBatch'),
          exact: true,
        });
        await batch.click();
        const batchBar = document.locator('[data-ui="text-document.batch"]');
        await batchBar
          .getByRole('button', {
            name: label('gallery.videoReview.textFragmentSelectFound'),
            exact: true,
          })
          .click();
        const rightSubtitles = splitDetail.getByRole('button', {
          name: label('gallery.videoReview.subtitlesSelected'),
          exact: true,
        });
        await rightSubtitles.click();
        const operation = dialog.locator('[data-ui="gallery.videoReview.textOperationDrawer"]');
        await operation
          .getByRole('button', { name: label('gallery.videoReview.textVoiceBack'), exact: true })
          .click();
        await expect(rightSubtitles).toBeFocused();
        await batchBar
          .getByRole('button', { name: label('gallery.videoReview.speechDeselectAll') })
          .click();
        await batch.click();
        await open.click();
        await resizeInspectorContent(page, dialog, 523);
        await expect(detail).toBeVisible();
        await expect(field).toHaveValue('Текст сохранён при изменении ширины');
      }
      await page.screenshot({ path: info.outputPath('text-list-jump.png'), fullPage: false });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

for (const variant of [
  { width: 1280, height: 560, locale: 'ru', theme: 'light' },
  { width: 1920, height: 900, locale: 'en', theme: 'dark' },
  { width: 1024, height: 560, locale: 'ru', theme: 'light' },
] as const) {
  test(`manual track text ${variant.width}x${variant.height} ${variant.locale}`, async ({
    page,
  }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: variant.width, height: variant.height });
    const runtimeErrors: string[] = [];
    page.on('pageerror', (error) => runtimeErrors.push(error.message));
    page.on('console', (message) => {
      if (
        message.type() === 'error' &&
        /Minified React error|Maximum update depth/i.test(message.text())
      )
        runtimeErrors.push(message.text());
    });
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, variant.locale);
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': variant.locale,
          'sniptale-theme-preference': variant.theme,
          ...(variant.width === 1920
            ? {
                sniptale_quick_preview_preferences: {
                  rasterPreset: '720p',
                  frameRate: '30',
                  pausedQuality: 'detailed',
                  showFrameRate: false,
                },
              }
            : {}),
        },
        runtimeResponses: {
          AI_SETTINGS_QUERY: textModelResponse,
          AI_SETTINGS_MUTATION: { success: true },
          REQUEST_LLM_SESSION: { success: true, token: 'fixture-review-text-token' },
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${variant.theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await installSpeechPortFixture(page);
      await installTextPortFixture(page);
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('dialog');
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      await button('gallery.videoReview.advancedEditing').click();
      await dialog.locator('[data-review-header-track="text"] [data-review-track-select]').click();
      await button('gallery.videoReview.textViewList').click();
      const document = dialog.locator('[data-ui="gallery.videoReview.textDocument"]:visible');
      const track = dialog.locator('[data-ui="gallery.videoReview.textTrack"]');
      await expect(document).toBeVisible();
      await document.locator('[data-text-add-trigger]').click();
      const detail = dialog.locator('[data-ui="gallery.videoReview.textPhraseDrawer"]');
      const closeDetail = detail.getByRole('button', {
        name: label('gallery.videoReview.textPhraseBack'),
      });
      const textbox = detail.getByRole('textbox', {
        name: label('gallery.videoReview.speechText'),
        exact: true,
      });
      await expect(textbox).toBeFocused();
      await expect
        .poll(async () => (await persistedReviewContent(page))?.text?.fragments[0]?.text)
        .toBe('');
      await textbox.pressSequentially('Первая фраза', { delay: 400 });
      await expect(textbox).toHaveValue('Первая фраза');
      await expect
        .poll(async () => (await persistedReviewContent(page))?.text?.fragments[0]?.text)
        .toBe('Первая фраза');
      await closeDetail.click();
      await document.locator('[data-text-add-trigger]').click();
      await expect(textbox).toHaveCount(1);
      await textbox.fill('Вторая фраза');
      await closeDetail.click();
      await expect(track.locator('[data-text-id]')).toHaveCount(2);
      const blocks = track.locator('[data-text-id]');
      const first = (await blocks.nth(0).boundingBox())!;
      const second = (await blocks.nth(1).boundingBox())!;
      expect(first.y + first.height <= second.y || second.y + second.height <= first.y).toBe(true);
      const cards = document.locator('[data-ui="gallery.videoReview.textPhrase"]');
      await cards.nth(0).locator('[data-text-open]').click();
      await expect(textbox).toHaveValue('Первая фраза');
      await closeDetail.click();
      await expect(textbox).toHaveCount(0);
      await document.getByRole('searchbox').fill('Вторая');
      await expect(cards).toHaveCount(1);
      await document.getByRole('searchbox').fill('');
      await expect(cards).toHaveCount(2);
      await cards.nth(1).locator('[data-text-open]').click();
      await expect(textbox).toHaveValue('Вторая фраза');
      const visibility = detail.getByRole('switch', {
        name: label('gallery.videoReview.textFragmentShown'),
        exact: true,
      });
      await visibility.scrollIntoViewIfNeeded();
      await expect(visibility).toBeVisible();
      const switchBox = (await visibility.boundingBox())!;
      expect(switchBox.y + switchBox.height).toBeLessThanOrEqual(variant.height);
      await page.screenshot({ path: info.outputPath('text-document.png'), fullPage: false });
      const openVoice = detail.getByRole('button', {
        name: label('gallery.videoReview.speechGenerate'),
        exact: true,
      });
      await openVoice.press('Enter');
      const voice = dialog.locator('[data-ui="gallery.videoReview.textVoice"]');
      await expect(voice).toBeVisible();
      await expect(button('gallery.videoReview.textVoiceBack')).toBeFocused();
      await expect(voice.locator('svg.animate-spin')).toHaveCount(0);
      const voiceName = voice.getByRole('textbox', {
        name: label('gallery.videoReview.speechVoice'),
        exact: true,
      });
      const speed = voice.getByRole('textbox', {
        name: label('gallery.videoReview.speechSpeed'),
        exact: true,
      });
      await voiceName.press('Escape');
      await expect(voice).toHaveCount(0);
      await expect(openVoice).toBeFocused();
      await openVoice.press('Enter');
      await speed.focus();
      const initialSpeed = await speed.inputValue();
      await speed.fill('1.75');
      await speed.press('Escape');
      await expect(voice).toBeVisible();
      await expect(speed).toHaveValue(initialSpeed);
      await expect(speed).toBeFocused();
      await speed.press('Escape');
      await expect(voice).toHaveCount(0);
      await expect(openVoice).toBeFocused();
      await openVoice.press('Enter');
      await chooseInspectorValue(page, voice, label('gallery.videoReview.speechFormat'), 'MP3');
      const format = voice.getByRole('button', {
        name: label('gallery.videoReview.speechFormat'),
        exact: true,
      });
      await expect(format).toContainText('MP3');
      await expect(format).toBeFocused();
      const initialInspectorWidth = await inspectorContentWidth(dialog);
      for (const width of [420, 523, 524, 525, 640, initialInspectorWidth]) {
        await resizeInspectorContent(page, dialog, width);
        await expect(voice).toBeVisible();
        expect(runtimeErrors).toEqual([]);
      }
      const muteSource = voice.getByRole('switch', {
        name: label('gallery.videoReview.textVoiceMuteSource'),
        exact: true,
      });
      await expect(muteSource).toBeEnabled();
      await expect(muteSource).toHaveAttribute('aria-checked', 'false');
      await muteSource.click();
      await expect(muteSource).toHaveAttribute('aria-checked', 'true');
      await button('gallery.videoReview.textVoiceBack').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('text-voice-form.png'), fullPage: false });
      const generate = dialog
        .locator('[data-ui="gallery.videoReview.textOperationDrawer"]')
        .getByRole('button', {
          name: label('gallery.videoReview.speechGenerate'),
          exact: true,
        });
      await expect(voice.locator('.sniptale-ai-model-selector-trigger')).toContainText(
        'Local speech fixture / Fixture speech'
      );
      await expect(
        voice.getByText(label('gallery.videoReview.textVoiceHistoryDisclosure'), { exact: false })
      ).toHaveCount(0);
      await expect(generate).not.toHaveAttribute('aria-describedby', /.+/);
      await generate.scrollIntoViewIfNeeded();
      await expect(generate).toBeInViewport({ ratio: 1 });
      const requestCount = () =>
        page.evaluate(() => {
          const requests = Reflect.get(window, 'speechFixtureRequests');
          return Array.isArray(requests) ? requests.length : -1;
        });
      expect(await requestCount()).toBe(0);
      await page.screenshot({
        path: info.outputPath('text-voice-generate.png'),
        fullPage: false,
      });
      await generate.click();
      await expect(voice.locator('audio')).toHaveCount(1);
      await expect(
        voice.getByRole('button', {
          name: label('gallery.videoReview.speechConsentContinue'),
          exact: true,
        })
      ).toHaveCount(0);
      expect(await requestCount()).toBe(1);
      for (const width of [420, 523, 524, 525, 640, initialInspectorWidth]) {
        await resizeInspectorContent(page, dialog, width);
        await expect(voice.locator('audio')).toHaveCount(1);
        expect(runtimeErrors).toEqual([]);
      }
      const apply = voice.getByRole('button', {
        name: label('gallery.videoReview.speechApply'),
        exact: true,
      });
      await apply.scrollIntoViewIfNeeded();
      const applyBox = (await apply.boundingBox())!;
      expect(applyBox.y + applyBox.height).toBeLessThanOrEqual(variant.height);
      await page.screenshot({ path: info.outputPath('text-voice-preview.png'), fullPage: false });
      await apply.click();
      await expect(voice).toContainText(label('gallery.videoReview.textVoiceAccepted'));
      const takes = dialog.locator('[data-audio-lane="voiceover"] [data-audio-id]');
      await expect(takes).toHaveCount(1);
      await expect(dialog.locator('[data-original-audio-lane] button[data-audio-id]')).toHaveCount(
        1
      );
      await button('gallery.videoReview.textVoiceBack').press('Enter');
      await expect(document).toBeVisible();
      await expect(
        detail.getByRole('button', {
          name: label('gallery.videoReview.speechGenerate'),
          exact: true,
        })
      ).toBeFocused();
      await expect(
        detail.getByRole('button', {
          name: label('gallery.videoReview.speechGenerate'),
          exact: true,
        })
      ).toBeInViewport();
      await expect(textbox).toHaveValue('Вторая фраза');
      await closeDetail.click();
      if (variant.width === 1920) {
        for (const width of [523, 524, 525]) {
          await resizeInspectorContent(page, dialog, width);
          await expect(document).toBeVisible();
          for (const control of [
            document.getByRole('searchbox'),
            document.locator('[data-text-add-trigger]'),
          ]) {
            const bounds = (await control.boundingBox())!;
            expect(bounds.x + bounds.width).toBeLessThanOrEqual(variant.width);
          }
          await page.screenshot({
            path: info.outputPath(`text-inspector-${width}.png`),
            fullPage: false,
          });
        }
      }
      await blocks.nth(0).press('Enter');
      await expect(document).toHaveCount(0);
      await expect(
        dialog.getByRole('textbox', { name: label('gallery.videoReview.speechText'), exact: true })
      ).toHaveValue('Первая фраза');
      await button('gallery.videoReview.speechGenerate').press('Enter');
      await expect(voice).toBeVisible();
      await expect(button('gallery.videoReview.textVoiceBack')).toBeFocused();
      await voiceName.press('Escape');
      await expect(voice).toHaveCount(0);
      await expect(button('gallery.videoReview.speechGenerate')).toBeFocused();
      await button('gallery.videoReview.speechGenerate').press('Enter');
      await checkLocalTakes(page, voice, takes, label, (name) =>
        page.screenshot({ path: info.outputPath(name), fullPage: false })
      );
      await button('gallery.videoReview.textVoiceBack').press('Enter');
      await expect(voice).toHaveCount(0);
      await expect(button('gallery.videoReview.speechGenerate')).toBeFocused();
      await expect(button('gallery.videoReview.speechGenerate')).toBeInViewport();
      await checkTextRewrite(
        page,
        dialog,
        label,
        (name) =>
          page.screenshot({ path: info.outputPath(name), fullPage: false, animations: 'disabled' }),
        variant.height
      );
      await dialog.locator('[data-review-header-track="text"] [data-review-track-select]').click();
      const list = button('gallery.videoReview.textViewList');
      if ((await list.getAttribute('aria-pressed')) !== 'true') await list.click();
      await expect(document).toBeVisible();
      await expect(
        dialog.getByRole('textbox', { name: label('gallery.videoReview.speechText'), exact: true })
      ).toHaveCount(0);
      await checkFullTextRewrite(page, dialog, label, (name) =>
        page.screenshot({ path: info.outputPath(name), fullPage: false, animations: 'disabled' })
      );
      await checkSubtitles(page, dialog, label, (name) => info.outputPath(name), variant.height);
      await document
        .getByRole('button', {
          name: label('gallery.videoReview.speechBatch'),
          exact: true,
        })
        .press('Enter');
      const selectedActions = document.locator('[data-ui="text-document.batch"]');
      await selectedActions
        .getByRole('button', {
          name: label('gallery.videoReview.textFragmentSelectFound'),
          exact: true,
        })
        .press('Enter');
      const batchVoice = selectedActions.getByRole('button', {
        name: label('gallery.videoReview.speechGenerateSelected'),
        exact: true,
      });
      await batchVoice.press('Enter');
      await expect(button('gallery.videoReview.textVoiceBack')).toBeFocused();
      await button('gallery.videoReview.textVoiceBack').press('Enter');
      await expect(batchVoice).toBeFocused();
      await expect(batchVoice).toBeInViewport();
      await document
        .getByRole('button', {
          name: label('gallery.videoReview.speechBatch'),
          exact: true,
        })
        .press('Enter');
      await checkTextGesture(
        page,
        blocks.nth(0),
        button('gallery.videoReview.undo'),
        button('gallery.videoReview.redo')
      );
      expect(runtimeErrors).toEqual([]);
      if (variant.width < 1280) {
        const zoom = page.getByRole('slider', {
          name: label('videoEditor.timeline.zoom'),
          exact: true,
        });
        const viewportMenu = dialog.locator('[data-ui="gallery.videoReview.viewportMenuTrigger"]');
        if (!(await zoom.isVisible())) await viewportMenu.click();
        await zoom.press('End');
        if (
          (await viewportMenu.isVisible()) &&
          (await viewportMenu.getAttribute('aria-expanded')) === 'true'
        )
          await zoom.press('Escape');
        const viewport = dialog.locator('[data-ui="gallery.videoReview.timelineViewport"]');
        await expect
          .poll(() => viewport.evaluate((element) => element.scrollWidth > element.clientWidth))
          .toBe(true);
        await viewport.hover();
        await page.mouse.wheel(600, 0);
        await expect
          .poll(() => viewport.evaluate((element) => element.scrollLeft))
          .toBeGreaterThan(0);
        await page.screenshot({
          path: info.outputPath('text-horizontal-scroll.png'),
          fullPage: false,
        });
        const fit = page.getByRole('button', {
          name: label('gallery.videoReview.fit'),
          exact: true,
        });
        if (!(await fit.isVisible())) await viewportMenu.click();
        await fit.click();
      }
      // Reload exercises the actual advanced writer and persisted history, not a test-only text state.
      await page.reload();
      // The retained route restores review directly; do not click the gallery behind its dialog.
      await expect(dialog).toBeVisible();
      await dialog.locator('[data-review-header-track="text"] [data-review-track-select]').click();
      await button('gallery.videoReview.textViewList').click();
      await expect(cards).toHaveCount(2);
      await expect(cards.nth(0)).toContainText('Первая фраза');
      await expect(cards.nth(1)).toContainText('Вторая фраза');
      await expect(takes).toHaveCount(4);
      await page.screenshot({ path: info.outputPath('text-restored.png'), fullPage: false });
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}
