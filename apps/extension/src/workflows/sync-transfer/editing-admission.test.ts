import { beforeEach, expect, it, vi } from 'vitest';
import { hashSyncText } from './wire-record';
import {
  createMediaOriginalReader,
  createLibraryFileReader,
  ensureNativeEditingRootAvailable,
  ensureScenarioHtmlArtifactAvailable,
  ensureNativeBackupRootAvailable,
  runWithNativePublicationResources,
} from './editing-admission';
const io = vi.hoisted(() => ({
  needs: vi.fn(),
  media: vi.fn(),
  original: vi.fn(),
  file: vi.fn(),
  channel: vi.fn(),
  usage: vi.fn(),
  reserve: vi.fn(),
  resume: vi.fn(),
  htmlReady: vi.fn(),
  inspect: vi.fn(),
  artifact: vi.fn(),
  htmlStart: vi.fn(),
  touch: vi.fn(),
  ready: vi.fn(),
  start: vi.fn(),
  backup: vi.fn(),
  cancel: vi.fn(),
  wait: vi.fn(),
  client: vi.fn(),
  reading: false,
}));
vi.mock('../../composition/persistence/assets/resource-sessions', () => ({
  runWithAssetResourceRead: async (action: () => Promise<unknown>) => {
    io.reading = true;
    try {
      return await action();
    } finally {
      io.reading = false;
    }
  },
}));
vi.mock('../../composition/persistence/media-library/index.library.ts', () => ({
  getMediaAssetBlob: io.media,
}));
vi.mock('./native-residency', () => ({
  createSyncDownloadAllowance: () => ({
    checkObject: io.reserve,
    usage: io.usage,
    resume: io.resume,
  }),
  isNativeEditingRootReady: io.ready,
  isNativeScenarioExportReady: io.htmlReady,
  inspectSelectedScenarioExport: io.inspect,
  needsNativeEditingPreparation: io.needs,
}));
vi.mock('../../platform/runtime-messaging/sync-product-client', () => ({
  createSyncProductClient: io.client,
  openSyncFileChannel: io.channel,
}));
vi.mock('../../composition/persistence/scenario/export-artifacts', () => ({
  readScenarioHtmlArtifact: io.artifact,
}));
vi.mock('./native-cache', () => ({ touchNativeCacheRoot: io.touch }));
const root = { rootKind: 'video-project' as const, rootId: 'project' };
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('__SNIPTALE_SECURITY_E2E__', true);
  io.reading = false;
  io.needs.mockResolvedValue(true);
  io.touch.mockResolvedValue(undefined);
  io.client.mockReturnValue({
    prepareNative: io.start,
    readSelectedFile: io.file,
    prepareScenarioExport: io.htmlStart,
    prepareNativeBackup: io.backup,
    prepareMediaOriginal: io.original,
    cancel: io.cancel,
    waitForOperation: io.wait,
  });
  io.usage.mockReturnValue({ bytes: 0, objects: 0 });
  io.resume.mockImplementation((usage) => io.usage.mockReturnValue(usage));
  io.start.mockResolvedValue({ kind: 'accepted', requestId: 'request' });
  io.backup.mockResolvedValue({ kind: 'accepted', requestId: 'request' });
  io.original.mockResolvedValue({ kind: 'accepted', requestId: 'request' });
  io.media.mockResolvedValue(undefined);
  io.cancel.mockResolvedValue({ kind: 'cancelled', outcome: 'refused' });
  io.wait.mockResolvedValue({ job: { state: 'ready' }, completion: { kind: 'native', root } });
});
it('opens resident local projects without constructing a runtime client or requiring a connection', async () => {
  io.needs.mockResolvedValue(false);
  await ensureNativeEditingRootAvailable(root);
  expect(io.client).not.toHaveBeenCalled();
});
it('prepares missing bytes and checks actual local readiness after the runtime result', async () => {
  io.ready.mockResolvedValue(true);
  await ensureNativeEditingRootAvailable(root);
  expect(io.start).toHaveBeenCalledWith(root);
  expect(io.wait).toHaveBeenCalledWith('request');
  expect(io.ready).toHaveBeenCalledOnce();
});
it.each(['failed', 'interrupted', 'wrong-root', 'still-missing', 'lost-job'])(
  'does not admit an editor after %s',
  async (failure) => {
    io.ready.mockResolvedValue(false);
    io.wait.mockResolvedValue({
      job:
        failure === 'lost-job'
          ? null
          : { state: failure === 'wrong-root' || failure === 'still-missing' ? 'ready' : failure },
      completion: {
        kind: 'native',
        root: failure === 'wrong-root' ? { ...root, rootId: 'other' } : root,
      },
    });
    await expect(ensureNativeEditingRootAvailable(root)).rejects.toThrow('unavailable');
  }
);

