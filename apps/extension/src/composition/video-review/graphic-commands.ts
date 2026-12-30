import {
  canGroupGraphics,
  graphicFamily,
  expandGraphicGroups,
  groupGraphics,
} from '../../features/video/review/annotation-effects/graphic-groups';
import type { ReviewAnnotationEffects } from '../../features/video/review/annotation-effects/types';
import { translate } from '../../platform/i18n';
import { graphicFrame, type GraphicOrientation } from './graphic-frame';
import { graphicTargets, graphicTargetIds, type Body } from './graphic-transform';

/** Measure once per command. A group can contain clips outside the current time slice. */
export function graphicCommand(
  lane: ReviewAnnotationEffects,
  all: Map<string, Body>,
  ids: string[],
  orientation?: GraphicOrientation
) {
  const members = graphicTargets(lane, all, ids);
  const selected = graphicTargetIds(members);
  const complete = selected.length === ids.length;
  const frame = ids.length > 1 && complete ? graphicFrame(lane, members, orientation) : null;
  const family = frame && members.length > 1 ? graphicFamily(lane, ids) : [];
  const familyFrame =
    family.length > 1 && canGroupGraphics(lane, family)
      ? graphicFrame(
          lane,
          family.length === ids.length ? members : graphicTargets(lane, all, family)
        )
      : null;
  return { members, selected, complete, frame, family, familyFrame, canGroup: !!familyFrame };
}

export function createGraphicGroup(
  lane: ReviewAnnotationEffects,
  command: ReturnType<typeof graphicCommand>
) {
  const pose = command.familyFrame?.pose;
  if (!pose) return null;
  const existing = new Set(lane.graphicGroups?.map((group) => group.name));
  let index = 1;
  const prefix = translate('gallery.videoReview.graphicGroupName') + ' ';
  while (existing.has(prefix + index)) index++;
  return groupGraphics(lane, {
    ...pose,
    id: crypto.randomUUID(),
    name: prefix + index,
    members: command.family,
  });
}

/** Exclude moving dependants from guides. Other groups contribute just their outer bounds. */
export function graphicPeers(
  lane: ReviewAnnotationEffects,
  all: Map<string, Body>,
  moving: string[],
  inside: boolean
) {
  const omitted = new Set(graphicFamily(lane, moving));
  const others = [...all.keys()].filter((id) => !omitted.has(id));
  return graphicTargets(lane, all, inside ? others : expandGraphicGroups(lane, others)).map(
    (body) => body.box
  );
}
