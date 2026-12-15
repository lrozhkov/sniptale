import { motionKeyProjectTime } from '../project/motion/timing';
import { planReviewBatch } from './editing-commands';
import { motionBlurSampleBounds } from '../composition/motion/camera-interval';
import { resolveProjectCameraConflicts } from '../composition/motion/project-follow';
import { expect, it } from 'vitest';
import { createVideoProjectFromRecording } from '../project/factories/creation';
import { VideoMotionFocusMode } from '../project/types';
import { normalizeVideoProjectCursorSkin } from '../project/cursor';
import { hydrateVideoProject } from '../project/hydration';
import { isExportReadyVideoProject, isHydratableVideoProject } from '../project/validation/root';
import {
  resolveVideoCompositionCamera,
  mapCompositionPointThroughCamera,
} from '../composition/motion';
import { getFittedMediaWindowFrame } from '../composition/draw/fitted-media';
import {
  computeQuickEditSceneLayout,
  computeQuickEditWindowTransform,
  evaluateQuickEditCameraAtTime,
  resolveReviewCameraConflicts,
} from './advanced/scene';
import { deriveReviewCursorFocusPath } from './advanced/cursor-focus-path';
import { projectReviewFocus } from './focus-edits';
import { buildReviewTimeMap } from './timeline';
import { planReviewProjectConversion } from './project-conversion';
import { createQuickEditZoomRegion } from './advanced/zoom';
import { fixture } from './project-conversion.test-support';

function motionFixture(anchored = true, follow = false) {
  const input = fixture();
  input.ui.tracks.zoom = true;
  input.document.edits.push({
    id: 'speed',
    kind: 'speed',
    start: 1,
    end: 3,
    requestedStart: 1,
    requestedEnd: 3,
    rate: 2,
    audio: 'speed',
  });
  input.document.advancedContent.canvas = {
    width: 320,
    height: 360,
    crop: { x: 0.1, y: 0.1, width: 0.7, height: 0.8 },
  };
  input.document.advancedContent.background = {
    enabled: true,
    type: 'solid',
    color: '#123456ff',
    zoomBehavior: 'window',
    layout: {
      padding: 17.25,
      cornerRadius: 18,
      blur: 0,
      shadow: { intensity: 0, color: '#090a0bcc' },
    },
  };
  input.document.advancedContent.zoom = {
    enabled: true,
    regions: [
      {
        id: 'focus',
        start: 0,
        end: 7,
        ...(anchored ? { sourceAnchor: { start: 0, end: 7 } } : {}),
        transform: { scale: 2.5, centerX: 0.4, centerY: 0.65 },
        followCursor: follow,
        enter: { type: 'linear', duration: 5 },
        exit: { type: 'ease-in-out', duration: 5 },
        perspective: { enabled: false, rotateX: 18, rotateY: 23, rotateZ: 0, strength: 0.7 },
        depthOfField: {
          enabled: false,
          mode: 'depth',
          x: 0.3,
          y: 0.4,
          width: 0.2,
          softness: 0.5,
          strength: 0.8,
        },
        motionBlur: {
          enter: { enabled: false, strength: 0.7 },
          exit: { enabled: false, strength: 0.8 },
        },
      },
    ],
  };
  if (follow)
    input.seed = createVideoProjectFromRecording({
      ...input.source,
      recordingId: 'recording',
      filename: 'Follow.webm',
      hasAudio: false,
      cursorTrack: {
        captureMode: 'embedded-fallback',
        skin: normalizeVideoProjectCursorSkin(undefined),
        samples: [0, 2, 4, 8].map((time, index) => ({
          id: `point-${index}`,
          time,
          x: [0.3, 0.35, 0.65, 0.7][index]! * 640,
          y: 0.53 * 360,
          visible: true,
          observation: 'observed',
          captureSegment: 0,
          recordingPoint: { x: [0.3, 0.35, 0.65, 0.7][index]!, y: 0.53 },
        })),
      },
    });
  return input;
}

it('carries a following optical lens from Gallery into a reopened Native project', () => {
  const input = motionFixture(true, true);
  const authored = input.document.advancedContent.zoom.regions[0]!;
  authored.spotlight = {
    ...createQuickEditSpotlight(),
    effect: 'magnify',
    magnification: 2.5,
    lensOptics: 'optical',
    lensEdgeWidth: 4,
    lensShape: 'circle',
  };
  const before = structuredClone(input);
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
  const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  expect(
    reopened.motionRegions?.some(
      (region) =>
        region.spotlight?.effect === 'magnify' &&
        region.spotlight.lensOptics === 'optical' &&
        region.spotlight.lensEdgeWidth === 4 &&
        region.spotlight.lensShape === 'circle' &&
        region.focusMode === VideoMotionFocusMode.CURSOR
    )
  ).toBe(true);
  const frame = resolveVideoCompositionFrame(reopened, 2);
  expect(frame.sceneSpotlights?.some((state) => state.spotlight.effect === 'magnify')).toBe(true);
  expect(frame.sceneSpotlights?.some((state) => state.lensFocus !== undefined)).toBe(true);
  expect(input).toEqual(before);
});

