import { syncProjectDuration } from '../project/timeline/basics';
import { hydrateVideoProject } from '../project/hydration';
import { expect, it } from 'vitest';
import { createVideoProjectFromRecording } from '../project/factories/creation';
import { hasCameraMediaAt, resolveCameraVisualClip } from '../project/camera/animation';
import { getMediaClipSourceTime, getVideoClipSourceTime } from '../project/timeline/rate';
import { isExportReadyVideoProject, parseHydratableVideoProject } from '../project/validation/root';
import type { VideoProject, VideoProjectVideoClip } from '../project/types/model';
import { quickEditWebcamFrameAt } from './advanced/webcam';
import { quickEditWebcamScreenPlacementAt } from './advanced/webcam';
import { resolveCameraSplitPresentation } from '../project/camera/split';
import { cameraPositionSeekTime, editCameraPosition } from '../project/camera/editing';
import { planReviewProjectConversion } from './project-conversion';
import { cameraFixture } from './project-conversion.test-support';
import { anchorReviewWebcam } from './webcam-anchors';
import { buildReviewCameraTimeMap, buildReviewTimeMap } from './timeline';
import { projectReviewWebcam } from './timeline-placement';
import { applyReviewOperation, CANONICAL_REVIEW_EDIT_FLAGS } from './document';

function prepared(input: ReturnType<typeof cameraFixture>) {
  const plan = planReviewProjectConversion(input);
  if (plan.status !== 'prepared') throw new Error(JSON.stringify(plan));
  return plan;
}

function cameras(project: VideoProject): VideoProjectVideoClip[] {
  return project.clips.filter(
    (clip): clip is VideoProjectVideoClip =>
      clip.type === 'VIDEO' &&
      project.tracks.some((track) => track.id === clip.trackId && track.role === 'CAMERA')
  );
}

it('transfers mixed Freeze camera clocks as ordinary independent clips', () => {
  const input = cameraFixture();
  const webcam = input.document.advancedContent.webcam!;
  webcam.hiddenRanges = [{ id: 'hidden', start: 3.25, end: 3.5 }];
  const freeze = {
    id: 'independent',
    kind: 'freeze' as const,
    start: 2,
    end: 2,
    requestedStart: 2,
    requestedEnd: 2,
    duration: 1,
    frameTime: 1.98,
    frameDuration: 0.04,
    shiftCamera: false,
  };
  input.document.edits = [
    freeze,
    {
      ...freeze,
      id: 'together',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 0.5,
      frameTime: 3.98,
      shiftCamera: true,
    },
  ];
  const reopened = parseHydratableVideoProject(
    JSON.parse(JSON.stringify(prepared(input).project))
  )!;
  const inputs = cameras(reopened);
  expect(inputs.length).toBeGreaterThan(0);
  expect(inputs.every((clip) => clip.linkMode === 'DETACHED' && clip.groupId === null)).toBe(true);
  const findAt = (time: number) =>
    inputs.find((clip) => clip.startTime <= time && time < clip.startTime + clip.duration)!;
  const gallery = projectReviewWebcam(
    webcam,
    buildReviewCameraTimeMap(input.source.duration, input.document.edits)
  )!;
  for (const [result, sceneSource, cameraSource] of [
    [2.4, 1.98, 2.4],
    [5.2, 3.98, 5],
    [5.75, 4.25, 5.25],
  ] as const) {
    expect(quickEditWebcamFrameAt(gallery, sceneSource, 6, result)?.time).toBeCloseTo(cameraSource);
    expect(getVideoClipSourceTime(findAt(result), result)).toBeCloseTo(cameraSource);
  }
  expect(resolveCameraVisualClip(reopened, findAt(3.4), 3.4)).toMatchObject({
    transform: { opacity: 0 },
  });
  expect(inputs.at(-1)!.startTime + inputs.at(-1)!.duration).toBeCloseTo(
    input.source.duration + 0.5
  );

  input.ui.mode = 'basic';
  const basic = hydrateVideoProject(JSON.parse(JSON.stringify(prepared(input).project)));
  expect(basic.tracks.find((track) => track.role === 'CAMERA')?.visible).toBe(false);
  expect(syncProjectDuration(basic).duration).toBe(input.source.duration);
  expect(cameras(basic).map((c) => c.duration)).toEqual([input.source.duration]);
  expect(
    basic.clips
      .filter((c) => c.type === 'VIDEO')
      .flatMap((c) => c.disabledFreezes ?? [])
      .map((h) => h.shiftCamera)
  ).toEqual([false, true]);
});

