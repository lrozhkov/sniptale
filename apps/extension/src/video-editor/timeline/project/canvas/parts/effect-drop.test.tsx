// @vitest-environment jsdom
import { createTextClip } from '../../../../../features/video/project/factories/overlay-clip';
import type React from 'react';
import { expect, it, vi } from 'vitest';
import { createTrackEffectDropHandlers } from './effect-drop';
import { createEmptyVideoProject } from '../../../../../features/video/project/factories/creation';
import { createTimelineProjection } from '../../interaction-state/projection';
import { VIDEO_EDITOR_EFFECT_DOCUMENT_DRAG_MIME } from '../../../../contracts/effect-document-drag';

function event(kind: 'standalone' | 'targetEffect' | 'transition') {
  const lane = document.createElement('div');
  lane.getBoundingClientRect = () => ({ left: 100 }) as DOMRect;
  return {
    clientX: 200,
    currentTarget: lane,
    target: lane,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    dataTransfer: {
      types: [VIDEO_EDITOR_EFFECT_DOCUMENT_DRAG_MIME],
      getData: () => JSON.stringify({ packId: 'pack', documentId: 'doc', kind }),
    },
  } as unknown as React.DragEvent<HTMLDivElement>;
}
it('routes an annotation to its hovered track and scrolled time without seeking', () => {
  const project = createEmptyVideoProject('drop');
  const onDrop = vi.fn();
  const handlers = createTrackEffectDropHandlers({
    project,
    track: project.tracks[0]!,
    pixelsPerSecond: 50,
    projection: createTimelineProjection({
      extentSeconds: 50,
      pixelsPerSecond: 50,
      viewportWidth: 500,
      startTime: 10,
    }),
    onDrop,
    onHighlight: vi.fn(),
  });
  const e = event('standalone');
  expect(handlers.onDragOver(e)).toBe(true);
  handlers.onDrop(e);
  expect(onDrop).toHaveBeenCalledWith(
    { packId: 'pack', documentId: 'doc', kind: 'standalone' },
    { kind: 'scene' },
    12,
    project.tracks[0]!.id,
    null
  );
});
it('rejects locked/audio tracks and transitions on blank lanes; blank video lanes target their track', () => {
  const project = createEmptyVideoProject('drop');
  const onDrop = vi.fn();
  for (const patch of [{ locked: true }, { kind: 'AUDIO' as const }]) {
    const h = createTrackEffectDropHandlers({
      project,
      track: { ...project.tracks[0]!, ...patch },
      pixelsPerSecond: 50,
      onDrop,
      onHighlight: vi.fn(),
    });
    h.onDrop(event('standalone'));
  }
  const h = createTrackEffectDropHandlers({
    project,
    track: project.tracks[0]!,
    pixelsPerSecond: 50,
    onDrop,
    onHighlight: vi.fn(),
  });
  h.onDrop(event('transition'));
  expect(onDrop).not.toHaveBeenCalled();
  h.onDrop(event('targetEffect'));
  expect(onDrop).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'targetEffect' }),
    { kind: 'track', trackId: project.tracks[0]!.id },
    2
  );
});

it('applies video effects to the actual clip under the pointer', async () => {
  const { createVideoClip } =
    await import('../../../../../features/video/project/timeline/project-meta.test.helpers');
  const project = createEmptyVideoProject('FX');
  project.clips = [createVideoClip({ id: 'video', trackId: project.tracks[0]!.id, startTime: 2 })];
  const onDrop = vi.fn();
  const onHighlight = vi.fn();
  const h = createTrackEffectDropHandlers({
    project,
    track: project.tracks[0]!,
    pixelsPerSecond: 50,
    dragKind: 'targetEffect',
    onDrop,
    onHighlight,
  });
  const e = event('targetEffect');
  const clip = document.createElement('div');
  clip.setAttribute('data-project-timeline-clip', 'video');
  Object.defineProperty(e, 'target', { value: clip });
  h.onDragOver(e);
  expect(onHighlight).toHaveBeenLastCalledWith(project.tracks[0]!.id, 'video');
  h.onDragOver(event('targetEffect'));
  expect(onHighlight).toHaveBeenLastCalledWith(project.tracks[0]!.id, null);
  h.onDragOver(e);
  h.onDrop(e);
  expect(onHighlight).toHaveBeenLastCalledWith(null);
  expect(onDrop).toHaveBeenCalledWith(
    { packId: 'pack', documentId: 'doc', kind: 'targetEffect' },
    { kind: 'clip', clipId: 'video' },
    2
  );
});

