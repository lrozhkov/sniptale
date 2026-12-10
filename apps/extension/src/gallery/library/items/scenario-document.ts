import { readCommittedScenarioCurrentDocument } from '../../../composition/persistence/scenario/projects';
import type { GalleryItem, GalleryScenarioItem } from './types';

const pendingReads = new Map<string, ReturnType<typeof readCommittedScenarioCurrentDocument>>();

interface ScenarioDocumentReadFreshness {
  updatedAt?: number;
  lifecycleUpdatedAt?: number | null;
}

/** Coalesces concurrent cover and visible-card reads of the local Scenario snapshot. */
export function readGalleryScenarioCurrentDocument(
  id: string,
  revision: number,
  freshness?: ScenarioDocumentReadFreshness
) {
  const key = JSON.stringify([
    id,
    revision,
    freshness?.updatedAt ?? null,
    freshness?.lifecycleUpdatedAt ?? null,
  ]);
  const active = pendingReads.get(key);
  if (active) return active;

  const read = readCommittedScenarioCurrentDocument(id).finally(() => {
    if (pendingReads.get(key) === read) pendingReads.delete(key);
  });
  pendingReads.set(key, read);
  return read;
}

export function isGalleryScenarioPending(
  item: GalleryItem
): item is GalleryScenarioItem & { project: { availability: 'pending' } } {
  return item.type === 'scenario' && item.project.availability === 'pending';
}
