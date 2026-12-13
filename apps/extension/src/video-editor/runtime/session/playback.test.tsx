import type { VideoEditorSplitTarget } from '../../contracts/selection';
// @vitest-environment jsdom
import { type VideoProjectActionOccurrence } from '../../../features/video/project/action-occurrences';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '../../../features/video/project/factories/creation';
import type { VideoEditorPlaybackRange } from '../../interaction/playback/range';
import type { VideoEditorPlacementMode } from '../../contracts/placement';
import { VideoEditorSelectionKind, type VideoEditorSelection } from '../../contracts/selection';
import {
  VideoClipLinkMode,
  VideoClipTransitionKind,
  VideoMediaFitMode,
  VideoProjectClipType,
  type VideoProjectVideoClip,
} from '../../../features/video/project/types';

function createVideoClip(trackId: string): VideoProjectVideoClip {
  return {
    id: 'clip-1',
    trackId,
    type: VideoProjectClipType.VIDEO,
    name: 'Clip 1',
    groupId: null,
    linkMode: VideoClipLinkMode.DETACHED,
    startTime: 0,
    duration: 1,
    muted: false,
    volume: 1,
    fadeInMs: 0,
    fadeOutMs: 0,
    transitionIn: VideoClipTransitionKind.NONE,
    transitionOut: VideoClipTransitionKind.NONE,
    transform: {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      opacity: 1,
    },
    assetId: 'asset-1',
    fitMode: VideoMediaFitMode.CONTAIN,
    sourceStart: 0,
    sourceDuration: 1,
  };
}

async function importPlaybackHook() {
  return (await import('./playback')).useVideoEditorPlayback;
}

interface PlaybackHarnessProps {
  clearPlacementMode: () => void;
  currentTime: number;
  deleteActionEvent: (actionEventId: string) => void;
  deleteClip: (clipId: string | readonly string[]) => void;
  deleteCursorSample: (sampleId: string) => void;
  deleteEffectInstance?: (effectInstanceId: string) => void;
  deleteMotionRegion: (motionRegionId: string) => void;
  deleteObjectTrack: (objectTrackId: string) => void;
  duplicateClip?: (clipId: string) => void;
  isPlaying: boolean;
  playbackRange?: VideoEditorPlaybackRange | null;
  placementMode?: VideoEditorPlacementMode | null;
  project: ReturnType<typeof createEmptyVideoProject>;
  projectHistoryTransactionActive?: boolean;
  shortcutsEnabled?: boolean;
  selection: VideoEditorSelection;
  selectedActionOccurrence?: PlaybackHarnessActionEvent | null;
  selectedClipId: string | null;
  selectedMotionRegion?: PlaybackHarnessMotionRegion | null;
  setCurrentTime: (time: number) => void;
  setPlaying: (playing: boolean) => void;
  splitClipAt: (target: VideoEditorSplitTarget, time: number) => void;
  updateActionEventDetails: (actionEventId: string, patch: Record<string, unknown>) => void;
  updateClipTransform: (clipId: string, patch: Record<string, unknown>) => void;
  updateMotionRegion: (motionRegionId: string, patch: Record<string, unknown>) => void;
  useVideoEditorPlayback: (typeof import('./playback'))['useVideoEditorPlayback'];
  onSeekReady?: (seekTo: (time: number) => void) => void;
  onStepReady?: (stepByFrames: (frameDelta: number) => void) => void;
}

type PlaybackHarnessActionEvent = VideoProjectActionOccurrence;
type PlaybackHarnessMotionRegion = NonNullable<
  ReturnType<typeof createEmptyVideoProject>['motionRegions']
>[number];

