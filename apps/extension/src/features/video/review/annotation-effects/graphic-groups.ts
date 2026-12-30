import { isPropertyKeyId } from '../../project/motion/property-keys';
import { isBoundedNumber, isBoundedString, isRecord } from '../../project/validation/primitives';
import { graphicAttachment } from './types';
import { supportsMatte } from './layer-style';
import type {
  ReviewAnnotationEffect,
  ReviewAnnotationEffects,
  ReviewAnnotationTextClip,
  ReviewGraphicGroup,
  ReviewShapeClip,
} from './types';

type Graphic = ReviewAnnotationEffect | ReviewAnnotationTextClip | ReviewShapeClip;

function graphicsById(lane: ReviewAnnotationEffects) {
  return new Map(
    [...lane.instances, ...(lane.shapeClips ?? []), ...(lane.textClips ?? [])].map((item) => [
      item.id,
      item,
    ])
  );
}

/** Members share a plane and can refer only to clips. A title inherits its parent's motion once. */
function compatibleMembers(
  clips: ReadonlyMap<string, Graphic>,
  members: readonly string[],
  occupied: ReadonlySet<string>
) {
  if (members.length < 2 || members.length > clips.size) return false;
  const first = clips.get(members[0]!);
  const selected = new Set(members);
  if (!first || selected.size !== members.length) return false;
  for (const id of members) {
    const item = clips.get(id);
    if (
      !item ||
      ('kind' in item && item.fullFrame) ||
      occupied.has(id) ||
      item.graphicTrack !== first.graphicTrack ||
      graphicAttachment(item) !== graphicAttachment(first) ||
      ('parent' in item && item.parent && !selected.has(item.parent.id))
    )
      return false;
    const source = item.layerStyle?.mask?.sourceId ?? item.layerStyle?.combine?.sourceId;
    if (source) {
      const matte = clips.get(source);
      if (
        !matte ||
        !('kind' in matte) ||
        !supportsMatte(matte) ||
        matte.graphicTrack !== item.graphicTrack
      )
        return false;
    }
  }
  return true;
}

function parseGroup(raw: unknown, limit: number): ReviewGraphicGroup | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 9) return null;
  const { id, name, members, x, y, width, height, rotation, scale } = raw;
  if (
    !isPropertyKeyId(id) ||
    ['__proto__', 'prototype', 'constructor'].includes(id) ||
    typeof name !== 'string' ||
    !isBoundedString(name, 256) ||
    !name.trim() ||
    !Array.isArray(members) ||
    members.length > limit ||
    !isBoundedNumber(x, -64, 64) ||
    !isBoundedNumber(y, -64, 64) ||
    !isBoundedNumber(width, 0.000001, 64) ||
    !isBoundedNumber(height, 0.000001, 64) ||
    !isBoundedNumber(rotation, -360, 360) ||
    !isBoundedNumber(scale, 0.000001, 1_000_000)
  )
    return null;
  const ids: string[] = [];
  for (const member of members) {
    if (!isPropertyKeyId(member)) return null;
    ids.push(member);
  }
  return { id, name, members: ids, x, y, width, height, rotation, scale };
}

/** Validate against the complete authored lane, including clips outside the current frame. */
export function parseGraphicGroups(raw: unknown, lane: ReviewAnnotationEffects) {
  if (raw === undefined) return undefined;
  const clips = graphicsById(lane);
  if (!Array.isArray(raw) || raw.length * 2 > clips.size) return null;
  const groups: ReviewGraphicGroup[] = [];
  const ids = new Set<string>();
  const occupied = new Set<string>();
  for (const value of raw) {
    const group = parseGroup(value, clips.size - occupied.size);
    if (
      !group ||
      clips.has(group.id) ||
      ids.has(group.id) ||
      !compatibleMembers(clips, group.members, occupied)
    )
      return null;
    for (const id of group.members) occupied.add(id);
    ids.add(group.id);
    groups.push(group);
  }
  return groups;
}

/** Find the one authored group containing a clip. */
export function graphicGroupFor(lane: ReviewAnnotationEffects | undefined, id: string) {
  return lane?.graphicGroups?.find((group) => group.members.includes(id));
}

/** Retain the primary selection and include each group member once, even between visible slices. */
export function expandGraphicGroups(
  lane: ReviewAnnotationEffects | undefined,
  ids: readonly string[]
) {
  const selected = new Set(ids);
  for (const group of lane?.graphicGroups ?? [])
    if (group.members.some((id) => selected.has(id)))
      for (const id of group.members) selected.add(id);
  return [...selected];
}

