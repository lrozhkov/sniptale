import {
  expandGraphicGroups,
  graphicGroupFor,
} from '../../features/video/review/annotation-effects/graphic-groups';
import type {
  ReviewAnnotationEffects,
  ReviewGraphicGroup,
} from '../../features/video/review/annotation-effects/types';
import type { GraphicOrientation } from './graphic-frame';
import type { LayoutAction } from './graphic-layout';

export type GraphicLayoutSelection = {
  ids: readonly string[];
  units: number;
  visible: number;
  canOrder: boolean;
  canGroup: boolean;
  group: ReviewGraphicGroup | undefined;
  inside: ReviewGraphicGroup | undefined;
  pose: GraphicOrientation | undefined;
  change(value: Partial<GraphicOrientation>, phase: 'preview' | 'commit' | 'cancel'): void;
  run(
    action:
      | LayoutAction
      | 'duplicate'
      | 'delete'
      | 'front'
      | 'back'
      | 'group'
      | 'ungroup'
      | 'enter'
      | 'exit',
    frame?: boolean
  ): void;
};

/** The first id is also the primary timeline selection. Entering a group scopes picking to its members. */
export function graphicSelection(
  lane: ReviewAnnotationEffects | undefined,
  primary: string | null | undefined,
  previous: string[],
  entered: string | null
) {
  if (!primary) return { ids: [], inside: undefined, group: undefined };
  const owner = graphicGroupFor(lane, primary);
  const inside = owner && owner.id === entered ? owner : undefined;
  const picked = previous[0] === primary ? previous : [primary];
  const ids = inside
    ? picked.filter((id) => inside.members.includes(id))
    : expandGraphicGroups(lane, picked);
  const group = !inside && owner?.members.length === ids.length ? owner : undefined;
  return { ids, inside, group };
}

export function pickGraphic(
  lane: ReviewAnnotationEffects,
  current: string[],
  id: string,
  additive: boolean,
  inside?: ReviewGraphicGroup
) {
  const local = inside?.members.includes(id);
  const picked = local ? [id] : expandGraphicGroups(lane, [id]);
  if (!additive || (inside && !local)) return picked;
  return current.includes(id)
    ? current.filter((value) => !picked.includes(value))
    : [...current, ...picked];
}

/** Pose changes must undo with the objects. Translation and timing edits leave the axes unchanged. */
export function graphicOrientationKey(lane: ReviewAnnotationEffects | undefined, ids: string[]) {
  if (!lane || ids.length < 2) return '';
  const selected = new Set(ids);
  const group = lane.graphicGroups?.find((g) => g.members.every((id) => selected.has(id)));
  if (group) return JSON.stringify([ids, group.id, group.rotation, group.scale]);
  const shape = lane.shapeClips?.find((item) => selected.has(item.id));
  if (shape)
    return JSON.stringify([
      ids,
      shape.id,
      shape.width,
      shape.rotation,
      shape.keys?.width,
      shape.keys?.rotation,
      shape.outer?.scale,
      shape.outer?.rotation,
    ]);
  const clip =
    lane.instances.find((item) => selected.has(item.id)) ??
    lane.textClips?.find((item) => selected.has(item.id));
  return JSON.stringify([ids, clip?.transform.width, clip?.transform.rotation]);
}

/** Let text input, composition and already handled user shortcuts keep the chord. */
export function graphicGroupingCommand(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    event.ctrlKey === event.metaKey ||
    (event.code !== 'KeyG' && (event.code || event.key.toLowerCase() !== 'g'))
  )
    return;
  return event.shiftKey ? 'ungroup' : 'group';
}
