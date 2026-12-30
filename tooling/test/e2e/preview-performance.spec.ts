import { openPreviewDiagnostics } from './support/inspector-utilities';
import { resolveBrowserViewport } from './support/browser-viewport';
import {
  buildReviewTimeMap,
  createReviewDisplayMap,
  reviewSegmentAtResult,
  reviewSegmentSourceTime,
} from '../../../apps/extension/src/features/video/review/timeline';
import { createReviewCut } from '../../../apps/extension/src/features/video/review/cuts';
import type { ReviewEdit } from '../../../apps/extension/src/features/video/review/types';
import {
  planSequenceSteps,
  sequenceEdits,
} from '../../../apps/extension/src/gallery/video-review/agent-sequence-edit';
import { sequenceDuration } from '../../../apps/extension/src/features/video/review/montage/clock';
import { computeQuickEditSceneSize } from '../../../apps/extension/src/features/video/review/advanced/scene';
import {
  previewPerformanceTest as test,
  browserConnection,
  performanceModes,
  performancePreferences,
  measurePerformanceDrag,
} from './support/preview-performance-editors';
import {
  replaceNativeReviewWorkspace,
  seedNativeReviewWorkspace,
} from './support/native-review-workspace';
import { expect, type Page, type ConsoleMessage } from '@playwright/test';
import { previewPerformanceSummary } from './support/preview-performance-report';
import {
  observePreviewAudioAlignment,
  type AudioAlignmentSample,
} from './support/preview-audio-alignment';
import {
  measurePreviewAudioLevels,
  previewFadeClips,
  type PreviewAudioPlateaus,
} from './support/preview-audio-levels';
import {
  inspectPreviewExportControls,
  openGalleryPreviewBackgroundInspector,
  seekPreviewWithRuler,
} from './support/preview-export-controls';
import {
  endPreviewAudioProbe,
  importPreviewAudio,
  installPreviewAudioProbe,
  nativePreviewAudioReference,
  startPreviewAudioProbe,
} from './support/preview-audio-landmarks';
import {
  captureVisiblePreview,
  editedAudioHoldOnScreen,
  visibleEffectWindows,
  visiblePlaybackCadence,
  witnessPreviewGraphics,
  type PreviewEffectWindow,
} from './support/preview-visible-frames';
import { writeFile } from 'node:fs/promises';
import { translate } from './support/catalog-fixture';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';

import { inspectVideoWorkspace } from '../../../apps/extension/src/composition/persistence/review-workspaces/parser';
import {
  replayReviewHistory,
  reviewDocumentBaseline,
  reviewAdvancedContentBaseline,
} from '../../../apps/extension/src/features/video/review/document';
import { startHostServer } from './support/host-server';
import {
  readFixtureReviewWorkspace,
  seedReviewVideo,
  seedReviewWebcamBundle,
} from './support/quick-editor-media-fixture';
import { provisionQuickPreviewPerformanceFixture } from './support/quick-preview-performance-fixture';
import {
  startQuickPreviewPerformanceProbe,
  installQuickPreviewMediaDiagnostic,
  captureQuickPreviewPerformanceEnvironment,
} from './support/quick-preview-performance-probe';
import { applyHarnessBootstrap, GALLERY_HARNESS_PATH } from './extension-critical.helpers';

const fullscreenMeasurement = process.env['SNIPTALE_PREVIEW_PERFORMANCE_FULLSCREEN'] === '1';
const cameraDiagnostic = process.env['SNIPTALE_PREVIEW_PERFORMANCE_CAMERA_DIAGNOSTIC'] === '1';

import {
  recipes,
  performanceScenario,
  sceneRegions,
  performanceAnnotations,
  performanceCommentOperations,
  performanceWatermark,
  performanceSourceStyles,
  performanceSourceFilterStack,
  performanceWebcam,
  performanceCaptions,
  performanceEdits,
  performanceRampOperations,
  performanceRampEvidence,
  performanceEffectWindows,
  performanceTextClips,
  staticTextControls,
  cameraHoldControlTimes,
  performanceBackground,
  performanceCursorState,
  performanceFeedback,
  seedPerformanceFeedback,
  type Recipe,
} from './support/preview-performance-scenarios';
type Fixture = Awaited<ReturnType<typeof provisionQuickPreviewPerformanceFixture>>;
const requested = (process.env['SNIPTALE_PREVIEW_PERFORMANCE_CASES'] ?? 'plain').split(',');
const selected = requested.includes('all')
  ? [...recipes]
  : recipes.filter((recipe) => requested.includes(recipe));
if (
  !selected.length ||
  requested.some((name) => name !== 'all' && !recipes.some((recipe) => recipe === name))
) {
  throw new Error(`SNIPTALE_PREVIEW_PERFORMANCE_CASES must contain: ${recipes.join(',')} or all`);
}
const detailed = process.env['SNIPTALE_PREVIEW_PERFORMANCE_DETAILED'] === '1';
const modeNames = performanceModes;
const requestedModes = (process.env['SNIPTALE_PREVIEW_PERFORMANCE_MODES'] ?? 'native').split(',');
if (requestedModes.some((mode) => !modeNames.some((known) => known === mode)))
  throw new Error(`Unsupported preview mode. Available modes are ${modeNames.join(', ')}`);
const selectedModes = modeNames.filter((mode) => requestedModes.includes(mode));
const sourceProfiles = [
  { name: '720p30', width: 1280, height: 720, fps: 30 },
  { name: '720p60', width: 1280, height: 720, fps: 60 },
  { name: '1080p30', width: 1920, height: 1080, fps: 30 },
  { name: '1080p60', width: 1920, height: 1080, fps: 60 },
  { name: '2160p30', width: 3840, height: 2160, fps: 30 },
  { name: '2160p60', width: 3840, height: 2160, fps: 60 },
];
const sourceProfile = sourceProfiles.find(
  (profile) => profile.name === (process.env['SNIPTALE_PREVIEW_PERFORMANCE_SOURCE'] ?? '1080p60')
);
if (!sourceProfile) throw new Error('Unsupported SNIPTALE_PREVIEW_PERFORMANCE_SOURCE');

const requestedEditor = process.env['SNIPTALE_PREVIEW_PERFORMANCE_EDITORS'] ?? 'gallery';
if (requestedEditor !== 'gallery')
  throw new Error('SNIPTALE_PREVIEW_PERFORMANCE_EDITORS must be gallery');

const qualification = process.env['SNIPTALE_PREVIEW_PERFORMANCE_PROTOCOL'] === 'qualification';
if (
  process.env['SNIPTALE_PREVIEW_PERFORMANCE_PROTOCOL'] &&
  !['measurement', 'qualification'].includes(process.env['SNIPTALE_PREVIEW_PERFORMANCE_PROTOCOL'])
)
  throw new Error('SNIPTALE_PREVIEW_PERFORMANCE_PROTOCOL must be measurement or qualification');
const warmupMs = qualification ? 2000 : 5000;
const focusSetting = process.env['SNIPTALE_PREVIEW_PERFORMANCE_FOCUS_SECONDS'];
const focusSeconds = focusSetting === undefined ? undefined : Number(focusSetting);
if (
  focusSeconds !== undefined &&
  (!Number.isInteger(focusSeconds) || focusSeconds < 1 || focusSeconds > 29 || qualification)
)
  throw new Error('Focus requires 1–29 whole seconds in Gallery measurement mode.');
const sampleMs = focusSeconds === undefined ? (qualification ? 3000 : 30000) : focusSeconds * 1000;
const focusedResultEnd = focusSeconds === undefined ? undefined : focusSeconds + 1;
function percentiles(values: number[]) {
  const sorted = values.filter(Number.isFinite).toSorted((a, b) => a - b);
  const at = (fraction: number) =>
    sorted.length ? sorted[Math.ceil(sorted.length * fraction) - 1] : null;
  return { count: sorted.length, p50: at(0.5), p95: at(0.95) };
}

const previewViewport = resolveBrowserViewport();
const stageVideo = '[data-ui="gallery.videoReview.stage"] video';
const fullscreenPlayer = (page: Page) =>
  page.locator(
    '[data-ui="gallery.videoReview.previewFrame"]:fullscreen [data-ui="gallery.preview.player.controls"]'
  );
const label = (key: Parameters<typeof translate>[0]) => translate(key, 'en');
const needsCamera = (recipe: Recipe) => !!performanceScenario(recipe).camera;
const usesSeparateCamera = (recipe: Recipe) =>
  recipe === 'webcam-text-captions' ||
  !!performanceScenario(recipe).cameraHold ||
  !!performanceScenario(recipe).cameraVariant;

test.use({
  viewport: previewViewport,
  deviceScaleFactor: 1,
  trace: 'off',
  video: 'off',
});
test.describe.configure({ mode: 'default', retries: 0 });
let fixture: Fixture;
let cameraFixture: Fixture | undefined;
test.beforeAll(async ({}, info) => {
  test.setTimeout(20 * 60_000);
  if (info.config.workers !== 1)
    throw new Error('Run preview-performance.spec.ts with --workers=1.');
  fixture = await provisionQuickPreviewPerformanceFixture(sourceProfile);
  if (selected.some(usesSeparateCamera)) {
    const cameraSize =
      sourceProfile.width === 1280 ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
    cameraFixture = await provisionQuickPreviewPerformanceFixture({ ...cameraSize, fps: 30 });
    expect(cameraFixture.manifest.sha256).not.toBe(fixture.manifest.sha256);
  }
  expect(fixture.width).toBe(sourceProfile.width);
  expect(fixture.height).toBe(sourceProfile.height);
  expect(fixture.fps).toBe(sourceProfile.fps);
  expect(fixture.duration).toBeGreaterThanOrEqual(39.9);
});

