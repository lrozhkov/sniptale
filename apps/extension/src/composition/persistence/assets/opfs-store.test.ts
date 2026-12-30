import { expect, it, vi } from 'vitest';
import {
  ASSET_ROOT_DIRECTORY_NAME,
  LEGACY_RECORDING_STAGING_DIRECTORY_NAME,
  countAssetStorageRoots,
  collectQuiescentWritingObjects,
  confirmAssetObjectFilePresent,
  createAssetObjectWriter,
  createSeekableAssetObjectWriter,
  deleteAssetObject,
  deleteReadyJournal,
  discardPreparedAsset,
  eraseAssetStorage,
  hasReadyJournalData,
  isAssetReadyProtected,
  isTargetedObjectFailure,
  listAssetObjectIds,
  listReadyJournals,
  listWritingAssetIds,
  prepareReadyJournalReplay,
  MissingAssetObjectError,
  readAssetFile,
  probeAssetObjectIds,
  releaseAssetReadyProtection,
  writeBlobToAsset,
  writeReadyJournal,
} from './opfs-store';
import {
  runWithDurableAssetLifecycleLock,
  runWithPersistenceMutationTransition,
  runWithPersistentDataErasureBarrier,
} from '../infrastructure/mutation-barrier';

import { createHarness, MemoryDirectoryHandle, MemoryFileHandle } from './opfs-store.test-support';

it('keeps a closed immutable object and changes writing protection to a ready journal', async () => {
  const harness = createHarness();
  const writer = await createAssetObjectWriter({ mimeType: 'video/webm' }, harness.options);
  const assetRoot = harness.root.entriesByName.get(ASSET_ROOT_DIRECTORY_NAME);
  expect(assetRoot).toBeInstanceOf(MemoryDirectoryHandle);
  const writing = (assetRoot as MemoryDirectoryHandle).entriesByName.get('writing');
  expect((writing as MemoryDirectoryHandle).entriesByName.has('asset-1')).toBe(true);
  await expect(listWritingAssetIds(harness.options)).resolves.toEqual(['asset-1']);
  await expect(listAssetObjectIds(harness.options)).resolves.toEqual(['asset-1']);

  await writer.append(new Blob(['first']));
  await writer.append(new Blob(['second']));
  const prepared = await writer.finalize();
  const journal = {
    assetRefs: [prepared.ref],
    createdAt: 1,
    domain: 'recording-assets',
    journalId: 'journal-1',
    payload: { entries: [] },
  };
  await writeReadyJournal(journal, harness.options);

  expect((writing as MemoryDirectoryHandle).entriesByName.has('asset-1')).toBe(false);
  await expect(listWritingAssetIds(harness.options)).resolves.toEqual([]);
  expect(isAssetReadyProtected('asset-1')).toBe(true);
  await expect(listReadyJournals(harness.options)).resolves.toEqual([journal]);
  const file = await readAssetFile(prepared.ref, 'recording.webm', harness.options);
  expect(file.name).toBe('recording.webm');
  expect(file.type).toBe('video/webm');
  await expect(file.text()).resolves.toBe('firstsecond');
  await deleteReadyJournal(journal.journalId, harness.options);
  await expect(listReadyJournals(harness.options)).resolves.toEqual([]);
  await expect(listAssetObjectIds(harness.options)).resolves.toEqual(['asset-1']);
  await expect(listWritingAssetIds(harness.options)).resolves.toEqual([]);
  await releaseAssetReadyProtection(['asset-1']);
  expect(isAssetReadyProtected('asset-1')).toBe(false);
});

it('aborts an active writer and removes both its marker and partial object', async () => {
  const harness = createHarness();
  const writer = await createAssetObjectWriter({ mimeType: 'video/webm' }, harness.options);
  await writer.append(new Blob(['partial']));

  await writer.abort();
  await writer.abort();

  const assetRoot = harness.root.entriesByName.get(
    ASSET_ROOT_DIRECTORY_NAME
  ) as MemoryDirectoryHandle;
  expect((assetRoot.entriesByName.get('writing') as MemoryDirectoryHandle).entriesByName.size).toBe(
    0
  );
  expect((assetRoot.entriesByName.get('objects') as MemoryDirectoryHandle).entriesByName.size).toBe(
    0
  );
});

it('supports a writer whose enclosing workflow already owns persistence admission', async () => {
  const harness = createHarness();
  let continueWorkflow!: () => void;
  let signalWorkflowAdmitted!: () => void;
  const workflowAdmitted = new Promise<void>((resolve) => {
    signalWorkflowAdmitted = resolve;
  });
  const workflowContinued = new Promise<void>((resolve) => {
    continueWorkflow = resolve;
  });
  const workflow = runWithPersistenceMutationTransition(async (transitionPermit) => {
    signalWorkflowAdmitted();
    await workflowContinued;
    const writer = await createAssetObjectWriter(
      { mimeType: 'video/webm' },
      { ...harness.options, persistenceTransitionPermit: transitionPermit }
    );
    await writer.abort();
  });
  await workflowAdmitted;
  const erase = vi.fn();
  const erasure = runWithPersistentDataErasureBarrier(erase);
  await Promise.resolve();
  expect(erase).not.toHaveBeenCalled();

  continueWorkflow();
  await workflow;
  await erasure;

  expect(erase).toHaveBeenCalledOnce();

  await expect(listWritingAssetIds(harness.options)).resolves.toEqual([]);
  await expect(listAssetObjectIds(harness.options)).resolves.toEqual([]);
});

