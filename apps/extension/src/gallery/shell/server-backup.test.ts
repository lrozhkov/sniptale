import { it, expect, vi } from 'vitest';
import {
  archiveRecovery,
  serverBackup,
  exportLibraryArchive,
  inspectLibraryExport,
} from './server-backup';

const { inspect, restore } = vi.hoisted(() => ({ inspect: vi.fn(), restore: vi.fn() }));
const resumable = vi.hoisted(() => vi.fn().mockResolvedValue([]));
vi.mock('../../workflows/media-hub-backup', () => ({
  inspectMediaHubBackup: inspect,
  listResumableMediaHubRestores: resumable,
  importMediaHubBackup: restore,
  inspectLocalMediaHubBackup: inspect,
  exportMediaHubBackup: async (
    _: unknown,
    options: { createSink(): Promise<{ close(): Promise<void> }>; onOmittedRoots?(n: number): void }
  ) => {
    options.onOmittedRoots?.(1);
    await (await options.createSink()).close();
  },
}));

it('rejects concurrent restore and stale tickets after switch, replacement, cancellation or use', async () => {
  const backup = serverBackup();
  const file = new File(['archive'], 'backup.zip');
  inspect.mockResolvedValue({ conflicts: [] });
  const first = await backup.inspect(file);
  backup.clear();
  await expect(backup.restore(first.ticket, 'skip')).rejects.toThrow('stale');
  const second = await backup.inspect(file);
  const third = await backup.inspect(file);
  await expect(backup.restore(second.ticket, 'skip')).rejects.toThrow('stale');
  const gate = Promise.withResolvers<void>();
  restore.mockImplementationOnce(async (_file, _strategy, { signal, onProgress }) => {
    onProgress({ rootsComplete: 1 });
    await gate.promise;
    signal.throwIfAborted();
  });
  const result = backup.restore(third.ticket, 'skip');
  expect(backup.status(third.ticket, false)).toEqual({ rootsComplete: 1 });
  await expect(backup.restore(third.ticket, 'skip')).rejects.toThrow('stale');
  await expect(backup.inspect(file)).rejects.toThrow('busy');
  backup.status(third.ticket, true);
  gate.resolve();
  expect(await result).toMatchObject({ failed: true, progress: { rootsComplete: 1 } });
  await expect(backup.restore(third.ticket, 'skip')).rejects.toThrow('stale');
  const retry = await backup.inspect(file);
  restore.mockResolvedValueOnce({ imported: 1 });
  expect(await backup.restore(retry.ticket, 'skip')).toEqual({
    failed: false,
    result: { imported: 1 },
  });
  await expect(backup.restore(retry.ticket, 'skip')).rejects.toThrow('stale');
  const replace = await backup.inspect(file);
  inspect.mockResolvedValueOnce({ conflicts: ['new project'] });
  expect(await backup.restore(replace.ticket, 'replace')).toEqual({ failed: true });
  expect(restore).toHaveBeenCalledTimes(2);
});

it('includes the last restore progress even when the final browser poll precedes the last commit', async () => {
  const backup = serverBackup();
  const file = new File(['archive'], 'backup.zip');
  inspect.mockResolvedValue({ conflicts: [] });
  const { ticket } = await backup.inspect(file);
  const progress = { rootsComplete: 2, bytesRead: 1024, bytesWritten: 1024, currentFilename: null };
  restore.mockImplementationOnce(async (_file, _strategy, { onProgress }) => {
    onProgress(progress);
    return { imported: 2 };
  });
  expect(await backup.restore(ticket, 'duplicate')).toMatchObject({ progress, failed: false });
});

