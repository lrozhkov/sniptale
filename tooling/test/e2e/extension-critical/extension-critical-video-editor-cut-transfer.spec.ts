import {
  createVideoProjectFromRecording,
  createVideoProjectTrack,
} from '../../../../apps/extension/src/features/video/project/factories/creation';
import {
  VideoClipLinkMode,
  VideoTrackKind,
} from '../../../../apps/extension/src/features/video/project/types';
import { isHydratableVideoProject } from '../../../../apps/extension/src/features/video/project/validation/root';
import { numericControl, openNumericControl } from '../support/inspector-numeric';
import { inspectVideoWorkspace } from '../../../../apps/extension/src/composition/persistence/review-workspaces/parser';
import { readNativeReviewWorkspace } from '../support/native-review-workspace';
import { hydrateVideoProject } from '../../../../apps/extension/src/features/video/project/hydration';
import { resolveVideoProjectCompositionJoinPlans } from '../../../../apps/extension/src/features/video/project/scene/joins';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from 'mediabunny';
import { translate } from '../support/catalog-fixture';
import { PRIMARY_BROWSER_VIEWPORTS } from '../support/browser-viewport';
import { startHostServer } from '../support/host-server';
import { readFixtureReviewWorkspace, seedReviewVideo } from '../support/quick-editor-media-fixture';
import { checkInspectorPaintedFont, chooseInspectorValue } from '../support/inspector-utilities';
import { readNativeVideoProject } from '../support/native-video-project';
import {
  encodedNativeVideoSamples,
  readEncodedAudioWindows,
} from '../support/native-video-export-proof';
import {
  applyHarnessBootstrap,
  GALLERY_HARNESS_PATH,
  VIDEO_EDITOR_HARNESS_PATH,
} from '../extension-critical.helpers';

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
    `Gallery cut VFR pixels survive Native transfer and real ${variant.format} export ` +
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
                    const workspace = await readNativeReviewWorkspace(
                      page,
                      'recording:beta-v1-recording'
                    );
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
        await chooseInspectorValue(page, dialog, label('gallery.videoReview.exportCodec'), 'VP9');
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
        await dialog.locator('[data-ui="gallery.videoReview.openVideoEditor"]').click();
        await expect
          .poll(
            async () =>
              (await page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs() ?? [])).length
          )
          .toBe(1);
        const tab = (
          await page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs() ?? [])
        )[0]!;
        const nativeQuery = new URL(tab.url!).searchParams;
        nativeQuery.set('theme', theme);
        await page.goto(`${host.origin}${VIDEO_EDITOR_HARNESS_PATH}?${nativeQuery}`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
        let native = (await readNativeVideoProject(page))!;
        expect(native.compositionJoins?.[0]).toMatchObject({
          sampling: 'cut',
          transition: { type: variant.type },
        });
        expect(native.duration).toBeCloseTo(
          variant.inactive ? 3.6 : variant.imageEdges ? 4.3 : 4,
          5
        );
        if (variant.imageEdges) {
          expect(native.bookendPresets?.intro.image?.duration).toBe(0.15);
          expect(native.bookendPresets?.outro.image?.duration).toBe(0.15);
          const intro = native.clips.find(({ id }) => id === `${native.id}:bookend:intro:media`)!;
          const outro = native.clips.find(({ id }) => id === `${native.id}:bookend:outro:media`)!;
          expect(intro).toMatchObject({ type: 'IMAGE', startTime: 0, duration: 5 / 30 });
          expect(outro.type).toBe('IMAGE');
          expect(outro.startTime).toBeCloseTo(125 / 30, 12);
          expect(outro.duration).toBeCloseTo(4.3 - 125 / 30, 12);
          await page.locator('[data-ui="video-editor.timeline.toolbar.fit-project"]').click();
          await page.locator(`[data-project-timeline-clip="${intro.id}"]`).click();
          await page
            .getByRole('tab', {
              name: label('videoEditor.sidebar.inspectorGroupTransform'),
              exact: true,
            })
            .click();
          const rotation = page.getByRole('textbox', {
            name: label('videoEditor.sidebar.rotationLabel'),
            exact: true,
          });
          await rotation.fill('5');
          await rotation.press('Enter');
          await expect
            .poll(
              async () =>
                (await readNativeVideoProject(page))?.clips.find(({ id }) => id === intro.id)
                  ?.transform.rotation
            )
            .toBe(5);
          await checkInspectorPaintedFont(page, rotation, 'numeric');
          await page.screenshot({
            path: info.outputPath('fractional-native-card-inspector.png'),
            fullPage: false,
          });
          await page.locator('[data-ui="video-editor.timeline.toolbar.undo"]').click();
          await expect
            .poll(async () => (await readNativeVideoProject(page))?.clips)
            .toEqual(hydrateVideoProject(native).clips);
          native = (await readNativeVideoProject(page))!;
        }
        if (variant.inactive) {
          const workspace = (await readNativeReviewWorkspace(page, 'recording:beta-v1-recording'))!;
          const cuts = inspectVideoWorkspace(workspace).document!.edits.filter(
            (edit) => edit.kind === 'cut'
          );
          expect(cuts).toHaveLength(3);
          expect(native.compositionJoins).toHaveLength(3);
          expect(native.clips.filter((clip) => clip.type === 'VIDEO')).toHaveLength(2);
          expect(resolveVideoProjectCompositionJoinPlans(native)).toEqual([]);
          for (const cut of cuts) {
            const join = native.compositionJoins!.find((join) =>
              join.id.endsWith(`:cut:${cut.id}`)
            )!;
            expect(join.clipId).toBeUndefined();
            expect(join.edge).toBeUndefined();
            expect(join.transition).toEqual(cut.transition);
            expect(join.sourceRange).toMatchObject({ start: cut.start, end: cut.end });
          }
          await page.locator('[data-ui="video-editor.materials.show-use"] button').click();
          const uses = page
            .getByRole('option')
            .filter({ hasText: label('videoEditor.sidebar.compositionJoins') });
          await expect(uses).toHaveText([
            `${label('videoEditor.sidebar.compositionJoins')} · 0:00.000 – 0:00.300`,
            `${label('videoEditor.sidebar.compositionJoins')} · 0:02.100 – 0:03.000`,
            `${label('videoEditor.sidebar.compositionJoins')} · 0:03.000 – 0:04.200`,
          ]);
          await page.screenshot({
            path: info.outputPath('retained-cut-material-uses.png'),
            fullPage: false,
          });
          await uses.last().scrollIntoViewIfNeeded();
          await page.screenshot({
            path: info.outputPath('retained-cut-material-uses-scrolled.png'),
            fullPage: false,
          });
          await uses.last().click();
          await expect(
            page.getByRole('button', { name: label('videoEditor.sidebar.sceneEdges'), exact: true })
          ).toHaveAttribute('aria-pressed', 'true');
          const inspector = page.locator('[data-ui="video-editor.scene-edges.inspector"]');
          await expect(
            inspector.getByRole('button', {
              name: label('videoEditor.sidebar.compositionJoinSeek'),
              exact: true,
            })
          ).toHaveCount(0);
          await expect(
            inspector.getByText(label('videoEditor.sidebar.sourceIn'), { exact: true })
          ).toHaveCount(3);
          const fields = inspector
            .locator('[data-ui="shared.ui.presentation-join-fields"]')
            .first();
          const firstJoin = native.compositionJoins!.find((join) => join.sourceRange?.start === 0)!;
          const other = variant.type === 'dissolve' ? 'fade-black' : 'dissolve';
          for (const type of [other, variant.type]) {
            await chooseInspectorValue(
              page,
              fields,
              label('videoEditor.sidebar.compositionJoin'),
              label(
                type === 'dissolve'
                  ? 'gallery.videoReview.cutDissolve'
                  : 'gallery.videoReview.cutFadeColor'
              )
            );
            await expect
              .poll(
                async () =>
                  (await readNativeVideoProject(page))?.compositionJoins?.find(
                    (join) => join.id === firstJoin.id
                  )?.transition?.type
              )
              .toBe(type);
          }
          await expect
            .poll(async () => (await readNativeVideoProject(page))?.compositionJoins)
            .toEqual(native.compositionJoins);
          await page.screenshot({
            path: info.outputPath('retained-cut-inspector.png'),
            fullPage: false,
          });
        }
        const settings = {
          format: variant.format,
          fps: 30,
          width: native.width,
          height: native.height,
          resolution: 'SOURCE',
          quality: 'MEDIUM',
          scope: 'project',
          burnInSubtitles: false,
          downloadAfterExport: false,
          subtitleSidecarFormats: [],
          ...(variant.format === 'MP4' ? { mp4VideoCodec: 'VP9' } : { webmVideoCodec: 'VP9' }),
        } as const;

        if (!variant.inactive && !variant.imageEdges) {
          const originalNative = native;
          const outgoing = native.clips.find(
            (clip) => clip.type === 'VIDEO' && clip.startTime === 0
          )!;
          const incoming = native.clips.find(
            (clip) => clip.type === 'VIDEO' && clip.startTime > 0
          )!;
          const sourceNode = page.locator(`[data-project-timeline-clip="${outgoing.id}"]`);
          await sourceNode.scrollIntoViewIfNeeded();
          await sourceNode.evaluate((node) =>
            node.scrollIntoView({ block: 'center', inline: 'nearest' })
          );
          await sourceNode.click();
          await page
            .getByRole('tab', {
              name: label('videoEditor.sidebar.inspectorGroupTiming'),
              exact: true,
            })
            .click();
          const rate = page.getByRole('textbox', {
            name: label('videoEditor.sidebar.playbackRateLabel'),
            exact: true,
          });
          await rate.fill('2');
          await rate.press('Enter');
          await expect
            .poll(
              async () =>
                (await readNativeVideoProject(page))?.clips.find((clip) => clip.id === outgoing.id)
                  ?.duration
            )
            .toBeCloseTo(1, 5);
          expect(
            resolveVideoProjectCompositionJoinPlans((await readNativeVideoProject(page))!)
          ).toEqual([]);
          await page
            .locator(`[data-track-lane-id="${incoming.trackId}"]`)
            .getByRole('button', { name: label('videoEditor.timeline.closeGap'), exact: true })
            .first()
            .click();
          await expect
            .poll(
              async () =>
                resolveVideoProjectCompositionJoinPlans((await readNativeVideoProject(page))!)[0]
                  ?.seam
            )
            .toBeCloseTo(1, 5);
          const edited = (await readNativeVideoProject(page))!;
          const worker = await page.context().newPage();
          try {
            await applyHarnessBootstrap(worker, {
              preserveMediaLibrary: true,
              storage: { 'sniptale-locale-preference': 'en', 'sniptale-theme-preference': theme },
            });
            const modified = await encodedNativeVideoSamples(
              worker,
              host.origin,
              edited,
              variant.format,
              [
                {
                  time: 0.501,
                  x: Math.floor(edited.width / 2),
                  y: Math.floor(edited.height / 2),
                  expected: variant.type === 'dissolve' ? [0, 127, 127] : [0, 0, 0],
                },
              ],
              { start: 0.5, end: 1.5 },
              undefined,
              { ...settings, scope: 'selected-range', rangeStartSeconds: 0.5, rangeEndSeconds: 1.5 }
            );
            expect(modified.samples[0]!.error).toBeLessThanOrEqual(12);
            await writeFile(
              info.outputPath('native-edited-source-export.json'),
              JSON.stringify({ edited, modified }, null, 2)
            );
          } finally {
            await worker.close();
          }
          expect(await readNativeVideoProject(page)).toEqual(edited);
          for (let step = 0; step < 2; step++)
            await page.locator('[data-ui="video-editor.timeline.toolbar.undo"]').click();
          await expect
            .poll(async () => (await readNativeVideoProject(page))?.clips)
            .toEqual(hydrateVideoProject(originalNative).clips);
          native = (await readNativeVideoProject(page))!;
        }

        await page.reload();
        await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
        expect((await readNativeVideoProject(page))!.compositionJoins).toEqual(
          native.compositionJoins
        );
        const output = await encodedNativeVideoSamples(
          page,
          host.origin,
          native,
          variant.format,
          gallery.samples.map((sample) => ({
            time: sample.time,
            x: sample.x,
            y: sample.y,
            expected: sample.pixel,
          })),
          undefined,
          undefined,
          settings
        );
        expect({ width: output.width, height: output.height }).toEqual({
          width: gallery.width,
          height: gallery.height,
        });
        await writeFile(
          info.outputPath('actual-cut-parity.json'),
          JSON.stringify({ gallery, native: output }, null, 2)
        );
        for (const [index, sample] of output.samples.entries()) {
          expect(
            Math.abs(sample.mediaTime - gallery.samples[index]!.mediaTime)
          ).toBeLessThanOrEqual(0.000001);
          expect(
            sample.error,
            JSON.stringify({ native: sample, gallery: gallery.samples[index] })
          ).toBeLessThanOrEqual(12);
          if (
            !variant.inactive &&
            sample.mediaTime >= 1.8 + (variant.imageEdges ? 5 / 30 : 0) &&
            sample.mediaTime < (variant.imageEdges ? 125 / 30 : 4)
          )
            expect(sample.pixel[0]).toBeLessThan(15);
          if (variant.inactive && index === gallery.samples.length - 1) {
            const reference = gallery.samples[index]!;
            expect(reference.mediaTime).toBeCloseTo(3.3, 6);
            for (const [channel, value] of sample.pixel.slice(0, 3).entries())
              expect(Math.abs(value - reference.pixel[channel]!)).toBeLessThanOrEqual(3);
          }
        }
        await writeFile(
          info.outputPath('actual-cut-parity.json'),
          JSON.stringify({ gallery, native: output }, null, 2)
        );
      } finally {
        host.server.closeAllConnections();
        await new Promise<void>((resolve) => host.server.close(() => resolve()));
      }
    }
  );
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`muted Gallery audio can be restored in Native ${viewport.size.width}`, async ({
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
          async () =>
            (await readNativeReviewWorkspace(page, 'recording:beta-v1-recording'))?.advanced.ui
              .tracks.originalAudio
        )
        .toBe(false);
      const sourceBefore = await readNativeReviewWorkspace(page, 'recording:beta-v1-recording');
      await dialog.locator('[data-ui="gallery.videoReview.openExport"]').click();
      await dialog.locator('[data-ui="gallery.videoReview.openVideoEditor"]').click();
      await expect
        .poll(() => page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().length ?? 0))
        .toBe(1);
      const tab = (await page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs() ?? []))[0]!;
      const query = new URL(tab.url!).searchParams;
      query.set('theme', 'dark');
      const nativeUrl = `${host.origin}${VIDEO_EDITOR_HARNESS_PATH}?${query}`;
      await page.goto(nativeUrl);
      await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
      const project = (await readNativeVideoProject(page))!;
      const reopenUrl =
        `${host.origin}${VIDEO_EDITOR_HARNESS_PATH}?project=` +
        `${encodeURIComponent(project.id)}&theme=dark`;
      const audio = project.clips.find((clip) => clip.type === 'AUDIO')!;
      expect(project.tracks.find((track) => track.id === audio.trackId)?.visible).toBe(false);
      expect(audio.muted).toBe(false);
      expect(await readNativeReviewWorkspace(page, 'recording:beta-v1-recording')).toEqual(
        sourceBefore
      );
      const play = page.getByRole('button', {
        name: label('videoEditor.timeline.play'),
        exact: true,
      });
      const pause = page.getByRole('button', {
        name: label('videoEditor.timeline.pause'),
        exact: true,
      });
      await play.click();
      await pause.waitFor();
      await expect.poll(rms).toBeLessThan(0.001);
      await page
        .getByRole('button', { name: label('videoEditor.timeline.trackAudioMuted'), exact: true })
        .click();
      if (await play.isVisible()) await play.click();
      await expect.poll(rms).toBeGreaterThan(0.01);
      await pause.click();
      await expect
        .poll(
          async () =>
            (await readNativeVideoProject(page))?.tracks.find((track) => track.id === audio.trackId)
              ?.visible
        )
        .toBe(true);
      await page.screenshot({
        path: info.outputPath('transferred-track-restored.png'),
        fullPage: false,
      });
      // Reopen a project with the exact legacy failure shape, without changing its media bytes.
      const legacy = (await readNativeVideoProject(page))!;
      legacy.clips = legacy.clips.map((clip) =>
        clip.type === 'AUDIO' ? { ...clip, muted: true } : clip
      );
      await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=dark`);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await page.evaluate(async (project) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('sniptale-db');
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        try {
          const tx = db.transaction('video_projects', 'readwrite');
          const done = new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
          });
          tx.objectStore('video_projects').put({
            id: project.id,
            createdAt: project.createdAt,
            updatedAt: project.updatedAt,
            project,
          });
          await done;
        } finally {
          db.close();
        }
      }, legacy);
      await page.goto(reopenUrl);
      await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
      await page.locator(`[data-project-timeline-clip="${audio.id}"]`).click();
      const group = page.getByRole('tab', {
        name: label('videoEditor.sidebar.inspectorGroupAudio'),
        exact: true,
      });
      await group.click();
      const volume = numericControl(page, label('videoEditor.sidebar.volumeLabel'));
      await expect(volume).toHaveValue('0');
      await (await openNumericControl(page, label('videoEditor.sidebar.volumeLabel'))).fill('70');
      await volume.press('Enter');
      await expect
        .poll(
          async () =>
            (await readNativeVideoProject(page))?.clips.find((clip) => clip.id === audio.id)?.muted
        )
        .toBe(false);
      await page.locator('[data-ui="video-editor.timeline.toolbar.undo"]').click();
      await expect(volume).toHaveValue('0');
      await expect
        .poll(
          async () =>
            (await readNativeVideoProject(page))?.clips.find((clip) => clip.id === audio.id)?.muted
        )
        .toBe(true);
      await page.locator('[data-ui="video-editor.timeline.toolbar.redo"]').click();
      await expect(volume).toHaveValue('70');
      await expect
        .poll(
          async () =>
            (await readNativeVideoProject(page))?.clips.find((clip) => clip.id === audio.id)?.muted
        )
        .toBe(false);
      await play.click();
      await expect.poll(rms).toBeGreaterThan(0.01);
      await pause.click();
      await page.screenshot({
        path: info.outputPath('legacy-muted-clip-restored.png'),
        fullPage: false,
      });
      await page.reload();
      await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
      expect(
        (await readNativeVideoProject(page))?.clips.find((clip) => clip.id === audio.id)?.muted
      ).toBe(false);
      await page
        .getByRole('button', { name: label('videoEditor.timeline.play'), exact: true })
        .click();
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

async function transferBasicEdit(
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
  if (kind === 'freeze') {
    await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
    const copy = page.getByRole('menuitem', { name: label('gallery.videoReview.openVideoEditor') });
    await expect(copy).toContainText(label('gallery.videoReview.nativeCopyHint'));
    await copy.focus();
    await page.screenshot({ path: info.outputPath('copy-menu.png'), fullPage: false });
    await copy.press('Enter');
  } else {
    await dialog.locator('[data-ui="gallery.videoReview.openExport"]').click();
    const copy = dialog.locator('[data-ui="gallery.videoReview.openVideoEditor"]');
    await expect(copy).toContainText(label('gallery.videoReview.nativeCopyHint'));
    await copy.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('copy-export.png'), fullPage: false });
    await copy.click();
  }
  await expect
    .poll(() => page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().length ?? 0))
    .toBe(1);
  const tab = (await page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs() ?? []))[0]!;
  const url = host.origin + VIDEO_EDITOR_HARNESS_PATH;
  const target = new URL(tab.url!).searchParams;
  if (kind === 'freeze') {
    const stale = new URLSearchParams(target);
    stale.set('reviewRevision', String(original.revision + 1));
    await page.goto(`${url}?${stale}`);
    await expect(
      page.getByText(label('videoEditor.app.transferSourceChanged'), { exact: true })
    ).toBeVisible();
    expect(await readNativeVideoProject(page)).toBeUndefined();
    const alert = page.getByRole('alert');
    const heading = alert.getByRole('heading', { name: label('videoEditor.app.openFailed') });
    const recoveryButton = alert.getByRole('button', {
      name: label('videoEditor.app.returnToReview'),
    });
    const bounds = (await alert.boundingBox())!;
    const title = (await heading.boundingBox())!;
    const action = (await recoveryButton.boundingBox())!;
    expect(title.x - bounds.x).toBeGreaterThanOrEqual(16);
    expect(bounds.y + bounds.height - action.y - action.height).toBeGreaterThanOrEqual(16);
    await page.screenshot({ path: info.outputPath('transfer-refused.png'), fullPage: false });
    await recoveryButton.click();
    await expect
      .poll(async () => {
        const tabs = await page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs() ?? []);
        return tabs.at(-1)?.url;
      })
      .toContain('mode=edit');
    const recovery = await page.evaluate(
      () => window.__sniptaleHarness?.getCreatedTabs().at(-1)?.url
    );
    expect(new URL(recovery!).searchParams.get('mediaId')).toBe(original.aggregateId);
  }
  await page.goto(`${url}?${target}`);
  const timeline = page.locator('[data-ui="video-editor.timeline.surface"]');
  await timeline.waitFor();
  const project = (await readNativeVideoProject(page))!;
  return { original, project, label, url, timeline };
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`Basic cut transition can be restored in Native at ${viewport.size.width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ ...viewport.size });
    const host = await startHostServer();
    try {
      const { original, project, label, url, timeline } = await transferBasicEdit(
        page,
        host,
        info,
        'cut'
      );
      const cut = inspectVideoWorkspace(original).document?.edits.find(
        (edit) => edit.kind === 'cut'
      );
      // Ruler coordinates round to screen pixels. Transfer must retain the exact saved values.
      expect(cut?.start).toBeCloseTo(2, 2);
      expect(cut?.end).toBeCloseTo(4, 2);
      const join = project.compositionJoins?.[0];
      expect(join).toMatchObject({
        sourceRange: { start: cut!.start, end: cut!.end },
        disabled: true,
        transition: { type: 'dissolve', before: 0.5, after: 0.5 },
      });
      expect(resolveVideoProjectCompositionJoinPlans(project)).toEqual([]);
      for (const key of ['sceneProperties', 'sceneEdges'] as const) {
        await page
          .getByRole('button', { name: label(`videoEditor.sidebar.${key}`), exact: true })
          .click();
      }
      const enabled = page.getByRole('switch', {
        name: label('videoEditor.sidebar.compositionJoinEnabled'),
        exact: true,
      });
      await expect(enabled).toHaveAttribute('aria-checked', 'false');
      await enabled.click();
      await expect(enabled).toHaveAttribute('aria-checked', 'true');
      await expect
        .poll(async () =>
          resolveVideoProjectCompositionJoinPlans((await readNativeVideoProject(page))!)
        )
        .toHaveLength(1);
      expect(join?.scope).toBe('video');
      const scope = label('gallery.videoReview.transitionScope');
      const body = page.locator('body');
      await chooseInspectorValue(
        page,
        body,
        scope,
        label('gallery.videoReview.transitionScopeScene')
      );
      await expect
        .poll(
          async () => (await readNativeVideoProject(page))?.compositionJoins?.[0]?.scope ?? 'scene'
        )
        .toBe('scene');
      await chooseInspectorValue(
        page,
        body,
        scope,
        label('gallery.videoReview.transitionScopeVideo')
      );
      await expect
        .poll(async () => (await readNativeVideoProject(page))?.compositionJoins?.[0]?.scope)
        .toBe('video');
      await page
        .getByRole('button', { name: label('videoEditor.sidebar.compositionJoinSeek') })
        .click();
      // Verify the published canvas, not just the saved selection.
      await expect
        .poll(() =>
          page.locator('[data-preview-stage-canvas]').evaluate((node: HTMLCanvasElement) => {
            const sample = document.createElement('canvas');
            const context = sample.getContext('2d')!;
            context.drawImage(node, 0, 0, 16, 9);
            const [red, green, blue] = context.getImageData(8, 4, 1, 1).data;
            return Math.max(red!, Math.abs(green! - 128), Math.abs(blue! - 128));
          })
        )
        .toBeLessThan(15);
      await page.screenshot({ path: info.outputPath('restored-join.png'), fullPage: false });
      await page.goto(`${url}?project=${encodeURIComponent(project.id)}`);
      await timeline.waitFor();
      const reopened = (await readNativeVideoProject(page))!;
      expect(reopened.compositionJoins?.[0]?.transition).toEqual(join!.transition);
      expect(resolveVideoProjectCompositionJoinPlans(reopened)).toHaveLength(1);
      expect(await readNativeReviewWorkspace(page, original.aggregateId)).toEqual(original);
      expect(reopened.compositionJoins?.[0]?.scope).toBe('video');
      if (viewport.size.width === 1280) {
        const output = await encodedNativeVideoSamples(page, host.origin, reopened, 'WEBM', [
          { x: reopened.width / 2, y: reopened.height / 2, time: 2, expected: [0, 128, 128] },
        ]);
        await writeFile(info.outputPath('video-cut-export.json'), JSON.stringify(output, null, 2));
        // Retained PTS 1.8 is blue, 4.2 is green. Allow one output tick plus VP9 rounding.
        expect(output.samples[0]!.error, JSON.stringify(output.samples)).toBeLessThan(15);
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });

  test(`Basic freeze can be restored in Native at ${viewport.size.width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ ...viewport.size });
    const host = await startHostServer();
    try {
      const { original, project, label, url, timeline } = await transferBasicEdit(
        page,
        host,
        info,
        'freeze'
      );
      const hold = inspectVideoWorkspace(original).document?.edits.find(
        (edit) => edit.kind === 'freeze'
      );
      if (!hold) throw new Error('Missing Gallery freeze');
      expect(project.duration).toBe(6);
      const video = project.clips.find(
        (clip) => clip.type === 'VIDEO' && clip.disabledFreezes?.length
      );
      if (!video) throw new Error('Missing dormant freeze');
      await page.locator(`[data-project-timeline-clip="${video.id}"]`).click();
      await page
        .getByRole('tab', {
          name: label('videoEditor.sidebar.inspectorGroupTiming'),
          exact: true,
        })
        .click();
      const insert = page.getByRole('button', { name: label('videoEditor.sidebar.restoreFreeze') });
      await insert.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('saved-freeze.png'), fullPage: false });
      await insert.click();
      await expect(insert).toHaveCount(0);
      await expect
        .poll(async () => (await readNativeVideoProject(page))?.duration)
        .toBeCloseTo(6 + hold.duration, 6);
      await page.goto(`${url}?project=${encodeURIComponent(project.id)}`);
      await timeline.waitFor();
      const reopened = (await readNativeVideoProject(page))!;
      const held = reopened.clips.filter((clip) => clip.playbackWindow?.holdAt === 0);
      expect(held).toHaveLength(1);
      expect(held[0]).toMatchObject({
        type: 'VIDEO',
        muted: true,
        sourceStart: hold.frameTime,
        startTime: hold.start,
        duration: hold.duration,
      });
      expect(await readNativeReviewWorkspace(page, original.aggregateId)).toEqual(original);
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`Native keyed 3D survives split, undo and reopen at ${viewport.size.width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ ...viewport.size });
    const host = await startHostServer();
    try {
      const { project, original, timeline, label, url } = await transferBasicEdit(
        page,
        host,
        info,
        'cut'
      );
      const video = project.clips.find((clip) => clip.type === 'VIDEO' && clip.startTime === 0)!;
      const source = page.locator(`[data-project-timeline-clip="${video.id}"]`);
      await source.click({ position: { x: 18, y: 12 } });
      await page.locator('[data-ui="video-editor.library-tab.effects"]').press('Enter');
      const add = page.locator('[data-ui="video-editor.effects-library.add-3d"]');
      await expect(add).toBeEnabled();
      await add.press('Enter');
      const keys = page.locator('[data-ui="video-editor.motion.keys"]');
      await expect(keys).toBeVisible();
      const poses = async () =>
        (await readNativeVideoProject(page))?.motionRegions?.filter((part) => part.effect === '3d');
      await expect.poll(poses).toHaveLength(1);
      expect((await poses())![0]!.sourceBinding?.clipId).toBe(video.id);
      const handle = page.locator('[data-ui="video-editor.timeline.playhead-handle"]');
      for (let step = 0; step < 24; step++) await handle.press('ArrowRight');
      const addKey = keys.getByRole('button', {
        name: label('gallery.videoReview.focusAddKey'),
        exact: true,
      });
      await addKey.press('Enter');
      await expect.poll(async () => (await poses())?.[0]?.keys).toHaveLength(3);
      await page
        .getByRole('button', { name: label('gallery.videoReview.perspective'), exact: true })
        .click();
      const perspective = page.locator('[data-ui="video-editor.motion.perspective"]');
      const tilt = perspective.getByRole('textbox', {
        name: label('gallery.videoReview.perspectiveY'),
        exact: true,
      });
      await tilt.fill('35');
      await tilt.press('Tab');
      await expect
        .poll(async () => (await poses())?.[0]?.keys?.[1])
        .toMatchObject({ family: '3d', perspective: { rotateY: 35 } });
      const accepted = (await poses())![0]!;
      await keys.getByRole('button', { name: label('gallery.videoReview.focusKeyPrev') }).click();
      await keys.getByRole('button', { name: label('gallery.videoReview.focusKeyNext') }).click();
      await expect(tilt).toHaveValue('35');
      await tilt.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('keyed-3d.png'), fullPage: false });
      await source.click();
      await handle.press('ArrowRight');
      await page.keyboard.press('s');
      await expect.poll(poses).toHaveLength(2);
      const split = (await poses())!;
      expect(split[0]!.animation!.end).toBeCloseTo(split[1]!.animation!.start, 8);
      expect(split.map((part) => part.keys)).toEqual([accepted.keys, accepted.keys]);
      await page.locator('[data-ui="video-editor.timeline.toolbar.undo"]').click();
      await expect.poll(poses).toEqual([accepted]);
      await page.locator('[data-ui="video-editor.timeline.toolbar.redo"]').click();
      await expect.poll(poses).toEqual(split);
      await page.goto(`${url}?project=${encodeURIComponent(project.id)}`);
      await timeline.waitFor();
      expect(await poses()).toEqual(split);
      expect(await readNativeReviewWorkspace(page, original.aggregateId)).toEqual(original);
      if (viewport.size.width === 1280) {
        const reopened = (await readNativeVideoProject(page))!;
        const { width, height } = reopened;
        const points = [
          [0.5, 0.5],
          [0.04, 0.04],
          [0.96, 0.04],
          [0.04, 0.96],
          [0.96, 0.96],
        ] as const;
        const output = await encodedNativeVideoSamples(
          page,
          host.origin,
          reopened,
          'WEBM',
          points.map(([x, y]) => ({
            x: x * width,
            y: y * height,
            time: 0.8,
            expected: [255, 0, 0],
          }))
        );
        await writeFile(info.outputPath('keyed-3d-export.json'), JSON.stringify(output, null, 2));
        // Flat source is solid red. Allow VP9 chroma error on the interior, and
        // require the uncovered background at a corner of the tilted plane.
        expect(output.samples[0]!.error).toBeLessThan(12);
        expect(output.samples.slice(1).some((sample) => sample.error > 50)).toBe(true);
      } else {
        if (video.type !== 'VIDEO') throw Error('Missing transferred video');
        const { width, height } = project;
        const upper = createVideoProjectTrack(
          'V2',
          Math.max(...project.tracks.map((track) => track.order)) + 1,
          VideoTrackKind.PRIMARY
        );
        const left = {
          ...video,
          transform: {
            ...video.transform,
            x: 0,
            y: height / 4,
            width: width / 2,
            height: height / 2,
          },
        };
        const right = {
          ...left,
          id: 'right',
          sourceInstanceId: 'other-placement',
          trackId: upper.id,
          groupId: null,
          linkMode: VideoClipLinkMode.DETACHED,
          timelineLaneId: null,
          transform: { ...left.transform, x: width / 2 },
        };
        const opposite = {
          ...accepted,
          id: 'opposite',
          sourceBinding: { ...accepted.sourceBinding!, clipId: right.id },
          keys: accepted.keys!.map((key) =>
            key.family === '3d'
              ? { ...key, perspective: { ...key.perspective, rotateY: -key.perspective.rotateY } }
              : key
          ),
        };
        const pair = {
          ...project,
          tracks: [...project.tracks, upper],
          clips: [...project.clips.map((clip) => (clip.id === left.id ? left : clip)), right],
          motionRegions: [accepted, opposite],
        };
        expect(isHydratableVideoProject(pair)).toBe(true);
        const output = await encodedNativeVideoSamples(
          page,
          host.origin,
          pair,
          'WEBM',
          [0.05, 0.25, 0.45, 0.55, 0.75, 0.95].map((x, i) => ({
            x: x * width,
            y: height / 2,
            time: 0.8,
            expected: [i === 2 || i === 3 ? 0 : 255, 0, 0],
          }))
        );
        await writeFile(info.outputPath('dual-3d-export.json'), JSON.stringify(output, null, 2));
        for (const sample of output.samples)
          expect(sample.error, JSON.stringify(sample)).toBeLessThan(15);
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

for (const viewport of PRIMARY_BROWSER_VIEWPORTS) {
  test(`Native layers masks on the selected clip through Effects at ${viewport.size.width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ ...viewport.size });
    const host = await startHostServer();
    try {
      const { project, original, timeline, label } = await transferBasicEdit(
        page,
        host,
        info,
        'cut'
      );
      const video = project.clips.find((clip) => clip.type === 'VIDEO' && clip.startTime === 0)!;
      const source = page.locator(`[data-project-timeline-clip="${video.id}"]`);
      await source.click({ position: { x: 18, y: 12 } });
      await page.locator('[data-ui="video-editor.library-tab.effects"]').press('Enter');
      const masks = async () =>
        (await readNativeVideoProject(page))?.motionRegions?.filter(
          (part) => part.border || part.spotlight
        ) ?? [];
      for (const [index, family] of (['spotlight', 'lens', 'border'] as const).entries()) {
        if (index) await source.click({ position: { x: 18, y: 12 } });
        const button = page.locator(`[data-ui="video-editor.effects-library.add-${family}"]`);
        await expect(button).toBeEnabled();
        await button.click();
        await expect.poll(masks).toHaveLength(index + 1);
        const part = (await masks())[index]!;
        expect(part.sourceBinding?.clipId).toBe(video.id);
        expect(part.startTime + part.duration).toBeLessThanOrEqual(video.duration);
        expect(
          part.border ? 'border' : part.spotlight?.effect === 'magnify' ? 'lens' : 'spotlight'
        ).toBe(family);
      }
      const playhead = page.locator('[data-ui="video-editor.timeline.playhead-handle"]');
      for (let i = 0; i < 15; i++) await playhead.press('ArrowRight');
      const keys = page.locator('[data-ui="video-editor.motion.keys"]');
      await keys
        .getByRole('button', { name: label('gallery.videoReview.focusAddKey'), exact: true })
        .click();
      await expect.poll(async () => (await masks())[2]?.keys).toHaveLength(3);
      const saved = await masks();
      await expect(page.locator('[data-preview-stage-focus-area]')).toBeVisible();
      await page.screenshot({ path: info.outputPath('mask-catalog.png'), fullPage: false });
      await page.reload();
      await timeline.waitFor();
      expect(await masks()).toEqual(saved);
      expect(await readNativeReviewWorkspace(page, original.aggregateId)).toEqual(original);
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}

test('Continuous transition preserves a moving source without splitting the clip', async ({
  page,
}, info) => {
  const host = await startHostServer();
  try {
    const { dialog, button, label } = await openGalleryCutFixture(page, host, 'light');
    const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
    await ruler.click({ position: { x: (await ruler.boundingBox())!.width / 5, y: 8 } });
    await button('gallery.videoReview.transitionMode').click();
    await expect(dialog.locator('[data-edit-kind="transition"]')).toHaveCount(1);
    await dialog.locator('[data-ui="gallery.videoReview.moreActions"]').click();
    await page
      .getByRole('menuitem', { name: label('gallery.videoReview.openVideoEditor') })
      .click();
    await expect
      .poll(() => page.evaluate(() => window.__sniptaleHarness?.getCreatedTabs().length))
      .toBe(1);
    const tab = await page.evaluate(() => window.__sniptaleHarness!.getCreatedTabs()[0]!);
    const original = (await readFixtureReviewWorkspace(page))!;
    const edit = inspectVideoWorkspace(original).document?.edits.find(
      (entry) => entry.kind === 'transition'
    );
    if (!edit) throw new Error('Missing Gallery transition');
    expect(edit.split).toBeCloseTo(2.2, 2);
    await page.goto(host.origin + VIDEO_EDITOR_HARNESS_PATH + new URL(tab.url!).search);
    await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
    const project = (await readNativeVideoProject(page))!;
    const videos = project.clips.filter((clip) => clip.type === 'VIDEO');
    expect(videos).toHaveLength(1);
    expect(project.duration).toBe(6);
    expect(resolveVideoProjectCompositionJoinPlans(project)).toMatchObject([
      { seam: edit.split, boundary: { point: { clock: 'source' } } },
    ]);
    const bounds = (await page
      .locator(`[data-project-timeline-clip="${videos[0]!.id}"]`)
      .boundingBox())!;
    const nativeRuler = (await page
      .locator('[data-ui="video-editor.timeline.ruler"]')
      .boundingBox())!;
    // Live PTS 1.8 is blue. The retained frame at the continuous split is red.
    for (const time of [1.9, 2]) {
      await page.mouse.click(
        bounds.x + (bounds.width * time) / project.duration,
        nativeRuler.y + 10
      );
      const red = (255 * (time - edit.start)) / (edit.end - edit.start);
      await expect
        .poll(() =>
          page
            .locator('[data-preview-stage-canvas]')
            .evaluate((node: HTMLCanvasElement) => {
              const ctx = document.createElement('canvas').getContext('2d')!;
              ctx.drawImage(node, 0, 0, 16, 9);
              return ctx.getImageData(8, 4, 1, 1).data[0];
            })
            .then((value) => Math.abs(value! - red))
        )
        .toBeLessThan(9);
    }
    await page.screenshot({ path: info.outputPath('continuous-join.png'), fullPage: false });
    expect(await readNativeReviewWorkspace(page, original.aggregateId)).toEqual(original);
    const output = await encodedNativeVideoSamples(
      page,
      host.origin,
      project,
      'WEBM',
      [1.9, 2].map((time) => {
        const red = Math.round((255 * (time - edit.start)) / (edit.end - edit.start));
        return { x: project.width / 2, y: project.height / 2, time, expected: [red, 0, 255 - red] };
      })
    );
    await writeFile(info.outputPath('continuous-export.json'), JSON.stringify(output, null, 2));
    // Allow one output tick and VP9 quantization. A fully red or blue frame must fail.
    for (const sample of output.samples)
      expect(sample.error, JSON.stringify(sample)).toBeLessThan(12);
  } finally {
    await new Promise<void>((resolve, reject) =>
      host.server.close((error) => (error ? reject(error) : resolve()))
    );
  }
});

async function openFrameFixture(page: Page, origin: string, fps: 30 | 60) {
  const hasAudio = fps === 60;
  const filename = hasAudio ? 'review-vp8-opus.webm' : 'review-cut-vfr.webm';
  const bytes = await readFile(new URL(`../fixtures/${filename}`, import.meta.url));
  const size = { width: 160, height: 90, duration: hasAudio ? 12 : 6 };
  const project = createVideoProjectFromRecording({
    ...size,
    recordingId: 'beta-v1-recording',
    filename: 'beta-v1.webm',
    mimeType: 'video/webm',
    size: bytes.length,
    hasAudio,
  });
  project.fps = fps;
  project.duration = 1;
  for (const clip of project.clips) {
    clip.duration = 1;
    if (clip.type === 'VIDEO' || clip.type === 'AUDIO') {
      clip.sourceDuration = 1;
      if (!hasAudio) clip.sourceStart = 1.78;
    }
  }
  const reference = structuredClone(project);
  expect(isHydratableVideoProject(project)).toBe(true);
  await page.setViewportSize(PRIMARY_BROWSER_VIEWPORTS[hasAudio ? 1 : 0]!.size);
  await applyHarnessBootstrap(page, {
    preserveMediaLibrary: true,
    videoProjects: [project],
    storage: { 'sniptale-locale-preference': 'en' },
  });
  await page.goto(origin + GALLERY_HARNESS_PATH);
  await page.locator('[data-ui="gallery.page.root"]').waitFor();
  await seedReviewVideo(page, filename, size);
  await page.goto(`${origin}${VIDEO_EDITOR_HARNESS_PATH}?project=${project.id}`);
  await page.locator('[data-ui="video-editor.timeline.surface"]').waitFor();
  const video = project.clips.find((clip) => clip.type === 'VIDEO')!;
  await page.locator(`[data-project-timeline-clip="${video.id}"]`).click();
  const playhead = page.locator('[data-ui="video-editor.timeline.playhead-handle"]');
  return { hasAudio, project, reference, playhead };
}

for (const fps of [30, 60] as const) {
  test(`Native frame edge split and encoded output at ${fps} fps`, async ({ page }, info) => {
    const host = await startHostServer();
    try {
      const { hasAudio, project, reference, playhead } = await openFrameFixture(
        page,
        host.origin,
        fps
      );
      const split = page.getByRole('button', { name: 'Split', exact: true });
      for (const [index, steps] of [1, 2].entries()) {
        for (let frame = 0; frame < steps; frame++) await playhead.press('ArrowRight');
        await expect
          .poll(async () => Number(await playhead.getAttribute('aria-valuenow')))
          .toBeCloseTo((index === 0 ? 1 : 3) / fps, 6);
        await expect(split).toBeEnabled();
        await split.click();
        await expect(page.locator('[data-project-timeline-clip]')).toHaveCount(
          reference.clips.length * (index + 2)
        );
      }
      await expect
        .poll(async () => (await readNativeVideoProject(page, project.id))?.clips.length)
        .toBe(reference.clips.length * 3);
      const saved = (await readNativeVideoProject(page, project.id))!;
      for (const track of project.tracks) {
        const clips = saved.clips
          .filter((clip) => clip.trackId === track.id)
          .sort((a, b) => a.startTime - b.startTime);
        expect(clips[0]!.duration).toBeCloseTo(1 / fps, 6);
        expect(clips[1]!.duration).toBeCloseTo(2 / fps, 6);
        expect(clips[2]!.startTime).toBeCloseTo(3 / fps, 6);
      }
      const worker = await page.context().newPage();
      try {
        await applyHarnessBootstrap(worker, { preserveMediaLibrary: true });
        await worker.goto(`${host.origin}${VIDEO_EDITOR_HARNESS_PATH}?project=${project.id}`);
        await expect(worker.locator('[data-project-timeline-clip]')).toHaveCount(
          saved.clips.length
        );
        const preview = worker.locator('[data-preview-stage-canvas]');
        const center = () =>
          preview.evaluate((node: HTMLCanvasElement) => {
            const ctx = document.createElement('canvas').getContext('2d')!;
            ctx.drawImage(node, 0, 0, 16, 9);
            const pixel = ctx.getImageData(8, 4, 1, 1).data;
            return pixel[0]! - pixel[2]!;
          });
        // Solid red and blue identify the actual VFR boundary after hydration.
        if (hasAudio) await expect.poll(center).toBeLessThan(-180);
        else await expect.poll(center).toBeGreaterThan(180);
        await worker.screenshot({ path: info.outputPath('frame-cut.png'), fullPage: false });
        await worker
          .locator('[data-ui="video-editor.timeline.playhead-handle"]')
          .press('ArrowRight');
        await expect.poll(center).toBeLessThan(-180);
        const settings = {
          format: 'WEBM',
          fps,
          width: project.width,
          height: project.height,
          resolution: 'SOURCE',
          quality: 'MEDIUM',
          scope: 'project',
          burnInSubtitles: false,
          downloadAfterExport: false,
          subtitleSidecarFormats: [],
          webmVideoCodec: 'VP9',
        } as const;
        const points = [0, 1, 2, 3, 5].map((frame) => ({
          x: project.width / 2,
          y: project.height / 2,
          time: (frame + 0.1) / fps,
          expected: [255, 0, 0],
        }));
        const baseline = await encodedNativeVideoSamples(
          worker,
          host.origin,
          reference,
          'WEBM',
          points,
          undefined,
          undefined,
          settings
        );
        const times = [0.004, 0.022, 0.056, 0.125];
        const levels = hasAudio ? await readEncodedAudioWindows(worker, times, 0.01) : [];
        const output = await encodedNativeVideoSamples(
          worker,
          host.origin,
          saved,
          'WEBM',
          points.map((point, i) => ({
            ...point,
            expected: baseline.samples[i]!.pixel.slice(0, 3),
          })),
          undefined,
          undefined,
          settings
        );
        const actual = hasAudio ? await readEncodedAudioWindows(worker, times, 0.01) : [];
        await writeFile(
          info.outputPath('frames.json'),
          JSON.stringify({ baseline, output, levels, actual })
        );
        for (const sample of output.samples)
          expect(sample.error, JSON.stringify(sample)).toBeLessThan(12);
        for (const [i, level] of levels.entries()) {
          expect(level).toBeGreaterThan(0.001);
          expect(Math.abs(actual[i]! / level - 1)).toBeLessThan(0.1);
        }
      } finally {
        await worker.close();
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });

  test(`Native freeze insertion with decoded frame and audio at ${fps} fps`, async ({
    page,
  }, info) => {
    const host = await startHostServer();
    try {
      const { hasAudio, project, playhead } = await openFrameFixture(page, host.origin, fps);
      for (let frame = 0; frame < fps / 5; frame++) await playhead.press('ArrowRight');
      await expect
        .poll(async () => Number(await playhead.getAttribute('aria-valuenow')))
        .toBeCloseTo(0.2, 6);
      await page.getByRole('tab', { name: 'Timing', exact: true }).click();
      const freeze = page.getByRole('button', { name: 'Freeze frame', exact: true });
      await freeze.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('freeze-controls.png'), fullPage: false });
      await freeze.click();
      const duration = async () => (await readNativeVideoProject(page, project.id))?.duration;
      await expect.poll(duration).toBeCloseTo(3, 6);
      await page.keyboard.press('Control+z');
      await expect.poll(duration).toBeCloseTo(1, 6);
      await page.keyboard.press('Control+Shift+z');
      await expect.poll(duration).toBeCloseTo(3, 6);
      const saved = (await readNativeVideoProject(page, project.id))!;
      const held = saved.clips.find((clip) => clip.playbackWindow?.holdAt === 0);
      if (held?.type !== 'VIDEO') throw new Error('Missing freeze');
      expect(held.startTime).toBeCloseTo(0.2, 6);
      expect(held.duration).toBe(2);
      if (!hasAudio) expect(held.sourceStart).toBeCloseTo(1.8, 6);
      const worker = await page.context().newPage();
      try {
        await applyHarnessBootstrap(worker, { preserveMediaLibrary: true });
        await worker.goto(`${host.origin}${VIDEO_EDITOR_HARNESS_PATH}?project=${project.id}`);
        await worker.locator(`[data-project-timeline-clip="${held.id}"]`).waitFor();
        const preview = worker.locator('[data-preview-stage-canvas]');
        const center = () =>
          preview.evaluate((node: HTMLCanvasElement) => {
            const ctx = document.createElement('canvas').getContext('2d')!;
            ctx.drawImage(node, 0, 0, 16, 9);
            const pixel = ctx.getImageData(8, 4, 1, 1).data;
            return pixel[0]! - pixel[2]!;
          });
        await expect
          .poll(center)
          [hasAudio ? 'toBeLessThan' : 'toBeGreaterThan'](hasAudio ? -180 : 180);
        const cursor = worker.locator('[data-ui="video-editor.timeline.playhead-handle"]');
        for (let frame = 0; frame < fps / 2; frame++) await cursor.press('ArrowRight');
        await expect.poll(center).toBeLessThan(-180);
        const tiles = worker.locator(
          `[data-project-timeline-clip="${held.id}"] [data-timeline-frame-source]`
        );
        await expect(tiles).toHaveCount(1);
        await expect
          .poll(async () =>
            tiles.evaluate((tile) => tile.clientWidth / tile.parentElement!.clientWidth)
          )
          .toBeCloseTo(1, 2);
        await worker.screenshot({ path: info.outputPath('freeze-live.png'), fullPage: false });
        const settings = {
          format: 'WEBM',
          fps,
          width: project.width,
          height: project.height,
          resolution: 'SOURCE',
          quality: 'MEDIUM',
          scope: 'project',
          burnInSubtitles: false,
          downloadAfterExport: false,
          subtitleSidecarFormats: [],
          webmVideoCodec: 'VP9',
        } as const;
        const output = await encodedNativeVideoSamples(
          worker,
          host.origin,
          saved,
          'WEBM',
          [0.005, 0.5, 1.6, 2.15, 2.7].map((time, index) => ({
            time,
            x: project.width / 2,
            y: project.height / 2,
            expected: !hasAudio && (index === 0 || index === 4) ? [255, 0, 0] : [0, 0, 255],
          })),
          undefined,
          undefined,
          settings
        );
        if (!hasAudio) {
          for (const sample of output.samples)
            expect(sample.error, JSON.stringify(sample)).toBeLessThan(12);
        } else {
          const levels = await readEncodedAudioWindows(worker, [0.08, 0.6, 1.7, 2.52], 0.04);
          expect(levels[0]).toBeGreaterThan(0.01);
          expect(levels[1]).toBeLessThan(0.001);
          expect(levels[2]).toBeLessThan(0.001);
          expect(levels[3]).toBeGreaterThan(0.01);
        }
      } finally {
        await worker.close();
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        host.server.close((error) => (error ? reject(error) : resolve()))
      );
    }
  });
}
