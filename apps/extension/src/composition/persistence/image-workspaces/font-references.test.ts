import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { createDefaultRichShapeObject } from '../../../features/editor/document/rich-shape';
import {
  encodeEditorImageHistorySnapshot,
  IMAGE_HISTORY_VALUE_TOKEN_PREFIX,
} from '../../../features/editor-history/image-snapshot';
import { createDefaultFrameCallout } from '../../../features/highlighter/frame-annotation/defaults';
import { createFrameAnnotationSnapshot } from '../../../features/highlighter/frame-annotation/model';
import type { AssetRef } from '../assets/contracts';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';
import {
  ASSET_REFS_STORE,
  EDITOR_CUSTOM_SHAPES_STORE,
  FRAME_ANNOTATION_RASTER_JOBS_STORE,
  IMAGE_WORKSPACES_STORE,
  SCENARIO_STEP_EDITOR_DOCUMENTS_STORE,
} from '../infrastructure/indexed-db/core';
import { prepareImageFontReferences } from './font-references';
import { encodeImageHistoryMetadata, type PersistedImageHistory } from './history-contracts';

const files = vi.hoisted(() => new Map<string, File>());
vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  readAssetFile: async (ref: AssetRef) => {
    const file = files.get(ref.assetId);
    if (!file) throw new Error('Missing history file');
    return file;
  },
}));

let db: IDBPDatabase;
beforeEach(async () => {
  db = await openDB('image-font-references', 1, {
    upgrade(db) {
      db.createObjectStore(IMAGE_WORKSPACES_STORE, { keyPath: 'aggregateId' });
      db.createObjectStore(EDITOR_CUSTOM_SHAPES_STORE, { keyPath: 'id' });
      db.createObjectStore(SCENARIO_STEP_EDITOR_DOCUMENTS_STORE, { keyPath: 'stepId' });
      db.createObjectStore(FRAME_ANNOTATION_RASTER_JOBS_STORE, { keyPath: 'jobId' });
      db.createObjectStore(ASSET_REFS_STORE, { keyPath: 'assetId' });
    },
  });
});
afterEach(async () => {
  db.close();
  await deleteDB('image-font-references');
  files.clear();
});

function font(letter: string): LibraryFont {
  return `face-file-${letter.repeat(64)}`;
}

function drawing(family: LibraryFont) {
  const object = {
    id: 'label',
    kind: 'text',
    text: font('f'),
    fontFamily: family,
    bounds: { x: 1, y: 1, width: 80, height: 20 },
    color: '#111',
    backgroundColor: null,
    fontSize: 18,
  };
  return {
    sniptaleId: object.id,
    sniptaleType: object.kind,
    sniptaleDrawingJson: JSON.stringify({ version: 1, object }),
  };
}

function frame(family: LibraryFont) {
  const secondary = createDefaultFrameCallout();
  secondary.enabled = false;
  secondary.style.title.enabled = false;
  secondary.style.title.fontFamily = family;
  return createFrameAnnotationSnapshot(
    {
      id: 'frame',
      x: 1,
      y: 1,
      width: 80,
      height: 40,
      callout: createDefaultFrameCallout(),
      additionalCallouts: [secondary],
    },
    0
  );
}

function workspace(objects: unknown[] = []) {
  return {
    aggregateId: 'image',
    createdAt: 1,
    updatedAt: 1,
    revision: 1,
    document: createPersistedEditorDocumentFixture({
      ...createEditorDocumentFixture(),
      canvasJson: JSON.stringify({ objects }),
    }),
    sourceTitle: font('f'),
    sourceUrl: null,
  };
}

async function seedHistory(assetId = 'bundle') {
  const values: { id: string; kind: 'json'; value: string }[] = [];
  const snapshots = [[drawing(font('a'))], [], [drawing(font('b'))]].map((objects) =>
    encodeEditorImageHistorySnapshot(
      {
        ...createEditorDocumentFixture(),
        sourceImageData: 'data:image/png;base64,QUJDRA==',
        canvasJson: JSON.stringify({ objects }),
      },
      {
        intern(value, kind) {
          if (kind !== 'json') throw new Error('Unexpected image in fixture.');
          const id = IMAGE_HISTORY_VALUE_TOKEN_PREFIX + values.length;
          values.push({ id, kind, value });
          return id;
        },
      },
      new Set()
    )
  );
  const file = new File([encodeImageHistoryMetadata(snapshots, values)], assetId, {
    type: 'application/json',
  });
  files.set(assetId, file);
  const ref: AssetRef = {
    assetId,
    createdAt: 1,
    location: { kind: 'opfs', objectKey: `objects/${assetId}` },
    mimeType: file.type,
    size: file.size,
    sha256: null,
  };
  const history: PersistedImageHistory = {
    version: 2,
    epoch: 'epoch',
    cursor: 1,
    snapshots: snapshots.map(() => ({ assetId })),
    actions: [null, { operation: 'remove', target: null }, { operation: 'add', target: null }],
    values: values.map(({ id, kind }) => ({ id, kind, assetId })),
  };
  await db.put(ASSET_REFS_STORE, ref);
  await db.put(IMAGE_WORKSPACES_STORE, { ...workspace(), history });
  return ref;
}

