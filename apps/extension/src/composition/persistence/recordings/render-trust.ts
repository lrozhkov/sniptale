// policyStateId: render-server-trust
import { z } from 'zod';
import { serverPairSchema } from '@sniptale/runtime-contracts/video/render-server';
import { initDB, STATE_MANAGER_STORE } from '../infrastructure/indexed-db/core';
import { runWithIndexedDbMutation } from '../infrastructure/indexed-db/mutation';
import { abortIndexedDbMutation } from '../infrastructure/indexed-db/transaction';
import { createStrictRecordingTransaction } from './recovery/transaction';

const domain = 'render-server-trust';
const key = 'installation';
const trust = z.strictObject({
  pair: serverPairSchema,
  privateKey: z.custom<CryptoKey>(
    (value) =>
      value instanceof CryptoKey &&
      value.type === 'private' &&
      !value.extractable &&
      value.algorithm.name === 'ECDH' &&
      'namedCurve' in value.algorithm &&
      value.algorithm.namedCurve === 'P-256' &&
      value.usages.includes('deriveBits')
  ),
});
const record = z.strictObject({
  domain: z.literal(domain),
  key: z.literal(key),
  version: z.literal(1),
  updatedAtEpochMs: z.int().nonnegative(),
  revision: z.uuidv4().lowercase(),
  value: trust.nullable(),
});

export type RenderTrust = z.infer<typeof trust>;
function parse(value: unknown) {
  if (value === undefined) return { revision: null, value: null };
  return record.parse(value);
}

/** A read never creates an identity or restores a removed channel. */
export async function readRenderTrust() {
  const db = await initDB();
  return parse(await db.get(STATE_MANAGER_STORE, [domain, key]));
}

/** A withdrawal keeps a fresh revision even if the opening approval has not committed. */
export function replaceRenderTrust(
  expected: string | null | undefined,
  value: RenderTrust | null,
  signal: AbortSignal
) {
  return runWithIndexedDbMutation(async (db) => {
    signal.throwIfAborted();
    const tx = createStrictRecordingTransaction(db, STATE_MANAGER_STORE);
    const abort = () => {
      try {
        tx.abort();
      } catch {
        // The serialized commit won. The following revocation must still clear it.
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    try {
      if (value || expected !== undefined) {
        const current = parse(await tx.objectStore(STATE_MANAGER_STORE).get([domain, key]));
        if (current.revision !== expected) throw new Error('stale');
      }
      signal.throwIfAborted();
      const row = record.parse({
        domain,
        key,
        version: 1,
        revision: crypto.randomUUID(),
        value,
        updatedAtEpochMs: Date.now(),
      });
      await tx.objectStore(STATE_MANAGER_STORE).put(row);
      await tx.done;
      return row;
    } catch (error) {
      return abortIndexedDbMutation(tx, error);
    } finally {
      signal.removeEventListener('abort', abort);
    }
  });
}
