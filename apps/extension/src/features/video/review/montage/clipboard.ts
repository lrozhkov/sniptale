import type { QuickEditAdvancedContent, QuickEditUiState } from '../advanced/types';
import { sameReviewValue } from '../history-value';
import { retainValidJoins } from './appearance';
import { editClipGroup, planClipGroup } from './clip-group';
import { retainEmptyGaps } from './clips';
import { captureGapClocks } from './materials';
import type { ReviewSequence, SequenceIds } from './model';
import { clipDuplicate } from './occurrences';
import { followMarkers } from './structure';

export type ClipSelection = { trackId: string; clipId: string; group?: readonly string[] };
export type ClipDestination = { time: number; toTrackId: string; ripple: boolean };
export function captureClips(
  sequence: ReviewSequence,
  content: QuickEditAdvancedContent,
  selection: ClipSelection
) {
  const members = selection.group ?? [selection.clipId];
  const selected = new Set(members);
  const clips = sequence.tracks
    .flatMap((track) => track.clips)
    .filter((clip) => selected.has(clip.id));
  if (
    !members.length ||
    members.length !== selected.size ||
    clips.length !== members.length ||
    !selected.has(selection.clipId) ||
    !sequence.tracks
      .find((track) => track.id === selection.trackId)
      ?.clips.some((clip) => clip.id === selection.clipId) ||
    clips.some((clip) => clip.cut)
  )
    throw new RangeError('missing-clip');
  const soundIds = new Set(
    clips.flatMap(
      (clip) =>
        clip.followers?.filter((link) => link.kind === 'sound').map((link) => link.itemId) ?? []
    )
  );
  const sources = new Set(
    [...clips, ...sequence.sounds.filter((sound) => soundIds.has(sound.id))].map(
      (clip) => clip.sourceId
    )
  );
  return structuredClone({
    sequence,
    content,
    selection,
    members,
    sources: sequence.sources.filter((source) => sources.has(source.id)),
  });
}
export type ClipSnapshot = ReturnType<typeof captureClips>;

function duplicate(snapshot: ClipSnapshot, destination: ClipDestination) {
  return { ...snapshot.selection, ...destination, kind: 'duplicate' as const };
}
export function previewClipPaste(
  sequence: ReviewSequence,
  snapshot: ClipSnapshot,
  destination: ClipDestination
) {
  return planClipGroup(
    sequence,
    duplicate(snapshot, destination),
    snapshot.members,
    snapshot.sequence
  );
}

export function pasteClips(
  sequence: ReviewSequence,
  content: QuickEditAdvancedContent,
  snapshot: ClipSnapshot,
  destination: ClipDestination,
  ids: SequenceIds,
  locks?: QuickEditUiState['lockedTracks']
) {
  const plan = previewClipPaste(sequence, snapshot, destination);
  if (plan.conflict)
    throw new RangeError(plan.conflict === 'locked' ? 'track-locked' : 'occupied-clip');
  let basis = sequence;
  for (const row of plan.rows) {
    const first = row.items.find((item) => item.step.shift > 0);
    if (first) basis = captureGapClocks(basis, content, row.destination.id, first.step.at);
  }
  const sources = [...basis.sources];
  for (const source of snapshot.sources) {
    const current = sources.find((item) => item.id === source.id);
    if (current && !sameReviewValue(current, source)) throw new RangeError('changed-source');
    if (!current) sources.push(source);
  }
  const after = editClipGroup(
    { ...basis, sources },
    duplicate(snapshot, destination),
    snapshot.members,
    ids,
    snapshot.sequence
  );
  const placed = followMarkers(sequence, {
    ...after,
    tracks: after.tracks.map((track) => retainValidJoins(retainEmptyGaps(track))),
  });
  return clipDuplicate(
    sequence,
    placed,
    content,
    snapshot.members,
    ids,
    locks,
    undefined,
    snapshot
  );
}