async function openEditor(page: Page) {
  const enter = page.locator('[data-ui="gallery.videoReview.enter"]');
  const choice = page.locator('[data-ui="gallery.videoReview.modeChoice.basic"]');
  await expect
    .poll(
      async () =>
        (await choice.isVisible()) ||
        (await enter.isVisible()) ||
        (await page.locator(stageVideo).count()) === 1
    )
    .toBe(true);
  if (await choice.isVisible()) await choice.click();
  if (await enter.isVisible()) await enter.click();
  await expect(page.locator(stageVideo)).toHaveCount(1);
  await expect
    .poll(() => page.locator(stageVideo).evaluate((video: HTMLVideoElement) => video.readyState))
    .toBeGreaterThanOrEqual(2);
}

/** Reuses the established linked-recording fixture, replacing both immutable test bodies before acquisition. */
async function seedCameraSource(page: Page, source: Fixture, cameraSource: Fixture) {
  await seedReviewWebcamBundle(page);
  await seedReviewVideo(
    page,
    `${sourceProfile.name}.webm`,
    { width: source.width, height: source.height, duration: source.duration },
    false,
    false,
    { bytes: source.bytes, mimeType: 'video/webm' }
  );
  await page.evaluate(
    async ({ encoded, width, height, duration, size }) => {
      const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
      const objects = await (
        await (await navigator.storage.getDirectory()).getDirectoryHandle('sniptale-assets')
      ).getDirectoryHandle('objects');
      const writer = await (await objects.getFileHandle('webcam-clock-asset')).createWritable();
      await writer.write(bytes);
      await writer.close();
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('sniptale-db');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const tx = db.transaction(['recordings', 'media_library', 'asset_refs'], 'readwrite');
        const done = new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
        });
        for (const store of ['recordings', 'media_library']) {
          const primary = tx
            .objectStore(store)
            .get(store === 'recordings' ? 'beta-v1-recording' : 'recording:beta-v1-recording');
          primary.onsuccess = () =>
            tx.objectStore(store).put({
              ...primary.result,
              recordingGroup: {
                groupId: 'webcam-proof',
                role: 'display',
                order: 0,
                sourceLabel: 'Screen',
              },
            });
          const camera = tx
            .objectStore(store)
            .get(store === 'recordings' ? 'webcam-clock' : 'recording:webcam-clock');
          camera.onsuccess = () =>
            tx
              .objectStore(store)
              .put({ ...camera.result, width, height, duration, size, mimeType: 'video/webm' });
        }
        const asset = tx.objectStore('asset_refs').get('webcam-clock-asset');
        asset.onsuccess = () =>
          tx.objectStore('asset_refs').put({ ...asset.result, size, mimeType: 'video/webm' });
        await done;
      } finally {
        db.close();
      }
    },
    {
      encoded: cameraSource.bytes.toString('base64'),
      width: cameraSource.width,
      height: cameraSource.height,
      duration: cameraSource.duration,
      size: cameraSource.bytes.length,
    }
  );
}

function makeFocusedTail(duration: number, edits: readonly ReviewEdit[]) {
  if (focusedResultEnd === undefined) return;
  const segment = reviewSegmentAtResult(buildReviewTimeMap(duration, edits), focusedResultEnd);
  if (!segment || segment.kind !== 'keep')
    throw new Error('The focused project tail must fall in retained moving video.');
  const start = reviewSegmentSourceTime(segment, focusedResultEnd);
  const tail = createReviewCut({
    id: 'performance-focus-tail',
    selection: { kind: 'range', start, end: duration },
    boundaries: [0, duration],
    snapToKeyframes: false,
    duration,
    edits,
  });
  if (!tail) throw new Error('The focus tail overlaps an authored cut.');
  return tail;
}

/** Keep recipe names for measurement windows. The sequence owns IDs and the replayed times. */
function savedGlCuts(document: ReturnType<typeof replayReviewHistory>, cuts: ReviewEdit[]) {
  if (!document.sequence) throw new Error('Missing replayed GL sequence.');
  const retained = sequenceEdits(document);
  expect(retained).toHaveLength(cuts.length);
  const sourceCuts = retained.map((edit, index) => {
    const cut = cuts[index]!;
    // Source to result and back can turn 19.900000000000002 into 19.9. Compare only clock fields this way.
    expect(edit).toEqual({
      ...cut,
      id: expect.any(String),
      start: expect.closeTo(cut.start, 12),
      end: expect.closeTo(cut.end, 12),
      requestedStart: expect.closeTo(cut.requestedStart, 12),
      requestedEnd: expect.closeTo(cut.requestedEnd, 12),
    });
    return { ...edit, id: cut.id };
  });
  const resultDuration = sequenceDuration(document.sequence, document.advancedContent.audio);
  const segments = buildReviewTimeMap(fixture.duration, cuts);
  expect(resultDuration).toBeCloseTo(segments.at(-1)!.resultEnd, 6);
  return { sourceCuts, resultDuration };
}

