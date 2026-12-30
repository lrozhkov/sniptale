import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { persistedReviewContent } from '../support/voiceover-speech-fixture';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { betaV1Fixture } from '../../../../apps/extension/src/composition/persistence/infrastructure/indexed-db/fixtures/beta-v1';
import { translate } from '../support/catalog-fixture';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
  reviewDocumentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import { buildReviewTimeMap } from '../../../../apps/extension/src/features/video/review/timeline';
import { projectReviewVoiceover } from '../../../../apps/extension/src/features/video/review/voiceover-edits';
import { resolve } from 'node:path';
import { startHostServer } from '../support/host-server';
import {
  addReviewFocus,
  clickReviewExport,
  readFixtureReviewWorkspace,
  seedReviewVideo,
} from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

async function mutedTrackColor(owner: Locator) {
  return owner.evaluate((node) => {
    const reference = document.createElement('span');
    reference.style.backgroundColor = 'var(--review-muted-surface)';
    node.append(reference);
    try {
      return getComputedStyle(reference).backgroundColor;
    } finally {
      reference.remove();
    }
  });
}

for (const variant of [
  { locale: 'ru' as const, theme: 'light' as const },
  { locale: 'en' as const, theme: 'dark' as const },
]) {
  test(`quick editor master volume and mute stay synchronized at HD (${variant.locale}/${variant.theme})`, async ({
    page,
  }, testInfo) => {
    const host = await startHostServer();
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
      const dialog = page.getByRole('dialog', {
        name: translate('gallery.videoReview.title', variant.locale),
        exact: true,
      });
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: translate(key, variant.locale), exact: true });
      await button('gallery.videoReview.advancedEditing').click();
      const original = dialog.locator('[data-original-audio-lane]');
      const video = dialog.locator('video').first();
      const inspector = dialog.locator('[data-ui="gallery.videoReview.inspector"]');
      const volume = inspector.getByRole('textbox', {
        name: translate('gallery.videoReview.volume', variant.locale),
        exact: true,
      });
      const change = async (value: string) => {
        await volume.fill(value);
        await volume.press('Enter');
      };
      const sound = async (muted: boolean, gain: number) => {
        // The sequence mixer owns playback gain. Native media must stay muted to prevent duplicate sound.
        await expect(video).toHaveJSProperty('muted', true);
        await expect
          .poll(async () => {
            const audio = await persistedSourceAudio(page);
            return audio && { muted: audio.muted, volume: audio.muted ? 0 : audio.volume };
          })
          .toEqual({ muted, volume: gain });
        await expect(original).toHaveAttribute('data-audio-muted', String(muted));
        await expect(
          button(
            muted ? 'gallery.videoReview.restoreSourceAudio' : 'gallery.videoReview.muteSourceAudio'
          )
        ).toHaveAttribute('aria-pressed', String(!muted));
      };
      const originalRow = original.locator('xpath=ancestor::*[@data-review-track-muted][1]');
      const originalHeader = dialog.locator('[data-review-header-track="originalAudio"]');
      const focusHeader = dialog.locator('[data-review-header-track="zoom"]');
      await addReviewFocus(page, variant.locale);
      const focusLane = dialog.locator('[data-ui="gallery.videoReview.zoomLane"]');
      const focusRow = focusLane.locator('xpath=ancestor::*[@data-review-track-muted][1]');
      await button('gallery.videoReview.zoomEnabled').click();
      await expect(focusRow).toHaveAttribute('data-review-track-muted', 'true');
      await expect(focusLane).toHaveCSS('background-color', await mutedTrackColor(focusLane));
      await expect(focusHeader).toHaveAttribute('data-review-header-selected', 'true');
      await expect(focusHeader).toHaveAttribute('data-review-header-muted', 'true');
      await expect(focusHeader).toHaveCSS('background-color', await mutedTrackColor(focusHeader));
      await expect(button('gallery.videoReview.zoomEnabled')).toBeEnabled();
      await focusLane.getByRole('button').first().click();
      await button('gallery.videoReview.zoomEnabled').click();
      await expect(focusRow).toHaveAttribute('data-review-track-muted', 'false');
      await originalHeader.locator('[data-review-track-select]').click();
      await inspector
        .getByRole('tab', {
          name: translate('gallery.videoReview.volume', variant.locale),
          exact: true,
        })
        .click();
      await change('0');
      await expect(originalRow).toHaveAttribute('data-review-track-muted', 'true');
      await expect(original).toHaveCSS('background-color', await mutedTrackColor(original));
      await expect(originalHeader).toHaveAttribute('data-review-header-muted', 'true');
      await expect(originalHeader).toHaveCSS(
        'background-color',
        await mutedTrackColor(originalHeader)
      );
      await expect(originalHeader).toHaveCSS('opacity', '1');
      await sound(true, 0);
      const mutedOverlay = () =>
        originalRow
          .locator('[data-review-track-content]')
          .evaluate((node) => getComputedStyle(node, '::after').backgroundImage);
      await expect.poll(mutedOverlay).toContain('repeating-linear-gradient');
      await page.screenshot({ path: testInfo.outputPath('master-muted.png') });
      await button('gallery.videoReview.restoreSourceAudio').click();
      await sound(false, 1);
      await expect(originalRow).toHaveAttribute('data-review-track-muted', 'false');
      await expect.poll(mutedOverlay).toBe('none');
      await expect(volume).toHaveValue('100');
      await change('40');
      await sound(false, 0.4);
      await button('gallery.videoReview.muteSourceAudio').click();
      await sound(true, 0);
      await expect(volume).toHaveValue('40');
      await button('gallery.videoReview.restoreSourceAudio').click();
      await sound(false, 0.4);
      await button('gallery.videoReview.muteSourceAudio').click();
      await expect
        .poll(() => persistedSourceAudio(page))
        .toMatchObject({ muted: true, volume: 0.4 });
      await change('70');
      await sound(false, 0.7);
      await expect
        .poll(() => persistedSourceAudio(page))
        .toMatchObject({ muted: false, volume: 0.7 });
      await button('gallery.videoReview.undo').click();
      await sound(true, 0);
      await button('gallery.videoReview.redo').click();
      await sound(false, 0.7);
      await change('0');
      const close = async () => {
        await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
        await dialog
          .getByRole('menuitem', {
            name: translate('common.actions.close', variant.locale),
            exact: true,
          })
          .click();
      };
      const projectEditor = new URL(page.url());
      expect(projectEditor.searchParams.get('mediaId')).toMatch(/^recording:quick-project:/);
      projectEditor.searchParams.set('mode', 'edit');
      await close();
      await expect(dialog).toBeHidden();
      await page.goto(projectEditor.href);
      await expect(originalHeader).toBeVisible();
      await sound(true, 0);
      await button('gallery.videoReview.restoreSourceAudio').click();
      await sound(false, 1);
      await page.screenshot({ path: testInfo.outputPath('master-restored.png') });
      await close();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

/** Compare the same steady region of the source and decoded delivery, excluding codec padding. */
async function decodedMixLevel(page: Page, bytes: Buffer) {
  return page.evaluate(async (encoded) => {
    const data = Uint8Array.from(atob(encoded), (value) => value.charCodeAt(0));
    const context = new AudioContext({ sampleRate: 48_000 });
    try {
      const pcm = await context.decodeAudioData(data.buffer);
      let sum = 0;
      let peak = 0;
      for (let channel = 0; channel < pcm.numberOfChannels; channel++) {
        const samples = pcm.getChannelData(channel);
        for (let i = 0; i < samples.length; i++) {
          const sample = samples[i]!;
          peak = Math.max(peak, Math.abs(sample));
          if (i >= 48_000 && i < 48_000 * 5) sum += sample * sample;
        }
      }
      return {
        channelEnergy: sum / pcm.numberOfChannels,
        peak,
        duration: pcm.duration,
        channels: pcm.numberOfChannels,
      };
    } finally {
      await context.close();
    }
  }, bytes.toString('base64'));
}

function enabledSegment(panel: Locator, name: string) {
  return panel.getByRole('radiogroup', { name, exact: true }).getByRole('radio').last();
}

async function expectComparisonDrawer(editor: Locator, apply: Locator) {
  const back = editor.locator('.review-preset-header > .review-detail-back');
  await expect(back).toBeFocused();
  await expect(back).toBeInViewport();
  await expect(apply).toBeInViewport();
  await expect(editor.locator('footer.review-preset-footer > button')).toHaveCount(2);
  const alignment = await editor.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const header = node.querySelector('header')!.getBoundingClientRect();
    const footer = node.querySelector('footer')!.getBoundingClientRect();
    return Math.max(Math.abs(header.top - rect.top), Math.abs(footer.bottom - rect.bottom));
  });
  expect(alignment).toBeLessThanOrEqual(1);
  return back;
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`project audio meter, measurement and normalized download at ${viewport.name}`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    const compact = viewport.size.width === 1280;
    const locale = compact ? 'ru' : 'en';
    const theme = compact ? 'light' : 'dark';
    try {
      await page.setViewportSize(viewport.size);
      if (compact) await page.emulateMedia({ reducedMotion: 'reduce' });
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      const file = compact ? 'review-vp8-opus.webm' : 'review-avc-aac.mp4';
      const source = await decodedMixLevel(
        page,
        await readFile(new URL(`../fixtures/${file}`, import.meta.url))
      );
      await seedReviewVideo(page, file, { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.getByRole('dialog', {
        name: translate('gallery.videoReview.title', locale),
        exact: true,
      });
      const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      const meter = dialog.locator('[data-ui="gallery.videoReview.mixMeter"]');
      const project = dialog.locator('[data-ui="gallery.videoReview.projectSound"]');
      const toggle = enabledSegment(project, label('gallery.videoReview.mixAutomatic'));
      const transport = dialog.locator('[data-play-toggle]');
      if (!compact) await button('gallery.videoReview.advancedEditing').click();
      await expect(meter).toBeVisible();
      const transportX = await transport.evaluate((node) => node.getBoundingClientRect().x);
      await transport.click();
      await expect(meter.locator('.review-mix-hold').first()).toBeAttached();
      expect(
        Math.abs((await transport.evaluate((node) => node.getBoundingClientRect().x)) - transportX)
      ).toBeLessThanOrEqual(1);
      await transport.click();
      await meter.press('Enter');
      await expect(project).toBeFocused();
      await expect(toggle).not.toBeChecked();
      await expect(button('gallery.videoReview.mixReset')).toBeEnabled();
      await button('gallery.videoReview.mixReset').click();
      await expect(button('gallery.videoReview.mixReset')).toBeDisabled();
      await button('gallery.videoReview.mixMeasure').click();
      const details = project
        .locator('summary')
        .filter({ hasText: label('gallery.videoReview.mixDetails') });
      await expect(details).toBeVisible();
      expect((await persistedReviewContent(page))?.audio.normalization).toBeUndefined();
      await toggle.click();
      await expect(toggle).toBeChecked();
      await expect
        .poll(async () => (await persistedReviewContent(page))?.audio.normalization)
        .toBe('tutorial-v1');
      await expect(project.getByRole('status')).toHaveText(label('gallery.videoReview.mixGood'));
      if (!(await project.locator('details[open]').count())) await details.click();
      const unit = label('common.units.db');
      const gain = project.locator('span.tabular-nums').filter({ hasText: / (?:dB|дБ)$/u });
      await expect(gain).toBeVisible();
      const gainDb = Number(
        (await gain.innerText()).replace(unit, '').replace(',', '.').replace('−', '-')
      );
      expect(Math.abs(gainDb)).toBeGreaterThan(0.5);
      await gain.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath('normalized-mix.png'),
        fullPage: false,
        animations: 'disabled',
      });
      expect(
        await project.evaluate((node) => node.scrollWidth - node.clientWidth)
      ).toBeLessThanOrEqual(1);
      await project.press('Escape');
      await expect(meter).toBeFocused();
      await button('gallery.videoReview.undo').click();
      await expect
        .poll(async () => (await persistedReviewContent(page))?.audio.normalization)
        .toBeUndefined();
      await button('gallery.videoReview.redo').click();
      await expect
        .poll(async () => (await persistedReviewContent(page))?.audio.normalization)
        .toBe('tutorial-v1');
      const projectEditor = new URL(page.url());
      expect(projectEditor.searchParams.get('mediaId')).toMatch(/^recording:quick-project:/);
      projectEditor.searchParams.set('mode', 'edit');
      const more = dialog.locator('[data-ui="gallery.videoReview.moreActions"]');
      await more.click();
      await dialog
        .getByRole('menuitem', { name: label('gallery.videoReview.exportSection'), exact: true })
        .click();
      if (!compact) {
        const aac = await page.evaluate(async () =>
          AudioEncoder.isConfigSupported({
            codec: 'mp4a.40.2',
            sampleRate: 48_000,
            numberOfChannels: 2,
            bitrate: 128_000,
          }).then((support) => support.supported)
        );
        if (!aac) {
          await button('videoEditor.exportDialog.formatLabel').click();
          await page.getByRole('option', { name: 'MP4', exact: true }).click();
          await expect(button('gallery.videoReview.downloadVideo')).toBeDisabled();
          await expect(
            dialog.getByRole('status').filter({
              hasText: label('gallery.videoReview.exportBlockerAudioEncoder'),
            })
          ).toBeVisible();
          await button('videoEditor.exportDialog.formatLabel').click();
          await page.getByRole('option', { name: 'WebM', exact: true }).click();
        }
      }
      await expect(button('gallery.videoReview.downloadVideo')).toBeEnabled();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        button('gallery.videoReview.downloadVideo').click(),
      ]);
      const output = await decodedMixLevel(page, await readFile(await download.path()));
      // The editor places the mono fixture on both channels of its stereo sequence.
      expect(source.channels).toBe(1);
      expect(output.channels).toBe(2);
      expect(Math.abs(output.duration - source.duration)).toBeLessThan(0.05);
      // The label rounds to 0.1 dB and a lossy encode changes the 440 Hz fixture slightly.
      expect(
        Math.abs(10 * Math.log10(output.channelEnergy / source.channelEnergy) - gainDb)
      ).toBeLessThan(0.5);
      expect(output.peak).toBeLessThan(1);
      if (compact) await button('common.actions.close').click();
      else {
        await more.click();
        await dialog
          .getByRole('menuitem', { name: label('common.actions.close'), exact: true })
          .click();
      }
      await expect(dialog).toBeHidden();
      await page.goto(projectEditor.href);
      await meter.click();
      await expect(toggle).toBeChecked();
      await expect(details).toBeVisible();
      if (compact) {
        await page.setViewportSize({ width: 1160, height: 560 });
        await meter.scrollIntoViewIfNeeded();
        await expect(meter).toBeInViewport();
        await page.screenshot({
          path: info.outputPath('compact-meter.png'),
          fullPage: false,
          animations: 'disabled',
        });
      }
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

