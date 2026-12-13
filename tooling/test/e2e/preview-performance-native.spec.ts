import { writeFile } from 'node:fs/promises';
import { buildTimelinePreviewPlans } from '../../../apps/extension/src/video-editor/runtime/session/timeline-preview-plans';
import { FOCUS_KEYS_PROJECT_VERSION } from '../../../apps/extension/src/features/video/project/types/model';
import { assertExportReadyVideoProject } from '../../../apps/extension/src/features/video/project/validation';
import { expect, type Page, type TestInfo } from '@playwright/test';
import {
  createEmptyVideoProject,
  resolveVideoOverlayTrack,
  createVideoProjectFromRecording,
  createVideoProjectTrack,
} from '../../../apps/extension/src/features/video/project/factories/creation';
import { createVideoClipFromAsset } from '../../../apps/extension/src/features/video/project/factories/clip';
import { witnessPreviewGraphics } from './support/preview-visible-frames';
import { createTextClip } from '../../../apps/extension/src/features/video/project/factories/overlay-clip';
import { createVideoProjectMotionRegion } from '../../../apps/extension/src/features/video/project/motion';
import { bindMotionRegionToClip } from '../../../apps/extension/src/features/video/project/motion/source-binding';
import { editMotionKeys } from '../../../apps/extension/src/video-editor/project/operations/motion-keys';
import {
  VideoTrackKind,
  type VideoProject,
} from '../../../apps/extension/src/features/video/project/types';
import { openEffectVideoEditorHarness } from './extension-critical/extension-critical-video-effects.helpers';
import { translate } from './support/catalog-fixture';
import { startHostServer } from './support/host-server';
import { performancePercentiles } from './support/preview-performance-report';

import {
  applyHarnessBootstrap,
  GALLERY_HARNESS_PATH,
  VIDEO_EDITOR_HARNESS_PATH,
} from './extension-critical.helpers';
import { seedReviewVideo } from './support/quick-editor-media-fixture';
import { provisionQuickPreviewPerformanceFixture } from './support/quick-preview-performance-fixture';
import {
  measureFullEditorPlayback,
  previewPerformanceTest as test,
  browserConnection,
  nativePerformancePreferences,
} from './support/preview-performance-editors';
import { readNativeVideoProject } from './support/native-video-project';

const protocol = process.env['SNIPTALE_PREVIEW_PERFORMANCE_PROTOCOL'] ?? 'measurement';
if (protocol !== 'qualification' && protocol !== 'measurement')
  throw new Error('Unsupported Native measurement protocol');
const qualification = protocol === 'qualification';
test.beforeEach(async ({}, info) => {
  if (info.config.workers !== 1) throw new Error('Native measurements require one worker.');
});

type Action = 'track' | 'clip' | 'effect' | 'key';

function montage(loaded: boolean) {
  const project = createEmptyVideoProject('Selection');
  project.tracks[0]!.name = 'First track';
  project.tracks.push(createVideoProjectTrack('Second track', 2, VideoTrackKind.PRIMARY));
  for (const track of project.tracks) {
    for (let i = 0; i < (loaded ? 101 : 1); i++) {
      const text = track.name + ' ' + i;
      project.clips.push({
        ...createTextClip(track.id, project.width, project.height, i === 0 ? 0 : 59 + i),
        text,
        name: text,
        duration: i === 0 ? 60 : 1,
      });
    }
  }
  project.duration = loaded ? 160 : 60;
  return project;
}

