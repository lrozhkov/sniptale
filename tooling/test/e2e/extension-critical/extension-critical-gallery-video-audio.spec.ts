import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import { expect, test, type Page, type Locator } from '@playwright/test';
import { betaV1Fixture } from '../../../../apps/extension/src/composition/persistence/infrastructure/indexed-db/fixtures/beta-v1';
import { translate } from '../support/catalog-fixture';
import {
  replayReviewHistory,
  reviewAdvancedContentBaseline,
} from '../../../../apps/extension/src/features/video/review/document';
import { buildReviewTimeMap } from '../../../../apps/extension/src/features/video/review/timeline';
import { projectReviewVoiceover } from '../../../../apps/extension/src/features/video/review/voiceover-edits';
import { resolve } from 'node:path';
import { startHostServer } from '../support/host-server';
import {
  addReviewFocus,
  clickReviewExport,
  seedReviewVideo,
} from '../support/quick-editor-media-fixture';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

async function trackSurfaceColor(owner: Locator, token: 'input' | 'hover') {
  return owner.evaluate((node, token) => {
    const reference = document.createElement('span');
    reference.style.backgroundColor = `var(--sniptale-color-surface-${token})`;
    node.append(reference);
    try {
      return getComputedStyle(reference).backgroundColor;
    } finally {
      reference.remove();
    }
  }, token);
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
      const volume = dialog
        .locator('[data-ui="gallery.videoReview.sceneAudio"]')
        .getByRole('textbox', {
          name: translate('gallery.videoReview.audioOriginal', variant.locale),
          exact: true,
        });
      const change = async (value: string) => {
        await volume.fill(value);
        await volume.press('Enter');
      };
      const sound = async (muted: boolean, gain: number) => {
        await expect
          .poll(() =>
            video.evaluate((node: HTMLVideoElement) => ({ muted: node.muted, volume: node.volume }))
          )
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
      await addReviewFocus(page);
      const focusLane = dialog.locator('[data-ui="gallery.videoReview.zoomLane"]');
      const focusRow = focusLane.locator('xpath=ancestor::*[@data-review-track-muted][1]');
      await button('gallery.videoReview.zoomEnabled').click();
      await expect(focusRow).toHaveAttribute('data-review-track-muted', 'true');
      await expect(focusLane).toHaveCSS(
        'background-color',
        await trackSurfaceColor(focusLane, 'input')
      );
      await expect(focusHeader).toHaveAttribute('data-review-header-selected', 'true');
      await expect(focusHeader).toHaveAttribute('data-review-header-muted', 'true');
      await expect(focusHeader).toHaveCSS(
        'background-color',
        await trackSurfaceColor(focusHeader, 'hover')
      );
      await expect(button('gallery.videoReview.zoomEnabled')).toBeEnabled();
      await focusLane.getByRole('button').first().click();
      await button('gallery.videoReview.zoomEnabled').click();
      await expect(focusRow).toHaveAttribute('data-review-track-muted', 'false');
      await button('gallery.videoReview.scene').click();
      await change('0');
      await expect(originalRow).toHaveAttribute('data-review-track-muted', 'true');
      await expect(original).toHaveCSS(
        'background-color',
        await trackSurfaceColor(original, 'input')
      );
      await expect(originalHeader).toHaveAttribute('data-review-header-muted', 'true');
      await expect(originalHeader).toHaveCSS(
        'background-color',
        await trackSurfaceColor(
          originalHeader,
          (await originalHeader.getAttribute('data-review-header-selected')) === 'true'
            ? 'hover'
            : 'input'
        )
      );
      expect(
        await originalRow
          .locator('[data-review-track-content]')
          .evaluate((node) => getComputedStyle(node, '::after').backgroundImage)
      ).toContain('repeating-linear-gradient');
      await expect(originalHeader).toHaveCSS('opacity', '1');
      await sound(true, 0);
      await expect(original).toHaveCSS('border-bottom-style', 'dashed');
      await page.screenshot({ path: testInfo.outputPath('master-muted.png') });
      await button('gallery.videoReview.restoreSourceAudio').click();
      await sound(false, 1);
      await expect(originalRow).toHaveAttribute('data-review-track-muted', 'false');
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
      await button('common.actions.close').click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      await expect(button('gallery.videoReview.advancedEditing')).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      await sound(true, 0);
      await button('gallery.videoReview.restoreSourceAudio').click();
      await sound(false, 1);
      await page.screenshot({ path: testInfo.outputPath('master-restored.png') });
      await button('common.actions.close').click();
    } finally {
      await new Promise<void>((resolve) => host.server.close(() => resolve()));
    }
  });
}

