import { exportVideoProjectSubtitles } from '../project/text/subtitle-export';
import { createReviewPrivacy } from './annotation-effects/shape';
import { createReviewAnnotationTextClip } from './annotation-effects/text-animation';
import { createVideoProjectAsset } from '../project/factories/creation';
import { createBookendImagePresentation } from '../project/scene/bookend-media';
import { createNeutralPresentationSettings } from './advanced/presentation';
import { planReviewPresentationSequence, presentationMainHoldTime } from './presentation-sequence';
import { VIDEO_PROJECT_ATTACHMENT_GEOMETRY } from '../project/types/export';
import { resolveVideoCompositionFrame } from '../composition/timeline/frame';
import { resolveProjectRenderScope } from '../project/export/render-scope';
import { createScopeSettings } from '../project/export/render-scope.test-support';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { resolveEffectOwner } from '../project/effect-instance/owner';
import { isExportReadyVideoProject, parseHydratableVideoProject } from '../project/validation/root';
import { calculateProjectDuration, syncProjectDuration } from '../project/timeline/basics';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { sha256 as hashSha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { readReviewAnnotationEffectDocument } from './annotation-effects/validation';
import { planReviewProjectConversion } from './project-conversion';
import { fixture } from './project-conversion.test-support';
import { resolveEffectRuntimeFramePlans } from '../composition/effect-runtime/frame/plan';
import {
  sampleReviewAnnotationEffect,
  projectReviewAnnotationEffect,
} from './annotation-effects/timing';
import { buildReviewTimeMap } from './timeline';
import { hydrateVideoProject } from '../project/hydration';

const titleSource = readFileSync(
  'apps/extension/public/video-effects/animations/title.sniptale-animation.json',
  'utf8'
);

// Keep the title's animated backplate, dimensions and phase clock without decoding its fonts
// on every conversion and reopen in the timing matrix.
function createClockSource() {
  const title = readReviewAnnotationEffectDocument(titleSource)!;
  const { animation } = title;
  const slots = animation['slots'];
  if (!isRecord(slots)) throw new Error('Missing title slots');
  const text = new Set(['title', 'subtitle', 'textColor']);
  return JSON.stringify({
    ...title,
    id: 'annotation-clock',
    resources: [],
    controls: title.controls.filter(({ id }) => !text.has(id)),
    bindings: title.bindings.filter(({ slot }) => !text.has(slot)),
    animation: {
      ...animation,
      fonts: undefined,
      layers: animation.layers.filter((layer) => isRecord(layer) && layer['ty'] !== 5),
      slots: Object.fromEntries(Object.entries(slots).filter(([id]) => !text.has(id))),
    },
  });
}

const clockSource = createClockSource();

async function annotationsFixture(source = titleSource) {
  const input = fixture();
  const document = readReviewAnnotationEffectDocument(source)!;
  const bytes = new TextEncoder().encode(source);
  const sha256 = bytesToHex(hashSha256(bytes));
  const snapshot = {
    id: `effect:${sha256}`,
    sha256,
    source,
    documentId: document.id,
    schemaVersion: 'sniptale.animation.v1' as const,
    kind: 'standalone' as const,
    retainedByteLength: bytes.byteLength,
    assets: [],
  };
  input.document.edits.push({
    id: 'speed',
    kind: 'speed',
    start: 4,
    end: 6,
    requestedStart: 4,
    requestedEnd: 6,
    rate: 2,
    audio: 'speed',
  });
  input.document.advancedContent.annotationEffects = {
    enabled: true,
    instances: ['content', 'viewport'].map((attachment, order) => ({
      id: attachment,
      snapshotId: snapshot.id,
      attachment: attachment === 'content' ? ('content' as const) : ('viewport' as const),
      enabled: true,
      start: 1,
      end: 7,
      transform: { x: 0.2, y: 0.3, width: 0.5, height: 0.2, rotation: 0.25 },
      controls: {},
      order,
    })),
  };
  return { ...input, annotationSnapshots: [snapshot] };
}

it('refuses conversion when the native project cannot protect the recording', async () => {
  const input = await annotationsFixture(clockSource);
  input.document.advancedContent.annotationEffects!.shapeClips = [
    createReviewPrivacy(1, 2, 2, 'blur'),
  ];
  expect(planReviewProjectConversion(input).status).toBe('blocked');
});

it('converts both annotation planes with Gallery phase through cuts speed and reopen', async () => {
  const input = await annotationsFixture();
  const before = structuredClone(input);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const project = hydrateVideoProject(result.project);
  const hosts = project.clips.filter((clip) => clip.type === 'EFFECT');
  expect(hosts).toHaveLength(2);
  expect(hosts.filter((clip) => clip.attachment?.kind === 'source')).toHaveLength(1);
  expect(hosts.filter((clip) => clip.attachment?.kind === 'viewport')).toHaveLength(1);
  expect(project.effectSnapshots).toHaveLength(1);
  const annotation = input.document.advancedContent.annotationEffects!.instances[0]!;
  const document = readReviewAnnotationEffectDocument(input.annotationSnapshots[0]!.source)!;
  const projection = projectReviewAnnotationEffect(
    annotation,
    buildReviewTimeMap(input.source.duration, input.document.edits)
  );
  for (const time of [1.019, 2.9, 3.25, 4.01, 4.9]) {
    const expected = sampleReviewAnnotationEffect(
      projection,
      (document.animation.op - document.animation.ip) / document.animation.fr,
      time
    )!;
    const plans = resolveEffectRuntimeFramePlans(project, time);
    expect(plans).toHaveLength(2);
    for (const plan of plans) {
      expect(plan.time).toBeCloseTo(expected.time, 7);
      expect(plan.progress).toBeCloseTo(expected.progress, 7);
    }
  }
  expect(input).toEqual(before);
});

it('preserves intrinsic clock and end-frame hold for annotations longer than the document after reopen', async () => {
  const input = await annotationsFixture(clockSource);
  input.document.edits = [input.document.edits[0]!];
  for (const annotation of input.document.advancedContent.annotationEffects!.instances) {
    annotation.start = 0;
    annotation.end = 7.5;
  }
  const before = structuredClone(input);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
  expect(isExportReadyVideoProject(project)).toBe(true);
  const annotation = input.document.advancedContent.annotationEffects!.instances[0]!;
  const document = readReviewAnnotationEffectDocument(input.annotationSnapshots[0]!.source)!;
  const documentDuration = (document.animation.op - document.animation.ip) / document.animation.fr;
  const projection = projectReviewAnnotationEffect(
    annotation,
    buildReviewTimeMap(input.source.duration, input.document.edits)
  );
  expect(projection.duration).toBeGreaterThan(documentDuration);
  for (const time of [1.5, 4.5, 5.0, 5.75, 6.4]) {
    const expected = sampleReviewAnnotationEffect(projection, documentDuration, time)!;
    const plans = resolveEffectRuntimeFramePlans(project, time);
    expect(plans).toHaveLength(2);
    for (const plan of plans) {
      expect(plan.time).toBeCloseTo(expected.time, 7);
      expect(plan.progress).toBeCloseTo(expected.progress, 7);
    }
  }
  expect(resolveEffectRuntimeFramePlans(project, 6.5)).toEqual([]);
  expect(input).toEqual(before);
});

it('refuses unavailable snapshots and retains wholly cut authored intervals without mutating the source', async () => {
  const input = await annotationsFixture(clockSource);
  expect(planReviewProjectConversion({ ...input, annotationSnapshots: [] }).status).toBe('blocked');
  input.document.advancedContent.annotationEffects!.instances[0]!.start = 3;
  input.document.advancedContent.annotationEffects!.instances[0]!.end = 4;
  const before = structuredClone(input);
  expect(planReviewProjectConversion(input).status).toBe('prepared');
  expect(input).toEqual(before);
});

it('retains disabled annotations and a hidden lane without making their renderer active', async () => {
  const input = await annotationsFixture(clockSource);
  input.document.advancedContent.annotationEffects!.enabled = false;
  input.ui.tracks.annotationEffects = false;
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  expect(result.project.effectInstances).toHaveLength(2);
  expect(result.project.effectInstances!.every((entry) => entry.enabled)).toBe(true);
  expect(resolveEffectRuntimeFramePlans(result.project, 2)).toEqual([]);
  expect(
    result.project.tracks
      .filter((entry) => entry.id.includes(':annotation:'))
      .every((entry) => !entry.visible)
  ).toBe(true);
});

it('keeps ordinary Native effect clips as duration owners even on hidden tracks', async () => {
  const input = await annotationsFixture(clockSource);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const host = result.project.clips.find((clip) => clip.type === 'EFFECT')!;
  const project = {
    ...result.project,
    tracks: result.project.tracks.map((track) =>
      track.id === host.trackId ? { ...track, visible: false } : track
    ),
    clips: result.project.clips.map((clip) =>
      clip.id === host.id ? { ...clip, startTime: 20, duration: 6 } : clip
    ),
  };
  expect(calculateProjectDuration(project)).toBe(26);
});

it('retains wholly cut annotations without extending the montage after reopen', async () => {
  const input = await annotationsFixture();
  input.document.edits = [
    { id: 'all-annotation', kind: 'cut', start: 1, end: 7, requestedStart: 1, requestedEnd: 7 },
  ];
  const before = structuredClone(input);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const reopened = syncProjectDuration(hydrateVideoProject(result.project));
  expect(reopened.duration).toBe(2);
  expect(reopened.clips.filter((clip) => clip.type === 'EFFECT')).toHaveLength(2);
  for (const clip of reopened.clips.filter((clip) => clip.type === 'EFFECT')) {
    expect(clip).toMatchObject({
      sourceRange: {
        assetId: result.timeline.videoClips[0]!.assetId,
        sourceInstanceId: result.timeline.sourceInstanceId,
        start: 1,
        end: 7,
        dormant: true,
      },
    });
  }
  expect(reopened.effectSnapshots).toHaveLength(1);
  const firstHost = reopened.clips.find((clip) => clip.type === 'EFFECT')!;
  expect(
    resolveEffectOwner(reopened, { kind: 'track', trackId: firstHost.trackId })!.duration
  ).toBe(0);
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  expect(reopened.effectInstances!.every((instance) => instance.enabled)).toBe(true);
  for (const time of [0, 0.5, 1, 1.9])
    expect(resolveEffectRuntimeFramePlans(reopened, time)).toEqual([]);
  const legacySource = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/title.sniptale-effect.json',
    'utf8'
  );
  const legacyHash = bytesToHex(hashSha256(new TextEncoder().encode(legacySource)));
  const unsupported = {
    ...reopened,
    effectSnapshots: [
      ...reopened.effectSnapshots!,
      {
        id: `effect:${legacyHash}`,
        sha256: legacyHash,
        source: legacySource,
        documentId: 'sniptale-title',
        schemaVersion: 'sniptale.effect.v1',
        kind: 'standalone',
        assets: [],
        retainedByteLength: new TextEncoder().encode(legacySource).byteLength,
      },
    ],
  };
  const retainedUnsupported = structuredClone(unsupported);
  expect(parseHydratableVideoProject(unsupported)).toBeNull();
  expect(unsupported).toEqual(retainedUnsupported);
  expect(input).toEqual(before);
});

