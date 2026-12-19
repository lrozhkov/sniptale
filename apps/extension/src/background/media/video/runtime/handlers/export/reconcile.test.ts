import { beforeEach, expect, it, vi } from 'vitest';
import { reconcileRetiredProjectExport } from './reconcile';

const { loadActive, markTerminal, removeInput } = vi.hoisted(() => ({
  loadActive: vi.fn(),
  markTerminal: vi.fn(),
  removeInput: vi.fn(),
}));

vi.mock('../../../../../../platform/i18n', () => ({ translate: (key: string) => key }));
vi.mock('../../../../../../composition/persistence/export-ledger', () => ({
  loadActiveProjectExportJobLedgerEntry: loadActive,
  markProjectExportJobTerminal: markTerminal,
}));
vi.mock('../../../../../../composition/persistence/project-export-inputs', () => ({
  deleteProjectExportInput: removeInput,
}));

const running = { jobId: 'stale', status: 'running' };
const failed = { ...running, status: 'failed' };

beforeEach(() => {
  vi.resetAllMocks();
  loadActive.mockResolvedValue(running);
  markTerminal.mockResolvedValue(failed);
});

it('does nothing on profiles without a saved export', async () => {
  loadActive.mockResolvedValue(null);
  await reconcileRetiredProjectExport();
  expect(markTerminal).not.toHaveBeenCalled();
  expect(removeInput).not.toHaveBeenCalled();
});

it('ends an interrupted export before releasing its temporary input', async () => {
  await reconcileRetiredProjectExport();
  expect(markTerminal).toHaveBeenCalledWith(
    running.jobId,
    'failed',
    'offscreenExport.interruptedByRuntimeRestart'
  );
  expect(removeInput).toHaveBeenCalledWith(running.jobId);
});

it.each([null, running, { ...failed, jobId: 'other' }])(
  'keeps the input without a matching terminal entry (%o)',
  async (result) => {
    markTerminal.mockResolvedValue(result);
    await reconcileRetiredProjectExport();
    expect(removeInput).not.toHaveBeenCalled();
  }
);

it('retries failed cleanup without changing a completed export', async () => {
  loadActive.mockResolvedValue({ ...running, status: 'completed' });
  removeInput.mockRejectedValueOnce(new Error('unavailable'));
  const first = reconcileRetiredProjectExport();
  const next = reconcileRetiredProjectExport();
  await expect(first).rejects.toThrow('unavailable');
  await next;
  expect(markTerminal).not.toHaveBeenCalled();
  expect(removeInput.mock.calls).toEqual([[running.jobId], [running.jobId]]);
});
