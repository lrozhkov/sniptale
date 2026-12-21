import { it, vi, expect } from 'vitest';
import { serverJournal } from './server-journal';
const m = vi.hoisted(() => ({ stop: vi.fn(), listen: vi.fn() }));
vi.mock('../../composition/persistence/library-lifecycle/maintenance-log', () => ({
  createMaintenanceLog: () => ({ read: async () => ['maintenance'], subscribe: m.listen }),
}));
vi.mock('../../composition/persistence/diagnostics/runtime-log', () => ({
  createRuntimeLog: () => ({ read: async () => ['runtime'], subscribe: m.listen }),
}));
vi.mock('../../composition/persistence/diagnostics/event-history', () => ({
  createEventHistory: () => ({ exportZip: async () => new Blob(['zip']) }),
}));
it('disposes subscriptions and returns only existing journal projections', async () => {
  m.listen.mockReturnValue(m.stop);
  const changed = vi.fn();
  const journal = serverJournal(changed);
  expect(await journal.read()).toEqual([['maintenance'], ['runtime']]);
  expect(m.listen).toHaveBeenCalledWith(changed);
  expect((await journal.archive()).file.name).toMatch(/^sniptale-events-.*\.zip$/);
  journal.dispose();
  expect(m.stop).toHaveBeenCalledTimes(2);
});
