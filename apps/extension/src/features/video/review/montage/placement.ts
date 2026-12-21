import {
  DEFAULT_CAMERA_APPEARANCE,
  interpolateCameraCrop,
  isCameraCrop,
  type CameraCrop,
} from '../../project/camera/appearance';
import {
  cameraSplitPanels,
  FULL_CAMERA_PANEL,
  interpolateCameraScreen,
  isCameraScreenBehavior,
  isCameraSplitFraming,
  isCameraSplitSide,
  type CameraScreenPanel,
} from '../../project/camera/split';
import { isBoundedNumber } from '../../project/validation/primitives';
import { sameReviewValue } from '../history-value';
import { sequenceDuration } from './clock';
import type {
  ReviewSequence,
  SequenceLayout,
  SequencePosition,
  SequencePositionKey,
  SequenceTrack,
} from './model';

function partners(layout: SequenceLayout): readonly string[] {
  if (layout.kind === 'pair') return [layout.partnerId];
  if (layout.kind === 'grid' || layout.kind === 'column') return layout.partnerIds;
  return [];
}

/** The author owns the key, even if a different video is placed in the first cell. */
export function arrangementMembers(owner: string, layout: SequenceLayout) {
  const members = [...partners(layout)];
  const index = 'ownerIndex' in layout ? (layout.ownerIndex ?? 0) : 0;
  if (!Number.isInteger(index) || index < 0 || index > members.length)
    throw new RangeError('placement-index');
  members.splice(index, 0, owner);
  return members;
}

export function arrangementOrder(
  kind: 'grid' | 'column',
  owner: string,
  members: readonly string[]
): SequenceLayout {
  const ownerIndex = members.indexOf(owner);
  if (ownerIndex < 0) throw new RangeError('placement-target');
  return {
    kind,
    partnerIds: members.filter((id) => id !== owner),
    ...(ownerIndex ? { ownerIndex } : {}),
  };
}

/** A removal releases shared panels in both directions, including points held under a cut. */
export function positionPartners(sequence: ReviewSequence, track: SequenceTrack) {
  function linked(item: SequenceTrack) {
    const poses = [
      item.position,
      ...item.positions,
      ...item.clips.flatMap((clip) => clip.cut?.saved?.positions ?? []),
    ];
    return new Set(poses.flatMap((pose) => partners(pose.layout)));
  }
  const targets = linked(track);
  return sequence.tracks.filter(
    (candidate) =>
      candidate.id !== track.id && (targets.has(candidate.id) || linked(candidate).has(track.id))
  );
}

function validatePosition(position: SequencePosition, trackId: string, ids: ReadonlySet<string>) {
  const { placement, crop, split, screenBehavior, splitFraming, layout } = position;
  if (
    !isBoundedNumber(placement.x, 0, 1) ||
    !isBoundedNumber(placement.y, 0, 1) ||
    !isBoundedNumber(placement.width, Number.EPSILON, 1) ||
    !isBoundedNumber(placement.height, Number.EPSILON, 1) ||
    placement.x + placement.width > 1 + 1e-9 ||
    placement.y + placement.height > 1 + 1e-9 ||
    (crop !== undefined && !isCameraCrop(crop)) ||
    (split != null && !isCameraSplitSide(split)) ||
    (screenBehavior !== undefined && !isCameraScreenBehavior(screenBehavior)) ||
    (splitFraming !== undefined && !isCameraSplitFraming(splitFraming))
  )
    throw new RangeError('placement-geometry');
  if (layout.kind === 'full' || layout.kind === 'window') return [];
  const targets = arrangementMembers(trackId, layout);
  if (
    targets.length < 2 ||
    new Set(targets).size !== targets.length ||
    targets.some((id) => !ids.has(id))
  )
    throw new RangeError('placement-target');
  return targets;
}

