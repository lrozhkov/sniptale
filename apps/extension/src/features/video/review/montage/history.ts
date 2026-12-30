import { readSpeedRamps, type RampFormat } from '../speed-ramp-storage';
import { editScenes } from './scene-edit';
import { transferSpeechPlacements, type SpeechPlacement } from '../speech-enhancement';
import { followMarkers } from './structure';
import { syncSequence } from './sequence-sync';
import { planClipGroup } from './clip-group';
import { planClipPlacement } from './clips';
import { clipEnd, spanDuration } from './clock';
import { transportFollowers } from './clip-followers';
import { sameReviewValue } from '../history-value';
import type { QuickEditAdvancedContent, QuickEditUiState } from '../advanced/types';
import { captureGapClocks, preserveGapVisuals } from './materials';
import { differenceOfSequence, replaySequenceChange, type SequenceChange } from './change';
export { differenceOfSequence, type SequenceChange } from './change';
import { editSequence, isFramingCommand, validateSequence, type SequenceCommand } from './commands';
import { insertRecordingGroup, type RecordingChoice } from './recording-group';
import type { ReviewSequence, SequenceIds, SequenceSound } from './model';

/** Multiple recording members are accepted as one ordinary insert operation. */
export function planRecordingGroup(
  sequence: ReviewSequence,
  choices: readonly RecordingChoice[],
  ids: SequenceIds
) {
  const after = insertRecordingGroup(sequence, choices, ids);
  validateSequence(after, sequence);
  return { after, change: differenceOfSequence(sequence, after) };
}

function speechCopySource(
  before: ReviewSequence,
  command: SequenceCommand
): SpeechPlacement | undefined {
  if (command.kind === 'sound' && command.edit.kind === 'split')
    return { kind: 'sound', id: command.soundId };
  if (command.kind !== 'detach') return undefined;
  const clip = before.tracks
    .find(({ id }) => id === command.trackId)
    ?.clips.find(({ id }) => id === command.clipId);
  return clip && { kind: 'occurrence', id: clip.occurrenceId };
}

