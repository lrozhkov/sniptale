import { beforeEach, expect, it, vi } from 'vitest';

const {
  cancelPutMock,
  cancelCompleteMock,
  deleteReadyJournalMock,
  initDBMock,
  listReadyJournalsMock,
  readPublicationClaimsMock,
  releaseTransitionsMock,
  writeReadyJournalMock,
} = vi.hoisted(() => ({
  cancelPutMock: vi.fn(),
  cancelCompleteMock: vi.fn(),
  deleteReadyJournalMock: vi.fn(),
  initDBMock: vi.fn(async () => undefined),
  listReadyJournalsMock: vi.fn(),
  readPublicationClaimsMock: vi.fn(),
  releaseTransitionsMock: vi.fn(),
  writeReadyJournalMock: vi.fn(),
}));

vi.mock('../infrastructure/indexed-db/mutation', () => ({
  runWithIndexedDbMutation: async (callback: (db: unknown) => Promise<unknown>) =>
    callback({ put: cancelPutMock }),
}));
vi.mock('./operations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./operations')>()),
  completePhysicalDeleteOperation: cancelCompleteMock,
}));
vi.mock('./opfs-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./opfs-store')>()),
  deleteReadyJournal: deleteReadyJournalMock,
  listReadyJournals: listReadyJournalsMock,
  prepareReadyJournalReplay: listReadyJournalsMock,
  readAssetReadyPublicationClaims: readPublicationClaimsMock,
  releaseAssetPublicationTransitions: releaseTransitionsMock,
  writeReadyJournal: writeReadyJournalMock,
}));

vi.mock('../infrastructure/indexed-db/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: initDBMock,
}));

import {
  cancelAssetPublication,
  createAssetPublicationJournal,
  publishReadyJournalWithRetry,
  SupersededAssetPublicationError,
  UnresolvedAssetPublicationError,
} from './publication';
import { recoverStandaloneAssetPublications, recoverSelectedAssetPublications } from './recovery';
import type { AssetReadyJournal, AssetPublicationAdapter } from './contracts';
import {
  isActivePersistenceMutationTransitionPermit,
  runWithPersistenceMutationTransition,
  runWithPersistenceMutationTransitionRecovery,
  runWithPersistentDataErasureBarrier,
} from '../infrastructure/mutation-barrier';

const ref = {
  assetId: 'asset-1',
  createdAt: 1,
  location: { kind: 'opfs' as const, objectKey: 'objects/asset-1' },
  mimeType: 'video/webm',
  sha256: null,
  size: 5,
};

function createJournal(overrides: Partial<AssetReadyJournal> = {}): AssetReadyJournal {
  return {
    assetRefs: [ref],
    createdAt: 1,
    domain: 'recording-assets',
    journalId: 'journal-1',
    payload: {},
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  deleteReadyJournalMock.mockResolvedValue(undefined);
  releaseTransitionsMock.mockResolvedValue(undefined);
  writeReadyJournalMock.mockResolvedValue(undefined);
});