it.each([
  ...[true, false].flatMap((anchor) =>
    [false, true].map((follow) => [anchor, follow, false, false, false] as const)
  ),
  [true, true, true, false, false] as const,
  [true, false, false, true, false] as const,
  [true, false, false, true, true] as const,
  [false, false, false, true, false] as const,
  [true, true, false, true, false] as const,
])(
  'converts and reopens Gallery framing with sourceAnchor=%s follow=%s cropExcursion=%s keys=%s longReveal=%s',
  (anchor, follow, cropExcursion, keyed, longReveal) => {
    const input = motionFixture(anchor, follow);
    if (keyed) {
      const region = input.document.advancedContent.zoom.regions[0]!;
      region.enter = { type: 'linear', duration: longReveal ? 5 : 0.3 };
      region.exit = { type: 'linear', duration: longReveal ? 5 : 0.3 };
      region.keys = [0, 0.2, 0.35, 0.65, 1].map((at, i) => ({
        id: 'pose' + i,
        family: 'zoom',
        at,
        ...(at === 1 ? {} : { transition: i === 1 ? ('hold' as const) : ('ease-in-out' as const) }),
        transform: { scale: 1.55 + at, centerX: 0.15 + at * 0.7, centerY: 0.8 - at * 0.6 },
      }));
    }
    if (cropExcursion)
      input.seed.cursorTrack!.samples = input.seed.cursorTrack!.samples.map((sample, index) => {
        const x = [0.02, 0.95, 0.3, 0.9][index]!;
        return { ...sample, x: x * 640, recordingPoint: { x, y: 0.53 } };
      });
    const before = structuredClone(input);
    const result = planReviewProjectConversion(input);
    if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
    expect(result.project.version).toBe(keyed ? 61 : 34);
    expect(isExportReadyVideoProject(result.project)).toBe(true);
    const project = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
    if (keyed && anchor && !longReveal)
      expect(motionBlurSampleBounds(project, 1.195, 1).end).toBeCloseTo(1.2, 7);
    const raw = input.document.advancedContent.zoom.regions[0]!;
    for (const region of project.motionRegions!) {
      expect(region.zoomInDuration).toBe(keyed && !longReveal ? 0.3 : 5);
      expect(region.zoomOutDuration).toBe(keyed && !longReveal ? 0.3 : 5);
      expect(region.perspective).toEqual(raw.perspective);
      expect(region.depthOfField).toEqual(raw.depthOfField);
      expect(region.motionBlur).toEqual(raw.motionBlur);
    }
    const scene = {
      source: input.source,
      output: { width: project.width, height: project.height },
      ...(input.document.advancedContent.canvas
        ? { canvas: input.document.advancedContent.canvas }
        : {}),
      background: input.document.advancedContent.background,
    };
    const map = buildReviewTimeMap(8, input.document.edits);
    const facts = { cursorTrack: input.seed.cursorTrack, actionEvents: [], signals: [] };
    const path = { ...deriveReviewCursorFocusPath(facts, input.source), mode: 'follow' as const };
    const gallery = projectReviewFocus([raw], map).map((region) =>
      follow
        ? {
            ...region,
            cursorFocus: {
              scene,
              path,
              observed: deriveReviewCursorFocusPath(facts, input.source, true),
              timeMap: map,
            },
          }
        : region
    );
    for (const time of [0.125, 1.25, 1.75, 2.5, 5.75]) {
      const expected = computeQuickEditWindowTransform(
        computeQuickEditSceneLayout({
          ...scene,
          camera: evaluateQuickEditCameraAtTime(gallery, time, scene),
        })
      );
      const clip = project.clips.find(
        (item) =>
          item.type === 'VIDEO' && item.startTime <= time && item.startTime + item.duration > time
      )!;
      if (clip.type !== 'VIDEO') throw new Error('Expected video');
      const window = getFittedMediaWindowFrame({
        frame: clip.transform,
        fitMode: clip.fitMode,
        sourceWidth: input.source.width,
        sourceHeight: input.source.height,
        ...(clip.sourceCrop ? { sourceCrop: clip.sourceCrop } : {}),
      });
      const actual = resolveVideoCompositionCamera({
        project,
        currentTime: time,
        actions: [],
        cursorSample: null,
      });
      const point = mapCompositionPointThroughCamera(window, actual)!;
      expect(point.x, `left at ${time}`).toBeCloseTo(expected.x, 6);
      expect(point.y, `top at ${time}`).toBeCloseTo(expected.y, 6);
      expect(actual.scale).toBeCloseTo(expected.width / window.width, 8);
    }
    expect(input).toEqual(before);
  }
);

it.each(['basic', 'advanced'] as const)(
  'retains disabled authoring without activating zoom in %s',
  (mode) => {
    const input = motionFixture();
    input.ui.mode = mode;
    if (mode === 'basic') {
      delete input.document.advancedContent.canvas;
      input.document.advancedContent.background = { enabled: false, zoomBehavior: 'window' };
    }
    input.document.advancedContent.zoom.enabled = false;
    const result = planReviewProjectConversion(input);
    if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
    expect(result.project.utilityLanes?.camera.visible).toBe(false);
    expect(result.project.motionRegions!.length).toBeGreaterThan(0);
    expect(
      resolveVideoCompositionCamera({
        project: result.project,
        currentTime: 1,
        actions: [],
        cursorSample: null,
      }).scale
    ).toBe(1);
  }
);

it('keeps a fully cut source interval editable instead of dropping it', () => {
  const input = motionFixture();
  const raw = input.document.advancedContent.zoom.regions[0]!;
  raw.sourceAnchor = { start: 3.2, end: 3.8 };
  raw.start = 3.2;
  raw.end = 3.8;
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  expect(result.project.motionRegions).toHaveLength(1);
  expect(result.project.motionRegions![0]).toMatchObject({
    duration: 0,
    sourceBinding: { sourceStart: 3.2, sourceEnd: 3.8 },
  });
  expect(
    isExportReadyVideoProject(hydrateVideoProject(JSON.parse(JSON.stringify(result.project))))
  ).toBe(true);
});