async function measure(page: Page, action: Action, id: string, value: string) {
  const selector =
    action === 'effect'
      ? '[data-clip-fx="' + id + '"] > button:first-child'
      : action === 'key'
        ? '[data-fx-key="' + id + '"]'
        : action === 'track'
          ? '[data-track-header="' + id + '"] [data-ui="video-editor.timeline.track-select"]'
          : '[data-project-timeline-clip="' + id + '"]';
  await page.locator(selector).waitFor({ timeout: 5000 });
  const observed = await page.evaluateHandle(
    ({ selector, value, action, previous, next }) => {
      const element = document.querySelector<HTMLElement>(selector)!;
      let resolve: (result: { highlight: number; ready: number }) => void;
      const promise = new Promise<{ highlight: number; ready: number }>((done) => {
        resolve = done;
      });
      element.addEventListener(
        'pointerdown',
        (event) => {
          const start = event.timeStamp;
          let highlight: number | undefined;
          function check() {
            let selected =
              action === 'track'
                ? element.getAttribute('aria-pressed') === 'true'
                : element.classList.contains('video-editor-timeline-item-selected');
            const inspector = document.querySelector('[data-ui="video-editor.inspector.content"]');
            const fields = inspector?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
              'input,textarea'
            );
            let ready =
              selected &&
              fields &&
              [...fields].some(
                (field) =>
                  field.value === value &&
                  !field.disabled &&
                  !field.readOnly &&
                  field.checkVisibility()
              );
            if (action === 'key' || action === 'effect') {
              const keys = inspector?.querySelector('[data-ui="video-editor.motion.keys"]');
              const prevButton = keys?.querySelector<HTMLButtonElement>(
                'button[aria-label="' + previous + '"]'
              );
              const nextButton = keys?.querySelector<HTMLButtonElement>(
                'button[aria-label="' + next + '"]'
              );
              selected =
                !!keys?.checkVisibility() &&
                (action === 'key'
                  ? !!prevButton &&
                    !!nextButton &&
                    prevButton.disabled === (value === 'start') &&
                    nextButton.disabled === (value === 'end')
                  : (value === 'keyed') === !!prevButton);
              ready =
                selected &&
                !!keys?.querySelector<HTMLButtonElement>('button:enabled')?.checkVisibility() &&
                !!inspector
                  ?.querySelector<HTMLInputElement>(
                    '[data-section="zoom"] input:enabled:not([readonly])'
                  )
                  ?.checkVisibility();
            }
            // The first task after the animation frame estimates paint. It does not measure scanout.
            setTimeout(() => {
              const elapsed = performance.now() - start;
              if (selected) highlight ??= elapsed;
              if (ready && highlight !== undefined) resolve({ highlight, ready: elapsed });
              else if (elapsed > 2000) resolve({ highlight: highlight ?? -1, ready: -1 });
              else requestAnimationFrame(check);
            }, 0);
          }
          requestAnimationFrame(check);
        },
        { once: true, capture: true }
      );
      return { promise };
    },
    {
      selector,
      action,
      value,
      previous: translate('gallery.videoReview.focusKeyPrev', 'en'),
      next: translate('gallery.videoReview.focusKeyNext', 'en'),
    }
  );
  try {
    await page
      .locator(selector)
      .click({ timeout: 5000, ...(action === 'effect' ? { position: { x: 24, y: 6 } } : {}) });
    const result = await observed.evaluate((o) => o.promise);
    expect(result.ready, action + ' ' + value + ' ' + JSON.stringify(result)).toBeGreaterThan(0);
    return { id, ...result };
  } finally {
    await observed.dispose();
  }
}

function summary(values: number[]) {
  return {
    ...performancePercentiles(values),
    maximum: Math.max(...values),
    overBudget: values.filter((ms) => ms >= 200).length,
  };
}

async function reportSelection(
  info: TestInfo,
  samples: Awaited<ReturnType<typeof measure>>[],
  action: Action,
  loaded: boolean,
  playing: boolean
) {
  const [cold, ...warm] = samples;
  const sample = {
    editor: 'native',
    browserConnection,
    action,
    loaded,
    playing,
    qualification,
    cold,
    warm,
    valid: true,
    selectionSignal: action === 'key' || action === 'effect' ? 'inspector' : 'timeline',
    highlightMs: summary(warm.map((s) => s.highlight)),
    fieldsMs: summary(warm.map((s) => s.ready)),
  };
  await info.attach('preview-performance-sample', {
    contentType: 'application/json',
    body: Buffer.from(JSON.stringify(sample)),
  });
}

