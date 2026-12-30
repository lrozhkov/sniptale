import { createGuideProject } from '../../../../features/scenario/project/public';
import { emptyFolderSnapshot } from '../../../../features/media-hub/folders/model';
import { createEmptyVideoProject } from '../../../../features/video/project/factories/creation';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  buildEffects: vi.fn(),
  buildMedia: vi.fn(),
  buildScenarios: vi.fn(),
  buildVideoProjects: vi.fn(),
  readAsset: vi.fn(),
  readFolders: vi.fn(),
  db: { get: vi.fn(), getAll: vi.fn(), getAllFromIndex: vi.fn(), transaction: vi.fn() },
  listGalleryViews: vi.fn(),
}));

vi.mock('../../../../composition/persistence/infrastructure/indexed-db/core', async (original) => ({
  ...(await original<
    typeof import('../../../../composition/persistence/infrastructure/indexed-db/core')
  >()),
  initDB: vi.fn(async () => mocks.db),
}));
vi.mock('./effect-bundles', () => ({ buildEffectBundleRootInventory: mocks.buildEffects }));
vi.mock('../../../../composition/persistence/library-folders/commands', () => ({
  readLibraryFolders: mocks.readFolders,
}));
vi.mock('./media', () => ({ buildMediaRootInventory: mocks.buildMedia }));
vi.mock('./scenario-projects', () => ({
  buildScenarioProjectRootInventory: mocks.buildScenarios,
}));
vi.mock('./video-projects', () => ({
  buildVideoProjectRootInventory: mocks.buildVideoProjects,
}));
vi.mock('../../../../composition/persistence/assets', async (original) => ({
  ...(await original<typeof import('../../../../composition/persistence/assets')>()),
  readAssetFile: mocks.readAsset,
}));
vi.mock('../../../../composition/persistence/gallery-saved-views', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../composition/persistence/gallery-saved-views')
  >()),
  listGallerySavedViews: mocks.listGalleryViews,
}));

import {
  ASSET_REFS_STORE,
  IMAGE_WORKSPACES_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_PROJECTS_STORE,
  VIDEO_EFFECT_BUNDLES_STORE,
  VIDEO_PROJECTS_STORE,
  VIDEO_WORKSPACES_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import {
  AssetObjectSizeMismatchError,
  MissingAssetObjectError,
} from '../../../../composition/persistence/assets';
import {
  createMediaLibraryEntry,
  createVideoProjectEntry,
  createVideoProjectEntryWithMediaClip,
} from '../../../../composition/persistence/projects/index.test-support';
import { reviewFixture } from '../root-publication/media.review-assets.test-support';
import { createPersistedEditorDocumentFixture } from '../../../../composition/persistence/document-assets/test-support';
import { createEditorDocumentFixture } from '../../../../editor/document/page-session/document.test-support';
import { createLibraryLifecycle } from '../../../../composition/persistence/library-lifecycle/contracts';
import {
  createMediaHubBackupExportOptions,
  SUPPORT_MEDIA_HUB_BACKUP_EXPORT_OPTIONS,
} from '../options';
import {
  buildMediaHubBackupExportPlanFromLibraryV6,
  prepareMediaHubBackupRootsFromLibraryV6,
} from './index';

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

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.transaction.mockImplementation(() => ({
    objectStore: (name: string) => ({
      get: (id: string) => mocks.db.get(name, id),
      getAll: () => mocks.db.getAll(name),
    }),
    done: Promise.resolve(),
  }));
  mocks.buildEffects.mockResolvedValue([]);
  mocks.buildMedia.mockResolvedValue([]);
  mocks.buildScenarios.mockResolvedValue([]);
  mocks.buildVideoProjects.mockResolvedValue([]);
  mocks.listGalleryViews.mockResolvedValue([]);
  mocks.readFolders.mockResolvedValue(emptyFolderSnapshot());
});