it.each(
  [true, false].flatMap((anchor) => [false, true].map((follow) => [anchor, follow] as const))
)(
  'converts linked windows across cuts and rates with sourceAnchor=%s follow=%s',
  (anchor, follow) => {
    const input = motionFixture(anchor, follow);
    const first = input.document.advancedContent.zoom.regions[0]!;
    first.start = 0;
    first.end = 1;
    if (anchor) first.sourceAnchor = { start: 0, end: 1 };
    first.enter = { type: 'linear', duration: 0.25 };
    first.exit = { type: 'ease-in-out', duration: 0.25 };
    first.linkTo = 'next';
    first.linkEasing = 'ease-in-out';
    const second = {
      ...first,
      id: 'next',
      start: anchor ? 5 : 3.5,
      end: anchor ? 7 : 5.5,
      transform: { scale: 1.5, centerX: 0.65, centerY: 0.4 },
      ...(anchor ? { sourceAnchor: { start: 5, end: 7 } } : {}),
    };
    delete second.linkTo;
    delete second.linkEasing;
    input.document.advancedContent.zoom.regions.push(second);
    const before = structuredClone(input);
    const result = planReviewProjectConversion(input);
    if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
    const project = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
    expect(isExportReadyVideoProject(project)).toBe(true);
    const raw = input.document.advancedContent.zoom.regions;
    const scene = {
      source: input.source,
      output: { width: project.width, height: project.height },
      canvas: input.document.advancedContent.canvas!,
      background: input.document.advancedContent.background,
    };
    const map = buildReviewTimeMap(8, input.document.edits);
    const facts = { cursorTrack: input.seed.cursorTrack, actionEvents: [], signals: [] };
    const path = { ...deriveReviewCursorFocusPath(facts, input.source), mode: 'follow' as const };
    const gallery = projectReviewFocus(raw, map).map((region) =>
      follow
        ? {
            ...region,
            cursorFocus: {
              scene,
              path,
              observed: deriveReviewCursorFocusPath(facts, input.source, true),
              timeMap: map,
            },
          }
        : region
    );
    for (const time of [0.125, 0.875, 1, 1.25, 1.75, 2, 2.5, 2.999, 3.25, 3.5, 4.25, 4.75]) {
      const clip = project.clips.find(
        (item) =>
          item.type === 'VIDEO' && item.startTime <= time && item.startTime + item.duration > time
      )!;
      if (clip.type !== 'VIDEO') throw new Error('Expected video');
      const window = getFittedMediaWindowFrame({
        frame: clip.transform,
        fitMode: clip.fitMode,
        sourceWidth: input.source.width,
        sourceHeight: input.source.height,
        ...(clip.sourceCrop ? { sourceCrop: clip.sourceCrop } : {}),
      });
      const actual = resolveVideoCompositionCamera({
        project,
        currentTime: time,
        actions: [],
        cursorSample: null,
      });
      const expected = computeQuickEditWindowTransform(
        computeQuickEditSceneLayout({
          ...scene,
          camera: evaluateQuickEditCameraAtTime(gallery, time, scene),
        })
      );
      const point = mapCompositionPointThroughCamera(window, actual)!;
      expect(point.x, `left at ${time}`).toBeCloseTo(expected.x, 6);
      expect(point.y, `top at ${time}`).toBeCloseTo(expected.y, 6);
      expect(actual.scale).toBeCloseTo(expected.width / window.width, 8);
    }
    if (follow) {
      const gap = {
        start: gallery.find((region) => region.id === 'focus')!.end,
        end: gallery.find((region) => region.id === 'next')!.start,
      };
      const expected = resolveReviewCameraConflicts(gallery, scene, gap)
        .filter(
          (conflict) => conflict.interval.start === gap.start && conflict.interval.end === gap.end
        )
        .map((conflict) => conflict.reason)
        .sort();
      const actual = resolveProjectCameraConflicts(project, undefined, gap)
        .filter(
          (conflict) => conflict.interval.start === gap.start && conflict.interval.end === gap.end
        )
        .map((conflict) => conflict.reason)
        .sort();
      expect(actual).toEqual(expected);
    }
    expect(
      project.motionRegions!.some((region) => region.incomingConnection?.easing === 'EASE_IN_OUT')
    ).toBe(true);
    expect(input).toEqual(before);
  }
);

it.each(
  [true, false].flatMap((anchored) =>
    (['camera', 'border', 'spotlight', 'lens'] as const).map((kind) => [anchored, kind] as const)
  )
)(
  'retains dormant sourceAnchor=%s %s without activating it after conversion and reopen',
  (anchored, kind) => {
    const input = motionFixture(anchored);
    const raw = input.document.advancedContent.zoom.regions[0]!;
    raw.dormant = true;
    if (kind === 'border') raw.border = createQuickEditBorder();
    if (kind === 'spotlight') raw.spotlight = createQuickEditSpotlight();
    if (kind === 'lens')
      raw.spotlight = {
        ...createQuickEditSpotlight(),
        effect: 'magnify',
        magnification: 2.5,
        lensOptics: 'optical',
      };
    const before = structuredClone(input);
    const plan = planReviewProjectConversion(input);
    if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
    const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
    expect(isExportReadyVideoProject(reopened)).toBe(true);
    expect(reopened.motionRegions!.length).toBeGreaterThan(0);
    for (const region of reopened.motionRegions!) {
      expect(region.duration).toBe(0);
      expect(region.sourceBinding?.dormant).toBe(true);
      if (anchored) expect(region.sourceBinding).toMatchObject({ sourceStart: 0, sourceEnd: 7 });
      else {
        const binding = region.sourceBinding!;
        const clip = reopened.clips.find((clip) => clip.id === binding.clipId)!;
        if (clip.type !== 'VIDEO') throw new Error('Missing legacy target');
        expect(binding.animation.duration).toBe(raw.end - raw.start);
        expect(
          clip.startTime +
            (binding.sourceStart - clip.sourceStart) / (clip.playbackRate ?? 1) -
            binding.animation.start
        ).toBeCloseTo(raw.start, 7);
      }
      expect(region.phaseTransitions).toEqual({ enter: raw.enter.type, exit: raw.exit.type });
      if (kind === 'border') expect(region.border).toEqual(raw.border);
      if (kind === 'spotlight' || kind === 'lens') expect(region.spotlight).toEqual(raw.spotlight);
    }
    for (const time of [0, 0.5, 2, 4]) {
      const frame = resolveVideoCompositionFrame(reopened, time);
      expect(frame.camera.scale).toBe(1);
      expect(frame.sceneSpotlights ?? []).toEqual([]);
      expect(
        frame.visualLayers.some(
          (layer) => layer.kind === 'video' && (layer.borders?.length || layer.spotlights?.length)
        )
      ).toBe(false);
    }
    expect(input).toEqual(before);
  }
);

it('retains legacy result-only focus beyond the visible result without publishing active motion', () => {
  const input = motionFixture(false);
  const raw = input.document.advancedContent.zoom.regions[0]!;
  raw.start = 20;
  raw.end = 21;
  const before = structuredClone(input);
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
  const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  const region = reopened.motionRegions![0]!;
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  expect(region.duration).toBe(0);
  expect(region.sourceBinding!.animation).toEqual({ start: 0, end: 1, duration: 1 });
  expect(region.zoomInDuration).toBe(raw.enter.duration);
  expect(region.zoomOutDuration).toBe(raw.exit.duration);
  const clip = reopened.clips.find((clip) => clip.id === region.sourceBinding!.clipId)!;
  if (clip.type !== 'VIDEO') throw new Error('Missing bound video');
  expect(
    clip.startTime +
      (region.sourceBinding!.sourceStart - clip.sourceStart) / (clip.playbackRate ?? 1)
  ).toBe(raw.start);
  expect(input).toEqual(before);
});

import { createQuickEditBorder, createQuickEditSpotlight } from '../project/scene/focus-appearance';
import { resolveVideoCompositionFrame } from '../composition/timeline/frame';