if (process.env['SNIPTALE_PREVIEW_PERFORMANCE_SELECTION'] === '1') {
  for (const loaded of [false, true])
    for (const playing of [false, true]) {
      test(
        'Native selection ' + (loaded ? 'loaded' : 'ordinary') + (playing ? ' playing' : ' paused'),
        async ({ page }, info) => {
          test.setTimeout(180000);
          const host = await startHostServer();
          try {
            await page.setViewportSize({ width: 1920, height: 900 });
            const project = montage(loaded);
            await openEffectVideoEditorHarness(page, host.origin, project);
            await page.locator('[data-project-timeline-clip]').first().waitFor();
            const toolbar = page.locator('[data-ui="video-editor.timeline.toolbar"]');
            if (playing)
              await toolbar
                .getByRole('button', {
                  name: translate('videoEditor.timeline.play', 'ru'),
                  exact: true,
                })
                .click();
            for (const action of ['clip', 'track'] as const) {
              const samples = [];
              for (let i = 0; i <= (qualification ? 6 : 100); i++) {
                const track = project.tracks[i % 2]!;
                const clip = project.clips.find((item) => item.trackId === track.id)!;
                samples.push(
                  await measure(
                    page,
                    action,
                    action === 'track' ? track.id : clip.id,
                    action === 'track' ? track.name : clip.name!
                  )
                );
              }
              if (playing)
                await expect(
                  toolbar.getByRole('button', {
                    name: translate('videoEditor.timeline.pause', 'ru'),
                    exact: true,
                  })
                ).toBeVisible();
              await reportSelection(info, samples, action, loaded, playing);
            }
          } finally {
            await page.close();
            host.server.close();
            host.server.closeAllConnections();
          }
        }
      );
    }
}

function addEffects(project: VideoProject) {
  project.version = FOCUS_KEYS_PROJECT_VERSION;
  const clip = project.clips.find((item) => item.type === 'VIDEO')!;
  const keyed = bindMotionRegionToClip(
    {
      ...createVideoProjectMotionRegion(project, 0),
      duration: 4,
      effect: '3d',
      perspective: { enabled: true, rotateX: 10, rotateY: -20, rotateZ: 0, strength: 0.4 },
    },
    clip
  );
  const zoom = bindMotionRegionToClip(
    { ...createVideoProjectMotionRegion(project, 5), duration: 4 },
    clip
  );
  project.motionRegions = [keyed, zoom];
  project.motionRegions = editMotionKeys(project, keyed, { kind: 'add', id: 'middle', time: 2 })!;
  return { clip, keyed: project.motionRegions[0]!, zoom };
}

async function measureEffects(
  page: Page,
  info: TestInfo,
  effects: ReturnType<typeof addEffects>,
  loaded: boolean
) {
  const { clip, keyed, zoom } = effects;
  await page.locator('[data-clip-effects="' + clip.id + '"]').click();
  await page
    .getByRole('button', { name: translate('videoEditor.effectsLibrary.pinTimelineEffects', 'en') })
    .click();
  await page
    .locator('[data-ui="video-editor.timeline.canvas-scroll"]')
    .evaluate((node) => (node.scrollLeft = 0));
  const keys = keyed.keys!;
  for (const action of ['effect', 'key'] as const) {
    const samples = [];
    for (let i = 0; i <= (qualification ? 6 : 100); i++) {
      const first = i % 2 === 0;
      samples.push(
        action === 'effect'
          ? await measure(page, action, first ? keyed.id : zoom.id, first ? 'keyed' : 'zoom')
          : await measure(
              page,
              action,
              first ? keys.at(-1)!.id : keys[0]!.id,
              first ? 'end' : 'start'
            )
      );
    }
    await reportSelection(info, samples, action, loaded, false);
  }
}

function addOverlay(project: VideoProject, start: number) {
  const track = resolveVideoOverlayTrack(project, start, 12);
  const clip = createVideoClipFromAsset(
    track.id,
    project.assets[0]!,
    project.width,
    project.height,
    start,
    { muted: true }
  );
  if (clip.type !== 'VIDEO') throw new Error('Missing video layer');
  clip.duration = 12;
  clip.sourceStart = 1;
  clip.transform = { ...clip.transform, width: 768, height: 432, x: 64, y: 64 };
  project.tracks.push(track);
  project.clips.push(clip);
}