it('keeps dense transition clocks local to speed segments without raising the camera budget', () => {
  const input = cameraFixture();
  const webcam = input.document.advancedContent.webcam!;
  const spans = Array.from({ length: 4096 }, (_, index) => ({
    start: 1 + index / 4096,
    end: 1 + (index + 1) / 4096,
    offset: index / 4096,
    rate: 1,
  }));
  webcam.timeDomain = 'result';
  webcam.hiddenRanges = [];
  webcam.positions = [
    {
      ...webcam.positions[0]!,
      pointAnchor: { sourceTime: 1 },
      transitionAnchor: spans,
      transitionPhaseDuration: 1,
    },
  ];
  input.document.edits = Array.from({ length: 34 }, (_, index) => {
    const start = 2.125 + (index * 5) / 32;
    return {
      id: `speed-${index}`,
      kind: 'speed',
      start,
      end: start + 0.125,
      requestedStart: start,
      requestedEnd: start + 0.125,
      rate: 2,
      audio: 'speed',
    };
  });
  for (const shift of [0, 1.125]) {
    const edited = structuredClone(input);
    for (const edit of edited.document.edits) {
      edit.start -= shift;
      edit.end -= shift;
      edit.requestedStart -= shift;
      edit.requestedEnd -= shift;
    }
    const before = structuredClone(edited);
    const reopened = parseHydratableVideoProject(
      JSON.parse(JSON.stringify(prepared(edited).project))
    )!;
    expect(isExportReadyVideoProject(reopened)).toBe(true);
    const gallery = projectReviewWebcam(
      edited.document.advancedContent.webcam,
      buildReviewCameraTimeMap(edited.source.duration, edited.document.edits)
    )!;
    const placements = cameras(reopened);
    expect(placements.length).toBeGreaterThan(64);
    for (const clip of placements) {
      for (const delta of [0, clip.duration / 2, clip.duration - 0.000001]) {
        const time = clip.startTime + delta;
        const source = getVideoClipSourceTime(clip, time);
        const expected = quickEditWebcamFrameAt(gallery, source, 6, time);
        const frame = resolveCameraVisualClip(reopened, clip, time);
        if (!expected) continue;
        if (frame.type !== 'VIDEO') throw new Error('Missing video');
        expect(frame.transform.x / reopened.width).toBeCloseTo(expected.placement.x, 7);
        expect(frame.cameraAppearance?.zoom).toBeCloseTo(expected.crop!.zoom, 7);
      }
    }
    expect(edited).toEqual(before);
  }
  input.document.edits = [];
  const project = prepared(input).project;
  const clip = cameras(project)[0]!;
  const native = (count: number) => ({
    ...project,
    clips: Array.from({ length: count }, (_, index) => ({
      ...clip,
      id: `camera-copy-${index}`,
      groupId: null,
      linkMode: 'DETACHED',
    })),
  });
  expect(parseHydratableVideoProject(native(63))).not.toBeNull();
  expect(parseHydratableVideoProject(native(64))).toBeNull();
});

it('transfers a legacy camera with 512 hides and an extra held-frame slice', () => {
  const input = cameraFixture();
  const webcam = input.document.advancedContent.webcam!;
  webcam.positions = [];
  webcam.hiddenRanges = [
    { id: 'near-hold', start: 1.8, end: 1.98 },
    ...Array.from({ length: 511 }, (_, index) => ({
      id: `hidden-${index}`,
      start: 2.1 + index / 100,
      end: 2.105 + index / 100,
    })),
  ];
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.96,
      frameDuration: 0.04,
    },
  ];
  const project = prepared(input).project;
  const hold = cameras(project).find((clip) => clip.startTime === 2)!;
  expect(project.version).toBe(58);
  expect(parseHydratableVideoProject({ ...project, version: 57 })).toBeNull();
  expect(hold.cameraHiddenRanges).toContainEqual(expect.objectContaining({ start: 2, end: 4 }));
  expect(resolveCameraVisualClip(project, hold, 3)).toMatchObject({ transform: { opacity: 0 } });
  expect(webcam.hiddenRanges).toHaveLength(512);
});

it.each([
  [2, 2],
  [1.98, 1.99],
])(
  'holds the earlier camera pose with Cut ending at %s and Freeze at %s',
  (cutEnd, freezeStart) => {
    const input = cameraFixture();
    const webcam = input.document.advancedContent.webcam!;
    webcam.hiddenRanges = [];
    webcam.positions = [1.5, 1.98].map((time, index) => ({
      id: `pose-${index}`,
      time,
      placement: webcam.placement,
      crop: { zoom: 1 + index, panX: 0, panY: 0 },
      transition: { type: 'none', duration: 0 },
    }));
    input.document.edits = [
      {
        id: 'cut',
        kind: 'cut',
        start: 1.94,
        end: cutEnd,
        requestedStart: 1.94,
        requestedEnd: cutEnd,
      },
      {
        id: 'hold',
        kind: 'freeze',
        start: freezeStart,
        end: freezeStart,
        requestedStart: freezeStart,
        requestedEnd: freezeStart,
        duration: 1,
        frameTime: 1.96,
        frameDuration: 0.04,
      },
    ];
    const camera = projectReviewWebcam(
      webcam,
      buildReviewCameraTimeMap(input.source.duration, input.document.edits)
    );
    if (!camera) throw new Error('Expected a projected camera');
    const heldTime = freezeStart - (cutEnd - 1.94);
    if (freezeStart > cutEnd)
      expect(quickEditWebcamFrameAt(camera, cutEnd + 0.005, 6, heldTime - 0.005)?.crop?.zoom).toBe(
        2
      );
    expect(quickEditWebcamFrameAt(camera, 1.96, 6, heldTime + 0.5)?.crop?.zoom).toBe(1);
    expect(quickEditWebcamFrameAt(camera, freezeStart + 0.1, 6, heldTime + 1.1)?.crop?.zoom).toBe(
      2
    );
    const project = prepared(input).project;
    const hold = cameras(project).find((clip) => clip.playbackWindow?.holdAt === 0)!;
    const rendered = resolveCameraVisualClip(project, hold, heldTime + 0.5);
    expect(rendered).toMatchObject({ cameraAppearance: { zoom: 1 } });
  }
);