it.each(['source', 'target'] as const)(
  'preserves a link with dormant %s without activating its gap',
  (inactive) => {
    const input = motionFixture();
    const source = input.document.advancedContent.zoom.regions[0]!;
    source.start = 0;
    source.end = 1;
    source.sourceAnchor = { start: 0, end: 1 };
    source.enter = { type: 'linear', duration: 0.1 };
    source.exit = { type: 'linear', duration: 0.1 };
    source.linkTo = 'target';
    source.linkEasing = 'linear';
    source.dormant = inactive === 'source';
    const target = {
      ...structuredClone(source),
      id: 'target',
      start: 5,
      end: 7,
      sourceAnchor: { start: 5, end: 7 },
      dormant: inactive === 'target',
    };
    delete target.linkTo;
    delete target.linkEasing;
    input.document.advancedContent.zoom.regions.push(target);
    const before = structuredClone(input);
    const plan = planReviewProjectConversion(input);
    if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
    const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
    const destination = reopened.motionRegions!.find((region) =>
      region.id.includes(':motion:target:')
    )!;
    const retainedSource = reopened.motionRegions!.find(
      (region) => region.id === destination.incomingConnection?.fromRegionId
    )!;
    expect(destination.incomingConnection?.easing).toBe('LINEAR');
    expect(retainedSource).toBeDefined();
    expect((inactive === 'source' ? retainedSource : destination).sourceBinding?.dormant).toBe(
      true
    );
    expect((inactive === 'source' ? retainedSource : destination).duration).toBe(0);
    expect(resolveMotionConnectionSource(reopened, destination)).toBeNull();
    expect(resolveVideoCompositionFrame(reopened, 1.2).camera.scale).toBe(1);
    expect(input).toEqual(before);
  }
);

import { resolveMotionConnectionSource } from '../project/motion';

it.each(['linear', 'ease-in-out'] as const)(
  'retains unlinked Gallery %s preference without creating a connection',
  (linkEasing) => {
    const input = motionFixture();
    input.document.advancedContent.zoom.regions[0]!.linkEasing = linkEasing;
    const before = structuredClone(input);
    const plan = planReviewProjectConversion(input);
    if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
    const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
    for (const region of reopened.motionRegions!) {
      expect(region.phaseTransitions?.link).toBe(
        linkEasing === 'linear' ? 'LINEAR' : 'EASE_IN_OUT'
      );
      expect(region.incomingConnection).toBeUndefined();
      expect(region.phaseTransitions?.enter).toBe('linear');
      expect(region.phaseTransitions?.exit).toBe('ease-in-out');
    }
    expect(input).toEqual(before);
  }
);

it('retains an absent Gallery target as passive provenance through reopen', () => {
  const input = motionFixture();
  const raw = input.document.advancedContent.zoom.regions[0]!;
  raw.linkTo = 'deleted-target';
  raw.linkEasing = 'linear';
  const before = structuredClone(input);
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
  const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  for (const region of reopened.motionRegions!) {
    expect(region.sourceBinding?.unresolvedLinkTo).toBe('deleted-target');
    expect(region.phaseTransitions?.link).toBe('LINEAR');
    expect(region.incomingConnection).toBeUndefined();
    expect(resolveMotionConnectionSource(reopened, region)).toBeNull();
  }
  expect(input).toEqual(before);
});

it('keeps a touching Gallery edge passive without suppressing the next camera entrance', () => {
  const input = motionFixture();
  const first = input.document.advancedContent.zoom.regions[0]!;
  first.start = 0;
  first.end = 1;
  first.sourceAnchor = { start: 0, end: 1 };
  first.linkTo = 'touching';
  first.linkEasing = 'linear';
  const next = {
    ...structuredClone(first),
    id: 'touching',
    start: 1,
    end: 2,
    sourceAnchor: { start: 1, end: 2 },
  };
  delete next.linkTo;
  delete next.linkEasing;
  input.document.advancedContent.zoom.regions.push(next);
  const before = structuredClone(input);
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
  const source = plan.project.motionRegions!.find((region) =>
    region.id.includes(':motion:focus:')
  )!;
  expect(source.sourceBinding?.unresolvedLinkTo).toBe('touching');
  expect(source.phaseTransitions?.link).toBe('LINEAR');
  expect(plan.project.motionRegions!.some((region) => region.incomingConnection)).toBe(false);
  expect(resolveVideoCompositionFrame(plan.project, 1).camera.scale).toBe(1);
  expect(input).toEqual(before);
});

it.each(
  (['window', 'content', 'fixed', 'follow-video'] as const).flatMap((zoomBehavior) =>
    (['basic', 'advanced'] as const).map((mode) => ({ zoomBehavior, mode }))
  )
)('transfers authored background camera mode $zoomBehavior in $mode', ({ zoomBehavior, mode }) => {
  const input = motionFixture();
  input.ui.mode = mode;
  input.document.advancedContent.background = {
    ...input.document.advancedContent.background,
    zoomBehavior,
  };
  const before = structuredClone(input);
  const converted = planReviewProjectConversion(input);
  expect(converted.status).toBe('prepared');
  if (converted.status !== 'prepared') throw new Error(JSON.stringify(converted));
  expect(converted.project.motionRegions?.length).toBeGreaterThan(0);
  const saved = JSON.parse(JSON.stringify(converted.project));
  expect(isExportReadyVideoProject(saved)).toBe(true);
  expect(hydrateVideoProject(saved).motionRegions).toMatchObject(converted.project.motionRegions!);
  expect(input).toEqual(before);
});

it.each([
  { origin: 'bottom-left' as const },
  { reveal: 'draw-both' as const },
  { exitReveal: 'erase-both' as const },
])('transfers extended border %j through schema 48 and reopen', (settings) => {
  const input = motionFixture();
  const source = input.document.advancedContent.zoom.regions[0]!;
  source.border = { ...createQuickEditBorder(), ...settings };
  const before = structuredClone(input);
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
  expect(plan.project.version).toBe(48);
  const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  expect(reopened.motionRegions![0]!.border).toEqual(source.border);
  expect(isHydratableVideoProject({ ...reopened, version: 47 })).toBe(false);
  expect(input).toEqual(before);
});