it('exports selected source annotations with exact geometry and no unselected media', async () => {
  const input = await annotationsFixture();
  input.document.advancedContent.canvas = {
    width: 640,
    height: 360,
    crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
  };
  input.document.advancedContent.windowHeader = {
    ...DEFAULT_WINDOW_HEADER,
    title: 'Selected annotation source',
  };
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const project = hydrateVideoProject(result.project);
  expect(isExportReadyVideoProject(project)).toBe(true);
  const original = structuredClone(project);
  const host = project.clips.find(
    (clip) => clip.type === 'EFFECT' && clip.attachment?.kind === 'source'
  )!;
  const scoped = resolveProjectRenderScope(
    project,
    createScopeSettings({
      scope: 'selected-clip',
      selectedClipIds: [host.id],
      width: project.width,
      height: project.height,
    })
  );
  expect(scoped.clips.map((clip) => clip.id)).toEqual([host.id]);
  expect(scoped.effectInstances?.map((instance) => instance.id)).toEqual([
    host.type === 'EFFECT' ? host.effectInstanceId : '',
  ]);
  for (const time of [1.019, 3.25, 4.9]) {
    const whole = resolveVideoCompositionFrame(project, time);
    const selected = resolveVideoCompositionFrame(scoped, time);
    const originalLayer = whole.visualLayers.find((layer) => layer.clipId === host.id);
    expect(originalLayer?.kind === 'effect' && originalLayer.sourceAttachment).toBeTruthy();
    expect(selected.visualLayers.map((layer) => layer.clipId)).toEqual([host.id]);
    const layer = selected.visualLayers[0]!;
    if (layer.kind !== 'effect' || originalLayer?.kind !== 'effect')
      throw new Error('Missing annotation layer');
    expect(layer.sourceAttachment?.mapping).toEqual(originalLayer.sourceAttachment?.mapping);
    expect(layer.sourceAttachment?.owner.clipId).toBe(originalLayer.sourceAttachment?.owner.clipId);
    expect(selected.camera).toEqual(whole.camera);
    expect(
      selected.effectRuntimePlans.map((plan) => ({ id: plan.effectInstanceId, time: plan.time }))
    ).toEqual(
      whole.effectRuntimePlans
        .filter(
          (plan) => plan.effectInstanceId === (host.type === 'EFFECT' ? host.effectInstanceId : '')
        )
        .map((plan) => ({ id: plan.effectInstanceId, time: plan.time }))
    );
  }
  expect(project).toEqual(original);
});