function validateKeys(keys: readonly SequencePositionKey[], ids: Set<string>) {
  let previous = -1;
  for (const point of keys) {
    if (!point.id.trim() || ids.has(point.id)) throw new RangeError('placement-key');
    if (!Number.isFinite(point.time) || point.time < 0 || point.time <= previous)
      throw new RangeError('placement-time');
    if (
      !['none', 'ease-in-out', 'shrink'].includes(point.transition.type) ||
      !isBoundedNumber(point.transition.duration, 0, 60)
    )
      throw new RangeError('placement-transition');
    ids.add(point.id);
    previous = point.time;
  }
}

function windows(track: SequenceTrack) {
  return [track.position, ...track.positions].map((position, index) => ({
    position,
    start: track.positions[index - 1]?.time ?? 0,
    end: track.positions[index]?.time ?? Infinity,
  }));
}

function checkDependencies(before: ReviewSequence, after: ReviewSequence) {
  const locked = new Set(before.tracks.filter((track) => track.locked).map((track) => track.id));
  if (!locked.size) return;
  const previous = new Map(before.tracks.map((track) => [track.id, track]));
  const current = new Map(after.tracks.map((track) => [track.id, track]));
  // A cut or a private point can shorten a shared layout. Its open end is independent of
  // project duration, so extending an unrelated track never counts as editing the layout.
  const shared = (track?: SequenceTrack) =>
    track
      ? windows(track).filter(({ position }) =>
          partners(position.layout).some((id) => locked.has(id))
        )
      : [];
  for (const id of new Set([...previous.keys(), ...current.keys()])) {
    const from = previous.get(id);
    const to = current.get(id);
    if (from?.position === to?.position && from?.positions === to?.positions) continue;
    if (!sameReviewValue(shared(from), shared(to))) throw new RangeError('track-locked');
  }
}

class SequencePlacementConflict extends RangeError {
  constructor(
    readonly targetId: string,
    readonly owners: readonly string[],
    readonly start: number,
    readonly end: number
  ) {
    super('placement-conflict');
  }
}

/** Validate references in all authored poses, including masked or temporarily empty cells. */
export function validateSequencePositions(sequence: ReviewSequence, before?: ReviewSequence): void {
  if (before) checkDependencies(before, sequence);
  const duration = sequenceDuration(sequence);
  const ids = new Set(sequence.tracks.map((track) => track.id));
  const claims = new Map<string, { owner: string; start: number; end: number }[]>();
  for (const track of sequence.tracks) {
    const keyIds = new Set<string>();
    if (track.webcam) {
      validateKeys(track.webcam.positions, keyIds);
      for (const pose of [track.webcam.position, ...track.webcam.positions]) {
        if (pose.layout.kind !== 'window' && pose.layout.kind !== 'full')
          throw new RangeError('placement-target');
        validatePosition(pose, track.id, ids);
      }
    }
    validateKeys(track.positions, keyIds);
    // A cut stores keys at offsets within the cut. They cannot own a panel until restored.
    for (const clip of track.clips) {
      const saved = clip.cut?.saved;
      if (!saved) continue;
      validateKeys(saved.positions, keyIds);
      for (const key of saved.positions) validatePosition(key, track.id, ids);
    }
    for (const { position, start, end } of windows(track)) {
      const targets = validatePosition(position, track.id, ids);
      if (start >= duration || start === end) continue;
      for (const id of targets) {
        const intervals = claims.get(id) ?? [];
        intervals.push({ owner: track.id, start, end });
        claims.set(id, intervals);
      }
    }
  }
  for (const [targetId, intervals] of claims) {
    intervals.sort((a, b) => a.start - b.start);
    for (let i = 1; i < intervals.length; i++) {
      const previous = intervals[i - 1]!;
      const current = intervals[i]!;
      if (current.start < previous.end)
        throw new SequencePlacementConflict(
          targetId,
          [previous.owner, current.owner],
          current.start,
          Math.min(previous.end, current.end, duration)
        );
    }
  }
}