/** Validate and persist a normal authored history operation after normal source/camera acquisition. */
async function installRecipe(page: Page, recipe: Recipe) {
  const stored = await readFixtureReviewWorkspace(page);
  if (!stored) throw new Error('Expected saved review before installing performance recipe');
  if (recipe === 'speed-ramp') {
    const current = replayReviewHistory(
      stored.history,
      stored.cursor,
      stored.source,
      reviewDocumentBaseline(stored)
    );
    const history = [
      ...stored.history.slice(0, stored.cursor),
      ...performanceRampOperations(current, focusedResultEnd),
    ];
    await seedNativeReviewWorkspace(page, {
      ...stored,
      formatVersion: 7,
      revision: stored.revision + 1,
      updatedAt: Date.now(),
      history,
      cursor: history.length,
    });
    const row = await readFixtureReviewWorkspace(page);
    if (!row || row.formatVersion !== 7 || row.cursor !== history.length)
      throw new Error('The saved Gallery speed sequence is missing.');
    const saved = replayReviewHistory(
      row.history,
      row.cursor,
      row.source,
      reviewDocumentBaseline(row)
    );
    const evidence = performanceRampEvidence(saved);
    if (focusedResultEnd !== undefined)
      expect(evidence.resultDuration).toBeCloseTo(focusedResultEnd, 6);
    return {
      recipe,
      ...evidence,
      advancedContent: saved.advancedContent,
      edits: saved.edits,
      camera: null,
      sceneSize: computeQuickEditSceneSize({ source: row.source, ...saved.advancedContent }),
    };
  }
  const edits = performanceEdits(recipe, fixture.fps, fixture.duration);
  const gl = performanceScenario(recipe).glTransitions !== undefined;
  const glTail = gl ? makeFocusedTail(fixture.duration, edits) : undefined;
  const cuts = glTail ? [...edits, glTail] : edits;
  const commentOperations = performanceCommentOperations(recipe);
  const historyAfterEdits = stored.history.slice(0, stored.cursor);
  const baseline = gl
    ? reviewDocumentBaseline(stored)
    : reviewAdvancedContentBaseline(stored.advanced);
  if (gl) {
    const current = replayReviewHistory(stored.history, stored.cursor, stored.source, baseline);
    if (!current.sequence) throw new Error('GL measurement requires a Gallery sequence.');
    // Apply source-clock cuts and joins through the same planner as the installed editor.
    historyAfterEdits.push(planSequenceSteps(current.sequence, cuts).operation);
  } else {
    for (const edit of edits)
      historyAfterEdits.push({
        id: `performance-${edit.id}`,
        at: Date.now(),
        target: 'edit' as const,
        before: null,
        after: edit,
      });
  }
  historyAfterEdits.push(...commentOperations);
  const document = replayReviewHistory(
    historyAfterEdits,
    historyAfterEdits.length,
    stored.source,
    baseline
  );
  const before = document.advancedContent;
  if (needsCamera(recipe) && !before.webcam) throw new Error('Camera acquisition did not persist');
  if (recipe === 'advanced' || recipe === 'webcam')
    return {
      recipe,
      advancedContent: before,
      edits: document.edits,
      windows: performanceEffectWindows(recipe, before, document.edits, fixture),
      sceneSize: computeQuickEditSceneSize({ source: stored.source, ...before }),
      camera: needsCamera(recipe)
        ? `second ${sourceProfile.name} decoder; same fixture, zero offset`
        : null,
    };
  const background = performanceBackground(recipe, before.background);
  const annotations = await performanceAnnotations(recipe, sourceProfile);
  const feedback = performanceFeedback(recipe, sourceProfile);
  const cursor = performanceCursorState(recipe);
  const textClips = performanceTextClips(recipe);
  const sourceStyles = performanceSourceStyles(recipe, fixture.duration, document.edits);
  const sourceFilters = performanceSourceFilterStack(recipe);
  const watermark = performanceWatermark(recipe, before.watermark);
  const webcam = performanceWebcam(recipe, before.webcam);
  const crop = performanceScenario(recipe).crop
    ? { x: 0.13, y: 0.09, width: 0.72, height: 0.72 }
    : undefined;
  const sound = performanceScenario(recipe).audio;
  const fadedClips = recipe === 'sound-staggered-fades' ? previewFadeClips : undefined;
  const audio = sound && {
    ...before.audio,
    original: { muted: sound === 'voiceover' || sound === 'music', volume: 1 },
    ...Object.fromEntries(
      (['voiceover', 'music'] as const).map((lane) => [
        lane,
        before.audio[lane].map((clip) => ({
          id: clip.id,
          assetId: clip.assetId,
          timelineStart: 0,
          duration: 32,
          sourceOffset: 0,
          timeDomain: 'result' as const,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
          ...(sound === 'staggered'
            ? lane === 'music'
              ? {
                  timelineStart: 2,
                  duration: 27,
                  sourceOffset: 2.25,
                  volume: 0.7,
                  fadeIn: 0.1,
                  fadeOut: 0.1,
                }
              : {
                  timelineStart: 4,
                  duration: 18,
                  sourceOffset: 1.5,
                  volume: 0.85,
                  fadeIn: 0.15,
                  fadeOut: 0.15,
                }
            : {}),
          ...fadedClips?.[lane],
        })),
      ])
    ),
  };
  const after = {
    ...before,
    ...(audio ? { audio } : {}),
    ...performanceCaptions(recipe),
    ...(sourceStyles.length ? { sourceStyles } : {}),
    ...(sourceFilters ? { sourceFilters } : {}),
    canvas: { width: sourceProfile.width, height: sourceProfile.height, ...(crop ? { crop } : {}) },
    ...(feedback
      ? { keyAnimations: feedback.keyAnimations, clickAnimations: feedback.clickAnimations }
      : {}),
    ...cursor,
    ...(annotations || textClips.length
      ? {
          annotationEffects: { enabled: true, instances: annotations?.instances ?? [], textClips },
        }
      : {}),
    ...(webcam ? { webcam } : {}),
    ...(background ? { background } : {}),
    ...(performanceScenario(recipe).header
      ? {
          windowHeader: {
            ...DEFAULT_WINDOW_HEADER,
            kind: 'browser' as const,
            title: 'Preview benchmark',
            url: 'https://example.test',
          },
        }
      : {}),
    zoom: { enabled: true, regions: sceneRegions(recipe) },
    ...(watermark ? { watermark } : {}),
  };
  const focusTail = gl ? glTail : makeFocusedTail(fixture.duration, document.edits);
  const history = [
    ...historyAfterEdits,
    {
      id: `performance-${recipe}`,
      at: Date.now(),
      target: 'advancedContent' as const,
      before,
      after,
    },
    ...(focusTail && !gl
      ? [
          {
            id: `performance-${focusTail.id}`,
            at: Date.now(),
            target: 'edit' as const,
            before: null,
            after: focusTail,
          },
        ]
      : []),
  ];
  const inspected = inspectVideoWorkspace({
    ...stored,
    revision: stored.revision + 1,
    ...(annotations
      ? { effectSnapshots: [...(stored.effectSnapshots ?? []), ...annotations.snapshots] }
      : {}),
    updatedAt: Date.now(),
    history,
    cursor: history.length,
  });
  let row = inspected.workspace;
  if (!row)
    throw new Error(
      `Invalid authored performance recipe: ${recipe}: ${JSON.stringify(inspected.failure)}`
    );
  if (gl) {
    await seedNativeReviewWorkspace(page, row);
    row = await readFixtureReviewWorkspace(page);
    if (!row || row.cursor !== history.length) throw new Error('Missing saved GL sequence.');
  } else await replaceNativeReviewWorkspace(page, row.aggregateId, row);
  const admitted = replayReviewHistory(
    row.history,
    row.cursor,
    row.source,
    gl ? reviewDocumentBaseline(row) : reviewAdvancedContentBaseline(row.advanced)
  );
  if (sourceStyles.length) expect(admitted.advancedContent.sourceStyles).toEqual(sourceStyles);
  if (sourceFilters) expect(admitted.advancedContent.sourceFilters).toEqual(sourceFilters);
  if (crop) expect(admitted.advancedContent.canvas?.crop).toEqual(crop);
  if (watermark) expect(admitted.advancedContent.watermark).toEqual(watermark);
  if (sound === 'staggered') {
    expect(admitted.advancedContent.audio.voiceover).toEqual([
      expect.objectContaining({
        timelineStart: 4,
        sourceOffset: 1.5,
        duration: 18,
        muted: false,
        volume: 0.85,
        fadeIn: 0.15,
        fadeOut: 0.15,
        ...fadedClips?.voiceover,
      }),
    ]);
    expect(admitted.advancedContent.audio.music).toEqual([
      expect.objectContaining({
        timelineStart: 2,
        sourceOffset: 2.25,
        duration: 27,
        muted: false,
        volume: 0.7,
        fadeIn: 0.1,
        fadeOut: 0.1,
        ...fadedClips?.music,
      }),
    ]);
  }
  for (const op of commentOperations) {
    if (op.target === 'canvasComment') expect(admitted.canvasComments).toContainEqual(op.after);
    if (op.target === 'annotation') expect(admitted.annotations).toContainEqual(op.after);
  }
  const sequence = gl ? savedGlCuts(admitted, cuts) : undefined;
  const retained = sequence?.sourceCuts ?? admitted.edits;
  const authoredEdits = focusTail ? retained.filter((edit) => edit.id !== focusTail.id) : retained;
  const windows = performanceEffectWindows(
    recipe,
    admitted.advancedContent,
    authoredEdits,
    fixture,
    admitted.canvasComments
  );
  if (focusTail) {
    if (!sequence) expect(admitted.edits).toContainEqual(focusTail);
    expect(
      sequence?.resultDuration ??
        buildReviewTimeMap(fixture.duration, admitted.edits).at(-1)?.resultEnd
    ).toBeCloseTo(focusedResultEnd!, 6);
    expect(
      windows.every((window) => window.end <= focusSeconds!),
      'The focused sample must include each effect window'
    ).toBe(true);
  }
  return {
    recipe,
    advancedContent: admitted.advancedContent,
    ...sequence,
    edits: admitted.edits,
    ...(commentOperations.length
      ? { comments: admitted.canvasComments, notes: admitted.annotations }
      : {}),
    windows,
    sceneSize: computeQuickEditSceneSize({ source: stored.source, ...after }),
    camera:
      usesSeparateCamera(recipe) && cameraFixture
        ? {
            width: cameraFixture.width,
            height: cameraFixture.height,
            sha256: cameraFixture.manifest.sha256,
            offsetSeconds: after.webcam?.offsetSeconds,
          }
        : needsCamera(recipe)
          ? `second ${sourceProfile.name} decoder; same fixture, zero offset`
          : null,
  };
}

async function selectPreviewMode(page: Page, mode: (typeof modeNames)[number]) {
  const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const gear = review.locator('[data-ui="gallery.videoReview.previewSettings"]');
  const panel = review.locator('[data-ui="gallery.videoReview.previewInspector"]');
  await gear.click();
  await openPreviewDiagnostics(panel);
  await panel
    .getByRole('button', { name: label('gallery.videoReview.previewReset'), exact: true })
    .click();
  if (mode !== 'native') {
    for (const [key, option] of [
      ['gallery.videoReview.previewResolution', mode === 'manual720p30' ? '720p' : '1080p'],
      ...(mode === 'manual1080pCurrent'
        ? []
        : [['gallery.videoReview.previewFrameRate', '≤ 30 FPS'] as const]),
    ] as const) {
      await panel.getByRole('button', { name: label(key), exact: true }).click();
      await page.getByRole('option', { name: option, exact: true }).click();
      await expect(panel.getByRole('button', { name: label(key), exact: true })).toHaveText(option);
    }
  }
  if (mode !== 'native' || (await page.evaluate(() => !!navigator.gpu)))
    await expect(
      review.locator(
        '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
      )
    ).toBeVisible();
  await gear.click();
}