it('does not accept annotation geometry authority from an unknown imported JSON property', async () => {
  const result = planReviewProjectConversion(await annotationsFixture());
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const project = hydrateVideoProject(result.project);
  const imported = parseHydratableVideoProject(
    JSON.parse(
      JSON.stringify({
        ...project,
        attachmentGeometryProject: { ...project, clips: [] },
      })
    )
  );
  expect(imported).not.toBeNull();
  expect(JSON.stringify(imported)).toContain('"attachmentGeometryProject"');
  const before = resolveVideoCompositionFrame(project, 2);
  const after = resolveVideoCompositionFrame(imported!, 2);
  expect(after.visualLayers.map((layer) => layer.clipId)).toEqual(
    before.visualLayers.map((layer) => layer.clipId)
  );
  expect(after.camera).toEqual(before.camera);
  const host = project.clips.find(
    (clip) => clip.type === 'EFFECT' && clip.attachment?.kind === 'source'
  )!;
  const scoped = resolveProjectRenderScope(
    project,
    createScopeSettings({ scope: 'selected-clip', selectedClipIds: [host.id] })
  );
  expect(JSON.stringify(scoped)).not.toContain('"attachmentGeometryProject"');
  expect(structuredClone(scoped)[VIDEO_PROJECT_ATTACHMENT_GEOMETRY]).toBeUndefined();
});