async function shortPeaks(multiple: boolean) {
  const bursts = (multiple ? [2.44, 2.545, 4.5, 7.5] : [2.44, 2.545])
    .map((time) => `between(t,${time},${time + 0.006})`)
    .join('+');
  const { stdout } = await promisify(execFile)(
    '/usr/bin/ffmpeg',
    [
      '-v',
      'error',
      '-i',
      fileURLToPath(new URL('../fixtures/review-vp8-opus.webm', import.meta.url)),
      '-f',
      'lavfi',
      '-i',
      `aevalsrc='0.045*sin(2*PI*400*t)+0.64*sin(2*PI*1000*t)*(${bursts})':s=48000:d=12`,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c:v',
      'copy',
      '-c:a',
      'libopus',
      '-b:a',
      '128k',
      '-f',
      'webm',
      'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: 2 * 1024 * 1024 }
  );
  return stdout;
}

async function relativePeaks(page: Page, bytes: Buffer) {
  return page.evaluate(async (encoded) => {
    const audio = new AudioContext({ sampleRate: 48000 });
    try {
      const buffer = await audio.decodeAudioData(
        Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)).buffer
      );
      const samples = buffer.getChannelData(0);
      const amplitude = (time: number) => {
        let value = 0;
        const start = Math.round(time * 48000);
        for (let i = start - 1440; i < start + 1440; i++)
          value = Math.max(value, Math.abs(samples[i]!));
        return value;
      };
      return [2.44, 2.545, 4.5, 7.5].map((time) => 20 * Math.log10(amplitude(time) / amplitude(1)));
    } finally {
      await audio.close();
    }
  }, bytes.toString('base64'));
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`peak reduction comparison and decoded export at ${viewport.name}`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    const compact = viewport.size.width === 1280;
    const locale = compact ? 'ru' : 'en';
    const theme = compact ? 'light' : 'dark';
    try {
      await page.setViewportSize(viewport.size);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: { 'sniptale-locale-preference': locale, 'sniptale-theme-preference': theme },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      const bytes = await shortPeaks(!compact);
      const before = await relativePeaks(page, bytes);
      await seedReviewVideo(
        page,
        'review-vp8-opus.webm',
        { width: 160, height: 90, duration: 12 },
        false,
        false,
        { bytes, mimeType: 'video/webm' }
      );
      await page.reload();
      await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
      const dialog = page.getByRole('dialog', {
        name: label('gallery.videoReview.title'),
        exact: true,
      });
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      const meter = dialog.locator('[data-ui="gallery.videoReview.mixMeter"]');
      const project = dialog.locator('[data-ui="gallery.videoReview.projectSound"]');
      const editor = dialog.locator(
        '.review-preset-host > [data-ui="gallery.videoReview.peakEditor"]'
      );
      const trigger = project.getByRole('button', {
        name: compact
          ? label('gallery.videoReview.peakReduce')
          : label('gallery.videoReview.peakReduceMany').replace('{count}', '3'),
        exact: true,
      });
      const apply = editor.getByRole('button', {
        name: label('gallery.videoReview.enhanceSpeechApply'),
        exact: true,
      });
      const read = async () => (await persistedReviewContent(page))?.audio.peakReduction;
      if (!compact) await button('gallery.videoReview.advancedEditing').click();
      await meter.press('Enter');
      await enabledSegment(project, label('gallery.videoReview.mixAutomatic')).click();
      await expect(trigger).toBeEnabled();
      await trigger.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath('project-mix.png'),
        fullPage: false,
        animations: 'disabled',
      });
      await trigger.press('Enter');
      await expect(apply).toBeEnabled();
      const back = await expectComparisonDrawer(editor, apply);
      await expect(project.locator('button.review-preset-trigger')).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
      expect(await read()).toBeUndefined();
      await trigger.click();
      await back.click();
      await expect(trigger).toBeFocused();
      expect(await read()).toBeUndefined();
      await trigger.click();
      await button('gallery.videoReview.peakPlay').click();
      await expect(button('gallery.videoReview.enhanceSpeechStop')).toBeVisible();
      for (const key of [
        'gallery.videoReview.enhanceSpeechBefore',
        'gallery.videoReview.enhanceSpeechAfter',
      ] as const) {
        await editor.getByText(label(key), { exact: true }).click();
        await expect(button('gallery.videoReview.enhanceSpeechStop')).toBeVisible();
      }
      await button('gallery.videoReview.enhanceSpeechStop').click();
      const normalized = enabledSegment(editor, label('gallery.videoReview.peakResult'));
      await normalized.click();
      await expect(normalized).toBeChecked();
      if (!compact) {
        const all = editor.getByRole('checkbox', { name: label('gallery.videoReview.peakAll') });
        await all.uncheck();
        await expect(apply).toBeDisabled();
        await all.check();
        await editor.getByRole('button', { name: /Compare at 0:07/ }).click();
        await editor.getByRole('checkbox', { name: /Reduce at 0:07/ }).uncheck();
        await expect(editor).toContainText(label('gallery.videoReview.peakSkipped'));
        await editor.getByRole('button', { name: /Compare at 0:02/ }).click();
      }
      await expect(apply).toBeEnabled();
      await button('gallery.videoReview.peakPlay').click();
      await button('gallery.videoReview.enhanceSpeechStop').click();
      expect(await read()).toBeUndefined();
      await apply.scrollIntoViewIfNeeded();
      await expect(apply).toBeInViewport();
      expect(
        await editor.evaluate((node) => node.scrollWidth - node.clientWidth)
      ).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: info.outputPath('compare-peaks.png'),
        fullPage: false,
        animations: 'disabled',
      });
      if (compact) {
        await page.setViewportSize({ width: 1160, height: 560 });
        await apply.scrollIntoViewIfNeeded();
        await expect(apply).toBeInViewport();
        await page.screenshot({
          path: info.outputPath('narrow-peaks.png'),
          fullPage: false,
          animations: 'disabled',
        });
        await page.setViewportSize(viewport.size);
      }
      await apply.click();
      await expect.poll(read).toMatchObject({ count: compact ? 1 : 2 });
      const accepted = (await read())!;
      expect(accepted.dips).toHaveLength(compact ? 2 : 3);
      await expect(button('gallery.videoReview.peakRemove')).toBeEnabled();
      await project.press('Escape');
      await button('gallery.videoReview.undo').click();
      await expect.poll(read).toBeUndefined();
      await button('gallery.videoReview.redo').click();
      await expect.poll(read).toEqual(accepted);
      const projectEditor = new URL(page.url());
      projectEditor.searchParams.set('mode', 'edit');
      await page.goto(projectEditor.href);
      await meter.click();
      await expect(button('gallery.videoReview.peakRemove')).toBeEnabled();
      await project.press('Escape');
      await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
      await dialog
        .getByRole('menuitem', { name: label('gallery.videoReview.exportSection'), exact: true })
        .click();
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        button('gallery.videoReview.downloadVideo').click(),
      ]);
      const after = await relativePeaks(page, await readFile(await download.path()));
      // Opus can move a transient maximum. Compare against the same background to cancel master gain.
      for (const [i, dip] of accepted.dips.entries()) {
        expect(Math.abs(before[i]! - after[i]! - dip.db)).toBeLessThan(1.5);
        expect(before[i]! - after[i]!).toBeGreaterThan(2);
      }
      if (!compact) expect(Math.abs(before[3]! - after[3]!)).toBeLessThan(1.5);

      // Compare speech in the same project and discard the audition without publishing a second correction.
      await page.goto(projectEditor.href);
      if (compact) await button('gallery.videoReview.advancedEditing').click();
      const speech = await compareVoiceover(dialog, locale);
      const solo = speech.editor.getByRole('switch', {
        name: label('gallery.videoReview.sequenceSoundSolo'),
        exact: true,
      });
      await solo.click();
      await expect(solo).toBeChecked();
      await expect(speech.apply).toBeEnabled();
      const disclosure = speech.editor.locator('summary').filter({
        hasText: label('gallery.videoReview.enhanceSpeechChanges'),
      });
      const changes = disclosure.locator('..');
      if (!(await changes.evaluate((node) => node.hasAttribute('open')))) await disclosure.click();
      const lastSetting = changes.getByRole('switch').last();
      await lastSetting.scrollIntoViewIfNeeded();
      await expect(lastSetting).toBeInViewport();
      await expect(speech.editor.locator('.review-detail-back')).toBeInViewport();
      await expect(speech.apply).toBeInViewport();
      await speech.editor.locator('.review-detail-scroll').evaluate((node) => node.scrollTo(0, 0));
      await page.screenshot({
        path: info.outputPath('compare-speech.png'),
        fullPage: false,
        animations: 'disabled',
      });
      expect(
        await speech.editor.evaluate((node) => node.scrollWidth - node.clientWidth)
      ).toBeLessThanOrEqual(1);
      await speech.editor
        .getByRole('button', { name: label('gallery.videoReview.enhanceSpeechCancel') })
        .click();
      await expect(button('gallery.videoReview.enhanceSpeech')).toBeFocused();
      expect((await persistedReviewContent(page))?.audio.speechEnhancement).toBeUndefined();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