function PlaybackHarness(props: PlaybackHarnessProps) {
  const playback = props.useVideoEditorPlayback(
    props.project,
    {
      currentTime: props.currentTime,
      isPlaying: props.isPlaying,
      playbackRange: props.playbackRange ?? null,
      selection: props.selection,
      placementMode: props.placementMode ?? null,
      projectHistoryTransactionActive: props.projectHistoryTransactionActive ?? false,
      shortcutsEnabled: props.shortcutsEnabled ?? true,
      selectedClipId: props.selectedClipId,
      selectedActionOccurrence: props.selectedActionOccurrence ?? null,
      selectedMotionRegion: props.selectedMotionRegion ?? null,
    },
    {
      setCurrentTime: props.setCurrentTime,
      setPlaying: props.setPlaying,
      splitClipAt: props.splitClipAt,
      deleteClip: props.deleteClip,
      duplicateClip: props.duplicateClip ?? vi.fn(),
      deleteActionEvent: props.deleteActionEvent,
      deleteCursorSample: props.deleteCursorSample,
      editCommentDocument: vi.fn(),
      deleteSourceVoiceover: vi.fn(),
      duplicateSourceVoiceover: vi.fn(() => null),
      deleteEffectInstance: props.deleteEffectInstance ?? vi.fn(),
      deleteMotionRegion: props.deleteMotionRegion,
      deleteObjectTrack: props.deleteObjectTrack,
      clearPlacementMode: props.clearPlacementMode,
      updateClipTransform: props.updateClipTransform,
      updateActionEventDetails: props.updateActionEventDetails,
      updateMotionRegion: props.updateMotionRegion,
    }
  );
  props.onSeekReady?.(playback.seekTo);
  props.onStepReady?.(playback.stepByFrames);
  return null;
}

function renderPlaybackHarness(root: Root | null, props: PlaybackHarnessProps) {
  act(() => {
    root?.render(<PlaybackHarness {...props} />);
  });
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let seekTo: ((time: number) => void) | null = null;
let stepByFrames: ((frameDelta: number) => void) | null = null;
let frameCallback: FrameRequestCallback | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  frameCallback = null;
  seekTo = null;
  stepByFrames = null;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(performance, 'now').mockReturnValue(1000);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frameCallback = callback;
    return 1;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
});

