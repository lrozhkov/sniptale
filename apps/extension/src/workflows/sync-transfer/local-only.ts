import type { SyncProductResult } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import { runWithAssetResourceRead } from '../../composition/persistence/assets/resource-sessions';
import { createSyncProductClient } from '../../platform/runtime-messaging/sync-product-client';
import { ensureNativeBackupRootAvailable } from './editing-admission';
import {
  planLocalOnly,
  prepareRetainedLibrary,
  readRetainedNativeRoots,
  type LocalOnlyPlan,
} from './retained-library';

/** Safe native refusal; details contain no endpoint, credential or original data. */
export class LocalOnlySwitchError extends Error {
  constructor(readonly code: Extract<SyncProductResult, { kind: 'local-only-refused' }>['code']) {
    super('Local-only transition refused.');
  }
}

type LocalOnlySwitchResult =
  | { kind: 'review'; plan: LocalOnlyPlan }
  | { kind: 'local-only'; history: 'delivered' | 'incomplete'; checkedAt: number };

/** Prepare local copies, then verify every selected version again before retiring the connection. */
export async function switchLibraryToLocalOnly(
  selection: LocalOnlyPlan,
  signal?: AbortSignal
): Promise<LocalOnlySwitchResult> {
  const plan = structuredClone(selection);
  return runWithAssetResourceRead<LocalOnlySwitchResult>(async () => {
    signal?.throwIfAborted();
    await prepareRetainedLibrary(plan, signal);
    for (const root of await readRetainedNativeRoots()) {
      signal?.throwIfAborted();
      await ensureNativeBackupRootAvailable(root, signal);
    }
    signal?.throwIfAborted();
    const verified = await planLocalOnly(plan.authorization, signal);
    signal?.throwIfAborted();
    if (verified.snapshotDigest !== plan.snapshotDigest || verified.missing.length)
      return { kind: 'review', plan: verified };
    const result = await createSyncProductClient().switchToLocalOnly(
      plan.authorization,
      verified.snapshotDigest,
      ...(signal ? ([signal] as const) : [])
    );
    // A committed atomic detach wins over a late cancellation request.
    if (result.kind !== 'local-only') signal?.throwIfAborted();
    if (result.kind === 'local-only-refused' && result.code === 'catalog-changed')
      return { kind: 'review', plan: await planLocalOnly(plan.authorization, signal) };
    if (result.kind === 'local-only-refused') throw new LocalOnlySwitchError(result.code);
    if (result.kind !== 'local-only') throw new Error('Local-only transition refused.');
    return { kind: 'local-only', history: result.history, checkedAt: verified.checkedAt };
  });
}