it('samples an earlier authored Freeze pose in a later retained frame', () => {
  const input = cameraFixture();
  const webcam = input.document.advancedContent.webcam!;
  webcam.timeDomain = 'result';
  webcam.hiddenRanges = [];
  webcam.positions = [
    {
      id: 'older-pose',
      time: 1.2,
      pointAnchor: { sourceTime: 0.8, freezeId: 'older-hold', offset: 0.2 },
      placement: webcam.placement,
      crop: { zoom: 1.5, panX: 0, panY: 0 },
      transition: { type: 'none', duration: 0 },
    },
    {
      id: 'following-pose',
      time: 1.98,
      pointAnchor: { sourceTime: 1.98 },
      placement: webcam.placement,
      crop: { zoom: 2, panX: 0, panY: 0 },
      transition: { type: 'none', duration: 0 },
    },
  ];
  input.document.edits = [
    {
      id: 'older-hold',
      kind: 'freeze',
      start: 1,
      end: 1,
      requestedStart: 1,
      requestedEnd: 1,
      duration: 0.4,
      frameTime: 0.98,
      frameDuration: 0.04,
    },
    { id: 'cut', kind: 'cut', start: 1.5, end: 1.98, requestedStart: 1.5, requestedEnd: 1.98 },
    {
      id: 'later-hold',
      kind: 'freeze',
      start: 1.99,
      end: 1.99,
      requestedStart: 1.99,
      requestedEnd: 1.99,
      duration: 1,
      frameTime: 1.96,
      frameDuration: 0.04,
    },
  ];
  const map = buildReviewCameraTimeMap(input.source.duration, input.document.edits);
  const held = map.find((segment) => segment.freezeId === 'later-hold')!;
  const projected = projectReviewWebcam(webcam, map);
  if (!projected) throw new Error('Expected a projected camera');
  expect(quickEditWebcamFrameAt(projected, 1.45, 6, 1.85)?.crop?.zoom).toBe(1.5);
  expect(quickEditWebcamFrameAt(projected, 1.985, 6, held.resultStart - 0.005)?.crop?.zoom).toBe(2);
  expect(quickEditWebcamFrameAt(projected, 1.96, 6, held.resultStart + 0.5)?.crop?.zoom).toBe(1.5);
  expect(quickEditWebcamFrameAt(projected, 2.09, 6, held.resultEnd + 0.1)?.crop?.zoom).toBe(2);
  const project = prepared(input).project;
  const nativeHold = cameras(project).find((clip) => clip.startTime === held.resultStart)!;
  expect(resolveCameraVisualClip(project, nativeHold, held.resultStart + 0.5)).toMatchObject({
    cameraAppearance: { zoom: 1.5 },
  });
});

it('keeps the legacy 512-range allowance on each ordinary transferred placement', () => {
  const input = cameraFixture();
  const webcam = input.document.advancedContent.webcam!;
  webcam.positions = [];
  webcam.hiddenRanges = Array.from({ length: 512 }, (_, index) => ({
    id: `hidden-${index}`,
    start: index / 100,
    end: (index + 0.5) / 100,
  }));
  input.document.edits = Array.from({ length: 256 }, (_, index) => ({
    id: `speed-${index}`,
    kind: 'speed' as const,
    start: (index + 0.25) / 40,
    end: (index + 0.75) / 40,
    requestedStart: (index + 0.25) / 40,
    requestedEnd: (index + 0.75) / 40,
    rate: 2 as const,
    audio: 'speed' as const,
  }));
  const clips = cameras(prepared(input).project);
  expect(clips).toHaveLength(513);
  expect(clips.at(-1)?.cameraHiddenRanges).toHaveLength(512);
});

it('transfers the union of inherited and explicit hidden Freeze coverage', () => {
  const input = cameraFixture();
  const webcam = input.document.advancedContent.webcam!;
  webcam.timeDomain = 'result';
  webcam.positions = [];
  webcam.hiddenRanges = [
    {
      id: 'source-hide',
      start: 4,
      end: 5,
      visualAnchor: [{ start: 4, end: 5, offset: 0, rate: 1 }],
    },
    {
      id: 'hold-hide',
      start: 5.5,
      end: 6,
      visualAnchor: [{ start: 0.5, end: 1, offset: 0, rate: 1, freezeId: 'hold', sourceTime: 5 }],
    },
  ];
  input.document.edits = [
    { id: 'cut', kind: 'cut', start: 1, end: 2, requestedStart: 1, requestedEnd: 2 },
    {
      id: 'hold',
      kind: 'freeze',
      start: 5,
      end: 5,
      requestedStart: 5,
      requestedEnd: 5,
      duration: 2,
      frameTime: 4.99,
      frameDuration: 0.04,
    },
  ];
  const plan = prepared(input);
  expect(cameras(plan.project).map((clip) => clip.cameraHiddenRanges)).toEqual(
    cameras(plan.project).map(() => [{ id: 'source-hide', start: 3, end: 6 }])
  );
  expect(webcam.hiddenRanges.map((range) => range.id)).toEqual(['source-hide', 'hold-hide']);
});