it('resolves tools at the hovered clip and projected time, refusing stale, locked and blank drops', () => {
  const project = createEmptyVideoProject('tools');
  const track = project.tracks[0]!;
  project.clips.push({
    ...createTextClip(track.id, project.width, project.height, 10),
    id: 'hovered',
  });
  const drag = event('targetEffect');
  const node = document.createElement('div');
  node.dataset['projectTimelineClip'] = 'hovered';
  Object.defineProperty(drag, 'target', { value: node });
  const tool = {
    kind: 'clipTool' as const,
    resolve: vi.fn<() => null | { apply: () => void }>(() => ({ apply: vi.fn() })),
    drop: vi.fn(),
  };
  const onHighlight = vi.fn();
  const handlers = createTrackEffectDropHandlers({
    project,
    track,
    pixelsPerSecond: 50,
    tool,
    onDrop: undefined,
    onHighlight,
    projection: createTimelineProjection({
      extentSeconds: 50,
      pixelsPerSecond: 50,
      viewportWidth: 500,
      startTime: 10,
    }),
  });
  handlers.onDragOver(drag);
  expect(onHighlight).toHaveBeenCalledWith(track.id, 'hovered');
  handlers.onDrop(drag);
  expect(tool.drop).toHaveBeenCalledWith(drag, { kind: 'clip', clipId: 'hovered' }, 12);
  handlers.onDrop(event('standalone'));
  tool.resolve.mockReturnValue(null);
  handlers.onDrop(drag);
  tool.resolve.mockReturnValue({ apply: vi.fn() });
  track.locked = true;
  createTrackEffectDropHandlers({
    project,
    track,
    pixelsPerSecond: 50,
    tool,
    onDrop: undefined,
    onHighlight,
  }).onDrop(drag);
  expect(tool.drop).toHaveBeenCalledTimes(1);
});

it('allows a built-in filter on camera video and preserves camera locks and document restrictions', async () => {
  const project = createEmptyVideoProject('camera');
  const track = project.tracks[0]!;
  track.role = 'CAMERA';
  const { createVideoClip } =
    await import('../../../../../features/video/project/timeline/project-meta.test.helpers');
  project.clips.push(createVideoClip({ trackId: track.id, id: 'camera' }));
  const e = event('targetEffect');
  const node = document.createElement('div');
  node.dataset['projectTimelineClip'] = 'camera';
  Object.defineProperty(e, 'target', { value: node });
  const tool = {
    kind: 'clipTool' as const,
    resolve: vi.fn(() => ({ apply: vi.fn() })),
    drop: vi.fn(),
  };
  const args = { project, track, pixelsPerSecond: 50, onDrop: vi.fn(), onHighlight: vi.fn() };
  createTrackEffectDropHandlers({ ...args, tool }).onDrop(e);
  expect(tool.drop).toHaveBeenCalledWith(e, { kind: 'clip', clipId: 'camera' }, 2);
  track.locked = true;
  createTrackEffectDropHandlers({ ...args, tool }).onDrop(e);
  expect(tool.drop).toHaveBeenCalledTimes(1);
  track.locked = false;
  createTrackEffectDropHandlers(args).onDrop(e);
  expect(args.onDrop).not.toHaveBeenCalled();
});
