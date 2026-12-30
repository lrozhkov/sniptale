/** Serialize final request admission and native lifecycle transitions, never response IO. */
export function withSyncConnectionAdmissionLock<T>(operation: () => T | Promise<T>): Promise<T> {
  return navigator.locks.request(
    'sniptale.sync-connection.admission',
    { mode: 'exclusive' },
    operation
  );
}

/** A queue command can finish during a permission prompt, but not between the last check and fetch. */
export function withSyncQueueDispatchLock<T>(operation: () => T | Promise<T>): Promise<T> {
  return navigator.locks.request('sniptale.sync-queue.dispatch', { mode: 'exclusive' }, operation);
}