it.each([1, 2.4])(
  'keeps the authored camera phase after Cut and reload with the prior point at %s',
  (previousTime) => {
    const input = cameraFixture();
    const webcam = input.document.advancedContent.webcam!;
    webcam.timeDomain = 'result';
    webcam.positions[0]!.time = previousTime;
    webcam.positions[0]!.split = 'right';
    webcam.positions[1]!.split = 'left';
    webcam.positions[1]!.screenBehavior = 'shift';
    webcam.hiddenRanges = [];
    input.document.edits = [
      { id: 'cut', kind: 'cut', start: 2, end: 4.5, requestedStart: 2, requestedEnd: 4.5 },
    ];
    input.document.advancedContent.webcam = anchorReviewWebcam(
      webcam,
      buildReviewTimeMap(input.source.duration, [])
    )!;
    const project = prepared(input).project;
    expect(project.version).toBe(58);
    expect(parseHydratableVideoProject({ ...project, version: 57 })).toBeNull();
    const malformed = structuredClone(project);
    const phase = cameras(malformed)[0]!.cameraPositions!.find(
      (position) => position.phase
    )!.phase!;
    phase.duration = -1;
    expect(parseHydratableVideoProject(malformed)).toBeNull();
    const reopened = parseHydratableVideoProject(JSON.parse(JSON.stringify(project)))!;
    const clip = cameras(reopened).find((item) => item.sourceStart === 4.5)!;
    const transition = clip.cameraPositions!.find((position) => position.id === 'removed-key')!;
    expect(!!transition.phase?.from).toBe(previousTime > 2);
    for (const offset of [0, 0.04, 0.16]) {
      const sourceTime = clip.sourceStart + offset;
      const time = clip.startTime + offset;
      const gallery = quickEditWebcamFrameAt(webcam, sourceTime, 6, sourceTime)!;
      const native = resolveCameraVisualClip(reopened, clip, time);
      if (native.type !== 'VIDEO') throw new Error('Expected a converted video clip');
      const panels = resolveCameraSplitPresentation(reopened, clip, time)!;
      const screen = quickEditWebcamScreenPlacementAt(webcam, sourceTime, sourceTime);
      expect.soft(panels.camera.x / reopened.width).toBeCloseTo(gallery.placement.x, 6);
      expect.soft(panels.screen.x).toBeCloseTo(screen.x, 6);
      expect.soft(native.cameraAppearance?.zoom).toBeCloseTo(gallery.crop!.zoom, 6);
    }
    const changed = editCameraPosition(reopened, clip.id, clip.startTime, {
      kind: 'update',
      id: 'removed-key',
      transition: { kind: 'instant', duration: 0 },
    });
    const updated = cameras(changed).find((item) => item.id === clip.id)!;
    expect(
      updated.cameraPositions!.find((position) => position.id === 'removed-key')
    ).toMatchObject({
      transition: { kind: 'instant', duration: 0 },
    });
    expect(
      updated.cameraPositions!.find((position) => position.id === 'removed-key')?.phase
    ).toBeUndefined();
    expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(changed)))).not.toBeNull();
  }
);

it('retains the sampled camera transition phase on a visible Freeze at the edge of a Cut', () => {
  const input = cameraFixture();
  const webcam = input.document.advancedContent.webcam!;
  delete webcam.timeDomain;
  webcam.hiddenRanges = [];
  webcam.positions = [
    {
      id: 'move',
      time: 2,
      placement: { ...webcam.placement, x: 0 },
      crop: { zoom: 2, panX: 0, panY: 0 },
      transition: { type: 'ease-in-out', duration: 4 },
    },
  ];
  const hold = {
    id: 'freeze-edge',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.98,
    frameDuration: 0.04,
  };
  input.document.edits = [hold];
  const original = projectReviewWebcam(
    webcam,
    buildReviewCameraTimeMap(input.source.duration, [hold])
  )!;
  input.document = applyReviewOperation(
    input.document,
    {
      id: 'cut-on-held-edge',
      target: 'edit',
      at: 1,
      before: null,
      after: { id: 'cut', kind: 'cut', start: 3, end: 4, requestedStart: 3, requestedEnd: 4 },
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    input.source
  );
  const afterCut = projectReviewWebcam(
    input.document.advancedContent.webcam,
    buildReviewCameraTimeMap(input.source.duration, input.document.edits)
  )!;
  const project = prepared(input).project;
  const restored = parseHydratableVideoProject(structuredClone(project))!;
  const [clip] = cameras(restored).filter((item) => item.startTime === 3);
  expect(clip).toBeDefined();
  const expected = quickEditWebcamFrameAt(webcam, hold.frameTime, 8, hold.frameTime)!;
  for (const offset of [0.1, 0.8, 1.8]) {
    const originalHold = quickEditWebcamFrameAt(original, hold.frameTime, 8, 4 + offset)!;
    const editedHold = quickEditWebcamFrameAt(afterCut, hold.frameTime, 8, 3 + offset)!;
    const native = resolveCameraVisualClip(restored, clip!, 3 + offset);
    if (native.type !== 'VIDEO') throw new Error('Expected a converted camera hold');
    expect.soft(originalHold.crop!.zoom).toBeCloseTo(expected.crop!.zoom, 6);
    expect.soft(editedHold.crop!.zoom).toBeCloseTo(expected.crop!.zoom, 6);
    expect.soft(native.cameraAppearance?.zoom).toBeCloseTo(expected.crop!.zoom, 6);
    expect.soft(native.transform.x / restored.width).toBeCloseTo(expected.placement.x, 6);
  }
});

it('requires Native 56 and bounded layout origins before admitting retained camera clocks', () => {
  const input = cameraFixture();
  for (const position of input.document.advancedContent.webcam!.positions)
    position.transition = { type: 'none', duration: 0 };
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    },
  ];
  const project = prepared(input).project;
  const camera = cameras(project).find((clip) => clip.startTime === 4)!;
  expect(project.version).toBe(56);
  expect(parseHydratableVideoProject({ ...project, version: 55 })).toBeNull();
  expect(parseHydratableVideoProject({ ...project, version: 57 })).not.toBeNull();
  expect(parseHydratableVideoProject({ ...project, version: 70 })).not.toBeNull();
  expect(parseHydratableVideoProject({ ...project, version: 71 })).not.toBeNull();
  expect(parseHydratableVideoProject({ ...project, version: 72 })).not.toBeNull();
  expect(parseHydratableVideoProject({ ...project, version: 73 })).toBeNull();
  for (const patch of [
    { time: Number.NaN },
    { time: -86401 },
    { sourceTime: -1 },
    { sourceTime: 86401 },
    { rate: 0 },
    { rate: Number.POSITIVE_INFINITY },
    { unexpected: true },
  ]) {
    const invalid = structuredClone(project);
    const candidate = cameras(invalid).find((clip) => clip.id === camera.id)!;
    Object.assign(candidate.cameraTiming!.layoutClock!, patch);
    expect(parseHydratableVideoProject(invalid)).toBeNull();
  }
  const missing = structuredClone(project);
  Reflect.deleteProperty(cameras(missing)[0]!.cameraTiming!, 'layoutClock');
  expect(parseHydratableVideoProject(missing)).toBeNull();
  const orphan = structuredClone(project);
  Reflect.deleteProperty(cameras(orphan)[0]!.cameraTiming!, 'timeDomain');
  expect(parseHydratableVideoProject(orphan)).toBeNull();
  expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(project)))).not.toBeNull();
});