it('releases persistence admission when the object writer lock cannot be acquired', async () => {
  const harness = createHarness();
  await expect(
    createAssetObjectWriter(
      { mimeType: 'video/webm' },
      {
        ...harness.options,
        requestExclusiveLock: async () => {
          throw new Error('writer lock failed');
        },
      }
    )
  ).rejects.toThrow('writer lock failed');

  await expect(runWithPersistentDataErasureBarrier(async () => undefined)).resolves.toBeUndefined();
});

it('releases writer and persistence admission when OPFS directory creation fails', async () => {
  const harness = createHarness();
  await expect(
    createAssetObjectWriter(
      { mimeType: 'video/webm' },
      {
        ...harness.options,
        getOriginRoot: async () => {
          throw new Error('OPFS root failed');
        },
      }
    )
  ).rejects.toMatchObject({
    errors: expect.arrayContaining([expect.objectContaining({ message: 'OPFS root failed' })]),
  });

  await expect(runWithPersistentDataErasureBarrier(async () => undefined)).resolves.toBeUndefined();
});

it('keeps persistence admission until concurrent directory creation attempts settle', async () => {
  const harness = createHarness();
  const assetRoot = new MemoryDirectoryHandle();
  harness.root.entriesByName.set(ASSET_ROOT_DIRECTORY_NAME, assetRoot);
  const getDirectoryHandle = assetRoot.getDirectoryHandle.bind(assetRoot);
  let releaseWritingDirectory: (() => void) | undefined;
  let writingDirectoryStartedResolve: (() => void) | undefined;
  const writingDirectoryStarted = new Promise<void>((resolve) => {
    writingDirectoryStartedResolve = resolve;
  });
  vi.spyOn(assetRoot, 'getDirectoryHandle').mockImplementation(async (name, options) => {
    if (name === 'objects') throw new Error('objects directory failed');
    if (name === 'writing') {
      writingDirectoryStartedResolve?.();
      await new Promise<void>((resolve) => {
        releaseWritingDirectory = resolve;
      });
    }
    return getDirectoryHandle(name, options);
  });

  const writerCreation = createAssetObjectWriter({ mimeType: 'video/webm' }, harness.options);
  let writerCreationSettled = false;
  void writerCreation.then(
    () => {
      writerCreationSettled = true;
    },
    () => {
      writerCreationSettled = true;
    }
  );
  await writingDirectoryStarted;
  const rootRemoval = vi.spyOn(harness.root, 'removeEntry');
  let erasureCompleted = false;
  const erasure = runWithPersistentDataErasureBarrier(async () => {
    await eraseAssetStorage(harness.options);
    erasureCompleted = true;
  });
  await Promise.resolve();
  expect(writerCreationSettled).toBe(false);
  expect(erasureCompleted).toBe(false);
  expect(rootRemoval).not.toHaveBeenCalled();

  releaseWritingDirectory?.();
  await expect(writerCreation).rejects.toThrow('Failed to create asset directories.');
  await erasure;

  expect(erasureCompleted).toBe(true);
  expect(rootRemoval).toHaveBeenCalledWith(ASSET_ROOT_DIRECTORY_NAME, { recursive: true });
  expect(harness.root.entriesByName.has(ASSET_ROOT_DIRECTORY_NAME)).toBe(false);
});

it('removes the marker and releases persistence admission when object creation fails', async () => {
  const harness = createHarness();
  const assetRoot = new MemoryDirectoryHandle();
  const objects = new MemoryDirectoryHandle();
  const writing = new MemoryDirectoryHandle();
  harness.root.entriesByName.set(ASSET_ROOT_DIRECTORY_NAME, assetRoot);
  assetRoot.entriesByName.set('objects', objects);
  assetRoot.entriesByName.set('writing', writing);
  vi.spyOn(objects, 'getFileHandle').mockRejectedValueOnce(new Error('object creation failed'));

  await expect(
    createAssetObjectWriter({ mimeType: 'video/webm' }, harness.options)
  ).rejects.toThrow('object creation failed');

  expect(writing.entriesByName.has('asset-1')).toBe(false);
  expect(objects.entriesByName.has('asset-1')).toBe(false);
  await expect(runWithPersistentDataErasureBarrier(async () => undefined)).resolves.toBeUndefined();
});

it('removes a created marker when its writable cannot be opened', async () => {
  const harness = createHarness();
  const assetRoot = new MemoryDirectoryHandle();
  const objects = new MemoryDirectoryHandle();
  const writing = new MemoryDirectoryHandle();
  writing.initializeCreatedFile = (marker) => {
    marker.createWritableEffect = async () => {
      throw new Error('marker writable failed');
    };
  };
  harness.root.entriesByName.set(ASSET_ROOT_DIRECTORY_NAME, assetRoot);
  assetRoot.entriesByName.set('objects', objects);
  assetRoot.entriesByName.set('writing', writing);

  await expect(
    createAssetObjectWriter({ mimeType: 'video/webm' }, harness.options)
  ).rejects.toThrow('marker writable failed');

  expect(writing.entriesByName.has('asset-1')).toBe(false);
  await expect(runWithPersistentDataErasureBarrier(async () => undefined)).resolves.toBeUndefined();
});

it('releases persistence admission when marker file creation fails', async () => {
  const harness = createHarness();
  const assetRoot = new MemoryDirectoryHandle();
  const objects = new MemoryDirectoryHandle();
  const writing = new MemoryDirectoryHandle();
  harness.root.entriesByName.set(ASSET_ROOT_DIRECTORY_NAME, assetRoot);
  assetRoot.entriesByName.set('objects', objects);
  assetRoot.entriesByName.set('writing', writing);
  vi.spyOn(writing, 'getFileHandle').mockRejectedValueOnce(new Error('marker creation failed'));
  const markerRemoval = vi.spyOn(writing, 'removeEntry');

  await expect(
    createAssetObjectWriter({ mimeType: 'video/webm' }, harness.options)
  ).rejects.toThrow('marker creation failed');
  expect(markerRemoval).toHaveBeenCalledWith('asset-1', { recursive: false });
  await expect(runWithPersistentDataErasureBarrier(async () => undefined)).resolves.toBeUndefined();
});

