import { z } from 'zod';
import { parseColor } from '@sniptale/foundation/color';
import type { AnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import { validateEffectControlPresetValues } from '@sniptale/runtime-contracts/effect-controls';
import { connectorWidth, isConnector } from '@sniptale/runtime-contracts/video/rectangle';
import { isRectangleProperty, rectangleProperties } from '../../project/motion/rectangle';
import { graphicGroupFor } from '../annotation-effects/graphic-groups';
import { activeLayerStyle, blends, type LayerStyle } from '../annotation-effects/layer-style';
import { parseReviewShape } from '../annotation-effects/shape';
import { annotationPhaseKeys } from '../annotation-effects/timing';
import {
  REVIEW_ANNOTATION_PHASE_TEMPO_MIN,
  REVIEW_ANNOTATION_PHASE_TEMPO_MAX,
  type ReviewAnnotationEffect,
  type ReviewAnnotationEffects,
  type ReviewAnnotationPhaseTempo,
  type ReviewAnnotationTextClip,
  type ReviewShapeClip,
} from '../annotation-effects/types';
import {
  parsePhaseTempo,
  parseReviewAnnotationEffect,
  readReviewAnnotationEffectDocument,
  reviewAnnotationEffectMatchesDocument,
} from '../annotation-effects/validation';
import { sameReviewValue } from '../history-equality';
import {
  templateSettings,
  type TemplateAdapter,
  type TemplateFields,
  type TemplateSnapshot,
  type TemplateTarget,
} from './contract';

type Graphic = ReviewAnnotationEffect | ReviewAnnotationTextClip | ReviewShapeClip;
type Collection = 'textClips' | 'shapeClips' | 'instances';
type Member<Key extends Collection> = NonNullable<ReviewAnnotationEffects[Key]>[number];

/** A patch can omit settings introduced after it was saved. Empty groups have no meaning. */
export function graphicGroupSchema<Shape extends z.core.$ZodShape>(shape: Shape) {
  return z
    .strictObject(shape)
    .exactPartial()
    .refine((value) => Object.keys(value).length > 0);
}

export type GraphicGroupFields<Fields, Group extends string> = {
  [Key in keyof Fields as Fields[Key] extends Group ? Key : never]-?: z.ZodType;
};

export const placementFields = {
  id: 'preserve',
  order: 'preserve',
  enabled: 'preserve',
  start: 'preserve',
  end: 'preserve',
  binding: 'preserve',
  visualAnchor: 'preserve',
  graphicTrack: 'preserve',
  layerStyle: 'blend',
} as const;

const styleFields = {
  blend: 'blend',
  mask: 'preserve',
  combine: 'preserve',
} satisfies TemplateFields<LayerStyle, 'blend' | 'preserve'>;

export const blendSchema = z.strictObject({ [styleFields.blend]: z.enum(blends).nullable() });

/** Masks and combination sources belong to the receiving layer. */
export function applyBlend<Clip extends Graphic>(
  clip: Clip,
  setting: z.infer<typeof blendSchema> | undefined
): Clip {
  if (!setting || setting.blend === (clip.layerStyle?.blend ?? null)) return clip;
  const { blend: _previous, ...links } = clip.layerStyle ?? {};
  const style = activeLayerStyle(setting.blend ? { ...links, blend: setting.blend } : links);
  const next = { ...clip };
  if (style) next.layerStyle = style;
  else delete next.layerStyle;
  return next;
}

/** A batch can already contain edits to other graphics when this target runs. */
export function graphicTarget<Key extends Collection>(
  lane: ReviewAnnotationEffects,
  collection: Key,
  clip: Member<Key>,
  snapshot: TemplateSnapshot,
  optional: readonly string[],
  edit: (
    current: Member<Key>,
    value: TemplateSnapshot,
    lane: ReviewAnnotationEffects
  ) => Member<Key> | null
): TemplateTarget {
  const { id, graphicTrack } = clip;
  const canvas = graphicTrack === null;
  return {
    selection: { kind: 'annotation-effect', id },
    tool: snapshot.tool,
    lane: canvas ? 'canvas' : graphicTrack ? 'track:' + graphicTrack : 'annotationEffects',
    locked: canvas && !!lane.canvasGraphics?.locked,
    ...('text' in clip && clip.text.trim() ? { name: clip.text.trim() } : {}),
    snapshot,
    optional,
    apply(content, value) {
      const current = content.annotationEffects;
      const lists: { [K in Collection]?: Member<K>[] } | undefined = current;
      const clips = lists?.[collection];
      if (!current || !clips || (canvas && current.canvasGraphics?.locked)) return null;
      const index = clips.findIndex((item) => item.id === id);
      const item = clips[index];
      if (
        !item ||
        item.graphicTrack !== graphicTrack ||
        value.tool !== snapshot.tool ||
        value.version !== 1
      )
        return null;
      const next = edit(item, value, current);
      if (!next) return null;
      if (sameReviewValue(item, next)) return content;
      return {
        ...content,
        annotationEffects: { ...current, [collection]: clips.with(index, next) },
      };
    },
  };
}

const shapeFields = {
  privacy: 'preserve',
  ...placementFields,
  kind: 'preserve',
  fullFrame: 'preserve',
  outer: 'preserve',
  headSize: 'preserve',
  keys: 'preserve',
  sourceX: 'preserve',
  sourceY: 'preserve',
  sourceWidth: 'preserve',
  sourceHeight: 'preserve',
  x: 'position',
  y: 'position',
  width: 'position',
  height: 'position',
  rotation: 'position',
  fill: 'paint',
  opacity: 'paint',
  radius: 'paint',
  shadow: 'paint',
  strokeWidth: 'stroke',
} satisfies TemplateFields<ReviewShapeClip, 'blend' | 'position' | 'paint' | 'stroke' | 'preserve'>;

const shapeGroups = graphicGroupSchema({
  paint: graphicGroupSchema({
    fill: z.custom<string>(rectangleProperties.fill.accepts),
    opacity: z.custom<number>(rectangleProperties.opacity.accepts),
    radius: z.custom<number>(rectangleProperties.radius.accepts),
    shadow: z.custom<number>(rectangleProperties.shadow.accepts),
  } satisfies GraphicGroupFields<typeof shapeFields, 'paint'>),
  stroke: z.strictObject({
    strokeWidth: z.number().min(connectorWidth.min).max(connectorWidth.max),
  } satisfies GraphicGroupFields<typeof shapeFields, 'stroke'>),
  blend: blendSchema,
  position: graphicGroupSchema({
    x: z.custom<number>(rectangleProperties.x.accepts),
    y: z.custom<number>(rectangleProperties.y.accepts),
    width: z.custom<number>(rectangleProperties.width.accepts),
    height: z.custom<number>(rectangleProperties.height.accepts),
    rotation: z.custom<number>(rectangleProperties.rotation.accepts),
  } satisfies GraphicGroupFields<typeof shapeFields, 'position'>),
});

function canPositionShape(lane: ReviewAnnotationEffects, clip: ReviewShapeClip) {
  return (
    !clip.fullFrame &&
    !clip.outer &&
    !graphicGroupFor(lane, clip.id) &&
    !lane.textClips?.some((text) => text.parent?.id === clip.id) &&
    !Object.keys(clip.keys ?? {}).some(
      (key) => isRectangleProperty(key) && shapeFields[key] === 'position'
    )
  );
}

function shapeSnapshot(lane: ReviewAnnotationEffects, clip: ReviewShapeClip): TemplateSnapshot {
  const paint = templateSettings(clip, shapeFields, 'paint');
  for (const field of Object.keys(clip.keys ?? {})) delete paint[field];
  if (clip.sourceX !== undefined) delete paint['fill'];
  return {
    version: 1,
    tool: 'shape',
    groups: {
      ...(Object.keys(paint).length ? { paint } : {}),
      ...(isConnector(clip.kind) ? { stroke: templateSettings(clip, shapeFields, 'stroke') } : {}),
      blend: { blend: clip.layerStyle?.blend ?? null },
      ...(canPositionShape(lane, clip)
        ? { position: templateSettings(clip, shapeFields, 'position') }
        : {}),
    },
  };
}

function editShape(clip: ReviewShapeClip, value: TemplateSnapshot, lane: ReviewAnnotationEffects) {
  const parsed = shapeGroups.safeParse(value.groups);
  if (!parsed.success) return null;
  const { position, paint, stroke, blend } = parsed.data;
  if (
    (position && !canPositionShape(lane, clip)) ||
    (stroke && !isConnector(clip.kind)) ||
    (paint?.shadow !== undefined && clip.sourceX === undefined) ||
    (paint?.fill !== undefined && clip.sourceX !== undefined) ||
    Object.keys(paint ?? {}).some((key) => isRectangleProperty(key) && clip.keys?.[key])
  )
    return null;
  const next = applyBlend({ ...clip, ...position, ...paint, ...stroke }, blend);
  return parseReviewShape(next) ? next : null;
}

const effectFields = {
  ...placementFields,
  snapshotId: 'preserve',
  timeDomain: 'preserve',
  attachment: 'preserve',
  transform: 'preserve',
  anchors: 'preserve',
  controls: 'paint',
  phaseTempo: 'tempo',
} satisfies TemplateFields<ReviewAnnotationEffect, 'blend' | 'preserve' | 'paint' | 'tempo'>;

const tempo = z
  .number()
  .min(REVIEW_ANNOTATION_PHASE_TEMPO_MIN)
  .max(REVIEW_ANNOTATION_PHASE_TEMPO_MAX);
const controlName = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u)
  .refine((key) => key !== 'constructor' && key !== 'prototype');
