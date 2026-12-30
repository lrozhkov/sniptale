import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { createGuideProject } from '../../../features/scenario/project/factories';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';
import { SYNC_CAPTURE_STORE } from '../infrastructure/indexed-db/core.stores';
import { createScenarioProjectEntry } from '../scenario/projects/entry';
import { captureRootKey } from './contracts';
import { assertSyncFontCleanupSafe } from './font-references';
import { hashCaptureText, parseSyncCaptureRecord } from './guards';
import { detachScenarioHistory } from './scenario-history';
import { createMediaReplicaFixture } from './test-support/apply-media';
import { createNativeCapture } from './test-support/frozen-snapshot-database';

let db: IDBPDatabase;
beforeEach(async () => {
  db = await openDB('sync-font-references', 1, {
    upgrade(database) {
      database.createObjectStore(SYNC_CAPTURE_STORE, { keyPath: 'key' });
    },
  });
});

afterEach(async () => {
  db.close();
  await deleteDB(db.name);
});

async function checkCaptures() {
  const tx = db.transaction([SYNC_CAPTURE_STORE], 'readwrite');
  await assertSyncFontCleanupSafe(tx);
  await tx.done;
}

const operation = {
  version: 1 as const,
  kind: 'sync-operation' as const,
  key: '["change","op"]',
  createdAt: 1,
  spaceId: 'space',
  connectionGeneration: 3,
  generation: 1,
  operationId: 'op',
  basis: [],
  origin: 'local-edit' as const,
  publicationId: null,
};

it('defers cleanup for editor captures until publication', async () => {
  const project = createGuideProject('Guide', 'guide', 1);
  const undo = structuredClone(project);
  undo.style.font = `face-file-${'a'.repeat(64)}`;
  const { current, text } = detachScenarioHistory(
    createScenarioProjectEntry({
      existing: undefined,
      project,
      updatedAt: 2,
      editingHistory: { version: 1, past: [undo], future: [] },
    })
  );
  if (!text) throw new Error('Missing detached scenario history.');
  const native = createNativeCapture({
    ...operation,
    rootKind: 'scenario-project',
    rootId: project.id,
    rootKey: captureRootKey('space', 'scenario-project', project.id),
    change: {
      kind: 'scenario-project',
      rows: {
        entry: current,
        history: {
          blob: new Blob([text], { type: 'application/json' }),
          sha256: hashCaptureText(text),
        },
        assets: [],
        documents: [],
        exports: [],
        refs: [],
        media: [],
        thumbnails: [],
        presentation: null,
      },
    },
  });
  expect(parseSyncCaptureRecord(native)).not.toBeNull();
  await db.put(SYNC_CAPTURE_STORE, native);
  await expect(checkCaptures()).rejects.toThrow('Pending sync snapshot');

  const { change: _change, phase: _phase, ...header } = native;
  const prepared = {
    ...header,
    phase: 'prepared',
    prepared: { recordText: text, recordSha256: hashCaptureText(text), objects: [] },
  };
  expect(parseSyncCaptureRecord(prepared)).not.toBeNull();
  await db.put(SYNC_CAPTURE_STORE, prepared);
  await expect(checkCaptures()).rejects.toThrow('Pending sync snapshot');

  await db.put(SYNC_CAPTURE_STORE, {
    ...header,
    phase: 'published',
    objects: [],
    publication: {
      kind: 'verified',
      acceptedAt: 3,
      preparedSha256: prepared.prepared.recordSha256,
      recordSha256: 'b'.repeat(64),
      attemptId: '11111111-1111-4111-8111-111111111111',
      recordKey: 'records/manifest',
    },
  });
  await expect(checkCaptures()).resolves.toBeUndefined();
});

it('refuses malformed captures but admits receipts and original media', async () => {
  const { rootKey, input } = createMediaReplicaFixture();
  const native = createNativeCapture({
    ...operation,
    rootKind: 'media',
    rootId: input.rows.media.id,
    rootKey,
    change: { kind: 'media', rows: input.rows },
  });
  await db.put(SYNC_CAPTURE_STORE, native);
  await db.put(SYNC_CAPTURE_STORE, {
    version: 1,
    key: 'receipt',
    kind: 'applied-operation',
    spaceId: 'space',
    createdAt: 1,
    generation: 1,
    rootKey,
    operationId: input.operationId,
    sourceDigest: input.sourceDigest,
  });
  await expect(checkCaptures()).resolves.toBeUndefined();
  await db.put(SYNC_CAPTURE_STORE, { ...native, sourceSha256: 'broken' });
  await expect(checkCaptures()).rejects.toThrow('Invalid sync capture.');
});

it('distinguishes an image workspace from the original sharing its media root', async () => {
  const { rootKey, input } = createMediaReplicaFixture();
  const { media, projectAsset, ref } = input.rows;
  const root = { ...operation, rootKind: 'media' as const, rootId: media.id, rootKey };
  const rows = {
    media: { ...media, workspaceRevision: 0 },
    projectAsset,
    originalRef: ref,
    workspace: null,
    presentation: null,
    refs: [],
  };
  const original = createNativeCapture({ ...root, change: { kind: 'image', rows } });
  await db.put(SYNC_CAPTURE_STORE, original);
  await expect(checkCaptures()).resolves.toBeUndefined();
  const edited = createNativeCapture({
    ...root,
    change: {
      kind: 'image',
      rows: {
        ...rows,
        media: { ...media, workspaceRevision: 1 },
        refs: [ref],
        workspace: {
          aggregateId: media.id,
          createdAt: 1,
          updatedAt: 1,
          revision: 1,
          sourceTitle: null,
          sourceUrl: null,
          document: createPersistedEditorDocumentFixture(
            createEditorDocumentFixture(),
            ref.assetId
          ),
        },
      },
    },
  });
  expect(parseSyncCaptureRecord(edited)).not.toBeNull();
  await db.put(SYNC_CAPTURE_STORE, edited);
  await expect(checkCaptures()).rejects.toThrow('Pending sync snapshot');
});
