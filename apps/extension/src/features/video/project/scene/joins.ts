import { isBoundedNumber, MAX_VIDEO_PROJECT_DURATION_SECONDS } from '../validation/primitives';
import { resolveClipLogicalLaneId } from '../timeline/logical-lanes';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { VideoProject } from '../types/model';
import {
  parseCompositionJoinSettings,
  fitCompositionJoinPortions,
  evaluateCompositionJoin,
} from './composition-join';
import type { VideoProjectCompositionJoin, VideoProjectCompositionJoinPlan } from './joins-types';

function identity(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value
  );
}

/** Admits bounded clip-edge descriptors without resolving resources or repairing their references. */
export function parseVideoProjectCompositionJoins(
  value: unknown
): VideoProjectCompositionJoin[] | null {
  if (!Array.isArray(value) || value.length > 128) return null;
  const result: VideoProjectCompositionJoin[] = [];
  const ids = new Set<string>();
  const edges = new Set<string>();
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      Object.keys(entry).some(
        (key) =>
          ![
            'id',
            'clipId',
            'edge',
            'transition',
            'sampling',
            'sourceRange',
            'disabled',
            'point',
            'scope',
          ].includes(key)
      ) ||
      !identity(entry['id']) ||
      (entry['sampling'] !== undefined && entry['sampling'] !== 'cut')
    )
      return null;
    const range = entry['sourceRange'];
    let sourceRange: NonNullable<VideoProjectCompositionJoin['sourceRange']> | undefined;
    if (range !== undefined) {
      if (
        entry['sampling'] !== 'cut' ||
        !isRecord(range) ||
        Object.keys(range).some(
          (key) => !['assetId', 'sourceInstanceId', 'start', 'end'].includes(key)
        ) ||
        !identity(range['assetId']) ||
        !identity(range['sourceInstanceId']) ||
        !isBoundedNumber(range['start'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) ||
        !isBoundedNumber(range['end'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) ||
        range['end'] <= range['start']
      )
        return null;
      sourceRange = {
        assetId: range['assetId'],
        sourceInstanceId: range['sourceInstanceId'],
        start: range['start'],
        end: range['end'],
      };
    }
    const hasAnchor = entry['clipId'] !== undefined || entry['edge'] !== undefined;
    if (
      hasAnchor
        ? !identity(entry['clipId']) || (entry['edge'] !== 'start' && entry['edge'] !== 'end')
        : !sourceRange
    )
      return null;
    const scope = entry['scope'];
    if (scope !== undefined && (scope !== 'video' || entry['sampling'] !== 'cut')) return null;
    const rawPoint = entry['point'];
    let point: VideoProjectCompositionJoin['point'];
    if (rawPoint !== undefined) {
      if (
        entry['sampling'] !== 'cut' ||
        entry['edge'] !== 'start' ||
        range !== undefined ||
        !isRecord(rawPoint) ||
        Object.keys(rawPoint).some(
          (key) =>
            key !== 'clock' && key !== 'time' && key !== 'freezeId' && key !== 'authoredSplit'
        ) ||
        (rawPoint['clock'] !== 'source' &&
          rawPoint['clock'] !== 'hold' &&
          rawPoint['clock'] !== 'splice') ||
        !isBoundedNumber(rawPoint['time'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS)
      )
        return null;
      const freezeId = rawPoint['freezeId'];
      if (freezeId !== undefined && (!identity(freezeId) || rawPoint['clock'] !== 'hold'))
        return null;
      const authoredSplit = rawPoint['authoredSplit'];
      if (
        authoredSplit !== undefined &&
        !isBoundedNumber(authoredSplit, 0, MAX_VIDEO_PROJECT_DURATION_SECONDS)
      )
        return null;
      point = {
        ...(authoredSplit !== undefined ? { authoredSplit } : {}),
        clock: rawPoint['clock'],
        time: rawPoint['time'],
        ...(freezeId ? { freezeId } : {}),
      };
    }
    const raw = entry['transition'];
    const disabled = entry['disabled'];
    if (disabled !== undefined && (disabled !== true || raw === undefined)) return null;
    if (
      raw !== undefined &&
      (!isRecord(raw) ||
        (raw['type'] !== 'gl' &&
          Object.keys(raw).some((key) => !['type', 'before', 'after', 'color'].includes(key))))
    )
      return null;
    const transition =
      raw === undefined
        ? undefined
        : parseCompositionJoinSettings(raw, point ? MAX_VIDEO_PROJECT_DURATION_SECONDS : undefined);
    const pair = hasAnchor ? JSON.stringify([entry['clipId'], entry['edge'], point]) : undefined;
    if (transition === null || ids.has(entry['id']) || (pair !== undefined && edges.has(pair)))
      return null;
    ids.add(entry['id']);
    if (pair !== undefined) edges.add(pair);
    const base = {
      id: entry['id'],
      ...(point ? { point } : {}),
      ...(scope ? { scope: 'video' as const } : {}),
      ...(transition ? { transition } : {}),
      ...(disabled ? { disabled: true as const } : {}),
    };
    if (identity(entry['clipId']) && (entry['edge'] === 'start' || entry['edge'] === 'end')) {
      const anchor: { clipId: string; edge: 'start' | 'end' } = {
        clipId: entry['clipId'],
        edge: entry['edge'],
      };
      result.push(
        entry['sampling'] === 'cut'
          ? { ...base, ...anchor, sampling: 'cut', ...(sourceRange ? { sourceRange } : {}) }
          : { ...base, ...anchor }
      );
    } else if (sourceRange) result.push({ ...base, sampling: 'cut', sourceRange });
  }
  return result;
}

/** Only ordinary image/video placements can own a bookend composition boundary. */
export function hasValidVideoProjectCompositionJoinReferences(project: VideoProject): boolean {
  return (project.compositionJoins ?? []).every((entry) => {
    const range = entry.sourceRange;
    if (
      range &&
      !project.assets.some(
        (asset) =>
          asset.id === range.assetId &&
          (asset.type === 'VIDEO' || asset.type === 'RECORDING') &&
          typeof asset.metadata.duration === 'number' &&
          range.end <= asset.metadata.duration
      )
    )
      return false;
    if (entry.clipId === undefined) return range !== undefined;
    return project.clips.some(
      (clip) =>
        clip.id === entry.clipId &&
        (!(entry.point || entry.scope) || clip.type === 'VIDEO') &&
        (!entry.point?.freezeId ||
          (clip.type === 'VIDEO' &&
            !!clip.disabledFreezes?.some(
              (hold) => hold.id === entry.point?.freezeId && entry.point.time <= hold.duration
            ))) &&
        (clip.type === 'IMAGE' || clip.type === 'VIDEO') &&
        (!range ||
          (clip.type === 'VIDEO' &&
            clip.assetId === range.assetId &&
            (clip.sourceInstanceId ?? clip.id) === range.sourceInstanceId))
    );
  });
}

/** Map a continuous seam without rounding to a preview or export cadence. */
export function compositionJoinSeam(
  boundary: VideoProjectCompositionJoin,
  clip: VideoProject['clips'][number]
) {
  const point = boundary.point;
  if (!point) return boundary.edge === 'start' ? clip.startTime : clip.startTime + clip.duration;
  if (
    clip.type !== 'VIDEO' ||
    point.freezeId ||
    (point.clock === 'hold' && clip.playbackWindow?.holdAt === undefined)
  )
    return null;
  const offset =
    point.clock === 'hold'
      ? point.time - (clip.playbackWindow?.offset ?? 0)
      : (point.time - clip.sourceStart) / (clip.playbackRate ?? 1);
  // One microsecond covers round-off at a shared source edge after a speed change.
  return offset < -0.000001 || offset > clip.duration + 0.000001
    ? null
    : clip.startTime + Math.min(clip.duration, Math.max(0, offset));
}

/** Split endpoints follow their descendant; deletion never redirects to a neighbouring track. */
export function reconcileVideoProjectCompositionJoins(
  project: VideoProject,
  splitLineage?: ReadonlyMap<string, string>
): VideoProject {
  if (!project.compositionJoins) return project;
  const media = new Set(
    project.clips
      .filter((clip) => clip.type === 'IMAGE' || clip.type === 'VIDEO')
      .map((clip) => clip.id)
  );
  let changed = false;
  const compositionJoins: VideoProjectCompositionJoin[] = [];
  for (const entry of project.compositionJoins) {
    const range = entry.sourceRange;
    if (range && !project.assets.some((asset) => asset.id === range.assetId)) {
      changed = true;
      continue;
    }
    if (entry.clipId === undefined) {
      compositionJoins.push(entry);
      continue;
    }
    const tail = splitLineage?.get(entry.clipId);
    const descendant =
      entry.edge === 'end' ||
      (entry.point &&
        tail &&
        project.clips.some(
          (item) =>
            item.id === tail &&
            (entry.point?.freezeId
              ? item.type === 'VIDEO' &&
                item.disabledFreezes?.some((hold) => hold.id === entry.point?.freezeId)
              : compositionJoinSeam(entry, item) !== null)
        ))
        ? tail
        : undefined;
    const clipId = descendant && media.has(descendant) ? descendant : entry.clipId;
    const clip = project.clips.find((item) => item.id === clipId);
    if (
      !media.has(clipId) ||
      (range &&
        (!clip ||
          clip.type !== 'VIDEO' ||
          clip.assetId !== range.assetId ||
          (clip.sourceInstanceId ?? clip.id) !== range.sourceInstanceId))
    ) {
      changed = true;
      if (range) {
        const { clipId: _clip, edge: _edge, ...retained } = entry;
        compositionJoins.push({ ...retained, sampling: 'cut', sourceRange: range });
      }
      continue;
    }
    if (clipId !== entry.clipId) {
      changed = true;
      compositionJoins.push({ ...entry, clipId });
    } else compositionJoins.push(entry);
  }

  return changed ? { ...project, compositionJoins } : project;
}

function firstTickAtOrAfter(time: number, fps: number): number {
  let tick = Math.ceil(time * fps);
  // Correct floating multiplication at exact cadence boundaries using the render clock itself.
  while (tick > 0 && (tick - 1) / fps >= time) tick--;
  while (tick / fps < time) tick++;
  return tick;
}

/** Resolves whole-composition regions without making one output cadence a document constraint. */
export function resolveVideoProjectCompositionJoinPlans(
  project: VideoProject
): VideoProjectCompositionJoinPlan[] {
  const anchored = (project.compositionJoins ?? [])
    .flatMap((boundary) => {
      if (boundary.clipId === undefined) return [];
      const clip = project.clips.find(
        (item) => item.id === boundary.clipId && (item.type === 'IMAGE' || item.type === 'VIDEO')
      );
      if (!clip) throw new Error('Missing composition join anchor.');
      const seam = compositionJoinSeam(boundary, clip);
      if (seam === null || (boundary.point && (!boundary.transition || boundary.disabled)))
        return [];
      const range = boundary.sourceRange;
      if (range) {
        const others = project.clips.filter(
          (other) =>
            other.id !== clip.id &&
            other.type === 'VIDEO' &&
            other.assetId === range.assetId &&
            (other.sourceInstanceId ?? other.id) === range.sourceInstanceId &&
            other.trackId === clip.trackId &&
            resolveClipLogicalLaneId(other) === resolveClipLogicalLaneId(clip) &&
            Math.abs(
              (boundary.edge === 'start' ? other.startTime + other.duration : other.startTime) -
                seam
            ) <= 0.000001
        );
        // One microsecond covers arithmetic at a shared edge and is below the supported frame period.
        if (others.length !== 1) return [];
      }
      return [{ boundary, seam }];
    })
    .sort((a, b) => a.seam - b.seam);
  // A standalone transition on a removed interval takes precedence over that cut's
  // own transition. Keep the underlying descriptor so disabling the override restores it.
  const positions = anchored.filter((position, index) => {
    if (position.boundary.sampling !== 'cut') return true;
    const overriding = anchored.findIndex(
      (other) => other.boundary.point && Math.abs(other.seam - position.seam) <= 0.000001
    );
    return overriding < 0 || overriding === index;
  });
  const presentationPositions = positions.filter(({ boundary }) => boundary.sampling !== 'cut');
  const plans: VideoProjectCompositionJoinPlan[] = [];
  for (const position of positions) {
    const { boundary, seam } = position;
    const transition = boundary.transition;
    if (
      boundary.disabled ||
      !transition ||
      (!boundary.point && (seam <= 0 || seam >= project.duration))
    )
      continue;
    const bounds = boundary.sampling === 'cut' ? positions : presentationPositions;
    const index = bounds.indexOf(position);
    const beforeStart = bounds[index - 1]?.seam ?? 0;
    const afterEnd = bounds[index + 1]?.seam ?? project.duration;
    if (boundary.point && beforeStart <= seam && seam <= afterEnd) {
      const before = Math.min(transition.before, seam - beforeStart);
      const after = Math.min(transition.after, afterEnd - seam);
      if (before + after > 0)
        plans.push({
          boundary,
          seam,
          before,
          after,
          outgoingStart: beforeStart,
          incomingEnd: afterEnd,
        });
      continue;
    }
    if (beforeStart >= seam || afterEnd <= seam)
      throw new Error('Composition join regions have collapsed.');
    plans.push({
      boundary,
      seam,
      before: Math.min(transition.before, seam - beforeStart),
      after: Math.min(transition.after, afterEnd - seam),
      outgoingStart: beforeStart,
      incomingEnd: afterEnd,
    });
  }
  for (const cuts of [true, false]) {
    const layer = plans.filter(({ boundary }) => (boundary.sampling === 'cut') === cuts);
    for (let index = 1; index < layer.length; index++) {
      const previous = layer[index - 1]!;
      const current = layer[index]!;
      const span = current.seam - previous.seam;
      if (previous.boundary.point || current.boundary.point) {
        if (previous.after + current.before <= span) continue;
        if (!previous.boundary.point) previous.after = Math.max(0, span - current.before);
        else if (!current.boundary.point) current.before = Math.max(0, span - previous.after);
        else {
          const fitted = fitCompositionJoinPortions(previous.after, current.before, span);
          previous.after = fitted.outgoing;
          current.before = fitted.incoming;
        }
        continue;
      }
      const outgoing = previous.boundary.transition,
        incoming = current.boundary.transition;
      if (
        previous.boundary.sampling === 'cut' &&
        current.boundary.sampling === 'cut' &&
        outgoing &&
        incoming &&
        previous.incomingEnd === current.seam &&
        current.outgoingStart === previous.seam
      ) {
        if (outgoing.after + incoming.before > span) {
          const fitted = fitCompositionJoinPortions(outgoing.after, incoming.before, span);
          previous.after = fitted.outgoing;
          current.before = fitted.incoming;
        }
        continue;
      }
      const requested = previous.after + current.before;
      if (requested > span) {
        previous.after *= span / requested;
        current.before *= span / requested;
      }
    }
  }
  return plans.filter((plan) => plan.before + plan.after > 0);
}

/** Presentation joins wrap the main composition, including its independently allocated source cuts. */
export function resolveActiveVideoProjectCompositionJoinPlan(
  plans: readonly VideoProjectCompositionJoinPlan[],
  time: number
): VideoProjectCompositionJoinPlan | undefined {
  const active = (plan: VideoProjectCompositionJoinPlan) =>
    evaluateCompositionJoin(time, plan.seam, plan.before, plan.after) !== null;
  return (
    plans.find((plan) => plan.boundary.sampling !== 'cut' && active(plan)) ??
    plans.find((plan) => plan.boundary.sampling === 'cut' && active(plan))
  );
}

/** Selects held frames only when sampled; other valid preview positions remain available. */
export function resolveVideoProjectCompositionJoinEndpoints(
  plan: VideoProjectCompositionJoinPlan,
  fps: number,
  time?: number
) {
  if (!Number.isFinite(fps) || fps <= 0 || fps > 240)
    throw new Error('Invalid composition join frame rate.');
  if (plan.boundary.sampling === 'cut') {
    if (
      time === undefined ||
      !Number.isFinite(time) ||
      time < plan.seam - plan.before ||
      time >= plan.seam + plan.after
    )
      throw new Error('Invalid moving composition join time.');
    if (plan.seam === 0 || plan.seam === plan.incomingEnd)
      return { outgoingTime: time, incomingTime: time };
    const bits = new DataView(new ArrayBuffer(8));
    bits.setFloat64(0, plan.seam);
    bits.setBigUint64(0, bits.getBigUint64(0) - 1n);
    return time < plan.seam
      ? { outgoingTime: time, incomingTime: plan.seam }
      : { outgoingTime: bits.getFloat64(0), incomingTime: time };
  }
  const cadence = Math.max(1, fps);
  const incomingTick = firstTickAtOrAfter(plan.seam, cadence);
  const outgoingTime = (incomingTick - 1) / cadence;
  const incomingTime = incomingTick / cadence;
  if (outgoingTime < plan.outgoingStart || incomingTime >= plan.incomingEnd)
    throw new Error('Composition join endpoints have no output frame.');
  return { outgoingTime, incomingTime };
}
