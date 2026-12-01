import { afterEach, expect, it, vi } from 'vitest';
import { setImmediate } from 'node:timers/promises';
import { db, getStore } from './aggregate-mutations.test-support';
import { createGuideProject, createGuideStep } from '../../../features/scenario/project/public';
import { createScenarioProjectEntry } from './projects/entry';
import { parseScenarioProjectEntry } from './read-guards';
import { scenarioStorageHead, scenarioStorageRows } from './storage-format';
import { encodeScenarioUnitStorage } from './storage-units';
import {
  createScenarioProjectStore,
  getAllScenarioStoredProjects,
  getScenarioStoredCurrentDocument,
  readAllScenarioStorage,
  readScenarioStorage,
} from './storage';

const names = [
  'scenario_projects',
  'scenario_project_history',
  'scenario_project_units',
  'scenario_project_revisions',
];
afterEach(() => vi.restoreAllMocks());

it('waits for the catalog transaction to abort after a scenario request fails', async () => {
  const transaction = Promise.withResolvers<void>();
  const history = Promise.withResolvers<unknown[]>();
  const terminal = new EventTarget();
  const error = new Error('Scenario head read failed');
  const getAll = vi
    .fn<() => Promise<unknown[]>>()
    .mockResolvedValue([])
    .mockRejectedValueOnce(error)
    .mockReturnValueOnce(history.promise);
  const database = {
    transaction: () => ({
      objectStore: () => ({ getAll }),
      done: transaction.promise,
      addEventListener: terminal.addEventListener.bind(terminal),
      removeEventListener: terminal.removeEventListener.bind(terminal),
    }),
  };

  const failed = vi.fn();
  const result = getAllScenarioStoredProjects(database).catch(failed);
  await setImmediate();
  transaction.reject(error);
  try {
    await setImmediate();
    expect(getAll).toHaveBeenCalledTimes(3);
    expect(failed).not.toHaveBeenCalled();
    history.reject(new Error('Outstanding history request aborted'));
    await setImmediate();
    expect(failed).not.toHaveBeenCalled();
  } finally {
    history.resolve([]);
    terminal.dispatchEvent(new Event('abort'));
    await result;
  }
  expect(failed).toHaveBeenCalledExactlyOnceWith(error);
});

function seed(id = 'guide') {
  const first = createScenarioProjectEntry({
    existing: undefined,
    project: createGuideProject('First', id, 1),
    updatedAt: 2,
  });
  const entry = createScenarioProjectEntry({
    existing: first,
    project: { ...first.project, name: 'Current' },
    updatedAt: 3,
  });
  getStore(names[0]!).set(id, scenarioStorageHead(entry));
  for (const row of scenarioStorageRows(entry))
    getStore(names[1]!).set(JSON.stringify([id, row.revision]), row);
  return entry;
}

it('returns the complete scenario catalog after the native transaction finishes', async () => {
  const entry = seed();
  const past = { ...entry.project, items: [createGuideStep('Previous step', 'step')] };
  const editingHistory = { version: 1 as const, past: [past], future: [] };
  await createScenarioProjectStore(db.transaction(names)).put({ ...entry, editingHistory });
  const orphan = { projectId: 'orphan' };
  getStore(names[2]!).set('orphan', orphan);

  const tx = db.transaction(names);
  const transaction = Promise.withResolvers<void>();
  const database = {
    transaction: () => ({ objectStore: tx.objectStore.bind(tx), done: transaction.promise }),
  };
  const completed = vi.fn();
  const result = getAllScenarioStoredProjects(database).then(completed);
  await setImmediate();
  try {
    expect(completed).not.toHaveBeenCalled();
  } finally {
    transaction.resolve();
    await result;
  }
  const [logical] = completed.mock.calls[0]!;
  expect(parseScenarioProjectEntry(logical[0])?.editingHistory).toEqual(editingHistory);
  expect(logical[1]).toMatchObject({ id: 'orphan', unitEvidence: [orphan] });
});