it('keeps resident offline editing available if advisory usage recording fails', async () => {
  io.needs.mockResolvedValue(false);
  io.touch.mockRejectedValueOnce(new DOMException('No space', 'QuotaExceededError'));
  await expect(ensureNativeEditingRootAvailable(root)).resolves.toBeUndefined();
  expect(io.client).not.toHaveBeenCalled();
});

it('prepares the backup closure without changing editing usage and checks actual readiness', async () => {
  io.ready.mockResolvedValue(true);
  await ensureNativeBackupRootAvailable(root);
  expect(io.needs).toHaveBeenCalledWith(root, 'backup');
  expect(io.backup).toHaveBeenCalledWith(root, true);
  expect(io.ready).toHaveBeenCalledWith(root, 'backup');
  expect(io.touch).not.toHaveBeenCalled();
});
it('keeps backup admission pending after refused cancellation until actual native execution settles', async () => {
  let finish!: (value: unknown) => void;
  io.wait.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const abort = new AbortController();
  let settled = false;
  const operation = ensureNativeBackupRootAvailable(root, abort.signal).finally(() => {
    settled = true;
  });
  const observed = expect(operation).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(io.wait).toHaveBeenCalledOnce());
  abort.abort();
  await vi.waitFor(() => expect(io.cancel).toHaveBeenCalledWith('request'));
  expect(settled).toBe(false);
  finish({ job: { state: 'ready' }, completion: { kind: 'native', root } });
  await observed;
  expect(io.ready).not.toHaveBeenCalled();
});
it('does not construct an executor when backup bytes are already local', async () => {
  io.needs.mockResolvedValue(false);
  await ensureNativeBackupRootAvailable(root);
  expect(io.client).not.toHaveBeenCalled();
});

it('holds one reader across sequential publication preparation and writer settlement', async () => {
  const other = { rootKind: 'media' as const, rootId: 'other' };
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  io.ready.mockResolvedValue(true);
  io.wait
    .mockResolvedValueOnce({ job: { state: 'ready' }, completion: { kind: 'native', root } })
    .mockResolvedValueOnce({
      job: { state: 'ready' },
      completion: { kind: 'native', root: other },
    });
  const writer = vi.fn(async () => {
    expect(io.reading).toBe(true);
    await pending;
  });
  const operation = runWithNativePublicationResources([root, root, other], writer);
  await vi.waitFor(() => expect(writer).toHaveBeenCalledOnce());
  expect(io.backup.mock.calls).toEqual([[root], [other]]);
  expect(io.reading).toBe(true);
  finish();
  await operation;
  expect(io.reading).toBe(false);
});
it('releases failed preparation admission and permits retry without native changes', async () => {
  io.backup.mockResolvedValueOnce({ kind: 'refused' });
  const writer = vi.fn(async () => undefined);
  await expect(runWithNativePublicationResources([root], writer)).rejects.toThrow('refused');
  expect(writer).not.toHaveBeenCalled();
  expect(io.reading).toBe(false);
  io.ready.mockResolvedValue(true);
  await runWithNativePublicationResources([root], writer);
  expect(writer).toHaveBeenCalledOnce();
  expect(io.reading).toBe(false);
});
it('preserves resident local publication without a sync connection in production', async () => {
  vi.stubGlobal('__SNIPTALE_SECURITY_E2E__', false);
  io.needs.mockResolvedValue(false);
  const writer = vi.fn(async () => 'local');
  await expect(runWithNativePublicationResources([root], writer)).resolves.toBe('local');
  expect(io.needs).toHaveBeenCalledWith(root, 'cache');
  expect(io.client).not.toHaveBeenCalled();
});