it('rejects journal creation when secure IDs are unavailable', async () => {
  const originalCrypto = globalThis.crypto;
  vi.stubGlobal('crypto', { ...originalCrypto, randomUUID: undefined });

  await expect(
    createAssetPublicationJournal({
      assetRefs: [ref],
      domain: 'recording-assets',
      payload: {},
    })
  ).rejects.toThrow('Secure journal IDs are unavailable.');
  expect(writeReadyJournalMock).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it('recognizes transition permits only during their admitted lifetime', async () => {
  let expiredPermit: unknown;
  expect(isActivePersistenceMutationTransitionPermit(null)).toBe(false);
  expect(isActivePersistenceMutationTransitionPermit('permit')).toBe(false);

  await runWithPersistenceMutationTransition((permit) => {
    expiredPermit = permit;
    expect(isActivePersistenceMutationTransitionPermit(permit)).toBe(true);
  });

  expect(isActivePersistenceMutationTransitionPermit(expiredPermit)).toBe(false);
});

it('persists ready before publication and removes it only after a successful retry', async () => {
  const journal = await createAssetPublicationJournal({
    assetRefs: [ref],
    domain: 'recording-assets',
    payload: { recordingId: 'recording-1' },
  });
  const publish = vi
    .fn()
    .mockRejectedValueOnce(new Error('transaction failed'))
    .mockResolvedValueOnce(undefined);

  await publishReadyJournalWithRetry(journal, publish);

  expect(writeReadyJournalMock).toHaveBeenCalledWith(journal);
  expect(publish).toHaveBeenCalledTimes(2);
  expect(deleteReadyJournalMock).toHaveBeenCalledWith(journal.journalId);
  expect(releaseTransitionsMock).toHaveBeenCalledWith(['asset-1']);
});

it('binds workflow publications to their durable operation', async () => {
  const journal = await createAssetPublicationJournal({
    assetRefs: [ref],
    domain: 'recording-assets',
    operationId: 'restore-1',
    payload: {},
  });

  expect(journal.operationId).toBe('restore-1');
  expect(writeReadyJournalMock).toHaveBeenCalledWith(journal);
});

it('keeps ready durable after bounded immediate retries are exhausted', async () => {
  const journal = createJournal();
  const publish = vi.fn().mockRejectedValue(new Error('transaction failed'));

  await expect(publishReadyJournalWithRetry(journal, publish)).rejects.toThrow(
    'transaction failed'
  );

  expect(publish).toHaveBeenCalledTimes(3);
  expect(deleteReadyJournalMock).not.toHaveBeenCalled();
  expect(releaseTransitionsMock).toHaveBeenCalledWith(['asset-1']);
});

it('releases staged publication transitions when database admission rejects', async () => {
  const journal = createJournal();
  const admissionError = new Error('IndexedDB admission blocked');
  initDBMock.mockRejectedValueOnce(admissionError);
  const publish = vi.fn();

  await expect(publishReadyJournalWithRetry(journal, publish)).rejects.toBe(admissionError);

  expect(publish).not.toHaveBeenCalled();
  expect(releaseTransitionsMock).toHaveBeenCalledWith(['asset-1']);
});

it('combines admission rejection with a transition-release failure', async () => {
  const journal = createJournal();
  const admissionError = new Error('IndexedDB admission blocked');
  const releaseError = new Error('transition release failed');
  initDBMock.mockRejectedValueOnce(admissionError);
  releaseTransitionsMock.mockRejectedValueOnce(releaseError);
  const publish = vi.fn();

  await expect(publishReadyJournalWithRetry(journal, publish)).rejects.toMatchObject({
    cause: admissionError,
    errors: [admissionError, releaseError],
    message: 'Asset publication failed and persistence admission could not be released.',
  });
  expect(publish).not.toHaveBeenCalled();
});

it('surfaces both publication and transition-release failures', async () => {
  const journal = createJournal();
  const publicationError = new Error('transaction failed');
  const releaseError = new Error('transition release failed');
  const publish = vi.fn().mockRejectedValue(publicationError);
  releaseTransitionsMock.mockRejectedValueOnce(releaseError);

  await expect(publishReadyJournalWithRetry(journal, publish)).rejects.toMatchObject({
    cause: publicationError,
    errors: [publicationError, releaseError],
    message: 'Asset publication failed and persistence admission could not be released.',
  });
});

it('surfaces a transition-release failure after a successful publication', async () => {
  const journal = createJournal();
  const releaseError = new Error('transition release failed');
  const publish = vi.fn().mockResolvedValue(undefined);
  releaseTransitionsMock.mockRejectedValueOnce(releaseError);

  await expect(publishReadyJournalWithRetry(journal, publish)).rejects.toBe(releaseError);
  expect(publish).toHaveBeenCalledOnce();
  expect(deleteReadyJournalMock).toHaveBeenCalledWith(journal.journalId);
});

it('keeps a successful publication successful when ready cleanup must be replayed', async () => {
  const journal = createJournal();
  const publish = vi.fn().mockResolvedValue(undefined);
  deleteReadyJournalMock.mockRejectedValue(new Error('OPFS cleanup failed'));

  await expect(publishReadyJournalWithRetry(journal, publish)).resolves.toBeUndefined();

  expect(publish).toHaveBeenCalledOnce();
  expect(deleteReadyJournalMock).toHaveBeenCalledWith(journal.journalId);

  deleteReadyJournalMock.mockResolvedValue(undefined);
  listReadyJournalsMock.mockResolvedValue([journal]);
  await expect(
    recoverStandaloneAssetPublications([{ domain: journal.domain, publish }])
  ).resolves.toBe(1);
  expect(publish).toHaveBeenCalledTimes(2);
  expect(deleteReadyJournalMock).toHaveBeenCalledTimes(2);
});

it('replays only standalone journals with a registered domain adapter', async () => {
  const standalone = createJournal();
  const workflow = createJournal({ journalId: 'workflow', operationId: 'restore-1' });
  const unknown = createJournal({ domain: 'unknown', journalId: 'unknown' });
  listReadyJournalsMock.mockResolvedValue([standalone, workflow, unknown]);
  const publish = vi.fn().mockResolvedValue(undefined);

  await expect(
    recoverStandaloneAssetPublications([{ domain: 'recording-assets', publish }])
  ).resolves.toBe(1);

  expect(publish).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledWith(standalone, expect.any(Object), expect.any(Object));
  expect(deleteReadyJournalMock).toHaveBeenCalledWith('journal-1');
  expect(deleteReadyJournalMock).not.toHaveBeenCalledWith('workflow');
});

it('retains a deferred journal until its attachment can be decided', async () => {
  const journal = createJournal();
  listReadyJournalsMock.mockResolvedValue([journal]);
  const publish = vi.fn().mockResolvedValue('defer');
  await expect(
    recoverStandaloneAssetPublications([{ domain: journal.domain, publish }])
  ).resolves.toBe(0);
  expect(deleteReadyJournalMock).not.toHaveBeenCalled();
});

it('keeps privacy erasure ordered after an admitted standalone recovery', async () => {
  const journal = createJournal();
  listReadyJournalsMock.mockResolvedValue([journal]);
  let releasePublication!: () => void;
  let signalPublicationStarted!: () => void;
  const publicationStarted = new Promise<void>((resolve) => {
    signalPublicationStarted = resolve;
  });
  const publicationReleased = new Promise<void>((resolve) => {
    releasePublication = resolve;
  });
  const publish = vi.fn(async () => {
    signalPublicationStarted();
    await publicationReleased;
  });
  const recovery = recoverStandaloneAssetPublications([{ domain: 'recording-assets', publish }]);
  await publicationStarted;
  const erase = vi.fn();
  const erasure = runWithPersistentDataErasureBarrier(erase);
  await Promise.resolve();
  await Promise.resolve();

  expect(erase).not.toHaveBeenCalled();

  releasePublication();
  await recovery;
  await erasure;

  expect(deleteReadyJournalMock).toHaveBeenCalledWith(journal.journalId);
  expect(erase).toHaveBeenCalledOnce();
});

it('reuses an outer transition admission when erasure is already queued', async () => {
  listReadyJournalsMock.mockResolvedValue([]);
  let continueRestore!: () => void;
  let signalRestoreAdmitted!: () => void;
  const restoreAdmitted = new Promise<void>((resolve) => {
    signalRestoreAdmitted = resolve;
  });
  const restoreContinued = new Promise<void>((resolve) => {
    continueRestore = resolve;
  });
  const restore = runWithPersistenceMutationTransition(async (transitionPermit) => {
    signalRestoreAdmitted();
    await restoreContinued;
    return recoverStandaloneAssetPublications([], transitionPermit);
  });
  await restoreAdmitted;
  const erase = vi.fn();
  const erasure = runWithPersistentDataErasureBarrier(erase);
  await Promise.resolve();
  expect(erase).not.toHaveBeenCalled();

  continueRestore();
  await expect(restore).resolves.toBe(0);
  await erasure;

  expect(erase).toHaveBeenCalledOnce();
});

it('journals superseded source cancellation before dropping ready protection', async () => {
  const stale = new SupersededAssetPublicationError();
  const publish = vi.fn(async () => {
    throw stale;
  });
  await expect(publishReadyJournalWithRetry(createJournal(), publish)).rejects.toBe(stale);
  expect(publish).toHaveBeenCalledOnce();
  expect(cancelPutMock).toHaveBeenCalledWith(
    'asset_operations',
    expect.objectContaining({ assetIds: [ref.assetId] })
  );
  expect(cancelPutMock.mock.invocationCallOrder[0]).toBeLessThan(
    deleteReadyJournalMock.mock.invocationCallOrder[0]!
  );
  expect(cancelCompleteMock).toHaveBeenCalledWith(
    expect.objectContaining({ assetIds: [ref.assetId] }),
    expect.any(Object),
    { verifyObjectTypeBeforeDelete: true }
  );
});
it('defers ambiguous legacy source replacement and continues recovery', async () => {
  listReadyJournalsMock.mockResolvedValue([createJournal()]);
  const publish = vi.fn(async () => {
    throw new UnresolvedAssetPublicationError();
  });
  await expect(
    recoverStandaloneAssetPublications([{ domain: 'recording-assets', publish }])
  ).resolves.toBe(0);
  expect(deleteReadyJournalMock).not.toHaveBeenCalled();
  expect(cancelPutMock).not.toHaveBeenCalled();
});

it('creates a ready claim inside its caller lifecycle permit without reacquiring the lock', async () => {
  const { runWithDurableAssetLifecycleLock } = await import('../infrastructure/mutation-barrier');
  await runWithDurableAssetLifecycleLock(async (lifecyclePermit) => {
    const journal = await createAssetPublicationJournal({
      assetRefs: [ref],
      domain: 'project-assets',
      payload: {},
      lifecyclePermit,
    });
    expect(writeReadyJournalMock).toHaveBeenCalledWith(journal);
  });
});

it('replays only selected standalone publications and preserves unresolved workflow claims', async () => {
  const journal = createJournal();
  const deferred = createJournal({ journalId: 'deferred' });
  const unresolved = createJournal({ journalId: 'unresolved' });
  const superseded = createJournal({ journalId: 'superseded' });
  const workflow = createJournal({ journalId: 'workflow', operationId: 'restore' });
  const unsupported = createJournal({ journalId: 'unsupported', domain: 'other' });
  readPublicationClaimsMock.mockResolvedValue({
    valid: true,
    pending: true,
    journals: [journal, deferred, unresolved, superseded, workflow, unsupported],
  });
  const publish = vi.fn(async (value: AssetReadyJournal) => {
    if (value === deferred) return 'defer' as const;
    if (value === unresolved) throw new UnresolvedAssetPublicationError();
    if (value === superseded) throw new SupersededAssetPublicationError();
  });
  const target = { id: 'recording:r', source: { kind: 'recording' as const, recordingId: 'r' } };
  await expect(
    recoverSelectedAssetPublications([{ domain: 'recording-assets', publish }], target)
  ).resolves.toBe(2);
  expect(readPublicationClaimsMock).toHaveBeenCalledWith(target, expect.any(Object));
  expect(listReadyJournalsMock).not.toHaveBeenCalled();
  expect(publish.mock.calls.map(([value]) => value.journalId)).toEqual([
    'journal-1',
    'deferred',
    'unresolved',
    'superseded',
  ]);
  expect(deleteReadyJournalMock.mock.calls.map(([id]) => id)).toEqual(['journal-1', 'superseded']);
  expect(cancelPutMock).toHaveBeenCalledOnce();
});

it.each([
  { valid: false, pending: false, journals: [] },
  { valid: true, pending: true, journals: [] },
])('refuses selected replay without complete bound evidence: %j', async (claims) => {
  readPublicationClaimsMock.mockResolvedValue(claims);
  const publish = vi.fn();
  await expect(
    recoverSelectedAssetPublications([{ domain: 'recording-assets', publish }], { id: 'missing' })
  ).rejects.toMatchObject({ reason: 'pending-publication' });
  expect(publish).not.toHaveBeenCalled();
  expect(deleteReadyJournalMock).not.toHaveBeenCalled();
  expect(listReadyJournalsMock).not.toHaveBeenCalled();
});

it('reuses both selected-replay permits while erasure is queued', async () => {
  const { runWithDurableAssetLifecycleLock } = await import('../infrastructure/mutation-barrier');
  readPublicationClaimsMock.mockResolvedValue({ valid: true, pending: false, journals: [] });
  let release!: () => void;
  let admitted!: () => void;
  const started = new Promise<void>((resolve) => {
    admitted = resolve;
  });
  const proceed = new Promise<void>((resolve) => {
    release = resolve;
  });
  const replay = runWithPersistenceMutationTransition((transitionPermit) =>
    runWithDurableAssetLifecycleLock(async (lifecyclePermit) => {
      admitted();
      await proceed;
      const count = await recoverSelectedAssetPublications(
        [],
        { id: 'missing' },
        { transitionPermit, lifecyclePermit }
      );
      expect(readPublicationClaimsMock).toHaveBeenCalledWith({ id: 'missing' }, lifecyclePermit);
      return count;
    })
  );
  await started;
  const erase = vi.fn();
  const erasure = runWithPersistentDataErasureBarrier(erase);
  await Promise.resolve();
  expect(erase).not.toHaveBeenCalled();
  release();
  await expect(replay).resolves.toBe(0);
  await erasure;
  expect(erase).toHaveBeenCalledOnce();
});

it.each(['standalone', 'selected'] as const)(
  'forwards active %s recovery permits to preparation when erasure is already queued',
  async (mode) => {
    const journal = createJournal();
    listReadyJournalsMock.mockResolvedValue([journal]);
    const admitted = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const childPublished = vi.fn(async () => undefined);
    const adapter: AssetPublicationAdapter = {
      domain: journal.domain,
      async publish(_journal, lifecyclePermit, transitionPermit) {
        expect(isActivePersistenceMutationTransitionPermit(transitionPermit)).toBe(true);
        admitted.resolve();
        await resume.promise;
        await runWithPersistenceMutationTransitionRecovery(transitionPermit, async (active) => {
          expect(active).toBe(transitionPermit);
          await publishReadyJournalWithRetry(
            createJournal({ journalId: 'prepared-child' }),
            childPublished,
            lifecyclePermit
          );
        });
      },
    };
    readPublicationClaimsMock.mockResolvedValue({
      valid: true,
      pending: true,
      journals: [journal],
    });
    const recovery =
      mode === 'standalone'
        ? recoverStandaloneAssetPublications([adapter])
        : recoverSelectedAssetPublications([adapter], { id: 'selected' });
    await admitted.promise;
    const erase = vi.fn();
    const erasure = runWithPersistentDataErasureBarrier(erase);
    await Promise.resolve();
    expect(erase).not.toHaveBeenCalled();
    resume.resolve();
    await expect(recovery).resolves.toBe(1);
    await erasure;
    expect(childPublished).toHaveBeenCalledOnce();
    expect(erase).toHaveBeenCalledOnce();
  }
);

it('routes cancelAssetPublication through a caller-supplied physical-delete handler when provided', async () => {
  const journal = createJournal();
  const customComplete = vi.fn(async () => undefined);
  await cancelAssetPublication(journal, undefined, { completePhysicalDelete: customComplete });
  expect(cancelPutMock).toHaveBeenCalledWith(
    'asset_operations',
    expect.objectContaining({ assetIds: [ref.assetId], status: 'pending' })
  );
  expect(deleteReadyJournalMock).toHaveBeenCalledWith(journal.journalId);
  expect(customComplete).toHaveBeenCalledWith(
    expect.objectContaining({ assetIds: [ref.assetId], status: 'pending' }),
    expect.any(Object)
  );
  expect(cancelCompleteMock).not.toHaveBeenCalled();
});
