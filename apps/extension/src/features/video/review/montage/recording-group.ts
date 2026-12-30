import { webcamLayoutFor } from './webcam';
import { createQuickEditWebcam } from '../advanced/webcam';
import { isSequenceVideo } from '../source-identity';
import { createSequence, previewRangeSpeed, rangeSpeedMotion, videoTrack } from './clips';
import { clipEnd, endsAt } from './clock';
import { editSequenceSound } from './audio';
import { SpeedRamp } from '../speed-ramp';
import type { SpeedChange } from './speed-layout';
import type {
  ReviewSequence,
  SequenceIds,
  SequenceRange,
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
      if (sequence.defaultFit) clip.framing = { fit: sequence.defaultFit };
      screens.push({ ...track, clips: [clip] });
      continue;
    }
    const camera = createQuickEditWebcam(source.assetId, source, base);
    cameras.push({
      ...track,
      clips: [clip],
      webcam: webcamLayoutFor(camera),
    });
  }
  return {
    ...sequence,
    tracks: [initial, ...screens, ...cameras],
    sounds,
    sources: [base, ...choices.map(({ source }) => source)],
  };
}

/** A placed recording already incorporates the user's offset, including a manual alignment. */
function alignedRanges(primary: SequenceTrack, member: SequenceTrack, range: SequenceRange) {
  const basis = rangeSpeedMotion(primary, range);
  const target = rangeSpeedMotion(member, range);
  if (!basis || !target) throw new RangeError('recording-offset');
  const delta = target.sourceStart - basis.sourceStart;
  // Both intervals were obtained by subtracting absolute media coordinates.
  const rounding = 4 * Number.EPSILON * Math.max(target.sourceEnd, basis.sourceEnd);
  if (
    Math.abs(basis.sourceEnd + delta - target.sourceEnd) > rounding ||
    Math.abs(basis.holdSeconds - target.holdSeconds) > rounding ||
    basis.pauses.length !== target.pauses.length ||
    basis.pauses.some(({ at, duration }, index) => {
      const pause = target.pauses[index]!;
      return (
        Math.abs(at + delta - pause.at) > rounding || Math.abs(duration - pause.duration) > rounding
      );
    })
  )
    throw new RangeError('recording-offset');
  return { basis, target, delta };
}

/** A clipped recording follows the same source samples as the selected display. Its outer
 * file edge may be inside the edit. A gap or a trim is not evidence that the file ended. */
export function recordingSpeedTarget(
  sequence: ReviewSequence,
  primary: SequenceTrack,
  member: SequenceTrack,
  command: SpeedChange
) {
  const { range, rate, ramp, anchorEnd } = command;
  const direct = { range, ramp, recordingEdge: undefined };
  if (primary === member) return direct;
  const whole = rangeSpeedMotion(primary, range);
  const first = member.clips[0],
    last = member.clips.at(-1);
  const active = member.clips.find(
    (clip) =>
      !clip.cut &&
      clip.start < range.end &&
      clipEnd(clip) > range.start &&
      !endsAt(clip, range.start)
  );
  const owner = sequence.sources.find((source) => source.id === whole?.sourceId)?.recording;
  const source = sequence.sources.find((item) => item.id === active?.sourceId);
  const linked =
    owner && source?.recording?.groupId === owner.groupId && source.recording.role !== 'system';
  // Keep the existing independent constant-speed edit across arbitrary selected lanes.
  if (!linked && !ramp) return direct;
  if (!whole || !first || !last || !source) throw new RangeError('recording-offset');
  const overlap = {
    start: Math.max(first.start, range.start),
    end: endsAt(last, range.end) ? range.end : Math.min(clipEnd(last), range.end),
  };
  if (overlap.start >= overlap.end) throw new RangeError('recording-offset');
  const { basis, target, delta } = alignedRanges(primary, member, overlap);
  const late = overlap.start > range.start;
  const early = overlap.end < range.end;
  if (
    (late || early) &&
    (!linked ||
      target.sourceId !== source.id ||
      (late && target.sourceStart !== 0) ||
      (early && target.sourceEnd !== source.duration))
  )
    throw new RangeError('recording-offset');

  const clock = ramp && SpeedRamp.restore(ramp, rate, whole.sourceStart, whole.sourceEnd);
  let profile = ramp;
  if (clock && ramp) {
    if (late || early || ramp.coverage) {
      profile = clock.forRecording(basis.sourceStart, target.sourceStart, target.sourceEnd).store();
    } else if (delta !== 0 || target.sourceEnd !== basis.sourceEnd) {
      const start = ramp.windowStart === 0 ? target.sourceStart : ramp.sourceStart + delta;
      const end = ramp.windowEnd === ramp.seconds ? target.sourceEnd : ramp.sourceEnd + delta;
      profile = clock.translate(delta, start, end).store(target.sourceStart, target.sourceEnd);
    }
  }
  let recordingEdge: number | undefined;
  if (anchorEnd ? early : late) {
    const spacing = command.spacing ?? (anchorEnd ? 'free' : 'ripple');
    const { layout } = previewRangeSpeed(primary, range, rate, spacing, ramp, anchorEnd);
    recordingEdge = anchorEnd ? layout.map(overlap.end, 'end') : layout.map(overlap.start, 'start');
  }
  return { range: overlap, ramp: profile, recordingEdge };
}

