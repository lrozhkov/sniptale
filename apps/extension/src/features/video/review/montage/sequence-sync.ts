import type { QuickEditAdvancedContent, QuickEditUiState } from '../advanced/types';
import type { SequenceCommand } from './commands';
import { planClipGroup } from './clip-group';
import { followerRanges, timingKey } from './clip-followers';
import { clipEnd, spanDuration } from './clock';
import {
  insideSavedCut,
  planClipPlacement,
  reserveClipSpace,
  rippleRanges,
  closeGap,
} from './clips';
import {
  STILL_CLIP_SECONDS,
  type ReviewSequence,
  type SequenceIds,
  type SequenceRange,
} from './model';
import { captureGapClocks } from './materials';

export type RippleStep = { at: number; shift: number };
export function closingSteps(spans: readonly SequenceRange[]) {
  return spans.map((s) => ({ at: s.end, shift: s.start - s.end }));
}
function rippleSteps(sequence: ReviewSequence, command: SequenceCommand) {
  if (!('sync' in command) || !command.sync?.length) return;
  const owner = sequence.tracks.find((t) => t.id === command.trackId);
  if (!owner) return;
  const exclude = new Set([owner.id]);
  if (command.kind === 'cut') {
    if (!command.discard || command.mode !== 'ripple') return;
    return { exclude, steps: closingSteps(rippleRanges(owner, command.range)) };
  }
  if (!command.ripple) return;
  if (command.kind === 'insert') {
    const length = command.insertRange
      ? command.insertRange.end - command.insertRange.start
      : command.still
        ? STILL_CLIP_SECONDS
        : command.source.duration;
    return { exclude, steps: [planClipPlacement(owner, command.time, length, 'shift')] };
  }
  const selected = new Set(command.group ?? [command.clipId]);
  for (const track of sequence.tracks)
    if (track.clips.some((c) => selected.has(c.id))) exclude.add(track.id);
  if (command.kind === 'remove') {
    return {
      exclude,
      steps: closingSteps(
        owner.clips
          .filter((c) => selected.has(c.id))
          .map((c) => ({ start: c.start, end: clipEnd(c) }))
      ),
    };
  }
  if (command.closeGap) return;
  exclude.add(command.toTrackId);
  if (command.group) {
    const plan = planClipGroup(sequence, command, command.group);
    for (const row of plan.rows) exclude.add(row.destination.id);
    const row = plan.rows.find((r) => r.source.id === owner.id);
    return { exclude, steps: row?.items.map((i) => i.step) ?? [] };
  }
  const target = sequence.tracks.find((t) => t.id === command.toTrackId);
  const clip = owner.clips.find((c) => c.id === command.clipId);
  if (target && clip)
    return {
      exclude,
      steps: [
        planClipPlacement(
          target,
          command.time,
          spanDuration(clip),
          'shift',
          command.kind === 'move' ? clip.id : undefined
        ),
      ],
    };
}

// Additional lanes follow the anchor row once. A closing edit never deletes their media.
export function syncImpact(
  sequence: ReviewSequence,
  content: QuickEditAdvancedContent | undefined,
  sync: readonly string[],
  exclude: ReadonlySet<string>,
  steps: readonly RippleStep[],
  locks?: QuickEditUiState['lockedTracks']
) {
  const tracks = sequence.tracks.filter(
    (t) => sync.includes('video:' + t.id) && !exclude.has(t.id)
  );
  const shiftAt = (time: number) =>
    steps.reduce((delta, s) => (time >= s.at ? delta + s.shift : delta), 0);
  const independent = new Map<string, { id: string; delta: number }>();
  const linked = new Set(
    sequence.tracks.flatMap((t) =>
      t.clips.flatMap((c) => (c.followers ?? []).map((l) => timingKey(l.kind, l.itemId)))
    )
  );
  const items = [];
  let blocked: string | undefined;
  for (const track of tracks) {
    if (track.locked) blocked = track.id;
    for (const step of steps) {
      if (
        step.shift < 0 &&
        planClipPlacement(track, step.at + step.shift, -step.shift, 'free').conflict
      )
        blocked = track.id;
      if (step.shift > 0 && insideSavedCut(track, step.at)) blocked = track.id;
    }
  }
  if (content && sync.some((s) => !s.startsWith('video:')))
    for (const item of followerRanges(sequence, content)) {
      const key = timingKey(item.kind, item.itemId);
      const delta = shiftAt(item.start);
      if (
        !delta ||
        !sync.includes(item.lane) ||
        linked.has(key) ||
        item.occurrence ||
        item.sourceBound
      )
        continue;
      const conflict = !!locks?.[item.lane] || !!item.complex || item.start + delta < 0;
      if (conflict) blocked = item.lane;
      independent.set(key, { id: item.itemId, delta });
      items.push({ ...item, delta, conflict });
    }
  return { tracks, items, independent, blocked, shiftAt };
}
export function syncSequence(
  sequence: ReviewSequence,
  command: SequenceCommand,
  ids: SequenceIds,
  content?: QuickEditAdvancedContent,
  locks?: QuickEditUiState['lockedTracks']
) {
  const plan = rippleSteps(sequence, command);
  if (!plan || !('sync' in command) || !command.sync) return;
  const steps = plan.steps.filter((s) => s.shift !== 0);
  if (!steps.length) return;
  const impact = syncImpact(sequence, content, command.sync, plan.exclude, steps, locks);
  if (impact.blocked) throw new RangeError('sync-blocked');
  let basis = sequence;
  for (const track of impact.tracks) {
    if (content)
      basis = captureGapClocks(
        basis,
        content,
        track.id,
        Math.min(...steps.map((s) => Math.min(s.at, s.at + s.shift)))
      );
    let row = basis.tracks.find((t) => t.id === track.id)!;
    for (const { at, shift } of [...steps].sort((a, b) => b.at - a.at)) {
      if (shift > 0) row = reserveClipSpace(row, at, shift, true, ids);
      else row = closeGap(row, at + shift, at, ids);
    }
    basis = { ...basis, tracks: basis.tracks.map((t) => (t.id === track.id ? row : t)) };
  }
  return { basis, independent: impact.independent };
}