// Observe the isolated fixture's readonly lookups. Keep keys, media and blobs out of the report.
async function observeFilmstripCache(page: Page) {
  await page.addInitScript(() => {
    const stats = {
      hits: 0,
      misses: 0,
      atPause: null as null | { hits: number; misses: number },
      atPlay: null as null | { hits: number; misses: number; cells: number },
    };
    Object.defineProperty(window, 'sniptaleTestFilmstrip', { value: stats });
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (this.name === 'timeline-thumbnails' && this.transaction.mode === 'readonly')
        request.addEventListener('success', () => {
          if (request.result) stats.hits++;
          else stats.misses++;
        });
      return request;
    };
    document.addEventListener(
      'click',
      (event) => {
        if (
          stats.atPlay &&
          !stats.atPause &&
          event.target instanceof Element &&
          event.target.closest(
            '[data-ui="video-editor.timeline.toolbar"] button[aria-label="Pause"]'
          )
        )
          stats.atPause = { hits: stats.hits, misses: stats.misses };
        if (
          !stats.atPlay &&
          event.target instanceof Element &&
          event.target.closest(
            '[data-ui="video-editor.timeline.toolbar"] button[aria-label="Play"]'
          )
        )
          stats.atPlay = {
            hits: stats.hits,
            misses: stats.misses,
            cells: document.querySelectorAll('[data-timeline-frame-source]').length,
          };
      },
      true
    );
  });
}

async function filmstripStats(page: Page) {
  return page.evaluate(
    () =>
      Reflect.get(window, 'sniptaleTestFilmstrip') as {
        hits: number;
        misses: number;
        atPause: { hits: number; misses: number } | null;
        atPlay: { hits: number; misses: number; cells: number } | null;
      }
  );
}

const cases: {
  fps: 30 | 60;
  title: string;
  motion: boolean;
  loaded: boolean;
  cache?: 'empty' | 'filled';
}[] = [];
if (process.env['SNIPTALE_PREVIEW_PERFORMANCE_NATIVE_CACHE'] === '1')
  for (const cache of ['empty', 'filled'] as const)
    cases.push({
      fps: 30,
      title: 'Native thumbnail cache ' + cache,
      motion: false,
      loaded: false,
      cache,
    });

if (process.env['SNIPTALE_PREVIEW_PERFORMANCE_NATIVE_CLOCK'] === '1')
  for (const fps of [30, 60] as const)
    cases.push({ fps, title: 'Native project clock ' + fps, motion: false, loaded: false });
if (process.env['SNIPTALE_PREVIEW_PERFORMANCE_NATIVE_FX'] === '1')
  for (const loaded of [false, true])
    cases.push({
      fps: 30,
      title: 'Native FX field selection ' + (loaded ? 'V1/V2' : 'V1'),
      motion: true,
      loaded,
    });
if (process.env['SNIPTALE_PREVIEW_PERFORMANCE_NATIVE_CLOCK'] === '1')
  cases.push({ fps: 30, title: 'Native project clock V1/V2', motion: false, loaded: true });
