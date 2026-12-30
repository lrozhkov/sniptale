import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isLibraryFont, type LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { FONT_NOTICE_LIMIT, type FontMetadata } from '../../../features/fonts/types';

export const FONT_OWNER = 'font-library';
export const COLLECTION_KEY = 'collection-revision';

// One opaque generation covers all absent keys, without retaining deleted font identities.
export function isCollectionRevision(raw: unknown): raw is { key: string; revision: string } {
  return (
    isRecord(raw) &&
    raw['key'] === COLLECTION_KEY &&
    typeof raw['revision'] === 'string' &&
    !!raw['revision']
  );
}

export function collectionRevision(raw: unknown) {
  if (raw === undefined) return undefined;
  if (!isCollectionRevision(raw)) throw new Error('Invalid font collection revision.');
  return raw.revision;
}

export interface FontRecord {
  key: LibraryFont;
  metadata: FontMetadata;
  assetId: string;
  incarnation: string;
  license: string;
  retired: boolean;
}

export function parseFontRecord(raw: unknown): FontRecord | null {
  if (
    !isRecord(raw) ||
    !isLibraryFont(raw['key']) ||
    !raw['key'].startsWith('face-file-') ||
    typeof raw['assetId'] !== 'string' ||
    !raw['assetId'] ||
    typeof raw['incarnation'] !== 'string' ||
    !raw['incarnation'] ||
    typeof raw['license'] !== 'string' ||
    raw['license'].length > FONT_NOTICE_LIMIT ||
    typeof raw['retired'] !== 'boolean'
  )
    return null;
  const meta = raw['metadata'];
  if (
    !isRecord(meta) ||
    !['ttf', 'otf', 'woff', 'woff2'].some((format) => meta['format'] === format) ||
    typeof meta['family'] !== 'string' ||
    !meta['family'] ||
    meta['family'].length > 256 ||
    typeof meta['fullName'] !== 'string' ||
    typeof meta['style'] !== 'string' ||
    typeof meta['notice'] !== 'string' ||
    meta['notice'].length > FONT_NOTICE_LIMIT ||
    typeof meta['embedding'] !== 'boolean' ||
    (!meta['embedding'] && !!raw['license']) ||
    typeof meta['minWeight'] !== 'number' ||
    typeof meta['maxWeight'] !== 'number' ||
    !(
      meta['minWeight'] >= 1 &&
      meta['maxWeight'] <= 1000 &&
      meta['minWeight'] <= meta['maxWeight']
    ) ||
    typeof meta['italic'] !== 'boolean'
  )
    return null;
  return raw as unknown as FontRecord;
}

export function fontPreference(raw: unknown) {
  return isRecord(raw) &&
    typeof raw['key'] === 'string' &&
    typeof raw['enabled'] === 'boolean' &&
    (/^mode:(image|video|guide|tour)$/u.test(raw['key']) ||
      (raw['key'].startsWith('star:') && isLibraryFont(raw['key'].slice(5))))
    ? { key: raw['key'], enabled: raw['enabled'] }
    : null;
}