/** UI and command previews use the committed member range and placement policy. */
export function previewRecordingSpeed(
  sequence: ReviewSequence,
  primary: SequenceTrack,
  member: SequenceTrack,
  command: SpeedChange
) {
  if (primary.locked || member.locked) throw new RangeError('track-locked');
  const { rate, anchorEnd } = command;
  const spacing = command.spacing ?? (anchorEnd ? 'free' : 'ripple');
  const target = recordingSpeedTarget(sequence, primary, member, command);
  return {
    ...target,
    ...previewRangeSpeed(
      member,
      target.range,
      rate,
      spacing,
      target.ramp,
      anchorEnd,
      target.recordingEdge
    ),
  };
}

function microphoneTrack(sequence: ReviewSequence, sourceId: string): SequenceTrack {
  const members = sequence.sounds
    .filter((sound) => sound.sourceId === sourceId)
    .sort((a, b) => a.start - b.start);
  const followed = new Set(
    sequence.tracks.flatMap((track) =>
      track.clips.flatMap((clip) =>
        (clip.followers ?? []).flatMap((link) => (link.kind === 'sound' ? [link.itemId] : []))
      )
    )
  );
  const clips = members.map(({ id, start, sourceStart, sourceEnd, rate, holds, ramp, lane }, i) => {
    const previous = members[i - 1];
    if (
      lane !== 'voiceover' ||
      followed.has(id) ||
      (previous && clipEnd(previous) > start && !endsAt(previous, start))
    )
      throw new RangeError('recording-member');
    return {
      id,
      occurrenceId: sourceId,
      sourceId,
      start,
      sourceStart,
      sourceEnd,
      rate,
      holds,
      ...(ramp && { ramp }),
    };
  });
  return { ...videoTrack(sourceId), clips };
}

/** Use the placed microphone's clock for the inspector and the final sound edit. */
export function previewMicrophoneSpeed(
  sequence: ReviewSequence,
  primary: SequenceTrack,
  sourceId: string,
  command: SpeedChange
) {
  const basis = rangeSpeedMotion(primary, command.range);
  const recording = sequence.sources.find((source) => source.id === basis?.sourceId)?.recording;
  const member = sequence.sources.find((source) => source.id === sourceId)?.recording;
  if (!recording || member?.role !== 'microphone' || member.groupId !== recording.groupId)
    throw new RangeError('recording-member');
  const track = microphoneTrack(sequence, sourceId);
  const { layout, range } = previewRecordingSpeed(sequence, primary, track, command);
  // Hidden erasure of an independent voice take cannot be confirmed by the picture preview.
  if (layout.removed.length) throw new RangeError('occupied-clip');
  return { ...layout, range };
}

/** Split through the ordinary sound editor so gains, locks and automatic mutes survive. */
export function changeMicrophoneSpeed(
  sequence: ReviewSequence,
  primary: SequenceTrack,
  sourceId: string,
  command: SpeedChange,
  ids: SequenceIds,
  locked: ReadonlySet<SequenceSound['lane']>
) {
  const { range } = command;
  if (locked.has('voiceover')) throw new RangeError('track-locked');
  let result = sequence;
  for (const time of [range.start, range.end]) {
    const sound = result.sounds.find(
      (piece) =>
        piece.sourceId === sourceId &&
        piece.start < time &&
        time < clipEnd(piece) &&
        !endsAt(piece, time)
    );
    if (sound) result = editSequenceSound(result, sound.id, { kind: 'split', time }, ids, locked);
  }
  const layout = previewMicrophoneSpeed(result, primary, sourceId, command);
  const byId = new Map(layout.clips.map((clip) => [clip.id, clip]));
  const sounds = result.sounds.map((sound) => {
    if (sound.sourceId !== sourceId) return sound;
    const clip = byId.get(sound.id);
    if (!clip) throw new RangeError('recording-offset');
    const map = layout.clocks.get(clip.id);
    const changed = { ...sound, start: clip.start, rate: clip.rate };
    if (clip.ramp) changed.ramp = clip.ramp;
    else delete changed.ramp;
    if (command.audio && sound.start >= range.start && sound.start < range.end)
      changed.speedMode = command.audio;
    if (map)
      changed.gains = sound.gains.map((gain) => ({
        ...gain,
        start: map(gain.start),
        end: map(gain.end),
      }));
    return changed;
  });
  return { ...result, sounds };
}
