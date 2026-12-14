import { createShapeClip } from '../../../../features/video/project/factories/overlay-clip';
import { undoVideoEditorProjectHistory, redoVideoEditorProjectHistory } from '../../history';
import { splitProjectClipsAtTime } from '../clip-timeline/split';
import { animatedTitleSample } from '../../../../features/video/project/text/animated-title';
import { reviewBuiltinTextTemplates } from '../../../../features/video/review/annotation-effects/text-templates';
import { expect, it } from 'vitest';
import {
  VideoMediaFitMode,
  VideoOverlayTemplateKind,
  VideoProjectClipType,
  VideoProjectShapeType,
} from '../../../../features/video/project/types';
import { createProjectWithMediaTrack, getAnnotationClipId } from './content.test-support';
import { createVideoEditorProjectTestStore } from '../test-store.test-support';
import type { VideoEditorProjectState } from '../contracts';

function createContentStore() {
  return createVideoEditorProjectTestStore();
}

function expectAnnotationMutationResult(
  store: ReturnType<typeof createContentStore>,
  annotationClipId: string
): void {
  const clip = store.getState().project?.clips.find((item) => item.id === annotationClipId);
  expect(clip).toEqual(
    expect.objectContaining({
      calloutDecor: expect.objectContaining({
        markerKind: 'RING',
      }),
      direction: 'DOWN',
      introAnimation: 'SHIMMER_ENTRY',
      introDurationMs: 0,
      leaderLine: expect.objectContaining({
        length: 7680,
        style: 'ELBOW',
        thickness: 1,
      }),
      outroDurationMs: 5000,
      target: 'POINT',
      targetPoint: { x: 0, y: 7680 },
      style: expect.objectContaining({
        accentColor: '#101010',
        badgeTextColor: '#222222',
        borderRadius: 64,
        depthAmount: 0,
        headlineColor: '#f8f8f8',
        padding: 80,
        shimmerAmount: 1,
        sublineColor: '#cfcfcf',
      }),
      type: VideoProjectClipType.ANNOTATION,
    })
  );
  expect(clip && 'content' in clip ? clip.content.headline : null).toBe('Updated title');
  expect(clip && 'content' in clip ? clip.content.subline : null).toBe('Generated subline');
  expect(clip && 'templateControlValues' in clip ? clip.templateControlValues : null).toEqual({
    headline: 'Generated headline',
  });
  expect(clip && 'templateRef' in clip ? clip.templateRef : null).toEqual({
    packId: 'custom.pack',
    templateId: 'custom-title',
  });
}

it('updates fit mode and clamps fit scale percent for media clips', () => {
  const store = createContentStore();
  store.getState().setProject(createProjectWithMediaTrack());

  store.getState().updateMediaClipFitMode('clip-video', VideoMediaFitMode.COVER);
  store.getState().updateMediaClipFitScalePercent('clip-video', 80);
  store.getState().updateMediaClipFitScalePercent('clip-video', 999);
  store.getState().updateMediaClipFitScalePercent('clip-video', Number.NaN);
  store.getState().updateMediaClipFitScalePercent('clip-video', -5);

  const clip = store.getState().project?.clips.find((item) => item.id === 'clip-video');
  expect(clip).toEqual(
    expect.objectContaining({
      fitMode: VideoMediaFitMode.COVER,
      fitScalePercent: 1,
    })
  );
  expect(clip?.transform.width).toBe(19);
});

it('updates textual content and style through the split text style owner', () => {
  const store = createContentStore();
  const project = createProjectWithMediaTrack();
  const initialShape = createShapeClip(
    project.tracks[1]!.id,
    project.width,
    project.height,
    0,
    VideoProjectShapeType.RECTANGLE
  );
  store.getState().setProject({ ...project, clips: [...project.clips, initialShape] });
  const shapeClipId = initialShape.id;

  store.getState().updateTextClipContent('clip-text', 'Updated text');
  store.getState().updateTextClipStyle('clip-text', {
    borderWidth: 99,
    fontSize: 999,
    fontWeight: 5,
    lineHeight: 10,
    padding: Number.NaN,
  });
  store.getState().updateTextClipStyle('clip-text', { fontSize: Number.NaN });
  store.getState().updateShapeClipStyle(shapeClipId!, {
    borderRadius: -5,
    fillColor: '#abcdef',
    strokeWidth: 999,
  });

  const textClip = store.getState().project?.clips.find((item) => item.id === 'clip-text');
  const shapeClip = store.getState().project?.clips.find((item) => item.id === shapeClipId);

  expect(textClip).toEqual(
    expect.objectContaining({
      text: 'Updated text',
      style: expect.objectContaining({
        borderWidth: 32,
        fontSize: 160,
        fontWeight: 100,
        lineHeight: 2.4,
        padding: 0,
      }),
    })
  );
  expect(shapeClip).toEqual(
    expect.objectContaining({
      style: expect.objectContaining({ borderRadius: 0, fillColor: '#abcdef', strokeWidth: 32 }),
    })
  );
});

