import { beforeEach, expect, it, vi } from 'vitest';
import type { AssetRef } from '../assets/contracts';
import { createMediaLibraryEntry, createProjectAssetEntry } from './index.storage.test-support';

const harness = vi.hoisted(() => ({
  database: vi.fn(),
  failReadFor: undefined as { store: string; key: string } | undefined,
  writes: vi.fn(),
  transactionModes: [] as string[],
}));

vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: harness.database,
}));

import { boundAudioNames } from './library-audio-source';

let rows: Map<string, Map<string, unknown>>;

function table(name: string, data = rows): Map<string, unknown> {
  let entries = data.get(name);
  if (!entries) {
    entries = new Map();
    data.set(name, entries);
  }
  return entries;
}

function makeRef(assetId: string, overrides: Partial<AssetRef> = {}): AssetRef {
  return {
    assetId,
    createdAt: 1,
    mimeType: 'audio/webm',
    size: 5,
    sha256: null,
    location: { kind: 'opfs', objectKey: `objects/${assetId}` },
    ...overrides,
  };
}

function seedStoredAudioBinding(args: {
  bindingId: string;
  mediaId: string;
  assetId: string;
  filename: string;
  mimeType?: string;
  size?: number;
}) {
  const mimeType = args.mimeType ?? 'audio/webm';
  const size = args.size ?? 5;
  const ref = makeRef(args.assetId, { mimeType, size });
  const media = createMediaLibraryEntry({
    id: args.mediaId,
    source: { kind: 'stored-asset', assetId: args.assetId },
    kind: 'audio',
    mimeType,
    size,
    filename: args.filename,
    originalFilename: args.filename,
  });
  const entry = createProjectAssetEntry({
    id: args.bindingId,
    assetId: args.assetId,
    mimeType,
    size,
    originMediaId: args.mediaId,
  });
  table('asset_refs').set(ref.assetId, ref);
  table('media_library').set(media.id, media);
  table('project_assets').set(entry.id, entry);
  return { ref, media, entry };
}

beforeEach(() => {
  rows = new Map();
  harness.failReadFor = undefined;
  harness.writes.mockReset();
  harness.transactionModes = [];
  const database = {
    get: async (name: string, key: string) => {
      if (harness.failReadFor?.store === name && harness.failReadFor.key === key)
        throw new DOMException('Fixture read failure', 'UnknownError');
      return structuredClone(table(name).get(key));
    },
    put: async (name: string, value: unknown) => {
      harness.writes('db.put', name, value);
    },
    delete: async (name: string, key: string) => {
      harness.writes('db.delete', name, key);
    },
    transaction: (_names: string[], mode: string) => {
      harness.transactionModes.push(mode);
      if (mode !== 'readonly') harness.writes('db.transaction', mode);
      return {
        objectStore(name: string) {
          return {
            get: async (key: string) => {
              if (harness.failReadFor?.store === name && harness.failReadFor.key === key)
                throw new DOMException('Fixture read failure', 'UnknownError');
              return structuredClone(table(name).get(key));
            },
            put: async (value: unknown) => {
              harness.writes('store.put', name, value);
            },
            delete: async (key: string) => {
              harness.writes('store.delete', name, key);
            },
          };
        },
        done: Promise.resolve(),
      };
    },
  };
  harness.database.mockResolvedValue(database);
});

it('resolves filenames for valid private audio bindings without writing to storage', async () => {
  seedStoredAudioBinding({
    bindingId: 'private-stored',
    mediaId: 'stored-asset:theme',
    assetId: 'stored-bytes',
    filename: 'Stored track.webm',
  });

  const recRef = makeRef('rec-bytes', { size: 7 });
  table('asset_refs').set(recRef.assetId, recRef);
  table('recordings').set('rec-1', {
    id: 'rec-1',
    assetId: recRef.assetId,
    filename: 'Recorded voice.webm',
    mimeType: recRef.mimeType,
    size: recRef.size,
    createdAt: 1,
  });
  table('media_library').set(
    'recording:rec-1',
    createMediaLibraryEntry({
      id: 'recording:rec-1',
      source: { kind: 'recording', recordingId: 'rec-1' },
      kind: 'audio',
      mimeType: recRef.mimeType,
      size: recRef.size,
      filename: 'Recorded voice.webm',
      originalFilename: 'Recorded voice.webm',
    })
  );
  table('project_assets').set(
    'private-recording',
    createProjectAssetEntry({
      id: 'private-recording',
      assetId: recRef.assetId,
      mimeType: recRef.mimeType,
      size: recRef.size,
      originMediaId: 'recording:rec-1',
    })
  );

  const before = structuredClone(rows);
  const result = await boundAudioNames([
    'project-asset:private-stored',
    'project-asset:private-recording',
  ]);

  expect(result).toEqual([
    ['project-asset:private-stored', { filename: 'Stored track.webm' }],
    ['project-asset:private-recording', { filename: 'Recorded voice.webm' }],
  ]);
  expect(harness.writes).not.toHaveBeenCalled();
  expect(harness.transactionModes.every((mode) => mode === 'readonly')).toBe(true);
  expect(rows).toEqual(before);
});