it('retains a conflicting camera copy without painting it or its non-overlapping tail', () => {
  const input = motionFixture();
  const original = input.document.advancedContent.zoom.regions[0]!;
  const copy = {
    ...structuredClone(original),
    id: 'conflicting-copy',
    overlapPolicy: 'suppress' as const,
  };
  original.end = 2;
  original.sourceAnchor = { start: 0, end: 2 };
  copy.start = 1.5;
  copy.sourceAnchor = { start: 1.5, end: 7 };
  copy.transform.scale = 3.5;
  const baseline = planReviewProjectConversion(input);
  if (baseline.status !== 'prepared') throw Error('Missing baseline');
  input.document.advancedContent.zoom.regions.unshift(copy);
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const reopened = hydrateVideoProject(JSON.parse(JSON.stringify(result.project)));
  const copies = reopened.motionRegions!.filter((part) => part.id.includes(copy.id));
  expect(copies.length).toBeGreaterThan(1);
  expect(copies.every((part) => part.overlapPolicy === 'suppress' && part.scale === 3.5)).toBe(
    true
  );
  expect(isExportReadyVideoProject(reopened)).toBe(true);
  expect(isHydratableVideoProject({ ...reopened, version: 60 })).toBe(false);
  expect(
    isHydratableVideoProject({
      ...reopened,
      motionRegions: [{ ...copies[0], overlapPolicy: 'bad' }],
    })
  ).toBe(false);
  for (const time of [0.2, 1.3, 1.75, 2.4, 4.4]) {
    const a = resolveVideoCompositionFrame(reopened, time).camera;
    const b = resolveVideoCompositionFrame(baseline.project, time).camera;
    expect(a.scale).toBeCloseTo(b.scale, 8);
    expect(a.focusPoint).toEqual(b.focusPoint);
  }
  expect(
    resolveVideoCompositionFrame({ ...reopened, motionRegions: copies }, 2.4).camera.scale
  ).toBeGreaterThan(1);
  expect(input.document.advancedContent.zoom.regions).toContainEqual(copy);
});

it('keeps independent spatial motion consistent in Gallery and reopened Native export composition', () => {
  const input = motionFixture(true, false);
  const region = input.document.advancedContent.zoom.regions[0]!;
  region.effect = '3d';
  region.transform = { scale: 1, centerX: 0.5, centerY: 0.5 };
  region.perspective = { enabled: true, rotateX: -12, rotateY: 24, rotateZ: 5, strength: 0.7 };
  region.spatialMotion = {
    enabled: true,
    easing: 'linear',
    end: { ...region.perspective, rotateY: -24 },
  };
  region.enter = { type: 'linear', duration: 0.3 };
  region.exit = { type: 'linear', duration: 0.3 };
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  expect(project.version).toBe(61);
  expect(project.motionRegions!.every((item) => item.sourceBinding?.linkedEdits)).toBe(true);
  expect(isExportReadyVideoProject(project)).toBe(true);
  const regions = projectReviewFocus(
    input.document.advancedContent.zoom.regions,
    buildReviewTimeMap(input.source.duration, input.document.edits)
  );
  for (const time of [0.15, 0.8, 1.2, 2.5, 4, 5.7]) {
    const gallery = evaluateQuickEditCameraAtTime(regions, time);
    const native = resolveVideoCompositionCamera({
      project,
      currentTime: time,
      actions: [],
      cursorSample: null,
    });
    expect(native.scale).toBe(1);
    expect(native.spatial?.rotation).toEqual(gallery.spatial?.rotation);
    if (gallery.spatial)
      expect(native.spatial?.perspective).toBeCloseTo(gallery.spatial.perspective, 8);
    else expect(native.spatial).toBeUndefined();
  }
});

it.each([false, true])('transfers linked focus with a split or hidden endpoint (%s)', (hidden) => {
  const input = motionFixture(false);
  const focus = input.document.advancedContent.zoom.regions[0]!;
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: hidden ? 1 : 2,
    end: hidden ? 5 : 3,
    requestedStart: hidden ? 1 : 2,
    requestedEnd: hidden ? 5 : 3,
  };
  input.document.edits = [cut];
  input.document.advancedContent.zoom.regions = [
    {
      ...focus,
      start: 1,
      end: 4,
      timeDomain: 'result',
      linkTo: 'target',
      linkEasing: 'linear',
      visualAnchor: [{ start: 1, end: 4, offset: 0, rate: 1 }],
    },
    {
      ...focus,
      id: 'target',
      start: 6,
      end: 7,
      timeDomain: 'result',
      visualAnchor: [{ start: 6, end: 7, offset: 0, rate: 1 }],
    },
  ];
  const result = planReviewProjectConversion(input);
  if (result.status !== 'prepared') throw new Error(JSON.stringify(result));
  const regions = result.project.motionRegions ?? [];
  const target = regions.find((region) => region.id.includes(':target:'));
  expect(target).toBeDefined();
  const from = regions.filter((region) => region.id.includes(':focus:'));
  if (hidden) {
    expect(from).toHaveLength(0);
    expect(target?.incomingConnection).toBeUndefined();
  } else {
    expect(from).toHaveLength(2);
    expect(target?.incomingConnection).toEqual({ fromRegionId: from[1]!.id, easing: 'LINEAR' });
  }
});

it.each([true, false])(
  'transfers held and interpolated 3D keys through speed changes and reopening (visible %s)',
  (visible) => {
    const input = motionFixture(true, false);
    input.ui.tracks.zoom = visible;
    const region = input.document.advancedContent.zoom.regions[0]!;
    region.effect = '3d';
    region.transform = { scale: 1, centerX: 0.5, centerY: 0.5 };
    region.enter = { type: 'linear', duration: 0.3 };
    region.exit = { type: 'linear', duration: 0.3 };
    const angle = (rotateY: number) => ({
      enabled: true,
      rotateX: 0,
      rotateY,
      rotateZ: 0,
      strength: 0.7,
    });
    region.keys = [
      { id: 'start', at: 0, family: '3d', perspective: angle(-22), transition: 'linear' },
      { id: 'middle', at: 0.5, family: '3d', perspective: angle(22), transition: 'hold' },
      { id: 'hold', at: 0.75, family: '3d', perspective: angle(-15), transition: 'ease-in-out' },
      {
        id: 'end',
        at: 1,
        family: '3d',
        perspective: angle(30),
        depthOfField: { ...region.depthOfField!, enabled: true },
      },
    ];
    const original = structuredClone(input);
    const plan = planReviewProjectConversion(input);
    if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
    const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
    expect(project.version).toBe(61);
    expect(isExportReadyVideoProject(project)).toBe(true);
    expect(isHydratableVideoProject({ ...project, version: 60 })).toBe(false);
    expect(project.motionRegions!.length).toBeGreaterThan(1);
    for (const part of project.motionRegions!) expect(part.keys).toEqual(region.keys);
    const regions = projectReviewFocus(
      input.document.advancedContent.zoom.regions,
      buildReviewTimeMap(input.source.duration, input.document.edits)
    );
    for (const time of [0.15, 0.8, 1, 1.375, 1.75, 2, 2.5, 4, 4.25, 5.7]) {
      const gallery = evaluateQuickEditCameraAtTime(regions, time);
      const native = resolveVideoCompositionCamera({
        project,
        currentTime: time,
        actions: [],
        cursorSample: null,
      });
      if (!visible || !gallery.spatial) expect(native.spatial).toBeUndefined();
      else {
        expect(native.spatial?.perspective, 'perspective ' + time).toBeCloseTo(
          gallery.spatial.perspective,
          8
        );
        gallery.spatial.rotation.forEach((value, i) =>
          expect(native.spatial?.rotation[i], 'rotation ' + time).toBeCloseTo(value, 8)
        );
        expect(native.spatial?.focus).toEqual(gallery.spatial.focus);
      }
    }
    expect(input).toEqual(original);
    for (const invalid of [
      [],
      [region.keys[1], region.keys[0]],
      [{ ...region.keys[0], unexpected: 1 }],
      Array(257).fill(region.keys[0]),
      [{ id: 'bad', at: 0, family: 'zoom', transform: region.transform }],
    ]) {
      expect(
        isHydratableVideoProject({
          ...project,
          motionRegions: [{ ...project.motionRegions![0], keys: invalid }],
        })
      ).toBe(false);
    }
  }
);

