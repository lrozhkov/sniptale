import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  buildEffects: vi.fn(),
  buildMedia: vi.fn(),
  buildScenarios: vi.fn(),
  buildVideoProjects: vi.fn(),
  db: { getAll: vi.fn(), transaction: vi.fn() },
}));

vi.mock('../../../../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<
    typeof import('../../../../composition/persistence/infrastructure/indexed-db/core')
  >()),
  initDB: vi.fn(async () => mocks.db),
}));
vi.mock('./effect-bundles', () => ({ buildEffectBundleRootInventory: mocks.buildEffects }));
vi.mock('./media', () => ({ buildMediaRootInventory: mocks.buildMedia }));
vi.mock('./scenario-projects', () => ({
  buildScenarioProjectRootInventory: mocks.buildScenarios,
}));
vi.mock('./video-projects', () => ({
  buildVideoProjectRootInventory: mocks.buildVideoProjects,
}));

import {
  initDB,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_PROJECTS_STORE,
  VIDEO_PROJECTS_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import {
  createMediaLibraryEntry,
  createProjectAssetEntry,
  createVideoProjectEntry,
  createVideoProjectEntryWithMediaClip,
} from '../../../../composition/persistence/projects/index.test-support';
import { createGuideProject } from '../../../../features/scenario/project/public';
import { createMediaHubBackupExportOptions } from '../options';
import { buildMediaHubBackupExportPlanFromLibraryV6 } from './index';
import { resolveBackupDependencySelection } from './scenario-dependencies';

function options() {
  return createMediaHubBackupExportOptions({
    includeDrafts: false,
    scope: 'selected',
    selected: {
      mediaAssetIds: [],
      scenarioProjectIds: [],
      videoProjectIds: ['project-1'],
    },
  });
}

function scenarioRoot(id: string) {
  return {
    descriptor: {
      metadataPath: `_sniptale/metadata/scenario-projects/${id}.json`,
      objectCount: 0,
      rootId: id,
      rootKind: 'scenario-project' as const,
      totalBytes: 0,
    },
    load: vi.fn(),
    summary: {
      draftCount: 0,
      recordingCount: 0,
      sourceMetadataCount: 0,
      telemetryCount: 0,
      thumbnailCount: 0,
      webSnapshotCount: 0,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.transaction.mockImplementation(() => ({
    done: Promise.resolve(),
    objectStore: (name: string) => ({ getAll: () => mocks.db.getAll(name) }),
  }));
  mocks.buildEffects.mockResolvedValue([]);
  mocks.buildMedia.mockResolvedValue([]);
  mocks.buildScenarios.mockResolvedValue([]);
  mocks.buildVideoProjects.mockResolvedValue([]);
});

it.each([false, true])(
  'includes the scenario root that owns selected video source dependencies: historical=%s',
  async (historical) => {
    const video = createVideoProjectEntryWithMediaClip();
    video.id = 'project-1';
    video.project.id = 'project-1';
    video.project.source = { kind: 'scenario', scenarioProjectId: 'scenario-1' };
    video.project.assets[0]!.source = {
      kind: 'scenario-asset',
      scenarioAssetId: 'scenario-image',
    };
    const scenario = {
      createdAt: 1,
      id: 'scenario-1',
      project: createGuideProject('Scenario', 'scenario-1', 1),
      updatedAt: 1,
      workspaceRevision: 1,
    };
    const scenarioAsset = {
      assetId: 'physical-image',
      createdAt: 1,
      galleryAssetId: null,
      height: 100,
      id: 'scenario-image',
      mimeType: 'image/png',
      projectId: 'scenario-1',
      size: 4,
      width: 100,
    };
    if (historical) {
      video.history = {
        version: 1,
        epoch: 'retained',
        past: [{ assetId: 'inverse' }],
        future: [],
        sources: [
          { kind: 'scenario-project', id: 'scenario-1' },
          { kind: 'scenario-asset', id: 'scenario-image' },
        ],
      };
      video.project.source = { kind: 'manual' };
      video.project.assets = [];
      video.project.clips = [];
    }
    mocks.db.getAll.mockImplementation(async (store: string) => {
      if (store === VIDEO_PROJECTS_STORE) return [video];
      if (store === SCENARIO_PROJECTS_STORE) return [scenario];
      if (store === SCENARIO_ASSETS_STORE) return [scenarioAsset];
      return [];
    });
    mocks.buildScenarios.mockResolvedValue([scenarioRoot('scenario-1')]);
    mocks.buildMedia.mockResolvedValue([
      {
        descriptor: {
          metadataPath: '_sniptale/metadata/media/scenario-image.json',
          mediaSubtype: 'library-item',
          objectCount: 0,
          rootId: 'scenario-asset:scenario-image',
          rootKind: 'media',
          totalBytes: 0,
        },
        load: vi.fn(),
        summary: {
          draftCount: 0,
          recordingCount: 0,
          sourceMetadataCount: 0,
          telemetryCount: 0,
          thumbnailCount: 0,
          webSnapshotCount: 0,
        },
      },
    ]);

    await buildMediaHubBackupExportPlanFromLibraryV6(options());

    expect(mocks.buildScenarios).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          selected: expect.objectContaining({ scenarioProjectIds: ['scenario-1'] }),
        }),
      })
    );
    expect(mocks.buildMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          selected: expect.objectContaining({ mediaAssetIds: ['scenario-asset:scenario-image'] }),
        }),
      })
    );
  }
);