const fileRoot = { rootKind: 'media', rootId: 'selected' };
it('keeps local originals readable without a connection, backup or editor preparation', async () => {
  const file = new Blob(['resident']);
  io.media.mockResolvedValueOnce(file);
  const read = createMediaOriginalReader(new AbortController().signal);
  await expect(read(fileRoot.rootId)).resolves.toBe(file);
  expect(io.needs).not.toHaveBeenCalled();
  expect(io.client).not.toHaveBeenCalled();
});

it('waits for the selected original and checks its readiness before reading it again', async () => {
  const file = new Blob(['original']);
  io.media
    .mockRejectedValueOnce(new DOMException('Missing', 'NotFoundError'))
    .mockResolvedValueOnce(file);
  io.ready.mockResolvedValueOnce(true);
  io.wait.mockResolvedValueOnce({
    job: { state: 'ready' },
    completion: { kind: 'native', root: fileRoot, originalUsage: { bytes: 16, objects: 2 } },
  });
  const read = createMediaOriginalReader(new AbortController().signal);
  await expect(read(fileRoot.rootId)).resolves.toBe(file);
  expect(io.original).toHaveBeenCalledExactlyOnceWith(fileRoot.rootId, { bytes: 0, objects: 0 });
  expect(io.resume).toHaveBeenCalledExactlyOnceWith({ bytes: 16, objects: 2 });
  expect(io.ready).toHaveBeenCalledWith(fileRoot, 'original');
  expect(io.media.mock.calls).toEqual([[fileRoot.rootId], [fileRoot.rootId]]);
  expect(io.backup).not.toHaveBeenCalled();
  expect(io.start).not.toHaveBeenCalled();
  expect(io.touch).not.toHaveBeenCalled();
});

it('refuses another original receipt and does not read the file again', async () => {
  const read = createMediaOriginalReader(new AbortController().signal);
  await expect(read(fileRoot.rootId)).rejects.toThrow('unavailable');
  expect(io.ready).not.toHaveBeenCalled();
  expect(io.media).toHaveBeenCalledOnce();
});

it('does not contact the executor after cancellation during the local original check', async () => {
  const abort = new AbortController();
  io.needs.mockImplementationOnce(async () => {
    abort.abort();
    return true;
  });
  const read = createMediaOriginalReader(abort.signal);
  await expect(read(fileRoot.rootId)).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.client).not.toHaveBeenCalled();
});

it('cancels the selected operation and ignores a late original receipt', async () => {
  const abort = new AbortController();
  io.wait.mockImplementationOnce(async () => {
    abort.abort();
    return { job: { state: 'ready' }, completion: { kind: 'native', root: fileRoot } };
  });
  const read = createMediaOriginalReader(abort.signal);
  await expect(read(fileRoot.rootId)).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.cancel).toHaveBeenCalledExactlyOnceWith('request');
  expect(io.media).toHaveBeenCalledOnce();
});

it('preserves cancellation if the selected original observer rejects after abort', async () => {
  const abort = new AbortController();
  io.wait.mockImplementationOnce(async () => {
    abort.abort();
    throw new Error('Sync product observation refused');
  });
  const read = createMediaOriginalReader(abort.signal);
  await expect(read(fileRoot.rootId)).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.cancel).toHaveBeenCalledExactlyOnceWith('request');
  expect(io.media).toHaveBeenCalledOnce();
});