it('settles active playback before a paused one-frame seek', async () => {
  const useVideoEditorPlayback = await importPlaybackHook();
  const project = createEmptyVideoProject('Playback frame step');
  project.duration = 2;
  project.fps = 30;
  const setCurrentTime = vi.fn<(time: number) => void>();
  const setPlaying = vi.fn<(playing: boolean) => void>();
  renderPlaybackHarness(root, {
    currentTime: 0.2,
    clearPlacementMode: vi.fn(),
    deleteActionEvent: vi.fn(),
    deleteClip: vi.fn(),
    deleteCursorSample: vi.fn(),
    deleteMotionRegion: vi.fn(),
    deleteObjectTrack: vi.fn(),
    isPlaying: true,
    onStepReady: (value) => {
      stepByFrames = value;
    },
    project,
    selection: { kind: VideoEditorSelectionKind.SCENE },
    selectedClipId: null,
    setCurrentTime,
    setPlaying,
    splitClipAt: vi.fn(),
    updateActionEventDetails: vi.fn(),
    updateClipTransform: vi.fn(),
    updateMotionRegion: vi.fn(),
    useVideoEditorPlayback,
  });
  vi.spyOn(performance, 'now').mockReturnValue(1250);

  act(() => {
    stepByFrames?.(1);
  });

  expect(setPlaying).toHaveBeenCalledWith(false);
  expect(setCurrentTime).toHaveBeenCalledWith(14 / 30);
  expect(setCurrentTime).toHaveBeenLastCalledWith(15 / 30);
  expect(setPlaying).not.toHaveBeenLastCalledWith(true);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('returns playback to the session start when the project duration is reached', async () => {
  const useVideoEditorPlayback = await importPlaybackHook();
  const project = createEmptyVideoProject('Playback');
  project.duration = 0.5;
  project.clips = [createVideoClip(project.tracks[0]!.id)];
  const setCurrentTime = vi.fn<(time: number) => void>();
  const setPlaying = vi.fn<(playing: boolean) => void>();
  renderPlaybackHarness(root, {
    currentTime: 0.2,
    clearPlacementMode: vi.fn(),
    deleteActionEvent: vi.fn<(actionEventId: string) => void>(),
    deleteClip: vi.fn<(clipId: string | readonly string[]) => void>(),
    deleteCursorSample: vi.fn<(sampleId: string) => void>(),
    deleteMotionRegion: vi.fn<(motionRegionId: string) => void>(),
    deleteObjectTrack: vi.fn<(objectTrackId: string) => void>(),
    isPlaying: true,
    playbackRange: null,
    placementMode: null,
    onSeekReady: (value) => {
      seekTo = value;
    },
    project,
    selection: { kind: VideoEditorSelectionKind.CLIP, clipId: 'clip-1' },
    selectedClipId: 'clip-1',
    setCurrentTime,
    setPlaying,
    splitClipAt: vi.fn<(target: VideoEditorSplitTarget, time: number) => void>(),
    updateActionEventDetails: vi.fn(),
    updateClipTransform: vi.fn(),
    updateMotionRegion: vi.fn(),
    useVideoEditorPlayback,
  });

  expect(frameCallback).not.toBeNull();

  act(() => {
    frameCallback?.(1600);
  });

  expect(setPlaying).toHaveBeenCalledWith(false);
  expect(setCurrentTime).toHaveBeenCalledWith(0.2);

  act(() => {
    seekTo?.(0.25);
  });

  expect(setCurrentTime).toHaveBeenCalledWith(0.25);
});

it('routes playback shortcuts through the supplied callbacks', async () => {
  const useVideoEditorPlayback = await importPlaybackHook();
  const project = createEmptyVideoProject('Playback shortcuts');
  project.duration = 2;
  project.clips = [createVideoClip(project.tracks[0]!.id)];
  const setPlaying = vi.fn<(playing: boolean) => void>();
  const splitClipAt = vi.fn<(target: VideoEditorSplitTarget, time: number) => void>();
  const deleteClip = vi.fn<(clipId: string | readonly string[]) => void>();
  const duplicateClip = vi.fn<(clipId: string) => void>();
  const setCurrentTime = vi.fn<(time: number) => void>();
  const updateClipTransform = vi.fn<(clipId: string, patch: Record<string, unknown>) => void>();
  renderPlaybackHarness(root, {
    currentTime: 0.75,
    clearPlacementMode: vi.fn(),
    deleteActionEvent: vi.fn<(actionEventId: string) => void>(),
    deleteClip,
    deleteCursorSample: vi.fn<(sampleId: string) => void>(),
    deleteMotionRegion: vi.fn<(motionRegionId: string) => void>(),
    deleteObjectTrack: vi.fn<(objectTrackId: string) => void>(),
    duplicateClip,
    isPlaying: false,
    playbackRange: null,
    placementMode: null,
    project,
    selection: { kind: VideoEditorSelectionKind.CLIP, clipId: 'clip-1' },
    selectedClipId: 'clip-1',
    setCurrentTime,
    setPlaying,
    splitClipAt,
    updateActionEventDetails: vi.fn(),
    updateClipTransform,
    updateMotionRegion: vi.fn(),
    useVideoEditorPlayback,
  });

  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', bubbles: true }));
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyD', ctrlKey: true, bubbles: true })
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Home', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'End', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Delete', bubbles: true }));
  });

  expect(setPlaying).toHaveBeenCalledWith(true);
  expect(splitClipAt).toHaveBeenCalledWith('clip-1', 0.75);
  expect(duplicateClip).toHaveBeenCalledWith('clip-1');
  expect(updateClipTransform).toHaveBeenCalledWith('clip-1', { x: 1, y: 0 });
  expect(setCurrentTime).toHaveBeenCalledWith(0);
  expect(setCurrentTime).toHaveBeenCalledWith(2);
  expect(deleteClip).toHaveBeenCalledWith('clip-1');
});

