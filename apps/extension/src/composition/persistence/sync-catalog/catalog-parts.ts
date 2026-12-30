import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { catalogPartDigest } from './catalog-digest';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  MAX_CATALOG_HISTORY_ENTRIES,
  MAX_CATALOG_HISTORY_PARTS,
  MAX_CATALOG_MANIFEST_BYTES,
  MAX_CATALOG_METADATA_BYTES,
} from './limits';

type Scope = { spaceId: string; connectionGeneration: number; profileCreatedAt: number };
type Slot = 'active' | 'draft';
type Entry = [manifestKey: string, size: number];
interface CatalogPartIndex {
  entries: Entry[];
  sha256: string;
}
interface CatalogPart extends CatalogPartIndex {
  body: Blob;
}
/** The index binds every sorted key and byte range to a part and the selected profile. */
export interface CatalogParts {
  coverage: string;
  parts: CatalogPart[];
}

const encoder = new TextEncoder();
const hashPattern = /^[a-f0-9]{64}$/u;
// The scanner appends to one array for the lifetime of a scan. Reuse only identical
// immutable Blob sequences across its checkpoints. Stored reads always rehash the bytes.
const staged = new WeakMap<
  readonly unknown[],
  {
    sources: readonly Blob[];
    body: Blob;
    sha256: string;
  }[]
>();

/** Both cache versions admit the same bounded relative manifest paths. */
export function isCatalogManifestKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 2048 &&
    !/[\\?#:]/u.test(value) &&
    ![...value].some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
    ) &&
    value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

function validSize(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_CATALOG_MANIFEST_BYTES
  );
}

// Hash the bounded canonical index incrementally. The index never includes the body bytes.
function coverage(scope: Scope, key: Slot, parts: readonly CatalogPartIndex[]): string | null {
  const hash = sha256.create();
  let remaining = MAX_CATALOG_METADATA_BYTES - 64;
  function append(record: readonly (number | string)[]) {
    const bytes = encoder.encode(JSON.stringify(record));
    remaining -= bytes.byteLength;
    if (remaining < 0) return false;
    hash.update(bytes);
    return true;
  }
  if (
    !append([
      2,
      key,
      scope.spaceId,
      scope.connectionGeneration,
      scope.profileCreatedAt,
      parts.length,
    ])
  )
    return null;
  for (const part of parts) {
    if (!append([part.sha256, part.entries.length])) return null;
    for (const item of part.entries) if (!append(item)) return null;
  }
  return bytesToHex(hash.digest());
}

function checkedIndex(scope: Scope, key: Slot, raw: unknown) {
  if (
    !isRecord(raw) ||
    Object.keys(raw).length !== 2 ||
    typeof raw['coverage'] !== 'string' ||
    !hashPattern.test(raw['coverage']) ||
    !Array.isArray(raw['parts']) ||
    !raw['parts'].length ||
    raw['parts'].length > MAX_CATALOG_HISTORY_PARTS
  )
    return null;
  const parts: (CatalogPartIndex & { body: unknown; bodyBytes: number })[] = [];
  let previous = '';
  let count = 0;
  let remainingKeys = MAX_CATALOG_METADATA_BYTES;
  const source: readonly unknown[] = raw['parts'];
  for (const part of source) {
    if (
      !isRecord(part) ||
      Object.keys(part).length !== 2 + Number(Object.hasOwn(part, 'body')) ||
      typeof part['sha256'] !== 'string' ||
      !hashPattern.test(part['sha256']) ||
      !Array.isArray(part['entries']) ||
      !part['entries'].length ||
      part['entries'].length > MAX_CATALOG_HISTORY_ENTRIES - count
    )
      return null;
    let bodyBytes = 0;
    let keyBytes = 0;
    const entries: Entry[] = [];
    const items: readonly unknown[] = part['entries'];
    for (const item of items) {
      if (
        !Array.isArray(item) ||
        item.length !== 2 ||
        !isCatalogManifestKey(item[0]) ||
        item[0] <= previous ||
        !validSize(item[1])
      )
        return null;
      previous = item[0];
      const length = encoder.encode(previous).byteLength;
      keyBytes += length;
      remainingKeys -= length;
      bodyBytes += item[1];
      if (remainingKeys < 0 || keyBytes + bodyBytes > MAX_CATALOG_METADATA_BYTES) return null;
      entries.push([previous, item[1]]);
    }
    count += entries.length;
    parts.push({ entries, body: part['body'], bodyBytes, sha256: part['sha256'] });
  }
  const digest = coverage(scope, key, parts);
  return digest === raw['coverage'] ? { coverage: digest, parts } : null;
}