function editableTrack(sequence: ReviewSequence, id: string) {
  const track = sequence.tracks.find((entry) => entry.id === id);
  if (!track) throw new RangeError('placement-track');
  if (track.locked) throw new RangeError('track-locked');
  return track;
}

function replaceTrack(sequence: ReviewSequence, track: SequenceTrack, next: SequenceTrack) {
  const result = {
    ...sequence,
    tracks: sequence.tracks.map((item) => (item === track ? next : item)),
  };
  validateSequencePositions(result, sequence);
  return result;
}

/** A new point at an occupied instant edits that point. A move cannot replace a neighbour. */
export function setSequencePosition(
  sequence: ReviewSequence,
  trackId: string,
  value: SequencePosition | SequencePositionKey
): ReviewSequence {
  const track = editableTrack(sequence, trackId);
  if (!('id' in value)) return replaceTrack(sequence, track, { ...track, position: value });
  if (!value.id.trim()) throw new RangeError('placement-key');
  if (value.time >= sequenceDuration(sequence)) throw new RangeError('placement-time');
  const selected = track.positions.find((item) => item.id === value.id);
  const existing = selected ?? track.positions.find((item) => item.time === value.time);
  const positions = track.positions.filter((item) => item !== existing);
  positions.push(existing ? { ...value, id: existing.id } : value);
  positions.sort((a, b) => a.time - b.time);
  return replaceTrack(sequence, track, { ...track, positions });
}

/** Removing one point resumes the preceding pose without changing any partner's own keys. */
export function removeSequencePosition(
  sequence: ReviewSequence,
  trackId: string,
  keyId: string
): ReviewSequence {
  const track = editableTrack(sequence, trackId);
  const positions = track.positions.filter((item) => item.id !== keyId);
  if (track.positions.length === positions.length) throw new RangeError('placement-key');
  return replaceTrack(sequence, track, { ...track, positions });
}

export function withoutPartner<T extends SequencePosition>(position: T, id: string): T {
  const { layout } = position;
  if (!partners(layout).includes(id)) return position;
  if (layout.kind === 'grid' || layout.kind === 'column') {
    const removed = layout.partnerIds.indexOf(id);
    const partnerIds = layout.partnerIds.filter((target) => target !== id);
    const index = layout.ownerIndex ?? 0;
    const ownerIndex = removed < index ? index - 1 : index;
    if (partnerIds.length)
      return {
        ...position,
        layout: { kind: layout.kind, partnerIds, ...(ownerIndex ? { ownerIndex } : {}) },
      };
  }
  return { ...position, layout: { kind: 'window' } };
}

function unlinkKeys(keys: readonly SequencePositionKey[], id: string) {
  if (!keys.some((key) => partners(key.layout).includes(id))) return keys;
  return keys.map((key) => withoutPartner(key, id));
}

/** Clean references on the candidate after track removal, before publishing any change. */
export function releasePlacementTarget(
  sequence: ReviewSequence,
  deleted: SequenceTrack
): ReviewSequence {
  if (deleted.locked) throw new RangeError('track-locked');
  const tracks = sequence.tracks.map((track) => {
    const position = withoutPartner(track.position, deleted.id);
    const positions = unlinkKeys(track.positions, deleted.id);
    const clips = track.clips.map((clip) => {
      const { cut } = clip;
      if (!cut?.saved) return clip;
      const keys = unlinkKeys(cut.saved.positions, deleted.id);
      if (keys === cut.saved.positions) return clip;
      return { ...clip, cut: { ...cut, saved: { ...cut.saved, positions: keys } } };
    });
    if (
      position === track.position &&
      positions === track.positions &&
      clips.every((clip, index) => clip === track.clips[index])
    )
      return track;
    if (track.locked) throw new RangeError('track-locked');
    return { ...track, position, positions, clips };
  });
  const result = { ...sequence, tracks };
  validateSequencePositions(result, { ...sequence, tracks: [...sequence.tracks, deleted] });
  return result;
}

