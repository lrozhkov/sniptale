import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as catalog from '../../workflows/sync-transfer/catalog-view';
import type { SyncRemoteCatalogCard } from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import { listPickerMedia, preparePickerMedia } from './catalog';

const io = vi.hoisted(() => ({
  local: vi.fn(),
  remote: vi.fn(),
  current: vi.fn(),
  entry: vi.fn(),
  connection: vi.fn(),
  prepare: vi.fn(),
  wait: vi.fn(),
  cancel: vi.fn(),
  admit: vi.fn(),
}));
vi.mock('../persistence/media-library', () => ({
  listMediaLibrary: io.local,
  getMediaLibraryEntry: io.entry,
}));
vi.mock('../persistence/remote-connection/store', () => ({
  loadSyncConnection: io.connection,
}));
vi.mock('../../platform/runtime-messaging/sync-product-client', () => ({
  createSyncProductClient: () => ({
    prepareReplica: io.prepare,
    waitForOperation: io.wait,
    cancel: io.cancel,
  }),
}));
vi.mock('../../workflows/sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: io.admit,
}));
const card: SyncRemoteCatalogCard = {
  source: 'remote',
  selection: {
    rootKind: 'media',
    rootId: 'audio',
    operationId: 'selected',
    sourceDigest: 'digest',
  },
  label: 'Music',
  kind: 'audio',
  tags: [],
  size: 2,
  mimeType: 'audio/wav',
  createdAt: 1,
  updatedAt: 1,
  conflict: false,
  unavailable: false,
  deleted: false,
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('indexedDB', {});
  // Both picker reads import this module concurrently. Observe its methods on one real instance.
  vi.spyOn(catalog, 'readPersistedSyncCatalogCards').mockImplementation(io.remote);
  vi.spyOn(catalog, 'isCurrentCatalogSelection').mockImplementation(io.current);
  io.local.mockResolvedValue([]);
  io.connection.mockResolvedValue({ phase: 'active' });
  io.remote.mockResolvedValue([card, { ...card, deleted: true }, { ...card, scenarioExport: {} }]);
  io.current.mockResolvedValue(true).mockResolvedValueOnce(false);
  io.prepare.mockResolvedValue({ kind: 'accepted', requestId: 'job' });
  io.wait.mockResolvedValue({
    job: { state: 'ready' },
    completion: { kind: 'replica', selection: card.selection },
  });
  io.entry.mockResolvedValue({ id: 'audio', kind: 'audio', mimeType: 'audio/wav' });
  io.cancel.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('retries only the selected remote version', async () => {
  const rows = await listPickerMedia();
  expect(rows).toHaveLength(1);
  expect(rows[0]?.folderItem).toEqual({ kind: 'media', id: 'audio' });
  expect(io.prepare).not.toHaveBeenCalled();
  expect(io.entry).not.toHaveBeenCalled();
  io.wait.mockResolvedValueOnce({ job: { state: 'failed' } });
  await expect(preparePickerMedia(rows[0]!)).rejects.toThrow();
  io.current.mockResolvedValueOnce(false);
  expect(await preparePickerMedia(rows[0]!)).toBe('audio');
  expect(io.prepare.mock.calls).toEqual([
    [card.selection, true],
    [card.selection, true],
  ]);
  expect(io.admit).toHaveBeenCalledExactlyOnceWith(
    { rootKind: 'media', rootId: 'audio' },
    { fromPicker: true }
  );
});
it('rejects stale preparation after selection or identity changes', async () => {
  const [item] = await listPickerMedia();
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  io.admit.mockImplementationOnce(() => {
    started.resolve();
    return gate.promise;
  });
  const result = preparePickerMedia(item!);
  await started.promise;
  io.current.mockResolvedValue(false);
  gate.resolve();
  await expect(result).rejects.toThrow('Version changed');
  expect(io.entry).not.toHaveBeenCalled();
  const controller = new AbortController();
  io.wait.mockImplementationOnce(() => {
    controller.abort();
    return { job: { state: 'ready' }, completion: { kind: 'replica', selection: card.selection } };
  });
  await expect(preparePickerMedia(item!, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(io.cancel).toHaveBeenCalledWith('job');
});
it('coalesces proven local versions only and prepares an evicted file without another replica', async () => {
  io.local.mockResolvedValue([
    { id: 'audio', kind: 'audio' },
    { id: 'private', savedIndependently: false },
  ]);
  const conflict = await listPickerMedia();
  expect(conflict).toHaveLength(2);
  expect(conflict[1]?.remote?.conflict).toBe(true);
  await expect(preparePickerMedia(conflict[1]!)).rejects.toThrow();
  io.remote.mockResolvedValue([{ ...card, materialized: true }]);
  io.current.mockReset().mockResolvedValue(true);
  const rows = await listPickerMedia();
  expect(rows).toHaveLength(1);
  expect(await preparePickerMedia(rows[0]!)).toBe('audio');
  expect(io.admit).toHaveBeenCalledTimes(1);
  expect(io.current).toHaveBeenLastCalledWith(card.selection, { allowPaused: true });
  expect(io.prepare).not.toHaveBeenCalled();
});
it('hydrates a local edit on selection and keeps local reads working if the connection is unreadable', async () => {
  const local = { id: 'audio', kind: 'audio' };
  io.local.mockResolvedValue([local]);
  io.remote.mockResolvedValue([]);
  const [selected] = await listPickerMedia();
  expect(io.remote).toHaveBeenCalledOnce();
  expect(io.connection).toHaveBeenCalledOnce();
  expect(selected).toEqual({ ...local, prepareNative: true });
  expect(io.admit).not.toHaveBeenCalled();
  expect(await preparePickerMedia(selected!)).toBe('audio');
  expect(io.admit).toHaveBeenCalledExactlyOnceWith(
    { rootKind: 'media', rootId: 'audio' },
    { fromPicker: true }
  );
  expect(io.prepare).not.toHaveBeenCalled();
  await expect(preparePickerMedia({ ...selected!, originalSaveId: 'earlier' })).rejects.toThrow(
    'Media unavailable'
  );
  io.connection.mockRejectedValueOnce(Error('unavailable'));
  io.remote.mockRejectedValueOnce(Error('unavailable'));
  expect(await listPickerMedia()).toEqual([local]);
  expect(io.connection).toHaveBeenCalledTimes(2);
  expect(io.remote).toHaveBeenCalledTimes(2);
});
it('does not expose a hidden local asset through a catalog copy or admit another host identity', async () => {
  io.local.mockResolvedValue([{ id: 'audio', savedIndependently: false }]);
  expect(await listPickerMedia()).toEqual([]);
  const choice = { id: 'row', folderItem: { kind: 'media' as const, id: 'other' } };
  await expect(preparePickerMedia({ ...choice, remote: card })).rejects.toThrow('Version changed');
  await expect(preparePickerMedia(choice)).rejects.toThrow('Unavailable host');
  const read = vi.fn().mockResolvedValue({ id: 'audio' });
  vi.stubGlobal('sniptaleConnectedGallery', { read });
  await expect(preparePickerMedia(choice)).rejects.toThrow('Version changed');
  expect(read).toHaveBeenCalledExactlyOnceWith({ kind: 'prepare-library-item', id: 'row' });
  expect(io.prepare).not.toHaveBeenCalled();
});
