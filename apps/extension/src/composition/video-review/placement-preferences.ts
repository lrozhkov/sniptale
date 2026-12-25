import type { ClipPlacement } from '../../features/video/review/montage/clips';
import { tryRunWithPersistenceMutationPermit } from '../persistence/infrastructure/mutation-barrier';

export type PlacementKey = 'clipPlacement' | 'speedSpacing';

function storage(): Storage | undefined {
  return typeof window === 'undefined' ? undefined : window.localStorage;
}

export function readPlacement(key: PlacementKey): ClipPlacement {
  try {
    const saved = storage()?.getItem('sniptale.videoReview.' + key);
    if (saved === 'shift' || saved === 'overwrite') return saved;
  } catch {
    // Embedded pages can deny storage.
  }
  return 'free';
}

export async function savePlacement(key: PlacementKey, mode: ClipPlacement) {
  try {
    await tryRunWithPersistenceMutationPermit(() => {
      storage()?.setItem('sniptale.videoReview.' + key, mode);
    });
  } catch {
    // Keep the session choice when persistence is unavailable.
  }
}