function panels(
  owner: string,
  position: SequencePosition,
  visible: ReadonlySet<string>,
  shared = false
) {
  const { layout, splitFraming } = position;
  const result = new Map<string, CameraScreenPanel>();
  result.set(owner, layout.kind === 'full' ? FULL_CAMERA_PANEL : position.placement);
  if (layout.kind === 'pair') {
    // The existing two-pane view releases the screen before the paired camera starts.
    if (!visible.has(owner) || !visible.has(layout.partnerId)) return result;
    const pair = cameraSplitPanels(
      position.split ?? 'right',
      shared && (!position.screenBehavior || position.screenBehavior === 'shrink')
        ? undefined
        : (position.screenBehavior ?? 'shrink'),
      splitFraming,
      shared ? 0 : undefined
    );
    result.set(owner, pair.camera);
    result.set(layout.partnerId, pair.screen);
  } else if (layout.kind === 'grid') {
    const members = arrangementMembers(owner, layout);
    const columns =
      position.gridFlow === 'rows'
        ? 1
        : position.gridFlow === 'columns'
          ? members.length
          : Math.min(members.length, position.gridColumns || Math.ceil(Math.sqrt(members.length)));
    const rows = Math.ceil(members.length / columns);
    const slack = rows * columns - members.length;
    const shift =
      position.lastRow === 'end' ? slack : position.lastRow === 'center' ? slack / 2 : 0;
    members.forEach((id, index) => {
      result.set(id, {
        x: ((index % columns) + (index >= (rows - 1) * columns ? shift : 0)) / columns,
        y: Math.floor(index / columns) / rows,
        width: 1 / columns,
        height: 1 / rows,
      });
    });
  } else if (layout.kind === 'column') {
    const side = position.stripSide ?? 'right';
    const { screen, camera } = cameraSplitPanels(
      side,
      undefined,
      splitFraming ?? { ratio: '1/3', screenPan: { x: 0, y: 0 } },
      shared ? 0 : undefined
    );
    const [featured, ...column] = arrangementMembers(owner, layout);
    result.set(featured!, screen);
    const span = 1 / Math.min(column.length, position.columnLimit ?? column.length);
    column.forEach((id, index) => {
      result.set(
        id,
        side === 'top' || side === 'bottom'
          ? { ...camera, x: index * span, width: span }
          : { ...camera, y: index * span, height: span }
      );
    });
  }
  return result;
}

/** The editor shows the final cell boundaries, before any crop or transition. */
export function arrangementCells(owner: string, position: SequencePosition) {
  const { layout } = position;
  if (layout.kind === 'pair') {
    const { screen, camera } = cameraSplitPanels(
      position.split ?? 'right',
      undefined,
      position.splitFraming
    );
    return [
      { id: owner, box: camera },
      { id: layout.partnerId, box: screen },
    ].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  }
  const slots = panels(owner, position, new Set());
  return arrangementMembers(owner, layout).map((id) => ({ id, box: slots.get(id)! }));
}

function poseAt(track: SequenceTrack, time: number, visible: ReadonlySet<string>, shared: boolean) {
  const index = track.positions.findLastIndex((point) => point.time <= time);
  const key = track.positions[index];
  const current = key ?? track.position;
  // Shared composition transitions interpolate the resolved cells in projection.ts.
  const duration =
    !shared && key && key.transition.type !== 'none'
      ? Math.min(key.transition.duration, (track.positions[index + 1]?.time ?? Infinity) - key.time)
      : 0;
  const progress = key && duration > 0 ? Math.min(1, (time - key.time) / duration) : 1;
  const eased = progress * progress * (3 - 2 * progress);
  const previous = progress < 1 ? (track.positions[index - 1] ?? track.position) : current;
  const to = panels(track.id, current, visible, shared);
  const from = previous === current ? to : panels(track.id, previous, visible, shared);
  const base = track.position.crop ?? track.decoration?.appearance ?? DEFAULT_CAMERA_APPEARANCE;
  const crop = interpolateCameraCrop(previous.crop ?? base, current.crop ?? base, eased);
  const destination = to.get(track.id)!;
  const panel =
    progress < 1 ? interpolateCameraScreen(from.get(track.id)!, destination, eased) : destination;
  const placement = key?.transition.type === 'shrink' ? shrinkPanel(panel, progress) : panel;
  return { trackId: track.id, start: key?.time ?? 0, placement, crop, from, to, eased };
}

