import { canEditVideo } from '../review-target';
import type { GalleryItem } from '../items/types';
export function originalTarget(item: GalleryItem | undefined) {
  if (!item || !canEditVideo(item)) throw Error('project-unavailable');
  const kind = item.source.kind === 'project-export' ? 'export' : item.source.kind;
  return {
    aggregateId: kind + ':quick-project:' + crypto.randomUUID(),
    sourceMediaId: item.entityId ?? item.id,
  };
}
