import { openNumericControl } from '../support/inspector-numeric';
import { inspectVideoWorkspace } from '../../../../apps/extension/src/composition/persistence/review-workspaces/parser';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from 'mediabunny';
import { translate } from '../support/catalog-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { startHostServer } from '../support/host-server';
import { readFixtureReviewWorkspace, seedReviewVideo } from '../support/quick-editor-media-fixture';
import { checkInspectorPaintedFont, chooseInspectorValue } from '../support/inspector-utilities';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from '../extension-critical.helpers';

async function readGalleryPixels(
  page: Page,
  bytes: string,
  times: number[],
  mimeType: 'video/webm' | 'video/mp4'
) {
  return page.evaluate(
    async ({ bytes, times, mimeType }) => {
      const url = URL.createObjectURL(
        new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type: mimeType })
      );
      const video = document.createElement('video');
      document.body.append(video);
      video.muted = true;
      try {
        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve();
          video.onerror = () => reject(new Error('Gallery reference decode failed.'));
          video.src = url;
        });
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext('2d')!;
        const samples = [];
        for (const time of times) {
          const mediaTime = await new Promise<number>((resolve) => {
            const presented = (_now: number, metadata: VideoFrameCallbackMetadata) => {
              if (Math.abs(metadata.mediaTime - time) < 0.5 / 30 + 0.000001)
                resolve(metadata.mediaTime);
              else video.requestVideoFrameCallback(presented);
            };
            video.requestVideoFrameCallback(presented);
            video.currentTime = time;
          });
          context.drawImage(video, 0, 0);
          const x = Math.floor(canvas.width / 2),
            y = Math.floor(canvas.height / 2);
          samples.push({
            time,
            mediaTime,
            x,
            y,
            pixel: [...context.getImageData(x, y, 1, 1).data].slice(0, 3),
          });
        }
        return { width: canvas.width, height: canvas.height, samples };
      } finally {
        video.removeAttribute('src');
        video.load();
        video.remove();
        URL.revokeObjectURL(url);
      }
    },
    { bytes, times, mimeType }
  );
}