/** Recover only the verified inventory for shrink detection when a whole Blob is missing. */
export function damagedCatalogKeys(scope: Scope, key: Slot, raw: unknown): string[] | undefined {
  return checkedIndex(scope, key, raw)?.parts.flatMap((part) =>
    part.entries.map(([manifestKey]) => manifestKey)
  );
}

/** Validate the entire ordered index synchronously. Body verification follows outside IndexedDB. */
export function parseCatalogParts(scope: Scope, key: Slot, raw: unknown): CatalogParts | null {
  const index = checkedIndex(scope, key, raw);
  if (!index) return null;
  const parts: CatalogPart[] = [];
  for (const { entries, body, bodyBytes, sha256 } of index.parts) {
    if (!(body instanceof Blob) || body.size !== bodyBytes) return null;
    parts.push({ entries, body, sha256 });
  }
  return { coverage: index.coverage, parts };
}

/** Detach all input references before hashing any part. Only the version-2 Blob form is valid. */
export async function createCatalogParts(
  scope: Scope,
  key: Slot,
  source: readonly unknown[]
): Promise<CatalogParts | null> {
  if (!Array.isArray(source) || !source.length || source.length > MAX_CATALOG_HISTORY_ENTRIES)
    return null;
  const byKey = new Map<string, Blob>();
  for (const row of source) {
    if (
      !isRecord(row) ||
      Object.keys(row).length !== 4 ||
      row['text'] !== '' ||
      !isCatalogManifestKey(row['manifestKey']) ||
      byKey.has(row['manifestKey']) ||
      !validSize(row['size']) ||
      !(row['body'] instanceof Blob) ||
      row['body'].size !== row['size']
    )
      return null;
    byKey.set(row['manifestKey'], row['body']);
  }
  const parts: CatalogPart[] = [];
  const prior = staged.get(source);
  const groups: Blob[][] = [];
  let entries: Entry[] = [];
  let bodies: Blob[] = [];
  let total = 0;
  let remainingKeys = MAX_CATALOG_METADATA_BYTES;
  function finish() {
    const earlier = prior?.[parts.length];
    const reusable =
      earlier &&
      earlier.sources.length === bodies.length &&
      bodies.every((body, index) => earlier.sources[index] === body);
    parts.push({
      entries,
      body: reusable ? earlier.body : new Blob(bodies),
      sha256: reusable ? earlier.sha256 : '',
    });
    groups.push(bodies);
    entries = [];
    bodies = [];
    total = 0;
  }
  for (const manifestKey of [...byKey.keys()].sort()) {
    const body = byKey.get(manifestKey)!;
    const bytes = encoder.encode(manifestKey).byteLength;
    const size = bytes + body.size;
    remainingKeys -= bytes;
    if (remainingKeys < 0 || size > MAX_CATALOG_METADATA_BYTES) return null;
    if (size + total > MAX_CATALOG_METADATA_BYTES) {
      finish();
      if (parts.length >= MAX_CATALOG_HISTORY_PARTS) return null;
    }
    entries.push([manifestKey, body.size]);
    bodies.push(body);
    total += size;
  }
  finish();
  for (const part of parts) if (!part.sha256) part.sha256 = await catalogPartDigest(part.body);
  const digest = coverage(scope, key, parts);
  if (digest && key === 'draft')
    staged.set(
      source,
      parts.map(({ body, sha256 }, index) => ({ sources: groups[index]!, body, sha256 }))
    );
  else staged.delete(source);
  return digest ? { coverage: digest, parts } : null;
}

/** Verify all bodies before exposing even the first manifest. Slices retain no decoded text. */
export async function readCatalogParts(archive: CatalogParts) {
  for (const part of archive.parts)
    if ((await catalogPartDigest(part.body)) !== part.sha256) return null;
  return archive.parts.flatMap((part) => {
    let offset = 0;
    return part.entries.map(([manifestKey, size]) => {
      const body = part.body.slice(offset, offset + size);
      offset += size;
      return { manifestKey, size, text: '', body };
    });
  });
}
