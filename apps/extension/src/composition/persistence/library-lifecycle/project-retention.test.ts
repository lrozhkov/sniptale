import { materializeWorkspaceStorage } from '../review-workspaces/storage-format';
import { betaV1Fixture } from '../infrastructure/indexed-db/fixtures/beta-v1';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { materializeScenarioUnitStorage } from '../scenario/storage-units';
import { createQuickEditAdvancedState } from '../../../features/video/review/advanced/defaults';
import { expect, it, vi } from 'vitest';
import {
  createVideoProjectEntry,
  createVideoProjectEntryWithMediaClip,
  createMediaLibraryEntry,
  createProjectAssetEntry,
} from '../projects/index.test-support';
import {
  createGuideProject,
  createGuideStep,
  createGuideImageBlock,
} from '../../../features/scenario/project/factories';
import { createLibraryLifecycle } from './contracts';

const runWithIndexedDbMutation = vi.hoisted(() => vi.fn());
vi.mock('../infrastructure/indexed-db/mutation', () => ({ runWithIndexedDbMutation }));

import { repairTemporaryProjectLifecycles } from './project-retention';

function createProjectStores(
  options: {
    failScenarioPut?: boolean;
    failReviewPut?: boolean;
    failVideoReadAt?: number;
    failRecordingMirrorPut?: boolean;
  } = {}
) {
  const video = {
    ...createVideoProjectEntry({ id: 'video-1' }),
    lifecycle: createLibraryLifecycle('temporary', 10),
    workspaceRevision: 7,
    retainedField: 'preserve',
  };
  const project = createGuideProject('Scenario');
  const scenario = {
    id: project.id,
    project,
    createdAt: 10,
    updatedAt: 10,
    lifecycle: { ...createLibraryLifecycle('temporary', 10), trashedAt: 20 },
    workspaceRevision: 4,
    history: [],
    retainedField: 'preserve',
  };
  const persisted = new Map([
    ['video_projects', new Map<string, unknown>([[video.id, video]])],
    ['scenario_projects', new Map<string, unknown>([[scenario.id, scenario]])],
    ['scenario_project_history', new Map<string, unknown>()],
    ['scenario_project_units', new Map<string, unknown>()],
    ['media_library', new Map<string, unknown>()],
    ['project_assets', new Map<string, unknown>()],
    ['scenario_assets', new Map<string, unknown>()],
    ['recordings', new Map<string, unknown>()],
    ['image_workspaces', new Map<string, unknown>()],
    ['video_workspaces', new Map<string, unknown>()],
    ['video_workspace_history', new Map<string, unknown>()],
  ]);
  const abort = vi.fn();
  const reads = vi.fn();
  runWithIndexedDbMutation.mockImplementation(async (effect) => {
    const pending = new Map([...persisted].map(([name, entries]) => [name, new Map(entries)]));
    let videoReads = 0;
    const select = (name: string, query?: IDBKeyRange, count?: number) =>
      [...(pending.get(name)?.entries() ?? [])]
        .sort(([left], [right]) => left.localeCompare(right))
        .filter(([key]) => !query || typeof query.lower !== 'string' || key > query.lower)
        .slice(0, count);
    const tx = {
      abort,
      get done() {
        return Promise.resolve().then(() => {
          if (abort.mock.calls.length > 0) return;
          for (const [name, entries] of pending) persisted.set(name, entries);
        });
      },
      objectStore: (name: string) => ({
        get: async (id: string) => pending.get(name)?.get(id),
        getAll: async (query?: IDBKeyRange, count?: number) => {
          reads(name, count);
          if (name === 'video_projects' && ++videoReads === options.failVideoReadAt)
            throw new DOMException('Page read failed', 'UnknownError');
          return select(name, query, count).map(([, value]) => value);
        },
        getAllKeys: async (query?: IDBKeyRange, count?: number) =>
          select(name, query, count).map(([key]) => key),
        index: () => ({
          getAll: async (id: string) =>
            [...(pending.get(name)?.values() ?? [])]
              .filter(isRecord)
              .filter(
                (row) =>
                  row[name === 'video_workspace_history' ? 'aggregateId' : 'projectId'] === id
              ),
          getAllKeys: async (id: string) =>
            [...(pending.get(name)?.values() ?? [])].flatMap((row) =>
              isRecord(row) && row['aggregateId'] === id && typeof row['ordinal'] === 'number'
                ? [[id, row['ordinal']]]
                : []
            ),
        }),
        delete: async (key: IDBValidKey) => pending.get(name)?.delete(JSON.stringify(key)),
        put: async (entry: {
          id?: string;
          aggregateId?: string;
          ordinal?: number;
          projectId?: string;
          revision?: number;
          unitId?: string;
        }) => {
          if (name === 'media_library' && options.failRecordingMirrorPut)
            throw new Error('recording mirror write failed');
          if (name === 'scenario_projects' && options.failScenarioPut) {
            throw new Error('scenario write failed');
          }
          if (name === 'video_workspaces' && options.failReviewPut)
            throw new Error('review write failed');
          let key = entry.id!;
          switch (name) {
            case 'video_workspace_history':
              key = JSON.stringify([entry.aggregateId, entry.ordinal]);
              break;
            case 'video_workspaces':
              key = entry.aggregateId!;
              break;
            case 'scenario_project_units':
              key = JSON.stringify([entry.projectId, entry.unitId, entry.revision]);
              break;
            case 'scenario_project_history':
              key = JSON.stringify([entry.projectId, entry.revision]);
              break;
          }
          pending.get(name)?.set(key, entry);
        },
      }),
    };
    return effect({ transaction: () => tx });
  });
  return { abort, persisted, scenario, video, reads };
}

