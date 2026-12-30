import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

const HASH_CHUNK_BYTES = 1024 * 1024;

/** The original text snapshot must also be verifiable inside the final IndexedDB transaction. */
export function textSnapshotDigest(snapshot: {
  spaceId: string;
  connectionGeneration: number;
  profileCreatedAt: number;
  manifests: readonly { manifestKey: string; size: number; text: string }[];
}): string {
  const hash = sha256.create();
  const encoder = new TextEncoder();
  const { spaceId, connectionGeneration, profileCreatedAt } = snapshot;
  hash.update(encoder.encode(JSON.stringify([spaceId, connectionGeneration, profileCreatedAt])));
  const sorted = [...snapshot.manifests].sort((a, b) => (a.manifestKey < b.manifestKey ? -1 : 1));
  for (const item of sorted) {
    hash.update(encoder.encode(JSON.stringify([item.manifestKey, item.size])));
    hash.update(encoder.encode(item.text));
  }
  return bytesToHex(hash.digest());
}

/** Local v2 binds the ordered SHA-256 digests of fixed-size blocks. The index binds all sizes.
 * Keep at most one block in the native digest operation, outside any IndexedDB transaction. */
export async function catalogPartDigest(body: Blob): Promise<string> {
  const blocks = sha256.create();
  for (let offset = 0; offset < body.size; offset += HASH_CHUNK_BYTES) {
    const bytes = await body.slice(offset, offset + HASH_CHUNK_BYTES).arrayBuffer();
    if (bytes.byteLength !== Math.min(body.size - offset, HASH_CHUNK_BYTES))
      throw new Error('Incomplete catalog part.');
    blocks.update(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  }
  return bytesToHex(blocks.digest());
}
