import { expect, it, vi } from 'vitest';
import './fake-indexed-db.test-support';
import { openDB } from 'idb';
import { abortIndexedDbMutation, readUntilIndexedDbTransactionEnds } from './transaction';

it.each([false, true])(
  'preserves the operation failure while draining a failed transaction (closed=%s)',
  async (closed) => {
    const original = new Error('operation failed');
    const abort = vi.fn(() => {
      if (closed) throw new Error('already closed');
    });
    const done = Promise.reject(new Error('transaction failed'));
    await expect(abortIndexedDbMutation({ abort, done }, original)).rejects.toBe(original);
    expect(abort).toHaveBeenCalledOnce();
  }
);
it('waits for transaction completion before propagating the original error', async () => {
  const error = new Error('mutation failed');
  let complete!: () => void;
  const done = new Promise<void>((resolve) => {
    complete = resolve;
  });
  let propagated = false;
  const result = abortIndexedDbMutation({ abort() {}, done }, error).catch((failure) => {
    propagated = true;
    expect(failure).toBe(error);
  });
  await Promise.resolve();
  expect(propagated).toBe(false);
  complete();
  await result;
  expect(propagated).toBe(true);
});

it('propagates a request error only after sibling requests and the IndexedDB abort event', async () => {
  const db = await openDB('transaction-completion-proof', 1, {
    upgrade: (database) => database.createObjectStore('items'),
  });
  try {
    await db.add('items', 'existing', 'key');
    const tx = db.transaction('items', 'readwrite');
    const order: string[] = [];
    tx.addEventListener('abort', () => order.push('abort'));
    void tx.done.catch(() => order.push('done rejected'));
    const read = readUntilIndexedDbTransactionEnds(tx, async () => {
      const duplicate = tx.store.add('duplicate', 'key');
      const sibling = tx.store.get('key').catch((error: unknown) => {
        order.push('sibling rejected');
        throw error;
      });
      return Promise.all([duplicate, sibling]);
    }).catch((error: unknown) => {
      order.push('read rejected');
      throw error;
    });

    await expect(read).rejects.toMatchObject({ name: 'ConstraintError' });
    expect(order).toEqual(['done rejected', 'sibling rejected', 'abort', 'read rejected']);
  } finally {
    db.close();
  }
});