it('skips invalid references, mismatched ids and direct bindings without writes', async () => {
  seedStoredAudioBinding({
    bindingId: 'origin-owner',
    mediaId: 'stored-asset:valid',
    assetId: 'valid-bytes',
    filename: 'Valid.webm',
  });
  table('project_assets').set(
    'direct-card',
    createProjectAssetEntry({
      id: 'direct-card',
      assetId: 'valid-bytes',
      mimeType: 'audio/webm',
      size: 5,
    })
  );
  table('project_assets').set(
    'alias-key',
    createProjectAssetEntry({
      id: 'different-id',
      assetId: 'valid-bytes',
      mimeType: 'audio/webm',
      size: 5,
      originMediaId: 'stored-asset:valid',
    })
  );
  table('project_assets').set('malformed', { broken: true });

  const before = structuredClone(rows);
  const result = await boundAudioNames([
    'recording:rec-1',
    'sequence:clip-1',
    'project-asset:missing',
    'project-asset:direct-card',
    'project-asset:alias-key',
    'project-asset:malformed',
  ]);

  expect(result).toEqual([]);
  expect(harness.writes).not.toHaveBeenCalled();
  expect(rows).toEqual(before);
});

it('skips trashed, deleted, replaced, missing-ref, and non-audio origins while keeping valid bindings', async () => {
  seedStoredAudioBinding({
    bindingId: 'valid',
    mediaId: 'stored-asset:valid',
    assetId: 'valid-bytes',
    filename: 'Live track.webm',
  });

  const trashed = seedStoredAudioBinding({
    bindingId: 'trashed',
    mediaId: 'stored-asset:trashed',
    assetId: 'trashed-bytes',
    filename: 'Trashed.webm',
  });
  table('media_library').set(trashed.media.id, {
    ...trashed.media,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 2 },
  });

  const deleted = seedStoredAudioBinding({
    bindingId: 'deleted',
    mediaId: 'stored-asset:deleted',
    assetId: 'deleted-bytes',
    filename: 'Deleted.webm',
  });
  table('media_library').delete(deleted.media.id);

  const replaced = seedStoredAudioBinding({
    bindingId: 'replaced',
    mediaId: 'stored-asset:replaced',
    assetId: 'old-bytes',
    filename: 'Replaced.webm',
  });
  const replacementRef = makeRef('replacement-bytes');
  table('asset_refs').set(replacementRef.assetId, replacementRef);
  table('media_library').set(replaced.media.id, {
    ...replaced.media,
    source: { kind: 'stored-asset', assetId: replacementRef.assetId },
  });

  const missingRef = seedStoredAudioBinding({
    bindingId: 'missing-ref',
    mediaId: 'stored-asset:missing-ref',
    assetId: 'missing-ref-bytes',
    filename: 'MissingRef.webm',
  });
  table('asset_refs').delete(missingRef.ref.assetId);

  const nonAudio = seedStoredAudioBinding({
    bindingId: 'non-audio',
    mediaId: 'stored-asset:non-audio',
    assetId: 'video-bytes',
    filename: 'Video.webm',
    mimeType: 'video/webm',
  });
  table('media_library').set(nonAudio.media.id, {
    ...nonAudio.media,
    kind: 'video',
  });

  const before = structuredClone(rows);
  const result = await boundAudioNames([
    'project-asset:valid',
    'project-asset:trashed',
    'project-asset:deleted',
    'project-asset:replaced',
    'project-asset:missing-ref',
    'project-asset:non-audio',
  ]);

  expect(result).toEqual([['project-asset:valid', { filename: 'Live track.webm' }]]);
  expect(harness.writes).not.toHaveBeenCalled();
  expect(harness.transactionModes.every((mode) => mode === 'readonly')).toBe(true);
  expect(rows).toEqual(before);
});

it('skips a failing origin read without dropping other valid bindings or mutating storage', async () => {
  seedStoredAudioBinding({
    bindingId: 'failing',
    mediaId: 'stored-asset:failing',
    assetId: 'failing-bytes',
    filename: 'Failing.webm',
  });
  seedStoredAudioBinding({
    bindingId: 'ok',
    mediaId: 'stored-asset:ok',
    assetId: 'ok-bytes',
    filename: 'Ok track.webm',
  });
  harness.failReadFor = { store: 'media_library', key: 'stored-asset:failing' };

  const before = structuredClone(rows);
  const result = await boundAudioNames(['project-asset:failing', 'project-asset:ok']);

  expect(result).toEqual([['project-asset:ok', { filename: 'Ok track.webm' }]]);
  expect(harness.writes).not.toHaveBeenCalled();
  expect(harness.transactionModes.every((mode) => mode === 'readonly')).toBe(true);
  expect(rows).toEqual(before);
});
