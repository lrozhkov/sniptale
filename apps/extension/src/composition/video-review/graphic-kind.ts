import type { GraphicKind } from '@sniptale/runtime-contracts/video/rectangle';
import { translate } from '../../platform/i18n';

const names = {
  rectangle: 'gallery.videoReview.shapeName',
  ellipse: 'gallery.videoReview.shapeEllipse',
  line: 'gallery.videoReview.shapeLine',
  arrow: 'gallery.videoReview.shapeArrow',
} as const;

export function graphicName(kind: GraphicKind) {
  return translate(names[kind]);
}