/** Prepare a whole gesture against one immutable snapshot. No-op gestures have no history entry. */
export function planSequenceEdit(
  sequence: ReviewSequence,
  command: SequenceCommand,
  ids: SequenceIds,
  lockedAudio?: ReadonlySet<SequenceSound['lane']>,
  content?: QuickEditAdvancedContent,
  locks?: QuickEditUiState['lockedTracks'],
  reader?: RampFormat
) {
  if (
    command.kind === 'speed' &&
    (command.ramp || command.microphoneSourceIds?.length) &&
    reader !== readSpeedRamps
  )
    throw new RangeError('unsupported-speed-ramp');
  if (command.kind === 'speed' && command.microphoneSourceIds?.length && locks?.voiceover)
    throw new RangeError('track-locked');
  if (command.kind === 'structure') {
    if (
      'operation' in command &&
      (sequence.tracks.some((t) => t.locked) ||
        Object.entries(locks ?? {}).some(
          ([lane, locked]) => locked && (lane !== 'music' || command.operation.music)
        ))
    )
      throw new RangeError('track-locked');
    if (!content) throw new RangeError('missing-content');
    const changed =
      'value' in command
        ? { sequence: { ...sequence, structure: command.value }, content }
        : editScenes(sequence, content, command.operation, ids);
    if (sameReviewValue(changed.sequence, sequence) && sameReviewValue(changed.content, content))
      return null;
    validateSequence(changed.sequence, sequence);
    return {
      after: changed.sequence,
      change: differenceOfSequence(sequence, changed.sequence),
      independent: undefined,
      ...(!sameReviewValue(content, changed.content)
        ? { content: { before: content, after: changed.content } }
        : {}),
    };
  }
  let basis = sequence;
  if (content && command.kind === 'cut' && command.discard) {
    basis =
      command.mode === 'background'
        ? preserveGapVisuals(sequence, content, command.trackId, [command.range])
        : captureGapClocks(sequence, content, command.trackId, command.range.start);
  }
  if (content && command.kind === 'remove') {
    const ids = new Set(command.group ?? [command.clipId]);
    for (const track of sequence.tracks) {
      const removed = track.clips.filter((clip) => ids.has(clip.id));
      if (!removed.length) continue;
      basis = command.ripple
        ? captureGapClocks(basis, content, track.id, removed[0]!.start)
        : preserveGapVisuals(
            basis,
            content,
            track.id,
            removed.map((clip) => ({ start: clip.start, end: clipEnd(clip) }))
          );
    }
  }
  if (
    content &&
    (command.kind === 'move' || command.kind === 'duplicate') &&
    command.group &&
    command.ripple
  ) {
    const placement = planClipGroup(sequence, command, command.group);
    for (const row of placement.rows) {
      const first = row.items.find((item) => item.step.shift > 0);
      if (first) basis = captureGapClocks(basis, content, row.destination.id, first.step.at);
    }
  } else if (content && command.kind === 'duplicate' && command.ripple) {
    const track = sequence.tracks.find((item) => item.id === command.toTrackId);
    const clip = sequence.tracks
      .find((item) => item.id === command.trackId)
      ?.clips.find((item) => item.id === command.clipId);
    if (track && clip) {
      const plan = planClipPlacement(track, command.time, spanDuration(clip), 'shift');
      if (plan.shift) basis = captureGapClocks(basis, content, track.id, plan.at);
    }
  } else if (content && (command.kind === 'move' || command.kind === 'insert') && command.ripple) {
    const dest = command.kind === 'move' ? command.toTrackId : command.trackId;
    const lifted =
      command.kind === 'move' && command.closeGap
        ? sequence.tracks
            .find((track) => track.id === dest)
            ?.clips.find((clip) => clip.id === command.clipId)
        : undefined;
    basis = captureGapClocks(
      sequence,
      content,
      dest,
      Math.min(command.time, lifted?.start ?? command.time)
    );
  }
  const sync = syncSequence(basis, command, ids, content, locks);
  const after = editSequence(sync?.basis ?? basis, command, ids, lockedAudio);
  if (after === sequence) return null;
  if (command.kind === 'canvas-layout' && content?.canvas?.crop)
    throw new RangeError('canvas-crop-active');
  // Framing leaves all clocks and bindings unchanged, including those on locked audio lanes.
  const framing = isFramingCommand(command);
  // Duplication needs the unshifted originals and the new occurrence IDs together.
  const moved =
    content && !framing && command.kind !== 'duplicate'
      ? transportFollowers(
          sequence,
          after,
          content,
          locks ?? {
            music: !!lockedAudio?.has('music'),
            voiceover: !!lockedAudio?.has('voiceover'),
          },
          undefined,
          sync?.independent,
          command.kind === 'move' && command.solo
            ? new Set(command.group ?? [command.clipId])
            : undefined
        )
      : undefined;
  const result = framing ? after : followMarkers(sequence, moved?.sequence ?? after);
  if (result !== after) validateSequence(result, sequence);
  const corrected =
    moved &&
    transferSpeechPlacements(
      sequence,
      result,
      moved.content.audio,
      speechCopySource(sequence, command)
    );
  const projected =
    moved && corrected && corrected !== moved.content.audio
      ? { ...moved.content, audio: corrected }
      : moved?.content;
  return {
    after: result,
    independent: sync?.independent,
    change: differenceOfSequence(sequence, result),
    ...(content &&
      projected &&
      !sameReviewValue(content, projected) && {
        content: { before: content, after: projected },
      }),
  };
}

/** Validate the merged snapshot even for an admitted history entry. */
export function applySequenceChange(
  sequence: ReviewSequence,
  change: SequenceChange,
  direction: 'undo' | 'redo'
): ReviewSequence {
  const result = replaySequenceChange(sequence, change, direction);
  validateSequence(result);
  return result;
}