for (const recipe of selected)
  for (const mode of selectedModes)
    test(`quick preview ${mode}: ${recipe}`, async ({ page }, info) => {
      const releaseScenario =
        performanceScenario(recipe).release ||
        recipe.startsWith('two-zooms-') ||
        recipe === 'mixed-cut-freeze-mask' ||
        recipe === 'everyday-screencast';
      if (focusSeconds !== undefined && !releaseScenario)
        throw new Error('Focus requires a Gallery case with a release cadence check.');
      const repetitions = qualification ? 1 : releaseScenario ? 2 : 3;
      const sound = performanceScenario(recipe).audio;
      // The default 16:9 fixture covers the entire image from frame 55 through frame 59.
      const blockCover =
        recipe === 'gl-single-block-cover' && sourceProfile.fps === 30
          ? { start: 55 / 30, resume: 59 / 30, end: 60 / 30 }
          : undefined;
      const measureFades = recipe === 'sound-staggered-fades';
      const measureShortSource = recipe === 'source-short-between-cuts';
      const cadenceResults: string[] = [];
      const shortSourceResults: string[] = [];
      test.skip(
        mode === 'native' && performanceScenario(recipe).operation === 'drag',
        'Canvas drag measurements require a manual composition preview'
      );
      test.setTimeout(5 * 60_000);
      page.setDefaultTimeout(15_000);
      const host = await startHostServer();
      if (sound) await installPreviewAudioProbe(page, measureFades);
      if (process.env['SNIPTALE_PREVIEW_PERFORMANCE_VISIBLE'] === '1')
        await witnessPreviewGraphics(page);
      let visibleCapture: Awaited<ReturnType<typeof captureVisiblePreview>> | undefined;
      let mediaDiagnostic:
        | Awaited<ReturnType<typeof installQuickPreviewMediaDiagnostic>>
        | undefined;
      let consoleErrorCount = 0;
      const pageErrorNames: string[] = [];
      let pageErrorOverflow = false;
      const onConsole = (message: ConsoleMessage) => {
        if (message.type() === 'error') consoleErrorCount++;
      };
      const onPageError = (error: Error) => {
        if (pageErrorNames.length >= 100) {
          pageErrorOverflow = true;
          return;
        }
        const allowed = [
          'Error',
          'TypeError',
          'RangeError',
          'ReferenceError',
          'SyntaxError',
          'AbortError',
          'NotSupportedError',
          'InvalidStateError',
          'SecurityError',
        ];
        pageErrorNames.push(allowed.includes(error.name) ? error.name : 'OtherError');
      };
      page.on('console', onConsole);
      page.on('pageerror', onPageError);
      const dialog = page.locator('[data-ui="gallery.videoReview.dialog"]');
      const control = (key: Parameters<typeof translate>[0]) =>
        dialog.getByRole('button', { name: label(key), exact: true });
      try {
        await applyHarnessBootstrap(page, {
          preserveMediaLibrary: true,
          storage: {
            'sniptale-locale-preference': 'en',
            'sniptale-theme-preference': 'dark',
            ...(mode === 'native'
              ? {}
              : {
                  sniptale_video_editor_preview_preferences: performancePreferences(mode),
                }),
          },
        });
        await page.goto(`${host.origin}${GALLERY_HARNESS_PATH}?theme=dark`);
        await page.locator('[data-ui="gallery.page.root"]').waitFor();
        if (needsCamera(recipe))
          await seedCameraSource(
            page,
            fixture,
            usesSeparateCamera(recipe) ? cameraFixture! : fixture
          );
        else
          await seedReviewVideo(
            page,
            `${sourceProfile.name}.webm`,
            { width: fixture.width, height: fixture.height, duration: fixture.duration },
            false,
            false,
            { bytes: fixture.bytes, mimeType: 'video/webm' }
          );
        await seedPerformanceFeedback(page, recipe, sourceProfile);
        await page.removeLocatorHandler(page.locator('[data-ui="gallery.videoReview.modeChoice"]'));
        await page.goto(
          `${host.origin}${GALLERY_HARNESS_PATH}` +
            `?mediaId=${encodeURIComponent('recording:beta-v1-recording')}&mode=edit&theme=dark`
        );
        if (cameraDiagnostic && recipe === 'plain')
          mediaDiagnostic = await installQuickPreviewMediaDiagnostic(page);
        await openEditor(page);
        if (recipe !== 'plain') await control('gallery.videoReview.advancedEditing').click();
        if (needsCamera(recipe)) {
          await control('gallery.videoReview.webcam').click();
          await expect(
            dialog
              .locator(
                '[data-ui="gallery.videoReview.webcamOverlay"] canvas:visible, ' +
                  '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]:visible'
              )
              .first()
          ).toBeVisible();
          await expect
            .poll(async () => {
              const row = await readFixtureReviewWorkspace(page);
              return (
                !!row &&
                !!replayReviewHistory(
                  row.history,
                  row.cursor,
                  row.source,
                  reviewAdvancedContentBaseline(row.advanced)
                ).advancedContent.webcam?.enabled
              );
            })
            .toBe(true);
        }
        let recipeEvidence: unknown = { recipe, mode: 'basic' };
        let effectWindows: PreviewEffectWindow[] = [];
        let displayMap = createReviewDisplayMap(fixture.duration, []);
        let admittedEdits: readonly ReviewEdit[] = [];
        let sceneSize = { width: fixture.width, height: fixture.height };
        if (recipe !== 'plain') {
          await expect
            .poll(async () => (await readFixtureReviewWorkspace(page))?.advanced.ui.mode)
            .toBe('advanced');
          const projectUrl = page.url();
          if (sound) await importPreviewAudio(page, dialog, sound, measureFades);
          if (performanceScenario(recipe).backgroundImageFit) {
            const background = await openGalleryPreviewBackgroundInspector(dialog);
            const imageLabel = label('gallery.videoReview.backgroundImage');
            const imageMode = background.getByRole('button', { name: imageLabel, exact: true });
            if (await imageMode.count()) await imageMode.click();
            else {
              await background
                .getByRole('button', {
                  name: label('gallery.videoReview.background'),
                  exact: true,
                })
                .click();
              await page.getByRole('option', { name: imageLabel, exact: true }).click();
            }
            await background
              .locator('[data-ui="background.image.picker"] input[type="file"]')
              .setInputFiles({
                name: 'portrait-background.svg',
                mimeType: 'image/svg+xml',
                buffer: Buffer.from(
                  '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="160"><rect width="96" height="160" fill="#d06135"/><path fill="#363987" d="M0 0h38v160H0z"/><circle cx="70" cy="50" r="24" fill="#76b52b"/></svg>'
                ),
              });
            await expect
              .poll(async () => {
                const row = await readFixtureReviewWorkspace(page);
                return (
                  row &&
                  replayReviewHistory(
                    row.history,
                    row.cursor,
                    row.source,
                    reviewAdvancedContentBaseline(row.advanced)
                  ).advancedContent.background
                );
              })
              .toMatchObject({
                enabled: true,
                type: 'image',
                assetId: expect.stringMatching(/^project-asset:/),
              });
          }
          if (performanceScenario(recipe).watermark?.startsWith('image-')) {
            await dialog
              .locator('[data-review-header-track="source"] [data-review-track-select]')
              .click();
            const watermarkLabel = label('gallery.videoReview.watermark');
            await dialog.getByRole('tab', { name: watermarkLabel, exact: true }).click();
            const fields = dialog.locator('[data-ui="gallery.videoReview.watermarkInspector"]');
            await expect(fields).toBeVisible();
            const imageLabel = label('gallery.videoReview.watermarkImage');
            const imageMode = fields.getByRole('button', { name: imageLabel, exact: true });
            if (await imageMode.isVisible()) await imageMode.click();
            else {
              await fields.getByRole('button', { name: watermarkLabel, exact: true }).click();
              await page.getByRole('option', { name: imageLabel, exact: true }).click();
            }
            await fields.locator('input[type="file"]').setInputFiles({
              name: 'overlapping-colors.svg',
              mimeType: 'image/svg+xml',
              buffer: Buffer.from(
                '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="96"><rect width="160" height="96" fill="#ff7120"/><circle cx="107" cy="48" r="37" fill="#2346d6"/></svg>'
              ),
            });
            await expect
              .poll(async () => {
                const row = await readFixtureReviewWorkspace(page);
                return (
                  row &&
                  replayReviewHistory(
                    row.history,
                    row.cursor,
                    row.source,
                    reviewAdvancedContentBaseline(row.advanced)
                  ).advancedContent.watermark?.image
                );
              })
              .toMatchObject({
                assetId: expect.stringMatching(/^project-asset:/),
                width: 4096,
                height: 2457,
              });
          }
          const installed = await installRecipe(page, recipe);
          recipeEvidence = installed;
          effectWindows = installed.windows;
          admittedEdits = installed.edits;
          // Sequence already displays result time. Applying the speed recipe again would move both windows.
          displayMap =
            'resultDuration' in installed && typeof installed.resultDuration === 'number'
              ? createReviewDisplayMap(installed.resultDuration, [])
              : createReviewDisplayMap(fixture.duration, admittedEdits);
          sceneSize = installed.sceneSize;
          await page.goto(projectUrl);
          if (cameraDiagnostic) mediaDiagnostic = await installQuickPreviewMediaDiagnostic(page);
          await expect(page.locator(stageVideo)).toHaveCount(1);
          await expect
            .poll(() =>
              page.locator(stageVideo).evaluate((node: HTMLVideoElement) => node.readyState)
            )
            .toBeGreaterThanOrEqual(2);
        }
        if (mediaDiagnostic) {
          await mediaDiagnostic.start();
          try {
            await selectPreviewMode(page, mode);
          } finally {
            const startup = await mediaDiagnostic.end();
            await writeFile(
              info.outputPath('camera-startup-diagnostic.json'),
              JSON.stringify(startup, null, 2)
            );
          }
        } else await selectPreviewMode(page, mode);
        if (recipe === 'everyday-screencast' || recipe === 'webcam-text-captions')
          await expect(
            dialog.locator('[data-ui="gallery.videoReview.captionConflicts"]')
          ).toHaveCount(0);
        const video = page.locator(stageVideo);
        expect(
          await video.evaluate((node: HTMLVideoElement) => [node.videoWidth, node.videoHeight])
        ).toEqual([fixture.width, fixture.height]);
        const playbackWarmupMs = !qualification && releaseScenario ? 0 : warmupMs;
        if (performanceScenario(recipe).operation === 'drag') {
          await measurePerformanceDrag(page, info, {
            recipe,
            sourceProfile,
            composition: sceneSize,
            fixtureManifest: fixture.manifest,
            purpose: qualification ? 'qualification' : 'measurement',
            runtimeErrors: () => ({
              consoleErrorCount,
              pageErrorNames: [...pageErrorNames],
              pageErrorOverflow,
            }),
            target:
              performanceScenario(recipe).graphicsDrag ??
              (performanceScenario(recipe).annotations
                ? 'annotation'
                : recipe === 'border-drag'
                  ? 'border'
                  : 'lens'),
          });
          return;
        }
        if (fullscreenMeasurement) {
          const source = await video.elementHandle();
          if (!source) throw new Error('Fullscreen source video unavailable');
          try {
            await page.locator('[data-ui="gallery.videoReview.fullscreen"]').click();
            await expect
              .poll(() =>
                source.evaluate(
                  (node) => !!document.fullscreenElement?.contains(node) && node.isConnected
                )
              )
              .toBe(true);
            await expect(video).toHaveCount(1);
            if (mode !== 'native')
              await expect(
                page.locator(
                  '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
                )
              ).toBeVisible();
          } finally {
            await source.dispose();
          }
        }
        const presentationViewport = await page.evaluate(() => {
          const stage = document.querySelector('[data-ui="gallery.videoReview.stage"]');
          const canvas = stage?.querySelector<HTMLCanvasElement>(
            '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]'
          );
          const bounds = stage?.getBoundingClientRect();
          const output = canvas?.getBoundingClientRect();
          return {
            cssViewport: { width: window.innerWidth, height: window.innerHeight },
            dpr: window.devicePixelRatio,
            fullscreen: !!document.fullscreenElement,
            fullscreenOwnsStage: !!stage && !!document.fullscreenElement?.contains(stage),
            stage: bounds ? { width: bounds.width, height: bounds.height } : null,
            output: output ? { width: output.width, height: output.height } : null,
            backing: canvas ? { width: canvas.width, height: canvas.height } : null,
          };
        });
        if (fullscreenMeasurement)
          await page.screenshot({
            path: info.outputPath('fullscreen-ready.png'),
            fullPage: false,
          });
        const environment = await captureQuickPreviewPerformanceEnvironment(page);
        const audioGroup = JSON.stringify([
          mode,
          sourceProfile,
          fixture.manifest.sha256,
          environment.browser,
          environment.browserEnvironment.platform,
          environment.graphics,
        ]);
        await writeFile(
          info.outputPath('environment.json'),
          JSON.stringify(
            {
              environment,
              browserConnection,
              fixture: fixture.manifest,
              recipe: recipeEvidence,
              selectedRecipes: selected,
              mode,
              sourceProfile,
              preferences:
                mode === 'native'
                  ? { raster: 'current', frameRate: 'current' }
                  : {
                      raster: mode === 'manual720p30' ? '720p' : '1080p',
                      frameRate: mode === 'manual1080pCurrent' ? 'current' : 30,
                    },
              repetitions,
              warmupMs: playbackWarmupMs,
              sampleMs,
              detailed,
              cameraDiagnostic,
              fullscreenMeasurement,
              presentationViewport,
              viewport: { ...previewViewport, dpr: 1 },
              limitations: [
                'Native video FPS is not composed-overlay FPS.',
                'Manual cadence observes canvas DOM publication, not GPU scanout; observer may ' +
                  'coalesce synchronous swaps.',
                ...(needsCamera(recipe) && !usesSeparateCamera(recipe)
                  ? ['Same-file camera provides workload evidence only.']
                  : []),
              ],
            },
            null,
            2
          )
        );
        let fadePlateaus: PreviewAudioPlateaus | undefined;
        const fadeResults: string[] = [];
        const plays: { name: string; target?: number; duration: number; clipStart?: number }[] =
          Array.from({ length: repetitions }, (_, i) => ({
            name: String(i + 1),
            duration: sampleMs,
          }));
        if (sound && sound !== 'calibration' && !qualification && !fullscreenMeasurement) {
          if (measureFades) {
            plays.push(
              {
                name: 'forward-music-fade',
                target: 28.1,
                duration: 3200,
                clipStart: previewFadeClips.music.timelineStart,
              },
              {
                name: 'backward-voice-fade',
                target: 4.35,
                duration: 3200,
                clipStart: previewFadeClips.voiceover.timelineStart,
              }
            );
          } else {
            for (const [name, target] of [
              ['backward-cut', 8.5],
              ['forward-freeze', 18.25],
              ['backward-speed', 12.25],
            ] as const)
              plays.push({ name, target, duration: 4500 });
          }
        }
        for (const [repeat, play] of plays.entries()) {
          if (play.target !== undefined) {
            await seekPreviewWithRuler(
              page,
              dialog.locator('[data-ui="gallery.videoReview.ruler"]'),
              dialog.locator('[data-ui="gallery.videoReview.manualPreview"]'),
              displayMap,
              play.target,
              sourceProfile.fps
            );
          } else if (fullscreenMeasurement) {
            await video.evaluate((node: HTMLVideoElement) => {
              node.pause();
              node.currentTime = 0;
            });
          } else {
            const start = control('gallery.videoReview.timelineStart');
            if (await start.isEnabled()) await start.click();
          }
          if (play.target === undefined) {
            if (recipe === 'source-trim-head') {
              const ruler = dialog.locator('[data-ui="gallery.videoReview.ruler"]');
              await expect
                .poll(async () =>
                  Math.abs(
                    displayMap.displayToResult(Number(await ruler.getAttribute('aria-valuenow')))
                  )
                )
                .toBeLessThan(0.05);
            } else {
              await expect
                .poll(() =>
                  video.evaluate(
                    (node: HTMLVideoElement) => !node.seeking && node.currentTime < 0.05
                  )
                )
                .toBe(true);
            }
          }
          if (process.env['SNIPTALE_PREVIEW_PERFORMANCE_VISIBLE'] === '1') {
            const front = dialog.locator('canvas[data-preview-front="true"]');
            if (releaseScenario) await expect(front).toBeVisible();
            visibleCapture = await captureVisiblePreview(
              page,
              (await front.count())
                ? front
                : dialog.locator('[data-ui="gallery.videoReview.stage"]'),
              sound || measureShortSource ? sourceProfile : undefined
            );
            if (releaseScenario) {
              const requestedAt = performance.now();
              await expect
                .poll(() => visibleCapture?.received ?? 0, { intervals: [16, 33, 66] })
                .toBeGreaterThan(0);
              await writeFile(
                info.outputPath(`capture-ready-${play.name}.json`),
                JSON.stringify({
                  waitMs: performance.now() - requestedAt,
                  framesBeforePlay: visibleCapture.received,
                })
              );
            }
          }
          if (sound) await startPreviewAudioProbe(page);
          if (fullscreenMeasurement)
            await fullscreenPlayer(page)
              .getByRole('button', { name: label('gallery.videoReview.play'), exact: true })
              .click();
          else await control('gallery.videoReview.play').click();
          if (playbackWarmupMs) await page.waitForTimeout(playbackWarmupMs);
          if (fullscreenMeasurement)
            await expect(
              fullscreenPlayer(page).getByRole('button', {
                name: label('gallery.videoReview.pause'),
                exact: true,
              })
            ).toBeVisible();
          else
            await expect(dialog.locator('[data-play-toggle]')).toHaveAttribute(
              'data-playing',
              'true'
            );
          consoleErrorCount = 0;
          pageErrorNames.length = 0;
          pageErrorOverflow = false;
          await mediaDiagnostic?.start();
          const probe = await startQuickPreviewPerformanceProbe(page, {
            sampleId: `${mode}-${recipe}-${play.name}`,
            detailed,
            labels: {
              pause: label('gallery.videoReview.pause'),
              loading: label('gallery.videoReview.previewLoading'),
              failed: label('gallery.videoReview.previewFailed'),
              retry: label('gallery.videoReview.retry'),
              gpuFailed: label('editor.scene.previewRendererFailed'),
              gpuUnavailable: label('editor.scene.previewRendererUnavailable'),
            },
          });
          const measureVisibleMotion =
            !!visibleCapture && releaseScenario && !qualification && play.target === undefined;
          // Preserve the requested optical window when Play takes time to show its first frame.
          const observationMs = play.duration + (measureVisibleMotion ? 750 : 0);
          // External CDP can run on a host with a different wall clock. Time the sample on the observed page.
          await page.evaluate(
            (ms) => new Promise<void>((done) => setTimeout(done, ms)),
            observationMs
          );
          const metrics = await probe.end();
          const started = metrics.playbackStart;
          // Use the measurement boundary: report serialization can outlast the source tail.
          const ended = {
            time: metrics.playbackEnd,
            ended: metrics.ended,
            paused: !metrics.playing,
          };
          const pause = fullscreenMeasurement
            ? fullscreenPlayer(page).getByRole('button', {
                name: label('gallery.videoReview.pause'),
                exact: true,
              })
            : control('gallery.videoReview.pause');
          // The result can reach its natural end while the probe returns the captured samples.
          // Preserve those samples; the recorded transport state below checks premature stops.
          let audioOutput: Awaited<ReturnType<typeof endPreviewAudioProbe>> | undefined;
          const stopPlayback = async () => {
            await pause.evaluateAll((buttons) => {
              const button = buttons[0];
              if (button instanceof HTMLButtonElement) button.click();
            });
            if (sound) audioOutput = await endPreviewAudioProbe(page);
          };
          const pixels = await visibleCapture?.finish(metrics.clockWindow, stopPlayback);
          const resultClock = metrics.displayClock.map((sample) => ({
            elapsedMs: sample.elapsedMs,
            // The fullscreen controls already read the result clock.
            time: fullscreenMeasurement ? sample.time : displayMap.displayToResult(sample.time),
          }));
          const measuredWindows =
            pixels && visibleEffectWindows(pixels, resultClock, effectWindows);
          const nominalRate =
            (mode === 'native' || mode === 'manual1080pCurrent') && sourceProfile.fps === 60
              ? 60
              : 30;
          const audioHold =
            pixels &&
            sound &&
            sound !== 'calibration' &&
            (play.target === undefined || play.name === 'forward-freeze')
              ? editedAudioHoldOnScreen(
                  resultClock,
                  pixels.flashesMs ?? [],
                  metrics.clockWindow.start,
                  nominalRate
                )
              : undefined;
          const covered =
            pixels &&
            blockCover &&
            visibleEffectWindows(pixels, resultClock, [
              { name: 'block-cover-solid', start: blockCover.start, end: blockCover.end },
            ])[0];
          const expectedHold = blockCover
            ? covered?.measured
              ? { startMs: covered.elapsedStartMs, endMs: covered.elapsedEndMs }
              : null
            : audioHold;
          const firstChange = pixels?.firstChangeOffsetMs;
          const motionStart = firstChange == null ? null : Math.max(0, firstChange);
          const motionWindow = measureVisibleMotion
            ? motionStart === null
              ? null
              : { start: motionStart, end: motionStart + play.duration }
            : undefined;
          const cadence =
            pixels && measuredWindows && releaseScenario && !qualification
              ? visiblePlaybackCadence(
                  pixels,
                  measuredWindows,
                  nominalRate,
                  expectedHold,
                  motionWindow
                )
              : undefined;
          if (cadence && play.target === undefined) cadenceResults.push(cadence.status);
          const shortWindow =
            measureShortSource &&
            measuredWindows?.find((window) => window.name === 'short-retained-source-flash');
          const shortSource =
            shortWindow && shortWindow.measured && pixels
              ? {
                  window: shortWindow,
                  flashesMs:
                    pixels.flashesMs?.filter((stamp) => {
                      const elapsedMs = stamp - metrics.clockWindow.start;
                      return (
                        elapsedMs >= shortWindow.elapsedStartMs &&
                        elapsedMs <= shortWindow.elapsedEndMs
                      );
                    }) ?? [],
                }
              : undefined;
          // A capture gap longer than half the source flash cannot rule out a missed observation.
          if (measureShortSource && play.target === undefined)
            shortSourceResults.push(
              !shortSource || !pixels?.valid || shortSource.window.longestCaptureGapMs > 25
                ? 'inconclusive'
                : shortSource.flashesMs.length === 1
                  ? 'passed'
                  : 'failed'
            );
          const visibleFrames = pixels && {
            ...pixels,
            effectWindows: measuredWindows,
            cadence,
            shortSource,
          };
          if (!visibleCapture) await stopPlayback();
          visibleCapture = undefined;
          if (sound) {
            const observation = {
              scene: sound,
              command: play,
              output: audioOutput ?? [],
              flashesMs: pixels?.flashesMs ?? [],
              window: metrics.clockWindow,
              displayClock: resultClock,
            };
            await writeFile(
              info.outputPath(`audio-${play.name}.json`),
              JSON.stringify(observation)
            );
            if (measureFades) {
              const output = audioOutput?.length === 1 ? audioOutput[0] : undefined;
              const levels =
                output?.missingFrames === 0 && !metrics.graphicsOutput.failedDevice
                  ? (output.levels ?? [])
                  : [];
              const evidence = measurePreviewAudioLevels({
                levels,
                displayClock: resultClock,
                startMs: metrics.clockWindow.start,
                full: play.target === undefined,
                ...(play.clipStart !== undefined ? { clipStart: play.clipStart } : {}),
                ...(fadePlateaus && play.target !== undefined ? { plateaus: fadePlateaus } : {}),
              });
              if (evidence.status === 'passed' && play.target === undefined)
                fadePlateaus = evidence.plateaus;
              fadeResults.push(evidence.status);
              await writeFile(
                info.outputPath(`audio-levels-${play.name}.json`),
                JSON.stringify(evidence, null, 2)
              );
            } else {
              const alignment: AudioAlignmentSample = {
                group: audioGroup,
                recipe,
                play: play.name,
                fps: sourceProfile.fps,
                observation: observePreviewAudioAlignment(
                  observation,
                  !!pixels?.valid && !metrics.graphicsOutput.failedDevice,
                  pixels && { samplesMs: pixels.captureTimesMs, frameMs: 1000 / nominalRate }
                ),
              };
              await info.attach('preview-audio-alignment', {
                contentType: 'application/json',
                body: Buffer.from(JSON.stringify(alignment)),
              });
            }
          }
          const composed =
            mode !== 'native' ||
            metrics.previewStatus.start.canvasVisible ||
            metrics.previewStatus.end.canvasVisible ||
            recipe.startsWith('two-zooms-');
          const expectedHeight =
            mode === 'native'
              ? metrics.previewStatus.start.backing?.height
              : mode === 'manual720p30'
                ? 720
                : 1080;
          const rasterValid = !composed
            ? metrics.composedPublication.samples.length === 0
            : metrics.previewStatus.start.canvasVisible &&
              metrics.previewStatus.end.canvasVisible &&
              metrics.composedPublication.samples.every(
                (sample) => sample.width > 0 && sample.height === expectedHeight
              );
          await info.attach(
            play.target === undefined ? 'preview-performance-sample' : 'preview-performance-seek',
            {
              contentType: 'application/json',
              body: Buffer.from(
                JSON.stringify({
                  editor: 'gallery',
                  recipe,
                  mode,
                  repeat: repeat + 1,
                  sourceProfile,
                  composition: sceneSize,
                  protocol: {
                    repetitions,
                    warmupMs: playbackWarmupMs,
                    sampleMs: play.duration,
                    purpose: qualification ? 'qualification' : 'measurement',
                  },
                  environment,
                  presentationViewport,
                  ...previewPerformanceSummary(metrics, composed),
                  graphicsOutput: metrics.graphicsOutput,
                  ...(visibleFrames ? { visibleFrames } : {}),
                  valid:
                    previewPerformanceSummary(metrics, composed).valid &&
                    (visibleFrames?.valid ?? true) &&
                    !metrics.graphicsOutput.failedDevice &&
                    pageErrorNames.length === 0 &&
                    !pageErrorOverflow &&
                    metrics.visibility === 'visible' &&
                    metrics.playing &&
                    !metrics.ended &&
                    metrics.playbackEnd > started &&
                    metrics.durationMs >= play.duration - 50 &&
                    rasterValid &&
                    metrics.frames.every(
                      (frame, index, frames) =>
                        index === 0 || frame.mediaTime >= frames[index - 1]!.mediaTime
                    ),
                  errors: {
                    consoleErrorCount,
                    pageErrorNames: [...pageErrorNames],
                    pageErrorOverflow,
                  },
                })
              ),
            }
          );
          const mediaDiagnosticResult = await mediaDiagnostic?.end();
          await writeFile(
            info.outputPath(`sample-${play.name}.json`),
            JSON.stringify(
              {
                started,
                ended,
                metrics,
                ...(visibleFrames ? { visibleFrames } : {}),
                errors: { consoleErrorCount, pageErrorNames, pageErrorOverflow },
                ...(mediaDiagnosticResult ? { mediaDiagnostic: mediaDiagnosticResult } : {}),
                nativeCallbackIntervalMs: percentiles(
                  metrics.frames
                    .slice(1)
                    .map((frame, index) => frame.now - metrics.frames[index]!.now)
                ),
                rafJankIntervalMs: percentiles(metrics.rafIntervals),
                composedPublicationIntervalMs: percentiles(
                  metrics.composedPublication.samples
                    .slice(1)
                    .map(
                      (sample, index) =>
                        sample.now - metrics.composedPublication.samples[index]!.now
                    )
                ),
              },
              null,
              2
            )
          );
          expect(
            pageErrorNames,
            'Uncaught application errors invalidate performance measurements'
          ).toEqual([]);
          expect(
            metrics.measurementIdentity.valid,
            'Measurement stage/video/publication host identity changed'
          ).toBe(true);
          if (composed)
            expect
              .soft(
                metrics.graphicsOutput.failedDevice,
                'WebGPU device failed during Gallery playback'
              )
              .toBe(false);
          if (visibleFrames)
            expect(visibleFrames.valid, 'Visible-frame capture did not cover the preview').toBe(
              true
            );
          if (composed) {
            expect(
              metrics.previewStatus.start.phase,
              'Preview failed before the measurement window'
            ).not.toBe('failed');
            expect(
              metrics.previewStatus.end.phase,
              'Preview failed during the measurement window'
            ).not.toBe('failed');
            expect(metrics.previewStatus.start.canvasVisible).toBe(true);
            expect(metrics.previewStatus.end.canvasVisible).toBe(true);
            expect(
              metrics.composedPublication.samples.every(
                (sample) =>
                  sample.width > 0 && sample.height > 0 && sample.height === expectedHeight
              )
            ).toBe(true);
          } else expect(metrics.composedPublication.samples).toHaveLength(0);
          expect(metrics.expired).toBe(false);
          expect(metrics.overflow).toBe(false);
          expect(metrics.durationMs).toBeGreaterThanOrEqual(play.duration - 50);
          expect(
            metrics.frames.every(
              (frame, index, frames) =>
                index === 0 || frame.mediaTime >= frames[index - 1]!.mediaTime
            )
          ).toBe(true);
          expect(ended.ended).toBe(false);
          expect(ended.paused).toBe(false);
          expect(ended.time).toBeGreaterThan(started);
          await page.screenshot({
            path: info.outputPath(`sample-${play.name}.png`),
            fullPage: false,
          });
        }
        if (
          sound === 'calibration' &&
          !qualification &&
          process.env['SNIPTALE_PREVIEW_PERFORMANCE_VISIBLE'] === '1'
        ) {
          const reference = await nativePreviewAudioReference(
            page,
            video,
            dialog.locator('canvas[data-preview-front="true"]'),
            sourceProfile,
            sampleMs
          );
          for (const result of reference) {
            await writeFile(
              info.outputPath('native-reference-' + result.play + '.json'),
              JSON.stringify(result.observation)
            );
            const sample: AudioAlignmentSample = {
              group: audioGroup,
              recipe: 'native-video-reference',
              play: result.play,
              fps: sourceProfile.fps,
              nativeReference: true,
              observation: result.alignment,
            };
            await info.attach('preview-audio-alignment', {
              contentType: 'application/json',
              body: Buffer.from(JSON.stringify(sample)),
            });
          }
        }
        if (process.env['SNIPTALE_PREVIEW_PERFORMANCE_CONTROLS'] === '1') {
          if (mode === 'native')
            throw new Error('Export controls require a composed Gallery preview.');
          const staticText = recipe === 'static-text-attachment-order';
          const text = staticText
            ? performanceTextClips(recipe).find((clip) => clip.id === 'static-text-viewport')
            : performanceScenario(recipe).textAnimation
              ? performanceTextClips(recipe)[0]
              : undefined;
          const {
            cameraHold,
            cameraVariant,
            cursor,
            recordedFeedback: feedback,
          } = performanceScenario(recipe);
          await inspectPreviewExportControls({
            page,
            info,
            map: displayMap,
            windows: effectWindows,
            fps: sourceProfile.fps,
            sourceDuration:
              recipe === 'speed-ramp' || performanceScenario(recipe).glTransitions
                ? displayMap.duration
                : fixture.duration,
            edits: admittedEdits,
            ...(focusedResultEnd === undefined ? {} : { expectedResultDuration: focusedResultEnd }),
            ...(recipe === 'captions-only' ? { captionToggleTime: 20 } : {}),
            ...(recipe === 'source-trim-tail' ? { tailTrimAt: 31 } : {}),
            ...(cameraHold
              ? {
                  cameraMirrorEditTime: 11.7,
                  cameraHold: { times: cameraHoldControlTimes, mode: cameraHold },
                }
              : cameraVariant
                ? { cameraMirrorEditTime: 11 }
                : {}),
            ...(cursor
              ? {
                  cursorToggle: {
                    time: cursor.authored ? 5 : cursor.follow ? 10 : 7,
                    changesPixels: cursor.mode !== 'inherit',
                  },
                }
              : {}),
            ...(feedback
              ? {
                  feedbackEdit: {
                    track: feedback === 'keyboard' ? 'keyboard' : 'mouse',
                    windows: effectWindows.filter(
                      (window) => window.name.endsWith('-middle') || window.name.endsWith('-off')
                    ),
                  },
                }
              : {}),
            ...(text
              ? { annotationTextEdit: { clipId: text.id, time: (text.start + text.end) / 2 } }
              : {}),
            ...(staticText ? { staticText: staticTextControls } : {}),
            ...(sound && sound !== 'calibration'
              ? { staticHold: { start: 19, resume: 20 } }
              : blockCover
                ? {
                    staticHold: {
                      start: blockCover.start,
                      resume: blockCover.resume,
                      minimumEdgeDifference: 0.5,
                    },
                  }
                : {}),
          });
        }
        if (process.env['SNIPTALE_PREVIEW_PERFORMANCE_GATE'] === '1' && releaseScenario) {
          expect(cadenceResults, 'Visible cadence for each Gallery Play').toEqual(
            Array(repetitions).fill('passed')
          );
          if (measureShortSource)
            expect(shortSourceResults, 'The retained source flash is shown between cuts').toEqual(
              Array(repetitions).fill('passed')
            );
          if (measureFades)
            expect(fadeResults, 'Audible envelope after Play and both seek directions').toEqual(
              Array(plays.length).fill('passed')
            );
        }
      } catch (error) {
        await page
          .screenshot({ path: info.outputPath('scenario-failed.png'), fullPage: false })
          .catch(() => undefined);
        await writeFile(
          info.outputPath('scenario-errors.json'),
          JSON.stringify({ consoleErrorCount, pageErrorNames, pageErrorOverflow }, null, 2)
        ).catch(() => undefined);
        throw error;
      } finally {
        await visibleCapture?.dispose();
        page.off('console', onConsole);
        page.off('pageerror', onPageError);
        try {
          await mediaDiagnostic?.dispose();
        } finally {
          await page.close();
        }
        await new Promise<void>((resolve) => {
          host.server.close(() => resolve());
          // External Chromium can keep a speculative socket open after both observed tabs close.
          host.server.closeAllConnections();
        });
      }
    });