import {
  createQuickEditFocusKeyAtPhase,
  evaluateQuickEditBorderKeyAtPhase,
  evaluateQuickEditFocusPhase,
} from './advanced/focus-keyframes';
import { evaluateQuickEditSpotlightsAtTime } from './advanced/focus';
import { sampleCompositionSpotlightLayer } from '../composition/draw/project-spotlight';

it.each(['spotlight', 'lens', 'border'] as const)(
  'reopens keyed %s and samples its appearance across speed and cut boundaries',
  (family) => {
    const input = motionFixture();
    const region = input.document.advancedContent.zoom.regions[0]!;
    if (family === 'border') region.border = createQuickEditBorder();
    else
      region.spotlight = {
        ...createQuickEditSpotlight(),
        ...(family === 'lens'
          ? ({ effect: 'magnify', lensShape: 'rounded', magnification: 2 } as const)
          : ({ effect: 'dim' } as const)),
      };
    const first = createQuickEditFocusKeyAtPhase(region, 0, 'first')!;
    const last = createQuickEditFocusKeyAtPhase(region, 1, 'last')!;
    if (last.family === 'border') Object.assign(last.border, { width: 12, color: '#abcdefab' });
    if (last.family === 'spotlight') Object.assign(last.spotlight, { effect: 'blur', blur: 16 });
    if (last.family === 'lens')
      Object.assign(last.spotlight, { lensShape: 'circle', magnification: 3 });
    region.keys = [{ ...first, transition: 'linear' }, last];
    const plan = planReviewProjectConversion(input);
    if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
    const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
    expect(isExportReadyVideoProject(project)).toBe(true);
    for (const part of project.motionRegions!) expect(part.keys).toEqual(region.keys);
    const invalid = structuredClone(project);
    invalid.motionRegions![0]!.keys![0] = {
      family: 'zoom',
      id: 'first',
      at: 0,
      transform: region.transform,
    };
    expect(isHydratableVideoProject(invalid)).toBe(false);
    const regions = projectReviewFocus(
      input.document.advancedContent.zoom.regions,
      buildReviewTimeMap(input.source.duration, input.document.edits)
    );
    const video = { x: 0, y: 0, width: 640, height: 360 };
    for (const time of [0.2, 1.3, 1.8, 2.2, 4.2]) {
      const frame = resolveVideoCompositionFrame(project, time);
      const active = regions.find((item) => time >= item.start && time < item.end)!;
      if (family === 'border') {
        const layer = frame.visualLayers.find(
          (layer) => layer.kind === 'video' && layer.borders?.length
        );
        expect(layer?.kind === 'video' && layer.borders![0]!.border).toEqual(
          evaluateQuickEditBorderKeyAtPhase(active, evaluateQuickEditFocusPhase(active, time))
        );
      } else {
        const expected = evaluateQuickEditSpotlightsAtTime({
          regions,
          time,
          video,
          output: video,
          scale: 1,
        })[0]!;
        const actual = sampleCompositionSpotlightLayer({
          state: frame.sceneSpotlights![0]!,
          window: video,
          extent: video,
          scale: 1,
          projection: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        });
        expect(actual).toMatchObject(expected);
      }
    }
  }
);

it('uses the last and first authored spotlight poses inside a link gap', () => {
  const input = motionFixture();
  const source = input.document.advancedContent.zoom.regions[0]!;
  source.end = 1;
  source.sourceAnchor = { start: 0, end: 1 };
  source.spotlight = createQuickEditSpotlight();
  const target = {
    ...structuredClone(source),
    id: 'next',
    start: 2,
    end: 3,
    sourceAnchor: { start: 2, end: 3 },
  };
  source.linkTo = target.id;
  source.linkEasing = 'linear';
  for (const item of [source, target]) {
    item.keys = [0, 1].map((at) => {
      const key = createQuickEditFocusKeyAtPhase(item, at, 'point-' + at)!;
      if (key.family !== 'spotlight') throw Error('wrong family');
      key.spotlight.strength = (item === source ? 0.1 : 0.6) + 0.2 * at;
      return key;
    });
  }
  input.document.advancedContent.zoom.regions.push(target);
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw Error(JSON.stringify(plan));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  const state = resolveVideoCompositionFrame(project, 1.25).sceneSpotlights?.[0];
  expect(state?.from?.strength).toBeCloseTo(0.3);
  expect(state?.spotlight.strength).toBeCloseTo(0.6);
  expect(state?.progress).toBeCloseTo(0.5);
});

