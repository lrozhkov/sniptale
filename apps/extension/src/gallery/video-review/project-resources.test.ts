import { expect, it, vi } from 'vitest';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { projectResources, connectedResources } from './project-resources';

function open(advanced = createQuickEditAdvancedState()) {
  return createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      formatVersion: 1,
      source: { duration: 2, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
}

it('refuses unrelated assets and rechecks membership after an asynchronous read', async () => {
  const session = open();
  const original = session.getSnapshot();
  const workspace = original.snapshot.workspace;
  const reference = 'project-asset:image';
  const withImage = {
    ...workspace,
    advanced: { ...workspace.advanced, background: { type: 'image', assetId: reference } },
  };
  const get = vi.spyOn(session, 'getSnapshot');
  const resolve = vi.fn(async () => new Blob(['abc']));
  const resources = projectResources(session, resolve);
  expect(await resources.asset(reference)).toBeNull();
  expect(resolve).not.toHaveBeenCalled();
  get.mockReturnValueOnce({
    ...original,
    snapshot: { ...original.snapshot, workspace: withImage as typeof workspace },
  });
  expect(await resources.asset(reference)).toBeNull();
  expect(resolve).toHaveBeenCalledTimes(1);
  await expect(resources.read({ kind: 'asset', reference, path: '/' })).rejects.toThrow();
  await session.dispose();
});

it('materializes only the selected animation and pins the package revision', async () => {
  const read = vi
    .fn()
    .mockResolvedValueOnce([
      { status: 'ready', entry: { packId: 'bundle', sourceSha256: 'digest' } },
    ]);
  const [item] = await connectedResources(read).catalog();
  expect(read).toHaveBeenCalledOnce();
  if (item?.status !== 'ready') throw Error('Missing catalog');
  await item.entry.materializeDocument?.('marker');
  expect(read).toHaveBeenLastCalledWith({
    kind: 'document',
    packId: 'bundle',
    sourceSha256: 'digest',
    documentId: 'marker',
  });
});

it('shares a single image read during gestures and drops it on project replacement', async () => {
  let workspace = {};
  const read = vi.fn().mockResolvedValue({ url: '/original/example', type: 'image/png', size: 3 });
  const fetch = vi.fn(async () => new Response('abc'));
  vi.stubGlobal('fetch', fetch);
  try {
    const { asset } = connectedResources(read, () => workspace);
    const id = 'project-asset:example';
    const [a, b] = await Promise.all([asset(id), asset(id)]);
    expect(a).toBe(b);
    expect(await asset(id)).toBe(a);
    expect(read).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    workspace = {};
    expect(await asset(id)).not.toBe(a);
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('shares original audio analysis across viewers and cancels it on project retirement', async () => {
  const session = open();
  let signal: AbortSignal | undefined;
  const analyze = vi.fn(async (value: AbortSignal) => {
    signal = value;
    return [0.2, 0.5];
  });
  const resources = projectResources(session, undefined, analyze);
  const a = resources.read({ kind: 'waveform' });
  const b = resources.read({ kind: 'waveform' });
  expect(await Promise.all([a, b])).toEqual([{ value: [0.2, 0.5] }, { value: [0.2, 0.5] }]);
  expect(analyze).toHaveBeenCalledOnce();
  resources.dispose();
  expect(signal?.aborted).toBe(true);
  await session.dispose();
});
vi.mock('../../platform/media-utils/data-url', () => ({
  blobToDataUrl: async () => 'data:image/png;base64,b2s=',
}));
const library = vi.hoisted(() => ({
  metadata: vi.fn(),
  thumbnail: vi.fn(),
  items: vi.fn(),
  boundNames: vi.fn(async (): Promise<(readonly [string, { filename: string }])[]> => []),
  catalog: vi.fn(),
  get: vi.fn(),
}));
vi.mock('../library/items/thumbnails', () => ({ ensureGalleryItemThumbnail: library.thumbnail }));
vi.mock('../../composition/persistence/media-library', () => ({
  listMediaLibrary: library.items,
  getMediaLibraryEntry: library.metadata,
}));
vi.mock('../../composition/persistence/gallery-saved-views', () => ({
  listGallerySavedViews: async () => [{ folderFilter: 'audio' }, { folderFilter: 'images' }],
}));
vi.mock('../../composition/persistence/projects/library-asset-binding', () => ({
  readLibraryAudioBindingSource: async () => ({ file: new File(['test'], 'a.mp3') }),
}));
vi.mock('../../composition/persistence/projects/library-audio-source', () => ({
  boundAudioNames: library.boundNames,
}));
vi.mock('../../composition/persistence/effect-bundles', () => ({
  listEffectBundles: library.catalog,
  getEffectBundle: library.get,
}));
vi.mock('../../features/video/project/effect-bundle/catalog/resolution', () => ({
  resolveCatalogDocument: async (entry: unknown) => entry,
}));
vi.mock('../../composition/gl-transition-presets/catalog', () => ({
  readGlTransitionCatalog: async () => [],
}));
vi.mock('../../composition/background-resources/catalog', () => ({
  readBackgroundCatalog: async () => [],
}));
it('filters audio views, expires previews and keeps only project references', async () => {
  const session = open();
  const resources = projectResources(session);
  const item = { kind: 'audio', source: { kind: 'recording' } };
  library.items.mockResolvedValue([
    item,
    { ...item, lifecycle: { trashedAt: 5 } },
    { kind: 'image', source: { kind: 'project-asset' } },
  ]);
  expect(await resources.read({ kind: 'audio-library' })).toEqual({
    value: [[item], [{ folderFilter: 'audio' }]],
  });
  expect(await resources.read({ kind: 'audio-assets' })).toEqual({ value: [] });
  const load = () => resources.read({ kind: 'audio-preview', id: 'm' });
  const first = await load();
  if (!first || !('attachment' in first)) throw Error('missing');
  const { reference } = first.attachment;
  expect(resources.owns(reference)).toBe(true);
  expect(await resources.read({ kind: 'asset', reference })).toMatchObject({
    attachment: { size: 4 },
  });
  for (let i = 0; i < 8; i++) await load();
  expect(await resources.read({ kind: 'asset', reference })).toEqual({ value: null });
  expect(await resources.read({ kind: 'waveform' })).toBeNull();
  resources.dispose();
  await expect(load()).rejects.toThrow();
  await session.dispose();
});
it('omits source data from catalog and admits only the chosen revision', async () => {
  const session = open();
  const resources = projectResources(session);
  const entry = {
    packId: 'p',
    sourceSha256: 'rev',
    documents: [
      { id: 'one', source: '{}' },
      { id: 'two', source: '[]' },
    ],
    materializeDocument: vi.fn(),
  };
  library.catalog.mockResolvedValue([{ status: 'unsupported' }, { status: 'ready', entry }]);
  library.get.mockResolvedValue(entry);
  expect(await resources.read({ kind: 'catalog' })).toEqual({
    value: [
      { status: 'unsupported' },
      {
        status: 'ready',
        entry: { packId: 'p', sourceSha256: 'rev', documents: [{ id: 'one' }, { id: 'two' }] },
      },
    ],
  });
  const query = { kind: 'document', packId: 'p', sourceSha256: 'rev', documentId: 'one' };
  expect(await resources.read({ ...query, sourceSha256: 'other' })).toBeNull();
  expect(await resources.read({ ...query, documentId: 'missing' })).toBeNull();
  expect(await resources.read(query)).toMatchObject({
    value: { documents: [{ id: 'one', source: '{}' }] },
  });
  for (const kind of ['backgrounds', 'transitions'])
    expect(await resources.read({ kind })).toEqual({ value: [] });
  await session.dispose();
});

it('offers only live presentation entries and refuses hidden or changed thumbnails', async () => {
  const session = open();
  const resources = projectResources(session);
  const live = {
    kind: 'video',
    id: 'v',
    filename: 'movie.mp4',
    sourceUrl: 'https://demo.test/path?private=1',
    sourceTitle: 'private',
    updatedAt: 2,
  };
  const hidden = { ...live, savedIndependently: false };
  library.items.mockResolvedValue([
    live,
    hidden,
    { ...live, lifecycle: { trashedAt: 5 } },
    { kind: 'audio' },
  ]);
  expect(await resources.read({ kind: 'presentation-library' })).toMatchObject({
    value: [
      [expect.objectContaining({ id: 'v', sourceUrl: 'https://demo.test' })],
      [{ folderFilter: 'audio' }],
    ],
  });
  const read = () => resources.read({ kind: 'presentation-thumbnail', id: 'v' });
  library.metadata.mockResolvedValueOnce(hidden);
  expect(await read()).toEqual({ value: null });
  expect(library.thumbnail).not.toHaveBeenCalled();
  library.metadata.mockResolvedValueOnce(live).mockResolvedValueOnce({ ...live, updatedAt: 4 });
  library.thumbnail.mockResolvedValue({ blob: new Blob(['ok'], { type: 'image/png' }) });
  expect(await read()).toEqual({ value: null });
  resources.dispose();
  await session.dispose();
});

it('lists live sequence originals and identifies grouped microphone recordings without their metadata', async () => {
  const session = open();
  const resources = projectResources(session);
  const live = {
    id: 'r',
    kind: 'recording',
    filename: 'recording.webm',
    mimeType: 'video/webm',
    updatedAt: 1,
  };
  library.items.mockResolvedValue([
    live,
    { ...live, id: 'x', kind: 'export' },
    { ...live, id: 'hidden', savedIndependently: false },
    { ...live, id: 'trash', lifecycle: { trashedAt: 1 } },
    { ...live, id: 'sound', mimeType: 'audio/webm' },
    {
      ...live,
      id: 'microphone',
      mimeType: 'audio/webm',
      recordingGroup: { role: 'microphone', groupId: 'private' },
    },
  ]);
  expect(await resources.read({ kind: 'presentation-library' })).toEqual({
    value: [[], [{ folderFilter: 'audio' }]],
  });
  expect(await resources.read({ kind: 'presentation-library', sequence: true })).toMatchObject({
    value: [
      [{ id: 'r' }, { id: 'x' }, { id: 'microphone', microphone: true }],
      [{ folderFilter: 'audio' }],
    ],
  });
  library.metadata
    .mockResolvedValueOnce(live)
    .mockResolvedValueOnce({ ...live, savedIndependently: false });
  library.thumbnail.mockResolvedValue({ blob: new Blob(['ok'], { type: 'image/png' }) });
  expect(await resources.read({ kind: 'presentation-thumbnail', id: 'r', sequence: true })).toEqual(
    { value: null }
  );
  resources.dispose();
  await session.dispose();
});

it('resolves owned library and bound audio names and excludes foreign references', async () => {
  library.items.mockReset();
  library.boundNames.mockReset();
  const direct = 'project-asset:direct-vo';
  const bound = 'project-asset:bound-music';
  const foreign = 'project-asset:foreign-music';
  const advanced = createQuickEditAdvancedState();
  const session = open({
    ...advanced,
    audio: {
      ...advanced.audio,
      voiceover: [
        createQuickEditAudioClip({
          id: 'vo-1',
          assetId: direct,
          timelineStart: 0,
          duration: 1,
          endMax: 2,
        }),
      ],
      music: [
        createQuickEditAudioClip({
          id: 'music-1',
          assetId: bound,
          timelineStart: 0,
          duration: 1,
          endMax: 2,
        }),
      ],
    },
  });
  const base = session.getSnapshot();
  const beforeWorkspace = structuredClone(base.snapshot.workspace);
  const foreignClip = createQuickEditAudioClip({
    id: 'foreign-1',
    assetId: foreign,
    timelineStart: 0,
    duration: 1,
    endMax: 2,
  });
  vi.spyOn(session, 'getSnapshot').mockReturnValue({
    ...base,
    document: {
      ...base.document,
      advancedContent: {
        ...base.document.advancedContent,
        audio: {
          ...base.document.advancedContent.audio,
          music: [...base.document.advancedContent.audio.music, foreignClip],
        },
      },
    },
  });
  library.items.mockResolvedValue([
    {
      source: { kind: 'project-asset', projectAssetId: 'direct-vo' },
      filename: 'Direct.webm',
      duration: 3.5,
    },
    {
      source: { kind: 'project-asset', projectAssetId: 'foreign-music' },
      filename: 'Foreign.webm',
      duration: 9,
    },
    {
      source: { kind: 'project-asset', projectAssetId: 'other-project' },
      filename: 'Other.webm',
      duration: 4,
    },
  ]);
  library.boundNames.mockResolvedValue([[bound, { filename: 'Bound.webm' }]]);

  const resources = projectResources(session);
  expect(await resources.read({ kind: 'audio-assets' })).toEqual({
    value: [
      [direct, { filename: 'Direct.webm', duration: 3.5 }],
      [bound, { filename: 'Bound.webm' }],
    ],
  });
  expect(library.items).toHaveBeenCalledWith({ includeProjectRetained: true });
  expect(library.boundNames).toHaveBeenCalledTimes(1);
  expect(library.boundNames).toHaveBeenCalledWith([bound]);
  expect(session.getSnapshot().snapshot.workspace).toEqual(beforeWorkspace);
  resources.dispose();
  await session.dispose();
});

it('rechecks audio asset ownership before and after asynchronous bound name reads', async () => {
  library.items.mockReset();
  library.boundNames.mockReset();
  const kept = 'project-asset:kept-vo';
  const revokedBefore = 'project-asset:revoked-before';
  const revokedDuring = 'project-asset:revoked-during';
  const emptyAdvanced = createQuickEditAdvancedState();

  const beforeSession = open({
    ...emptyAdvanced,
    audio: {
      ...emptyAdvanced.audio,
      music: [
        createQuickEditAudioClip({
          id: 'm-before',
          assetId: revokedBefore,
          timelineStart: 0,
          duration: 1,
          endMax: 2,
        }),
      ],
    },
  });
  const beforeOriginal = beforeSession.getSnapshot();
  let currentBefore = beforeOriginal;
  vi.spyOn(beforeSession, 'getSnapshot').mockImplementation(() => currentBefore);
  let resolveItems!: (items: unknown[]) => void;
  const itemsPromise = new Promise<unknown[]>((resolve) => {
    resolveItems = resolve;
  });
  library.items.mockReturnValueOnce(itemsPromise);
  const beforeResources = projectResources(beforeSession);
  const pendingBefore = beforeResources.read({ kind: 'audio-assets' });
  await vi.waitFor(() => {
    expect(library.items).toHaveBeenCalledTimes(1);
  });
  currentBefore = {
    ...beforeOriginal,
    snapshot: {
      ...beforeOriginal.snapshot,
      workspace: {
        ...beforeOriginal.snapshot.workspace,
        advanced: emptyAdvanced,
      },
    },
  };
  resolveItems([]);
  expect(await pendingBefore).toEqual({ value: [] });
  expect(library.boundNames).not.toHaveBeenCalled();
  beforeResources.dispose();
  await beforeSession.dispose();

  const keptClip = createQuickEditAudioClip({
    id: 'vo-kept',
    assetId: kept,
    timelineStart: 0,
    duration: 1,
    endMax: 2,
  });
  const revokedClip = createQuickEditAudioClip({
    id: 'm-revoked',
    assetId: revokedDuring,
    timelineStart: 0,
    duration: 1,
    endMax: 2,
  });
  const duringSession = open({
    ...emptyAdvanced,
    audio: {
      ...emptyAdvanced.audio,
      voiceover: [keptClip],
      music: [revokedClip],
    },
  });
  const duringOriginal = duringSession.getSnapshot();
  let currentDuring = duringOriginal;
  vi.spyOn(duringSession, 'getSnapshot').mockImplementation(() => currentDuring);
  library.items.mockResolvedValueOnce([
    {
      source: { kind: 'project-asset', projectAssetId: 'kept-vo' },
      filename: 'Kept.webm',
      duration: 2,
    },
  ]);
  let resolveBound!: (pairs: (readonly [string, { filename: string }])[]) => void;
  library.boundNames.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveBound = resolve;
    })
  );
  const duringResources = projectResources(duringSession);
  const pendingDuring = duringResources.read({ kind: 'audio-assets' });
  await vi.waitFor(() => {
    expect(library.boundNames).toHaveBeenCalledWith([revokedDuring]);
  });
  currentDuring = {
    ...duringOriginal,
    snapshot: {
      ...duringOriginal.snapshot,
      workspace: {
        ...duringOriginal.snapshot.workspace,
        advanced: {
          ...duringOriginal.snapshot.workspace.advanced,
          audio: {
            ...duringOriginal.snapshot.workspace.advanced.audio,
            voiceover: [keptClip],
            music: [],
          },
        },
      },
    },
  };
  resolveBound([[revokedDuring, { filename: 'Revoked.webm' }]]);
  expect(await pendingDuring).toEqual({
    value: [[kept, { filename: 'Kept.webm', duration: 2 }]],
  });
  duringResources.dispose();
  await duringSession.dispose();
});

it('preserves available library audio metadata when boundAudioNames fails', async () => {
  library.items.mockReset();
  library.boundNames.mockReset();
  const direct = 'project-asset:direct-vo';
  const bound = 'project-asset:bound-music';
  const advanced = createQuickEditAdvancedState();
  const session = open({
    ...advanced,
    audio: {
      ...advanced.audio,
      voiceover: [
        createQuickEditAudioClip({
          id: 'vo-1',
          assetId: direct,
          timelineStart: 0,
          duration: 1,
          endMax: 2,
        }),
      ],
      music: [
        createQuickEditAudioClip({
          id: 'music-1',
          assetId: bound,
          timelineStart: 0,
          duration: 1,
          endMax: 2,
        }),
      ],
    },
  });
  const beforeWorkspace = structuredClone(session.getSnapshot().snapshot.workspace);
  library.items.mockResolvedValueOnce([
    {
      source: { kind: 'project-asset', projectAssetId: 'direct-vo' },
      filename: 'Direct.webm',
      duration: null,
    },
  ]);
  library.boundNames.mockRejectedValueOnce(new Error('IndexedDB read failed'));

  const resources = projectResources(session);
  expect(await resources.read({ kind: 'audio-assets' })).toEqual({
    value: [[direct, { filename: 'Direct.webm' }]],
  });
  expect(library.boundNames).toHaveBeenCalledTimes(1);
  expect(library.boundNames).toHaveBeenCalledWith([bound]);
  expect(session.getSnapshot().snapshot.workspace).toEqual(beforeWorkspace);
  resources.dispose();
  await session.dispose();
});