it('retains dormant source annotations through bookend transfer and reopen', async () => {
  const input = await annotationsFixture(clockSource);
  input.document.edits = [
    { id: 'all-annotation', kind: 'cut', start: 1, end: 7, requestedStart: 1, requestedEnd: 7 },
  ];
  const { createNeutralPresentationSettings } = await import('./advanced/presentation');
  const { createBookendImagePresentation } = await import('../project/scene/bookend-media');
  const { createVideoProjectAsset } = await import('../project/factories/creation');
  const settings = createNeutralPresentationSettings();
  settings.intro = {
    mode: 'image',
    image: {
      ...createBookendImagePresentation(),
      assetId: 'project-asset:card',
      width: 32,
      height: 16,
      duration: 1,
    },
  };
  input.document.advancedContent.presentation = settings;
  const asset = createVideoProjectAsset(
    'Card',
    'IMAGE',
    { kind: 'project-asset', projectAssetId: 'card' },
    {
      width: 32,
      height: 16,
      duration: null,
      hasAudio: false,
      audioPeaks: null,
      size: 100,
      mimeType: 'image/png',
    }
  );
  const before = structuredClone(input);
  const result = planReviewProjectConversion({
    ...input,
    bookendAssets: [{ reviewAssetId: 'project-asset:card', asset }],
  });
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const reopened = syncProjectDuration(
    hydrateVideoProject(JSON.parse(JSON.stringify(result.project)))
  );
  expect(reopened.duration).toBe(3);
  const hosts = reopened.clips.filter((clip) => clip.type === 'EFFECT');
  expect(hosts).toHaveLength(2);
  expect(
    hosts.every(
      (clip) =>
        clip.sourceRange?.dormant && clip.sourceRange.start === 1 && clip.sourceRange.end === 7
    )
  ).toBe(true);
  expect(reopened.effectSnapshots).toEqual(input.annotationSnapshots);
  const { planReviewProjectPresentation } = await import('./project-presentation');
  const activeOverhang = {
    ...reopened,
    clips: reopened.clips.map((clip) => {
      if (clip.type !== 'EFFECT') return clip;
      const { sourceRange: _sourceRange, ...active } = clip;
      return active;
    }),
  };
  expect(isExportReadyVideoProject(activeOverhang)).toBe(true);
  expect(
    planReviewProjectPresentation({
      project: activeOverhang,
      settings,
      applied: true,
      resources: [{ reviewAssetId: 'project-asset:card', asset }],
    })
  ).toEqual({ status: 'blocked', field: 'presentation-overlays' });
  expect(resolveEffectRuntimeFramePlans(reopened, 0.5)).toEqual([]);
  expect(resolveEffectRuntimeFramePlans(reopened, 1.5)).toEqual([]);
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  expect(input).toEqual(before);
});

it.each([3.87, 3.86])(
  'retains both full-length Lottie clocks after main fitting and reopen with cut end %s',
  async (cutEnd) => {
    const input = await annotationsFixture(clockSource);
    input.document.edits[0]!.end = cutEnd;
    input.document.edits[0]!.requestedEnd = cutEnd;
    for (const annotation of input.document.advancedContent.annotationEffects!.instances)
      annotation.end = input.source.duration;
    const animated = createReviewAnnotationTextClip('last', 'Last', 0, 8, 2);
    animated.visualAnchor = [{ start: 0, end: 8, offset: 0, rate: 1 }];
    animated.exit.preset = 'fade';
    input.document.advancedContent.annotationEffects!.textClips = [animated];
    const baseline = planReviewProjectConversion(input);
    if (baseline.status !== 'prepared') throw new Error(JSON.stringify(baseline));
    const settings = createNeutralPresentationSettings();
    settings.outro = {
      mode: 'image',
      image: {
        ...createBookendImagePresentation(),
        assetId: 'project-asset:tail-card',
        width: 32,
        height: 16,
        duration: 0.14,
      },
    };
    input.document.advancedContent.presentation = settings;
    const asset = createVideoProjectAsset(
      'Tail card',
      'IMAGE',
      { kind: 'project-asset', projectAssetId: 'tail-card' },
      {
        width: 32,
        height: 16,
        duration: null,
        hasAudio: false,
        audioPeaks: null,
        size: 100,
        mimeType: 'image/png',
      }
    );
    const result = planReviewProjectConversion({
      ...input,
      bookendAssets: [{ reviewAssetId: 'project-asset:tail-card', asset }],
    });
    expect(result.status).toBe('prepared');
    if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
    const sequence = planReviewPresentationSequence({
      settings,
      mainDuration: baseline.project.duration,
      fragmentOffset: 0,
      includeBookends: true,
      rate: { numerator: 30, denominator: 1 },
    });
    if (!sequence.ok) throw new Error('Missing sequence');
    const main = sequence.plan.segments.find(({ name }) => name === 'main')!;
    const hold = presentationMainHoldTime(sequence.plan);
    const project = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
    expect(isExportReadyVideoProject(project)).toBe(true);
    const mainEnd = main.endTick / 30;
    const expanding = mainEnd > baseline.project.duration;
    for (const time of [hold, mainEnd - 0.001, mainEnd - 0.000001]) {
      const expected = resolveEffectRuntimeFramePlans(
        baseline.project,
        expanding ? Math.min(time, hold) : time
      );
      expect(expected).toHaveLength(2);
      const titleTime = (value: typeof project, t: number) =>
        resolveVideoCompositionFrame(value, t).visualLayers.flatMap((layer) =>
          layer.kind === 'text' && layer.clip.titleSample ? [layer.clip.titleSample.time] : []
        );
      const before = titleTime(baseline.project, expanding ? Math.min(time, hold) : time);
      expect(before).toHaveLength(1);
      expect(titleTime(project, time)[0]).toBeCloseTo(before[0]!, 7);
      const plans = resolveEffectRuntimeFramePlans(project, time);
      expect(plans).toHaveLength(2);
      for (const [i, plan] of plans.entries()) {
        expect(plan.time).toBeCloseTo(expected[i]!.time, 7);
        expect(plan.progress).toBeCloseTo(expected[i]!.progress, 7);
      }
    }
    expect(project.effectSnapshots).toEqual(baseline.project.effectSnapshots);
    expect(project.effectInstances).toEqual(baseline.project.effectInstances);
    for (const original of baseline.project.clips.filter((clip) => clip.type === 'EFFECT')) {
      const clip = project.clips.find(({ id }) => id === original.id)!;
      expect(clip.type === 'EFFECT' && clip.sourceRange).toEqual(original.sourceRange);
    }
  }
);