it.each(['window', 'content'] as const)(
  'reopens a manual 3D link and zoom with the same pose and focal plane in %s',
  (zoomBehavior) => {
    const input = fixture();
    input.document.advancedContent.background = { enabled: false, zoomBehavior };
    input.ui.tracks.zoom = true;
    const pose = {
      type: 'spatial.create' as const,
      timeDomain: 'result' as const,
      start: 1,
      end: 3,
      depthOfField: { mode: 'area' as const, strength: 0.3 },
    };
    input.document.advancedContent = planReviewBatch(input.document, 8, [
      { ...pose, ref: 'left', perspective: { rotateY: -12 } },
      { ...pose, start: 4, end: 6, connect: { from: '$left' }, perspective: { rotateY: 12 } },
      {
        type: 'focus.create',
        start: 1,
        end: 6,
        timeDomain: 'result',
        scale: 1.35,
        centerX: 0.5,
        centerY: 0.5,
      },
    ]).after;
    const plan = planReviewProjectConversion(input);
    if (plan.status !== 'prepared') throw Error(JSON.stringify(plan));
    const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
    expect(isExportReadyVideoProject(project)).toBe(true);
    const regions = projectReviewFocus(
      input.document.advancedContent.zoom.regions,
      buildReviewTimeMap(8, input.document.edits)
    );
    for (const time of [1.25, 2.4, 3.2, 3.5, 4.7, 5.75, 3.75]) {
      const gallery = evaluateQuickEditCameraAtTime(regions, time);
      const native = resolveVideoCompositionCamera({
        project,
        currentTime: time,
        actions: [],
        cursorSample: null,
      });
      // On this unrotated full-frame clip the inner plane is a uniform scale plus translation.
      const inner = native.sourceContentTransform?.[0] ?? 1;
      if (zoomBehavior === 'window') expect(inner).toBe(1);
      expect(native.scale * inner).toBeCloseTo(gallery.scale, 7);
      expect(gallery.spatial?.focus.length).toBeGreaterThan(0);
      expect(native.spatial?.rotation).toEqual(gallery.spatial?.rotation);
      expect(native.spatial?.focus).toEqual(gallery.spatial?.focus);
    }
  }
);

it.each([false, true, 'mixed', 'hold', 4, 5, 5.5] as const)(
  'retains a virtual camera across linked targets, seeking and full editor transfer (timeline binding %s)',
  (fixed) => {
    const input = fixture();
    input.ui.tracks.zoom = true;
    const target = typeof fixed === 'number' ? fixed : 4;
    const pose = {
      type: 'spatial.create' as const,
      timeDomain: 'result' as const,
      start: 1,
      end: 3,
    };
    input.document.advancedContent = planReviewBatch(input.document, 8, [
      { ...pose, ref: 'left', camera: { x: 0.2, targetX: 0.35, fov: 36, blur: 0.2 } },
      {
        ...pose,
        start: target,
        end: Math.min(7, target + 2),
        connect: { from: '$left' },
        camera: { x: 0.8, targetX: 0.65, fov: 48, blur: 0.6 },
      },
    ]).after;
    if (fixed) {
      input.document.advancedContent = planReviewBatch(
        input.document,
        8,
        input.document.advancedContent.zoom.regions.map((region) => ({
          type: 'object.edit' as const,
          id: 'zoom/regions/@' + region.id,
          action: 'update' as const,
          changes: [{ action: 'set' as const, path: ['binding'], value: 'timeline' }],
        }))
      ).after;
      input.document.edits = [
        { id: 'cut', kind: 'cut', start: 0, end: 1, requestedStart: 0, requestedEnd: 1 },
      ];
    }
    if (typeof fixed === 'number')
      input.document.advancedContent.zoom.regions.unshift(
        createQuickEditZoomRegion({ id: 'extra', at: 0.5, duration: 1 })
      );
    if (fixed === 'hold' || typeof fixed === 'number')
      input.document.edits = [
        {
          id: 'held',
          kind: 'freeze',
          start: 3,
          end: 3,
          requestedStart: 3,
          requestedEnd: 3,
          duration: 2,
          frameTime: 2.98,
          frameDuration: 0.04,
        },
      ];
    if (fixed === 'mixed') {
      const left = input.document.advancedContent.zoom.regions[0]!;
      left.binding = 'recording';
      left.start = 2;
      left.end = 4;
      left.visualAnchor = [{ start: 2, end: 4, offset: 0, rate: 1 }];
    }
    const plan = planReviewProjectConversion(input);
    if (plan.status !== 'prepared') throw Error(JSON.stringify(plan));
    const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
    expect(project.version).toBe(69);
    expect(isHydratableVideoProject({ ...project, version: 68 })).toBe(false);
    expect(isExportReadyVideoProject(project)).toBe(true);
    const regions = projectReviewFocus(
      input.document.advancedContent.zoom.regions,
      buildReviewTimeMap(8, input.document.edits)
    );
    for (const time of [1.25, 2.4, 3.2, 3.5, 4.7, 5.75, 3.75, 3.5]) {
      const gallery = evaluateQuickEditCameraAtTime(regions, time);
      const native = resolveVideoCompositionCamera({
        project,
        currentTime: time,
        actions: [],
        cursorSample: null,
      });
      expect(gallery.spatial?.camera).toBeDefined();
      if (time === 3.5 && target === 4) {
        expect(gallery.spatial?.camera?.fov).toBeCloseTo(42, 6);
        expect(gallery.spatial?.camera?.targetX).toBeCloseTo(0.5, 6);
      }
      expect(native.spatial?.camera).toEqual(gallery.spatial?.camera);
      expect(native.spatial?.focus).toEqual(gallery.spatial?.focus);
    }
  }
);

it.each([false, true])(
  'transfers borders with Graphics enabled=%s independently of View',
  (graphics) => {
    const input = motionFixture();
    input.ui.tracks.zoom = !graphics;
    input.ui.tracks.annotationEffects = graphics;
    const region = input.document.advancedContent.zoom.regions[0]!;
    region.border = createQuickEditBorder();
    const plan = planReviewProjectConversion(input);
    if (plan.status !== 'prepared') throw Error(JSON.stringify(plan));
    expect(plan.project.utilityLanes?.camera.visible).toBe(graphics);
  }
);

