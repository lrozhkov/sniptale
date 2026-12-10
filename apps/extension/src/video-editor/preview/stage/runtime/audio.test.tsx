// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyVideoProject,
  createVideoProjectTrack,
  createVideoProjectAsset,
} from '../../../../features/video/project/factories/creation';
import {
  VideoTrackKind,
  type VideoProject,
  type VideoProjectAudioClip,
  type VideoProjectClip,
  type VideoProjectVideoClip,
  VideoClipLinkMode,
  VideoClipTransitionKind,
  VideoMediaFitMode,
  VideoProjectAssetType,
  VideoProjectClipType,
} from '../../../../features/video/project/types';
import { usePreviewStageAudioSync } from './audio';
import type { VideoEditorPlaybackTimeSource } from '../../../contracts/controller-store';
import {
  flushPreviewAudioGraphTasks,
  installPreviewAudioContextHarness,
} from './playback/audio-graph.test-support';
import type { PreviewStageAudioBankClip, PreviewStageAudioRefs } from '../types';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function createClipBase(trackId: string, overrides: Partial<VideoProjectClip> = {}) {
  return {
    id: 'clip-1',
    trackId,
    name: 'Clip 1',
    groupId: null,
    linkMode: VideoClipLinkMode.DETACHED,
    startTime: 4,
    duration: 6,
    muted: false,
    volume: 1,
    fadeInMs: 0,
    fadeOutMs: 0,
    transitionIn: VideoClipTransitionKind.NONE,
    transitionOut: VideoClipTransitionKind.NONE,
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1 },
    ...overrides,
  };
}

function createVideoClip(trackId: string, overrides: Partial<VideoProjectVideoClip> = {}) {
  return {
    ...createClipBase(trackId, overrides),
    type: VideoProjectClipType.VIDEO,
    assetId: 'asset-video',
    fitMode: VideoMediaFitMode.CONTAIN,
    sourceStart: 2,
    sourceDuration: 6,
    ...overrides,
  } satisfies VideoProjectVideoClip;
}

function createAudioClip(trackId: string, overrides: Partial<VideoProjectAudioClip> = {}) {
  return {
    ...createClipBase(trackId, overrides),
    type: VideoProjectClipType.AUDIO,
    assetId: 'asset-audio',
    sourceStart: 2,
    sourceDuration: 6,
    ...overrides,
  } satisfies VideoProjectAudioClip;
}

function createAsset(assetId: string, type: VideoProjectAssetType, hasAudio: boolean) {
  return {
    ...createVideoProjectAsset(
      `${assetId}-name`,
      type,
      { kind: 'project-asset', projectAssetId: `project-${assetId}` },
      {
        width: 1920,
        height: 1080,
        duration: 6,
        mimeType: 'video/mp4',
        size: 1,
        hasAudio,
        audioPeaks: null,
      }
    ),
    id: assetId,
  };
}

function createProject(
  clips: PreviewStageAudioBankClip[],
  audioCapableVideoAssetIds: string[] = []
): VideoProject {
  const project = createEmptyVideoProject('Preview');
  project.tracks.push(createVideoProjectTrack('Audio', 2, VideoTrackKind.AUDIO));
  const audioCapableVideoSet = new Set(audioCapableVideoAssetIds);

  project.assets = clips.map((clip) =>
    createAsset(
      clip.assetId,
      clip.type === VideoProjectClipType.AUDIO
        ? VideoProjectAssetType.AUDIO
        : VideoProjectAssetType.VIDEO,
      clip.type === VideoProjectClipType.AUDIO || audioCapableVideoSet.has(clip.assetId)
    )
  );
  project.clips = clips;
  project.duration = clips.reduce((max, clip) => Math.max(max, clip.startTime + clip.duration), 0);
  return project;
}

function createAudioElement(overrides: Partial<HTMLAudioElement> = {}) {
  return {
    currentTime: 0,
    muted: true,
    pause: vi.fn(),
    paused: true,
    play: vi.fn().mockResolvedValue(undefined),
    volume: 0,
    ...overrides,
  } as unknown as HTMLAudioElement;
}

