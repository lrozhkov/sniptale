import { sanitizeProvenanceUrl } from '@sniptale/platform/security/provenance-url';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { IMAGE_WORKSPACES_STORE, MEDIA_LIBRARY_STORE } from '../core.stores';

const MEDIA_FIELDS = ['sourceUrl', 'sourceFavicon'] as const;
const IMAGE_FIELDS = ['sourceUrl'] as const;

/** Preserve existing source fields on writes and normalize legacy omissions during backfill. */
export function sanitizeStoredProvenance(
  storeName: string,
  value: unknown,
  fillLegacyFields = false
): unknown {
  const fields =
    storeName === MEDIA_LIBRARY_STORE
      ? MEDIA_FIELDS
      : storeName === IMAGE_WORKSPACES_STORE
        ? IMAGE_FIELDS
        : undefined;
  if (!fields || !isPlainRecord(value)) return value;
  let update: Record<string, unknown> | undefined;
  for (const field of fields) {
    if (!fillLegacyFields && !Object.hasOwn(value, field)) continue;
    const source = value[field];
    const sanitized = typeof source === 'string' ? sanitizeProvenanceUrl(source) : null;
    if (source !== sanitized) {
      update ??= { ...value };
      update[field] = sanitized;
    }
  }
  return update ?? value;
}