async function collect(prepared: Awaited<ReturnType<typeof prepareImageFontReferences>>) {
  const tx = db.transaction(Array.from(db.objectStoreNames), 'readwrite');
  const retained = new Set<string>();
  await prepared(tx, retained);
  await tx.done;
  return retained;
}

it('refuses an unreadable saved shape even if the definition is disabled', async () => {
  const prepared = await prepareImageFontReferences(db);
  await db.put(EDITOR_CUSTOM_SHAPES_STORE, { id: 'bad', enabled: false });
  await expect(collect(prepared)).rejects.toThrow('Invalid custom shape.');
});

it('reads fresh nested documents, hidden drawings and pending raster inputs at deletion', async () => {
  await db.put(IMAGE_WORKSPACES_STORE, workspace());
  const prepared = await prepareImageFontReferences(db);
  const entry = workspace([{ visible: false, objects: [drawing(font('a'))] }]);
  const shape = createDefaultRichShapeObject({ id: 'shape' });
  entry.document.richShapes = [{ ...shape, text: { ...shape.text, fontFamily: font('b') } }];
  await db.put(IMAGE_WORKSPACES_STORE, entry);
  await db.put(SCENARIO_STEP_EDITOR_DOCUMENTS_STORE, {
    stepId: 'step',
    projectId: 'project',
    createdAt: 1,
    updatedAt: 2,
    document: workspace([
      {
        sniptaleType: 'frame-annotation',
        sniptaleFrameAnnotationJson: JSON.stringify(frame(font('c'))),
      },
    ]).document,
  });
  await db.put(FRAME_ANNOTATION_RASTER_JOBS_STORE, {
    jobId: 'raster',
    input: { snapshots: [frame(font('d'))] },
  });
  expect(await collect(prepared)).toEqual(new Set(['a', 'b', 'c', 'd'].map(font)));
});

it('retains fonts found only in undo and redo metadata and refuses unavailable history', async () => {
  await seedHistory();
  expect(await collect(await prepareImageFontReferences(db))).toEqual(
    new Set([font('a'), font('b')])
  );
  files.clear();
  await expect(prepareImageFontReferences(db)).rejects.toThrow('Missing history file');
});

it('refuses a recreated history at the same workspace identity and revision', async () => {
  await seedHistory();
  const prepared = await prepareImageFontReferences(db);
  await db.delete(IMAGE_WORKSPACES_STORE, 'image');
  await seedHistory('restored');
  await expect(collect(prepared)).rejects.toThrow('history changed');
});

it('refuses a new history written after preparation', async () => {
  const prepared = await prepareImageFontReferences(db);
  await seedHistory();
  await expect(collect(prepared)).rejects.toThrow('history changed');
});

it('refuses a replaced history binding and retries against the fresh reference', async () => {
  const ref = await seedHistory();
  const prepared = await prepareImageFontReferences(db);
  await db.put(ASSET_REFS_STORE, { ...ref, createdAt: 2 });
  await expect(collect(prepared)).rejects.toThrow('binding changed');
  expect(await collect(await prepareImageFontReferences(db))).toEqual(
    new Set([font('a'), font('b')])
  );
});

it('refuses incomplete drawing metadata and unreadable nested documents', async () => {
  const prepared = await prepareImageFontReferences(db);
  await db.put(IMAGE_WORKSPACES_STORE, workspace([{ sniptaleType: 'text' }]));
  await expect(collect(prepared)).rejects.toThrow('drawing metadata');
  await db.delete(IMAGE_WORKSPACES_STORE, 'image');
  await db.put(SCENARIO_STEP_EDITOR_DOCUMENTS_STORE, { stepId: 'broken' });
  await expect(collect(prepared)).rejects.toThrow('step editor document');
});
