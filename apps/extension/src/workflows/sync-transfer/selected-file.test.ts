// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { createGuideProject } from '../../features/scenario/project/factories';
import { createScenarioProjectEntry } from '../../composition/persistence/scenario/projects/entry';
import { parseRootEnvelope } from '../media-hub-backup/v6/codec';
import { encodePortableScenarioProjectEntry } from '../media-hub-backup/v6/root-codecs/projects';
import { projectSyncCatalog } from './catalog-graph';
import { attempt, object } from './incoming.test-support';
import { hashSyncText } from './wire-record';
import { createSyncDownloadAllowance } from './native-residency';
import { sendSelectedLibraryFile } from './selected-file';
import { SyncRemoteError, type SyncRemoteStore } from './remote-store';

afterEach(() => vi.restoreAllMocks());

async function setup(trash?: 'project' | 'export') {
  const project = createGuideProject('Saved guide', 'guide', 1);
  const lifecycle = {
    storageClass: 'library',
    savedAt: 1,
    updatedAt: 4,
    ...(trash === 'project' ? { trashedAt: 4 } : {}),
  };
  const entry = {
    projectId: project.id,
    format: 'html',
    filename: 'old.html',
    createdAt: 2,
    size: 3,
  };
  const envelope = parseRootEnvelope({
    descriptor: {
      rootKind: 'scenario-project',
      rootId: project.id,
      objectCount: 2,
      totalBytes: 6,
      metadataPath: 'Metadata/root.json',
    },
    metadata: {
      entry: {
        ...encodePortableScenarioProjectEntry(
          createScenarioProjectEntry({ project, existing: undefined, updatedAt: 3 })
        ),
        lifecycle,
      },
      assets: [],
      stepDocuments: [],
      exportThumbnails: [],
      exports: [
        {
          ...entry,
          id: 'old',
          html: { mode: 'guide', objectId: 'first' },
          ...(trash === 'export' ? { trashState: { updatedAt: 4, trashedAt: 4 } } : {}),
        },
        { ...entry, id: 'current', html: { mode: 'guide', objectId: 'next' } },
        { ...entry, id: 'legacy' },
      ],
    },
    objects: [
      { ...object('first', 'old.html'), mimeType: 'text/html' },
      { ...object('next', 'next.html'), mimeType: 'text/html' },
    ],
  });
  const digests = new Map([
    ['first', hashSyncText('old')],
    ['next', hashSyncText('new')],
  ]);
  const first = await attempt(envelope, 'head', 1, [], 1, digests);
  const repair = await attempt(envelope, 'head', 2, [], 1, digests);
  const operation = projectSyncCatalog('space', [repair, first]).operations.get('head')!;
  const work = {
    kind: 'file-read' as const,
    channelId: crypto.randomUUID(),
    selection: {
      rootKind: 'scenario-project' as const,
      rootId: project.id,
      operationId: 'head',
      sourceDigest: hashSyncText(first.operationText),
    },
    usage: { objects: 1, bytes: 2 },
    exportId: 'old',
  };
  const remote: SyncRemoteStore = {
    list: vi.fn(),
    stat: vi.fn(),
    write: vi.fn(),
    read: vi.fn(async () => new Blob(['old']).stream()),
  };
  return {
    work,
    remote,
    operation,
    originalKey: first.objects[0]!.remoteKey,
    repairedKey: repair.objects[0]!.remoteKey,
  };
}

it('downloads only the selected HTML object', async () => {
  const { work, remote, operation, originalKey } = await setup();
  const verify = vi.fn(async () => undefined);
  const channel = new BroadcastChannel('sniptale-library-file:' + work.channelId);
  try {
    const received = new Promise<Blob>((resolve) => {
      channel.onmessage = ({ data }) => resolve(data);
    });
    const signal = new AbortController().signal;
    const result = await sendSelectedLibraryFile(
      remote,
      operation,
      work,
      createSyncDownloadAllowance(),
      signal,
      verify
    );
    expect(await (await received).text()).toBe('old');
    expect(remote.read).toHaveBeenCalledExactlyOnceWith(originalKey, signal);
    expect(verify).toHaveBeenCalledOnce();
    expect(result).toEqual({
      kind: 'file',
      usage: { bytes: 5, objects: 2 },
      size: 3,
      digest: hashSyncText('old'),
    });
  } finally {
    channel.close();
  }
});