it('retains the camera clock schema when Gallery also converts a spatial focus effect', async () => {
  const { createQuickEditZoomRegion } = await import('./advanced/zoom');
  const input = cameraFixture();
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    },
  ];
  input.ui.tracks.zoom = true;
  input.document.advancedContent.zoom = {
    enabled: true,
    regions: [
      {
        ...createQuickEditZoomRegion({
          id: 'spatial',
          at: 0,
          duration: 1,
          endMax: input.source.duration,
        }),
        effect: '3d',
        perspective: { enabled: true, rotateX: -12, rotateY: 24, rotateZ: 5, strength: 0.7 },
      },
    ],
  };
  const result = prepared(input).project;
  expect(result.version).toBe(58);
  expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(result)))).not.toBeNull();
});

it('preserves split panes and docked returns at sampled frames through Gallery migration and reload', () => {
  const input = cameraFixture();
  const webcam = input.document.advancedContent.webcam!;
  webcam.split = 'right';
  webcam.positions[0]!.split = 'left';
  webcam.positions[1]!.split = null;
  webcam.positions[2]!.split = 'top';
  const converted = prepared(input).project;
  const reopened = parseHydratableVideoProject(JSON.parse(JSON.stringify(converted)));
  expect(reopened).not.toBeNull();
  for (const project of [converted, reopened!]) {
    for (const clip of cameras(project)) {
      for (const fraction of [0, 0.08, 0.17, 0.32, 0.53, 0.71, 0.94]) {
        const time = clip.startTime + clip.duration * fraction;
        const sourceTime = clip.sourceStart + clip.sourceDuration * fraction;
        const gallery = quickEditWebcamFrameAt(
          webcam,
          sourceTime,
          input.camera.asset.metadata.duration!
        );
        if (!gallery) continue;
        const screen = quickEditWebcamScreenPlacementAt(webcam, sourceTime);
        const native = resolveCameraSplitPresentation(project, clip, time);
        if (!native) {
          expect(screen).toEqual({ x: 0, y: 0, width: 1, height: 1 });
          continue;
        }
        for (const key of ['x', 'y', 'width', 'height'] as const) {
          expect(native.screen[key]).toBeCloseTo(screen[key], 6);
          expect(
            native.camera[key] / (key === 'x' || key === 'width' ? project.width : project.height)
          ).toBeCloseTo(gallery.placement[key], 6);
        }
      }
    }
  }
});

it.each([-2, 0, 2, 20, -20])(
  'matches actual Gallery frame clock, visibility, placement and crop at offset %s across cuts and rates',
  (offset) => {
    const input = cameraFixture();
    const webcam = input.document.advancedContent.webcam!;
    webcam.offsetSeconds = offset;
    const before = structuredClone(input);
    const plan = prepared(input);
    expect(input).toEqual(before);
    expect(plan.project.version).toBe(37);
    expect(isExportReadyVideoProject(plan.project)).toBe(true);
    const reopened = parseHydratableVideoProject(JSON.parse(JSON.stringify(plan.project)));
    expect(reopened).not.toBeNull();
    if (!reopened) throw new Error('Project did not reopen');
    for (const project of [plan.project, reopened]) {
      for (const clip of cameras(project)) {
        for (const fraction of [0, 0.1, 0.3, 0.5, 0.75, 0.95]) {
          const time = clip.startTime + clip.duration * fraction;
          const sourceTime = clip.sourceStart + clip.sourceDuration * fraction;
          const gallery = quickEditWebcamFrameAt(
            webcam,
            sourceTime,
            input.camera.asset.metadata.duration!
          );
          const native = resolveCameraVisualClip(project, clip, time);
          const visible = hasCameraMediaAt(project, clip, time) && native.transform.opacity > 0;
          expect(visible).toBe(gallery !== null);
          expect(getMediaClipSourceTime(clip, time)).toBeCloseTo(sourceTime - offset, 7);
          if (!gallery || native.type !== 'VIDEO') continue;
          for (const key of ['x', 'width'] as const)
            expect(native.transform[key]).toBeCloseTo(gallery.placement[key] * project.width, 7);
          for (const key of ['y', 'height'] as const)
            expect(native.transform[key]).toBeCloseTo(gallery.placement[key] * project.height, 7);
          expect(native.cameraAppearance?.zoom).toBeCloseTo(gallery.crop!.zoom, 7);
          expect(native.cameraAppearance?.panX).toBeCloseTo(gallery.crop!.panX, 7);
          expect(native.cameraAppearance?.panY).toBeCloseTo(gallery.crop!.panY, 7);
        }
      }
    }
  }
);