it.each([false, true])(
  'reads exact current unit keys without saved or editing history (editing history: %s)',
  async (withEditingHistory) => {
    const entry = seed();
    const previous = {
      ...entry.project,
      items: [createGuideStep('Older step', 'step')],
    };
    const source = {
      ...entry,
      project: { ...entry.project, items: [createGuideStep('Current step', 'step')] },
      history: [{ revision: 1, savedAt: 2, project: { ...previous, updatedAt: 2 } }],
      ...(withEditingHistory
        ? { editingHistory: { version: 1 as const, past: [previous], future: [] } }
        : {}),
    };
    const physical = encodeScenarioUnitStorage(source, []);
    const currentRef = physical.head.project.items[0]!;
    const currentKey = [entry.id, currentRef.unitId, currentRef.revision];
    const headGet = vi.fn().mockResolvedValue(physical.head);
    const unitGet = vi.fn(async (key: IDBValidKey) =>
      JSON.stringify(key) === JSON.stringify(currentKey)
        ? physical.units.find(
            (row) => row.unitId === currentRef.unitId && row.revision === currentRef.revision
          )
        : undefined
    );
    const index = vi.fn();
    const getAll = vi.fn();
    const transaction = vi.fn(() => ({
      objectStore: (name: string) => ({
        get: name === 'scenario_projects' ? headGet : unitGet,
        index,
        getAll,
      }),
      done: Promise.resolve(),
    }));

    const current = await getScenarioStoredCurrentDocument({ transaction }, entry.id);
    expect(parseScenarioProjectEntry(current)).toMatchObject({
      project: source.project,
      workspaceRevision: source.workspaceRevision,
    });
    expect(physical.units.length).toBeGreaterThan(1);
    expect(headGet).toHaveBeenCalledExactlyOnceWith(entry.id);
    expect(unitGet).toHaveBeenCalledExactlyOnceWith(currentKey);
    expect(index).not.toHaveBeenCalled();
    expect(getAll).not.toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledTimes(1);

    unitGet.mockResolvedValueOnce(undefined);
    await expect(
      getScenarioStoredCurrentDocument({ transaction }, entry.id)
    ).resolves.toBeUndefined();
  }
);

it('retains the exact read for a legacy Scenario with separate history rows', async () => {
  const entry = seed();
  const tx = db.transaction(names);
  const database = {
    transaction: () => ({ objectStore: tx.objectStore.bind(tx), done: Promise.resolve() }),
  };
  expect(
    parseScenarioProjectEntry(await getScenarioStoredCurrentDocument(database, entry.id))
  ).toEqual(entry);
});

it('reads one coherent complete graph and preserves unchanged historical rows on lifecycle writes', async () => {
  const entry = seed();
  const tx = db.transaction(names);
  const stored = await readScenarioStorage(tx, entry.id);
  expect(parseScenarioProjectEntry(stored.logical)).toEqual(entry);
  const before = [...getStore(names[1]!)];
  const puts = vi.spyOn(Map.prototype, 'set');
  await createScenarioProjectStore(tx).put({
    ...entry,
    lifecycle: { ...entry.lifecycle, updatedAt: 4 },
  });
  expect(
    puts.mock.calls.filter((_, i) => puts.mock.contexts[i] === getStore(names[1]!))
  ).toHaveLength(0);
  expect([...getStore(names[1]!)]).toEqual(before);
});

it('enumerates orphan evidence and refuses replacement or deletion without writes', async () => {
  const entry = seed();
  getStore(names[0]!).delete(entry.id);
  const tx = db.transaction(names);
  const before = structuredClone(getStore(names[1]!));
  const logical = await readAllScenarioStorage(tx);
  expect(logical).toHaveLength(1);
  expect(logical[0]).toMatchObject({ id: entry.id, historyEvidence: expect.any(Array) });
  expect(parseScenarioProjectEntry(logical[0])).toBeNull();
  const puts = vi.spyOn(Map.prototype, 'set');
  const deletes = vi.spyOn(Map.prototype, 'delete');
  const store = createScenarioProjectStore(tx);
  await expect(store.put(entry)).rejects.toThrow('unavailable');
  await expect(store.delete(entry.id)).rejects.toThrow('cannot be deleted');
  expect(
    puts.mock.contexts.filter((context) => names.some((name) => context === getStore(name)))
  ).toHaveLength(0);
  expect(
    deletes.mock.contexts.filter((context) => names.some((name) => context === getStore(name)))
  ).toHaveLength(0);
  expect(getStore(names[1]!)).toEqual(before);
});

