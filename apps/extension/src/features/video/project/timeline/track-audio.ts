import {
  parseAudioProcessing,
  type AudioProcessing,
} from '@sniptale/runtime-contracts/audio-effects';
import { hasAudioProcessing, placementProcessing } from '../../audio/effects/catalog';
import { applyVideoProjectMutationPatch } from '../mutation';
import type { VideoProject } from '../types';
import { projectSourceVoiceoverViews } from '../source-voiceover-views';

import { isAudioMixMode, type AudioMixMode } from '../types/layout';

// Project edits publish a new snapshot. Share placement resolution across all playback ticks.
const soloByProject = new WeakMap<VideoProject, boolean>();

/** Empty and hidden tracks cannot silence the rest of the project. */
export function hasProjectAudioSolo(project: VideoProject) {
  const cached = soloByProject.get(project);
  if (cached !== undefined) return cached;
  const solo = project.tracks.some(
    (track) =>
      track.kind === 'AUDIO' &&
      track.visible &&
      track.audioMode === 'solo' &&
      (project.clips.some((clip) => clip.trackId === track.id) ||
        project.sourceVoiceoverDocuments?.some(
          (document) =>
            document.enabled &&
            document.trackId === track.id &&
            projectSourceVoiceoverViews(project, document).some((view) => view.sourceVisible)
        ))
  );
  soloByProject.set(project, solo);
  return solo;
}

export function updateProjectTrackAudioMode(
  project: VideoProject,
  trackId: string,
  mode: AudioMixMode
) {
  const track = project.tracks.find((item) => item.id === trackId);
  if (
    track?.kind !== 'AUDIO' ||
    track.locked ||
    !isAudioMixMode(mode) ||
    (track.audioMode ?? 'mix') === mode
  )
    return project;
  return applyVideoProjectMutationPatch(project, {
    tracks: project.tracks.map((item) => (item === track ? { ...track, audioMode: mode } : item)),
  });
}

/** AUDIO masters affect media on that track without changing authored clip gain. */
export function getProjectTrackAudioVolume(project: VideoProject, trackId: string): number {
  const track = project.tracks.find((track) => track.id === trackId);
  if (track?.audioMode === 'mute' || (track?.audioMode !== 'solo' && hasProjectAudioSolo(project)))
    return 0;
  return track?.kind === 'AUDIO' ? (track.audioVolume ?? 1) : 1;
}

/** Uses the canonical project mutation owner for an exact unlocked AUDIO track. */
export function updateProjectTrackAudioVolume(
  project: VideoProject,
  trackId: string,
  volume: number
) {
  const track = project.tracks.find((track) => track.id === trackId);
  if (
    track?.kind !== 'AUDIO' ||
    track.locked ||
    !Number.isFinite(volume) ||
    volume < 0 ||
    volume > 2 ||
    (track.audioVolume ?? 1) === volume
  )
    return project;
  return applyVideoProjectMutationPatch(project, {
    tracks: project.tracks.map((item) =>
      item === track ? { ...track, audioVolume: volume } : item
    ),
  });
}

const processingByTracks = new WeakMap<VideoProject['tracks'], Map<string, AudioProcessing>>();
function trackChain(project: VideoProject, trackId: string) {
  let index = processingByTracks.get(project.tracks);
  if (!index) {
    index = new Map();
    for (const track of project.tracks)
      if (
        track.kind === 'AUDIO' &&
        track.audioProcessing &&
        hasAudioProcessing(track.audioProcessing)
      )
        index.set(track.id, track.audioProcessing);
    processingByTracks.set(project.tracks, index);
  }
  return index.get(trackId);
}

type Placement = { trackId: string; audioProcessing?: AudioProcessing };
export function projectClipIsProcessed(project: VideoProject, clip: Placement) {
  return (
    hasAudioProcessing(clip.audioProcessing) || trackChain(project, clip.trackId) !== undefined
  );
}

export function withTrackProcessing<T extends Placement>(project: VideoProject, clip: T): T {
  const chain = trackChain(project, clip.trackId);
  if (!chain) return clip;
  return { ...clip, audioProcessing: placementProcessing(clip.audioProcessing, chain) };
}

export function updateProjectTrackProcessing(
  project: VideoProject,
  id: string,
  value: AudioProcessing | undefined
) {
  const track = project.tracks.find((item) => item.id === id);
  if (track?.kind !== 'AUDIO' || track.locked) return project;
  const audioProcessing = value === undefined ? undefined : parseAudioProcessing(value);
  if (
    audioProcessing === null ||
    JSON.stringify(audioProcessing) === JSON.stringify(track.audioProcessing)
  )
    return project;
  const { audioProcessing: _prior, ...fields } = track;
  return applyVideoProjectMutationPatch(project, {
    tracks: project.tracks.map((item) =>
      item === track ? (audioProcessing ? { ...fields, audioProcessing } : fields) : item
    ),
  });
}