it('retains every authored setting and removed anchor on each linked retained slice', () => {
  const input = cameraFixture();
  const plan = prepared(input);
  const webcam = input.document.advancedContent.webcam!;
  expect(cameras(plan.project)).toHaveLength(plan.timeline.videoClips.length);
  for (const [index, clip] of cameras(plan.project).entries()) {
    expect(clip.cameraPositions?.map((position) => position.sourceTime)).toEqual([1, 3.5, 5]);
    expect(clip.cameraPositions?.map((position) => position.transition)).toEqual([
      { kind: 'smooth', duration: 4 },
      { kind: 'shrink', duration: 3 },
      { kind: 'instant', duration: 2 },
    ]);
    expect(clip.cameraAppearance).toEqual(webcam.appearance);
    expect(clip.cameraHiddenRanges).toEqual(webcam.hiddenRanges);
    expect(clip.cameraMirrored).toBe(true);
    expect(clip).toMatchObject({
      fitMode: 'COVER',
      shadowIntensity: 45,
      shadowColor: '#123456ff',
      shadowMode: 'BACKDROP',
      muted: true,
    });
    expect(clip.sourceInstanceId).not.toBe(plan.timeline.sourceInstanceId);
    expect(clip.groupId).toBe(plan.timeline.videoClips[index]!.groupId);
    expect(clip.cameraPositions).not.toBe(
      cameras(plan.project)[(index + 1) % cameras(plan.project).length]!.cameraPositions
    );
  }
});

it.each(['disabled', 'basic', 'track-hidden'] as const)(
  'preserves camera data and suppresses the track for %s',
  (mode) => {
    const input = cameraFixture();
    if (mode === 'disabled') input.document.advancedContent.webcam!.enabled = false;
    if (mode === 'basic') input.ui.mode = 'basic';
    if (mode === 'track-hidden') input.ui.tracks.webcam = false;
    const { project } = prepared(input);
    expect(project.tracks.find((track) => track.role === 'CAMERA')?.visible).toBe(false);
    expect(cameras(project)).toHaveLength(3);
    expect(cameras(project)[0]!.cameraPositions).toHaveLength(3);
  }
);

it('assigns deterministic linked groups when the source has no separate audio', () => {
  const input = cameraFixture();
  input.seed.clips = input.seed.clips.filter((clip) => clip.type === 'VIDEO');
  const { project, timeline } = prepared(input);
  for (const [index, camera] of cameras(project).entries()) {
    expect(camera.groupId).toBe(`conversion-1:group:${index}`);
    expect(timeline.videoClips[index]).toMatchObject({
      groupId: camera.groupId,
      linkMode: 'LINKED',
    });
  }
});

it('refuses a missing or mismatched resource and admits a fresh correct retry', () => {
  const input = cameraFixture();
  const before = structuredClone(input);
  const withoutCamera: Parameters<typeof planReviewProjectConversion>[0] = { ...input };
  delete withoutCamera.camera;
  expect(planReviewProjectConversion(withoutCamera)).toMatchObject({
    status: 'blocked',
    issues: [{ kind: 'camera-resources' }],
  });
  expect(
    planReviewProjectConversion({
      ...input,
      camera: { ...input.camera, reviewAssetId: 'project-asset:wrong' },
    })
  ).toMatchObject({ status: 'blocked', issues: [{ kind: 'camera-resources' }] });
  expect(input).toEqual(before);
  expect(prepared(input).status).toBe('prepared');
  delete input.document.advancedContent.webcam;
  expect(planReviewProjectConversion(input)).toMatchObject({
    status: 'blocked',
    issues: [{ kind: 'camera-resources' }],
  });
});

it.each([
  'type',
  'locator',
  'dimensions',
  'duration',
  'track-kind',
  'track-role',
  'asset-id',
  'track-id',
] as const)('refuses invalid camera %s before producing a root', (field) => {
  const input = cameraFixture();
  if (field === 'type') input.camera.asset.type = 'AUDIO';
  if (field === 'locator')
    input.camera.asset.source = { kind: 'project-asset', projectAssetId: 'wrong' };
  if (field === 'dimensions') input.camera.asset.metadata.width = 0;
  if (field === 'duration') input.camera.asset.metadata.duration = 0;
  if (field === 'track-kind') input.camera.track.kind = 'AUDIO';
  if (field === 'track-role') delete input.camera.track.role;
  if (field === 'asset-id') input.camera.asset.id = input.seed.assets[0]!.id;
  if (field === 'track-id') input.camera.track.id = input.seed.tracks[0]!.id;
  expect(planReviewProjectConversion(input)).toMatchObject({
    status: 'blocked',
    issues: [{ kind: 'camera-resources' }],
  });
});