/** A parent's motion also affects its labels outside the current time slice. */
export function graphicFamily(lane: ReviewAnnotationEffects, ids: readonly string[]) {
  const selected = new Set(ids);
  for (const clip of lane.textClips ?? [])
    if (clip.parent && selected.has(clip.parent.id)) selected.add(clip.id);
  return [...selected];
}

/** When editing inside a group, carry the selected members' internal dependencies only. */
export function graphicCopyMembers(lane: ReviewAnnotationEffects, ids: readonly string[]) {
  const family = graphicFamily(lane, ids);
  if (!lane.graphicGroups?.length) return family;
  const clips = graphicsById(lane);
  const selected = new Set(family);
  for (const group of lane.graphicGroups) {
    const needed = group.members.filter((id) => selected.has(id));
    if (!needed.length || needed.length === group.members.length) continue;
    const members = new Set(group.members);
    for (const id of needed) {
      const item = clips.get(id);
      if (!item) continue;
      const parent = 'parent' in item && item.parent?.id;
      const matte = item.layerStyle?.combine?.sourceId ?? item.layerStyle?.mask?.sourceId;
      for (const key of [parent, matte]) {
        if (!key || !members.has(key) || selected.has(key)) continue;
        selected.add(key);
        needed.push(key);
      }
    }
  }
  return [...selected];
}

/** Do not create a partial parent family or merge existing groups implicitly. */
export function canGroupGraphics(
  lane: ReviewAnnotationEffects | undefined,
  ids: readonly string[]
) {
  if (!lane) return false;
  const clips = graphicsById(lane);
  const occupied = new Set(lane.graphicGroups?.flatMap((group) => group.members));
  if (!compatibleMembers(clips, ids, occupied)) return false;
  if (lane.canvasGraphics?.locked && clips.get(ids[0]!)?.graphicTrack === null) return false;
  return graphicFamily(lane, ids).length === ids.length;
}

/** Create a frame without changing any clip, timing, curve or drawing order. */
export function groupGraphics(lane: ReviewAnnotationEffects, group: ReviewGraphicGroup) {
  if (!canGroupGraphics(lane, group.members) || group.scale !== 1 || group.rotation !== 0)
    return null;
  const graphicGroups = parseGraphicGroups([...(lane.graphicGroups ?? []), group], lane);
  return graphicGroups ? { ...lane, graphicGroups } : null;
}

/** Members already own their world poses, including the outer transform on animated shapes. */
export function ungroupGraphics(
  lane: ReviewAnnotationEffects,
  groupId: string
): ReviewAnnotationEffects | null {
  const { graphicGroups, ...rest } = lane;
  const group = graphicGroups?.find((item) => item.id === groupId);
  if (!graphicGroups || !group) return null;
  if (
    lane.canvasGraphics?.locked &&
    graphicsById(lane).get(group.members[0]!)?.graphicTrack === null
  )
    return null;
  const remaining = graphicGroups.filter((item) => item !== group);
  return remaining.length ? { ...rest, graphicGroups: remaining } : rest;
}

/** Copy only complete groups. Partial copies retain their own pose and no membership. */
export function copyGraphicGroups(
  lane: ReviewAnnotationEffects,
  sourceGroups: readonly ReviewGraphicGroup[] | undefined,
  ids: ReadonlyMap<string, string>,
  newId: () => string
): ReviewAnnotationEffects {
  const copies = sourceGroups?.flatMap((group) => {
    if (!group.members.every((id) => ids.has(id))) return [];
    return [{ ...group, id: newId(), members: group.members.map((id) => ids.get(id)!) }];
  });
  return copies?.length
    ? { ...lane, graphicGroups: [...(lane.graphicGroups ?? []), ...copies] }
    : lane;
}

/** A split adds a piece adjacent to its original member, retaining the existing frame and pivot. */
export function extendSplitGraphicGroups(
  lane: ReviewAnnotationEffects,
  pieces: ReadonlyMap<string, string>
): ReviewAnnotationEffects {
  if (!lane.graphicGroups?.length) return lane;
  return {
    ...lane,
    graphicGroups: lane.graphicGroups.map((group) => ({
      ...group,
      members: group.members.flatMap((id) => {
        const next = pieces.get(id);
        return next ? [id, next] : [id];
      }),
    })),
  };
}

/** Rebind only links whose owners are also present in the copy operation. */
export function remapCopiedGraphic<T extends Graphic>(
  copy: T,
  ids: ReadonlyMap<string, string>
): T {
  const link = copy.layerStyle?.combine ?? copy.layerStyle?.mask;
  if (link) link.sourceId = ids.get(link.sourceId) ?? link.sourceId;
  if ('parent' in copy && copy.parent) copy.parent.id = ids.get(copy.parent.id) ?? copy.parent.id;
  return copy;
}
