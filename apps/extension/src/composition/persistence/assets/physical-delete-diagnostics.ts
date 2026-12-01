import type {
  PhysicalDeleteBlockReason,
  PhysicalDeleteIdbIssue,
  PhysicalDeleteOpfsIssue,
} from '../../../contracts/diagnostics';
import type { MaintenanceLogInput } from '../library-lifecycle/maintenance-log-model';
import type { PhysicalDeleteAssetOperation } from './contracts';

type DeletePhase = 'idbMs' | 'opfsMs';
type DeleteOutcome = 'deleted' | 'retained' | 'absent' | 'failed';
// Two passes, each with a summary, fit one 64-message offscreen Port budget.
const MAX_REPLAY_DETAILS = 31;

export function createPhysicalDeleteReplayDiagnostics(lockRequestedAt: number) {
  const lockedAt = performance.now();
  const times = { idbMs: 0, opfsMs: 0 };
  const candidates = new Set<string>();
  const outcomes = new Map<string, DeleteOutcome>();
  const details: MaintenanceLogInput[] = [];
  let intents: number | undefined;
  let firstIssue: PhysicalDeleteIdbIssue | { reason: PhysicalDeleteOpfsIssue } | undefined;

  return {
    inventory(operations: readonly PhysicalDeleteAssetOperation[]) {
      intents = operations.length;
      for (const operation of operations) {
        for (const id of operation.assetIds) candidates.add(id);
        for (const source of operation.privateSources ?? []) candidates.add(source.expectedAssetId);
        for (const vector of operation.vectorDefinitions ?? [])
          candidates.add(vector.expectedAssetId);
      }
    },
    issue(idb?: PhysicalDeleteIdbIssue, opfs?: PhysicalDeleteOpfsIssue) {
      firstIssue ??= idb ?? (opfs ? { reason: opfs } : undefined);
    },
    outcome(id: string, value: DeleteOutcome) {
      candidates.add(id);
      if (outcomes.get(id) !== 'deleted') outcomes.set(id, value);
    },
    retainPending(id: string) {
      candidates.add(id);
      if (!outcomes.has(id)) outcomes.set(id, 'retained');
    },
    detail(input: MaintenanceLogInput) {
      if (input.code === 'deleted') return;
      if (details.length === MAX_REPLAY_DETAILS && input.code === 'delete-failed') details.pop();
      if (details.length < MAX_REPLAY_DETAILS) details.push(input);
    },
    async measure<T>(phase: DeletePhase, work: () => Promise<T>): Promise<T> {
      const startedAt = performance.now();
      try {
        return await work();
      } finally {
        times[phase] += performance.now() - startedAt;
      }
    },
    summary(failed: boolean): MaintenanceLogInput | undefined {
      if (!intents && !failed) return undefined;
      const counts = {
        intents: intents ?? 0,
        candidates: candidates.size,
        deleted: 0,
        retained: 0,
        absent: 0,
        failed: 0,
      };
      for (const value of outcomes.values()) counts[value] += 1;
      const invalidReason: PhysicalDeleteBlockReason | undefined = firstIssue?.reason;
      return {
        operation: 'physical-delete',
        code: failed ? 'failed' : invalidReason ? 'replay-blocked' : 'replayed',
        lockWaitMs: Math.round(lockedAt - lockRequestedAt),
        lockHoldMs: Math.round(performance.now() - lockedAt),
        idbMs: Math.round(times.idbMs),
        opfsMs: Math.round(times.opfsMs),
        ...(intents === undefined ? {} : { counts }),
        ...(invalidReason ? { invalidReason } : {}),
        ...(firstIssue && 'store' in firstIssue ? { invalidStore: firstIssue.store } : {}),
      };
    },
    appendDetails(append: (input: MaintenanceLogInput) => Promise<boolean>) {
      for (const detail of details) void append(detail);
    },
  };
}

export type PhysicalDeleteReplayDiagnostics = ReturnType<
  typeof createPhysicalDeleteReplayDiagnostics
>;

export function measurePhysicalDeletePhase<T>(
  diagnostics: PhysicalDeleteReplayDiagnostics | undefined,
  phase: DeletePhase,
  work: () => Promise<T>
): Promise<T> {
  return diagnostics ? diagnostics.measure(phase, work) : work();
}