it('deletes only the admitted aggregate and its owned historical rows', async () => {
  const own = seed();
  const other = seed('other');
  const before = getStore(names[1]!).get(JSON.stringify([other.id, 1]));
  await createScenarioProjectStore(db.transaction(names)).delete(own.id);
  expect(getStore(names[0]!).has(own.id)).toBe(false);
  expect(getStore(names[1]!).has(JSON.stringify([own.id, 1]))).toBe(false);
  expect(getStore(names[1]!).get(JSON.stringify([other.id, 1]))).toBe(before);
  expect(
    parseScenarioProjectEntry(await createScenarioProjectStore(db.transaction(names)).get(other.id))
  ).toEqual(other);
});

it('rejects malformed replacement and keys before any request', async () => {
  const entry = seed();
  const store = createScenarioProjectStore(db.transaction(names));
  const puts = vi.spyOn(Map.prototype, 'set');
  await expect(store.put({ ...entry, project: { version: 99 } })).rejects.toThrow('Invalid');
  await expect(store.get([entry.id])).rejects.toThrow('Invalid');
  await expect(store.delete([entry.id])).rejects.toThrow('Invalid');
  expect(
    puts.mock.contexts.filter((context) => names.some((name) => context === getStore(name)))
  ).toHaveLength(0);
});

it('preserves both editing branches on metadata writes and permits retry after an aborted replacement', async () => {
  const source = seed();
  const past = { ...source.project, name: 'Past', items: [createGuideStep('Past step', 'step')] };
  const future = {
    ...source.project,
    name: 'Future',
    items: [createGuideStep('Future step', 'step')],
  };
  const initial = {
    ...source,
    editingHistory: { version: 1 as const, past: [past], future: [future] },
  };
  await createScenarioProjectStore(db.transaction(names)).put(initial);
  expect(getStore('scenario_project_units').size).toBe(2);
  const beforeUnits = structuredClone([...getStore('scenario_project_units')]);
  const metadata = { ...initial, lifecycle: { ...source.lifecycle, updatedAt: 4 } };
  await createScenarioProjectStore(db.transaction(names)).put(metadata);
  expect([...getStore('scenario_project_units')]).toEqual(beforeUnits);
  const current = parseScenarioProjectEntry(
    await createScenarioProjectStore(db.transaction(names)).get(source.id)
  );
  expect(current?.editingHistory).toEqual(initial.editingHistory);
  const replacement = {
    ...metadata,
    editingHistory: {
      version: 1 as const,
      past: [past],
      future: [{ ...future, items: [createGuideStep('New future step', 'step')] }],
    },
  };
  const beforeHead = structuredClone(getStore('scenario_projects').get(source.id));
  const tx = db.transaction(names);
  const objectStore = tx.objectStore.bind(tx);
  vi.spyOn(tx, 'objectStore').mockImplementation((name) => {
    const store = objectStore(name);
    return name === 'scenario_projects'
      ? {
          ...store,
          put: async () => {
            throw new Error('head write refused');
          },
        }
      : store;
  });
  await expect(createScenarioProjectStore(tx).put(replacement)).rejects.toThrow(
    'head write refused'
  );
  tx.abort();
  await tx.done;
  expect(getStore('scenario_projects').get(source.id)).toEqual(beforeHead);
  expect([...getStore('scenario_project_units')]).toEqual(beforeUnits);
  await createScenarioProjectStore(db.transaction(names)).put(replacement);
  const accepted = parseScenarioProjectEntry(
    await createScenarioProjectStore(db.transaction(names)).get(source.id)
  );
  expect(accepted?.editingHistory).toEqual(replacement.editingHistory);
  expect(getStore('scenario_project_units').size).toBe(2);
  await createScenarioProjectStore(db.transaction(names)).delete(source.id);
  expect(getStore('scenario_project_units').size).toBe(0);
  expect(getStore('scenario_project_revisions').get(source.id)).toMatchObject({
    revision: source.workspaceRevision,
  });
});