it.each([false, true])(
  'retains mixed View and Graphics visibility, including hidden editable parts (Graphics=%s)',
  (graphics) => {
    const input = motionFixture();
    input.ui.tracks.zoom = !graphics;
    input.ui.tracks.annotationEffects = graphics;
    const regions = input.document.advancedContent.zoom.regions;
    regions.push({
      ...structuredClone(regions[0]!),
      id: 'outline',
      border: createQuickEditBorder(),
    });
    const before = structuredClone(input);
    const plan = planReviewProjectConversion(input);
    if (plan.status !== 'prepared') throw Error(JSON.stringify(plan));
    expect(input).toEqual(before);
    const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
    expect(isExportReadyVideoProject(project)).toBe(true);
    expect(project.motionRegions?.some((part) => part.border)).toBe(true);
    expect(project.motionRegions?.some((part) => !part.border)).toBe(true);
    const lane = project.utilityLanes!.camera;
    expect(lane).toMatchObject({ visible: true, hiddenFamily: graphics ? 'view' : 'graphics' });
    for (const time of [0.5, 1.5, 2.5]) {
      const frame = resolveVideoCompositionFrame(project, time);
      expect(frame.camera.scale > 1).toBe(!graphics);
      expect(frame.visualLayers.some((l) => l.kind === 'video' && !!l.borders?.length)).toBe(
        graphics
      );
    }
    const restored = resolveVideoCompositionFrame(
      {
        ...project,
        utilityLanes: { ...project.utilityLanes!, camera: { visible: true, locked: false } },
      },
      1.5
    );
    expect(restored.camera.scale).toBeGreaterThan(1);
    expect(restored.visualLayers.some((l) => l.kind === 'video' && !!l.borders?.length)).toBe(true);
    expect(isHydratableVideoProject({ ...project, version: 70 })).toBe(false);
    for (const hiddenFamily of ['all', true, null]) {
      expect(
        isHydratableVideoProject({
          ...project,
          utilityLanes: { ...project.utilityLanes, camera: { ...lane, hiddenFamily } },
        })
      ).toBe(false);
    }
    delete input.ui.independentGraphics;
    expect(planReviewProjectConversion(input)).toMatchObject({
      status: 'blocked',
      issues: [{ kind: 'unmapped-content', field: 'zoom' }],
    });
  }
);

it.each([
  [3.5, 4.5],
  [1, 6],
])('keeps a timeline camera moving through a held frame at %s..%s', (start, end) => {
  const input = fixture();
  input.ui.tracks.zoom = true;
  input.document.advancedContent = planReviewBatch(input.document, 8, [
    {
      type: 'spatial.create',
      timeDomain: 'result',
      start,
      end,
      preset: 'return',
      camera: { x: 0.2, targetX: 0.35, fov: 36 },
    },
  ]).after;
  const shot = input.document.advancedContent.zoom.regions[0]!;
  shot.binding = 'timeline';
  input.document.advancedContent.zoom.regions.unshift(
    createQuickEditZoomRegion({ id: 'other', at: 0.5, duration: 2 })
  );
  input.document.edits = [
    {
      id: 'held',
      kind: 'freeze',
      start: 3,
      end: 3,
      requestedStart: 3,
      requestedEnd: 3,
      duration: 2,
      frameTime: 2.98,
      frameDuration: 0.04,
    },
  ];
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw Error(JSON.stringify(plan));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  expect(isExportReadyVideoProject(project)).toBe(true);
  for (const time of [3.6, 4.15, 4.4]) {
    const expected = evaluateQuickEditCameraAtTime([shot], time);
    const actual = resolveVideoCompositionCamera({
      project,
      currentTime: time,
      actions: [],
      cursorSample: null,
    });
    expect(expected.spatial?.camera).toBeDefined();
    const held = project.motionRegions!.find(
      (r) => r.sourceBinding?.phaseProjection === 'held-result'
    )!;
    expect(motionKeyProjectTime(project, held, (time - start) / (end - start))).toBeCloseTo(
      time,
      10
    );
    expect(actual.spatial?.camera).toEqual(
      Object.fromEntries(
        Object.entries(expected.spatial!.camera!).map(([key, v]) => [
          key,
          typeof v === 'number' ? expect.closeTo(v, 10) : v,
        ])
      )
    );
  }
});

it.each([4, 5, 5.5])('interpolates linked timeline zooms over a hold towards %s', (at) => {
  const input = fixture();
  input.ui.tracks.zoom = true;
  const pose = (id: string, at: number, scale: number) => {
    const region = createQuickEditZoomRegion({ id, at, duration: 2 });
    return {
      ...region,
      transform: { ...region.transform, scale },
      binding: 'timeline' as const,
      timeDomain: 'result' as const,
    };
  };
  const shots = [{ ...pose('left', 1, 1.5), linkTo: 'right' }, pose('right', at, 2.5)];
  input.document.advancedContent.zoom = { enabled: true, regions: shots };
  input.document.edits = [
    {
      id: 'held',
      kind: 'freeze',
      start: 3,
      end: 3,
      requestedStart: 3,
      requestedEnd: 3,
      duration: 2,
      frameTime: 2.98,
      frameDuration: 0.04,
    },
  ];
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw Error(JSON.stringify(plan));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  expect(isExportReadyVideoProject(project)).toBe(true);
  for (const time of [3.25, 3.5, 3.75, 4.25]) {
    const expected = evaluateQuickEditCameraAtTime(shots, time);
    const actual = resolveVideoCompositionCamera({
      project,
      currentTime: time,
      actions: [],
      cursorSample: null,
    });
    expect(actual.scale * (actual.sourceContentTransform?.[0] ?? 1)).toBeCloseTo(expected.scale, 7);
  }
});

it('transfers editable camera speed with Graphics hidden without changing the spatial path', () => {
  const input = fixture();
  input.ui.tracks.zoom = true;
  input.ui.tracks.annotationEffects = false;
  const first = planReviewBatch(input.document, 8, [
    { type: 'spatial.create', start: 1, end: 6, timeDomain: 'result', preset: 'return' },
  ]).after;
  const shot = first.zoom.regions[0]!;
  const speed = { start: 2, end: 0 };
  input.document.advancedContent = planReviewBatch(
    { ...input.document, advancedContent: first },
    8,
    [
      {
        type: 'object.edit',
        action: 'update',
        id: 'zoom/regions/@' + shot.id + '/keys/@' + shot.keys![0]!.id,
        changes: [{ action: 'set', path: ['speed'], value: speed }],
      },
    ]
  ).after;
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw Error(JSON.stringify(plan));
  const project = hydrateVideoProject(JSON.parse(JSON.stringify(plan.project)));
  expect(project.version).toBe(72);
  expect(isHydratableVideoProject({ ...project, version: 71 })).toBe(false);
  expect(isExportReadyVideoProject(project)).toBe(true);
  expect(project.motionRegions![0]!.keys![0]!.speed).toEqual(speed);
  for (const time of [1.9, 2, 2.1, 3.5, 4.9, 5, 5.1]) {
    const expected = evaluateQuickEditCameraAtTime(
      input.document.advancedContent.zoom.regions,
      time
    );
    const native = resolveVideoCompositionCamera({
      project,
      currentTime: time,
      actions: [],
      cursorSample: null,
    });
    expect(expected.spatial?.camera).toBeDefined();
    expect(native.spatial?.camera).toEqual(expected.spatial?.camera);
  }
});
