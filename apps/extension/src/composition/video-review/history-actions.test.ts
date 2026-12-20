import { expect, it, vi } from 'vitest';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { ReviewHistoryMove } from '../../features/video/review/types';
import { createReviewHistoryActions } from './history-actions';

it('preserves the chosen original across a reset and leaves normal Undo independent', async () => {
  const reset = vi.fn(async () => {});
  const history = vi.fn();
  const actions = createReviewHistoryActions({
    session: { flush: vi.fn(), flushAutosave: vi.fn(), history },
    flushStaged: vi.fn(),
    reset,
    run: (command) => command(),
  });
  await actions.run('reset', 'B');
  await actions.run('undo');
  expect(reset).toHaveBeenCalledExactlyOnceWith('B');
  expect(history).toHaveBeenCalledExactlyOnceWith('undo');
});

it('admits Undo after local captures without waiting for native persistence', async () => {
  const order: string[] = [];
  const native = vi.fn(async () => {
    throw new Error('Native persistence must not gate Undo');
  });
  const actions = createReviewHistoryActions({
    session: {
      flush: native,
      flushAutosave: async () => {
        order.push('captures');
      },
      history: vi.fn().mockImplementation(async () => {
        order.push('undo');
      }),
    },
    flushStaged: async () => {
      order.push('fields');
    },
    reset: vi.fn(),
    run: (action) => action(),
  });
  expect(await actions.run('undo')).toBe(true);
  expect(order).toEqual(['fields', 'captures', 'undo']);
  expect(native).not.toHaveBeenCalled();
});

it('keeps the explicit flush durable and reports a failed history action', async () => {
  const native = vi.fn(async () => {
    throw new Error('Storage failure');
  });
  const run = vi.fn(async (action: () => Promise<unknown>) => {
    try {
      return await action();
    } catch {
      return undefined;
    }
  });
  const actions = createReviewHistoryActions({
    session: {
      flush: native,
      flushAutosave: vi.fn(),
      history: vi.fn(async () => {
        throw new Error('Conflict');
      }),
    },
    flushStaged: vi.fn(),
    reset: vi.fn(),
    run,
  });
  await expect(actions.flush(true)).rejects.toThrow('Storage failure');
  expect(native).toHaveBeenCalledWith({ retryHistory: true });
  expect(await actions.run('redo')).toBe(false);
});

it('drains local buffers on undo/redo without durable flush calls', async () => {
  const order: string[] = [];
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'asset',
      formatVersion: 1,
      source: { duration: 4, width: 320, height: 180, mimeType: 'video/webm', size: 200 },
      revision: 1,
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
      history: [],
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const flushStaged = vi.fn(async () => {
    order.push('flushStaged');
  });
  const drainStaged = vi.fn(async () => {
    order.push('drainStaged');
  });
  const session = {
    flush: vi.fn(async () => {
      order.push('flush');
    }),
    flushAutosave: vi.fn(async () => {
      order.push('flushAutosave');
    }),
    drainAutosave: vi.fn(async () => {
      order.push('drainAutosave');
    }),
    history: vi.fn(async (direction: ReviewHistoryMove): Promise<VideoWorkspaceSnapshot> => {
      order.push(typeof direction === 'string' ? direction : direction.entryId);
      return snapshot;
    }),
  };
  const actions = createReviewHistoryActions({
    session,
    drainStaged,
    flushStaged,
    reset: vi.fn(),
    run: (action) => action(),
  });
  expect(await actions.run('undo')).toBe(true);
  expect(await actions.run('redo')).toBe(true);
  expect(order).toEqual([
    'drainStaged',
    'drainAutosave',
    'undo',
    'drainStaged',
    'drainAutosave',
    'redo',
  ]);
  expect(flushStaged).not.toHaveBeenCalled();
  expect(session.flushAutosave).not.toHaveBeenCalled();
  expect(session.flush).not.toHaveBeenCalled();
  await actions.flush();
  expect(flushStaged).toHaveBeenCalledOnce();
  expect(session.flush).toHaveBeenCalledOnce();
});
