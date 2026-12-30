import { appliedReviewMotion, visibleReviewGraphics } from '../advanced/effective';
import { usesPreviousGraphicsSwitch } from '../advanced/track-controls';
import type {
  QuickEditAdvancedContent,
  QuickEditAdvancedState,
  QuickEditZoomRegion,
} from '../advanced/types';
import { bindingKey } from './anchors';
import { requiresLayerComposition } from './materials';
import type { ReviewSequence } from './model';

/** Inactive authored items stay addressable for history but do not reach the drawing backend. */
export function layerContent(
  content: QuickEditAdvancedContent,
  ui: QuickEditAdvancedState['ui']
): QuickEditAdvancedContent {
  const state = { ...content, ui };
  const motion = new Set(appliedReviewMotion(state));
  const advanced = ui.mode === 'advanced';
  const graphics = advanced
    ? visibleReviewGraphics(
        content.annotationEffects,
        ui.tracks.annotationEffects !== false,
        usesPreviousGraphicsSwitch(state) ? ui.tracks.zoom && content.zoom.enabled : undefined
      )
    : undefined;
  const result = {
    ...content,
    zoom: {
      ...content.zoom,
      regions: content.zoom.regions.map((item) =>
        motion.has(item) ? item : { ...item, dormant: true }
      ),
    },
  };
  const lane = content.annotationEffects;
  if (lane) {
    function visible<T extends { enabled: boolean }>(items: T[], active: T[] | undefined) {
      if (items === active) return items;
      const shown = new Set(active);
      return items.map((item) => (shown.has(item) ? item : { ...item, enabled: false }));
    }
    result.annotationEffects = {
      ...lane,
      instances: visible(lane.instances, graphics?.instances),
      ...(lane.textClips ? { textClips: visible(lane.textClips, graphics?.textClips) } : {}),
      ...(lane.shapeClips ? { shapeClips: visible(lane.shapeClips, graphics?.shapeClips) } : {}),
    };
  }
  return result;
}

type Scene = {
  zoomRegions: readonly QuickEditZoomRegion[];
  annotationEffects?:
    | { lane: NonNullable<QuickEditAdvancedContent['annotationEffects']> }
    | undefined;
};

function layerTargets(sequence: ReviewSequence) {
  const targets = new Set<string>();
  const trackMattes = new Set<string>();
  if (requiresLayerComposition(sequence)) {
    for (const track of sequence.tracks) {
      if (track.layerStyle?.mask) trackMattes.add(track.layerStyle.mask.sourceId);
      for (const owner of [track, ...track.clips]) {
        for (const link of owner.bindings ?? [])
          if (link.position === 'layer') targets.add(bindingKey(link.kind, link.itemId));
      }
    }
  }
  return { targets, trackMattes };
}

const prepared = new WeakMap<ReviewSequence, ReturnType<typeof layerTargets>>();

/** The final canvas must never replay a layer's transformed or clipped content. */
export function excludeLayerVisuals<T extends Scene>(scene: T, sequence?: ReviewSequence): T {
  if (!sequence) return scene;
  let preparedTargets = prepared.get(sequence);
  if (!preparedTargets) {
    preparedTargets = layerTargets(sequence);
    prepared.set(sequence, preparedTargets);
  }
  const { targets, trackMattes } = preparedTargets;
  if (!targets.size && !trackMattes.size) return scene;
  function keep(kind: string, id: string) {
    const key = kind + ':' + id;
    if (targets.has(key)) return false;
    // Focus generates additional slices while projecting one authored region.
    return kind !== 'focus' || !targets.has(key.replace(/:slice:\d+$/, ''));
  }
  const regions = scene.zoomRegions.filter((item) => keep('focus', item.id));
  let result =
    regions.length === scene.zoomRegions.length ? scene : { ...scene, zoomRegions: regions };
  const annotation = scene.annotationEffects;
  if (annotation) {
    const { lane } = annotation;
    const instances = lane.instances.filter((item) => keep('effect', item.id));
    const textClips = lane.textClips?.filter((item) => keep('label', item.id));
    const shapeClips = lane.shapeClips?.filter((item) => keep('shape', item.id));
    if (
      trackMattes.size ||
      instances.length !== lane.instances.length ||
      textClips?.length !== lane.textClips?.length ||
      shapeClips?.length !== lane.shapeClips?.length
    ) {
      result = {
        ...result,
        annotationEffects: {
          ...annotation,
          lane: {
            ...lane,
            ...(trackMattes.size ? { trackMattes } : {}),
            instances,
            ...(textClips ? { textClips } : {}),
            ...(shapeClips ? { shapeClips } : {}),
          },
        },
      };
    }
  }
  return result;
}