it('updates annotation content, style, and template fields through the shared clip property seam', () => {
  const store = createContentStore();
  store.getState().setProject(createProjectWithMediaTrack());
  const annotationClipId = getAnnotationClipId(store.getState().project);

  store.getState().updateAnnotationClipContent(annotationClipId, { headline: 'Updated title' });
  store.getState().updateAnnotationClipStyle(annotationClipId, {
    accentColor: '#ffaa00',
    badgeTextColor: '#222222',
    blurAmount: Number.NaN,
    borderRadius: 999,
    depthAmount: -1,
    headlineColor: '#f8f8f8',
    padding: 999,
    shimmerAmount: 9,
    sublineColor: '#cfcfcf',
  });
  store.getState().updateAnnotationClipTemplate(annotationClipId, {
    calloutDecor: { markerKind: 'RING' },
    content: { subline: 'Generated subline' },
    direction: 'DOWN',
    introAnimation: 'SHIMMER_ENTRY',
    introDurationMs: -100,
    leaderLine: { length: 999999, style: 'ELBOW', thickness: 0 },
    outroDurationMs: 999999,
    style: { accentColor: '#101010' },
    target: 'POINT',
    targetPoint: { x: -30, y: 999999 },
    templateControlValues: { headline: 'Generated headline' },
    templateRef: { packId: 'custom.pack', templateId: 'custom-title' },
    templateSnapshot: {
      capturedAtSchemaVersion: 1,
      controls: { headline: 'Generated headline' },
      templateRef: { packId: 'custom.pack', templateId: 'custom-title' },
    },
  });
  expectAnnotationMutationResult(store, annotationClipId);
});

it('reapplies annotation template defaults when the template kind changes', () => {
  const store = createContentStore();
  store.getState().setProject(createProjectWithMediaTrack());
  const annotationClipId = getAnnotationClipId(store.getState().project);

  store.getState().updateAnnotationClipContent(annotationClipId, { headline: 'Pinned callout' });
  store.getState().updateAnnotationClipTemplate(annotationClipId, {
    templateKind: VideoOverlayTemplateKind.CALLOUT_CARD,
  });

  const clip = store.getState().project?.clips.find((item) => item.id === annotationClipId);
  expect(clip).toEqual(
    expect.objectContaining({
      direction: 'RIGHT',
      introAnimation: 'CONNECTOR_DRAW',
      motionFamily: 'FRAME_TRACE',
      renderFamily: 'FRAME',
      target: 'RECT',
      templateKind: VideoOverlayTemplateKind.CALLOUT_CARD,
      type: VideoProjectClipType.ANNOTATION,
    })
  );
  expect(clip?.transform.y).toBeLessThan(200);
  expect(clip && 'content' in clip ? clip.content.headline : null).toBe('Pinned callout');
});

it('supports style swaps that preserve placement, target, and timing overrides', () => {
  const store = createContentStore();
  store.getState().setProject(createProjectWithMediaTrack());
  const annotationClipId = getAnnotationClipId(store.getState().project);

  store.getState().updateAnnotationClipTemplate(annotationClipId, {
    target: 'POINT',
    targetPoint: { x: 320, y: 180 },
  });
  store.getState().updateAnnotationClipTemplate(annotationClipId, {
    direction: 'DOWN',
    introDurationMs: 180,
    outroDurationMs: 640,
  });

  const beforeSwap = store
    .getState()
    .project?.clips.find((item) => item.id === annotationClipId) as
    | Extract<
        NonNullable<VideoEditorProjectState['project']>['clips'][number],
        { type: 'ANNOTATION' }
      >
    | undefined;

  store.getState().updateAnnotationClipTemplate(annotationClipId, {
    preservePlacementOnTemplateChange: true,
    templateKind: VideoOverlayTemplateKind.POINTER_LABEL,
  });

  const clip = store.getState().project?.clips.find((item) => item.id === annotationClipId);
  expect(clip).toEqual(
    expect.objectContaining({
      direction: 'DOWN',
      introDurationMs: 180,
      outroDurationMs: 640,
      target: 'POINT',
      targetPoint: { x: 320, y: 180 },
      templateKind: VideoOverlayTemplateKind.POINTER_LABEL,
      transform: beforeSwap?.transform,
      type: VideoProjectClipType.ANNOTATION,
    })
  );
});