it.each([
  ['appears', 3.87],
  ['disappears', 3.87],
  ['appears', 3.86],
  ['disappears', 3.86],
] as const)(
  'retains source-bound annotations that %s near the main end with cut end %s',
  async (edge, cutEnd) => {
    const input = await annotationsFixture(clockSource);
    input.document.edits[0]!.end = cutEnd;
    input.document.edits[0]!.requestedEnd = cutEnd;
    for (const annotation of input.document.advancedContent.annotationEffects!.instances) {
      annotation.start = edge === 'appears' ? 7.995 : 7.8;
      annotation.end = edge === 'appears' ? 8 : 7.995;
    }
    const baseline = planReviewProjectConversion(input);
    if (baseline.status !== 'prepared') throw new Error(JSON.stringify(baseline));
    const settings = createNeutralPresentationSettings();
    settings.outro = {
      mode: 'image',
      image: {
        ...createBookendImagePresentation(),
        assetId: 'project-asset:late-card',
        width: 32,
        height: 16,
        duration: 0.14,
      },
    };
    input.document.advancedContent.presentation = settings;
    const asset = createVideoProjectAsset(
      'Late card',
      'IMAGE',
      { kind: 'project-asset', projectAssetId: 'late-card' },
      {
        width: 32,
        height: 16,
        duration: null,
        hasAudio: false,
        audioPeaks: null,
        size: 100,
        mimeType: 'image/png',
      }
    );
    const before = structuredClone(input);
    const result = planReviewProjectConversion({
      ...input,
      bookendAssets: [{ reviewAssetId: 'project-asset:late-card', asset }],
    });
    expect(result.status).toBe('prepared');
    if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
    const sequence = planReviewPresentationSequence({
      settings,
      mainDuration: baseline.project.duration,
      fragmentOffset: 0,
      includeBookends: true,
      rate: { numerator: 30, denominator: 1 },
    });
    if (!sequence.ok) throw new Error('Missing late annotation sequence');
    const main = sequence.plan.segments.find(({ name }) => name === 'main')!;
    const end = main.endTick / 30;
    const hold = presentationMainHoldTime(sequence.plan);
    const project = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
    expect(isExportReadyVideoProject(project)).toBe(true);
    expect(calculateProjectDuration(project)).toBeCloseTo(project.duration, 12);
    expect(project.effectSnapshots).toEqual(baseline.project.effectSnapshots);
    expect(project.effectInstances).toEqual(baseline.project.effectInstances);
    const time = end - 0.000001;
    if (edge === 'appears') {
      for (const original of hydrateVideoProject(baseline.project).clips.filter(
        (clip) => clip.type === 'EFFECT'
      )) {
        expect(project.clips.find(({ id }) => id === original.id)).toEqual({
          ...original,
          sourceRange: { ...original.sourceRange, dormant: true },
        });
      }
      expect(resolveEffectRuntimeFramePlans(project, time)).toEqual([]);
      expect(resolveEffectRuntimeFramePlans(project, end + 0.001)).toEqual([]);
    } else {
      const expected = resolveEffectRuntimeFramePlans(
        baseline.project,
        end > baseline.project.duration ? hold : time
      );
      const actual = resolveEffectRuntimeFramePlans(project, time);
      expect(expected).toHaveLength(2);
      expect(actual).toHaveLength(2);
      for (const [i, plan] of actual.entries()) expect(plan.time).toBeCloseTo(expected[i]!.time, 7);
      expect(resolveEffectRuntimeFramePlans(project, end + 0.001)).toEqual([]);
      for (const original of hydrateVideoProject(baseline.project).clips.filter(
        (clip) => clip.type === 'EFFECT'
      )) {
        const clip = project.clips.find(({ id }) => id === original.id)!;
        expect(clip.type === 'EFFECT' && clip.sourceRange).toEqual(original.sourceRange);
      }
    }
    expect(input).toEqual(before);
  }
);