test('ruler seeks observe exact bitmap updates on one Gallery front', async ({ page }) => {
  await page.setContent(
    '<div id="ruler" role="slider" aria-valuemax="6" aria-valuenow="0" style="width:600px;height:24px"></div>' +
      '<div data-ui="gallery.videoReview.manualPreview">' +
      '<canvas data-preview-front="true" width="2" height="2"></canvas></div>'
  );
  const ruler = page.getByRole('slider');
  const preview = page.locator('[data-ui="gallery.videoReview.manualPreview"]');
  const front = preview.locator('canvas');
  const original = await front.elementHandle();
  await page.evaluate(() => {
    const ruler = document.querySelector('#ruler')!;
    const canvas = document.querySelector('canvas')!;
    const receiver = canvas.getContext('bitmaprenderer')!;
    const source = new OffscreenCanvas(2, 2);
    const paint = source.getContext('2d')!;
    ruler.addEventListener('pointerdown', (event) => {
      if (!(event instanceof PointerEvent)) return;
      const bounds = ruler.getBoundingClientRect();
      const time = ((event.clientX - bounds.left) * 6) / bounds.width;
      ruler.setAttribute('aria-valuenow', String(time));
      paint.fillStyle = `rgb(${Math.round(time * 40)}, 5, 15)`;
      paint.fillRect(0, 0, 2, 2);
      receiver.transferFromImageBitmap(source.transferToImageBitmap());
    });
  });
  const map = createReviewDisplayMap(6, []);
  try {
    for (const time of [2, 4, 1]) {
      const result = await seekPreviewWithRuler(page, ruler, preview, map, time, 30);
      expect(result.resultTime).toBe(time);
      expect(result.pointerToFrontMs).not.toBeNull();
      expect(await front.evaluate((canvas, previous) => canvas === previous, original)).toBe(true);
      const pixels = await front.evaluate((canvas: HTMLCanvasElement) => {
        const paint = new OffscreenCanvas(2, 2).getContext('2d')!;
        paint.drawImage(canvas, 0, 0);
        return [...paint.getImageData(0, 0, 1, 1).data];
      });
      expect(pixels).toEqual([time * 40, 5, 15, 255]);
    }
  } finally {
    await original.dispose();
  }
});