const htmlTarget = { projectId: 'guide', exportId: 'historical-html' };
it('admits local saved HTML without a runtime client or other native preparation', async () => {
  io.htmlReady.mockResolvedValueOnce(true);
  await ensureScenarioHtmlArtifactAvailable(htmlTarget);
  expect(io.client).not.toHaveBeenCalled();
  expect(io.needs).not.toHaveBeenCalled();
});
it('waits for its saved HTML receipt and validates both target IDs before actual local readiness', async () => {
  io.htmlReady.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  io.htmlStart.mockResolvedValueOnce({ kind: 'accepted', requestId: 'saved-html' });
  io.wait.mockResolvedValueOnce({
    job: { state: 'ready' },
    completion: { kind: 'scenario-export', ...htmlTarget },
  });
  await ensureScenarioHtmlArtifactAvailable(htmlTarget);
  expect(io.htmlStart).toHaveBeenCalledExactlyOnceWith(htmlTarget);
  expect(io.wait).toHaveBeenCalledWith('saved-html');
  expect(io.htmlReady).toHaveBeenCalledTimes(2);
  expect(io.start).not.toHaveBeenCalled();
  expect(io.backup).not.toHaveBeenCalled();
});
it.each(['projectId', 'exportId'] as const)(
  'refuses another saved HTML %s receipt before a second body readiness read',
  async (field) => {
    io.htmlReady.mockResolvedValue(false);
    io.htmlStart.mockResolvedValueOnce({ kind: 'accepted', requestId: 'saved-html' });
    io.wait.mockResolvedValueOnce({
      job: { state: 'ready' },
      completion: { kind: 'scenario-export', ...htmlTarget, [field]: 'other' },
    });
    await expect(ensureScenarioHtmlArtifactAvailable(htmlTarget)).rejects.toThrow('unavailable');
    expect(io.htmlReady).toHaveBeenCalledTimes(1);
  }
);

it.each(['failed', 'interrupted', 'missing-body', 'missing-job'] as const)(
  'does not admit saved HTML after %s',
  async (failure) => {
    io.htmlReady.mockResolvedValue(false);
    io.htmlStart.mockResolvedValueOnce({ kind: 'accepted', requestId: 'saved-html' });
    io.wait.mockResolvedValueOnce({
      job:
        failure === 'missing-job'
          ? null
          : { state: failure === 'missing-body' ? 'ready' : failure },
      completion: { kind: 'scenario-export', ...htmlTarget },
    });
    await expect(ensureScenarioHtmlArtifactAvailable(htmlTarget)).rejects.toThrow('unavailable');
  }
);
it('keeps saved HTML admission pending through refused cancellation and refuses its final bytes read', async () => {
  io.htmlReady.mockResolvedValue(false);
  io.htmlStart.mockResolvedValueOnce({ kind: 'accepted', requestId: 'saved-html' });
  let finish!: (value: unknown) => void;
  const waiting = new Promise((resolve) => {
    finish = resolve;
  });
  io.wait.mockReturnValueOnce(waiting);
  const abort = new AbortController();
  let settled = false;
  const pending = ensureScenarioHtmlArtifactAvailable(htmlTarget, abort.signal).finally(() => {
    settled = true;
  });
  const result = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(io.wait).toHaveBeenCalledWith('saved-html'));
  abort.abort();
  await vi.waitFor(() => expect(io.cancel).toHaveBeenCalledWith('saved-html'));
  expect(settled).toBe(false);
  finish({ job: { state: 'ready' }, completion: { kind: 'scenario-export', ...htmlTarget } });
  await result;
  expect(io.htmlReady).toHaveBeenCalledTimes(1);
});
it('retains a refused saved HTML action for a clean caller retry', async () => {
  io.htmlReady.mockResolvedValue(false);
  io.htmlStart.mockResolvedValueOnce({ kind: 'refused' });
  await expect(ensureScenarioHtmlArtifactAvailable(htmlTarget)).rejects.toThrow('refused');
  expect(io.wait).not.toHaveBeenCalled();
  io.htmlReady.mockResolvedValueOnce(true);
  await ensureScenarioHtmlArtifactAvailable(htmlTarget);
  expect(io.htmlStart).toHaveBeenCalledTimes(1);
});