it('fails when an admitted video depends on an excluded draft scenario', async () => {
  const video = createVideoProjectEntry({
    source: { kind: 'scenario', scenarioProjectId: 'scenario-draft' },
  });
  const scenario = {
    createdAt: 1,
    id: 'scenario-draft',
    lifecycle: { savedAt: null, storageClass: 'temporary' as const, updatedAt: 1 },
    project: createGuideProject('Draft', 'scenario-draft', 1),
    updatedAt: 1,
    workspaceRevision: 1,
  };
  mocks.db.getAll.mockImplementation(async (store: string) => {
    if (store === VIDEO_PROJECTS_STORE) return [video];
    if (store === SCENARIO_PROJECTS_STORE) return [scenario];
    return [];
  });

  await expect(buildMediaHubBackupExportPlanFromLibraryV6(options())).rejects.toThrow(
    'requires an excluded scenario project: scenario-draft'
  );
});

it('fails when an admitted video references a missing scenario child', async () => {
  const video = createVideoProjectEntryWithMediaClip();
  video.id = 'project-1';
  video.project.id = 'project-1';
  video.project.assets[0]!.source = {
    kind: 'scenario-asset',
    scenarioAssetId: 'missing-image',
  };
  mocks.db.getAll.mockImplementation(async (store: string) =>
    store === VIDEO_PROJECTS_STORE ? [video] : []
  );

  await expect(buildMediaHubBackupExportPlanFromLibraryV6(options())).rejects.toThrow(
    'requires a missing scenario asset: missing-image'
  );
});

it('requires the original Library identity of a frozen video representation', async () => {
  const video = createVideoProjectEntryWithMediaClip();
  video.id = 'project-1';
  video.project.id = 'project-1';
  video.project.assets[0]!.source = {
    kind: 'project-asset',
    projectAssetId: 'private',
    originMediaId: 'original-image',
  };
  mocks.db.getAll.mockImplementation(async (store: string) =>
    store === VIDEO_PROJECTS_STORE ? [video] : []
  );
  await expect(buildMediaHubBackupExportPlanFromLibraryV6(options())).rejects.toThrow(
    'requires an excluded draft media item: original-image'
  );
});

it('retains a frozen asset origin as required even when it was selected explicitly', async () => {
  const video = createVideoProjectEntryWithMediaClip();
  video.id = 'project-1';
  video.project.id = 'project-1';
  video.project.assets[0]!.source = { kind: 'project-asset', projectAssetId: 'private' };
  const privateAsset = createProjectAssetEntry({ id: 'private', originMediaId: 'original-image' });
  const missing = createMediaLibraryEntry({ id: 'original-image', source: { kind: 'screenshot' } });
  mocks.db.getAll.mockImplementation(async (store: string) => {
    if (store === VIDEO_PROJECTS_STORE) return [video];
    if (store === PROJECT_ASSETS_STORE) return [privateAsset];
    if (store === MEDIA_LIBRARY_STORE) return [missing];
    return [];
  });
  mocks.buildVideoProjects.mockImplementationOnce(async (admission) => {
    admission.onAdmittedProject(video);
    return [
      {
        ...scenarioRoot(video.id),
        descriptor: {
          ...scenarioRoot(video.id).descriptor,
          rootKind: 'video-project',
        },
        load: async () => ({
          metadata: {
            entry: createVideoProjectEntry({ id: video.id }),
            projectAssets: [],
            projectExports: [],
          },
        }),
      },
    ];
  });
  const selected = createMediaHubBackupExportOptions({
    scope: 'selected',
    selected: {
      mediaAssetIds: ['original-image'],
      scenarioProjectIds: [],
      videoProjectIds: ['project-1'],
    },
  });
  await expect(
    buildMediaHubBackupExportPlanFromLibraryV6(selected, {
      allowPartialLibraryBackup: true,
    })
  ).rejects.toThrow('requires an excluded draft media item: original-image');
  expect(mocks.buildMedia).toHaveBeenCalledWith(
    expect.objectContaining({
      items: [expect.objectContaining({ id: 'original-image' })],
    })
  );
});