it.each([
  {
    configure(marker: MemoryFileHandle) {
      marker.writeEffect = async () => {
        throw new Error('marker write failed');
      };
    },
    failure: 'marker write failed',
  },
  {
    configure(marker: MemoryFileHandle) {
      marker.closeEffect = async () => {
        throw new Error('marker close failed');
      };
    },
    failure: 'marker close failed',
  },
])('removes a created marker when $failure', async ({ configure, failure }) => {
  const harness = createHarness();
  const assetRoot = new MemoryDirectoryHandle();
  const objects = new MemoryDirectoryHandle();
  const writing = new MemoryDirectoryHandle();
  writing.initializeCreatedFile = configure;
  harness.root.entriesByName.set(ASSET_ROOT_DIRECTORY_NAME, assetRoot);
  assetRoot.entriesByName.set('objects', objects);
  assetRoot.entriesByName.set('writing', writing);

  await expect(
    createAssetObjectWriter({ mimeType: 'video/webm' }, harness.options)
  ).rejects.toThrow(failure);

  expect(writing.entriesByName.has('asset-1')).toBe(false);
  await expect(runWithPersistentDataErasureBarrier(async () => undefined)).resolves.toBeUndefined();
});

it('surfaces marker cleanup failure without retaining persistence admission', async () => {
  const harness = createHarness();
  const assetRoot = new MemoryDirectoryHandle();
  const objects = new MemoryDirectoryHandle();
  const writing = new MemoryDirectoryHandle();
  writing.initializeCreatedFile = (marker) => {
    marker.writeEffect = async () => {
      throw new Error('marker write failed');
    };
    marker.abortEffect = async () => {
      throw new Error('marker abort failed');
    };
  };
  writing.removeEffect = async () => {
    throw new Error('marker removal failed');
  };
  harness.root.entriesByName.set(ASSET_ROOT_DIRECTORY_NAME, assetRoot);
  assetRoot.entriesByName.set('objects', objects);
  assetRoot.entriesByName.set('writing', writing);

  await expect(
    createAssetObjectWriter({ mimeType: 'video/webm' }, harness.options)
  ).rejects.toMatchObject({
    errors: expect.arrayContaining([
      expect.objectContaining({
        errors: expect.arrayContaining([
          expect.objectContaining({ message: 'marker write failed' }),
          expect.objectContaining({ message: 'marker abort failed' }),
          expect.objectContaining({ message: 'marker removal failed' }),
        ]),
        message: 'Failed to write and clean up OPFS marker: asset-1.',
      }),
      expect.objectContaining({ message: 'marker removal failed' }),
    ]),
  });
  await expect(runWithPersistentDataErasureBarrier(async () => undefined)).resolves.toBeUndefined();
});

it('surfaces Blob write and abort-cleanup failures together', async () => {
  const harness = createHarness();
  const assetRoot = new MemoryDirectoryHandle();
  const objects = new MemoryDirectoryHandle();
  const writing = new MemoryDirectoryHandle();
  const object = new MemoryFileHandle();
  object.writeEffect = async () => {
    throw new Error('object write failed');
  };
  object.abortEffect = async () => {
    throw new Error('writable abort failed');
  };
  harness.root.entriesByName.set(ASSET_ROOT_DIRECTORY_NAME, assetRoot);
  assetRoot.entriesByName.set('objects', objects);
  assetRoot.entriesByName.set('writing', writing);
  objects.entriesByName.set('asset-1', object);

  await expect(writeBlobToAsset(new Blob(['bytes']), harness.options)).rejects.toMatchObject({
    cause: expect.objectContaining({ message: 'object write failed' }),
    errors: expect.arrayContaining([
      expect.objectContaining({ message: 'object write failed' }),
      expect.objectContaining({ message: 'Failed to discard asset object: asset-1.' }),
    ]),
  });
});

it('settles an active writable abort before removing its object and marker', async () => {
  const harness = createHarness();
  const writer = await createAssetObjectWriter({ mimeType: 'video/webm' }, harness.options);
  const assetRoot = harness.root.entriesByName.get(
    ASSET_ROOT_DIRECTORY_NAME
  ) as MemoryDirectoryHandle;
  const objects = assetRoot.entriesByName.get('objects') as MemoryDirectoryHandle;
  const writing = assetRoot.entriesByName.get('writing') as MemoryDirectoryHandle;
  const object = objects.entriesByName.get('asset-1') as MemoryFileHandle;
  let releaseAbort: (() => void) | undefined;
  object.abortEffect = () =>
    new Promise<void>((resolve) => {
      releaseAbort = resolve;
    });

  const aborting = writer.abort();
  await Promise.resolve();

  expect(objects.entriesByName.has('asset-1')).toBe(true);
  expect(writing.entriesByName.has('asset-1')).toBe(true);
  releaseAbort?.();
  await aborting;
  expect(objects.entriesByName.has('asset-1')).toBe(false);
  expect(writing.entriesByName.has('asset-1')).toBe(false);
});