it('admits only neutral seed camera sidecars and does not apply them without Gallery content', () => {
  const input = cameraFixture();
  input.seed = createVideoProjectFromRecording({
    ...input.source,
    recordingId: 'recording',
    filename: 'Original.webm',
    hasAudio: true,
    sidecarVideos: [
      {
        recordingId: 'camera-recording',
        filename: 'Sidecar.webm',
        width: 320,
        height: 240,
        duration: 6,
        mimeType: 'video/webm',
        size: 50,
        trackRole: 'CAMERA',
      },
    ],
  });
  input.seed.id = 'conversion-1';
  const sidecarTrack = input.seed.tracks.find((track) => track.role === 'CAMERA')!;
  const result = prepared(input);
  expect(result.project.assets).toHaveLength(3);
  expect(result.project.tracks.some((track) => track.id === sidecarTrack.id)).toBe(false);
  expect(cameras(result.project)[0]!.assetId).toBe('camera-asset');
  delete input.document.advancedContent.webcam;
  const withoutCamera: Parameters<typeof planReviewProjectConversion>[0] = { ...input };
  delete withoutCamera.camera;
  const without = planReviewProjectConversion(withoutCamera);
  if (without.status !== 'prepared') throw new Error(JSON.stringify(without));
  expect(cameras(without.project)).toEqual([]);
  const seedCamera = input.seed.clips.find((clip) => clip.trackId === sidecarTrack.id)!;
  seedCamera.transform.x += 1;
  expect(planReviewProjectConversion(withoutCamera)).toMatchObject({
    status: 'blocked',
    issues: [{ kind: 'invalid-seed' }],
  });
});

it('requires the schema 32 fence for retained camera timing', () => {
  const { project } = prepared(cameraFixture());
  expect(isExportReadyVideoProject({ ...project, version: 31 })).toBe(false);
  expect(parseHydratableVideoProject({ ...project, version: 31 })).toBeNull();
});

it.each(['rounded', 'soft', 'ellipse', 'circle'] as const)(
  'keeps the %s camera shape without rewriting the authored container',
  (shape) => {
    const input = cameraFixture();
    input.document.advancedContent.webcam!.appearance.shape = shape;
    const { project } = prepared(input);
    const camera = cameras(project)[0]!;
    expect(camera.cameraAppearance?.shape).toBe(shape);
    expect(camera.transform.width).toBe(
      input.document.advancedContent.webcam!.placement.width * project.width
    );
    expect(camera.transform.height).toBe(
      input.document.advancedContent.webcam!.placement.height * project.height
    );
  }
);

it.each(['shrink', 'shift', 'overlay'] as const)(
  'transfers %s geometry, crop and source-clock transitions without weakening schema',
  (behavior) => {
    const input = cameraFixture();
    const webcam = input.document.advancedContent.webcam!;
    webcam.split = 'left';
    webcam.screenBehavior = behavior;
    webcam.positions = [
      {
        id: 'split-move',
        time: 1,
        placement: webcam.placement,
        split: 'top',
        screenBehavior: behavior,
        crop: { zoom: 2, panX: 0.5, panY: -0.5 },
        transition: { type: 'ease-in-out', duration: 1 },
      },
    ];
    const { project } = prepared(input);
    expect(project.version).toBe(46);
    expect(parseHydratableVideoProject({ ...project, version: 45 })).toBeNull();
    const revived = parseHydratableVideoProject(project);
    expect(revived).not.toBeNull();
    for (const camera of cameras(project)) {
      expect(camera.cameraScreenBehavior).toBe(behavior);
      expect(camera.cameraPositions?.[0]?.cameraScreenBehavior).toBe(behavior);
      for (const time of [camera.startTime, camera.startTime + camera.duration / 2]) {
        const sourceTime = getMediaClipSourceTime(camera, time);
        expect(resolveCameraSplitPresentation(project, camera, time)?.screen).toEqual(
          quickEditWebcamScreenPlacementAt(webcam, sourceTime)
        );
      }
    }
  }
);

it.each(['classic', 'angle', 'center', 'nearest-edge'] as const)(
  'transfers %s camera shadow direction with strict Native 47 admission',
  (mode) => {
    const input = cameraFixture();
    input.document.advancedContent.webcam!.shadowDirection = { mode, angle: 225 };
    const { project } = prepared(input);
    expect(project.version).toBe(47);
    for (const camera of cameras(project))
      expect(camera.cameraShadowDirection).toEqual({ mode, angle: 225 });
    expect(parseHydratableVideoProject(project)).not.toBeNull();
    expect(parseHydratableVideoProject({ ...project, version: 46 })).toBeNull();
  }
);

it('holds webcam media with the original video during inserted time and keeps the authored offset', () => {
  const input = cameraFixture();
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    },
  ];
  const plan = prepared(input);
  const camera = cameras(plan.project).find((clip) => clip.startTime === 2)!;
  expect(camera.playbackWindow).toEqual({ offset: 0, extent: 2, holdAt: 0 });
  for (const time of [2, 3, 3.99])
    expect(getVideoClipSourceTime(camera, time)).toBeCloseTo(
      1.98 - (camera.cameraTiming?.offsetSeconds ?? 0)
    );
  expect(cameras(plan.project).find((clip) => clip.startTime === 4)?.sourceStart).toBe(2);
  expect(isExportReadyVideoProject(plan.project)).toBe(true);
});

