import { expect, it } from 'vitest';
import { createSourceImageFilter } from '../../../../features/image-filters/contract';
import { parseHydratableVideoProject } from '../../../../features/video/project/validation';
import { normalizeClip } from '../../../../features/video/project/hydration/clip';
import { undoVideoEditorProjectHistory, redoVideoEditorProjectHistory } from '../../history';
import { createProjectWithMediaTrack } from './content.test-support';
import { createVideoEditorProjectTestStore } from '../test-store.test-support';
it('keeps source filters in the existing project history and restores them through reopen', () => {
  const store = createVideoEditorProjectTestStore();
  store.getState().setProject(createProjectWithMediaTrack());
  const stack = {
    version: 1 as const,
    filters: [
      createSourceImageFilter('color', 'color'),
      createSourceImageFilter('bloom', 'bloom'),
      ...(['monochrome', 'sepia', 'sharpen', 'pixelate', 'vignette', 'grain'] as const).map(
        (kind) => createSourceImageFilter(kind, kind)
      ),
      { ...createSourceImageFilter('blur', 'blur'), enabled: false },
    ],
  };
  const before = structuredClone(stack);
  store.getState().editMediaClip('clip-video', { kind: 'source-filters', stack });
  const after = store.getState().project!;
  expect(after.version).toBe(52);
  expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(after)))).toEqual(after);
  const clip = after.clips.find((item) => item.id === 'clip-video')!;
  expect(normalizeClip(clip, new Map())).toHaveProperty('sourceFilters', stack);
  expect('sourceFilters' in clip && clip.sourceFilters).not.toBe(stack);
  const undo = undoVideoEditorProjectHistory(store.getState().projectHistory, after);
  if (undo?.status !== 'applied') throw new Error('Expected Undo');
  expect(undo.project.clips.find((item) => item.id === clip.id)).not.toHaveProperty(
    'sourceFilters'
  );
  const redo = redoVideoEditorProjectHistory(undo.history, undo.project);
  if (redo?.status !== 'applied') throw new Error('Expected Redo');
  expect(redo.project.clips.find((item) => item.id === clip.id)).toHaveProperty(
    'sourceFilters',
    stack
  );
  store.getState().editMediaClip('clip-video', { kind: 'source-filters', stack: null });
  expect(store.getState().project!.clips.find((item) => item.id === clip.id)).not.toHaveProperty(
    'sourceFilters'
  );
  expect(store.getState().project!.version).toBe(52);
  expect(stack).toEqual(before);
});
it('refuses unavailable source filter edits without changing project history', () => {
  const store = createVideoEditorProjectTestStore();
  store.getState().setProject(createProjectWithMediaTrack());
  const stack = { version: 1 as const, filters: [createSourceImageFilter('blur', 'blur')] };
  const invalid = structuredClone(stack);
  Object.defineProperty(invalid, 'version', { value: 2 });
  const before = store.getState().project,
    history = store.getState().projectHistory;
  for (const id of ['clip-image', 'clip-text', 'missing'])
    store.getState().editMediaClip(id, { kind: 'source-filters', stack });
  store.getState().editMediaClip('clip-video', { kind: 'source-filters', stack: invalid });
  expect(store.getState().project).toBe(before);
  expect(store.getState().projectHistory).toBe(history);
  if (!before) throw new Error('Expected project');
  store.setState({
    project: { ...before, tracks: before.tracks.map((track) => ({ ...track, locked: true })) },
  });
  const locked = store.getState().project;
  store.getState().editMediaClip('clip-video', { kind: 'source-filters', stack });
  expect(store.getState().project).toBe(locked);
  expect(store.getState().projectHistory).toBe(history);
});
it('edits source intervals atomically and rejects stale, overlapping and unavailable image edits', () => {
  const store = createVideoEditorProjectTestStore();
  store.getState().setProject(createProjectWithMediaTrack());
  const styles = [
    { id: 'one', start: 0, end: 1, sourceFilters: null },
    { id: 'two', start: 1, end: 2, windowHeader: null },
  ];
  const edit = store.getState().editMediaClip;
  edit('clip-video', { kind: 'source-styles', previous: undefined, styles });
  const after = store.getState().project!;
  expect(after.clips.find((c) => c.id === 'clip-video')).toHaveProperty('sourceStyles', styles);
  expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(after)))).toEqual(after);
  const history = store.getState().projectHistory;
  edit('clip-video', { kind: 'source-styles', previous: undefined, styles: [] });
  edit('clip-video', {
    kind: 'source-styles',
    previous: styles,
    styles: [...styles, { id: 'three', start: 1, end: 3 }],
  });
  edit('clip-video', {
    kind: 'source-styles',
    previous: styles,
    styles: [
      {
        ...styles[0]!,
        background: {
          fill: { kind: 'image', assetId: 'missing' },
          layout: { padding: 0, windowCornerRadius: 0 },
        },
      },
    ],
  });
  expect(store.getState().project).toBe(after);
  expect(store.getState().projectHistory).toBe(history);
  edit('clip-video', { kind: 'source-styles', previous: styles, styles: [] });
  const removed = store.getState().project!;
  expect(removed.clips.find((c) => c.id === 'clip-video')).not.toHaveProperty('sourceStyles');
  const undo = undoVideoEditorProjectHistory(store.getState().projectHistory, removed);
  if (undo?.status !== 'applied') throw new Error('Expected undo');
  expect(undo.project.clips).toEqual(after.clips);
});