const controlValue = z.union([
  z.number(),
  z
    .string()
    .max(512)
    .refine((color) => parseColor(color) !== null),
]);
const effectGroups = graphicGroupSchema({
  [effectFields.controls]: z.record(controlName, controlValue).refine((controls) => {
    const count = Object.keys(controls).length;
    return count > 0 && count <= 256;
  }),
  [effectFields.phaseTempo]: graphicGroupSchema({
    enter: tempo,
    hold: tempo,
    exit: tempo,
  } satisfies Record<keyof ReviewAnnotationPhaseTempo, z.ZodNumber>),
  blend: blendSchema,
});

function effectSnapshot(
  clip: ReviewAnnotationEffect,
  document: AnimationTemplate | null
): TemplateSnapshot {
  const groups: Record<string, unknown> = { blend: { blend: clip.layerStyle?.blend ?? null } };
  if (document) {
    const values: ReviewAnnotationEffect['controls'] = {};
    for (const { id, kind, defaultValue } of document.controls) {
      if (kind === 'text' || !controlName.safeParse(id).success) continue;
      values[id] = Object.hasOwn(clip.controls, id) ? clip.controls[id]! : defaultValue;
    }
    // The effect owner excludes geometry and handle bindings from the admitted values.
    const { values: paint } = validateEffectControlPresetValues(document, values);
    if (Object.keys(paint).length) groups['paint'] = paint;
    const phases = annotationPhaseKeys(document);
    if (phases.length)
      groups['tempo'] = Object.fromEntries(phases.map((key) => [key, clip.phaseTempo?.[key] ?? 1]));
  }
  return { version: 1, tool: 'graphic', groups };
}

