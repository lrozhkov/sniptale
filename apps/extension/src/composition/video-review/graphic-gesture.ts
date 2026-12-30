import { createSequenceProjection } from '../../features/video/review/montage/projection';
import type { ReviewAnnotationEffects } from '../../features/video/review/annotation-effects/types';
import type { Description } from './preview-presentation-state';

type Lane = ReviewAnnotationEffects;

type Item = { id: string; enabled: boolean; order: number; graphicTrack?: string | null };
function replacements<T extends Item>(before: readonly T[], after: readonly T[]) {
  if (before.length !== after.length) return null;
  const changed = new Map<string, T>();
  for (const [index, item] of before.entries()) {
    const next = after[index]!;
    if (item === next) continue;
    if (
      item.id !== next.id ||
      item.order !== next.order ||
      item.enabled !== next.enabled ||
      item.graphicTrack !== next.graphicTrack
    )
      return null;
    changed.set(item.id, next);
  }
  return changed;
}

/** Preserve the composer's filtered memberships. Copies need new bindings and use the normal path. */
export function graphicDraft(base: Description, before: Lane, after: Lane): Description | null {
  const shapes = replacements(before.shapeClips ?? [], after.shapeClips ?? []);
  const titles = replacements(before.textClips ?? [], after.textClips ?? []);
  const effects = replacements(before.instances, after.instances);
  if (!shapes || !titles || !effects || !base.sceneKey) return null;

  const project = (lane: Lane) => {
    function replace<T extends Item>(items: T[], changed: Map<string, T>) {
      if (!changed.size) return items;
      return items.map((item) => (item.enabled ? (changed.get(item.id) ?? item) : item));
    }
    return {
      ...lane,
      instances: replace(lane.instances, effects),
      ...(lane.shapeClips ? { shapeClips: replace(lane.shapeClips, shapes) } : {}),
      ...(lane.textClips ? { textClips: replace(lane.textClips, titles) } : {}),
    };
  };
  const annotations = base.scene.annotationEffects;
  const canvas = annotations?.lane;
  const needsLayer = (items: { id: string }[] | undefined, changes: ReadonlyMap<string, Item>) => {
    if (!changes.size) return false;
    let found = 0;
    for (const item of items ?? []) if (changes.has(item.id)) found++;
    return found !== changes.size;
  };
  const local =
    needsLayer(canvas?.instances, effects) ||
    needsLayer(canvas?.shapeClips, shapes) ||
    needsLayer(canvas?.textClips, titles);
  let montage = base.montage;
  const layer = montage?.layerContext;
  const content = layer?.content;
  if (local && montage && layer && !layer.eventsOnly && content?.annotationEffects) {
    // Layer samples capture their owners when the projection is built.
    const updated = { ...content, annotationEffects: project(content.annotationEffects) };
    montage = {
      ...montage,
      projection: createSequenceProjection(montage.sequence, updated, montage.canvas),
      layerContext: {
        ...layer,
        content: updated,
      },
    };
  } else if (local || !annotations) return null;
  const singleEffect =
    !local && !shapes.size && !titles.size && effects.size === 1
      ? effects.values().next().value
      : undefined;
  return {
    ...base,
    ...(singleEffect && base.renderer !== 'legacy'
      ? { annotationMove: { baseline: base.scene, instance: singleEffect } }
      : {}),
    montage,
    scene: annotations
      ? { ...base.scene, annotationEffects: { ...annotations, lane: project(annotations.lane) } }
      : base.scene,
    graphicsBase: base,
    interactionKey: base.sceneKey,
  };
}

/** The overlay can be a filtered view of the authored lane. Never reveal hidden tracks during a drag. */
export function graphicOverlay(
  source: Lane | undefined,
  visible: Lane | undefined,
  after: Lane | undefined
) {
  if (!after || !source || !visible || after === visible) return visible;
  if (visible === source) return after;
  const filter = <T extends Item>(items: T[], active: T[]) => {
    const ids = new Set(active.map((item) => item.id));
    return items.filter((item) => ids.has(item.id));
  };
  return {
    ...visible,
    instances: filter(after.instances, visible.instances),
    ...(visible.shapeClips
      ? { shapeClips: filter(after.shapeClips ?? [], visible.shapeClips) }
      : {}),
    ...(visible.textClips ? { textClips: filter(after.textClips ?? [], visible.textClips) } : {}),
  };
}