it('blocks editor mutation shortcuts while a project-history transaction is active', async () => {
  const useVideoEditorPlayback = await importPlaybackHook();
  const project = createEmptyVideoProject('Blocked transaction shortcuts');
  project.duration = 2;
  project.clips = [createVideoClip(project.tracks[0]!.id)];
  const deleteClip = vi.fn<(clipId: string | readonly string[]) => void>();
  const duplicateClip = vi.fn<(clipId: string) => void>();
  const splitClipAt = vi.fn<(target: VideoEditorSplitTarget, time: number) => void>();
  const updateClipTransform = vi.fn<(clipId: string, patch: Record<string, unknown>) => void>();
  const setPlaying = vi.fn<(playing: boolean) => void>();
  renderPlaybackHarness(root, {
    currentTime: 0.75,
    clearPlacementMode: vi.fn(),
    deleteActionEvent: vi.fn(),
    deleteClip,
    deleteCursorSample: vi.fn(),
    deleteMotionRegion: vi.fn(),
    deleteObjectTrack: vi.fn(),
    duplicateClip,
    isPlaying: false,
    project,
    projectHistoryTransactionActive: true,
    selection: { kind: VideoEditorSelectionKind.CLIP, clipId: 'clip-1' },
    selectedClipId: 'clip-1',
    setCurrentTime: vi.fn(),
    setPlaying,
    splitClipAt,
    updateActionEventDetails: vi.fn(),
    updateClipTransform,
    updateMotionRegion: vi.fn(),
    useVideoEditorPlayback,
  });

  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', bubbles: true }));
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyD', ctrlKey: true, bubbles: true })
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Delete', bubbles: true }));
  });

  expect(splitClipAt).not.toHaveBeenCalled();
  expect(duplicateClip).not.toHaveBeenCalled();
  expect(updateClipTransform).not.toHaveBeenCalled();
  expect(deleteClip).not.toHaveBeenCalled();
  expect(setPlaying).toHaveBeenCalledWith(true);
});

it('keeps modified arrow shortcuts inert for selection nudging', async () => {
  const useVideoEditorPlayback = await importPlaybackHook();
  const project = createEmptyVideoProject('Playback modifier shortcuts');
  project.duration = 2;
  project.clips = [createVideoClip(project.tracks[0]!.id)];
  const updateClipTransform = vi.fn<(clipId: string, patch: Record<string, unknown>) => void>();
  renderPlaybackHarness(root, {
    currentTime: 0.75,
    clearPlacementMode: vi.fn(),
    deleteActionEvent: vi.fn<(actionEventId: string) => void>(),
    deleteClip: vi.fn<(clipId: string | readonly string[]) => void>(),
    deleteCursorSample: vi.fn<(sampleId: string) => void>(),
    deleteMotionRegion: vi.fn<(motionRegionId: string) => void>(),
    deleteObjectTrack: vi.fn<(objectTrackId: string) => void>(),
    isPlaying: false,
    playbackRange: null,
    placementMode: null,
    project,
    selection: { kind: VideoEditorSelectionKind.CLIP, clipId: 'clip-1' },
    selectedClipId: 'clip-1',
    setCurrentTime: vi.fn<(time: number) => void>(),
    setPlaying: vi.fn<(playing: boolean) => void>(),
    splitClipAt: vi.fn<(target: VideoEditorSplitTarget, time: number) => void>(),
    updateActionEventDetails: vi.fn(),
    updateClipTransform,
    updateMotionRegion: vi.fn(),
    useVideoEditorPlayback,
  });

  act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: true, bubbles: true, code: 'ArrowRight' })
    );
    window.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, code: 'ArrowRight', ctrlKey: true })
    );
    window.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, code: 'ArrowRight', metaKey: true })
    );
  });

  expect(updateClipTransform).not.toHaveBeenCalled();
});