async function compareVoiceover(dialog: Locator, locale: 'ru' | 'en') {
  const label = (key: Parameters<typeof translate>[0]) => translate(key, locale);
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  const editor = dialog.locator(
    '.review-preset-host > [data-ui="gallery.videoReview.speechComparison"]'
  );
  const effects = dialog.getByRole('tab', { name: label('audioProcessing.title'), exact: true });
  await dialog.locator('[data-review-header-track="voiceover"] [data-review-track-select]').click();
  await dialog
    .locator('[data-ui="gallery.videoReview.timeline"]')
    .getByRole('button', { name: label('gallery.videoReview.audioImport'), exact: true })
    .click();
  const library = dialog.locator('[data-ui="music.library.drawer"]');
  await expect(library).toBeVisible();
  const speech = await readFile(new URL('../fixtures/review-voice-speech.wav', import.meta.url));
  const start = speech.indexOf('data') + 8;
  const end = start + speech.readUInt32LE(start - 4);
  for (let i = start + 2 * Math.round(2.44 * 48_000); i < end; i += 2)
    speech.writeInt16LE(Math.round(speech.readInt16LE(i) * 10 ** (-8 / 20)), i);
  await library.locator('input[type="file"]').setInputFiles({
    name: 'lesson.wav',
    mimeType: 'audio/wav',
    buffer: speech,
  });
  await expect(library).toHaveCount(0);
  await dialog.locator('[data-audio-lane="voiceover"] [data-audio-id]').click();
  if (await effects.isVisible()) await effects.click();
  await button('gallery.videoReview.enhanceSpeech').click();
  const apply = editor.getByRole('button', {
    name: label('gallery.videoReview.enhanceSpeechApply'),
    exact: true,
  });
  await expect(apply).toBeEnabled();
  await expectComparisonDrawer(editor, apply);
  await editor.getByText(label('gallery.videoReview.enhanceSpeechBefore'), { exact: true }).click();
  await editor.getByText(label('gallery.videoReview.enhanceSpeechAfter'), { exact: true }).click();

  return { editor, apply };
}