it('promotes both legacy project roots once without changing documents, revisions, or trash', async () => {
  const { persisted, scenario, video } = createProjectStores();
  expect(await repairTemporaryProjectLifecycles(100)).toBe(2);
  expect(persisted.get('video_projects')?.get(video.id)).toEqual({
    ...video,
    lifecycle: { savedAt: 100, storageClass: 'library', updatedAt: 100 },
  });
  expect(
    materializeScenarioUnitStorage(
      persisted.get('scenario_projects')?.get(scenario.id),
      [...persisted.get('scenario_project_history')!.values()],
      [...persisted.get('scenario_project_units')!.values()]
    )
  ).toEqual({
    ...scenario,
    history: undefined,
    lifecycle: { savedAt: 100, storageClass: 'library', trashedAt: 20, updatedAt: 100 },
  });
  expect(await repairTemporaryProjectLifecycles(200)).toBe(0);
  expect(persisted.get('video_projects')?.get(video.id)).toMatchObject({
    lifecycle: { savedAt: 100, storageClass: 'library', updatedAt: 100 },
  });
});

it('aborts the complete repair when the second project store cannot be written', async () => {
  const { abort, persisted, scenario, video } = createProjectStores({ failScenarioPut: true });
  await expect(repairTemporaryProjectLifecycles(100)).rejects.toThrow('scenario write failed');
  expect(abort).toHaveBeenCalledOnce();
  expect(persisted.get('video_projects')?.get(video.id)).toEqual(video);
  expect(persisted.get('scenario_projects')?.get(scenario.id)).toEqual(scenario);
});

