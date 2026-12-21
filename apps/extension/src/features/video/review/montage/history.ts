import type { QuickEditAdvancedContent } from '../advanced/types';
import { captureGapClocks, preserveGapVisuals } from './materials';
import { differenceOfSequence, replaySequenceChange, type SequenceChange } from './change';
export { differenceOfSequence, type SequenceChange } from './change';
import { editSequence, validateSequence, type SequenceCommand } from './commands';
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

/** Prepare a whole gesture against one immutable snapshot. No-op gestures have no history entry. */
export function planSequenceEdit(
  sequence: ReviewSequence,
  command: SequenceCommand,
  ids: SequenceIds,
  lockedAudio?: ReadonlySet<SequenceSound['lane']>,
  content?: QuickEditAdvancedContent
) {
  let basis = sequence;
  if (content && command.kind === 'cut' && command.discard) {
    basis =
      command.mode === 'background'
        ? preserveGapVisuals(sequence, content, command.trackId, command.range)
        : captureGapClocks(sequence, content, command.trackId, command.range.start);
  }
  if (content && command.kind === 'remove' && command.ripple && !command.group?.length) {
    const clip = sequence.tracks
      .find((track) => track.id === command.trackId)
      ?.clips.find((item) => item.id === command.clipId);
    if (clip) basis = captureGapClocks(sequence, content, command.trackId, clip.start);
  }
  const after = editSequence(basis, command, ids, lockedAudio);
  if (after === sequence) return null;
  return { after, change: differenceOfSequence(sequence, after) };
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