test('publication probe observes the editor timer while the media clock is paused', async ({
  page,
}) => {
  await page.setContent(
    '<div data-ui="gallery.videoReview.stage"><video></video>' +
      '<div data-ui="gallery.videoReview.manualPreview"><canvas data-preview-front="true"></canvas></div></div>' +
      '<div data-ui="gallery.videoReview.toolbar"><button data-play-toggle data-playing="true"></button>' +
      '<span role="timer" aria-label="0:02.30 / 1:05.00">' +
      '<span class="review-playback-clock-value" aria-hidden="true">' +
      '<span class="review-playback-clock-digits">0123456789:01234567890123456789.01234567890123456789</span>' +
      ' / 1:05.00</span></span></div>'
  );
  await page.evaluate(() => {
    Object.defineProperty(document.querySelector('video')!, 'readyState', { value: 2 });
  });
  const labels = { loading: 'loading', failed: 'failed', retry: 'retry', pause: 'Pause' };
  const probe = await startQuickPreviewPerformanceProbe(page, { sampleId: 'timer', labels });
  const timer = page.getByRole('timer');
  // Playing shifts the glyphs with CSS. Only the accessible value carries the elapsed time.
  await timer.evaluate((node) => node.setAttribute('aria-label', '0:03.45 / 1:05.00'));
  await timer.evaluate((node) => node.setAttribute('aria-label', '1:02.30 / 1:05.00'));
  const metrics = await probe.end();
  expect(metrics).toMatchObject({
    playing: true,
    paused: true,
    mediaStart: 0,
    mediaEnd: 0,
    playbackStart: 2.3,
    playbackEnd: 62.3,
  });
  expect(metrics.displayClock.map(({ time }) => time)).toEqual([2.3, 3.45, 62.3]);
});