it('preserves intrinsic clock across anchored cuts, speed overrun, held tail, and reopen', async () => {
  const input = await annotationsFixture(clockSource);
  input.document.edits = [
    { id: 'cut', kind: 'cut', start: 2, end: 3, requestedStart: 2, requestedEnd: 3 },
    {
      id: 'speed',
      kind: 'speed',
      start: 4,
      end: 6,
      requestedStart: 4,
      requestedEnd: 6,
      rate: 2,
      audio: 'speed',
    },
  ];
  const visualAnchor = [
    { start: 0, end: 2, offset: 0, rate: 1 },
    { start: 3, end: 6, offset: 2.5, rate: 1 },
    { start: 6, end: 8, offset: 5.5, rate: 1 },
  ];
  for (const annotation of input.document.advancedContent.annotationEffects!.instances) {
    annotation.start = 0;
    annotation.end = 7.5;
    annotation.timeDomain = 'result';
    annotation.visualAnchor = structuredClone(visualAnchor);
  }
  const before = structuredClone(input);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const reopened = syncProjectDuration(
    hydrateVideoProject(JSON.parse(JSON.stringify(result.project)))
  );
  expect(reopened.version).toBeGreaterThanOrEqual(43);
  expect(reopened.clips.filter((c) => c.type === 'EFFECT')).toHaveLength(2);
  expect(reopened.effectInstances).toHaveLength(2);
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  const annotation = input.document.advancedContent.annotationEffects!.instances[0]!;
  const document = readReviewAnnotationEffectDocument(input.annotationSnapshots[0]!.source)!;
  const documentDuration = (document.animation.op - document.animation.ip) / document.animation.fr;
  const projection = projectReviewAnnotationEffect(
    annotation,
    buildReviewTimeMap(input.source.duration, input.document.edits)
  );
  for (const time of [0.5, 2.5, 3.25, 3.75, 3.9, 4.5, 5.5]) {
    const expected = sampleReviewAnnotationEffect(projection, documentDuration, time)!;
    const plans = resolveEffectRuntimeFramePlans(reopened, time);
    expect(plans).toHaveLength(2);
    for (const plan of plans) {
      expect(plan.time).toBeCloseTo(expected.time, 7);
      expect(plan.progress).toBeCloseTo(expected.progress, 7);
    }
  }
  expect(resolveEffectRuntimeFramePlans(reopened, 6)).toEqual([]);
  expect(input).toEqual(before);
});

it('converts phase tempo with piecewise clock, end-hold, and reopen parity', async () => {
  const timingModule = (await import('./annotation-effects/timing')) as Record<string, unknown>;
  const resolvePhaseTiming = timingModule['resolveReviewAnnotationPhaseTiming'] as
    | ((
        document: NonNullable<ReturnType<typeof readReviewAnnotationEffectDocument>>,
        tempo: { enter?: number; hold?: number; exit?: number } | undefined,
        sourceDigest?: string
      ) =>
        | {
            enterEnd: number;
            exitStart: number;
            tempo?: { enter?: number; hold?: number; exit?: number };
          }
        | undefined)
    | undefined;
  const sampleWithPhase = sampleReviewAnnotationEffect as (
    projection: ReturnType<typeof projectReviewAnnotationEffect>,
    documentDuration: number,
    globalResultTime: number,
    phaseTiming?: {
      enterEnd: number;
      exitStart: number;
      tempo?: { enter?: number; hold?: number; exit?: number };
    }
  ) => ReturnType<typeof sampleReviewAnnotationEffect>;
  expect(typeof resolvePhaseTiming).toBe('function');

  const input = await annotationsFixture();
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 1,
      frameTime: 2,
      frameDuration: 0.04,
    },
    { id: 'cut', kind: 'cut', start: 3, end: 4, requestedStart: 3, requestedEnd: 4 },
    {
      id: 'speed',
      kind: 'speed',
      start: 4,
      end: 6,
      requestedStart: 4,
      requestedEnd: 6,
      rate: 2,
      audio: 'speed',
    },
  ];
  const tempo = { enter: 2, hold: 2, exit: 4 };
  for (const annotation of input.document.advancedContent.annotationEffects!.instances) {
    annotation.start = 0.5;
    annotation.end = 7.5;
    (annotation as { phaseTempo?: typeof tempo }).phaseTempo = { ...tempo };
  }
  const before = structuredClone(input);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const reopened = syncProjectDuration(
    hydrateVideoProject(JSON.parse(JSON.stringify(result.project)))
  );
  expect(reopened.clips.filter((c) => c.type === 'EFFECT')).toHaveLength(2);
  expect(reopened.effectInstances).toHaveLength(2);
  expect(isExportReadyVideoProject(reopened)).toBe(true);

  const invalid = structuredClone(reopened);
  invalid.effectInstances![0]!.phaseTempo = { enter: -1 };
  expect(parseHydratableVideoProject(invalid)).toBeNull();
  const badClock = structuredClone(reopened);
  badClock.clips.find((c) => c.type === 'EFFECT')!.animationClock!.slices[0]!.rate = -1;
  expect(parseHydratableVideoProject(badClock)).toBeNull();
  expect(parseHydratableVideoProject({ ...reopened, version: 60 })).toBeNull();
  const annotation = input.document.advancedContent.annotationEffects!.instances[0]!;
  const snapshot = input.annotationSnapshots[0]!;
  const document = readReviewAnnotationEffectDocument(snapshot.source)!;
  const documentDuration = (document.animation.op - document.animation.ip) / document.animation.fr;
  const phaseTiming = resolvePhaseTiming!(document, tempo, snapshot.sha256);
  expect(phaseTiming).toBeDefined();
  const segments = buildReviewTimeMap(input.source.duration, input.document.edits);
  const projection = projectReviewAnnotationEffect(annotation, segments);
  const clipEnd = projection.slices.at(-1)!.end;

  for (const time of [0.6, 1.5, 2.5, 3.6, 4.2, 5.2, clipEnd - 0.05]) {
    const expected = sampleWithPhase(projection, documentDuration, time, phaseTiming)!;
    expect(expected, `t=${time}`).not.toBeNull();
    const plans = resolveEffectRuntimeFramePlans(reopened, time);
    expect(plans, `t=${time}`).toHaveLength(2);
    for (const plan of plans) {
      expect(plan.time).toBeCloseTo(expected.time, 7);
      expect(plan.progress).toBeCloseTo(expected.progress, 7);
    }
  }
  // No clip stretch: past the authored clip end, no Native frame plans are active.
  expect(resolveEffectRuntimeFramePlans(reopened, clipEnd)).toEqual([]);
  expect(input).toEqual(before);
});