it('keeps split and docked camera panes on result time after an inserted video section', () => {
  const input = cameraFixture();
  const webcam = input.document.advancedContent.webcam!;
  webcam.split = 'right';
  webcam.hiddenRanges = [];
  webcam.positions = [
    {
      id: 'split',
      time: 3,
      placement: webcam.placement,
      split: 'top',
      transition: { type: 'ease-in-out', duration: 1 },
    },
    {
      id: 'dock',
      time: 5,
      placement: webcam.placement,
      split: null,
      transition: { type: 'none', duration: 0 },
    },
  ];
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    },
  ];
  const expected = {
    ...webcam,
    positions: webcam.positions.map((position) => ({ ...position, time: position.time + 2 })),
  };
  const converted = prepared(input).project;
  const reopened = parseHydratableVideoProject(JSON.parse(JSON.stringify(converted)))!;
  expect(reopened).not.toBeNull();
  for (const project of [converted, reopened]) {
    for (const time of [2.5, 4.5, 5, 5.5, 6.5, 7, 7.5]) {
      const clip = cameras(project).find(
        (item) => item.startTime <= time && time < item.startTime + item.duration
      )!;
      expect(clip).toBeDefined();
      const split = resolveCameraSplitPresentation(project, clip, time);
      expect(split?.screen).toEqual(quickEditWebcamScreenPlacementAt(expected, time));
      const frame = quickEditWebcamFrameAt(expected, time, 20)!;
      for (const key of ['x', 'y', 'width', 'height'] as const)
        expect(
          split!.camera[key] / (key === 'x' || key === 'width' ? project.width : project.height)
        ).toBeCloseTo(frame.placement[key], 6);
    }
  }
});

it('selects, retimes, adds and hides converted camera destinations on their result clock', () => {
  const input = cameraFixture();
  const webcam = input.document.advancedContent.webcam!;
  webcam.hiddenRanges = [];
  webcam.positions = [
    {
      id: 'after-hold',
      time: 3,
      placement: webcam.placement,
      transition: { type: 'none', duration: 0 },
    },
    {
      id: 'rate',
      time: 5,
      placement: webcam.placement,
      transition: { type: 'ease-in-out', duration: 0.25 },
    },
  ];
  input.document.edits = [
    {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.98,
      frameDuration: 0.04,
    },
    {
      id: 'rate',
      kind: 'speed',
      start: 4,
      end: 6,
      requestedStart: 4,
      requestedEnd: 6,
      rate: 2,
      audio: 'speed',
    },
  ];
  const project = prepared(input).project;
  const ordinary = cameras(project).find((clip) => clip.startTime === 4)!;
  const fast = cameras(project).find((clip) => clip.startTime === 6)!;
  expect(cameraPositionSeekTime(project, ordinary.id, 4, 'after-hold')).toBe(5);
  expect(cameraPositionSeekTime(project, fast.id, 6, 'rate')).toBeCloseTo(6.625);
  const changed = editCameraPosition(project, fast.id, 6.5, {
    kind: 'update',
    id: 'rate',
    sourceTime: 6.25,
    transition: { kind: 'smooth', duration: 0.2 },
  });
  expect(
    cameras(changed)
      .find((clip) => clip.id === fast.id)
      ?.cameraPositions?.find((item) => item.id === 'rate')
  ).toMatchObject({ sourceTime: 6.25 });
  expect(cameraPositionSeekTime(changed, fast.id, 6.5, 'rate')).toBeCloseTo(6.45);
  const added = editCameraPosition(changed, fast.id, 6.3, { kind: 'add' });
  expect(
    cameras(added)
      .find((clip) => clip.id === fast.id)
      ?.cameraPositions?.find((item) => Math.abs(item.sourceTime - 6.3) < 1e-7)?.transition.duration
  ).toBe(0.5);
  const hidden = editCameraPosition(added, fast.id, 6.5, { kind: 'hide', start: 6.5, end: 6.9 });
  expect(cameras(hidden).find((clip) => clip.id === fast.id)?.cameraHiddenRanges).toMatchObject([
    { start: 6.5, end: 6.9 },
  ]);
  expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(hidden)))).not.toBeNull();
});

it('transfers split ratio and source pan on both poses without losing transition geometry', () => {
  const input = cameraFixture();
  const webcam = input.document.advancedContent.webcam!;
  webcam.split = 'left';
  webcam.screenBehavior = 'shift';
  webcam.splitFraming = { ratio: '1/4', screenPan: { x: 1, y: 0 } };
  webcam.positions = [
    {
      id: 'split-move',
      time: 1,
      placement: webcam.placement,
      split: 'top',
      screenBehavior: 'shift',
      splitFraming: { ratio: '1/3', screenPan: { x: 0, y: -1 } },
      transition: { type: 'ease-in-out', duration: 1 },
    },
  ];
  const { project } = prepared(input);
  expect(project.version).toBe(59);
  expect(parseHydratableVideoProject({ ...project, version: 58 })).toBeNull();
  expect(parseHydratableVideoProject(project)).not.toBeNull();
  const camera = cameras(project)[0]!;
  expect(camera.cameraSplitFraming).toEqual(webcam.splitFraming);
  expect(camera.cameraSplitFraming?.screenPan).not.toBe(webcam.splitFraming.screenPan);
  expect(camera.cameraPositions?.[0]?.cameraSplitFraming).toEqual(
    webcam.positions[0]!.splitFraming
  );
  for (const time of [0.5, 1, 1.5, 2, 2.5]) {
    expect(resolveCameraSplitPresentation(project, camera, time)?.screen).toEqual(
      quickEditWebcamScreenPlacementAt(webcam, time)
    );
  }
});