describe('media backup v6 dependency admission', () => {
  it('keeps empty branches of both trees and never reads folders for support', async () => {
    mocks.db.getAll.mockResolvedValue([]);
    const folders = [
      { tree: 'files', id: 'one', name: 'Private files', parentId: null },
      { tree: 'projects', id: 'two', name: 'Private projects', parentId: null },
      { tree: 'projects', id: 'three', name: 'Empty', parentId: 'two' },
    ];
    mocks.readFolders.mockResolvedValue({
      ...emptyFolderSnapshot(),
      folders: folders.map((row) => ({ ...row, revision: 'local' })),
    });
    const full = await buildMediaHubBackupExportPlanFromLibraryV6(
      createMediaHubBackupExportOptions()
    );
    expect(full.manifest.libraryFolders).toEqual({
      version: 1,
      scope: 'all',
      folders,
      placements: [],
    });
    const selection = createMediaHubBackupExportOptions({
      scope: 'selected',
      selected: { mediaAssetIds: [], scenarioProjectIds: [], videoProjectIds: [] },
      folderIds: ['two'],
      folderRevision: 'initial',
    });
    const partial = await buildMediaHubBackupExportPlanFromLibraryV6(selection, {
      requireSelected: true,
    });
    expect(partial.manifest.libraryFolders).toEqual({
      version: 1,
      scope: 'selected',
      folders: folders.slice(1),
      placements: [],
    });
    mocks.readFolders.mockClear();
    const support = await buildMediaHubBackupExportPlanFromLibraryV6(
      SUPPORT_MEDIA_HUB_BACKUP_EXPORT_OPTIONS
    );
    expect(support.manifest.libraryFolders).toBeUndefined();
    expect(mocks.readFolders).not.toHaveBeenCalled();
  });

  it('refuses incomplete or stale folder selections before writing an archive', async () => {
    mocks.db.getAll.mockResolvedValue([]);
    const selection = createMediaHubBackupExportOptions({
      scope: 'selected',
      folderIds: ['one'],
      folderRevision: 'old',
    });
    await expect(buildMediaHubBackupExportPlanFromLibraryV6(selection)).rejects.toThrow(
      'folders changed'
    );
    mocks.readFolders.mockResolvedValue({ ...emptyFolderSnapshot(), incomplete: true });
    await expect(
      buildMediaHubBackupExportPlanFromLibraryV6(createMediaHubBackupExportOptions())
    ).rejects.toThrow('folder inventory is incomplete');
  });

  it('excludes implicit dependencies that belong only to an omitted selected Montage', async () => {
    const explicit = createMediaLibraryEntry({ id: 'selected-original' });
    const privateOriginal = createMediaLibraryEntry({
      id: 'private-origin',
      savedIndependently: false,
    });
    const project = createVideoProjectEntryWithMediaClip({
      id: 'omitted',
      source: { kind: 'scenario', scenarioProjectId: 'unselected-scenario' },
    });
    project.project.assets[0]!.source = { kind: 'library-asset', mediaId: privateOriginal.id };
    mocks.db.getAll.mockImplementation(async (store: string) => {
      if (store === MEDIA_LIBRARY_STORE) return [explicit, privateOriginal];
      if (store === VIDEO_PROJECTS_STORE) return [project];
      return [];
    });
    mocks.buildVideoProjects.mockImplementationOnce(async (admission) => {
      admission.onOmittedRoot();
      return [];
    });
    const selected = createMediaHubBackupExportOptions({
      scope: 'selected',
      selected: {
        mediaAssetIds: [explicit.id],
        videoProjectIds: [project.id],
        scenarioProjectIds: [],
      },
    });

    await expect(
      buildMediaHubBackupExportPlanFromLibraryV6(selected, {
        allowPartialLibraryBackup: true,
      })
    ).resolves.toMatchObject({ omittedRootCount: 1 });
    expect(mocks.db.getAll).not.toHaveBeenCalledWith(VIDEO_PROJECTS_STORE);
    expect(mocks.buildMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          selected: expect.objectContaining({
            mediaAssetIds: [explicit.id],
          }),
        }),
        requiredMediaIds: new Set(),
      })
    );
    expect(mocks.buildScenarios).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          selected: expect.objectContaining({
            scenarioProjectIds: [],
          }),
        }),
      })
    );
  });

  it('omits only independent missing screenshots from a Library backup', async () => {
    const missing = createMediaLibraryEntry({
      id: 'missing',
      source: { kind: 'screenshot' },
    });
    const linked = { ...missing, id: 'linked' };
    const edited = { ...missing, id: 'edited' };
    const lostWorkspace = {
      ...missing,
      id: 'lost-workspace',
      workspaceRevision: 1,
      imageContentState: 'edited',
    };
    const revisedOriginal = { ...missing, id: 'revised-original', workspaceRevision: 1 };
    const healthy = { ...missing, id: 'healthy', blob: new Blob(['image']) };
    const workspace = {
      document: createPersistedEditorDocumentFixture(createEditorDocumentFixture()),
      revision: 1,
      createdAt: 1,
      updatedAt: 2,
      lifecycle: createLibraryLifecycle('library', 1),
      sourceTitle: null,
      sourceUrl: null,
    };
    mocks.db.getAll.mockImplementation(async (store: string) => {
      if (store === MEDIA_LIBRARY_STORE)
        return [missing, linked, healthy, edited, lostWorkspace, revisedOriginal];
      if (store === IMAGE_WORKSPACES_STORE) {
        return [
          { ...workspace, aggregateId: 'image-project', sourceMediaId: 'linked' },
          { ...workspace, aggregateId: 'edited' },
        ];
      }
      return [];
    });
    const all = createMediaHubBackupExportOptions({ scope: 'all' });
    // The mock inventories no files, so the existing linked-original check rejects its result.
    await expect(
      buildMediaHubBackupExportPlanFromLibraryV6(all, {
        allowPartialLibraryBackup: true,
      })
    ).rejects.toThrow('excluded draft media item');
    expect(mocks.buildMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({ id: 'linked' }),
          expect.objectContaining({ id: 'healthy' }),
          expect.objectContaining({ id: 'edited' }),
          expect.objectContaining({ id: 'lost-workspace' }),
          expect.objectContaining({ id: 'revised-original' }),
        ],
      })
    );

    const selected = createMediaHubBackupExportOptions({
      scope: 'selected',
      selected: { mediaAssetIds: ['missing'], scenarioProjectIds: [], videoProjectIds: [] },
    });
    await expect(
      buildMediaHubBackupExportPlanFromLibraryV6(selected, {
        allowPartialLibraryBackup: true,
      })
    ).resolves.toMatchObject({ omittedRootCount: 1 });
    await expect(
      buildMediaHubBackupExportPlanFromLibraryV6(selected, {
        allowPartialLibraryBackup: true,
        requireSelected: true,
      })
    ).rejects.toThrow('selected backup item is missing');
    expect(mocks.buildMedia).toHaveBeenLastCalledWith(
      expect.objectContaining({
        items: expect.arrayContaining([expect.objectContaining({ id: 'missing' })]),
      })
    );
  });

  it('rejects an omission if the screenshot gained an in-place workspace during preparation', async () => {
    const missing = createMediaLibraryEntry({ id: 'missing', source: { kind: 'screenshot' } });
    const workspaces: unknown[] = [];
    mocks.db.getAll.mockImplementation(async (store: string) => {
      if (store === MEDIA_LIBRARY_STORE) return [missing];
      if (store === IMAGE_WORKSPACES_STORE) return [...workspaces];
      return [];
    });
    mocks.buildMedia.mockImplementationOnce(async () => {
      workspaces.push({ aggregateId: 'missing' });
      return [];
    });
    await expect(
      buildMediaHubBackupExportPlanFromLibraryV6(createMediaHubBackupExportOptions(), {
        allowPartialLibraryBackup: true,
      })
    ).rejects.toThrow('Image project inventory changed');
  });

  it.each(['all', 'selected'] as const)(
    'refuses malformed linked project metadata for a %s backup',
    async (scope) => {
      mocks.db.getAll.mockImplementation(async (store: string) =>
        store === IMAGE_WORKSPACES_STORE
          ? [{ aggregateId: 'independent-project', sourceMediaId: 'original' }]
          : []
      );
      await expect(
        buildMediaHubBackupExportPlanFromLibraryV6(
          createMediaHubBackupExportOptions({
            scope,
            selected: {
              mediaAssetIds: ['independent-project'],
              scenarioProjectIds: [],
              videoProjectIds: [],
            },
          })
        )
      ).rejects.toThrow('Image project backup metadata is invalid');
      expect(mocks.buildMedia).not.toHaveBeenCalled();
    }
  );

  it('refuses full backup when first image publication commits during inventory preparation', async () => {
    const linked: unknown[] = [];
    mocks.db.getAll.mockImplementation(async (store: string) =>
      store === IMAGE_WORKSPACES_STORE ? [...linked] : []
    );
    mocks.buildMedia.mockImplementationOnce(async () => {
      linked.push({
        aggregateId: 'independent-project',
        sourceMediaId: 'promoted-original',
        document: createPersistedEditorDocumentFixture(createEditorDocumentFixture()),
        revision: 1,
        createdAt: 1,
        updatedAt: 2,
        lifecycle: createLibraryLifecycle('library', 1),
        sourceTitle: null,
        sourceUrl: null,
      });
      return [];
    });

    await expect(
      buildMediaHubBackupExportPlanFromLibraryV6(
        createMediaHubBackupExportOptions({ scope: 'all', includeDrafts: false })
      )
    ).rejects.toThrow('Image project inventory changed');
    expect(mocks.buildMedia).toHaveBeenCalledOnce();
    expect(mocks.buildEffects).not.toHaveBeenCalled();
  });
  it('does not inspect unrelated effect bundles for an image-only selection', async () => {
    mocks.db.getAll.mockImplementation(async (store: string) =>
      store === IMAGE_WORKSPACES_STORE
        ? [{ aggregateId: 'independent-project', sourceMediaId: 'image-one' }]
        : []
    );
    mocks.buildEffects.mockRejectedValue(new Error('Unrelated effect bundle is invalid'));

    await expect(
      buildMediaHubBackupExportPlanFromLibraryV6(
        createMediaHubBackupExportOptions({
          scope: 'selected',
          selected: {
            mediaAssetIds: ['image-one'],
            scenarioProjectIds: [],
            videoProjectIds: [],
          },
        })
      )
    ).resolves.toMatchObject({ roots: [] });
    expect(mocks.buildEffects).not.toHaveBeenCalled();
  });

  it('includes saved Gallery views only in a full-library backup', async () => {
    const view = {
      availability: 'available' as const,
      createdAt: 1,
      filters: {
        activeTags: [],
        facetFilters: {
          created: [],
          duration: [],
          format: ['png'],
          resolution: [],
          size: [],
          source: [],
          updated: [],
        },
        scope: 'all' as const,
      },
      folderFilter: 'screenshot' as const,
      id: 'view-1',
      name: 'PNG',
      updatedAt: 1,
    };
    mocks.listGalleryViews.mockResolvedValue([view]);
    mocks.db.getAll.mockResolvedValue([]);

    const full = await buildMediaHubBackupExportPlanFromLibraryV6(
      createMediaHubBackupExportOptions({ scope: 'all' })
    );
    const selected = await buildMediaHubBackupExportPlanFromLibraryV6(options());

    expect(full.manifest.galleryViews).toEqual([view]);
    expect(selected.manifest.galleryViews).toBeUndefined();
    expect(mocks.listGalleryViews).toHaveBeenCalledOnce();
  });

  it('includes a private Quick Edit auxiliary origin in a full backup', async () => {
    const original = createMediaLibraryEntry({ id: 'quick-original' });
    const retainedOrigin = createMediaLibraryEntry({
      id: 'hidden-narration',
      savedIndependently: false,
    });
    const unattached = createMediaLibraryEntry({
      id: 'abandoned-import',
      savedIndependently: false,
    });
    const review = {
      ...reviewFixture().workspace,
      aggregateId: 'project-asset:quick-project:authored',
      sourceMediaId: original.id,
      sourceAssetId: 'video-bytes',
    };
    const privateAudio = {
      id: 'voice',
      assetId: 'voice-bytes',
      size: 10,
      mimeType: 'audio/mpeg',
      createdAt: 1,
      originMediaId: retainedOrigin.id,
    };
    mocks.db.getAll.mockImplementation(async (store: string) => {
      if (store === MEDIA_LIBRARY_STORE) return [original, retainedOrigin, unattached];
      if (store === VIDEO_WORKSPACES_STORE) return [review];
      if (store === PROJECT_ASSETS_STORE) return [privateAudio];
      return [];
    });
    mocks.buildMedia.mockResolvedValue(
      [original.id, review.aggregateId, retainedOrigin.id].map((rootId) => ({
        descriptor: {
          rootId,
          rootKind: 'media',
          mediaSubtype: 'library-item',
          metadataPath: `_sniptale/metadata/media/${encodeURIComponent(rootId)}.json`,
          objectCount: 0,
          totalBytes: 0,
        },
      }))
    );
    await buildMediaHubBackupExportPlanFromLibraryV6(
      createMediaHubBackupExportOptions({ scope: 'all' })
    );
    expect(mocks.buildMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        requiredMediaIds: new Set([original.id, retainedOrigin.id]),
      })
    );
  });

  it('does not export dependencies of a selected draft project after draft opt-out', async () => {
    const project = createVideoProjectEntry(
      { baseRecordingId: 'recording-1' },
      { lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 1 } }
    );
    mocks.db.getAll.mockImplementation(async (store: string) => {
      if (store === VIDEO_PROJECTS_STORE) return [project];
      if (
        store === MEDIA_LIBRARY_STORE ||
        store === SCENARIO_ASSETS_STORE ||
        store === SCENARIO_PROJECTS_STORE ||
        store === VIDEO_EFFECT_BUNDLES_STORE
      )
        return [];
      return [];
    });

    await buildMediaHubBackupExportPlanFromLibraryV6(options());

    expect(mocks.buildMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          includeDrafts: false,
          selected: expect.objectContaining({ mediaAssetIds: [] }),
        }),
      })
    );
  });

  it('fails rather than silently exporting an excluded draft dependency of an admitted project', async () => {
    const project = createVideoProjectEntry({ baseRecordingId: 'recording-1' });
    mocks.db.getAll.mockImplementation(async (store: string) =>
      store === VIDEO_PROJECTS_STORE ? [project] : []
    );
    await expect(buildMediaHubBackupExportPlanFromLibraryV6(options())).rejects.toThrow(
      'requires an excluded draft media item'
    );
  });
});