async function persistedWorkspace(page: Page) {
  return await readNativeReviewWorkspace(
    page,
    `recording:${betaV1Fixture.records.recordings[0].id}`
  );
}

async function persistedSourceAudio(page: Page) {
  const workspace = await persistedWorkspace(page);
  if (!workspace) return undefined;
  return replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    reviewAdvancedContentBaseline(workspace.advanced)
  ).advancedContent.audio.original;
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
    await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
    await page.reload();
    await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
    await page.locator('[data-ui="gallery.videoReview.enter"]').click();
    const dialog = page.getByRole('dialog', {
      name: translate('gallery.videoReview.title', 'en'),
      exact: true,
    });
    const button = (key: Parameters<typeof translate>[0]) =>
      dialog.getByRole('button', { name: translate(key, 'en'), exact: true });
    await button('gallery.videoReview.advancedEditing').click();
    await dialog
      .locator('[data-review-header-track="originalAudio"] [data-review-track-select]')
      .click();
    await dialog
      .getByRole('tab', { name: translate('audioProcessing.title', 'en'), exact: true })
      .click();
    const drawer = dialog.locator('[data-ui="gallery.videoReview.presetDrawer"]');
    const source = dialog.locator('video').first();
    const audioPresetTrigger = button('audioProcessing.presets.title');
    await expect(
      audioPresetTrigger.locator('.review-preset-audio-sample[data-audio-sample="empty"]')
    ).toBeVisible();
    expect((await audioPresetTrigger.boundingBox())!.height).toBeGreaterThanOrEqual(68);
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
    const iconSignature = (target: Locator) =>
      target.locator('svg').evaluate((svg) => ({
        viewBox: svg.getAttribute('viewBox'),
        className: svg.getAttribute('class'),
        shapes: [...svg.querySelectorAll('path, polygon, circle, rect, line')].map((node) => ({
          tag: node.tagName,
          d: node.getAttribute('d'),
          points: node.getAttribute('points'),
        })),
      }));
    const beforeFooterBox = (await footer.boundingBox())!;
    const beforeReferenceBox = (await referenceButton.boundingBox())!;
    const beforeCancelBox = (await footerCancel.boundingBox())!;
    const beforeApplyBox = (await footerApply.boundingBox())!;
    const beforeReferenceIcon = await iconSignature(referenceButton);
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
    expect(await iconSignature(stopReference)).toEqual(beforeReferenceIcon);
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
    await listen.click();
    await expect(stop).toHaveAttribute('data-audio-preview', 'playing');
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
    await expect(audioPresetTrigger.locator('.review-preset-trigger-value')).toHaveText('Echo');
    expect((await audioPresetTrigger.boundingBox())!.height).toBeGreaterThanOrEqual(68);
    await expect(
      audioPresetTrigger.locator('.review-preset-audio-sample[data-audio-sample="selected"]')
    ).toBeVisible();
    await audioPresetTrigger.click();
    const telephone = drawer.getByRole('button', {
      name: translate('audioProcessing.presets.telephone', 'en'),
      exact: true,
    });
    await telephone.click();
    await drawer
      .locator('header')
      .getByRole('button', {
        name: translate('gallery.videoReview.presetDrawerApply', 'en'),
        exact: true,
      })
      .click();
    await expect(audioPresetTrigger.locator('.review-preset-trigger-value')).toHaveText(
      'Telephone'
    );
    expect((await audioPresetTrigger.boundingBox())!.height).toBeGreaterThanOrEqual(68);
    const selectedAudioSample = audioPresetTrigger.locator(
      '.review-preset-audio-sample[data-audio-sample="selected"]'
    );
    await expect(selectedAudioSample).toBeVisible();
    expect(
      (await selectedAudioSample.locator('.review-preset-audio-badge svg').boundingBox())!.width
    ).toBeGreaterThanOrEqual(20);
    await expect(
      dialog
        .locator('[data-ui="audio.processing-fields"]')
        .getByText('High-pass filter', { exact: true })
    ).toBeVisible();
  } finally {
    await new Promise<void>((resolve) => host.server.close(() => resolve()));
  }
});
