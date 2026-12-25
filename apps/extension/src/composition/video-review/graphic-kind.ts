import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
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

type Template = NonNullable<ReturnType<typeof readReviewAnnotationEffectDocument>>;

// Presentation only. Retain the small caption across lane remounts. The inspector
// can reuse the parsed controls without keeping large templates alive.
const presentations = new WeakMap<
  ReviewAnnotationEffectSnapshot,
  Pick<ReviewAnnotationEffectSnapshot, 'source' | 'sha256'> & {
    label: Template['label'] | undefined;
    template: WeakRef<Template> | null;
  }
>();

function presentation(snapshot: ReviewAnnotationEffectSnapshot) {
  const cached = presentations.get(snapshot);
  if (cached?.source === snapshot.source && cached.sha256 === snapshot.sha256) return cached;
  return undefined;
}

export function trackEffectTemplate(snapshot: ReviewAnnotationEffectSnapshot) {
  const cached = presentation(snapshot);
  if (cached) {
    if (!cached.template) return null;
    const template = cached.template.deref();
    if (template) return template;
  }
  const { source, sha256 } = snapshot;
  const template = readReviewAnnotationEffectDocument(source, sha256);
  presentations.set(snapshot, {
    source,
    sha256,
    label: template?.label,
    template: template ? new WeakRef(template) : null,
  });
  return template;
}

export function trackEffectLabel(snapshot: ReviewAnnotationEffectSnapshot) {
  const cached = presentation(snapshot);
  return cached ? cached.label : trackEffectTemplate(snapshot)?.label;
}