it('erases the durable asset root together with legacy recording staging', async () => {
  const harness = createHarness();
  await harness.root.getDirectoryHandle(ASSET_ROOT_DIRECTORY_NAME, { create: true });
  await harness.root.getDirectoryHandle(LEGACY_RECORDING_STAGING_DIRECTORY_NAME, { create: true });

  await expect(countAssetStorageRoots(harness.options)).resolves.toBe(2);
  await expect(eraseAssetStorage(harness.options)).resolves.toBe(2);
  await expect(countAssetStorageRoots(harness.options)).resolves.toBe(0);
  await expect(eraseAssetStorage(harness.options)).resolves.toBe(0);
});

it('reports absent storage as empty and fails closed when an object is missing', async () => {
  const harness = createHarness();

  await expect(listReadyJournals(harness.options)).resolves.toEqual([]);
  await expect(listAssetObjectIds(harness.options)).resolves.toEqual([]);
  await expect(listWritingAssetIds(harness.options)).resolves.toEqual([]);
  await expect(collectQuiescentWritingObjects(harness.options)).resolves.toBe(0);
  await expect(countAssetStorageRoots(harness.options)).resolves.toBe(0);
  await expect(deleteAssetObject('missing', harness.options)).resolves.toBeUndefined();
  await expect(discardPreparedAsset('missing', harness.options)).resolves.toBeUndefined();
  await expect(
    readAssetFile(
      {
        assetId: 'missing',
        createdAt: 1,
        location: { kind: 'opfs', objectKey: 'objects/missing' },
        mimeType: 'video/webm',
        sha256: null,
        size: 1,
      },
      'missing.webm',
      harness.options
    )
  ).rejects.toBeInstanceOf(MissingAssetObjectError);
});

it('fails closed when OPFS directory enumeration is unavailable', async () => {
  const harness = createHarness();
  const assetRoot = new MemoryDirectoryHandle();
  const objects = new MemoryDirectoryHandle();
  const writing = new MemoryDirectoryHandle();
  harness.root.entriesByName.set(ASSET_ROOT_DIRECTORY_NAME, assetRoot);
  assetRoot.entriesByName.set('objects', objects);
  assetRoot.entriesByName.set('writing', writing);
  Reflect.set(objects, 'entries', undefined);
  Reflect.set(writing, 'entries', undefined);

  await expect(listAssetObjectIds(harness.options)).rejects.toThrow('enumeration');
  await expect(listWritingAssetIds(harness.options)).rejects.toThrow('enumeration');
});

it('checks only selected asset handles and distinguishes absent and unavailable objects', async () => {
  const harness = createHarness();
  const assetRoot = new MemoryDirectoryHandle();
  const objects = new MemoryDirectoryHandle();
  harness.root.entriesByName.set(ASSET_ROOT_DIRECTORY_NAME, assetRoot);
  assetRoot.entriesByName.set('objects', objects);
  await objects.getFileHandle('wanted', { create: true });
  await objects.getFileHandle('unrelated', { create: true });
  const enumerate = vi.spyOn(objects, 'entries');
  const lookup = vi.spyOn(objects, 'getFileHandle');

  await expect(
    probeAssetObjectIds(['missing', 'wanted', 'wanted'], harness.options)
  ).resolves.toEqual({ present: ['wanted'], unavailable: [], refusals: {} });
  expect(lookup.mock.calls).toEqual([['missing'], ['wanted']]);
  expect(enumerate).not.toHaveBeenCalled();

  const nestedDir = new MemoryDirectoryHandle();
  const sentinelHandle = await nestedDir.getFileHandle('sentinel.txt', { create: true });
  const sentinelWriter = await sentinelHandle.createWritable();
  await sentinelWriter.write('keep-me');
  await sentinelWriter.close();
  objects.entriesByName.set('directory', nestedDir);

  lookup
    .mockRejectedValueOnce(new DOMException('refused', 'NotAllowedError'))
    .mockRejectedValueOnce(new DOMException('not a file', 'TypeMismatchError'))
    .mockRejectedValueOnce(new DOMException('transient abort', 'AbortError'))
    .mockRejectedValueOnce(new Error('unclassified failure'));
  await expect(
    probeAssetObjectIds(['denied', 'directory', 'aborted', 'unknown', 'wanted'], harness.options)
  ).resolves.toEqual({
    present: ['wanted'],
    unavailable: ['denied', 'directory', 'aborted', 'unknown'],
    refusals: {
      denied: 'access-denied',
      directory: 'invalid-target',
    },
  });
  expect(objects.entriesByName.get('directory')).toBe(nestedDir);
  await expect(
    (await (await nestedDir.getFileHandle('sentinel.txt')).getFile()).text()
  ).resolves.toBe('keep-me');
});

it('streams a Blob into an object and can discard the finalized unpublished object', async () => {
  const harness = createHarness();
  const prepared = await writeBlobToAsset(
    new Blob(['video'], { type: 'video/webm' }),
    harness.options
  );
  const file = await readAssetFile(prepared.ref, 'video.webm', harness.options);
  await expect(file.text()).resolves.toBe('video');

  await discardPreparedAsset(prepared.ref.assetId, harness.options);

  await expect(readAssetFile(prepared.ref, 'video.webm', harness.options)).rejects.toThrow(
    'missing'
  );
});

it('keeps erasure behind an unpublished OPFS object until the object is discarded', async () => {
  const harness = createHarness();
  const prepared = await writeBlobToAsset(new Blob(['video']), harness.options);
  const erase = vi.fn(async () => undefined);

  const erasure = runWithPersistentDataErasureBarrier(erase);
  await Promise.resolve();
  expect(erase).not.toHaveBeenCalled();

  await discardPreparedAsset(prepared.ref.assetId, harness.options);
  await erasure;
  expect(erase).toHaveBeenCalledOnce();
});