it('selects the original Library card for a private imported scenario snapshot', async () => {
  const scenario = {
    id: 'private-scenario',
    project: createGuideProject('Private snapshot', 'private-scenario', 1),
    createdAt: 1,
    updatedAt: 1,
    workspaceRevision: 1,
  };
  const child = {
    id: 'snapshot',
    projectId: scenario.id,
    assetId: 'private-bytes',
    galleryAssetId: 'original-image',
    mimeType: 'image/png',
    width: 100,
    height: 100,
    size: 4,
    createdAt: 1,
  };
  mocks.db.getAll.mockImplementation(async (store: string) =>
    store === SCENARIO_PROJECTS_STORE ? [scenario] : store === SCENARIO_ASSETS_STORE ? [child] : []
  );
  mocks.buildScenarios.mockResolvedValue([scenarioRoot(scenario.id)]);
  await expect(
    buildMediaHubBackupExportPlanFromLibraryV6(
      createMediaHubBackupExportOptions({
        scope: 'selected',
        selected: { mediaAssetIds: [], videoProjectIds: [], scenarioProjectIds: [scenario.id] },
      })
    )
  ).rejects.toThrow('requires an excluded draft media item: original-image');
});

it('visits dependency identities once on a reverse-ordered origin chain', async () => {
  const length = 250;
  const ids = Array.from({ length }, (_, index) => `project-asset:graph-origin-${index}`);
  const rows = ids
    .slice(0, -1)
    .map((_, index) =>
      createProjectAssetEntry({
        id: `graph-origin-${index}`,
        originMediaId: `project-asset:graph-origin-${index + 1}`,
      })
    )
    .reverse();
  mocks.db.getAll.mockImplementation(async (store: string) =>
    store === PROJECT_ASSETS_STORE ? rows : []
  );
  const selection = createMediaHubBackupExportOptions({
    scope: 'selected',
    selected: { mediaAssetIds: [ids[0]!], scenarioProjectIds: [], videoProjectIds: [] },
  });
  const has = Set.prototype.has;
  let probes = 0;
  const observed = vi.spyOn(Set.prototype, 'has').mockImplementation(function (
    this: Set<unknown>,
    key: unknown
  ) {
    if (typeof key === 'string' && key.startsWith('project-asset:graph-origin-')) probes++;
    return has.call(this, key);
  });
  try {
    const result = await resolveBackupDependencySelection(await initDB(), selection);
    expect(new Set(result.media.selected)).toEqual(new Set(ids));
    expect(result.media.required).toEqual(new Set(ids.slice(1)));
    expect(probes).toBeLessThan(length * 12);
  } finally {
    observed.mockRestore();
  }
});

it.each(['all', 'selected'] as const)(
  'drops only Montage and implicit sources that rely on an omitted Scenario in %s backups',
  async (scope) => {
    const video = createVideoProjectEntryWithMediaClip({ id: 'omitted-montage' });
    video.project.assets[0]!.source = { kind: 'library-asset', mediaId: 'private-source' };
    video.history = {
      version: 1,
      epoch: 'retained',
      past: [{ assetId: 'inverse' }],
      future: [],
      sources: [{ kind: 'scenario-asset', id: 'omitted-child' }],
    };
    const omitted = createGuideProject('Omitted', 'omitted-scenario', 1);
    const healthy = createGuideProject('Healthy', 'healthy-scenario', 1);
    const children = [
      { id: 'omitted-child', projectId: omitted.id, galleryAssetId: 'private-source' },
      { id: 'healthy-child', projectId: healthy.id, galleryAssetId: 'shared-original' },
    ].map((child) => ({
      ...child,
      assetId: child.id,
      createdAt: 1,
      height: 100,
      mimeType: 'image/png',
      size: 4,
      width: 100,
    }));
    const independent = createMediaLibraryEntry({ id: 'shared-original' });
    const privateSource = createMediaLibraryEntry({
      id: 'private-source',
      savedIndependently: false,
    });
    const mirror = createMediaLibraryEntry({
      id: 'project-asset:private-mirror',
      savedIndependently: false,
    });
    mocks.db.getAll.mockImplementation(async (store: string) => {
      if (store === SCENARIO_PROJECTS_STORE)
        return [omitted, healthy].map((project) => ({
          id: project.id,
          project,
          createdAt: 1,
          updatedAt: 1,
          workspaceRevision: 1,
        }));
      if (store === SCENARIO_ASSETS_STORE) return children;
      if (store === MEDIA_LIBRARY_STORE) return [independent, privateSource, mirror];
      if (store === PROJECT_ASSETS_STORE)
        return [createProjectAssetEntry({ id: 'private-mirror', originMediaId: privateSource.id })];
      return [];
    });
    const selection = createMediaHubBackupExportOptions({
      scope,
      selected: {
        mediaAssetIds: [independent.id],
        scenarioProjectIds: [omitted.id, healthy.id],
        videoProjectIds: [video.id],
      },
    });
    const result = await resolveBackupDependencySelection(await initDB(), selection, {
      admittedVideoProjects: [video],
      unavailableScenarioIds: new Set([omitted.id]),
    });
    expect(result.omittedVideoProjectIds).toEqual(new Set([video.id]));
    expect(result.media.required).toEqual(new Set([independent.id]));
    expect(result.media.selected).toEqual([independent.id]);
    expect(result.scenarios.selected).not.toContain(omitted.id);
  }
);
