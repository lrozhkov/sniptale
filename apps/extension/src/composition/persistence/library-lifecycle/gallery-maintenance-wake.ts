import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { browserStorage } from '../infrastructure/browser-storage';

const GALLERY_MAINTENANCE_WAKE_KEY = 'sniptale_gallery_maintenance_wake_v1';

interface GalleryMaintenanceWake {
  nextAt: number;
  blockedClaim?: string;
}

/** Advisory browser-session state. The caller serializes writes with the Gallery lock. */
export async function readGalleryMaintenanceWake(): Promise<GalleryMaintenanceWake | undefined> {
  if (typeof chrome === 'undefined') return undefined;
  const values = await browserStorage.session.get([GALLERY_MAINTENANCE_WAKE_KEY]);
  const value = values[GALLERY_MAINTENANCE_WAKE_KEY];
  if (!isRecord(value)) return undefined;
  const { nextAt, blockedClaim } = value;
  if (typeof nextAt !== 'number' || !Number.isSafeInteger(nextAt)) return undefined;
  if (blockedClaim === undefined) return { nextAt };
  if (typeof blockedClaim === 'string' && blockedClaim.length === 36)
    return { nextAt, blockedClaim };
}

export async function writeGalleryMaintenanceWake(value: GalleryMaintenanceWake): Promise<void> {
  if (typeof chrome !== 'undefined') {
    await browserStorage.session.set({ [GALLERY_MAINTENANCE_WAKE_KEY]: value });
  }
}
