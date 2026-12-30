import { z } from 'zod';
import { isPropertyKeyId } from '../../project/motion/property-keys';
import type { GraphicKind } from '@sniptale/runtime-contracts/video/rectangle';

export const blends = ['screen', 'multiply', 'overlay', 'difference'] as const;
export const operations = ['union', 'subtract', 'intersect', 'xor'] as const;
const sourceId = z.string().refine(isPropertyKeyId);
export const layerStyleSchema = z
  .strictObject({
    blend: z.enum(blends).optional(),
    mask: z
      .strictObject({ sourceId, inverted: z.boolean(), feather: z.number().min(0).max(64) })
      .optional(),
    combine: z.strictObject({ sourceId, operation: z.enum(operations) }).optional(),
  })
  .refine((value) => !(value.mask && value.combine));
export type LayerStyle = z.infer<typeof layerStyleSchema>;
export function activeLayerStyle(style: LayerStyle | undefined) {
  return style?.blend || style?.mask || style?.combine ? style : undefined;
}
export const graphicLayerStyleSchema = layerStyleSchema.optional().transform(activeLayerStyle);

interface MatteCandidate {
  enabled: boolean;
  kind: GraphicKind;
  sourceX?: number;
  privacy?: unknown;
  layerStyle?: LayerStyle;
}

export function isMatte(shape: MatteCandidate) {
  return shape.enabled && supportsMatte(shape);
}
export function supportsMatte(shape: MatteCandidate) {
  return (
    (shape.kind === 'rectangle' || shape.kind === 'ellipse') &&
    shape.sourceX === undefined &&
    shape.privacy === undefined &&
    !shape.layerStyle?.combine &&
    !shape.layerStyle?.mask
  );
}