for (const { fps, title, motion, loaded, cache } of cases) {
  test(title, async ({ page }, info) => {
    test.setTimeout(300000);
    page.setDefaultTimeout(15000);
    const mode = 'manual1080pCurrent';
    const composition = { width: 1920, height: 1080 };
    const sourceProfile = { ...composition, fps: 60 as const, name: '1080p60' };
    const fixture = await provisionQuickPreviewPerformanceFixture(sourceProfile);
    const project = createVideoProjectFromRecording({
      recordingId: 'beta-v1-recording',
      filename: 'clock.webm',
      ...composition,
      duration: fixture.duration,
      mimeType: 'video/webm',
      size: fixture.bytes.length,
    });
    project.fps = fps;
    const effects = motion ? addEffects(project) : null;
    if (loaded) addOverlay(project, motion ? 0 : 8);
    assertExportReadyVideoProject(project);
    const host = await startHostServer();
    const pageErrorNames: string[] = [];
    let consoleErrorCount = 0;
    page.on('pageerror', (err) => {
      pageErrorNames.push(err.name);
    });
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrorCount++;
    });
    try {
      await page.setViewportSize({ width: 1920, height: 900 });
      if (process.env['SNIPTALE_PREVIEW_PERFORMANCE_VISIBLE'] === '1')
        await witnessPreviewGraphics(page);
      await applyHarnessBootstrap(page, {
        preserveMediaLibrary: true,
        videoProjects: [project],
        storage: {
          'sniptale-locale-preference': 'en',
          sniptale_video_editor_preview_preferences: nativePerformancePreferences(mode),
        },
      });
      await page.goto(host.origin + GALLERY_HARNESS_PATH);
      await page.locator('[data-ui="gallery.page.root"]').waitFor();
      await seedReviewVideo(
        page,
        'clock.webm',
        { ...composition, duration: fixture.duration },
        false,
        false,
        { bytes: fixture.bytes, mimeType: 'video/webm' }
      );
      if (cache) await observeFilmstripCache(page);
      await page.goto(host.origin + VIDEO_EDITOR_HARNESS_PATH + '?project=' + project.id);
      if (cache === 'filled') {
        await page.locator('[data-timeline-frame-source]').first().waitFor();
        // The default Native viewport starts at zero at 90 px/s. Wait for the buffer as well as visible cells.
        const width = await page
          .locator('[data-ui="video-editor.timeline.canvas-scroll"]')
          .evaluate((node) => node.clientWidth);
        const plan = buildTimelinePreviewPlans(
          project,
          { [project.assets[0]!.id]: 'fixture' },
          {
            startTime: 0,
            endTime: width / 90,
            pixelsPerSecond: 90,
          }
        )[0];
        if (plan?.kind !== 'video') throw new Error('Filmstrip plan is unavailable');
        await expect
          .poll(
            () =>
              page.evaluate(async () => {
                const db = await new Promise<IDBDatabase>((resolve, reject) => {
                  const request = indexedDB.open('sniptale-video-preview-cache');
                  request.onsuccess = () => resolve(request.result);
                  request.onerror = () => reject(request.error);
                });
                try {
                  return await new Promise<number>((resolve, reject) => {
                    const count = db
                      .transaction('timeline-thumbnails')
                      .objectStore('timeline-thumbnails')
                      .count();
                    count.onsuccess = () => resolve(count.result);
                    count.onerror = () => reject(count.error);
                  });
                } finally {
                  db.close();
                }
              }),
            // Prepare up to 60 independent seeks and WebP encodes outside the measured interval.
            { timeout: 60000 }
          )
          .toBeGreaterThanOrEqual(plan.slots.length);
        await page.reload();
        await expect
          .poll(async () => (await filmstripStats(page)).hits)
          .toBeGreaterThanOrEqual(plan.slots.length);
        await page.locator('[data-timeline-frame-source]').first().waitFor();
      }
      await page.locator('[data-preview-stage-canvas]').waitFor();
      expect((await readNativeVideoProject(page))?.fps).toBe(fps);
      if (effects) {
        await measureEffects(page, info, effects, loaded);
        expect(pageErrorNames).toEqual([]);
        return;
      }
      await measureFullEditorPlayback(page, info, {
        recipe: loaded ? 'overlap' : 'plain',
        windows: loaded
          ? [
              { name: 'V2 entry', start: 7.5, end: 8.5 },
              { name: 'V2 middle', start: 13.5, end: 14.5 },
              { name: 'V2 exit', start: 19.5, end: 20.5 },
            ]
          : [],
        repetitions: qualification || cache ? 1 : 2,
        warmupMs: qualification ? 2000 : 0,
        sampleMs: qualification ? 3000 : 30000,
        projectFps: fps,
        sourceProfile,
        mode,
        composition,
        fixtureManifest: fixture.manifest,
        runtimeErrors: () => ({ pageErrorNames, consoleErrorCount, pageErrorOverflow: false }),
      });
      if (cache) {
        const observed = await filmstripStats(page);
        await writeFile(info.outputPath('filmstrip.json'), JSON.stringify(observed));
        await info.attach('filmstrip-cache', {
          contentType: 'application/json',
          body: Buffer.from(JSON.stringify(observed)),
        });
        expect(observed.atPlay).not.toBeNull();
        expect(observed.atPause).not.toBeNull();
        if (cache === 'empty') {
          expect(observed.atPlay!.hits).toBe(0);
          expect(observed.atPlay!.misses).toBeGreaterThan(0);
        } else {
          expect(observed.atPlay!.hits).toBeGreaterThan(0);
          expect(observed.atPlay!.misses).toBe(0);
        }
      }
    } finally {
      await page.close();
      host.server.close();
      host.server.closeAllConnections();
    }
  });
}
