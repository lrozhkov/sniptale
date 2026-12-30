import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createQuickEditWatermark } from '../../../features/video/project/scene/watermark';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { createReviewAnnotationTextClip } from '../../../features/video/review/annotation-effects/text-animation';
import { legacyReviewTextAppearance } from '../../../features/video/review/annotation-effects/text-appearance';
import { reviewAdvancedContentBaseline } from '../../../features/video/review/document';
import { planSequenceEdit } from '../../../features/video/review/montage/history';
import { sequenceFixture } from '../../../features/video/review/montage/test-support';
import { createReviewCaptionSettings } from '../../../features/video/review/text-document';
import type { VideoWorkspace } from './contracts';
import { collectReviewFontReferences } from './font-references';
import { workspaceStorageHead, workspaceStorageRows } from './storage-format';

const stores = ['video_workspaces', 'video_workspace_history', 'video_workspace_drafts'];
let db: IDBPDatabase;
beforeEach(async () => {
  db = await openDB(crypto.randomUUID(), 1, {
    upgrade(database) {
      database.createObjectStore('video_workspaces', { keyPath: 'aggregateId' });
      database
        .createObjectStore('video_workspace_history', { keyPath: ['aggregateId', 'ordinal'] })
        .createIndex('aggregateId', 'aggregateId');
      database.createObjectStore('video_workspace_drafts', { keyPath: 'aggregateId' });
    },
  });
});
afterEach(async () => {
  db.close();
  await deleteDB(db.name);
});

function face(letter: string): LibraryFont {
  return `face-file-${letter.repeat(64)}`;
}

function state(letter: string) {
  const advanced = createQuickEditAdvancedState();
  advanced.watermark = createQuickEditWatermark('Remembered watermark');
  advanced.watermark.text.font = face(letter);
  return advanced;
}

function workspace(): VideoWorkspace {
  const advanced = state('a');
  advanced.recoveryV1 = JSON.stringify(state('d'));
  const before = reviewAdvancedContentBaseline(advanced);
  const after = reviewAdvancedContentBaseline(state('b'));
  const redo = reviewAdvancedContentBaseline(state('c'));
  return {
    aggregateId: 'review',
    formatVersion: 4,
    source: { duration: 12, width: 1920, height: 1080, mimeType: 'video/webm', size: 100 },
    sourceAssetId: 'bytes-A',
    revision: 1,
    cursor: 1,
    createdAt: 1,
    updatedAt: 2,
    project: {
      name: 'Saved edit',
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 3 },
    },
    advanced,
    baseline: { advancedContent: before, annotations: [], edits: [], canvasComments: [] },
    history: [
      { id: 'apply', at: 1, target: 'advancedContent', before, after },
      { id: 'redo', at: 2, target: 'advancedContent', before: after, after: redo },
    ],
  };
}

async function seed(input: VideoWorkspace, start = 4) {
  await db.put('video_workspaces', workspaceStorageHead(input, [], start));
  for (const row of workspaceStorageRows(input, start)) {
    await db.put('video_workspace_history', row);
  }
}

async function collect() {
  const retained = new Set<string>();
  const tx = db.transaction(stores, 'readwrite');
  await collectReviewFontReferences(tx, retained);
  await tx.done;
  return retained;
}

it('retains trashed history across a shifted cursor and ignores matching draft text', async () => {
  const input = workspace();
  await seed(input);
  await db.put('video_workspace_drafts', {
    aggregateId: input.aggregateId,
    annotation: { id: 'note', text: face('f'), anchor: { kind: 'point', time: 1 } },
    before: null,
    revision: 1,
    updatedAt: 2,
  });
  expect(await collect()).toEqual(new Set(['a', 'b', 'c', 'd'].map(face)));
  await db.delete('video_workspace_history', [input.aggregateId, 6]);
  await expect(collect()).rejects.toThrow();
  await seed({ ...input, history: input.history.slice(0, 1) });
  expect(await collect()).toEqual(new Set(['a', 'b', 'd'].map(face)));
});

it('retains hidden titles and disabled captions exclusive to a sequence Redo', async () => {
  const input = workspace();
  const sequence = sequenceFixture();
  const edit = planSequenceEdit(
    sequence,
    { kind: 'visibility', lane: 'annotationEffects', visible: false, trackId: 'screen' },
    () => 'new'
  )!;
  const before = input.baseline!.advancedContent;
  const after = reviewAdvancedContentBaseline(state('b'));
  after.captions = createReviewCaptionSettings();
  after.captions.style.font = face('c');
  const title = createReviewAnnotationTextClip('title', face('f'), 1, 2, 0);
  title.appearance = { ...legacyReviewTextAppearance, family: face('e') };
  after.annotationEffects = { enabled: false, instances: [], textClips: [title] };
  await seed({
    ...input,
    formatVersion: 5,
    cursor: 0,
    baseline: { ...input.baseline!, sequence },
    history: [
      {
        id: 'visibility',
        at: 1,
        target: 'sequence',
        action: 'visibility',
        change: edit.change,
        content: { before, after },
      },
    ],
  });
  expect(await collect()).toEqual(new Set(['a', 'b', 'c', 'd', 'e'].map(face)));
});

it('checks older inline and split records and refuses unreadable recovery', async () => {
  const { project: _project, baseline: _baseline, ...base } = workspace();
  const legacy: VideoWorkspace = { ...base, formatVersion: 1, history: [], cursor: 0 };
  await db.put('video_workspaces', legacy);
  expect(await collect()).toEqual(new Set([face('a'), face('d')]));
  await seed(legacy, 0);
  expect(await collect()).toEqual(new Set([face('a'), face('d')]));
  await seed({ ...legacy, advanced: { ...legacy.advanced, recoveryV1: '?' } }, 0);
  await expect(collect()).rejects.toThrow();
});

it('refuses unknown schemas, detached rows and unsupported operations', async () => {
  const input = workspace();
  await seed(input);
  await db.put('video_workspaces', { ...workspaceStorageHead(input, [], 4), formatVersion: 99 });
  await expect(collect()).rejects.toThrow();
  await db.delete('video_workspaces', input.aggregateId);
  await expect(collect()).rejects.toThrow();
  await seed(input);
  await db.put('video_workspace_history', {
    aggregateId: input.aggregateId,
    ordinal: 6,
    operation: { id: 'redo', target: 'unknown' },
  });
  await expect(collect()).rejects.toThrow();
});