it('retains the title clock on a preset edit and refuses stale, invalid and locked changes', () => {
  const store = createContentStore();
  store.getState().setProject(createProjectWithMediaTrack());
  const read = () =>
    store.getState().project!.clips.find((c) => c.type === 'TEXT' && c.id === 'clip-text');
  const settings = { ...reviewBuiltinTextTemplates.marker, enabled: true };
  const apply = store.getState().updateTextClipStyle;
  apply('clip-text', { animatedTitle: { previous: undefined, settings } });
  const selected = read()!;
  if (selected.type !== 'TEXT' || !selected.title) throw new Error('Missing title');
  const split = splitProjectClipsAtTime(
    store.getState().project!,
    selected.id,
    selected.startTime + 0.75
  );
  const tail = split.clips.find((c) => c.type === 'TEXT' && c.id !== selected.id && c.title);
  if (tail?.type !== 'TEXT') throw new Error('Missing trailing title');
  expect(animatedTitleSample(tail, tail.startTime + 0.25, split)?.time).toBeCloseTo(1, 7);
  const previous = selected.title;
  expect(previous).toMatchObject({
    duration: 2,
    rate: 1,
    offset: 0,
    entrance: { preset: 'cascade' },
  });
  const patch = { animatedTitle: { previous, settings: { ...settings, fontSize: 0.2 } } };
  apply('clip-text', patch);
  expect(read()).toMatchObject({ title: { ...previous, fontSize: 0.2 } });
  const changed = read()!;
  apply('clip-text', { animatedTitle: { previous, settings } });
  expect(read()).toEqual(changed);
  if (changed.type !== 'TEXT') throw new Error();
  apply('clip-text', {
    animatedTitle: { previous: changed.title, settings: { ...settings, fontSize: 3 } },
  });
  store.getState().convertTextClipToAnnotation('clip-text', VideoOverlayTemplateKind.TITLE_REVEAL);
  expect(read()).toEqual(changed);
  store.getState().updateTextClipContent('clip-text', 'x'.repeat(4097));
  expect(read()).toEqual(changed);
  const project = store.getState().project!;
  store
    .getState()
    .setProject({ ...project, tracks: project.tracks.map((t) => ({ ...t, locked: true })) });
  apply('clip-text', { animatedTitle: { previous: changed.title, settings } });
  expect(read()).toEqual(changed);
});

