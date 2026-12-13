import type { WatermarkAssets } from '../../features/video/composition/canvas/watermark';
import { QuickEditExportUnavailable } from './export-unavailable';
import { getProjectAsset } from '../../composition/persistence/projects';

/** Resolves a review clip reference into its stored asset bytes. */
export async function resolveReviewAssetBytes(assetId: string): Promise<Blob | null> {
  const prefix = 'project-asset:';
  if (!assetId.startsWith(prefix)) return null;
  if (import.meta.env.MODE === 'standalone') {
    const connection = Reflect.get(globalThis, 'sniptaleConnectedGallery') as
      | { asset(reference: string): Promise<Blob | null> }
      | undefined;
    if (connection) return connection.asset(assetId);
  }
  const asset = await getProjectAsset(assetId.slice(prefix.length));
  return asset.status === 'ready' ? asset.entry.file : null;
}

/** Adapts Gallery asset access and failure policy to the shared watermark renderer. */
export function reviewWatermarkAssets(
  read: WatermarkAssets['read'] = resolveReviewAssetBytes
): WatermarkAssets {
  return { read, unavailable: () => new QuickEditExportUnavailable(['asset-missing']) };
}