it('routes group delete and split once and leaves single-clip duplication inactive', async () => {
  const useVideoEditorPlayback = await importPlaybackHook();
  const project = createEmptyVideoProject('Playback shortcuts');
  project.duration = 2;
  project.clips = [createVideoClip(project.tracks[0]!.id)];
  Object.assign(project.clips[0]!, { startTime: 0.25, duration: 1 });
  const setPlaying = vi.fn<(playing: boolean) => void>();
  const splitClipAt = vi.fn<(target: VideoEditorSplitTarget, time: number) => void>();
  const deleteClip = vi.fn<(clipId: string | readonly string[]) => void>();
  const duplicateClip = vi.fn<(clipId: string) => void>();
  const setCurrentTime = vi.fn<(time: number) => void>();
  const updateClipTransform = vi.fn<(clipId: string, patch: Record<string, unknown>) => void>();
  renderPlaybackHarness(root, {
    currentTime: 0.75,
    clearPlacementMode: vi.fn(),
    deleteActionEvent: vi.fn<(actionEventId: string) => void>(),
    deleteClip,
    deleteCursorSample: vi.fn<(sampleId: string) => void>(),
    deleteMotionRegion: vi.fn<(motionRegionId: string) => void>(),
    deleteObjectTrack: vi.fn<(objectTrackId: string) => void>(),
    duplicateClip,
    isPlaying: false,
    playbackRange: null,
    placementMode: null,
    project,
    selection: {
      kind: VideoEditorSelectionKind.CLIP_GROUP,
      clipIds: ['clip-1', 'clip-2'],
      anchorClipId: 'clip-1',
    },
    selectedClipId: null,
    setCurrentTime,
    setPlaying,
    splitClipAt,
    updateActionEventDetails: vi.fn(),
    updateClipTransform,
    updateMotionRegion: vi.fn(),
    useVideoEditorPlayback,
  });
  act(() => {
    for (const code of ['PageDown', 'PageUp'])
      window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
  });
  expect(setCurrentTime).toHaveBeenCalledWith(1.25);
  expect(setCurrentTime).toHaveBeenCalledWith(0.25);

  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', bubbles: true }));
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyS', shiftKey: true, bubbles: true })
    );
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyD', ctrlKey: true, bubbles: true })
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Home', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'End', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Delete', bubbles: true }));
  });

  expect(setPlaying).toHaveBeenCalledWith(true);
  expect(splitClipAt.mock.calls).toEqual([
    [{ kind: 'selection' }, 0.75],
    [{ kind: 'all' }, 0.75],
  ]);
  expect(duplicateClip).not.toHaveBeenCalled();
  expect(updateClipTransform).not.toHaveBeenCalled();
  expect(setCurrentTime).toHaveBeenCalledWith(0);
  expect(setCurrentTime).toHaveBeenCalledWith(2);
  expect(deleteClip).toHaveBeenCalledExactlyOnceWith(['clip-1', 'clip-2']);
});

it('stops a voice-over range at its end without restarting', async () => {
  const useVideoEditorPlayback = await importPlaybackHook();
  const project = createEmptyVideoProject('Playback');
  project.duration = 2;
  project.clips = [createVideoClip(project.tracks[0]!.id)];
  const setCurrentTime = vi.fn<(time: number) => void>();
  const setPlaying = vi.fn<(playing: boolean) => void>();
  renderPlaybackHarness(root, {
    currentTime: 0.2,
    clearPlacementMode: vi.fn(),
    deleteActionEvent: vi.fn<(actionEventId: string) => void>(),
    deleteClip: vi.fn<(clipId: string | readonly string[]) => void>(),
    deleteCursorSample: vi.fn<(sampleId: string) => void>(),
    deleteMotionRegion: vi.fn<(motionRegionId: string) => void>(),
    deleteObjectTrack: vi.fn<(objectTrackId: string) => void>(),
    isPlaying: true,
    playbackRange: { start: 0.2, end: 0.5, loop: false },
    placementMode: null,
    onSeekReady: (value) => {
      seekTo = value;
    },
    project,
    selection: { kind: VideoEditorSelectionKind.CLIP, clipId: 'clip-1' },
    selectedClipId: 'clip-1',
    setCurrentTime,
    setPlaying,
    splitClipAt: vi.fn<(target: VideoEditorSplitTarget, time: number) => void>(),
    updateActionEventDetails: vi.fn(),
    updateClipTransform: vi.fn(),
    updateMotionRegion: vi.fn(),
    useVideoEditorPlayback,
  });

  expect(frameCallback).not.toBeNull();

  act(() => {
    frameCallback?.(1600);
  });

  expect(setPlaying).toHaveBeenCalledWith(false);
  expect(setCurrentTime).toHaveBeenLastCalledWith(0.5);

  expect(setCurrentTime).not.toHaveBeenCalledWith(0.2);
});
