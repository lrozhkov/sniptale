// policyStateId: native-ingestion-erasure-exclusion
import {
  createGenerationTrackedMutationExclusion,
  type MutationExclusionReservation,
  type MutationPermit,
} from '../../mutation-exclusion/gate';

type NativeIngestionPermit = MutationPermit;
type NativeIngestionErasureExclusion = MutationExclusionReservation;

const nativeIngestionMutationExclusion = createGenerationTrackedMutationExclusion();
let authority: AbortController | null = null;

export function acquireNativeIngestionPermit(): NativeIngestionPermit | null {
  return nativeIngestionMutationExclusion.acquirePermit();
}

export function getNativeIngestionAuthorityGeneration(): number {
  return nativeIngestionMutationExclusion.getGeneration();
}

/** Observe invalidation without holding a mutation permit for the idle connection. */
export function observeNativeIngestionAuthority(): AbortSignal | null {
  const release = acquireNativeIngestionPermit();
  if (!release) return null;
  try {
    authority ??= new AbortController();
    return authority.signal;
  } finally {
    release();
  }
}

export function reserveNativeIngestionErasureExclusion(): NativeIngestionErasureExclusion {
  const reservation = nativeIngestionMutationExclusion.reserveExclusion();
  authority?.abort();
  authority = null;
  return reservation;
}