function AudioSyncHarness(props: {
  audioRefs: PreviewStageAudioRefs;
  playbackTime?: VideoEditorPlaybackTimeSource;
  currentTime: number;
  isPlaying: boolean;
  mutePreviewAudio?: boolean;
  project: VideoProject;
  syncedClips: PreviewStageAudioBankClip[];
}) {
  usePreviewStageAudioSync(props);
  return null;
}

async function renderHarness(props: {
  audioRefs: PreviewStageAudioRefs;
  playbackTime?: VideoEditorPlaybackTimeSource;
  currentTime: number;
  isPlaying: boolean;
  mutePreviewAudio?: boolean;
  project: VideoProject;
  syncedClips: PreviewStageAudioBankClip[];
}) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }

  await act(async () => {
    root?.render(<AudioSyncHarness {...props} />);
  });
  await flushPreviewAudioGraphTasks();
}

async function unmountHarness() {
  await act(async () => {
    root?.unmount();
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  installPreviewAudioContextHarness();
});

afterEach(async () => {
  await unmountHarness();
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

async function verifiesActiveVideoClipAudio() {
  const project = createEmptyVideoProject('Preview');
  project.tracks.push(createVideoProjectTrack('Audio', 2, VideoTrackKind.AUDIO));
  const clip = createVideoClip(project.tracks[0]!.id);
  const audio = createAudioElement();

  await renderHarness({
    audioRefs: { current: { [clip.id]: audio } },
    currentTime: 6,
    isPlaying: true,
    project: createProject([clip], [clip.assetId]),
    syncedClips: [clip],
  });

  expect(audio.currentTime).toBe(4);
  expect(audio.muted).toBe(false);
  expect(audio.play).toHaveBeenCalledTimes(1);
}

async function verifiesActiveAudioClipPlayback() {
  const project = createEmptyVideoProject('Preview');
  project.tracks.push(createVideoProjectTrack('Audio', 2, VideoTrackKind.AUDIO));
  const clip = createAudioClip(project.tracks[1]!.id);
  const audio = createAudioElement();

  await renderHarness({
    audioRefs: { current: { [clip.id]: audio } },
    currentTime: 6,
    isPlaying: true,
    project: createProject([clip]),
    syncedClips: [clip],
  });

  expect(audio.currentTime).toBe(4);
  expect(audio.muted).toBe(false);
  expect(audio.play).toHaveBeenCalledTimes(1);
}

it('silences clip audio during voiceover capture and restores preview after closing', async () => {
  const project = createEmptyVideoProject('Preview');
  project.tracks.push(createVideoProjectTrack('Audio', 2, VideoTrackKind.AUDIO));
  const clip = createAudioClip(project.tracks[1]!.id);
  const audio = createAudioElement();
  const props = {
    audioRefs: { current: { [clip.id]: audio } },
    currentTime: 6,
    isPlaying: true,
    project: createProject([clip]),
    syncedClips: [clip],
  };
  await renderHarness({ ...props, mutePreviewAudio: true });
  expect(audio.play).not.toHaveBeenCalled();
  await renderHarness({ ...props, mutePreviewAudio: false });
  expect(audio.play).toHaveBeenCalledTimes(1);
});

async function verifiesPausedSeekSync() {
  const project = createEmptyVideoProject('Preview');
  project.tracks.push(createVideoProjectTrack('Audio', 2, VideoTrackKind.AUDIO));
  const clip = createAudioClip(project.tracks[1]!.id);
  const audio = createAudioElement({ currentTime: 3.9 });

  await renderHarness({
    audioRefs: { current: { [clip.id]: audio } },
    currentTime: 6,
    isPlaying: false,
    project: createProject([clip]),
    syncedClips: [clip],
  });

  expect(audio.currentTime).toBe(4);
  expect(audio.play).not.toHaveBeenCalled();
}

async function verifiesStableAcceleratedAudioPlayback() {
  const project = createEmptyVideoProject('Preview');
  project.tracks.push(createVideoProjectTrack('Audio', 2, VideoTrackKind.AUDIO));
  const clip = createAudioClip(project.tracks[1]!.id, { playbackRate: 3 });
  const audio = createAudioElement({
    currentTime: 8.22,
    muted: false,
    paused: false,
    volume: 1,
  });

  await renderHarness({
    audioRefs: { current: { [clip.id]: audio } },
    currentTime: 6,
    isPlaying: true,
    project: createProject([clip]),
    syncedClips: [clip],
  });

  expect(audio.currentTime).toBe(8.22);
  expect(audio.play).not.toHaveBeenCalled();
  expect(audio.pause).not.toHaveBeenCalled();
}

async function verifiesSlowPlaybackRateAudioSync() {
  const project = createEmptyVideoProject('Preview');
  project.tracks.push(createVideoProjectTrack('Audio', 2, VideoTrackKind.AUDIO));
  const clips = [0.5, 1, 2].map((playbackRate) =>
    createAudioClip(project.tracks[1]!.id, {
      id: `clip-audio-${playbackRate}`,
      playbackRate,
    })
  );
  const audioRefs = Object.fromEntries(clips.map((clip) => [clip.id, createAudioElement()]));

  await renderHarness({
    audioRefs: { current: audioRefs },
    currentTime: 8,
    isPlaying: true,
    project: createProject(clips),
    syncedClips: clips,
  });

  for (const clip of clips) {
    const audio = audioRefs[clip.id] as HTMLAudioElement &
      Partial<Record<'mozPreservesPitch' | 'preservesPitch' | 'webkitPreservesPitch', boolean>>;
    const expectedTime = 2 + (8 - clip.startTime) * (clip.playbackRate ?? 1);
    expect(audio.currentTime).toBeCloseTo(expectedTime);
    expect(audio.playbackRate).toBeCloseTo(clip.playbackRate ?? 1);
    expect(audio.preservesPitch).toBe(true);
    expect(audio.mozPreservesPitch).toBe(true);
    expect(audio.webkitPreservesPitch).toBe(true);
  }
}
describe('preview-stage-audio-runtime', () => {
  it(
    'plays video clip audio through the hidden preview audio driver',
    verifiesActiveVideoClipAudio
  );
  it('plays active audio-only clips in preview playback', verifiesActiveAudioClipPlayback);
  it('updates paused audio-only clip time on seek', verifiesPausedSeekSync);
  it(
    'keeps accelerated preview audio free-running when drift stays inside the playback sync window',
    verifiesStableAcceleratedAudioPlayback
  );
  it(
    'keeps 0.5x, 1x, and 2x preview audio aligned with pitch preservation',
    verifiesSlowPlaybackRateAudioSync
  );
});

it.each([1, 1.5, 2])(
  'preserves %sx clip gain through actual audio and video preview sync',
  async (volume) => {
    const graph = installPreviewAudioContextHarness();
    const project = createEmptyVideoProject('Amplified preview');
    const video = createVideoClip(project.tracks[0]!.id, { id: 'video', volume });
    const audioClip = createAudioClip(project.tracks[0]!.id, { id: 'audio', volume });
    const clips = [video, audioClip];
    const elements = Object.fromEntries(clips.map((clip) => [clip.id, createAudioElement()]));
    await renderHarness({
      audioRefs: { current: elements },
      currentTime: 6,
      isPlaying: true,
      project: createProject(clips, [video.assetId]),
      syncedClips: clips,
    });
    expect(graph.latestContext.gains.map((gain) => gain.gain.value)).toEqual([volume, volume]);
    for (const element of Object.values(elements)) {
      expect(element.volume).toBe(1);
      expect(element.play).toHaveBeenCalledOnce();
    }
  }
);

it('applies a live AUDIO track master without changing the media element or clip gain', async () => {
  const graph = installPreviewAudioContextHarness();
  const project = createEmptyVideoProject('Audio master');
  const track = createVideoProjectTrack('Music', 1, 'AUDIO');
  track.audioVolume = 2;
  project.tracks.push(track);
  const clip = createAudioClip(track.id, { volume: 1.5 });
  const current = createProject([clip]);
  current.tracks = project.tracks;
  const audio = createAudioElement();
  await renderHarness({
    audioRefs: { current: { [clip.id]: audio } },
    currentTime: 6,
    isPlaying: true,
    project: current,
    syncedClips: [clip],
  });
  expect(graph.latestContext.gains[0]!.gain.value).toBe(3);
  expect(clip.volume).toBe(1.5);
  expect(audio.volume).toBe(1);
});

it('multiplies the final scene envelope with clip and track gain once', async () => {
  const graph = installPreviewAudioContextHarness();
  const seed = createEmptyVideoProject('Scene edge');
  const clip = createAudioClip(seed.tracks[0]!.id, { volume: 1.5 });
  const project = createProject([clip]);
  project.duration = 10;
  project.sceneEdges = {
    intro: { enabled: true, duration: 8, audioFade: true },
    outro: { enabled: false, duration: 1 },
  };
  const audio = createAudioElement();
  await renderHarness({
    audioRefs: { current: { [clip.id]: audio } },
    currentTime: 6,
    isPlaying: true,
    project,
    syncedClips: [clip],
  });
  expect(graph.latestContext.gains[0]!.gain.value).toBe(1.125);
  expect(clip.volume).toBe(1.5);
  expect(audio.volume).toBe(1);
});

it('pauses unmuted transferred camera audio without seeking outside actual coverage', async () => {
  const graph = installPreviewAudioContextHarness();
  const base = createEmptyVideoProject('Camera');
  const clip = createVideoClip(base.tracks[0]!.id, {
    startTime: 0,
    sourceStart: 0,
    duration: 12,
    sourceDuration: 12,
    cameraTiming: { offsetSeconds: 3, transitions: 'bounded' },
  });
  const project = createProject([clip], [clip.assetId]);
  const audio = createAudioElement({ currentTime: 17 });
  const props = {
    audioRefs: { current: { [clip.id]: audio } },
    isPlaying: true,
    project,
    syncedClips: [clip],
  };
  await renderHarness({ ...props, currentTime: 0 });
  expect(audio.currentTime).toBe(17);
  expect(audio.play).not.toHaveBeenCalled();
  await renderHarness({ ...props, currentTime: 4 });
  expect(audio.currentTime).toBe(1);
  expect(audio.play).toHaveBeenCalledOnce();
  Object.defineProperty(audio, 'paused', { value: false, configurable: true });
  await renderHarness({ ...props, currentTime: 9 });
  expect(audio.currentTime).toBe(1);
  expect(audio.play).toHaveBeenCalledOnce();
  expect(audio.pause).toHaveBeenCalled();
  expect(graph.latestContext.gains.every((node) => node.gain.value === 0)).toBe(true);
});

it('starts the incoming original audio at its authored cut from transport ticks without another render', async () => {
  const project = createProject([]);
  const clip = createAudioClip(
    project.tracks.find((track) => track.kind === VideoTrackKind.AUDIO)!.id,
    { startTime: 2, sourceStart: 4, duration: 1 }
  );
  project.clips = [clip];
  project.assets = [createAsset(clip.assetId, VideoProjectAssetType.AUDIO, true)];
  project.duration = 3;
  const audio = createAudioElement({ currentTime: 4 });
  let currentTime = 1.9;
  const listeners = new Set<() => void>();
  const playbackTime = {
    getSnapshot: () => currentTime,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  await renderHarness({
    audioRefs: { current: { [clip.id]: audio } },
    currentTime,
    playbackTime,
    isPlaying: true,
    project,
    syncedClips: [clip],
  });
  expect(audio.play).not.toHaveBeenCalled();
  currentTime = 2;
  act(() => {
    for (const listener of listeners) listener();
  });
  await flushPreviewAudioGraphTasks();
  expect(audio.play).toHaveBeenCalledOnce();
  expect(audio.currentTime).toBe(4);
});