it('preserves legacy bundled phase tempo in Native and refuses custom templates', async () => {
  const timingModule = (await import('./annotation-effects/timing')) as Record<string, unknown>;
  const resolvePhaseTiming = timingModule['resolveReviewAnnotationPhaseTiming'] as
    | ((
        document: NonNullable<ReturnType<typeof readReviewAnnotationEffectDocument>>,
        tempo: { enter?: number; hold?: number; exit?: number } | undefined,
        sourceDigest?: string
      ) =>
        | {
            enterEnd: number;
            exitStart: number;
            tempo?: { enter?: number; hold?: number; exit?: number };
          }
        | undefined)
    | undefined;
  const sampleWithPhase = sampleReviewAnnotationEffect as (
    projection: ReturnType<typeof projectReviewAnnotationEffect>,
    documentDuration: number,
    globalResultTime: number,
    phaseTiming?: {
      enterEnd: number;
      exitStart: number;
      tempo?: { enter?: number; hold?: number; exit?: number };
    }
  ) => ReturnType<typeof sampleReviewAnnotationEffect>;
  expect(typeof resolvePhaseTiming).toBe('function');

  // Legacy bundled snapshot (exact old immutable bytes without phases) converts and matches Gallery.
  const legacyInput = await annotationsFixture();
  const baseSource = legacyInput.annotationSnapshots[0]!.source;
  const baseDoc = readReviewAnnotationEffectDocument(baseSource)!;
  const legacySource = baseSource.replace(
    /\n {2}"phases": \{\n {4}"enterEnd": \d+,\n {4}"exitStart": \d+\n {2}\},/u,
    ''
  );
  expect(legacySource).not.toBe(baseSource);
  const legacySha = bytesToHex(hashSha256(new TextEncoder().encode(legacySource)));
  expect(legacySha).toBe('b36c7f557c72d4d2329f85b86a91ce0d959a1432476a0f64b20377104636e3d5');
  const legacySnapshot = {
    ...legacyInput.annotationSnapshots[0]!,
    id: `effect:${legacySha}`,
    sha256: legacySha,
    source: legacySource,
    retainedByteLength: new TextEncoder().encode(legacySource).byteLength,
  };
  legacyInput.annotationSnapshots = [legacySnapshot];
  for (const annotation of legacyInput.document.advancedContent.annotationEffects!.instances) {
    annotation.snapshotId = legacySnapshot.id;
    (annotation as { phaseTempo?: { enter: number } }).phaseTempo = { enter: 2 };
  }
  const legacyResult = planReviewProjectConversion(legacyInput);
  expect(legacyResult.status).toBe('prepared');
  if (legacyResult.status !== 'prepared') return;
  const legacyProject = hydrateVideoProject(JSON.parse(JSON.stringify(legacyResult.project)));
  const legacyDoc = readReviewAnnotationEffectDocument(legacySource)!;
  const documentDuration =
    (legacyDoc.animation.op - legacyDoc.animation.ip) / legacyDoc.animation.fr;
  const legacyTiming = resolvePhaseTiming!(legacyDoc, { enter: 2 }, legacySha);
  const legacyProjection = projectReviewAnnotationEffect(
    legacyInput.document.advancedContent.annotationEffects!.instances[0]!,
    buildReviewTimeMap(legacyInput.source.duration, legacyInput.document.edits)
  );
  const expected = sampleWithPhase(legacyProjection, documentDuration, 1.25, legacyTiming)!;
  const plans = resolveEffectRuntimeFramePlans(legacyProject, 1.25);
  expect(plans).toHaveLength(2);
  for (const plan of plans) {
    expect(plan.time).toBeCloseTo(expected.time, 7);
    expect(plan.progress).toBeCloseTo(expected.progress, 7);
  }

  // Same header/layers with modified keyframes refuses phaseTempo.
  const modifiedKeyframesSource = legacySource.replace('"t": 6,', '"t": 20,');
  expect(modifiedKeyframesSource).not.toBe(legacySource);
  const modifiedKeyframesInput = await annotationsFixture();
  const modifiedKeyframesSha = bytesToHex(
    hashSha256(new TextEncoder().encode(modifiedKeyframesSource))
  );
  const modifiedKeyframesSnapshot = {
    ...modifiedKeyframesInput.annotationSnapshots[0]!,
    id: `effect:${modifiedKeyframesSha}`,
    sha256: modifiedKeyframesSha,
    source: modifiedKeyframesSource,
    retainedByteLength: new TextEncoder().encode(modifiedKeyframesSource).byteLength,
  };
  modifiedKeyframesInput.annotationSnapshots = [modifiedKeyframesSnapshot];
  for (const annotation of modifiedKeyframesInput.document.advancedContent.annotationEffects!
    .instances) {
    annotation.snapshotId = modifiedKeyframesSnapshot.id;
    (annotation as { phaseTempo?: { enter: number } }).phaseTempo = { enter: 2 };
  }
  expect(planReviewProjectConversion(modifiedKeyframesInput).status).toBe('blocked');

  // Unsupported custom template reusing bundled template id with modified op refuses phaseTempo.
  const customInput = await annotationsFixture();
  const customObj = JSON.parse(legacySource) as Record<string, unknown>;
  const customAnim = structuredClone(baseDoc.animation);
  customAnim.op = 120;
  customObj['animation'] = customAnim;
  const customSource = JSON.stringify(customObj);
  const customSha = bytesToHex(hashSha256(new TextEncoder().encode(customSource)));
  const customSnapshot = {
    ...customInput.annotationSnapshots[0]!,
    id: `effect:${customSha}`,
    sha256: customSha,
    source: customSource,
    retainedByteLength: new TextEncoder().encode(customSource).byteLength,
  };
  customInput.annotationSnapshots = [customSnapshot];
  for (const annotation of customInput.document.advancedContent.annotationEffects!.instances) {
    annotation.snapshotId = customSnapshot.id;
    (annotation as { phaseTempo?: { enter: number } }).phaseTempo = { enter: 2 };
  }
  expect(planReviewProjectConversion(customInput).status).toBe('blocked');
});

