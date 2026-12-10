import {
  captureHistorySnapshot,
  hasExclusiveTransaction,
  normalizeHistoryDomBatch,
  normalizeHistoryDomEffect,
  notifyHistoryCleared,
  notifyHistoryReachabilityChanged,
  publishHistoryState,
  pushHistoryEntry,
  type HistoryStoreRuntimeState,
} from './store-state';
import type {
  PageDomMutationBatch,
  PagePreparationChangeScope,
  PagePreparationHistoryDomEffect,
  PagePreparationHistoryEntry,
  PagePreparationSessionSnapshot,
} from './types';
import { clearHistoryDomLocators } from './dom-locators';
import { applyScopedSnapshotDelta } from './snapshot-delta';

type HistoryEntryArgs = {
  scope?: PagePreparationChangeScope;
  after?: PagePreparationSessionSnapshot | null;
  before?: PagePreparationSessionSnapshot | null;
  domBatch?: PageDomMutationBatch | null;
  domEffect?: PagePreparationHistoryDomEffect | null;
};

function createEntryFromArgs(
  state: HistoryStoreRuntimeState,
  args: HistoryEntryArgs
): PagePreparationHistoryEntry | null {
  const before = args.before ?? captureHistorySnapshot(state);
  const after = args.after ?? captureHistorySnapshot(state);
  if (!before || !after) {
    return null;
  }

  return {
    scope: args.scope ?? 'annotation',
    after,
    before: applyScopedSnapshotDelta(after, before, after, args.scope ?? 'annotation'),
    domBatch: normalizeHistoryDomBatch(args.domBatch),
    domEffect: normalizeHistoryDomEffect(args.domEffect),
  };
}

function beginDeferredCommitBoundary(
  state: HistoryStoreRuntimeState,
  scope: PagePreparationChangeScope
): number | null {
  if (state.isApplying || hasExclusiveTransaction(state)) {
    return null;
  }

  const before = captureHistorySnapshot(state);
  if (!before) {
    return null;
  }

  state.deferredCommitId += 1;
  const id = state.deferredCommitId;
  state.deferredCommits.set(id, {
    before,
    id,
    scope,
  });
  notifyHistoryReachabilityChanged(state);
  publishHistoryState(state);
  return id;
}

function commitTransactionEntry(args: {
  domBatch?: PageDomMutationBatch | null;
  domEffect?: PagePreparationHistoryDomEffect | null;
  key: string;
  state: HistoryStoreRuntimeState;
}): PagePreparationHistoryEntry | null {
  const transaction = args.state.transactions.get(args.key);
  const after = transaction?.stagedAfter ?? captureHistorySnapshot(args.state);
  args.state.transactions.delete(args.key);

  if (!transaction || !after) {
    return null;
  }

  return {
    after,
    before: applyScopedSnapshotDelta(after, transaction.before, after, transaction.scope),
    scope: transaction.scope,
    domBatch: normalizeHistoryDomBatch(args.domBatch ?? transaction.domBatch),
    domEffect: normalizeHistoryDomEffect(args.domEffect),
  };
}

function finalizeDeferredEntry(args: {
  domBatch?: PageDomMutationBatch | null;
  domEffect?: PagePreparationHistoryDomEffect | null;
  id: number;
  state: HistoryStoreRuntimeState;
}): PagePreparationHistoryEntry | null {
  if (args.state.isApplying) {
    args.state.deferredCommits.delete(args.id);
    return null;
  }

  const deferred = args.state.deferredCommits.get(args.id);
  const after = captureHistorySnapshot(args.state);
  args.state.deferredCommits.delete(args.id);

  if (!deferred || !after) {
    return null;
  }

  return {
    after,
    before: applyScopedSnapshotDelta(after, deferred.before, after, deferred.scope),
    scope: deferred.scope,
    domBatch: normalizeHistoryDomBatch(args.domBatch),
    domEffect: normalizeHistoryDomEffect(args.domEffect),
  };
}

function beginHistoryTransaction(
  state: HistoryStoreRuntimeState,
  key: string,
  domBatch: PageDomMutationBatch | null = null,
  scope: PagePreparationChangeScope = 'annotation',
  options?: { exclusive?: boolean }
): boolean {
  if (state.isApplying || state.transactions.has(key) || hasExclusiveTransaction(state)) {
    return false;
  }

  const before = captureHistorySnapshot(state);
  if (!before) {
    return false;
  }

  state.transactions.set(key, {
    before,
    domBatch,
    scope,
    ...(options?.exclusive ? { exclusive: true } : {}),
  });
  notifyHistoryReachabilityChanged(state);
  publishHistoryState(state);
  return true;
}