it.each(['mediaAssetIds', 'scenarioProjectIds', 'videoProjectIds'] as const)(
  'refuses an absent explicit %s target instead of writing an empty shortcut archive',
  async (kind) => {
    mocks.db.getAll.mockResolvedValue([]);
    const selected = {
      mediaAssetIds: [],
      scenarioProjectIds: [],
      videoProjectIds: [],
      [kind]: ['missing'],
    };
    await expect(
      buildMediaHubBackupExportPlanFromLibraryV6(
        createMediaHubBackupExportOptions({ scope: 'selected', selected }),
        { requireSelected: true }
      )
    ).rejects.toThrow('selected backup item');
  }
);

describe('frozen descriptor-only asset inventory', () => {
  it('creates a canonical descriptor from the exact frozen ref without a body placeholder', async () => {
    const { createObjectCollector } = await import('./helpers');
    const { createArchivePathAllocator } = await import('../../../../composition/archive-transfer');
    const ref = {
      assetId: 'unloaded',
      createdAt: 1,
      location: { kind: 'opfs' as const, objectKey: 'objects/unloaded' },
      mimeType: 'image/png',
      sha256: 'a'.repeat(64),
      size: 4,
    };
    const onObject = vi.fn();
    const collector = createObjectCollector('frozen', createArchivePathAllocator(), {
      refs: new Map([[ref.assetId, ref]]),
      onObject,
    });
    const db = { get: vi.fn(async () => ref) };
    const objectId = await collector.addAsset(db, ref.assetId, 'original.png', 'image/png');
    expect(collector.objects).toEqual([]);
    expect(collector.references).toEqual([
      {
        ref: expect.objectContaining({
          objectId,
          size: 4,
          filename: 'original.png',
          mimeType: 'image/png',
        }),
      },
    ]);
    expect(onObject).toHaveBeenCalledExactlyOnceWith(ref.assetId, collector.references[0]!.ref);
    expect(await collector.addAsset(db, ref.assetId, 'another-role.png', 'image/png')).toBe(
      objectId
    );
    expect(collector.references).toHaveLength(1);
    expect(onObject).toHaveBeenCalledTimes(1);
  });

  it('refuses a changed frozen reference before allocating its descriptor', async () => {
    const { createObjectCollector } = await import('./helpers');
    const { createArchivePathAllocator } = await import('../../../../composition/archive-transfer');
    const ref = {
      assetId: 'unloaded',
      createdAt: 1,
      location: { kind: 'opfs' as const, objectKey: 'objects/unloaded' },
      mimeType: 'image/png',
      sha256: 'a'.repeat(64),
      size: 4,
    };
    const onObject = vi.fn();
    const collector = createObjectCollector('frozen', createArchivePathAllocator(), {
      refs: new Map([[ref.assetId, ref]]),
      onObject,
    });
    await expect(
      collector.addAsset(
        { get: async () => ({ ...ref, size: 5 }) },
        ref.assetId,
        'original.png',
        'image/png'
      )
    ).rejects.toThrow();
    expect(collector.references).toEqual([]);
    expect(onObject).not.toHaveBeenCalled();
  });
});