test('compares a quiet voiceover phrase and accepts the correction as one edit', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    await page.setViewportSize(PRIMARY_BROWSER_VIEWPORTS[0].size);
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'ru', 'sniptale-theme-preference': 'light' },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=light`);
    await page.locator('[data-ui="gallery.page.root"]').waitFor();
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, 'ru');
    const dialog = page.getByRole('dialog', {
      name: label('gallery.videoReview.title'),
      exact: true,
    });
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: label(key), exact: true });
    await button('gallery.videoReview.advancedEditing').click();
    await dialog
      .locator('[data-review-header-track="originalAudio"] [data-review-track-select]')
      .click();
    const effects = dialog.getByRole('tab', {
      name: label('videoEditor.effectsLibrary.objectProcessing'),
      exact: true,
    });
    await effects.click();
    const editor = dialog.locator('[data-ui="gallery.videoReview.enhanceSpeech"]');
    await button('gallery.videoReview.enhanceSpeech').click();
    // The video's steady test tone must not receive a voice correction.
    await expect(editor).toHaveAttribute('data-phase', 'empty');
    await button('gallery.videoReview.enhanceSpeechCancel').click();
    const { apply } = await compareVoiceover(dialog, 'ru');
    const before = (await persistedReviewContent(page))!.audio;
    expect(before.speechEnhancement).toBeUndefined();
    await apply.scrollIntoViewIfNeeded();
    await expect(apply).toBeInViewport();
    await page.screenshot({
      path: info.outputPath('speech-comparison.png'),
      fullPage: false,
      animations: 'disabled',
    });
    await apply.click();
    await expect
      .poll(async () => (await persistedReviewContent(page))?.audio.speechEnhancement)
      .toMatchObject([{ kind: 'voiceover', id: before.voiceover[0]!.id }]);
    const after = (await persistedReviewContent(page))!.audio;
    expect(
      after.speechEnhancement![0]!.phrases.some((phrase) => Math.abs(phrase.gain - 1) > 0.1)
    ).toBe(true);
    expect(after.voiceover).toEqual(before.voiceover);
    await button('gallery.videoReview.undo').click();
    await expect.poll(async () => (await persistedReviewContent(page))?.audio).toEqual(before);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});

async function persistedWorkspace(page: Page) {
  return await readNativeReviewWorkspace(
    page,
    `recording:${betaV1Fixture.records.recordings[0].id}`
  );
}

async function persistedSourceAudio(page: Page) {
  const workspace = await readFixtureReviewWorkspace(page);
  if (!workspace) return undefined;
  return replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    reviewDocumentBaseline(workspace)
  ).sequence?.tracks[0]?.audio;
}

async function voiceTiming(page: Page) {
  const workspace = await persistedWorkspace(page);
  if (!workspace) return null;
  const document = replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    reviewAdvancedContentBaseline(workspace.advanced)
  );
  const map = buildReviewTimeMap(workspace.source.duration, document.edits);
  const clip = document.advancedContent.audio.voiceover[0];
  if (!clip) return null;
  const slices = projectReviewVoiceover([clip], map);
  return {
    rawDuration: clip.duration,
    resultDuration: map.at(-1)!.resultEnd,
    duration: slices.reduce((total, slice) => total + slice.duration, 0),
    rates: slices.map((slice) => slice.playbackRate ?? 1),
  };
}

async function voiceTimelineGesture(page: Page, start: number, end?: number) {
  const plane = page.locator('[data-ui="gallery.videoReview.timePlane"]');
  const lane = plane.locator(
    end === undefined
      ? '[data-ui="gallery.videoReview.ruler"]'
      : '[data-ui="gallery.videoReview.sourceLane"]'
  );
  const box = (await lane.boundingBox())!;
  const duration = Number(await plane.getAttribute('aria-valuemax'));
  const x = (time: number) => box.x + (box.width * time) / duration;
  await page.mouse.move(x(start), box.y + 12);
  if (end === undefined) await page.mouse.click(x(start), box.y + 12);
  else {
    await page.mouse.down();
    await page.mouse.move(x(end), box.y + 12, { steps: 8 });
    await page.mouse.up();
  }
}

for (const variant of [
  { locale: 'ru' as const, theme: 'light' as const },
  { locale: 'en' as const, theme: 'dark' as const },
]) {
  test(`voice tempo survives Speed removal, history, reopen and export at HD (${variant.locale})`, async ({
    page,
  }, testInfo) => {
    const host = await startHostServer();
    try {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.addInitScript(() => {
        const probe: Array<{ kind: string; rate: number; buffer: AudioBuffer }> = [];
        Object.assign(window, { voiceTempoProbe: probe });
        const create = BaseAudioContext.prototype.createBufferSource;
        BaseAudioContext.prototype.createBufferSource = function () {
          const node = create.call(this);
          const start = node.start.bind(node);
          const kind = this instanceof OfflineAudioContext ? 'export' : 'preview';
          node.start = (...args) => {
            if (node.buffer)
              probe.push({ kind, rate: node.playbackRate.value, buffer: node.buffer });
            start(...args);
          };
          return node;
        };
      });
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
      const dialog = page.getByRole('dialog', {
        name: translate('gallery.videoReview.title', variant.locale),
        exact: true,
      });
      const button = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', {
          name: translate(key, variant.locale),
          exact: true,
        });
      await button('gallery.videoReview.advancedEditing').click();
      const addSpeed = async (rate: number) => {
        if ((await button('gallery.videoReview.speedMode').getAttribute('aria-pressed')) !== 'true')
          await button('gallery.videoReview.speedMode').click();
        await button('gallery.videoReview.speedRate').click();
        await page.getByRole('option', { name: `${rate}×`, exact: true }).click();
        await voiceTimelineGesture(page, 0, 8);
      };
      await addSpeed(2);
      await voiceTimelineGesture(page, 0);
      const header = dialog.locator('[data-ui="gallery.videoReview.trackHeader"]').filter({
        hasText: translate('gallery.videoReview.audioVoiceover', variant.locale),
      });
      await header
        .getByRole('button', {
          name: translate('gallery.videoReview.audioImport', variant.locale),
          exact: true,
        })
        .click();
      const library = page.getByRole('dialog', {
        name: translate('gallery.videoReview.musicLibrary', variant.locale),
        exact: true,
      });
      await expect(library).toBeVisible();
      await library
        .locator('input[type="file"]')
        .setInputFiles(resolve('tooling/test/e2e/fixtures/review-voice-speech.wav'));
      await expect(library).toHaveCount(0);
      const voice = dialog.locator('[data-audio-lane="voiceover"] [data-audio-id]');
      await expect(voice).toHaveCount(1);
      await expect(voice).toBeVisible();
      await expect.poll(() => voiceTiming(page)).toMatchObject({ rates: [1] });
      const initial = (await voiceTiming(page))!;
      await dialog
        .getByRole('button', {
          name: `${translate('gallery.videoReview.speedMode', variant.locale)} 2× · 0.0 – 8.0`,
          exact: true,
        })
        .click();
      await page.keyboard.press('Delete');
      await expect
        .poll(() => voiceTiming(page))
        .toMatchObject({ duration: initial.rawDuration, rates: [1] });
      await button('gallery.videoReview.undo').click();
      await expect.poll(() => voiceTiming(page)).toMatchObject({ rates: [1] });
      await button('gallery.videoReview.redo').click();
      await addSpeed(4);
      await expect.poll(() => voiceTiming(page)).toMatchObject({ rates: [1] });
      expect((await voiceTiming(page))!.duration).toBeCloseTo(initial.rawDuration, 5);
      await voice.click();
      const tempo = dialog.getByRole('textbox', {
        name: translate('gallery.videoReview.voiceoverTempo', variant.locale),
        exact: true,
      });
      await tempo.scrollIntoViewIfNeeded();
      await expect(tempo).toBeInViewport();
      for (const value of [0.5, 1, 4]) {
        await tempo.fill(String(value));
        await tempo.press('Enter');
        await expect.poll(() => voiceTiming(page)).toMatchObject({ rates: [value] });
        const current = (await voiceTiming(page))!;
        expect(current.rawDuration).toBe(initial.rawDuration);
        expect(current.duration).toBeCloseTo(
          Math.min(initial.rawDuration / value, current.resultDuration),
          5
        );
      }
      await button('gallery.videoReview.undo').click();
      await expect.poll(() => voiceTiming(page)).toMatchObject({ rates: [1] });
      await button('gallery.videoReview.redo').click();
      await expect.poll(() => voiceTiming(page)).toMatchObject({ rates: [4] });
      expect((await voiceTiming(page))!.duration).toBeCloseTo(initial.rawDuration / 4, 5);
      await button('gallery.videoReview.scene').click();
      const original = dialog
        .locator('[data-ui="gallery.videoReview.sceneAudio"]')
        .getByRole('textbox', {
          name: translate('gallery.videoReview.audioOriginal', variant.locale),
          exact: true,
        });
      await original.fill('0');
      await original.press('Enter');
      await button('common.actions.close').click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await expect(voice).toBeVisible();
      await expect.poll(() => voiceTiming(page)).toMatchObject({ rates: [4] });
      await voiceTimelineGesture(page, 0);
      await button('gallery.videoReview.play').click();
      await expect
        .poll(() =>
          page.evaluate((duration) => {
            const probe = (
              window as unknown as {
                voiceTempoProbe: Array<{ kind: string; rate: number; buffer: AudioBuffer }>;
              }
            ).voiceTempoProbe;
            return probe.some(
              (entry) =>
                entry.kind === 'preview' &&
                entry.rate === 1 &&
                entry.buffer.length === Math.round(duration * entry.buffer.sampleRate)
            );
          }, initial.rawDuration / 4)
        )
        .toBe(true);
      if (await button('gallery.videoReview.pause').isVisible())
        await button('gallery.videoReview.pause').click();
      await page.screenshot({ path: testInfo.outputPath('voice-speed.png') });
      const download = page.waitForEvent('download');
      await clickReviewExport(button, 'gallery.videoReview.downloadVideo');
      await (await download).saveAs(testInfo.outputPath('voice-speed.webm'));
      const pcm = await page.evaluate(() => {
        const probe = (
          window as unknown as {
            voiceTempoProbe: Array<{ kind: string; rate: number; buffer: AudioBuffer }>;
          }
        ).voiceTempoProbe;
        const preview = probe.findLast((entry) => entry.kind === 'preview')!;
        const exported = probe.find((entry) => entry.kind === 'export')!;
        if (!preview || !exported) return null;
        const a = preview.buffer.getChannelData(0),
          b = exported.buffer.getChannelData(0);
        const pad = Math.round(exported.buffer.sampleRate * 0.02);
        let difference = 0,
          previewEnergy = 0,
          exportEnergy = 0;
        const sameSampleRate = preview.buffer.sampleRate === exported.buffer.sampleRate;
        for (const sample of a) previewEnergy += sample * sample;
        for (const sample of b) exportEnergy += sample * sample;
        if (sameSampleRate)
          for (let i = 0; i < Math.min(a.length, b.length - 2 * pad); i++)
            difference = Math.max(difference, Math.abs(a[i]! - b[i + pad]!));
        return {
          rate: exported.rate,
          sameSampleRate,
          difference,
          previewEnergy,
          exportEnergy,
          exportedDuration: exported.buffer.duration,
        };
      });
      expect(pcm).toMatchObject({ rate: 1 });
      expect(pcm!.previewEnergy).toBeGreaterThan(0);
      expect(pcm!.exportEnergy).toBeGreaterThan(0);
      // Preview follows the device clock; export decodes at its fixed 48kHz contract.
      // Exact same-rate DSP agreement is also covered at both rates by the unit proof.
      if (pcm!.sameSampleRate) expect(pcm!.difference).toBeLessThan(1e-6);
      expect(pcm!.exportedDuration).toBeCloseTo(Math.min(1, initial.rawDuration / 4) + 0.04, 4);
      await button('common.actions.close').click();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

test('browses, auditions and applies audio effects in the Gallery inspector', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    await applyHarnessBootstrap(page, {
      preserveMediaLibrary: true,
      storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': 'dark' },
    });
    await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=dark`);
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
    const dialog = page.getByRole('dialog', {
      name: translate('gallery.videoReview.title', 'en'),
      exact: true,
    });
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: translate(key, 'en'), exact: true });
    await expect(dialog.locator('canvas[data-preview-front="true"]').first()).toBeVisible();
    await expect(dialog.locator('[data-play-toggle]').first()).toBeEnabled();
    await dialog
      .locator('[data-review-header-track="originalAudio"] [data-review-track-select]')
      .click();
    await dialog
      .getByRole('tab', {
        name: translate('videoEditor.effectsLibrary.objectProcessing', 'en'),
        exact: true,
      })
      .click();
    const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
    const processing = dialog.getByRole('switch', {
      name: translate('audioProcessing.title', 'en'),
      exact: true,
    });
    await expect(processing).not.toBeChecked();
    const source = dialog.locator('video').first();
    const audioPresetTrigger = dialog.locator(
      '[data-ui="gallery.videoReview.templateMenuTrigger"]'
    );
    await expect(audioPresetTrigger).toHaveAccessibleName(
      translate('toolTemplates.title.audio', 'en')
    );
    const triggerBounds = (await audioPresetTrigger.boundingBox())!;
    const library = dialog.locator('[data-ui="gallery.videoReview.templateLibrary"]');
    const openLibrary = async (selected?: string) => {
      await audioPresetTrigger.click();
      if (selected) {
        await expect(
          page.getByRole('menuitemradio', { name: selected, exact: true })
        ).toBeChecked();
      } else {
        await expect(page.getByRole('menuitemradio', { checked: true })).toHaveCount(0);
      }
      await page
        .getByRole('menuitem', { name: translate('toolTemplates.all', 'en'), exact: true })
        .click();
      await expect(library).toBeVisible();
    };
    await openLibrary();
    await expect(library.locator('.review-preset-card[aria-pressed="true"]')).toHaveCount(0);
    await library.locator('.review-preset-back').click();
    await expect(audioPresetTrigger).toBeFocused();
    await expect(processing).not.toBeChecked();
    await processing.click();
    await expect(processing).toBeChecked();
    await button('audioProcessing.addEffect').press('Space');
    await page.screenshot({
      path: info.outputPath('audio-drawer.png'),
      fullPage: false,
      animations: 'disabled',
    });
    const checkAlignment = async () => {
      const offsets = await drawer.evaluate((node) => {
        const search = node.querySelector('.sniptale-inspector-search')!.getBoundingClientRect();
        const last = node.querySelector('.review-preset-tool:last-child')!.getBoundingClientRect();
        const grid = node.querySelector('.review-preset-grid')!.getBoundingClientRect();
        return [Math.abs(grid.left - search.left), Math.abs(grid.right - last.right)];
      });
      expect(Math.max(...offsets)).toBeLessThanOrEqual(2);
    };
    await checkAlignment();
    await drawer
      .getByRole('button', {
        name: translate('gallery.videoReview.presetDrawerCategories', 'en'),
        exact: true,
      })
      .click();
    await drawer
      .getByRole('button', {
        name: translate('gallery.videoReview.presetDrawerGroupSpace', 'en'),
        exact: true,
      })
      .click();
    await expect(drawer.locator('.review-preset-count')).toHaveText('2');
    await checkAlignment();
    const delay = drawer.getByRole('button', {
      name: translate('audioProcessing.effects.delay', 'en'),
      exact: true,
    });
    const delayLabel = delay.locator('.review-preset-card-label');
    await expect(delayLabel).toHaveCSS('white-space', 'nowrap');
    await expect(delayLabel).toHaveCSS('text-overflow', 'ellipsis');
    await delay.hover();
    await expect(drawer.locator('[data-audio-preview]')).toHaveCount(0);
    const listen = drawer.getByRole('button', { name: 'Listen to Delay', exact: true });
    await expect(listen).toHaveCSS('border-top-width', '0px');
    for (const tool of await drawer.locator('.review-preset-tool').all()) {
      await expect(tool).toHaveCSS('border-top-width', '0px');
    }
    await page.evaluate(() => {
      const connect = AudioNode.prototype.connect;
      Object.defineProperty(AudioNode.prototype, 'connect', {
        value(this: AudioNode, ...args: unknown[]) {
          const target = args[0];
          if (this instanceof AudioWorkletNode && target instanceof GainNode) {
            const analyser = this.context.createAnalyser();
            Reflect.apply(connect, target, [analyser]);
            Reflect.set(window, 'galleryAuditionAnalyser', analyser);
          }
          return Reflect.apply(connect, this, args);
        },
      });
    });
    await listen.press('Space');
    const stop = drawer.getByRole('button', { name: 'Stop listening to Delay', exact: true });
    await expect(stop).toHaveAttribute('data-audio-preview', 'playing');
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const analyser = Reflect.get(window, 'galleryAuditionAnalyser') as
              | AnalyserNode
              | undefined;
            if (!analyser) return 0;
            const samples = new Float32Array(analyser.fftSize);
            analyser.getFloatTimeDomainData(samples);
            return samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
          }),
        { timeout: 2_500 }
      )
      .toBeGreaterThan(0.01);
    const footer = drawer.locator('footer');
    const referenceLabel = translate('gallery.videoReview.presetDrawerReference', 'en');
    const stopReferenceLabel = translate('gallery.videoReview.presetDrawerStopReference', 'en');
    const referenceButton = footer.getByRole('button', {
      name: referenceLabel,
      exact: true,
    });
    const footerCancel = footer.getByRole('button', {
      name: translate('common.actions.cancel', 'en'),
      exact: true,
    });
    const footerApply = footer.locator('.review-preset-footer-apply');
    const expectIcon = async (target: Locator, action: 'play' | 'square') => {
      const icon = target.locator('svg');
      await expect(icon).toContainClass('lucide-' + action);
      await expect(icon).toHaveCSS('width', '13px');
      await expect(icon).toHaveCSS('height', '13px');
    };
    const beforeFooterBox = (await footer.boundingBox())!;
    const beforeReferenceBox = (await referenceButton.boundingBox())!;
    const beforeCancelBox = (await footerCancel.boundingBox())!;
    const beforeApplyBox = (await footerApply.boundingBox())!;
    await expectIcon(referenceButton, 'play');
    await expect(referenceButton).toHaveAttribute('aria-label', referenceLabel);
    await expect(referenceButton).toHaveAttribute('data-popup-hint', referenceLabel);
    await expect(referenceButton.locator('.review-preset-audio-reference-label')).toHaveText(
      referenceLabel
    );
    await referenceButton.click();
    const stopReference = drawer.getByRole('button', {
      name: stopReferenceLabel,
      exact: true,
    });
    await expect(stopReference).toHaveAttribute('data-audio-preview', 'playing');
    await expect(stopReference).toHaveAttribute('aria-label', stopReferenceLabel);
    await expect(stopReference).toHaveAttribute('data-popup-hint', stopReferenceLabel);
    await expect(stopReference.locator('.review-preset-audio-reference-label')).toHaveText(
      stopReferenceLabel
    );
    await expect(stopReference.locator('.review-preset-audio-reference-label')).toHaveCSS(
      'white-space',
      'nowrap'
    );
    await expect(stopReference.locator('.review-preset-audio-reference-label')).toHaveCSS(
      'text-overflow',
      'ellipsis'
    );
    await expectIcon(stopReference, 'square');
    const afterFooterBox = (await footer.boundingBox())!;
    const afterReferenceBox = (await stopReference.boundingBox())!;
    const afterCancelBox = (await footerCancel.boundingBox())!;
    const afterApplyBox = (await footerApply.boundingBox())!;
    expect(Math.abs(afterFooterBox.height - beforeFooterBox.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterFooterBox.y - beforeFooterBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterReferenceBox.height - beforeReferenceBox.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterReferenceBox.y - beforeReferenceBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterCancelBox.x - beforeCancelBox.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterCancelBox.y - beforeCancelBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterCancelBox.width - beforeCancelBox.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterCancelBox.height - beforeCancelBox.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterApplyBox.x - beforeApplyBox.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterApplyBox.y - beforeApplyBox.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterApplyBox.width - beforeApplyBox.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(afterApplyBox.height - beforeApplyBox.height)).toBeLessThanOrEqual(1);
    await expect(drawer.locator('footer').locator('.review-preset-audio-reference')).toBeVisible();
    await expect(listen).toBeVisible();
    await expectIcon(listen, 'play');
    await listen.click();
    await expect(stop).toHaveAttribute('data-audio-preview', 'playing');
    await expectIcon(stop, 'square');
    await expect(stopReference).toHaveCount(0);
    expect(await source.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
    await page.screenshot({
      path: info.outputPath('audio-audition.png'),
      fullPage: false,
      animations: 'disabled',
    });
    await stop.click();
    await expect(listen).toBeVisible();
    await delay.click();
    await drawer
      .locator('footer')
      .getByRole('button', { name: translate('common.actions.cancel', 'en'), exact: true })
      .click();
    await expect(
      dialog.locator('[data-ui="audio.processing-fields"]').getByText('Delay', { exact: true })
    ).toHaveCount(0);

    await button('audioProcessing.addEffect').click();
    await delay.dblclick();
    await expect(drawer).toBeHidden();
    await expect(
      dialog.locator('[data-ui="audio.processing-fields"]').getByText('Delay', { exact: true })
    ).toBeVisible();
    const chain = dialog.locator('[data-ui="audio.processing-fields"]');
    const header = chain.getByRole('button', { name: 'Delay', exact: true });
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await expect(chain.getByRole('switch', { name: 'Delay', exact: true })).toBeVisible();
    await header.press('Space');
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(await source.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
    await header.press('Space');
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await header.press('Space');
    await expect(button('audioProcessing.addEffect')).toBeInViewport();
    await button('audioProcessing.addEffect').click();
    await expect(drawer).toBeVisible();
    await drawer.locator('footer').getByRole('button', { name: 'Cancel', exact: true }).click();
    const echo = translate('audioProcessing.presets.echo', 'en');
    await openLibrary(echo);
    await expect(library.getByRole('button', { name: echo, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    const telephone = library.getByRole('button', {
      name: translate('audioProcessing.presets.telephone', 'en'),
      exact: true,
    });
    await telephone.click();
    await expect(telephone).toHaveAttribute('aria-pressed', 'true');
    await expect(telephone.locator('svg.lucide-audio-lines')).toHaveCSS('width', '16px');
    await library
      .locator('footer')
      .getByRole('button', {
        name: translate('gallery.videoReview.presetDrawerApply', 'en'),
        exact: true,
      })
      .click();
    await expect(library).toBeHidden();
    await expect(audioPresetTrigger).toBeFocused();
    expect((await audioPresetTrigger.boundingBox())!.height).toBe(triggerBounds.height);
    await openLibrary(translate('audioProcessing.presets.telephone', 'en'));
    await expect(telephone).toHaveAttribute('aria-pressed', 'true');
    await library.locator('.review-preset-back').click();
    await expect(chain.getByText('High-pass filter', { exact: true })).toBeVisible();
    await expect(chain.getByText('Low-pass filter', { exact: true })).toBeVisible();
    await expect(header).toHaveCount(0);
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