it('binds a manual path to one local insertion and rejects a stale or locked cursor command', () => {
  const store = createVideoEditorProjectTestStore();
  const project = createProjectWithMediaTrack();
  const clip = project.clips.find((item) => item.type === 'VIDEO')!;
  const duplicate = { ...clip, id: 'duplicate', startTime: clip.startTime + clip.duration };
  store.getState().setProject({
    ...project,
    duration: Math.max(project.duration, duplicate.startTime + duplicate.duration),
    clips: [...project.clips, duplicate],
  });
  const edit = store.getState().editMediaClip;
  const value = {
    cursorEnabled: true,
    cursorMotions: [
      {
        id: 'motion',
        start: 0,
        end: 2,
        shape: 'pointer' as const,
        size: 48,
        color: '#ffffff',
        outline: '#000000',
        enabled: true,
        shadow: false,
        easing: 'smooth' as const,
        inherit: { appearance: true as const },
        points: [
          { id: 'one', at: 0, x: 0.1, y: 0.2, easing: 'hold' as const },
          { id: 'two', at: 1, x: 0.8, y: 0.6 },
        ],
      },
    ],
  };
  const command = {
    kind: 'source-cursor' as const,
    sourceInstanceId: clip.id,
    previous: undefined,
    value,
  };
  edit(clip.id, command);
  const after = store.getState().project!;
  expect(after.sourceInteractionDocuments?.[0]).toMatchObject({
    ...value,
    binding: { sourceInstanceId: clip.id },
  });
  expect(after.clips.find((item) => item.id === 'duplicate')).not.toHaveProperty(
    'sourceInstanceId'
  );
  expect(parseHydratableVideoProject(JSON.parse(JSON.stringify(after)))).toEqual(after);
  const hide = { ...command, value: { ...value, cursorEnabled: false } };
  edit(clip.id, hide);
  edit(duplicate.id, hide);
  edit(clip.id, {
    ...command,
    previous: value,
    value: { ...value, cursorMotions: [...value.cursorMotions, ...value.cursorMotions] },
  });
  expect(store.getState().project).toBe(after);
  const locked = { ...after, tracks: after.tracks.map((track) => ({ ...track, locked: true })) };
  store.setState({ project: locked });
  edit(clip.id, { ...hide, previous: value });
  expect(store.getState().project).toBe(locked);
});