it('retains one archive through disconnect and fences retrieval after a switch', async () => {
  const slot = archiveRecovery();
  const output = { file: new File(['zip'], 'project.zip'), omitted: 0 };
  const gate = Promise.withResolvers<typeof output>();
  const work = slot.start('a', gate.promise);
  const reconnected = slot.pending();
  gate.resolve(output);
  await work;
  expect(await reconnected).toEqual({ ticket: 'a', name: 'project.zip', omitted: 0 });
  expect(await slot.file('a')).toBe(output);
  await slot.start('b', Promise.resolve(output));
  slot.clear('a');
  expect(() => slot.file('a')).toThrow('stale');
  expect(await slot.file('b')).toBe(output);
  slot.clear();
  expect(await slot.pending()).toBeNull();
  expect(() => slot.file('b')).toThrow('stale');
  const late = slot.start('c', Promise.resolve(output));
  slot.clear();
  await expect(late).rejects.toThrow('stale');
});
vi.mock('../../composition/persistence/assets/resource-sessions', () => ({
  runWithAssetResourceRead: (read: () => Promise<void>) => read(),
}));
vi.mock('../../workflows/sync-transfer/retained-library', () => ({
  prepareLibraryBackup: async () => false,
}));
vi.mock('../../workflows/file-naming', () => ({ createOutputFilename: async () => 'library.zip' }));
it('exports through the archive writer and rejects a missing review snapshot', async () => {
  const options = {
    scope: 'all',
    includeDrafts: false,
    includeSourceMetadata: false,
    includeWebSnapshots: false,
    includeTelemetry: false,
  };
  const input = { kind: 'archive', mode: 'library', options, ticket: crypto.randomUUID() };
  const signal = new AbortController().signal;
  await inspectLibraryExport(options);
  const result = await exportLibraryArchive(input, signal);
  expect(result.file.name).toBe('library.zip');
  expect(result.omitted).toBe(1);
  await expect(exportLibraryArchive({ ...input, mode: 'review' }, signal)).rejects.toThrow(
    'invalid'
  );
  const selected = { mediaAssetIds: ['a'], scenarioProjectIds: [], videoProjectIds: [] };
  expect(
    (
      await exportLibraryArchive(
        { ...input, mode: 'selection', options: { ...options, scope: 'selected', selected } },
        signal
      )
    ).omitted
  ).toBe(0);
});

it('requires a new inspection for a resumed replace after invalidation', async () => {
  const backup = serverBackup();
  const file = new File(['archive'], 'backup.zip');
  inspect.mockResolvedValue({ archiveFingerprint: 'same', conflicts: ['same'] });
  resumable.mockResolvedValueOnce([
    { archiveFingerprint: 'same', operationId: 'pending', strategy: 'replace' },
  ]);
  const first = await backup.inspect(file);
  expect(first.resumeStrategy).toBe('replace');
  backup.clear();
  await expect(backup.restore(first.ticket, 'replace')).rejects.toThrow('stale');
  const next = await backup.inspect(file);
  expect(next.ticket).not.toBe(first.ticket);
  backup.clear();
});

it('accepts empty branch copies and rejects stale or out-of-selection folder authority', async () => {
  const selected = { mediaAssetIds: [], scenarioProjectIds: [], videoProjectIds: [] };
  const options = {
    includeDrafts: false,
    includeSourceMetadata: false,
    includeWebSnapshots: false,
    includeTelemetry: false,
    scope: 'selected',
    selected,
    includeFolders: true,
    folderItems: [],
    folderIds: ['empty'],
    folderRevision: 'snapshot',
  };
  await inspectLibraryExport(options);
  expect(inspect).toHaveBeenLastCalledWith(options);
  const signal = new AbortController().signal;
  const archive = (value: unknown) =>
    exportLibraryArchive(
      {
        kind: 'archive',
        mode: 'library',
        ticket: crypto.randomUUID(),
        options: value,
      },
      signal
    );
  await expect(archive(options)).resolves.toMatchObject({ file: { name: 'library.zip' } });
  await expect(archive({ ...options, folderRevision: undefined })).rejects.toThrow();
  await expect(
    archive({ ...options, folderItems: [{ kind: 'media', id: 'unexpected' }] })
  ).rejects.toThrow();
  await expect(archive({ ...options, includeFolders: false })).rejects.toThrow();
});
