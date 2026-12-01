import { SCENARIO_CAPTURE_STORES } from '../../sync-capture/scenario-snapshot';
import { beforeEach, expect, it, vi } from 'vitest';

const {
  dbDeleteMock,
  dbGetAllFromIndexMock,
  dbPutMock,
  initDBMock,
  recoverHtmlMock,
  physicalDeleteMock,
} = vi.hoisted(() => ({
  recoverHtmlMock: vi.fn(async () => 0),
  physicalDeleteMock: vi.fn(async () => undefined),
  dbDeleteMock: vi.fn(),
  dbGetAllFromIndexMock: vi.fn(),
  dbPutMock: vi.fn(),
  initDBMock: vi.fn(),
}));

vi.mock('../../infrastructure/indexed-db/core', async () => {
  const actual = await vi.importActual<typeof import('../../infrastructure/indexed-db/core')>(
    '../../infrastructure/indexed-db/core'
  );
  return {
    ...actual,
    initDB: initDBMock,
  };
});

vi.mock('../export-artifacts', async (original) => ({
  ...(await original<typeof import('../export-artifacts')>()),
  recoverScenarioHtmlPublications: recoverHtmlMock,
}));

vi.mock('../../assets', async (original) => ({
  ...(await original<typeof import('../../assets')>()),
  completePhysicalDeleteOperation: physicalDeleteMock,
}));

import {
  deleteScenarioExport,
  listScenarioExports,
  listScenarioExportsByProject,
  renameScenarioHtmlExport,
  saveScenarioExport,
} from './exports';
import { type ScenarioExportEntry } from '@sniptale/runtime-contracts/scenario/types/session';

function createExportRecord(): ScenarioExportEntry {
  return {
    id: 'export-1',
    projectId: 'project-1',
    format: 'html',
    filename: 'scenario.html',
    createdAt: 20,
    size: 1000,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  initDBMock.mockResolvedValue({
    delete: dbDeleteMock,
    getAllFromIndex: dbGetAllFromIndexMock,
    put: dbPutMock,
    transaction: () => ({
      objectStore: (name: string) => ({
        get: async () => undefined,
        delete: name === 'scenario_exports' ? (id: string) => dbDeleteMock(name, id) : vi.fn(),
        put:
          name === 'scenario_exports'
            ? (value: ScenarioExportEntry) => dbPutMock(name, value)
            : vi.fn(),
        index: () => ({ count: async () => 0 }),
      }),
      done: Promise.resolve(),
    }),
  });
});

it('stores and deletes scenario export audit entries', async () => {
  const exportRecord = createExportRecord();
  dbGetAllFromIndexMock.mockResolvedValueOnce([
    exportRecord,
    { ...exportRecord, id: 'export-2', format: 'pdf' },
    { ...exportRecord, id: 'retired-svg', format: 'svg' },
    { ...exportRecord, id: 'export-3', size: Number.NaN },
  ]);

  await saveScenarioExport(exportRecord);

  expect(dbPutMock).toHaveBeenCalledTimes(1);
  await expect(listScenarioExports('project-1')).resolves.toEqual([
    exportRecord,
    { ...exportRecord, id: 'export-2', format: 'pdf' },
  ]);
  await deleteScenarioExport('export-1');
  expect(dbDeleteMock).toHaveBeenCalledWith('scenario_exports', 'export-1');
});

it('reads one catalogue snapshot and keeps only valid exports for admitted parents', async () => {
  const record = createExportRecord();
  const pdf = { ...record, id: 'pdf-export', projectId: 'project-2', format: 'pdf' };
  const getAll = vi.fn(async () => [
    record,
    pdf,
    { ...record, id: 'orphan', projectId: 'missing' },
    { ...record, id: 'malformed', size: Number.NaN },
  ]);
  const index = vi.fn();
  const transaction = vi.fn(() => ({
    objectStore: () => ({ getAll, index }),
    done: Promise.resolve(),
  }));
  initDBMock.mockResolvedValue({ transaction });

  const result = await listScenarioExportsByProject(['project-2', 'project-1', 'empty']);
  expect([...result]).toEqual([
    ['project-2', [pdf]],
    ['project-1', [record]],
    ['empty', []],
  ]);
  expect(transaction).toHaveBeenCalledExactlyOnceWith('scenario_exports', 'readonly');
  expect(getAll).toHaveBeenCalledTimes(1);
  expect(index).not.toHaveBeenCalled();
});

it('skips an empty catalogue and reads one admitted parent through its index', async () => {
  await expect(listScenarioExportsByProject([])).resolves.toEqual(new Map());
  expect(initDBMock).not.toHaveBeenCalled();

  const record = createExportRecord();
  const getAllFromIndex = vi.fn(async () => [record]);
  const index = vi.fn(() => ({ getAll: getAllFromIndex }));
  const getAll = vi.fn();
  const transaction = vi.fn(() => ({
    objectStore: () => ({ getAll, index }),
    done: Promise.resolve(),
  }));
  initDBMock.mockResolvedValue({ transaction });

  await expect(listScenarioExportsByProject(['project-1'])).resolves.toEqual(
    new Map([['project-1', [record]]])
  );
  expect(index).toHaveBeenCalledExactlyOnceWith('projectId');
  expect(getAllFromIndex).toHaveBeenCalledExactlyOnceWith('project-1');
  expect(getAll).not.toHaveBeenCalled();
});