it('removes writer protection even when prepared object deletion fails', async () => {
  const harness = createHarness();
  const prepared = await writeBlobToAsset(new Blob(['video']), harness.options);
  const assetRoot = harness.root.entriesByName.get(
    ASSET_ROOT_DIRECTORY_NAME
  ) as MemoryDirectoryHandle;
  const objects = assetRoot.entriesByName.get('objects') as MemoryDirectoryHandle;
  const writing = assetRoot.entriesByName.get('writing') as MemoryDirectoryHandle;
  const removeObject = objects.removeEntry.bind(objects);
  objects.removeEntry = async () => {
    throw new Error('transient object delete failure');
  };

  await expect(discardPreparedAsset(prepared.ref.assetId, harness.options)).rejects.toThrow(
    'Unable to discard prepared asset'
  );

  expect(writing.entriesByName.has(prepared.ref.assetId)).toBe(false);
  expect(objects.entriesByName.has(prepared.ref.assetId)).toBe(true);
  objects.removeEntry = removeObject;
  await expect(
    discardPreparedAsset(prepared.ref.assetId, harness.options)
  ).resolves.toBeUndefined();
});

it('removes an available writing marker when the objects directory lookup fails', async () => {
  const harness = createHarness();
  const prepared = await writeBlobToAsset(new Blob(['video']), harness.options);
  const assetRoot = harness.root.entriesByName.get(
    ASSET_ROOT_DIRECTORY_NAME
  ) as MemoryDirectoryHandle;
  const writing = assetRoot.entriesByName.get('writing') as MemoryDirectoryHandle;
  const getDirectory = assetRoot.getDirectoryHandle.bind(assetRoot);
  assetRoot.getDirectoryHandle = async (name, options) => {
    if (name === 'objects') throw new Error('transient objects lookup failure');
    return getDirectory(name, options);
  };

  await expect(discardPreparedAsset(prepared.ref.assetId, harness.options)).rejects.toThrow(
    'Unable to discard prepared asset'
  );

  expect(writing.entriesByName.has(prepared.ref.assetId)).toBe(false);
  assetRoot.getDirectoryHandle = getDirectory;
  await expect(
    discardPreparedAsset(prepared.ref.assetId, harness.options)
  ).resolves.toBeUndefined();
});

it('uses an explicit asset id and the binary MIME fallback', async () => {
  const harness = createHarness();
  const prepared = await writeBlobToAsset(new Blob(['binary']), {
    ...harness.options,
    assetId: 'explicit-asset',
  });

  expect(prepared.ref).toMatchObject({
    assetId: 'explicit-asset',
    mimeType: 'application/octet-stream',
  });
  await discardPreparedAsset(prepared.ref.assetId, harness.options);
});

it('blocks document retirement for unrecognized ready data until the file is removed', async () => {
  const harness = createHarness();
  const probe = () =>
    runWithDurableAssetLifecycleLock((permit) => hasReadyJournalData(permit, harness.options));
  expect(await probe()).toBe(false);
  const root = await harness.root.getDirectoryHandle(ASSET_ROOT_DIRECTORY_NAME, { create: true });
  const ready = await root.getDirectoryHandle('ready', { create: true });
  const file = await ready.getFileHandle('future', { create: true });
  expect(await probe()).toBe(false);
  const writable = await file.createWritable();
  await writable.write(
    JSON.stringify({ version: 999, payload: { font: 'face-file-' + 'a'.repeat(64) } })
  );
  await writable.close();
  expect(await listReadyJournals(harness.options)).toEqual([]);
  expect(await probe()).toBe(true);
  await ready.removeEntry('future');
  expect(await probe()).toBe(false);
});

it('ignores non-journal entries and malformed journal payloads', async () => {
  const harness = createHarness();
  await writeReadyJournal(
    {
      assetRefs: [],
      createdAt: 1,
      domain: 'recording-assets',
      journalId: 'empty',
      payload: {},
    },
    harness.options
  );
  const assetRoot = harness.root.entriesByName.get(
    ASSET_ROOT_DIRECTORY_NAME
  ) as MemoryDirectoryHandle;
  const ready = assetRoot.entriesByName.get('ready') as MemoryDirectoryHandle;
  await ready.getDirectoryHandle('nested', { create: true });
  const malformed = (await ready.getFileHandle('malformed', {
    create: true,
  })) as unknown as MemoryFileHandle;
  const writable = await malformed.createWritable();
  await writable.write('{}');
  await writable.close();

  await expect(listReadyJournals(harness.options)).resolves.toEqual([
    expect.objectContaining({ journalId: 'empty' }),
  ]);
});

it('rejects invalid MIME metadata and size mismatches', async () => {
  const harness = createHarness();
  await expect(createAssetObjectWriter({ mimeType: ' ' }, harness.options)).rejects.toThrow(
    'MIME type'
  );
  const prepared = await writeBlobToAsset(new Blob(['x']), {
    ...harness.options,
    mimeType: 'application/octet-stream',
  });
  await expect(
    readAssetFile({ ...prepared.ref, size: 2 }, 'bad.bin', harness.options)
  ).rejects.toThrow('size mismatch');
  await discardPreparedAsset(prepared.ref.assetId, harness.options);
});

