import { sameReviewValue as equal } from '../history-equality';
import type { ReviewSequence, SequenceTrack } from './model';

/** One changed run. The workspace owns operation identity, cursor and generation. */
interface Replacement<T> {
  index: number;
  before: readonly T[];
  after: readonly T[];
}

function difference<T>(before: readonly T[], after: readonly T[]): Replacement<T> | null {
  if (before === after) return null;
  let index = 0;
  let left = before.length;
  let right = after.length;
  while (index < left && index < right && equal(before[index], after[index])) index++;
  if (index === left && index === right) return null;
  while (left > index && right > index && equal(before[left - 1], after[right - 1])) {
    left--;
    right--;
  }
  return { index, before: before.slice(index, left), after: after.slice(index, right) };
}

type Direction = 'undo' | 'redo';

function replace<T>(
  items: readonly T[],
  change: Replacement<T> | null,
  direction: Direction
): readonly T[] {
  if (!change) return items;
  const { index } = change;
  const removed = direction === 'undo' ? change.after : change.before;
  const added = direction === 'undo' ? change.before : change.after;
  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index + removed.length > items.length ||
    !removed.every((item, i) => equal(items[index + i], item))
  )
    throw new RangeError('before-mismatch');
  return [...items.slice(0, index), ...added, ...items.slice(index + removed.length)];
}

function splitTrack(track: SequenceTrack) {
  const { clips, joins, positions, styles, gains, hidden, ...properties } = track;
  return { clips, joins, positions, styles, gains, hidden, properties };
}

function trackDifference(before: SequenceTrack, after: SequenceTrack) {
  const left = splitTrack(before);
  const right = splitTrack(after);
  return {
    id: before.id,
    properties: difference([left.properties], [right.properties]),
    clips: difference(left.clips, right.clips),
    joins: difference(left.joins, right.joins),
    positions: difference(left.positions, right.positions),
    styles: difference(left.styles, right.styles),
    gains: difference(left.gains, right.gains),
    hidden: difference(left.hidden, right.hidden),
  };
}

type TrackDifference = ReturnType<typeof trackDifference>;

function changeTrack(
  track: SequenceTrack,
  change: TrackDifference,
  direction: Direction
): SequenceTrack {
  const properties = replace([splitTrack(track).properties], change.properties, direction);
  if (properties.length !== 1 || properties[0]?.id !== track.id)
    throw new RangeError('before-mismatch');
  return {
    ...properties[0],
    clips: replace(track.clips, change.clips, direction),
    joins: replace(track.joins, change.joins, direction),
    positions: replace(track.positions, change.positions, direction),
    styles: replace(track.styles, change.styles, direction),
    gains: replace(track.gains, change.gains, direction),
    hidden: replace(track.hidden, change.hidden, direction),
  };
}

function framingSettings({
  defaultFit,
  canvasLayout,
}: ReviewSequence): Pick<ReviewSequence, 'defaultFit' | 'canvasLayout'> {
  return { ...(defaultFit ? { defaultFit } : {}), ...(canvasLayout ? { canvasLayout } : {}) };
}

/** Collapse an already validated series of commands into one reversible difference. */
export function differenceOfSequence(before: ReviewSequence, after: ReviewSequence) {
  const left = new Map(before.tracks.map((track) => [track.id, track]));
  const right = new Map(after.tracks.map((track) => [track.id, track]));
  const updates: TrackDifference[] = [];
  for (const [id, track] of left) {
    const changed = right.get(id);
    if (changed && !equal(track, changed)) updates.push(trackDifference(track, changed));
  }
  return {
    ...(before.defaultFit !== after.defaultFit || before.canvasLayout !== after.canvasLayout
      ? { framing: difference([framingSettings(before)], [framingSettings(after)]) }
      : {}),
    ...(before.structure || after.structure
      ? {
          structure: difference(
            before.structure ? [before.structure] : [],
            after.structure ? [after.structure] : []
          ),
        }
      : {}),
    ...(before.composition !== after.composition
      ? {
          composition: difference(
            before.composition ? [before.composition] : [],
            after.composition ? [after.composition] : []
          ),
        }
      : {}),
    ...(before.unplaced || after.unplaced
      ? { unplaced: difference(before.unplaced ?? [], after.unplaced ?? []) }
      : {}),
    sources: difference(before.sources, after.sources),
    sounds: difference(before.sounds, after.sounds),
    backgrounds: difference(before.backgrounds, after.backgrounds),
    order: difference([...left.keys()], [...right.keys()]),
    removed: before.tracks.filter((item) => !right.has(item.id)),
    added: after.tracks.filter((item) => !left.has(item.id)),
    updates,
  };
}

export type SequenceChange = ReturnType<typeof differenceOfSequence>;

/** Replay the accepted material and references, never the command or its ID generator. */
export function replaySequenceChange(
  sequence: ReviewSequence,
  change: SequenceChange,
  direction: Direction
): ReviewSequence {
  const layers = new Map(sequence.tracks.map((track) => [track.id, track]));
  const order = replace([...layers.keys()], change.order, direction);
  const removed = direction === 'undo' ? change.added : change.removed;
  const added = direction === 'undo' ? change.removed : change.added;
  for (const track of removed) {
    if (!equal(layers.get(track.id), track)) throw new RangeError('before-mismatch');
    layers.delete(track.id);
  }
  for (const update of change.updates) {
    const current = layers.get(update.id);
    if (!current) throw new RangeError('before-mismatch');
    layers.set(update.id, changeTrack(current, update, direction));
  }
  for (const track of added) {
    if (layers.has(track.id)) throw new RangeError('duplicate-identity');
    layers.set(track.id, track);
  }
  if (layers.size !== order.length) throw new RangeError('before-mismatch');
  const tracks = order.map((id) => {
    const track = layers.get(id);
    if (!track) throw new RangeError('missing-track');
    return track;
  });
  const framing = replace([framingSettings(sequence)], change.framing ?? null, direction);
  if (framing.length !== 1) throw new RangeError('before-mismatch');
  const structure = replace(
    sequence.structure ? [sequence.structure] : [],
    change.structure ?? null,
    direction
  );
  if (structure.length > 1) throw new RangeError('before-mismatch');
  const unplaced = replace(sequence.unplaced ?? [], change.unplaced ?? null, direction);
  const composition = replace(
    sequence.composition ? [sequence.composition] : [],
    change.composition ?? null,
    direction
  );
  if (composition.length > 1) throw new RangeError('before-mismatch');
  const result = {
    ...framing[0],
    ...(structure[0] ? { structure: structure[0] } : {}),
    ...(composition[0] ? { composition: composition[0] } : {}),
    ...(unplaced.length ? { unplaced } : {}),
    tracks,
    sources: replace(sequence.sources, change.sources, direction),
    sounds: replace(sequence.sounds, change.sounds, direction),
    backgrounds: replace(sequence.backgrounds, change.backgrounds, direction),
  };
  return result;
}