function cancelHistoryTransaction(state: HistoryStoreRuntimeState, key: string): void {
  if (!state.transactions.has(key)) {
    return;
  }

  state.transactions.delete(key);
  notifyHistoryReachabilityChanged(state);
  publishHistoryState(state);
}

function stageHistoryTransaction(state: HistoryStoreRuntimeState, key: string): boolean {
  if (state.isApplying) {
    return false;
  }

  const transaction = state.transactions.get(key);
  if (!transaction) {
    return false;
  }

  const after = captureHistorySnapshot(state);
  if (!after) {
    return false;
  }

  transaction.stagedAfter = after;
  return true;
}

function commitHistoryTransaction(
  state: HistoryStoreRuntimeState,
  key: string,
  domBatch: PageDomMutationBatch | null = null,
  domEffect: PagePreparationHistoryDomEffect | null = null
): boolean {
  if (state.isApplying) {
    return false;
  }

  const hadTransaction = state.transactions.has(key);
  const entry = commitTransactionEntry({ domBatch, domEffect, key, state });
  if (entry) {
    if (!pushHistoryEntry(state, entry)) {
      notifyHistoryReachabilityChanged(state);
      publishHistoryState(state);
    }
    return true;
  }

  if (hadTransaction) {
    notifyHistoryReachabilityChanged(state);
    publishHistoryState(state);
  }
  return false;
}

function createDeferredCommitApi(state: HistoryStoreRuntimeState) {
  return {
    flushDeferredCommits(): void {
      for (const id of [...state.deferredCommits.keys()]) {
        const entry = finalizeDeferredEntry({ id, state });
        if (!entry || !pushHistoryEntry(state, entry)) {
          notifyHistoryReachabilityChanged(state);
          publishHistoryState(state);
        }
      }
    },
    beginDeferredCommit(scope: PagePreparationChangeScope = 'annotation'): number | null {
      return beginDeferredCommitBoundary(state, scope);
    },
    cancelDeferredCommit(id: number): void {
      if (state.deferredCommits.delete(id)) {
        notifyHistoryReachabilityChanged(state);
        publishHistoryState(state);
      }
    },
    finalizeDeferredCommit(
      id: number,
      domBatch: PageDomMutationBatch | null = null,
      domEffect: PagePreparationHistoryDomEffect | null = null
    ): void {
      const entry = finalizeDeferredEntry({ domBatch, domEffect, id, state });
      if (!entry || !pushHistoryEntry(state, entry)) {
        notifyHistoryReachabilityChanged(state);
        publishHistoryState(state);
      }
    },
  };
}

function createTransactionCommitApi(state: HistoryStoreRuntimeState) {
  return {
    beginTransaction(
      key: string,
      domBatch: PageDomMutationBatch | null = null,
      scope: PagePreparationChangeScope = 'annotation',
      options?: { exclusive?: boolean }
    ): boolean {
      return beginHistoryTransaction(state, key, domBatch, scope, options);
    },
    cancelTransaction(key: string): void {
      cancelHistoryTransaction(state, key);
    },
    clear(): void {
      if (state.isApplying) {
        return;
      }
      state.past = [];
      state.future = [];
      state.deferredCommits.clear();
      state.transactions.clear();
      clearHistoryDomLocators();
      notifyHistoryCleared(state);
      publishHistoryState(state);
    },
    commitEntry(args: HistoryEntryArgs): boolean {
      if (state.isApplying || hasExclusiveTransaction(state)) {
        return false;
      }

      const entry = createEntryFromArgs(state, args);
      if (entry) {
        const committed = pushHistoryEntry(state, entry);
        if (!committed) notifyHistoryReachabilityChanged(state);
        return committed;
      }
      return false;
    },
    commitTransaction(
      key: string,
      domBatch: PageDomMutationBatch | null = null,
      domEffect: PagePreparationHistoryDomEffect | null = null
    ): boolean {
      return commitHistoryTransaction(state, key, domBatch, domEffect);
    },
    stageTransaction(key: string): boolean {
      return stageHistoryTransaction(state, key);
    },
  };
}

export function createHistoryStoreCommitApi(state: HistoryStoreRuntimeState) {
  return {
    ...createDeferredCommitApi(state),
    ...createTransactionCommitApi(state),
  };
}