it('collects only writing objects whose cross-context writer lock is free', async () => {
  const harness = createHarness();
  const writer = await createAssetObjectWriter({ mimeType: 'video/webm' }, harness.options);
  await writer.append(new Blob(['active']));

  await expect(
    collectQuiescentWritingObjects({
      ...harness.options,
      requestExclusiveLock: async (_name, options, callback) =>
        callback(options.ifAvailable ? false : true),
    })
  ).resolves.toBe(0);
  await writer.abort();

  const assetRoot = harness.root.entriesByName.get(
    ASSET_ROOT_DIRECTORY_NAME
  ) as MemoryDirectoryHandle;
  await (assetRoot.entriesByName.get('writing') as MemoryDirectoryHandle).getFileHandle('stale', {
    create: true,
  });
  await (assetRoot.entriesByName.get('objects') as MemoryDirectoryHandle).getFileHandle('stale', {
    create: true,
  });
  await expect(
    collectQuiescentWritingObjects({
      ...harness.options,
      requestExclusiveLock: async (_name, _options, callback) => callback(true),
    })
  ).resolves.toBe(1);
});

it('finalizes positioned header rewrites and keeps append at the maximum extent', async () => {
  const harness = createHarness();
  const writer = await createSeekableAssetObjectWriter({ mimeType: 'video/webm' }, harness.options);
  await writer.writeAt(0, new Blob(['0000body']));
  await writer.writeAt(0, new Blob(['HEAD']));
  await writer.append(new Blob(['tail']));
  const prepared = await writer.finalize();
  expect(prepared.ref.size).toBe(12);
  const file = await readAssetFile(prepared.ref, 'test.webm', harness.options);
  expect(await file.text()).toBe('HEADbodytail');
  await expect(writer.writeAt(0, new Blob(['x']))).rejects.toThrow('finalized');
  await discardPreparedAsset(prepared.ref.assetId, harness.options);
});

it('rejects invalid write positions and aborts the same protected staging object', async () => {
  const harness = createHarness();
  const writer = await createSeekableAssetObjectWriter({ mimeType: 'video/webm' }, harness.options);
  for (const position of [-1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER])
    await expect(writer.writeAt(position, new Blob(['xx']))).rejects.toThrow('position');
  await writer.writeAt(4, new Blob(['body']));
  await writer.abort();
  expect(await listAssetObjectIds(harness.options)).toEqual([]);
  expect(await listWritingAssetIds(harness.options)).toEqual([]);
});

it('enumerates committed journals while a zero-byte handle awaits stream close', async () => {
  const harness = createHarness();
  const committed = {
    assetRefs: [],
    createdAt: 1,
    domain: 'recording-assets',
    journalId: 'committed',
    payload: {},
  };
  await writeReadyJournal(committed, harness.options);
  const assetRoot = harness.root.entriesByName.get(
    ASSET_ROOT_DIRECTORY_NAME
  ) as MemoryDirectoryHandle;
  const ready = assetRoot.entriesByName.get('ready') as MemoryDirectoryHandle;
  const handle = await ready.getFileHandle('pending', { create: true });
  const stream = await handle.createWritable();
  const pending = { ...committed, createdAt: 2, journalId: 'pending' };
  await stream.write(JSON.stringify(pending));
  expect((await handle.getFile()).size).toBe(0);
  await expect(listReadyJournals(harness.options)).resolves.toEqual([committed]);
  expect(ready.entriesByName.has('pending')).toBe(true);
  await stream.close();
  await expect(listReadyJournals(harness.options)).resolves.toEqual([committed, pending]);
});

it('refuses a ready file that declares another journal identity', async () => {
  const harness = createHarness();
  const journal = {
    assetRefs: [],
    createdAt: 2,
    domain: 'project-assets',
    journalId: 'project-journal',
    payload: {},
  };
  await writeReadyJournal(journal, harness.options);
  const assetRoot = await harness.root.getDirectoryHandle(ASSET_ROOT_DIRECTORY_NAME);
  const ready = await assetRoot.getDirectoryHandle('ready');
  const mismatched = await ready.getFileHandle('recording-journal', { create: true });
  const stream = await mismatched.createWritable();
  await stream.write(JSON.stringify({ ...journal, domain: 'recording-assets', createdAt: 1 }));
  await stream.close();

  await expect(listReadyJournals(harness.options)).rejects.toThrow(
    'Invalid ready journal binding.'
  );
  await expect(ready.getFileHandle('project-journal')).resolves.toBeDefined();
  await expect(ready.getFileHandle('recording-journal')).resolves.toBeDefined();
});

it('retires malformed ready files for replay and keeps their strict evidence until exact replacement', async () => {
  const harness = createHarness();
  const journal = {
    assetRefs: [],
    createdAt: 1,
    domain: 'scenario-assets',
    journalId: 'healthy',
    payload: {},
  };
  await writeReadyJournal(journal, harness.options);
  const root = harness.root.entriesByName.get(ASSET_ROOT_DIRECTORY_NAME) as MemoryDirectoryHandle;
  const ready = root.entriesByName.get('ready') as MemoryDirectoryHandle;
  await ready.getFileHandle('uncommitted', { create: true });
  for (const [name, value] of [
    ['corrupt', '{'],
    ['misbound', JSON.stringify(journal)],
  ] as const) {
    const handle = await ready.getFileHandle(name, { create: true });
    const stream = await handle.createWritable();
    await stream.write(value);
    await stream.close();
  }
  const scan = () =>
    runWithDurableAssetLifecycleLock((permit) =>
      prepareReadyJournalReplay(permit, harness.options)
    );

  await expect(scan()).resolves.toEqual([journal]);
  const corrupt = ready.entriesByName.get('corrupt') as MemoryFileHandle;
  const misbound = ready.entriesByName.get('misbound') as MemoryFileHandle;
  const readCorrupt = vi.spyOn(corrupt, 'getFile');
  const readMisbound = vi.spyOn(misbound, 'getFile');
  await expect(scan()).resolves.toEqual([journal]);
  expect(readCorrupt).not.toHaveBeenCalled();
  expect(readMisbound).not.toHaveBeenCalled();
  await expect(listReadyJournals(harness.options)).rejects.toThrow(SyntaxError);

  const replacement = { ...journal, createdAt: 2, journalId: 'corrupt' };
  const refusal = new DOMException('refused', 'QuotaExceededError');
  const writeReplacement = () =>
    runWithDurableAssetLifecycleLock(() => writeReadyJournal(replacement, harness.options));
  vi.spyOn(corrupt, 'createWritable').mockRejectedValueOnce(refusal).mockRejectedValueOnce(refusal);
  await expect(writeReplacement()).rejects.toBe(refusal);
  await expect(writeReplacement()).rejects.toBe(refusal);
  await expect((await (await ready.getFileHandle('corrupt')).getFile()).text()).resolves.toBe('{');
  await expect(listReadyJournals(harness.options)).rejects.toThrow(SyntaxError);
  await expect(scan()).resolves.toEqual([journal]);
  await writeReplacement();
  await expect(scan()).resolves.toEqual([journal, replacement]);
});