it('refuses missing, over-budget or stale selections before handing a body to the picker', async () => {
  const { work, remote, operation } = await setup();
  const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage');
  const signal = new AbortController().signal;
  const changed = async () => {
    throw new Error('stale');
  };
  await expect(
    sendSelectedLibraryFile(
      remote,
      operation,
      { ...work, exportId: 'legacy' },
      createSyncDownloadAllowance(),
      signal,
      changed
    )
  ).rejects.toThrow();
  await expect(
    sendSelectedLibraryFile(
      remote,
      operation,
      work,
      createSyncDownloadAllowance({ maxBytes: 4, maxObjects: 5 }),
      signal,
      changed
    )
  ).rejects.toThrow();
  expect(remote.read).not.toHaveBeenCalled();
  await expect(
    sendSelectedLibraryFile(remote, operation, work, createSyncDownloadAllowance(), signal, changed)
  ).rejects.toThrow('stale');
  expect(post).not.toHaveBeenCalled();
});

it('delivers active saved HTML from a project in Trash and refuses a trashed export', async () => {
  const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage');
  const signal = new AbortController().signal;
  const read = ({ operation, remote, work }: Awaited<ReturnType<typeof setup>>) =>
    sendSelectedLibraryFile(
      remote,
      operation,
      work,
      createSyncDownloadAllowance(),
      signal,
      async () => undefined
    );
  const trashed = await setup('export');
  await expect(read(trashed)).rejects.toThrow('unavailable');
  expect(trashed.remote.read).not.toHaveBeenCalled();
  const active = await setup('project');
  await expect(read(active)).resolves.toMatchObject({ digest: hashSyncText('old') });
  expect(active.remote.read).toHaveBeenCalledExactlyOnceWith(active.originalKey, signal);
  expect(post).toHaveBeenCalledOnce();
});

it.each(['missing', 'wrong-size', 'wrong-digest'] as const)(
  'delivers the repaired copy of the exact selected export after %s and charges both attempts',
  async (failure) => {
    const { remote, operation, work, originalKey, repairedKey } = await setup();
    const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage');
    const signal = new AbortController().signal;
    const allowance = createSyncDownloadAllowance({ maxBytes: 8, maxObjects: 3 });
    vi.mocked(remote.read).mockImplementationOnce(async () => {
      expect(allowance.usage()).toEqual({ objects: 2, bytes: 5 });
      if (failure === 'missing') throw new SyncRemoteError('missing');
      return new Blob([failure === 'wrong-size' ? 'short' : 'new']).stream();
    });
    const result = await sendSelectedLibraryFile(
      remote,
      operation,
      work,
      allowance,
      signal,
      async () => undefined
    );
    expect(vi.mocked(remote.read).mock.calls).toEqual([
      [originalKey, signal],
      [repairedKey, signal],
    ]);
    expect(post).toHaveBeenCalledOnce();
    const delivered: unknown = post.mock.calls[0]![0];
    expect(delivered instanceof Blob && (await delivered.text())).toBe('old');
    expect(result).toEqual({
      kind: 'file',
      usage: { bytes: 8, objects: 3 },
      size: 3,
      digest: hashSyncText('old'),
    });
  }
);

it.each(['abort', 'access-denied', 'authentication', 'temporary', 'revoked', 'limit'] as const)(
  'stops before the next physical copy after %s',
  async (failure) => {
    const { remote, operation, work, originalKey } = await setup();
    const post = vi.spyOn(BroadcastChannel.prototype, 'postMessage');
    const abort = new AbortController();
    const allowance = createSyncDownloadAllowance({
      maxBytes: failure === 'limit' ? 7 : 8,
      maxObjects: 3,
    });
    vi.mocked(remote.read).mockImplementationOnce(async () => {
      if (failure === 'abort') abort.abort();
      if (failure === 'access-denied' || failure === 'authentication' || failure === 'temporary')
        throw new SyncRemoteError(failure);
      throw new SyncRemoteError('missing');
    });
    const verify = async () => {
      if (failure === 'revoked') throw new Error('Authorization revoked');
    };
    const pending = sendSelectedLibraryFile(
      remote,
      operation,
      work,
      allowance,
      abort.signal,
      verify
    );
    if (failure === 'abort') await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    else if (failure === 'revoked') await expect(pending).rejects.toThrow('Authorization revoked');
    else if (failure === 'limit') await expect(pending).rejects.toThrow('allowance exceeded');
    else await expect(pending).rejects.toMatchObject({ code: failure });
    expect(remote.read).toHaveBeenCalledExactlyOnceWith(originalKey, abort.signal);
    expect(allowance.usage()).toEqual({ objects: 2, bytes: 5 });
    expect(post).not.toHaveBeenCalled();
  }
);

it('refuses a substituted physical binding before reading the selected file', async () => {
  const { remote, work, operation } = await setup();
  const repair = operation.attempts[1]!;
  repair.objects[0]!.remoteKey = repair.objects[1]!.remoteKey;
  await expect(
    sendSelectedLibraryFile(
      remote,
      operation,
      work,
      createSyncDownloadAllowance(),
      new AbortController().signal,
      async () => undefined
    )
  ).rejects.toMatchObject({ code: 'selection-changed' });
  expect(remote.read).not.toHaveBeenCalled();
});
