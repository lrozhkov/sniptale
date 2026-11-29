import { isWebSnapshotManifest } from '../../../features/web-snapshot/manifest';
import { isAssetObjectName } from '../assets/guards';
import type { StoredWebSnapshotRecord } from './contracts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type WebSnapshotAssetFields = Record<string, unknown> &
  Pick<StoredWebSnapshotRecord, 'id' | 'packageAssetId' | 'screenshotAssetId'>;

function hasWebSnapshotAssetFields(value: unknown): value is WebSnapshotAssetFields {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['packageAssetId'] === 'string' &&
    value['packageAssetId'].length > 0 &&
    typeof value['screenshotAssetId'] === 'string' &&
    value['screenshotAssetId'].length > 0 &&
    value['packageAssetId'] !== value['screenshotAssetId']
  );
}

/** Both byte locations must be addressable even when display metadata cannot be read. */
export function hasWebSnapshotAssetBindings(value: unknown): value is WebSnapshotAssetFields {
  return (
    hasWebSnapshotAssetFields(value) &&
    value.id.length > 0 &&
    isAssetObjectName(value.packageAssetId) &&
    isAssetObjectName(value.screenshotAssetId)
  );
}

export function parseStoredWebSnapshotRecord(value: unknown): StoredWebSnapshotRecord | null {
  return hasWebSnapshotAssetFields(value) &&
    value['screenshotMimeType'] === 'image/png' &&
    isWebSnapshotManifest(value['manifest']) &&
    value['manifest'].intent === 'save' &&
    typeof value['createdAt'] === 'number' &&
    typeof value['updatedAt'] === 'number' &&
    typeof value['size'] === 'number' &&
    Number.isFinite(value['size']) &&
    value['size'] >= 0 &&
    typeof value['screenshotSize'] === 'number' &&
    Number.isFinite(value['screenshotSize']) &&
    value['screenshotSize'] >= 0
    ? (value as unknown as StoredWebSnapshotRecord)
    : null;
}

export function isWebSnapshotRecord(value: unknown): value is StoredWebSnapshotRecord {
  return parseStoredWebSnapshotRecord(value) !== null;
}