it('propagates a ready file I/O failure and retries it without a retirement marker', async () => {
  const harness = createHarness();
  const journal = {
    assetRefs: [],
    createdAt: 1,
    domain: 'scenario-assets',
    journalId: 'healthy',
    payload: {},
  };
  await writeReadyJournal(journal, harness.options);
  const root = harness.root.entriesByName.get(ASSET_ROOT_DIRECTORY_NAME) as MemoryDirectoryHandle;
  const ready = root.entriesByName.get('ready') as MemoryDirectoryHandle;
  const body = ready.entriesByName.get(journal.journalId) as MemoryFileHandle;
  vi.spyOn(body, 'getFile').mockRejectedValueOnce(
    new DOMException('unavailable', 'NotReadableError')
  );
  const scan = () =>
    runWithDurableAssetLifecycleLock((permit) =>
      prepareReadyJournalReplay(permit, harness.options)
    );

  await expect(scan()).rejects.toMatchObject({ name: 'NotReadableError' });
  expect(root.entriesByName.has('retired-ready-replay')).toBe(false);
  await expect(scan()).resolves.toEqual([journal]);
});

it('retries retirement when marker creation is refused and preserves the original bytes', async () => {
  const harness = createHarness();
  const root = await harness.root.getDirectoryHandle(ASSET_ROOT_DIRECTORY_NAME, { create: true });
  const ready = await root.getDirectoryHandle('ready', { create: true });
  const corrupt = await ready.getFileHandle('malformed-id', { create: true });
  const stream = await corrupt.createWritable();
  await stream.write('{');
  await stream.close();
  const retired = await root.getDirectoryHandle('retired-ready-replay', { create: true });
  vi.spyOn(retired, 'getFileHandle').mockRejectedValueOnce(
    new DOMException('refused', 'QuotaExceededError')
  );
  const scan = () =>
    runWithDurableAssetLifecycleLock((permit) =>
      prepareReadyJournalReplay(permit, harness.options)
    );

  await expect(scan()).rejects.toMatchObject({ name: 'QuotaExceededError' });
  await expect(scan()).resolves.toEqual([]);
  await expect((await corrupt.getFile()).text()).resolves.toBe('{');
  await expect(retired.getFileHandle('malformed-id')).resolves.toBeDefined();
});

it.each(['{', ' '])(
  'retains objects when nonempty journal JSON is corrupt: %j',
  async (contents) => {
    const harness = createHarness();
    const prepared = await writeBlobToAsset(new Blob(['protected']), harness.options);
    const assetRoot = harness.root.entriesByName.get(
      ASSET_ROOT_DIRECTORY_NAME
    ) as MemoryDirectoryHandle;
    const ready = await assetRoot.getDirectoryHandle('ready', { create: true });
    const handle = await ready.getFileHandle('corrupt', { create: true });
    const stream = await handle.createWritable();
    await stream.write(contents);
    await stream.close();
    await expect(listReadyJournals(harness.options)).rejects.toThrow(SyntaxError);
    await expect(collectQuiescentWritingObjects(harness.options)).rejects.toThrow(SyntaxError);
    await expect(listAssetObjectIds(harness.options)).resolves.toContain(prepared.ref.assetId);
    await expect(listWritingAssetIds(harness.options)).resolves.toContain(prepared.ref.assetId);
    await discardPreparedAsset(prepared.ref.assetId, harness.options);
  }
);