async function openGalleryCutFixture(
  page: Page,
  host: { origin: string },
  theme: 'dark' | 'light'
) {
  await applyHarnessBootstrap(page, {
    preserveMediaLibrary: true,
    storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': theme },
  });
  await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=${theme}`);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  await seedReviewVideo(page, 'review-cut-vfr.webm', { width: 160, height: 90, duration: 6 });
  await page.reload();
  await page.getByRole('button', { name: 'beta-v1.webm', exact: true }).first().click();
  await page.locator('[data-ui="gallery.videoReview.enter"]').click();
  const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
  const button = (key: Parameters<typeof translate>[0]) =>
    dialog.getByRole('button', { name: label(key), exact: true });
  await button('gallery.videoReview.advancedEditing').click();
  return { dialog, button, label };
}

for (const variant of [
  {
    type: 'dissolve',
    format: 'WEBM',
    viewport: PRIMARY_BROWSER_VIEWPORTS[0]!,
    inactive: false,
    imageEdges: false,
  },
  {
    type: 'dissolve',
    format: 'WEBM',
    viewport: PRIMARY_BROWSER_VIEWPORTS[0]!,
    inactive: true,
    imageEdges: false,
  },
  {
    type: 'fade-black',
    format: 'MP4',
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    inactive: false,
    imageEdges: false,
  },
  {
    type: 'fade-black',
    format: 'MP4',
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    inactive: true,
    imageEdges: false,
  },
  {
    type: 'dissolve',
    format: 'WEBM',
    viewport: PRIMARY_BROWSER_VIEWPORTS[0]!,
    inactive: false,
    imageEdges: true,
  },
  {
    type: 'fade-black',
    format: 'MP4',
    viewport: PRIMARY_BROWSER_VIEWPORTS[1]!,
    inactive: false,
    imageEdges: true,
  },
] as const) {
  test(
    `Gallery cut VFR pixels survive real ${variant.format} export ` +
      `${variant.type}${variant.inactive ? ' retained edge-adjacent' : ''}` +
      `${variant.imageEdges ? ' fractional-image-edges' : ''}`,
    async ({ page }, info) => {
      test.setTimeout(180000);
      page.setDefaultTimeout(10000);
      await page.setViewportSize({ ...variant.viewport.size });
      const theme = variant.imageEdges && variant.format === 'MP4' ? 'dark' : 'light';
      await page.emulateMedia({ colorScheme: theme });
      const host = await startHostServer();
      try {
        const fixture = await readFile(new URL('../fixtures/review-cut-vfr.webm', import.meta.url));
        const source = new Input({
          source: new BlobSource(new Blob([Uint8Array.from(fixture)])),
          formats: ALL_FORMATS,
        });
        try {
          const track = await source.getPrimaryVideoTrack();
          if (!track) throw new Error('Missing VFR source video.');
          const timestamps: number[] = [];
          for await (const packet of new EncodedPacketSink(track).packets())
            timestamps.push(packet.timestamp);
          timestamps.sort((a, b) => a - b);
          expect(
            new Set(
              timestamps.slice(1).map((time, i) => Math.round((time - timestamps[i]!) * 1_000_000))
            ).size
          ).toBeGreaterThan(1);
          await writeFile(info.outputPath('source-timestamps.json'), JSON.stringify(timestamps));
        } finally {
          source.dispose();
        }
        const { dialog, button, label } = await openGalleryCutFixture(page, host, theme);
        const ranges = variant.inactive
          ? [
              [0, 0.3],
              [2.1, 3],
              [3, 4.2],
            ]
          : [[2, 4]];
        for (const [index, [start, end]] of ranges.entries()) {
          await button('gallery.videoReview.cutMode').click();
          const plane = dialog.locator('[data-ui="gallery.videoReview.timePlane"]');
          const lane = plane.locator(
            (await plane.getAttribute('data-active-tool-lane')) === 'source'
              ? '[data-ui="gallery.videoReview.sourceLane"]'
              : '[data-ui="gallery.videoReview.ruler"]'
          );
          const box = (await lane.boundingBox())!;
          const duration = Number(await plane.getAttribute('aria-valuemax'));
          await page.mouse.move(box.x + (box.width * start) / duration, box.y + 12);
          await page.mouse.down();
          await page.mouse.move(box.x + (box.width * end) / duration, box.y + 12, { steps: 8 });
          await page.mouse.up();
          await expect(dialog.locator('[data-ui="gallery.videoReview.editBlock"]')).toHaveCount(
            index + 1
          );
          if (variant.imageEdges) {
            // Pointer placement creates the interval; exact fields establish the intended output ticks.
            for (const [key, value] of [
              ['rangeStart', start],
              ['rangeEnd', end],
            ] as const) {
              const field = dialog.getByRole('textbox', {
                name: label(`gallery.videoReview.${key}`),
                exact: true,
              });
              // Commit a distinct visible value before returning to an exact half-tick boundary.
              for (const authored of [value + (key === 'rangeStart' ? 0.01 : -0.01), value]) {
                await field.fill(String(authored));
                await field.press('Enter');
                await expect
                  .poll(async () => {
                    const workspace = await readFixtureReviewWorkspace(page);
                    const cut = workspace
                      ? inspectVideoWorkspace(workspace).document?.edits.find(
                          (edit) => edit.kind === 'cut'
                        )
                      : undefined;
                    return key === 'rangeStart' ? cut?.start : cut?.end;
                  })
                  .toBe(authored);
              }
            }
          }
          const fields = dialog.locator('[data-ui="gallery.videoReview.cutTransition"]');
          await expect(fields).toBeAttached();
          const section = fields.locator('xpath=ancestor::details[1]');
          if ((await section.getAttribute('open')) === null)
            await section.locator(':scope > summary').click();
          await expect(fields).toBeVisible();
          await chooseInspectorValue(
            page,
            fields,
            label('gallery.videoReview.cutTransition'),
            label(
              variant.type === 'dissolve'
                ? 'gallery.videoReview.cutDissolve'
                : 'gallery.videoReview.cutFadeColor'
            )
          );
          const total = fields.getByRole('textbox', {
            name: label('gallery.videoReview.zoomTransitionDuration'),
            exact: true,
          });
          await total.fill('1');
          await total.press('Tab');
        }
        if (variant.imageEdges) {
          await button('gallery.videoReview.scene').click();
          const presentation = dialog.locator(
            '[data-ui="gallery.videoReview.presentationInspector"]'
          );
          for (const side of ['intro', 'outro'] as const) {
            const section = presentation.locator(
              `section[aria-label="${label(
                side === 'intro'
                  ? 'gallery.videoReview.presentationIntro'
                  : 'gallery.videoReview.presentationOutro'
              )}"]`
            );
            await section
              .getByRole('button', {
                name: label('gallery.videoReview.presentationBookend'),
                exact: true,
              })
              .click();
            const chooser = page.waitForEvent('filechooser');
            await section
              .getByRole('button', {
                name: label('gallery.videoReview.presentationComputer'),
                exact: true,
              })
              .click();
            const png = await page.evaluate(() => {
              const canvas = document.createElement('canvas');
              canvas.width = 32;
              canvas.height = 16;
              const context = canvas.getContext('2d')!;
              context.fillStyle = '#ff0000';
              context.fillRect(0, 0, 32, 16);
              return canvas.toDataURL('image/png').split(',')[1]!;
            });
            await (
              await chooser
            ).setFiles({
              name: `${side}-card.png`,
              mimeType: 'image/png',
              buffer: Buffer.from(png, 'base64'),
            });
            await expect(presentation).toHaveAttribute('aria-busy', 'false');
            const duration = section
              .locator('[data-ui="shared.ui.presentation-media-fields"]')
              .getByRole('textbox', {
                name: label('gallery.videoReview.presentationDuration'),
                exact: true,
              });
            await duration.fill('0.15');
            await duration.press('Enter');
            await expect(section.locator('[data-out-of-scale="true"]')).toHaveCount(0);
            await duration.focus();
            await checkInspectorPaintedFont(page, duration, 'numeric');
            await duration.press('Tab');
            await duration.scrollIntoViewIfNeeded();
            await page.screenshot({
              path: info.outputPath(`fractional-gallery-${side}.png`),
              fullPage: false,
            });
            await chooseInspectorValue(
              page,
              section,
              label(
                side === 'intro'
                  ? 'gallery.videoReview.presentationJoinIntro'
                  : 'gallery.videoReview.presentationJoinOutro'
              ),
              label(
                variant.type === 'dissolve'
                  ? 'gallery.videoReview.cutDissolve'
                  : 'gallery.videoReview.cutFadeColor'
              )
            );
          }
          await page.screenshot({
            path: info.outputPath('fractional-gallery-cards.png'),
            fullPage: false,
          });
        }
        await button('gallery.videoReview.pointerTool').click();
        await dialog.locator('[data-ui="gallery.videoReview.openExport"]').click();
        await chooseInspectorValue(
          page,
          dialog,
          label('videoEditor.exportDialog.formatLabel'),
          variant.format === 'MP4' ? 'MP4' : 'WebM'
        );
        await dialog.locator('[data-ui="gallery.videoReview.profileDetails"] summary').click();
        await chooseInspectorValue(page, dialog, label('gallery.videoReview.exportCodec'), 'VP9');
        await dialog.locator('[data-ui="gallery.videoReview.profileDetails"] summary').click();
        await chooseInspectorValue(
          page,
          dialog,
          label('videoEditor.exportDialog.resolutionLabel'),
          label('gallery.videoReview.exportSceneSize')
        );
        await chooseInspectorValue(
          page,
          dialog,
          label('gallery.videoReview.exportFrameRate'),
          '30'
        );
        const downloading = page.waitForEvent('download');
        await button('gallery.videoReview.downloadVideo').click();
        const download = await downloading;
        const referencePath = info.outputPath(`gallery-reference.${variant.format.toLowerCase()}`);
        await download.saveAs(referencePath);
        const times = (
          variant.inactive ? [0, 0.3, 1.5, 1.8, 2, 3.3] : [1.5, 1.7, 1.9, 2, 2.1, 2.3, 74 / 30]
        ).map((time) => time + (variant.imageEdges ? 5 / 30 : 0) + 0.001);
        if (variant.imageEdges)
          times.push(0.001, 4 / 30 + 0.001, 5 / 30 + 0.001, 125 / 30 + 0.001, 128 / 30 + 0.001);
        const gallery = await readGalleryPixels(
          page,
          (await readFile(referencePath)).toString('base64'),
          times,
          variant.format === 'MP4' ? 'video/mp4' : 'video/webm'
        );
        await writeFile(
          info.outputPath('gallery-cut-pixels.json'),
          JSON.stringify(gallery, null, 2)
        );
        // Red also exists in retained moving frames. The endpoint window begins with blue at1.8.
        for (const sample of gallery.samples)
          if (
            !variant.inactive &&
            sample.mediaTime >= 1.8 + (variant.imageEdges ? 5 / 30 : 0) &&
            sample.mediaTime < (variant.imageEdges ? 125 / 30 : 4)
          )
            expect(sample.pixel[0]).toBeLessThan(15);
      } finally {
        host.server.closeAllConnections();
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`muted Gallery audio can be restored after reopening ${viewport.size.width}`, async ({
    page,
  }, info) => {
    test.setTimeout(120_000);
    page.setDefaultTimeout(10000);
    await page.setViewportSize({ ...viewport.size });
    await page.addInitScript(() => {
      const meters: AnalyserNode[] = [];
      AudioNode.prototype.connect = new Proxy(AudioNode.prototype.connect, {
        apply(target, receiver, args) {
          if (receiver instanceof AudioNode && args[0] instanceof AudioDestinationNode) {
            const meter = receiver.context.createAnalyser();
            meters.push(meter);
            Reflect.apply(target, receiver, [meter]);
            return Reflect.apply(target, meter, args);
          }
          return Reflect.apply(target, receiver, args);
        },
      });
      Object.defineProperty(window, '__sniptaleMutedAudioRms', {
        value: () => {
          return Math.max(
            0,
            ...meters.map((meter) => {
              const data = new Float32Array(meter.fftSize);
              meter.getFloatTimeDomainData(data);
              return Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length);
            })
          );
        },
      });
    });
    const rms = () =>
      page.evaluate(() => {
        const probe: unknown = Reflect.get(window, '__sniptaleMutedAudioRms');
        if (typeof probe !== 'function') throw new Error('Missing audio meter');
        const value: unknown = probe();
        if (typeof value !== 'number') throw new Error('Invalid audio meter result');
        return value;
      });
    const host = await startHostServer();
    const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
    try {
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        storage: {
          'sniptale-locale-preference': 'en',
          'sniptale-theme-preference': 'dark',
        },
      });
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=dark`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(page, 'review-vp8-opus.webm', { width: 160, height: 90, duration: 12 });
      await page.reload();
      await page
        .getByRole('button', { name: /beta-v1.webm/ })
        .first()
        .click();
      await page.locator('[data-ui="gallery.videoReview.enter"]').click();
      const dialog = page.locator('dialog');
      await dialog
        .getByRole('button', { name: label('gallery.videoReview.advancedEditing'), exact: true })
        .click();
      const master = dialog.getByRole('switch', {
        name: `${label('gallery.videoReview.trackEnabled')}: ${label('gallery.videoReview.audioOriginal')}`,
      });
      if (!(await master.isVisible()))
        await dialog
          .getByRole('button', { name: label('gallery.videoReview.trackSettings'), exact: true })
          .click();
      await master.click();
      await expect(master).toHaveAttribute('aria-checked', 'false');
      await expect
        .poll(
          async () => (await readFixtureReviewWorkspace(page))?.advanced.ui.tracks.originalAudio
        )
        .toBe(false);
      await page.reload();
      await expect(dialog.locator('[data-ui="gallery.videoReview.timePlane"]')).toBeVisible();
      if (!(await master.isVisible()))
        await dialog
          .getByRole('button', { name: label('gallery.videoReview.trackSettings'), exact: true })
          .click();
      await expect(master).toHaveAttribute('aria-checked', 'false');
      await master.click();
      await expect(master).toHaveAttribute('aria-checked', 'true');
      await expect
        .poll(
          async () => (await readFixtureReviewWorkspace(page))?.advanced.ui.tracks.originalAudio
        )
        .toBe(true);
      await dialog.locator('[data-play-toggle]').first().click();
      await expect.poll(rms).toBeGreaterThan(0.01);
      await writeFile(
        info.outputPath('audio-signal-proof.json'),
        JSON.stringify({ restoredRms: await rms(), minimumAudibleSignalRms: 0.01 })
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

async function reopenBasicEdit(
  page: Page,
  host: { origin: string },
  info: TestInfo,
  kind: 'freeze' | 'cut'
) {
  const { dialog, button, label } = await openGalleryCutFixture(page, host, 'light');
  const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
  const box = (await ruler.boundingBox())!;
  await ruler.click({ position: { x: box.width / 3, y: 8 } });
  if (kind === 'freeze') {
    await button('gallery.videoReview.freezeFrame').click();
    await expect(dialog.locator('[data-ui="gallery.videoReview.freezeBlock"]')).toHaveCount(1);
  } else {
    await button('gallery.videoReview.cutMode').click();
    const fields = dialog.locator('[data-ui="gallery.videoReview.cutTransition"]');
    await fields
      .getByRole('button', { name: label('gallery.videoReview.cutTransition'), exact: true })
      .click();
    await page
      .locator('[data-ui="gallery.videoReview.presetDrawer"]')
      .getByRole('button', { name: label('gallery.videoReview.cutDissolve'), exact: true })
      .dblclick();
    const total = await openNumericControl(
      fields,
      label('gallery.videoReview.zoomTransitionDuration')
    );
    await total.fill('1');
    await total.press('Tab');
    await chooseInspectorValue(
      page,
      fields,
      label('gallery.videoReview.transitionScope'),
      label('gallery.videoReview.transitionScopeVideo')
    );
  }
  const mode = button('gallery.videoReview.advancedEditing');
  await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
  await page.getByRole('menuitem', { name: label('gallery.videoReview.returnBasicMode') }).click();
  await expect(mode).toHaveAttribute('data-suppressed-advanced', 'true');
  await expect
    .poll(async () => (await readFixtureReviewWorkspace(page))?.advanced.ui.mode)
    .toBe('basic');
  const original = (await readFixtureReviewWorkspace(page))!;
  await page.reload();
  await expect(mode).toHaveAttribute('data-suppressed-advanced', 'true');
  await page.screenshot({ path: info.outputPath(`basic-${kind}-restored.png`), fullPage: false });
  expect(await readFixtureReviewWorkspace(page)).toEqual(original);
  return original;
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`Basic cut transition remains saved after reopening at ${viewport.size.width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ ...viewport.size });
    const host = await startHostServer();
    try {
      const original = await reopenBasicEdit(page, host, info, 'cut');
      const cut = inspectVideoWorkspace(original).document?.edits.find(
        (edit) => edit.kind === 'cut'
      );
      // Ruler coordinates round to screen pixels.
      expect(cut?.start).toBeCloseTo(2, 2);
      expect(cut?.end).toBeCloseTo(4, 2);
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });

  test(`Basic freeze remains saved after reopening at ${viewport.size.width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ ...viewport.size });
    const host = await startHostServer();
    try {
      const original = await reopenBasicEdit(page, host, info, 'freeze');
      const hold = inspectVideoWorkspace(original).document?.edits.find(
        (edit) => edit.kind === 'freeze'
      );
      if (!hold) throw new Error('Missing Gallery freeze');
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}
