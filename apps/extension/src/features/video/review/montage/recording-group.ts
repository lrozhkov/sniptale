import { createQuickEditWebcam } from '../advanced/webcam';
import { isSequenceVideo } from '../source-identity';
import { createSequence } from './clips';
import type {
  ReviewSequence,
  SequenceIds,
  SequenceSound,
  SequenceSource,
  SequenceTrack,
} from './model';

export interface RecordingChoice {
  source: SequenceSource;
  /** Signed start relative to the selected display in result seconds. */
  offset: number;
}

export function recordedOffset(base: SequenceSource, source: SequenceSource) {
  const start = base.recording?.startedAt;
  const other = source.recording?.startedAt;
  if (
    start === undefined ||
    other === undefined ||
    base.recording?.groupId !== source.recording?.groupId
  )
    return undefined;
  return other - start;
}

export function recordingSpan({ source, offset }: RecordingChoice) {
  if (
    !Number.isFinite(offset) ||
    offset <= -source.duration ||
    !Number.isFinite(offset + source.duration)
  )
    throw new RangeError('recording-offset');
  return {
    sourceId: source.id,
    start: Math.max(0, offset),
    sourceStart: Math.max(0, -offset),
    sourceEnd: source.duration,
    holds: [],
    rate: 1 as const,
  };
}

/** The selected display fixes the initial origin. Undo removes the entire group insertion. */
export function insertRecordingGroup(
  sequence: ReviewSequence,
  choices: readonly RecordingChoice[],
  ids: SequenceIds
): ReviewSequence {
  const base = sequence.sources[0];
  const initial = sequence.tracks[0];
  if (
    !base?.mediaId ||
    !initial ||
    initial.clips.length !== 1 ||
    sequence.tracks.length !== 1 ||
    sequence.sources.length !== 1 ||
    sequence.sounds.length ||
    initial.clips[0]!.sourceId !== base.id ||
    base.recording?.role !== 'display' ||
    !choices.length
  )
    throw new RangeError('recording-basis');
  if (initial.locked) throw new RangeError('track-locked');
  const originals = new Set([base.mediaId]);
  const screens: SequenceTrack[] = [];
  const cameras: SequenceTrack[] = [];
  const sounds: SequenceSound[] = [];
  for (const choice of choices) {
    const { source } = choice;
    const recording = source.recording;
    if (
      !source.mediaId ||
      originals.has(source.mediaId) ||
      !recording ||
      recording.groupId !== base.recording.groupId ||
      recording.role === 'system'
    )
      throw new RangeError('recording-member');
    originals.add(source.mediaId);
    const span = recordingSpan(choice);
    if (recording.role === 'microphone') {
      if (isSequenceVideo(source) || !source.hasAudio) throw new RangeError('recording-microphone');
      sounds.push({
        ...span,
        id: ids(),
        lane: 'voiceover',
        offset: 0,
        audio: { muted: false, volume: 1 },
        gains: [],
      });
      continue;
    }
    const track = createSequence(source, { trackId: ids(), clipId: ids(), occurrenceId: ids() })
      .tracks[0]!;
    const clip = { ...track.clips[0]!, ...span };
    if (recording.role === 'display') {
      screens.push({ ...track, clips: [clip] });
      continue;
    }
    const camera = createQuickEditWebcam(source.assetId, source, base);
    cameras.push({
      ...track,
      clips: [clip],
      position: { layout: { kind: 'window' }, placement: camera.placement },
      decoration: { appearance: camera.appearance, mirrored: camera.mirrored },
    });
  }
  const first: SequenceTrack = screens.length
    ? {
        ...initial,
        position: {
          ...initial.position,
          layout: { kind: 'column', partnerIds: screens.map(({ id }) => id) },
        },
      }
    : initial;
  return {
    ...sequence,
    tracks: [first, ...screens, ...cameras],
    sounds,
    sources: [base, ...choices.map(({ source }) => source)],
  };
}