it.each(['all', 'selected'] as const)(
  'prepares canonical native roots with runtime-only Chrome and no local configuration reads: %s',
  async (scope) => {
    vi.stubGlobal('chrome', { runtime: { id: 'offscreen-fixture' } });
    try {
      const { buildEffectBundleRootInventory } =
        await vi.importActual<typeof import('./effect-bundles')>('./effect-bundles');
      mocks.buildEffects.mockImplementation(buildEffectBundleRootInventory);
      mocks.db.getAll.mockResolvedValue([]);
      const prepareRoot = vi.fn();
      mocks.buildScenarios.mockImplementation(async (args) => {
        await args.prepareRoot({ rootKind: 'scenario-project', rootId: 'native-scenario' });
        return [{ descriptor: { rootId: 'native-scenario' } }];
      });
      await expect(
        prepareMediaHubBackupRootsFromLibraryV6(createMediaHubBackupExportOptions({ scope }), {
          prepareRoot,
        })
      ).resolves.toBeUndefined();
      expect(prepareRoot).toHaveBeenCalledExactlyOnceWith({
        rootKind: 'scenario-project',
        rootId: 'native-scenario',
      });
      expect(mocks.buildEffects).not.toHaveBeenCalled();
      expect(mocks.listGalleryViews).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  }
);
it('full archive creation refuses unavailable native visual preferences instead of inventing an empty snapshot', async () => {
  vi.stubGlobal('chrome', { runtime: { id: 'offscreen-fixture' } });
  try {
    mocks.db.getAll.mockResolvedValue([]);
    const { buildEffectBundleRootInventory } =
      await vi.importActual<typeof import('./effect-bundles')>('./effect-bundles');
    mocks.buildEffects.mockImplementation(buildEffectBundleRootInventory);
    mocks.db.transaction.mockImplementation(() => {
      throw new Error('Native visual preferences unavailable');
    });
    await expect(
      buildMediaHubBackupExportPlanFromLibraryV6(
        createMediaHubBackupExportOptions({ scope: 'all' })
      )
    ).rejects.toThrow('Native visual preferences unavailable');
  } finally {
    vi.unstubAllGlobals();
  }
});
it.each(['mediaAssetIds', 'scenarioProjectIds', 'videoProjectIds'] as const)(
  'native preparation refuses an absent explicit %s target through canonical selection',
  async (kind) => {
    mocks.db.getAll.mockResolvedValue([]);
    const selected = {
      mediaAssetIds: [],
      scenarioProjectIds: [],
      videoProjectIds: [],
      [kind]: ['missing'],
    };
    await expect(
      prepareMediaHubBackupRootsFromLibraryV6(
        createMediaHubBackupExportOptions({ scope: 'selected', selected }),
        { prepareRoot: vi.fn(), requireSelected: true }
      )
    ).rejects.toThrow('selected backup item');
  }
);

it('does not inspect unrelated visual catalogue for an explicitly selected supported video project', async () => {
  const project = createEmptyVideoProject('Selected supported project');
  project.id = 'selected';
  const entry = createVideoProjectEntry(project);
  mocks.db.getAll.mockResolvedValue([]);
  mocks.buildEffects.mockRejectedValue(
    new Error('Unsupported legacy effect catalog entries: unrelated')
  );
  mocks.buildVideoProjects.mockResolvedValue([
    {
      descriptor: {
        metadataPath: '_sniptale/metadata/video-projects/selected.json',
        rootId: 'selected',
        rootKind: 'video-project',
        objectCount: 0,
        totalBytes: 0,
      },
      load: async () => ({
        metadata: { entry, projectAssets: [], projectExports: [] },
        objects: [],
      }),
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
  const result = await buildMediaHubBackupExportPlanFromLibraryV6(
    createMediaHubBackupExportOptions({
      scope: 'selected',
      selected: { mediaAssetIds: [], scenarioProjectIds: [], videoProjectIds: ['selected'] },
    })
  );
  expect(result.roots).toHaveLength(1);
  expect(mocks.buildEffects).not.toHaveBeenCalled();
});

it.each([false, true])(
  'omits an unreadable stored root only when the frozen Scenario does not borrow it: borrowed=%s',
  async (borrowed) => {
    const unavailable = createMediaLibraryEntry({
      id: 'backup-audio',
      kind: 'audio',
      source: { kind: 'stored-asset', assetId: 'missing-bytes' },
    });
    const failure = new Error('Audio source is unavailable');
    mocks.db.getAll.mockImplementation(async (store: string) =>
      store === MEDIA_LIBRARY_STORE ? [unavailable] : []
    );
    mocks.buildMedia.mockImplementationOnce(async (inventory) => {
      expect(inventory.onRootFailure(inventory.items[0], failure)).toBe(true);
      return [];
    });
    if (borrowed) {
      const id = 'scenario';
      const asset = {
        borrowedMediaId: unavailable.id,
        createdAt: 1,
        galleryAssetId: null,
        height: null,
        id: 'borrowed-audio',
        mimeType: 'audio/wav',
        projectId: id,
        size: 4,
        width: null,
      };
      mocks.buildScenarios.mockResolvedValueOnce([
        {
          descriptor: {
            rootKind: 'scenario-project',
            rootId: id,
            metadataPath: '_sniptale/metadata/scenario.json',
            objectCount: 1,
            totalBytes: 4,
          },
          load: async () => ({
            objects: [],
            metadata: {
              entry: {
                createdAt: 1,
                id,
                project: createGuideProject('Scenario', id, 1),
                updatedAt: 1,
                workspaceRevision: 1,
              },
              assets: [{ entry: asset, objectId: 'source' }],
              exportThumbnails: [],
              exports: [],
              stepDocuments: [],
            },
          }),
        },
      ]);
    }
    const result = buildMediaHubBackupExportPlanFromLibraryV6(
      createMediaHubBackupExportOptions({ scope: 'all' }),
      { allowPartialLibraryBackup: true }
    );
    if (borrowed) await expect(result).rejects.toBe(failure);
    else await expect(result).resolves.toMatchObject({ omittedRootCount: 1 });
  }
);

const borrowedSourcePhases = [
  'inventory',
  'precheck',
  'missing OPFS object',
  'missing OPFS directory',
  'OPFS access refused',
  'OPFS size mismatch',
  'unrelated preparation failure',
] as const;

it.each(borrowedSourcePhases)(
  'validates the borrowed source as a separate admission rule: %s',
  async (phase) => {
    const invalidBinding = phase === 'inventory' || phase === 'precheck';
    const objectFailure =
      phase === 'OPFS size mismatch'
        ? new AssetObjectSizeMismatchError('frozen', 0)
        : new DOMException('OPFS access refused', 'NotAllowedError');
    mocks.readAsset.mockReset();
    if (phase === 'missing OPFS object')
      mocks.readAsset.mockRejectedValue(new DOMException('Object not found', 'NotFoundError'));
    if (phase === 'missing OPFS directory')
      mocks.readAsset.mockRejectedValue(new MissingAssetObjectError('frozen'));
    if (phase === 'OPFS access refused' || phase === 'OPFS size mismatch')
      mocks.readAsset.mockRejectedValue(objectFailure);
    const { buildScenarioProjectRootInventory } =
      await vi.importActual<typeof import('./scenario-projects')>('./scenario-projects');
    const project = createGuideProject('Scenario', 'scenario', 1);
    const montage = createVideoProjectEntryWithMediaClip({
      id: 'consumer',
      source: { kind: 'scenario', scenarioProjectId: project.id },
    });
    const entry = { id: project.id, project, createdAt: 1, updatedAt: 1, workspaceRevision: 0 };
    const source = createMediaLibraryEntry({
      id: 'source',
      kind: 'image',
      source: {
        kind: 'stored-asset',
        assetId: invalidBinding ? 'replacement' : 'frozen',
      },
      mimeType: 'image/png',
      size: 4,
    });
    const child = {
      id: 'borrowed',
      projectId: project.id,
      assetId: 'frozen',
      galleryAssetId: source.id,
      borrowedMediaId: source.id,
      mimeType: source.mimeType,
      size: source.size,
      width: 100,
      height: 50,
      createdAt: 1,
    };
    mocks.db.getAll.mockImplementation(async (store: string) => {
      if (store === MEDIA_LIBRARY_STORE) return [source];
      return store === SCENARIO_PROJECTS_STORE ? [entry] : [];
    });
    mocks.db.getAllFromIndex.mockImplementation(async (store: string) =>
      store === SCENARIO_ASSETS_STORE ? [child] : []
    );
    mocks.db.get.mockImplementation(async (store: string) => {
      if (store === MEDIA_LIBRARY_STORE) return source;
      if (store !== ASSET_REFS_STORE) return undefined;
      return {
        assetId: child.assetId,
        createdAt: 1,
        size: child.size,
        mimeType: child.mimeType,
        sha256: null,
        location: { kind: 'opfs', objectKey: 'objects/frozen' },
      };
    });
    mocks.buildScenarios.mockImplementationOnce(buildScenarioProjectRootInventory);
    const loadMontage = vi.fn();
    mocks.buildVideoProjects.mockImplementationOnce(async ({ onAdmittedProject }) => {
      onAdmittedProject(montage);
      return [{ descriptor: { rootId: montage.id }, load: loadMontage }];
    });

    const preparationError = new Error('Native editor document is unavailable.');
    const prepareRoot = vi.fn(async () => {
      throw preparationError;
    });
    const result = buildMediaHubBackupExportPlanFromLibraryV6(createMediaHubBackupExportOptions(), {
      allowPartialLibraryBackup: true,
      ...(phase === 'inventory' ? {} : { prepareRoot }),
    });
    if (phase === 'OPFS access refused' || phase === 'OPFS size mismatch') {
      await expect(result).rejects.toBe(objectFailure);
      expect(prepareRoot).not.toHaveBeenCalled();
    } else if (phase === 'unrelated preparation failure') {
      await expect(result).rejects.toBe(preparationError);
      expect(prepareRoot).toHaveBeenCalledExactlyOnceWith({
        rootKind: 'scenario-project',
        rootId: project.id,
      });
      expect(mocks.db.get).toHaveBeenCalledWith(ASSET_REFS_STORE, child.assetId);
    } else {
      await expect(result).resolves.toMatchObject({ omittedRootCount: 2, roots: [] });
      expect(prepareRoot).not.toHaveBeenCalled();
      expect(mocks.db.get).toHaveBeenCalledWith(MEDIA_LIBRARY_STORE, source.id);
    }
    if (invalidBinding) expect(mocks.readAsset).not.toHaveBeenCalled();
    else
      expect(mocks.readAsset).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ assetId: child.assetId }),
        source.filename
      );
    expect(loadMontage).not.toHaveBeenCalled();
  }
);

it('records only explicit root keys for selected-scope plans', async () => {
  const selectedPlan = await buildMediaHubBackupExportPlanFromLibraryV6(
    createMediaHubBackupExportOptions({
      scope: 'selected',
      selected: {
        mediaAssetIds: ['shot-1'],
        scenarioProjectIds: ['scenario-1'],
        videoProjectIds: ['montage-1'],
      },
    })
  );
  expect(selectedPlan.explicitRootKeys).toEqual(
    new Set(['media:library-item:shot-1', 'scenario-project:scenario-1', 'video-project:montage-1'])
  );

  const fullPlan = await buildMediaHubBackupExportPlanFromLibraryV6(
    createMediaHubBackupExportOptions({ scope: 'all' })
  );
  expect(fullPlan.explicitRootKeys).toBeUndefined();
});