test('publication probe never substitutes media progress for a stalled or invalid editor timer', async ({
  page,
}) => {
  await page.setContent(
    '<div data-ui="gallery.videoReview.stage"><video></video></div>' +
      '<div data-ui="gallery.videoReview.toolbar"><button data-play-toggle data-playing="true"></button>' +
      '<span role="timer" aria-label="0:02.30 / 0:05.00"></span></div>'
  );
  const video = page.locator('video');
  await video.evaluate((node) => {
    Object.defineProperties(node, {
      readyState: { value: 2 },
      paused: { value: false },
      currentTime: { value: 0, writable: true },
    });
  });
  const start = () =>
    startQuickPreviewPerformanceProbe(page, {
      sampleId: 'clock-source',
      labels: { loading: 'loading', failed: 'failed', retry: 'retry', pause: 'Pause' },
    });
  const stalled = await start();
  await video.evaluate((node: HTMLVideoElement) => {
    node.currentTime = 3;
  });
  expect(await stalled.end()).toMatchObject({
    mediaEnd: 3,
    playbackStart: 2.3,
    playbackEnd: 2.3,
  });
  const invalid = await start();
  const timer = page.getByRole('timer');
  await timer.evaluate((node) => node.removeAttribute('aria-label'));
  await expect(invalid.end()).rejects.toThrow('Unreadable preview playback clock');
  await timer.evaluate((node) => node.remove());
  const native = await start();
  await video.evaluate((node: HTMLVideoElement) => {
    node.currentTime = 4;
  });
  expect(await native.end()).toMatchObject({ playbackStart: 3, playbackEnd: 4, displayClock: [] });
});