it('refuses cancellation during an awaited local saved HTML readiness check without starting runtime IO', async () => {
  const abort = new AbortController();
  io.htmlReady.mockImplementationOnce(async () => {
    abort.abort();
    return true;
  });
  await expect(ensureScenarioHtmlArtifactAvailable(htmlTarget, abort.signal)).rejects.toMatchObject(
    { name: 'AbortError' }
  );
  expect(io.client).not.toHaveBeenCalled();
});

it('stops the selected file reader if the executor omits physical original usage', async () => {
  io.wait.mockResolvedValueOnce({
    job: { state: 'ready' },
    completion: { kind: 'native', root: fileRoot },
  });
  const read = createMediaOriginalReader(new AbortController().signal);
  await expect(read(fileRoot.rootId)).rejects.toThrow('unavailable');
  expect(io.resume).not.toHaveBeenCalled();
  expect(io.media).toHaveBeenCalledOnce();
});

it('prepares only the original media when a picker reopens an unloaded local item', async () => {
  const selected = { rootKind: 'media' as const, rootId: 'original' };
  io.ready.mockResolvedValue(true);
  io.wait.mockResolvedValue({
    job: { state: 'ready' },
    completion: { kind: 'native', root: selected },
  });
  await ensureNativeEditingRootAvailable(selected, { fromPicker: true });
  expect(io.start).toHaveBeenCalledExactlyOnceWith(selected, true);
  expect(io.touch).toHaveBeenCalledWith(selected);
});

it('rejects a recreated HTML export between selection and delivery', async () => {
  const read = createLibraryFileReader(new AbortController().signal);
  const target = { kind: 'scenario-export' as const, projectId: 'guide', id: 'old' };
  io.inspect.mockResolvedValueOnce('first').mockResolvedValue('new');
  io.htmlReady.mockResolvedValue(true);
  const blob = new Blob(['New export']);
  io.artifact.mockResolvedValue({ entry: target, blob });
  expect(await read(target)).toBeUndefined();
  expect(await read(target)).toBe(blob);
  expect(io.client).not.toHaveBeenCalled();
});

it('marks missing Review resources for preparation from the start picker', async () => {
  const selected = { rootKind: 'video-review' as const, rootId: 'review' };
  io.needs.mockResolvedValueOnce(true);
  io.ready.mockResolvedValueOnce(true);
  io.wait.mockResolvedValueOnce({
    job: { state: 'ready' },
    completion: { kind: 'native', root: selected },
  });
  await ensureNativeEditingRootAvailable(selected, { fromPicker: true });
  expect(io.start).toHaveBeenCalledExactlyOnceWith(selected, true);
  expect(io.ready).toHaveBeenCalledWith(selected);
  expect(io.touch).toHaveBeenCalledWith(selected);
});

const selectedHtml = {
  kind: 'scenario-export' as const,
  projectId: 'guide',
  id: 'old',
  remote: {
    rootKind: 'scenario-project' as const,
    rootId: 'guide',
    operationId: 'head',
    sourceDigest: hashSyncText('head'),
  },
};

function deliverSelectedHtml(usage: { bytes: number; objects: number }, body = 'old') {
  const channel = {
    onmessage: (_event: { data: Blob }) => undefined,
    close: vi.fn(),
  };
  io.channel.mockReturnValueOnce(channel);
  io.file.mockImplementationOnce(async () => {
    channel.onmessage({ data: new Blob([body]) });
    return { kind: 'accepted', requestId: 'selected-file' };
  });
  io.wait.mockResolvedValueOnce({
    job: { state: 'ready' },
    completion: { kind: 'file', usage, size: 3, digest: hashSyncText('old') },
  });
  return channel;
}

