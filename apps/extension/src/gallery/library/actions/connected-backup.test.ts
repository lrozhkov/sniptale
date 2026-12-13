// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import {
  backupConnection,
  inspectConnectedArchive,
  restoreConnectedArchive,
  discardConnectedArchive,
  downloadArchive,
} from './connected-backup';

function setup() {
  const file = new File(['archive'], 'backup.zip');
  const restore = vi.fn();
  const read = vi.fn().mockResolvedValue({ completed: 1 });
  const archive = vi.fn().mockResolvedValue({ id: 'ticket', omitted: 2 });
  vi.stubGlobal('sniptaleConnectedGallery', {
    restore,
    read,
    archive,
    libraryFile: vi.fn().mockResolvedValue({ ticket: 'one', summary: {} }),
  });
  return { file, restore, read, archive, connection: backupConnection()! };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('consumes an inspection once and stops observing on completion', async () => {
  vi.useFakeTimers();
  const { file, connection, restore, read } = setup();
  const progress = vi.fn();
  const controller = new AbortController();
  const start = () =>
    restoreConnectedArchive(connection, file, 'skip', controller.signal, progress);
  await expect(start()).rejects.toThrow('stale');
  await inspectConnectedArchive(connection, file);
  const pending = Promise.withResolvers<unknown>();
  restore.mockReturnValue(pending.promise);
  const result = start();
  await expect(start()).rejects.toThrow('stale');
  await vi.advanceTimersByTimeAsync(250);
  expect(progress).toHaveBeenCalledWith({ completed: 1 });
  controller.abort();
  expect(read).toHaveBeenLastCalledWith({ kind: 'restore-status', ticket: 'one', cancel: true });
  pending.resolve({ failed: true, progress: { completed: 2 } });
  expect(await result).toMatchObject({ failed: true });
  await vi.advanceTimersByTimeAsync(1000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(progress).toHaveBeenLastCalledWith({ completed: 2 });
});

it('discards the matching archive and downloads only an admitted export', async () => {
  const { file, connection, archive, read } = setup();
  await inspectConnectedArchive(connection, file);
  discardConnectedArchive(file);
  discardConnectedArchive(file);
  expect(read).toHaveBeenCalledTimes(1);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const options = {
    scope: 'all' as const,
    includeDrafts: false,
    includeSourceMetadata: false,
    includeTelemetry: false,
    includeWebSnapshots: false,
  };
  expect(await downloadArchive(connection, options, 'review', undefined, 2)).toBe(2);
  expect(click).toHaveBeenCalledOnce();
  const abort = new AbortController();
  archive.mockImplementationOnce(() => {
    abort.abort();
    return { id: 'late' };
  });
  await expect(downloadArchive(connection, options, 'library', abort.signal)).rejects.toThrow();
  expect(read).toHaveBeenCalledTimes(2);
  expect(click).toHaveBeenCalledOnce();
});