test('publication probe reads the active fullscreen transport and clock', async ({ page }) => {
  await page.setContent(
    '<div data-ui="gallery.videoReview.previewFrame"><div data-ui="gallery.videoReview.stage">' +
      '<video></video><div data-ui="gallery.videoReview.manualPreview"></div></div>' +
      '<div data-ui="gallery.preview.player.controls">' +
      '<button data-ui="gallery.preview.player.playToggle" aria-label="Pause"></button>' +
      '<span data-ui="gallery.preview.player.time" aria-label="Total duration">0.0 / 5.0</span></div></div>' +
      '<div data-ui="gallery.videoReview.toolbar"><button data-play-toggle data-playing="false"></button>' +
      '<span role="timer" aria-label="0:02.30 / 0:05.00"></span></div>'
  );
  await page.evaluate(() => {
    const video = document.querySelector('video')!;
    Object.defineProperty(video, 'readyState', { value: 2 });
    const frame = document.querySelector('[data-ui="gallery.videoReview.previewFrame"]')!;
    frame.querySelector('button')!.addEventListener('click', () => void frame.requestFullscreen());
  });
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  const labels = { loading: 'loading', failed: 'failed', retry: 'retry', pause: 'Pause' };
  const probe = await startQuickPreviewPerformanceProbe(page, { sampleId: 'fullscreen', labels });
  await fullscreenPlayer(page).evaluate((transport) => {
    transport.querySelector('span')!.textContent = '1:02.3 / 1:05.0';
    transport.querySelector('button')!.setAttribute('aria-label', 'Play');
  });
  const metrics = await probe.end();
  expect(metrics).toMatchObject({
    playing: false,
    paused: true,
    playbackStart: 0,
    playbackEnd: 62.3,
  });
  expect(metrics.displayClock.map(({ time }) => time)).toEqual([0, 62.3]);
});

test('publication probe counts front changes and completed bitmap transfers on a stable front', async ({
  page,
}) => {
  await page.setContent(
    '<div data-ui="gallery.videoReview.stage"><video></video>' +
      '<div data-ui="gallery.videoReview.manualPreview"></div></div>' +
      '<div data-ui="gallery.videoReview.toolbar"><button data-play-toggle data-playing="true"></button>' +
      '<span class="review-playback-clock-value">0:00.00 / 0:40.00</span></div>'
  );
  await page.evaluate(() => {
    const video = document.querySelector('video')!;
    // This checks instrumentation events. It does not simulate decoded media performance.
    Object.defineProperties(video, {
      readyState: { value: 2 },
      paused: { value: true },
      getVideoPlaybackQuality: {
        value: () => ({ totalVideoFrames: 0, droppedVideoFrames: 0, corruptedVideoFrames: 0 }),
      },
      requestVideoFrameCallback: { value: () => 1 },
      cancelVideoFrameCallback: { value: () => undefined },
    });
  });
  const transferBefore = await page.evaluateHandle(
    () => ImageBitmapRenderingContext.prototype.transferFromImageBitmap
  );
  const probe = await startQuickPreviewPerformanceProbe(page, {
    sampleId: 'publication-contract',
    labels: { pause: 'Pause', loading: 'loading', failed: 'failed', retry: 'retry' },
  });
  await page.evaluate(async () => {
    const host = document.querySelector('[data-ui="gallery.videoReview.manualPreview"]')!;
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    canvas.dataset['previewFront'] = 'true';
    host.append(canvas);
    await Promise.resolve();
    const source = document.createElement('canvas');
    source.width = 2;
    source.height = 2;
    const context = canvas.getContext('2d')!;
    context.drawImage(source, 0, 0);
    const empty = document.createElement('canvas');
    empty.width = 0;
    try {
      context.drawImage(empty, 0, 0);
    } catch {
      /* A refused draw is not a publication. */
    }
    context.drawImage(source, 0, 0);
    const back = document.createElement('canvas');
    back.width = back.height = 2;
    host.append(back);
    back.getContext('2d')!.drawImage(source, 0, 0);
    canvas.dataset['previewFront'] = 'false';
    back.dataset['previewFront'] = 'true';
    await Promise.resolve();
    context.drawImage(source, 0, 0);
    back.dataset['previewFront'] = 'false';
    canvas.dataset['previewFront'] = 'true';
    await Promise.resolve();
    const bitmapCanvas = document.createElement('canvas');
    bitmapCanvas.width = 3;
    bitmapCanvas.height = 2;
    const bitmapRenderer = bitmapCanvas.getContext('bitmaprenderer')!;
    const bitmapSource = document.createElement('canvas');
    bitmapSource.width = 3;
    bitmapSource.height = 2;
    const image = await createImageBitmap(bitmapSource);
    bitmapRenderer.transferFromImageBitmap(image);
    host.append(bitmapCanvas);
    canvas.dataset['previewFront'] = 'false';
    bitmapCanvas.dataset['previewFront'] = 'true';
    await Promise.resolve();
    bitmapRenderer.transferFromImageBitmap(await createImageBitmap(bitmapSource));
    try {
      bitmapRenderer.transferFromImageBitmap(image);
    } catch {
      // The consumed image cannot be transferred again.
    }
    bitmapRenderer.transferFromImageBitmap(null);
    const hidden = document.createElement('canvas');
    host.append(hidden);
    hidden.getContext('bitmaprenderer')!.transferFromImageBitmap(await createImageBitmap(source));
    const announced = document.createElement('canvas');
    announced.width = 4;
    announced.height = 2;
    const announcedSource = new OffscreenCanvas(4, 2);
    announcedSource.getContext('2d')!.fillRect(0, 0, 4, 2);
    const nextImage = announcedSource.transferToImageBitmap();
    bitmapCanvas.dataset['previewFront'] = 'false';
    announced.dataset['previewFront'] = 'true';
    host.append(announced);
    announced.getContext('bitmaprenderer')!.transferFromImageBitmap(nextImage);
    document.querySelector('.review-playback-clock-value')!.textContent = '0:01.25 / 0:40.00';
    await Promise.resolve();
  });
  const metrics = await probe.end();
  expect(metrics).toMatchObject({ playing: true, paused: true, mediaEnd: 0, playbackEnd: 1.25 });
  expect(metrics.measurementIdentity.valid).toBe(true);
  expect(metrics.composedPublication.samples.map(({ width, height }) => [width, height])).toEqual([
    [2, 2],
    [2, 2],
    [2, 2],
    [3, 2],
    [3, 2],
    [4, 2],
  ]);
  expect(
    await transferBefore.evaluate(
      (original) => ImageBitmapRenderingContext.prototype.transferFromImageBitmap === original
    )
  ).toBe(true);
  await transferBefore.dispose();
});