it('shares all repaired remote and native HTML reads across one file selection', async () => {
  const read = createLibraryFileReader(new AbortController().signal);
  const remoteUsage = { bytes: 6, objects: 2 };
  const channel = deliverSelectedHtml(remoteUsage);
  expect(await (await read(selectedHtml))?.text()).toBe('old');
  expect(io.file).toHaveBeenCalledExactlyOnceWith({
    channelId: expect.any(String),
    exportId: 'old',
    selection: selectedHtml.remote,
    usage: { bytes: 0, objects: 0 },
  });
  expect(channel.close).toHaveBeenCalledOnce();
  const nativeUsage = { bytes: 12, objects: 4 };
  io.inspect.mockResolvedValue('same');
  io.htmlReady.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  io.htmlStart.mockResolvedValueOnce({ kind: 'accepted', requestId: 'native' });
  io.wait.mockResolvedValueOnce({
    job: { state: 'ready' },
    completion: { kind: 'scenario-export', ...htmlTarget, originalUsage: nativeUsage },
  });
  const entry = { kind: 'scenario-export' as const, projectId: 'guide', id: htmlTarget.exportId };
  io.artifact.mockResolvedValueOnce({ entry, blob: new Blob(['abc']) });
  expect(await (await read(entry))?.text()).toBe('abc');
  expect(io.htmlStart).toHaveBeenCalledExactlyOnceWith({
    ...htmlTarget,
    originalUsage: remoteUsage,
  });
  deliverSelectedHtml({ bytes: 15, objects: 5 });
  expect(await (await read(selectedHtml))?.text()).toBe('old');
  expect(io.file).toHaveBeenLastCalledWith(expect.objectContaining({ usage: nativeUsage }));
});

it.each([
  { bytes: 9, objects: 3 },
  { bytes: 9, objects: 5 },
  { bytes: 15, objects: 4 },
])('refuses inconsistent selected HTML copy charges %o', async (usage) => {
  io.usage.mockReturnValue({ bytes: 9, objects: 3 });
  const channel = deliverSelectedHtml(usage);
  const read = createLibraryFileReader(new AbortController().signal);
  await expect(read(selectedHtml)).rejects.toThrow('preparation failed');
  expect(io.resume).not.toHaveBeenCalled();
  expect(channel.close).toHaveBeenCalledOnce();
});

it('refuses a different file body even with an exact copy budget receipt', async () => {
  const channel = deliverSelectedHtml({ bytes: 6, objects: 2 }, 'new');
  const read = createLibraryFileReader(new AbortController().signal);
  await expect(read(selectedHtml)).rejects.toThrow('unavailable');
  expect(channel.close).toHaveBeenCalledOnce();
});

it('requires a native HTML usage receipt before passing the file to the archive', async () => {
  io.inspect.mockResolvedValue('same');
  io.htmlReady.mockResolvedValueOnce(false);
  io.htmlStart.mockResolvedValueOnce({ kind: 'accepted', requestId: 'native' });
  io.wait.mockResolvedValueOnce({
    job: { state: 'ready' },
    completion: { kind: 'scenario-export', ...htmlTarget },
  });
  const read = createLibraryFileReader(new AbortController().signal);
  await expect(
    read({ kind: 'scenario-export', projectId: htmlTarget.projectId, id: htmlTarget.exportId })
  ).rejects.toThrow('unavailable');
  expect(io.resume).not.toHaveBeenCalled();
  expect(io.artifact).not.toHaveBeenCalled();
});

it('ignores a late file receipt and closes the selected channel after cancellation', async () => {
  const abort = new AbortController();
  const channel = { close: vi.fn() };
  io.channel.mockReturnValueOnce(channel);
  io.file.mockResolvedValueOnce({ kind: 'accepted', requestId: 'late' });
  io.wait.mockImplementationOnce(async () => {
    abort.abort();
    return {
      job: { state: 'ready' },
      completion: {
        kind: 'file',
        usage: { objects: 2, bytes: 6 },
        size: 3,
        digest: hashSyncText('old'),
      },
    };
  });
  const read = createLibraryFileReader(abort.signal);
  await expect(read(selectedHtml)).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.cancel).toHaveBeenCalledExactlyOnceWith('late');
  expect(io.resume).not.toHaveBeenCalled();
  expect(channel.close).toHaveBeenCalledOnce();
});