it('keeps an original published after writing enumeration but before cleanup lock admission', async () => {
  const harness = createHarness();
  const prepared = await writeBlobToAsset(new Blob(['committed-original']), {
    ...harness.options,
    mimeType: 'application/octet-stream',
  });
  const journal = {
    assetRefs: [prepared.ref],
    createdAt: 1,
    domain: 'project-assets',
    journalId: 'finished-after-enumeration',
    payload: {},
  };
  const removed = await collectQuiescentWritingObjects({
    ...harness.options,
    requestExclusiveLock: async (_name, _options, callback) => {
      // Enumeration has yielded the old marker; publication completes before cleanup gets the lock.
      await writeReadyJournal(journal, harness.options);
      await deleteReadyJournal(journal.journalId, harness.options);
      await releaseAssetReadyProtection([prepared.ref.assetId]);
      return callback(true);
    },
  });
  expect(removed).toBe(0);
  expect(await (await readAssetFile(prepared.ref, 'original.bin', harness.options)).text()).toBe(
    'committed-original'
  );
});
it('keeps a claimed original when publication could not remove its writing marker', async () => {
  const harness = createHarness();
  const prepared = await writeBlobToAsset(new Blob(['retained-original']), {
    ...harness.options,
    mimeType: 'application/octet-stream',
  });
  const root = harness.root.entriesByName.get(ASSET_ROOT_DIRECTORY_NAME) as MemoryDirectoryHandle;
  const writing = root.entriesByName.get('writing') as MemoryDirectoryHandle;
  vi.spyOn(writing, 'removeEntry').mockRejectedValueOnce(
    new DOMException('Marker unlink refused', 'NoModificationAllowedError')
  );
  const journal = {
    assetRefs: [prepared.ref],
    createdAt: 1,
    domain: 'project-assets',
    journalId: 'retained-marker',
    payload: {},
  };
  await writeReadyJournal(journal, harness.options);
  await deleteReadyJournal(journal.journalId, harness.options);
  await releaseAssetReadyProtection([prepared.ref.assetId]);
  const order: string[] = [];
  const claimed = vi.fn(async (id: string) => {
    order.push('claim');
    return id === prepared.ref.assetId;
  });
  const removed = await collectQuiescentWritingObjects(
    {
      ...harness.options,
      requestExclusiveLock: async (_name, _options, callback) => {
        order.push('lock');
        return callback(true);
      },
    },
    claimed
  );
  expect(removed).toBe(0);
  expect(order).toEqual(['lock', 'claim']);
  expect(await (await readAssetFile(prepared.ref, 'original.bin', harness.options)).text()).toBe(
    'retained-original'
  );
});

it('preserves abandoned bytes when the current writing marker cannot be checked', async () => {
  const harness = createHarness();
  const prepared = await writeBlobToAsset(new Blob(['uncertain']), {
    ...harness.options,
    mimeType: 'application/octet-stream',
  });
  const root = harness.root.entriesByName.get(ASSET_ROOT_DIRECTORY_NAME) as MemoryDirectoryHandle;
  const writing = root.entriesByName.get('writing') as MemoryDirectoryHandle;
  vi.spyOn(writing, 'getFileHandle').mockRejectedValueOnce(
    new DOMException('Marker read refused', 'NotAllowedError')
  );
  await expect(collectQuiescentWritingObjects(harness.options)).rejects.toMatchObject({
    name: 'NotAllowedError',
  });
  expect(await (await readAssetFile(prepared.ref, 'original.bin', harness.options)).text()).toBe(
    'uncertain'
  );
  await discardPreparedAsset(prepared.ref.assetId, harness.options);
});

it('marks only targeted OPFS lookup and remove failures and preserves original errors', async () => {
  const harness = createHarness();
  const root = await harness.root.getDirectoryHandle(ASSET_ROOT_DIRECTORY_NAME, { create: true });
  const objects = await root.getDirectoryHandle('objects', { create: true });
  await objects.getDirectoryHandle('empty-dir', { create: true });
  const file = await objects.getFileHandle('regular-file', { create: true });
  const stream = await file.createWritable();
  await stream.write('data');
  await stream.close();
  const originalGetFileHandle = objects.getFileHandle.bind(objects);
  vi.spyOn(objects, 'getFileHandle').mockImplementation(async (name, options) => {
    const existing = (objects as unknown as MemoryDirectoryHandle).entriesByName.get(name);
    if (existing?.kind === 'directory')
      throw new DOMException('Type mismatch', 'TypeMismatchError');
    return originalGetFileHandle(name, options);
  });

  // confirmAssetObjectFilePresent distinguishes file, absence, and empty-directory TypeMismatchError.
  await expect(confirmAssetObjectFilePresent('regular-file', harness.options)).resolves.toBe(true);
  await expect(confirmAssetObjectFilePresent('missing-file', harness.options)).resolves.toBe(false);
  let mismatchError: unknown;
  try {
    await confirmAssetObjectFilePresent('empty-dir', harness.options);
  } catch (error) {
    mismatchError = error;
  }
  expect(mismatchError).toMatchObject({ name: 'TypeMismatchError' });
  expect(isTargetedObjectFailure(mismatchError)).toBe(true);

  // Shared origin/root/objects directory failures are NOT marked as targeted object refusals,
  // and the original error instance is preserved untouched for strict consumers.
  const originError = new DOMException('Origin denied', 'NotAllowedError');
  let caughtOriginError: unknown;
  try {
    await deleteAssetObject('regular-file', {
      ...harness.options,
      getOriginRoot: async () => {
        throw originError;
      },
    });
  } catch (error) {
    caughtOriginError = error;
  }
  expect(caughtOriginError).toBe(originError);
  expect(isTargetedObjectFailure(caughtOriginError)).toBe(false);

  const objectsDirError = new DOMException('Objects dir denied', 'SecurityError');
  vi.spyOn(root, 'getDirectoryHandle').mockRejectedValueOnce(objectsDirError);
  let caughtObjectsDirError: unknown;
  try {
    await deleteAssetObject('regular-file', harness.options);
  } catch (error) {
    caughtObjectsDirError = error;
  }
  expect(caughtObjectsDirError).toBe(objectsDirError);
  expect(isTargetedObjectFailure(caughtObjectsDirError)).toBe(false);

  // Targeted removeEntry failure IS marked as a targeted object refusal and preserves original error.
  const removeError = new DOMException('Entry denied', 'NotAllowedError');
  vi.spyOn(objects, 'removeEntry').mockRejectedValueOnce(removeError);
  let caughtRemoveError: unknown;
  try {
    await deleteAssetObject('regular-file', harness.options);
  } catch (error) {
    caughtRemoveError = error;
  }
  expect(caughtRemoveError).toBe(removeError);
  expect(isTargetedObjectFailure(caughtRemoveError)).toBe(true);
});