function editEffect(
  clip: ReviewAnnotationEffect,
  value: TemplateSnapshot,
  document: AnimationTemplate | null
) {
  const parsed = effectGroups.safeParse(value.groups);
  if (!parsed.success) return null;
  const { paint, tempo, blend } = parsed.data;
  const next = { ...applyBlend(clip, blend) };
  if (!paint && !tempo) return next;
  if (!document) return null;
  if (paint) {
    const settings = validateEffectControlPresetValues(document, paint);
    if (!settings.ok) return null;
    for (const { id, defaultValue } of document.controls) {
      if (!Object.hasOwn(settings.values, id)) continue;
      const setting = settings.values[id]!;
      const current = Object.hasOwn(clip.controls, id) ? clip.controls[id] : defaultValue;
      if (setting === current) continue;
      if (next.controls === clip.controls) next.controls = { ...clip.controls };
      next.controls[id] = setting;
    }
  }
  if (tempo) {
    const phases = new Set<string>(annotationPhaseKeys(document));
    if (Object.keys(tempo).some((key) => !phases.has(key))) return null;
    const result = parsePhaseTempo({ ...clip.phaseTempo, ...tempo });
    if (result === null) return null;
    if (result) next.phaseTempo = result;
    else delete next.phaseTempo;
  }
  return parseReviewAnnotationEffect(next) && reviewAnnotationEffectMatchesDocument(next, document)
    ? next
    : null;
}

/** Shapes retain their geometry and effect instances retain their private source documents. */
export const graphicsAdapter: TemplateAdapter = {
  tools: ['shape', 'graphic'],
  parse(value) {
    if (value.version !== 1 || (value.tool !== 'shape' && value.tool !== 'graphic')) return null;
    const result = (value.tool === 'shape' ? shapeGroups : effectGroups).safeParse(value.groups);
    return result.success ? { version: 1, tool: value.tool, groups: result.data } : null;
  },
  targets(content, snapshots = []) {
    const lane = content.annotationEffects;
    if (!lane) return [];
    const shapes = (lane.shapeClips ?? [])
      .filter((clip) => !clip.privacy)
      .map((clip) =>
        graphicTarget(lane, 'shapeClips', clip, shapeSnapshot(lane, clip), ['position'], editShape)
      );
    const documents = new Map<string, AnimationTemplate | null>();
    const effects = lane.instances.map((clip) => {
      const { snapshotId } = clip;
      if (!documents.has(snapshotId)) {
        const snapshot = snapshots.find((item) => item.id === snapshotId);
        documents.set(
          snapshotId,
          snapshot ? readReviewAnnotationEffectDocument(snapshot.source, snapshot.sha256) : null
        );
      }
      const document = documents.get(snapshotId) ?? null;
      return graphicTarget(
        lane,
        'instances',
        clip,
        effectSnapshot(clip, document),
        [],
        (current, value) =>
          current.snapshotId === snapshotId ? editEffect(current, value, document) : null
      );
    });
    return [...shapes, ...effects];
  },
};
