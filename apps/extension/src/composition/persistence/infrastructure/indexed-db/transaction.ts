export async function abortIndexedDbMutation(
  transaction: { abort(): void; done: Promise<unknown> },
  error: unknown
): Promise<never> {
  try {
    transaction.abort();
  } catch {
    /* The transaction may already have aborted. */
  }
  await transaction.done.catch(() => undefined);
  throw error;
}

export type IndexedDbReadCompletion = {
  done: Promise<unknown>;
} & Partial<Pick<EventTarget, 'addEventListener' | 'removeEventListener'>>;

/** Retain an admitted read through the native terminal event even when a request fails early. */
export async function readUntilIndexedDbTransactionEnds<T>(
  transaction: IndexedDbReadCompletion,
  read: () => Promise<T>
): Promise<T> {
  const done = transaction.done;
  const settled = done.catch(() => undefined);
  // idb's done can reject on a bubbling request error before the native abort.
  const terminal = transaction.addEventListener
    ? new Promise<void>((resolve) => {
        const finish = () => {
          transaction.removeEventListener?.('complete', finish);
          transaction.removeEventListener?.('abort', finish);
          resolve();
        };
        transaction.addEventListener?.('complete', finish);
        transaction.addEventListener?.('abort', finish);
      })
    : settled;
  try {
    const value = await read();
    await done;
    return value;
  } finally {
    await terminal;
  }
}