it('preserves the catalogue request error after native abort completes', async () => {
  const request = Promise.withResolvers<unknown[]>();
  const done = Promise.withResolvers<void>();
  const getAll = vi.fn(() => request.promise);
  const tx = Object.assign(new EventTarget(), {
    done: done.promise,
    objectStore: () => ({ getAll }),
  });
  initDBMock.mockResolvedValue({ transaction: () => tx });
  const settled = vi.fn();
  const outcome = listScenarioExportsByProject(['project-1', 'project-2']).catch(settled);
  await vi.waitFor(() => expect(getAll).toHaveBeenCalledTimes(1));
  const failure = new DOMException('Catalogue read failed', 'UnknownError');
  request.reject(failure);
  done.reject(new DOMException('Native abort', 'AbortError'));
  await Promise.allSettled([request.promise, done.promise]);
  expect(settled).not.toHaveBeenCalled();
  tx.dispatchEvent(new Event('abort'));
  await outcome;
  expect(settled).toHaveBeenCalledExactlyOnceWith(failure);
});

it('renames only the selected authoritative HTML row and retains siblings and lifecycle', async () => {
  const entry = { ...createExportRecord(), trashState: { updatedAt: 42 } };
  const sibling = { ...entry, id: 'export-2', filename: 'sibling.html' };
  const rows = new Map<string, ScenarioExportEntry>([
    [entry.id, entry],
    [sibling.id, sibling],
  ]);
  const put = vi.fn(async (value: ScenarioExportEntry) => {
    rows.set(value.id, value);
  });
  const transaction = vi.fn(() => ({
    objectStore: (name: string) =>
      name === 'scenario_exports'
        ? { get: vi.fn(async (id: string) => rows.get(id)), put }
        : { get: async () => undefined },
    done: Promise.resolve(),
    abort: vi.fn(),
  }));
  initDBMock.mockResolvedValue({ transaction });
  await renameScenarioHtmlExport(entry.id, ' Renamed ');
  expect(transaction).toHaveBeenCalledWith([...SCENARIO_CAPTURE_STORES], 'readwrite');
  expect(rows.get(entry.id)).toEqual({ ...entry, filename: 'Renamed.html' });
  expect(rows.get(sibling.id)).toEqual(sibling);
  expect(put).toHaveBeenCalledTimes(1);
});

it.each(['missing', 'pdf', 'trash'])(
  'rejects an unavailable %s row without writing',
  async (reason) => {
    const entry =
      reason === 'missing'
        ? undefined
        : {
            ...createExportRecord(),
            ...(reason === 'pdf'
              ? { format: 'pdf' }
              : { trashState: { updatedAt: 42, trashedAt: 42 } }),
          };
    const put = vi.fn();
    const abort = vi.fn();
    initDBMock.mockResolvedValue({
      transaction: () => ({
        objectStore: (name: string) =>
          name === 'scenario_exports'
            ? { get: async () => entry, put }
            : { get: async () => undefined },
        done: Promise.resolve(),
        abort,
      }),
    });
    await expect(renameScenarioHtmlExport('export-1', 'New')).rejects.toThrow('unavailable');
    expect(abort).toHaveBeenCalledOnce();
    expect(put).not.toHaveBeenCalled();
  }
);

it('propagates the authoritative write failure', async () => {
  initDBMock.mockResolvedValue({
    transaction: () => ({
      objectStore: (name: string) =>
        name === 'scenario_exports'
          ? {
              get: async () => createExportRecord(),
              put: async () => {
                throw new Error('quota');
              },
            }
          : { get: async () => undefined },
      done: Promise.reject(new Error('transaction aborted')),
      abort: vi.fn(),
    }),
  });
  await expect(renameScenarioHtmlExport('export-1', 'New')).rejects.toThrow('quota');
});

it('settles publication before selected deletion and journals only its unshared body', async () => {
  const rows = new Set(['selected', 'sibling']);
  const owner = {
    ownerKind: 'scenario-export',
    ownerId: 'selected',
    role: 'body',
    assetId: 'body',
  };
  const owners = {
    get: vi.fn(async () => owner),
    delete: vi.fn(),
    index: () => ({ count: async () => 0 }),
  };
  const refs = { delete: vi.fn() };
  const operations = { put: vi.fn() };
  const exports = {
    get: vi.fn(async (id: string) =>
      rows.has(id)
        ? { ...createExportRecord(), id, html: { mode: 'guide', assetId: 'body' } }
        : undefined
    ),
    delete: vi.fn(async (id: string) => {
      rows.delete(id);
    }),
  };
  const transaction = vi.fn(() => ({
    objectStore: (store: string) => {
      if (store === 'asset_owners') return owners;
      if (store === 'asset_refs') return refs;
      if (store === 'asset_operations') return operations;
      if (store === 'scenario_exports') return exports;
      if (store === 'sync_capture') return { get: async () => undefined };
      throw new Error('Unexpected source project access');
    },
    done: Promise.resolve(),
  }));
  let finish!: (value: number) => void;
  recoverHtmlMock.mockReturnValueOnce(
    new Promise<number>((resolve) => {
      finish = resolve;
    })
  );
  initDBMock.mockResolvedValue({ transaction });
  const pending = deleteScenarioExport('selected');
  expect(transaction).not.toHaveBeenCalled();
  finish(0);
  await pending;
  expect(owners.delete).toHaveBeenCalledWith(['scenario-export', 'selected', 'body']);
  expect(refs.delete).toHaveBeenCalledWith('body');
  expect([...rows]).toEqual(['sibling']);
  expect(operations.put).toHaveBeenCalledWith(
    expect.objectContaining({ assetIds: ['body'], kind: 'physical-delete' })
  );
  expect(physicalDeleteMock).toHaveBeenCalledWith(operations.put.mock.calls[0]![0]);
});