it('edits transferred shape curves without changing the clock, other channels or a newer revision', () => {
  const store = createContentStore();
  const project = createProjectWithMediaTrack();
  const initialShape = createShapeClip(
    project.tracks[1]!.id,
    project.width,
    project.height,
    0,
    VideoProjectShapeType.RECTANGLE
  );
  store.getState().setProject({ ...project, clips: [...project.clips, initialShape] });
  const id = initialShape.id;
  const base = store.getState().project!;
  const previous = {
    id: 'area',
    duration: 2,
    enabled: true,
    fullFrame: false,
    keys: {
      x: [{ id: 'p', at: 0.25, value: 0.3, transition: 'linear' as const }],
      opacity: [{ id: 'o', at: 0.5, value: 0.9, transition: 'hold' as const }],
    },
  };
  store.getState().setProject({
    ...base,
    clips: base.clips.map((c) =>
      c.id === id && c.type === 'SHAPE' ? { ...c, rectangle: previous } : c
    ),
  });
  const current = () => {
    const shape = store.getState().project!.clips.find((c) => c.id === id);
    if (shape?.type !== 'SHAPE' || !shape.rectangle) throw Error('Missing rectangle');
    return shape.rectangle;
  };
  const apply = store.getState().updateShapeClipStyle;
  const edit = {
    property: 'x' as const,
    at: 0.25,
    value: 0.45,
    transition: 'ease-in-out' as const,
    previous,
  };
  apply(id, { rectanglePoint: edit });
  const changed = current();
  expect(changed.keys?.x).toEqual([{ id: 'p', at: 0.25, value: 0.45, transition: 'ease-in-out' }]);
  expect(changed.keys?.opacity).toEqual(previous.keys.opacity);
  const undo = undoVideoEditorProjectHistory(
    store.getState().projectHistory,
    store.getState().project!
  );
  if (undo?.status !== 'applied') throw Error('Missing history');
  expect(undo.project.clips.find((c) => c.id === id)).toMatchObject({ rectangle: previous });
  const redo = redoVideoEditorProjectHistory(undo.history, undo.project);
  if (redo?.status !== 'applied') throw Error('Missing redo');
  expect(redo.project.clips.find((c) => c.id === id)).toMatchObject({ rectangle: changed });
  for (const patch of [
    { value: 0.1 },
    { previous: changed, value: 7 },
    { previous: changed, at: 3 },
  ]) {
    apply(id, { rectanglePoint: { ...edit, ...patch } });
    expect(current()).toEqual(changed);
  }
  apply(id, { rectanglePoint: { ...edit, at: 1, previous: changed } });
  expect(current().keys?.x).toHaveLength(2);
  apply(id, { rectanglePoint: { ...edit, at: 1, value: null, previous: current() } });
  expect(current()).toEqual(changed);
  const now = store.getState().project!;
  apply(id, { rectanglePoint: { ...edit, value: null, previous: changed } });
  const removed = store.getState().project!;
  expect(removed.clips.find((c) => c.id === id)).toMatchObject({
    transform: { x: now.width * 0.45 },
    rectangle: { keys: { opacity: previous.keys.opacity } },
  });
  expect(current().keys?.x).toBeUndefined();
  const back = undoVideoEditorProjectHistory(store.getState().projectHistory, removed);
  if (back?.status !== 'applied') throw Error('Missing deletion');
  expect(back.project.clips.find((c) => c.id === id)).toMatchObject({ rectangle: changed });
  const again = redoVideoEditorProjectHistory(back.history, back.project);
  if (again?.status !== 'applied') throw Error('Missing redo');
  expect(again.project.clips.find((c) => c.id === id)).toEqual(
    removed.clips.find((c) => c.id === id)
  );
  apply(id, { rectanglePoint: { property: 'opacity', at: 0.5, value: null, previous: current() } });
  expect(store.getState().project!.clips.find((c) => c.id === id)).toMatchObject({
    transform: { opacity: 0.9, x: now.width * 0.45 },
  });
  expect(current().keys).toBeUndefined();
  store.getState().setProject({ ...now, tracks: now.tracks.map((t) => ({ ...t, locked: true })) });
  apply(id, { rectanglePoint: { ...edit, value: null, previous: changed } });
  expect(current()).toEqual(changed);
});

it('releases the title at the current keyed shape position and refuses stale or locked reparenting', () => {
  const store = createContentStore();
  const project = createProjectWithMediaTrack();
  const clip = createShapeClip(
    project.tracks[1]!.id,
    project.width,
    project.height,
    0,
    VideoProjectShapeType.RECTANGLE
  );
  store.getState().setProject({
    ...project,
    clips: [
      ...project.clips,
      {
        ...clip,
        duration: 3,
        rectangle: {
          id: 'row',
          duration: 3,
          enabled: true,
          fullFrame: false,
          keys: {
            x: [
              { id: 'p', at: 1, value: 0, transition: 'linear' },
              { id: 'q', at: 2, value: 0.1, transition: 'linear' },
            ],
          },
        },
      },
    ],
  });
  const read = () => {
    const item = store.getState().project!.clips.find((c) => c.id === 'clip-text');
    if (item?.type !== 'TEXT') throw Error('missing title');
    return item;
  };
  const apply = store.getState().updateTextClipStyle;
  const settings = { ...reviewBuiltinTextTemplates.marker, enabled: true };
  apply('clip-text', { animatedTitle: { previous: undefined, settings } });
  const before = read();
  store.setState({ currentTime: 1 });
  apply('clip-text', { animatedTitle: { previous: before.title, settings, parentId: clip.id } });
  const linked = read();
  expect(linked.title?.parent?.id).toBe(clip.id);
  store.setState({ currentTime: 2 });
  apply('clip-text', { animatedTitle: { previous: before.title, settings, parentId: null } });
  expect(read()).toEqual(linked);
  apply('clip-text', { animatedTitle: { previous: linked.title, settings, parentId: null } });
  const detached = read();
  expect(detached.title?.parent).toBeUndefined();
  expect(detached.title?.clipToBox).toBe(true);
  expect(detached.transform.x).toBeCloseTo(before.transform.x + project.width * 0.1, 7);
  const updated = store.getState().project!;
  store
    .getState()
    .setProject({ ...updated, tracks: updated.tracks.map((t) => ({ ...t, locked: true })) });
  apply('clip-text', { animatedTitle: { previous: detached.title, settings, parentId: clip.id } });
  expect(read()).toEqual(detached);
});
