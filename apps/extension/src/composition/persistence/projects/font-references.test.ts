import '../infrastructure/indexed-db/fake-indexed-db.test-support';
import { createSha256Digest } from '@sniptale/platform/security/digest';
import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '../../../features/video/project/factories/creation';
import { createTextClip } from '../../../features/video/project/factories/overlay-clip';
import { createVideoProjectHistoryChange } from '../../../features/video/project/history-change';
import { createQuickEditWatermark } from '../../../features/video/project/scene/watermark';
import type { VideoProject } from '../../../features/video/project/types';
import { createReviewAnnotationTextClip } from '../../../features/video/review/annotation-effects/text-animation';
import { legacyReviewTextAppearance } from '../../../features/video/review/annotation-effects/text-appearance';
import { createReviewCaptionSettings } from '../../../features/video/review/text-document';
import { prepareNativeFontReferences } from './font-references';
import { VIDEO_PROJECT_HISTORY_OWNER_KIND } from './history-contracts';

const read = vi.hoisted(() => vi.fn());
vi.mock('../assets', async (original) => ({
  ...(await original<typeof import('../assets')>()),
  readAssetFile: read,
}));

const stores = ['video_projects', 'asset_refs', 'asset_owners', 'project_export_inputs'];
let db: IDBPDatabase;
beforeEach(async () => {
  read.mockReset();
  db = await openDB(crypto.randomUUID(), 1, {
    upgrade(database) {
      database.createObjectStore('video_projects', { keyPath: 'id' });
      database.createObjectStore('asset_refs', { keyPath: 'assetId' });
      database.createObjectStore('asset_owners', { keyPath: ['ownerKind', 'ownerId', 'role'] });
      database.createObjectStore('project_export_inputs', { keyPath: 'jobId' });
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

function withFont(project: VideoProject, font: LibraryFont): VideoProject {
  const watermark = createQuickEditWatermark(face('f'));
  watermark.text.font = font;
  return { ...project, version: 20, watermark };
}

function inverse(target: VideoProject, current: VideoProject) {
  return { value: JSON.stringify(createVideoProjectHistoryChange(target, current)) };
}

function fixture() {
  const project = withFont(createEmptyVideoProject('Example'), face('a'));
  const anchor = withFont(project, face('b'));
  return {
    id: project.id,
    project,
    createdAt: 1,
    updatedAt: 1,
    workspaceRevision: 7,
    history: {
      version: 2,
      epoch: 'test',
      past: [inverse(withFont(project, face('c')), anchor)],
      future: [inverse(withFont(project, face('d')), anchor)],
      recovery: inverse(anchor, project),
      sources: [],
    },
  };
}

async function collect(prepared: Awaited<ReturnType<typeof prepareNativeFontReferences>>) {
  const tx = db.transaction(stores, 'readwrite');
  const retained = new Set<string>();
  await prepared(tx, retained);
  await tx.done;
  return retained;
}

it('retains the current, recovery, Undo, Redo and detached render watermarks', async () => {
  const entry = fixture();
  await db.put('video_projects', entry);
  const prepared = await prepareNativeFontReferences(db);
  await db.put('project_export_inputs', {
    jobId: 'render',
    project: withFont(entry.project, face('e')),
  });
  expect(await collect(prepared)).toEqual(new Set(['a', 'b', 'c', 'd', 'e'].map(face)));
  expect(read).not.toHaveBeenCalled();
});

it('retains a disabled animated title without rendering the clip', async () => {
  const project = createEmptyVideoProject('Titles');
  project.version = 61;
  const clip = createTextClip(project.tracks[0]!.id, project.width, project.height, 0);
  const title = createReviewAnnotationTextClip('title', clip.text, 0, clip.duration, 0);
  clip.attachment = { kind: 'viewport' };
  clip.title = {
    id: title.id,
    enabled: false,
    color: title.color,
    fontSize: title.fontSize,
    appearance: { ...legacyReviewTextAppearance, family: face('b') },
    entrance: title.entrance,
    exit: title.exit,
    loop: title.loop,
    duration: clip.duration,
    offset: 0,
    rate: 1,
  };
  project.duration = clip.duration;
  project.clips.push(clip);
  await db.put('video_projects', { id: project.id, project, createdAt: 1, updatedAt: 1 });
  expect(await collect(await prepareNativeFontReferences(db))).toEqual(new Set([face('b')]));
});

it('retains disabled caption settings and hidden fragment styles but not their text', async () => {
  const { project } = fixture();
  const { style } = createReviewCaptionSettings();
  project.textDocuments = [
    {
      id: 'captions',
      binding: { kind: 'project' },
      captions: { enabled: false, style: { ...style, font: face('b') } },
      document: {
        version: 1,
        fragments: [
          {
            id: 'fragment',
            start: 0,
            end: 2,
            timeDomain: 'result',
            showInVideo: false,
            text: face('d'),
            originalText: '',
            revision: 1,
            timingRevision: 0,
            alignment: 'manual',
            style: { ...style, font: face('c') },
          },
        ],
      },
    },
  ];
  await db.put('video_projects', { id: project.id, project, createdAt: 1, updatedAt: 1 });
  expect(await collect(await prepareNativeFontReferences(db))).toEqual(
    new Set(['a', 'b', 'c'].map(face))
  );
});

it('rejects changed or recreated history before deletion and admits a fresh retry', async () => {
  const entry = fixture();
  await db.put('video_projects', entry);
  const prepared = await prepareNativeFontReferences(db);
  await db.delete('video_projects', entry.id);
  await expect(collect(prepared)).rejects.toThrow();
  entry.history.future = [inverse(withFont(entry.project, face('e')), entry.project)];
  await db.put('video_projects', entry);
  await expect(collect(prepared)).rejects.toThrow();
  expect(await collect(await prepareNativeFontReferences(db))).toEqual(
    new Set(['a', 'b', 'c', 'e'].map(face))
  );
});

it('refuses a missing or replaced history file binding', async () => {
  const entry = fixture();
  const assetId = 'history-file';
  const { value } = inverse(withFont(entry.project, face('d')), entry.project);
  const file = new File([value], 'history.json', { type: 'application/json' });
  const ref = {
    assetId,
    createdAt: 1,
    location: { kind: 'opfs', objectKey: 'objects/' + assetId },
    mimeType: file.type,
    sha256: (await createSha256Digest(value)).slice('sha256:'.length),
    size: file.size,
  };
  await db.put('video_projects', {
    ...entry,
    history: { version: 1, epoch: 'old', past: [], future: [{ assetId }], sources: [] },
  });
  await db.put('asset_refs', ref);
  await expect(prepareNativeFontReferences(db)).rejects.toThrow();
  await db.put('asset_owners', {
    ownerKind: VIDEO_PROJECT_HISTORY_OWNER_KIND,
    ownerId: entry.id,
    role: 'history:change:' + assetId,
    assetId,
  });
  read.mockRejectedValueOnce(new Error('Unloaded file'));
  await expect(prepareNativeFontReferences(db)).rejects.toThrow();
  read.mockResolvedValue(file);
  const prepared = await prepareNativeFontReferences(db);
  expect(await collect(prepared)).toEqual(new Set([face('a'), face('d')]));
  await db.put('asset_refs', { ...ref, sha256: '0'.repeat(64) });
  await expect(collect(prepared)).rejects.toThrow();
  await expect(prepareNativeFontReferences(db)).rejects.toThrow();
});