it('interleaves two editable titles and an immutable package in authored order after reopen', async () => {
  const input = await annotationsFixture();
  const lane = input.document.advancedContent.annotationEffects!;
  lane.instances = [{ ...lane.instances[1]!, order: 1 }];
  const bottom = createReviewAnnotationTextClip('bottom', 'Bottom', 1, 5, 0);
  const top = createReviewAnnotationTextClip('top', 'Top', 1, 5, 2);
  top.attachment = 'content';
  top.entrance.preset = 'fade';
  lane.textClips = [bottom, top];
  const before = structuredClone(input);
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  const tracks = new Map(project.tracks.map((track) => [track.id, track.order]));
  const clips = project.clips
    .filter((clip) => clip.type === 'TEXT' || clip.type === 'EFFECT')
    .sort((a, b) => tracks.get(b.trackId)! - tracks.get(a.trackId)!);
  expect(clips).toMatchObject([
    { type: 'TEXT', text: 'Bottom', attachment: { kind: 'viewport' } },
    { type: 'EFFECT' },
    {
      type: 'TEXT',
      text: 'Top',
      attachment: { kind: 'source' },
      title: { entrance: { preset: 'fade' } },
    },
  ]);
  const frame = resolveVideoCompositionFrame(project, 2);
  const stack = frame.visualLayers.filter((layer) =>
    clips.some((clip) => clip.id === layer.clipId)
  );
  expect(stack.map((layer) => layer.clipId)).toEqual(clips.map((clip) => clip.id));
  expect(stack[0]).toMatchObject({
    kind: 'text',
    clip: { titleSample: { time: 1, document: { text: 'Bottom', attachment: 'viewport' } } },
  });
  expect(stack[2]).toMatchObject({
    kind: 'text',
    clip: { titleSample: { time: 1, document: { text: 'Top', attachment: 'content' } } },
    sourceAttachment: { owner: { kind: 'video' } },
  });
  expect(
    resolveVideoCompositionFrame(project, 5).visualLayers.some(
      (layer) => layer.kind === 'text' && layer.clip.titleSample
    )
  ).toBe(false);
  for (const format of ['srt', 'vtt'] as const) {
    const exported = exportVideoProjectSubtitles(project, { format });
    if (!exported.ok) throw new Error(exported.reason);
    expect(exported.text).toContain('Text');
    expect(exported.text).not.toMatch(/Bottom|Top/);
  }
  expect(project.effectSnapshots).toHaveLength(1);
  expect(isExportReadyVideoProject(project)).toBe(true);
  expect(parseHydratableVideoProject({ ...project, version: 60 })).toBeNull();
  const corrupted = structuredClone(project);
  const title = corrupted.clips.find((clip) => clip.type === 'TEXT')!;
  title.title!.loop.period = -1;
  expect(parseHydratableVideoProject(corrupted)).toBeNull();
  expect(input).toEqual(before);
});