export function shrinkPanel(panel: CameraScreenPanel, progress: number): CameraScreenPanel {
  if (progress <= 0 || progress >= 1) return panel;
  const scale = 1 - 0.55 * Math.sin(Math.PI * progress) ** 2;
  return {
    ...panel,
    x: panel.x + (panel.width * (1 - scale)) / 2,
    y: panel.y + (panel.height * (1 - scale)) / 2,
    width: panel.width * scale,
    height: panel.height * scale,
  };
}

interface SequencePlacement {
  trackId: string;
  ownerId: string;
  placement: CameraScreenPanel;
  crop: CameraCrop;
  visible: boolean;
}

/** Project authored placements in paint order. Shared panels never edit a participant's own keys. */
export function sequencePlacementsAt(
  sequence: ReviewSequence,
  time: number,
  sampled: ReadonlySet<string>
): readonly SequencePlacement[] {
  if (!Number.isFinite(time) || time < 0) throw new RangeError('placement-time');
  const visible = new Set<string>();
  for (const track of sequence.tracks) {
    if (
      sampled.has(track.id) &&
      track.visible &&
      !track.hidden.some((range) => range.start <= time && time < range.end)
    )
      visible.add(track.id);
  }
  // Gaps in the shared timeline leave the cell empty, including an absent split partner.
  const occupied = sequence.composition
    ? new Set(sequence.tracks.map((track) => track.id))
    : visible;
  const poses = sequence.tracks.map((track) =>
    poseAt(track, time, occupied, !!sequence.composition)
  );
  const active = new Map<string, ReturnType<typeof poseAt>>();
  const outgoing = new Map<string, ReturnType<typeof poseAt>>();
  for (const pose of poses) {
    if (pose.to.size > 1) {
      for (const id of pose.to.keys()) active.set(id, pose);
    }
    if (pose.from !== pose.to) {
      for (const id of pose.from.keys()) {
        const earlier = outgoing.get(id);
        if (!pose.to.has(id) && (!earlier || earlier.start < pose.start)) outgoing.set(id, pose);
      }
    }
  }
  // Another owner can both enter and leave before an old exit animation ends.
  // Once superseded, that exit never resumes, even when seeking directly into its tail.
  if (outgoing.size) {
    for (const track of sequence.tracks) {
      for (const key of track.positions) {
        if (key.time > time) break;
        const targets = partners(key.layout);
        if (!targets.length) continue;
        for (const id of [track.id, ...targets]) {
          const exit = outgoing.get(id);
          if (exit && key.time >= exit.start) outgoing.delete(id);
        }
      }
    }
  }
  return poses.map(({ trackId, placement, crop }) => {
    // A new owner takes precedence at a touching boundary, even during an outgoing animation.
    const owner = active.get(trackId) ?? outgoing.get(trackId);
    if (owner && owner.trackId !== trackId) {
      placement = interpolateCameraScreen(
        owner.from.get(trackId) ?? placement,
        owner.to.get(trackId) ?? placement,
        owner.eased
      );
    }
    return {
      trackId,
      ownerId: owner?.trackId ?? trackId,
      placement,
      crop,
      visible: visible.has(trackId),
    };
  });
}