it('promotes private origins referenced only by retained Montage history', async () => {
  const { persisted } = createProjectStores();
  const video = createVideoProjectEntry(
    {},
    {
      lifecycle: createLibraryLifecycle('library', 1),
      history: {
        version: 1,
        epoch: 'epoch',
        past: [],
        future: [{ assetId: 'inverse' }],
        sources: [{ kind: 'project-asset', id: 'private' }],
      },
    }
  );
  persisted.get('video_projects')!.set(video.id, video);
  const origin = createMediaLibraryEntry({
    id: 'origin',
    lifecycle: createLibraryLifecycle('temporary', 1),
  });
  persisted.get('media_library')!.set(origin.id, origin);
  persisted.get('project_assets')!.set(
    'private',
    createProjectAssetEntry({
      id: 'private',
      originMediaId: origin.id,
    })
  );
  await repairTemporaryProjectLifecycles(100);
  expect(persisted.get('media_library')!.get(origin.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(persisted.get('video_projects')!.get(video.id)).toEqual(video);
});

it('repairs used logical sources even when their parent is already permanent', async () => {
  const { persisted } = createProjectStores();
  const video = createVideoProjectEntryWithMediaClip({ id: 'accepted-video' });
  video.lifecycle = createLibraryLifecycle('library', 1);
  const media = createMediaLibraryEntry({
    id: 'origin',
    lifecycle: createLibraryLifecycle('temporary', 1),
  });
  const unrelated = createMediaLibraryEntry({
    id: 'unused',
    lifecycle: createLibraryLifecycle('temporary', 1),
  });
  persisted.get('video_projects')!.set(video.id, video);
  persisted.get('media_library')!.set(media.id, media);
  persisted.get('media_library')!.set(unrelated.id, unrelated);
  persisted.get('project_assets')!.set(
    'project-asset-1',
    createProjectAssetEntry({
      id: 'project-asset-1',
      originMediaId: media.id,
    })
  );
  const mirror = createMediaLibraryEntry({
    id: 'project-asset:project-asset-1',
    source: { kind: 'project-asset', projectAssetId: 'project-asset-1' },
    lifecycle: createLibraryLifecycle('temporary', 1),
  });
  persisted.get('media_library')!.set(mirror.id, mirror);
  await repairTemporaryProjectLifecycles(100);
  expect(persisted.get('media_library')!.get(mirror.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(persisted.get('media_library')!.get(media.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
  expect(persisted.get('media_library')!.get(unrelated.id)).toEqual(unrelated);
  await repairTemporaryProjectLifecycles(200);
  expect(persisted.get('media_library')!.get(media.id)).toMatchObject({
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
});

it.each(['current', 'history'] as const)('retains scenario source used in %s', async (location) => {
  const { persisted, scenario } = createProjectStores();
  const step = createGuideStep('Retained');
  step.blocks = [
    createGuideImageBlock({
      id: 'retained-block',
      assetId: 'child',
      width: 10,
      height: 10,
      source: { kind: 'import', filename: 'original.png' },
    }),
  ];
  const usedProject = { ...scenario.project, createdAt: 0, updatedAt: 1, items: [step] };
  persisted.get('scenario_projects')!.set(scenario.id, {
    ...scenario,
    project:
      location === 'current' ? usedProject : { ...scenario.project, createdAt: 0, updatedAt: 2 },
    history: location === 'history' ? [{ revision: 1, savedAt: 1, project: usedProject }] : [],
  });
  persisted.get('scenario_assets')!.set('child', {
    id: 'child',
    projectId: scenario.id,
    assetId: 'bytes',
    galleryAssetId: 'origin',
    width: 10,
    height: 10,
    createdAt: 1,
    size: 1,
    mimeType: 'image/png',
  });
  persisted.get('media_library')!.set(
    'origin',
    createMediaLibraryEntry({
      id: 'origin',
      lifecycle: createLibraryLifecycle('temporary', 1),
    })
  );
  await repairTemporaryProjectLifecycles(100);
  expect(persisted.get('media_library')!.get('origin')).toMatchObject({
    savedIndependently: false,
    lifecycle: { storageClass: 'library', savedAt: 100 },
  });
});

it('promotes legacy review auxiliary origins without promoting an unrelated draft', async () => {
  const { persisted } = createProjectStores();
  const advanced = createQuickEditAdvancedState();
  advanced.audio.music.push({
    id: 'music',
    assetId: 'project-asset:audio',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  });
  persisted.set(
    'video_workspaces',
    new Map([
      [
        'root',
        {
          aggregateId: 'root',
          formatVersion: 1,
          sourceAssetId: 'root-bytes',
          source: { duration: 2, width: 100, height: 100, size: 5, mimeType: 'video/webm' },
          revision: 1,
          cursor: 0,
          history: [],
          advanced,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    ])
  );
  for (const id of ['origin', 'unrelated'])
    persisted
      .get('media_library')!
      .set(id, createMediaLibraryEntry({ id, lifecycle: createLibraryLifecycle('temporary', 1) }));
  persisted
    .get('project_assets')!
    .set('audio', createProjectAssetEntry({ id: 'audio', originMediaId: 'origin' }));
  await repairTemporaryProjectLifecycles(100);
  expect(persisted.get('media_library')!.get('origin')).toMatchObject({
    lifecycle: { storageClass: 'library' },
  });
  expect(persisted.get('media_library')!.get('unrelated')).toMatchObject({
    lifecycle: { storageClass: 'temporary' },
  });
});

it.each(['image', 'review', 'review-missing', 'review-failure'] as const)(
  'repairs the primary Library root of a saved legacy %s project',
  async (kind) => {
    const { persisted } = createProjectStores({ failReviewPut: kind === 'review-failure' });
    const recording = betaV1Fixture.records.recordings[0]!;
    const media =
      kind === 'image'
        ? createMediaLibraryEntry({
            id: 'legacy-image',
            lifecycle: createLibraryLifecycle('temporary', 1),
          })
        : {
            ...betaV1Fixture.records.media_library[0]!,
            lifecycle: createLibraryLifecycle('temporary', 1),
          };
    persisted.get('media_library')!.set(media.id, media);
    let workspace: unknown;
    if (kind === 'image') {
      workspace = {
        aggregateId: media.id,
        createdAt: 1,
        updatedAt: 1,
        revision: 1,
        sourceTitle: null,
        sourceUrl: null,
        document: createPersistedEditorDocumentFixture(createEditorDocumentFixture()),
      };
      persisted.set('image_workspaces', new Map([[media.id, workspace]]));
    } else {
      persisted
        .get('recordings')!
        .set(recording.id, { ...recording, lifecycle: createLibraryLifecycle('temporary', 1) });
      workspace = {
        aggregateId: media.id,
        formatVersion: 1,
        sourceAssetId: recording.assetId,
        source: {
          duration: media.duration ?? 1,
          width: media.width ?? 640,
          height: media.height ?? 360,
          size: media.size,
          mimeType: media.mimeType,
        },
        revision: 1,
        cursor: 0,
        history: [],
        advanced: createQuickEditAdvancedState(),
        createdAt: 1,
        updatedAt: 1,
      };
      persisted.set('video_workspaces', new Map([[media.id, workspace]]));
    }
    const before = structuredClone(workspace);
    if (kind === 'review-missing') {
      persisted.get('media_library')!.delete(media.id);
      await repairTemporaryProjectLifecycles(100);
      expect(persisted.get('media_library')!.has(media.id)).toBe(false);
      expect(persisted.get('video_workspaces')!.get(media.id)).toEqual(before);
      return;
    }
    if (kind === 'review-failure') {
      const allBefore = structuredClone(persisted);
      await expect(repairTemporaryProjectLifecycles(100)).rejects.toThrow('review write failed');
      expect(persisted).toEqual(allBefore);
      return;
    }
    await repairTemporaryProjectLifecycles(100);
    expect(persisted.get('media_library')!.get(media.id)).toMatchObject({
      lifecycle: { storageClass: 'library' },
    });
    if (kind === 'image') expect(persisted.get('image_workspaces')!.get(media.id)).toEqual(before);
    else {
      if (!isRecord(before)) throw new Error('Missing fixture workspace');
      const repaired = materializeWorkspaceStorage(
        persisted.get('video_workspaces')!.get(media.id),
        [...persisted.get('video_workspace_history')!.values()]
      );
      expect(repaired).toEqual(
        expect.objectContaining({
          ...before,
          formatVersion: 3,
          revision: 2,
          updatedAt: 100,
          project: {
            name: media.filename,
            lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
          },
        })
      );
      const after = structuredClone(persisted);
      expect(await repairTemporaryProjectLifecycles(200)).toBe(0);
      expect(persisted).toEqual(after);
    }
  }
);

it('rolls back earlier page promotions after a late read failure and retries the complete repair', async () => {
  vi.stubGlobal('IDBKeyRange', {
    lowerBound: (lower: IDBValidKey, lowerOpen: boolean) => ({ lower, lowerOpen }),
  });
  try {
    const options: Parameters<typeof createProjectStores>[0] = { failVideoReadAt: 2 };
    const f = createProjectStores(options);
    for (let index = 0; index < 512; index++) {
      const id = `paged-${String(index).padStart(4, '0')}`;
      f.persisted.get('video_projects')!.set(id, {
        ...f.video,
        id,
        project: { ...f.video.project, id },
      });
    }
    const recording = {
      id: 'linked-recording',
      assetId: 'recording-object',
      filename: 'linked.webm',
      mimeType: 'video/webm',
      size: 20,
      createdAt: 10,
      lifecycle: createLibraryLifecycle('temporary', 10),
    };
    const mirror = createMediaLibraryEntry({
      id: 'recording:' + recording.id,
      source: { kind: 'recording', recordingId: recording.id },
      kind: 'recording',
      lifecycle: recording.lifecycle,
    });
    const linked = createVideoProjectEntry(
      { id: f.video.id, baseRecordingId: recording.id },
      { lifecycle: f.video.lifecycle }
    );
    f.persisted.get('video_projects')!.set(linked.id, linked);
    f.persisted.get('recordings')!.set(recording.id, recording);
    f.persisted.get('media_library')!.set(mirror.id, mirror);
    const before = structuredClone(f.persisted);
    await expect(repairTemporaryProjectLifecycles(100)).rejects.toThrow('Page read failed');
    expect(f.abort).toHaveBeenCalledOnce();
    expect(f.persisted).toEqual(before);
    delete options.failVideoReadAt;
    options.failRecordingMirrorPut = true;
    f.abort.mockClear();
    await expect(repairTemporaryProjectLifecycles(100)).rejects.toThrow(
      'recording mirror write failed'
    );
    expect(f.abort).toHaveBeenCalledOnce();
    expect(f.persisted).toEqual(before);
    delete options.failRecordingMirrorPut;
    f.abort.mockClear();
    f.reads.mockClear();
    await expect(repairTemporaryProjectLifecycles(100)).resolves.toBe(514);
    for (const raw of f.persisted.get('video_projects')!.values())
      expect(raw).toMatchObject({ lifecycle: { storageClass: 'library', savedAt: 100 } });
    expect(f.persisted.get('recordings')?.get(recording.id)).toMatchObject({
      lifecycle: { storageClass: 'library', savedAt: 100 },
    });
    expect(f.persisted.get('media_library')?.get(mirror.id)).toMatchObject({
      lifecycle: { storageClass: 'library', savedAt: 100 },
    });
    expect(f.reads.mock.calls.filter(([name]) => name === 'video_projects')).toEqual([
      ['video_projects', 512],
      ['video_projects', 512],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
