import { rowReferenceKey } from '../infrastructure/indexed-db/row-index-contract';
import { createVideoProjectEntryWithMediaClip } from '../projects/index.test-support';
import { describe, expect, it, vi } from 'vitest';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import type { AggregatePresentationEntry } from '../aggregate-presentations/contracts';
import { createPersistedEditorDocumentFixture } from '../document-assets/test-support';
import type { MediaThumbnailEntry } from '../media-library/contracts';
import type { ScenarioExportEntry, StoredScenarioStepEditorDocumentEntry } from './contracts';
import { putScenarioProjectBackupRestore } from './backup-restore';
import {
  stores,
  projectEntry,
  operation,
  ref,
  restoreTransaction,
} from './backup-restore.test-support';

describe('scenario project backup restore adapter', () => {
  it('closes an imported field group while preserving the restored content and saved versions', async () => {
    const target = stores();
    const entry = {
      ...projectEntry(),
      lastAcceptedActionId: '00000000-0000-4000-8000-000000000001',
    };
    await putScenarioProjectBackupRestore({
      operation: operation(),
      root: { assets: [], entry, exportThumbnails: [], exports: [], stepDocuments: [] },
      stores: target,
      tx: restoreTransaction(target),
      strategy: 'duplicate',
    });
    expect(target.projects.put).toHaveBeenCalledOnce();
    expect(vi.mocked(target.projects.put).mock.calls[0]?.[0]).not.toHaveProperty(
      'lastAcceptedActionId'
    );
    expect(vi.mocked(target.projects.put).mock.calls[0]?.[0]).toMatchObject({
      project: entry.project,
      workspaceRevision: entry.workspaceRevision,
    });
  });
  it('restores a legacy temporary scenario as permanent without changing its content or trash marker', async () => {
    const target = stores();
    const entry = {
      ...projectEntry(),
      lifecycle: {
        savedAt: null,
        storageClass: 'temporary' as const,
        trashedAt: 50,
        updatedAt: 1,
      },
    };
    vi.spyOn(Date, 'now').mockReturnValue(999);

    await putScenarioProjectBackupRestore({
      operation: operation(),
      root: { assets: [], entry, exportThumbnails: [], exports: [], stepDocuments: [] },
      stores: target,
      tx: restoreTransaction(target),
      strategy: 'duplicate',
    });

    expect(target.projects.put).toHaveBeenCalledWith({
      ...entry,
      lifecycle: {
        savedAt: 999,
        storageClass: 'library',
        trashedAt: 50,
        updatedAt: 999,
      },
    });
  });
  it('publishes prepared scenario assets and metadata through caller stores', async () => {
    const target = stores();
    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        root: {
          assets: [
            {
              entry: {
                assetId: 'local',
                createdAt: 1,
                galleryAssetId: null,
                height: 1,
                id: 'asset',
                mimeType: 'image/png',
                projectId: 'project',
                size: 1,
                width: 1,
              },
              ref,
            },
          ],
          entry: projectEntry(),
          exportThumbnails: [],
          exports: [],
          stepDocuments: [],
        },
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'replace',
      })
    ).resolves.toEqual({ conflicted: false, imported: true });
    expect(target.projects.put).toHaveBeenCalled();
    expect(target.refs.put).toHaveBeenCalledWith(ref);
  });

  it('rejects replace when a child belongs to another scenario root', async () => {
    const target = stores();
    target.assets.get = vi.fn(async () => ({
      assetId: 'other',
      createdAt: 1,
      galleryAssetId: null,
      height: 1,
      id: 'asset',
      mimeType: 'image/png',
      projectId: 'other-project',
      size: 1,
      width: 1,
    }));
    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        root: {
          assets: [
            {
              entry: {
                assetId: 'local',
                createdAt: 1,
                galleryAssetId: null,
                height: 1,
                id: 'asset',
                mimeType: 'image/png',
                projectId: 'project',
                size: 1,
                width: 1,
              },
              ref,
            },
          ],
          entry: projectEntry(),
          exportThumbnails: [],
          exports: [],
          stepDocuments: [],
        },
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'replace',
      })
    ).rejects.toThrow('belongs to another root');
  });

  it('rejects replace when an export belongs to another scenario root', async () => {
    const target = stores();
    target.projects.get = vi.fn(async () => projectEntry());
    target.exports.get = vi.fn(
      async () =>
        ({
          createdAt: 1,
          filename: 'existing.html',
          format: 'html',
          id: 'export',
          projectId: 'other-project',
          size: 1,
        }) satisfies ScenarioExportEntry
    );
    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        root: {
          assets: [],
          entry: projectEntry(),
          exportThumbnails: [],
          exports: [
            {
              createdAt: 1,
              filename: 'export.html',
              format: 'html',
              id: 'export',
              projectId: 'project',
              size: 1,
            },
          ],
          stepDocuments: [],
        },
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'replace',
      })
    ).rejects.toThrow('Scenario export belongs to another root');
    expect(target.exports.put).not.toHaveBeenCalled();
    expect(target.projects.put).not.toHaveBeenCalled();
    expect(target.owners.delete).not.toHaveBeenCalled();
  });

  it('rejects replace when an editor document belongs to another scenario root', async () => {
    const target = stores();
    const document = {
      createdAt: 1,
      document: createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'local'),
      projectId: 'project',
      stepId: 'step',
      updatedAt: 1,
    } satisfies StoredScenarioStepEditorDocumentEntry;
    target.stepDocuments.get = vi.fn(async () => ({ ...document, projectId: 'other-project' }));
    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        root: {
          assets: [],
          entry: projectEntry(),
          exportThumbnails: [],
          exports: [],
          stepDocuments: [{ entry: document, refs: [ref] }],
        },
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'replace',
      })
    ).rejects.toThrow('Scenario editor document belongs to another root');
  });

  it('skips a complete root when a child identity already exists', async () => {
    const target = stores();
    target.exports.get = vi.fn(
      async () =>
        ({
          createdAt: 1,
          filename: 'existing.html',
          format: 'html',
          id: 'export',
          projectId: 'project',
          size: 1,
        }) satisfies ScenarioExportEntry
    );

    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        root: {
          assets: [],
          entry: projectEntry(),
          exportThumbnails: [],
          exports: [
            {
              createdAt: 1,
              filename: 'export.html',
              format: 'html',
              id: 'export',
              projectId: 'project',
              size: 1,
            },
          ],
          stepDocuments: [],
        },
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'skip',
      })
    ).resolves.toEqual({ conflicted: true, imported: false });
    expect(target.projects.put).not.toHaveBeenCalled();
  });
});

describe('scenario project backup restore atomic publication', () => {
  it('rejects a duplicate conflict that changed after preflight', async () => {
    const target = stores();
    target.projects.get = vi.fn(async () => projectEntry());
    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        root: {
          assets: [],
          entry: projectEntry(),
          exportThumbnails: [],
          exports: [],
          stepDocuments: [],
        },
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'duplicate',
      })
    ).rejects.toThrow('conflict changed after preflight');
  });

  it('rejects a prepared editor document with a missing asset ref', async () => {
    const target = stores();
    const document = {
      createdAt: 1,
      document: createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'source'),
      projectId: 'project',
      stepId: 'step',
      updatedAt: 1,
    } satisfies StoredScenarioStepEditorDocumentEntry;

    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        root: {
          assets: [],
          entry: projectEntry(),
          exportThumbnails: [],
          exports: [],
          stepDocuments: [{ entry: document, refs: [] }],
        },
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'replace',
      })
    ).rejects.toThrow('Scenario editor asset ref is missing: source.');
  });

  it('publishes editor assets and all scenario sidecars', async () => {
    const target = stores();
    const document = {
      createdAt: 1,
      document: createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'local'),
      projectId: 'project',
      stepId: 'step',
      updatedAt: 1,
    } satisfies StoredScenarioStepEditorDocumentEntry;
    const thumbnail = {
      assetId: 'scenario:project',
      blob: new Blob(['thumb']),
      createdAt: 1,
      height: 1,
      updatedAt: 1,
      width: 1,
    } satisfies MediaThumbnailEntry;
    const presentation = {
      aggregateId: 'project',
      aggregateKind: 'scenario' as const,
      presentationRevision: 1,
      thumbnailBlob: new Blob(['presentation']),
      updatedAt: 1,
    } satisfies AggregatePresentationEntry;
    const exportEntry = {
      createdAt: 1,
      filename: 'export.html',
      format: 'html' as const,
      id: 'export',
      projectId: 'project',
      size: 1,
    } satisfies ScenarioExportEntry;

    await putScenarioProjectBackupRestore({
      operation: operation(),
      root: {
        assets: [],
        entry: projectEntry(),
        exportThumbnails: [thumbnail],
        exports: [exportEntry],
        presentation,
        stepDocuments: [{ entry: document, refs: [ref] }],
        thumbnail,
      },
      stores: target,
      tx: restoreTransaction(target),
      strategy: 'replace',
    });

    expect(target.stepDocuments.put).toHaveBeenCalledWith(document);
    expect(target.exports.put).toHaveBeenCalledWith(exportEntry);
    expect(target.thumbnails.put).toHaveBeenCalledWith(thumbnail);
    expect(target.presentations.put).toHaveBeenCalledWith(presentation);
  });

  it('replaces the complete existing scenario graph and records orphaned asset bytes', async () => {
    const target = stores();
    const existing = { ...projectEntry(), workspaceRevision: 17 };
    const document = {
      createdAt: 1,
      document: createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'document'),
      projectId: 'project',
      stepId: 'step',
      updatedAt: 1,
    } satisfies StoredScenarioStepEditorDocumentEntry;
    const existingAsset = {
      assetId: 'asset-object',
      createdAt: 1,
      galleryAssetId: null,
      height: 1,
      id: 'asset',
      mimeType: 'image/png',
      projectId: 'project',
      size: 1,
      width: 1,
    };
    const existingExport = {
      createdAt: 1,
      filename: 'old.html',
      format: 'html' as const,
      id: 'old-export',
      projectId: 'project',
      size: 1,
    } satisfies ScenarioExportEntry;
    target.projects.get = vi.fn(async () => existing);
    target.assets.index = vi.fn(() => ({ getAll: vi.fn(async () => [existingAsset]) }));
    target.stepDocuments.index = vi.fn(() => ({ getAll: vi.fn(async () => [document]) }));
    target.exports.index = vi.fn(() => ({ getAll: vi.fn(async () => [existingExport]) }));
    const pendingDelete = operation();

    await expect(
      putScenarioProjectBackupRestore({
        operation: pendingDelete,
        root: {
          assets: [],
          entry: projectEntry(),
          exportThumbnails: [],
          exports: [],
          stepDocuments: [],
        },
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'replace',
      })
    ).resolves.toEqual({ conflicted: true, imported: true });

    expect(target.assets.delete).toHaveBeenCalledWith('asset');
    expect(target.stepDocuments.delete).toHaveBeenCalledWith('step');
    expect(target.exports.delete).toHaveBeenCalledWith('old-export');
    expect(target.projects.delete).not.toHaveBeenCalled();
    expect(target.projects.put).toHaveBeenCalledWith(
      expect.objectContaining({ id: existing.id, workspaceRevision: 18 })
    );
    expect(pendingDelete.assetIds).toEqual(expect.arrayContaining(['asset-object', 'document']));
  });
});

it.each([2, 3, 99])(
  'skips an unreadable version %i row and refuses duplicate and replacement without writing',
  async (version) => {
    const target = stores();
    target.projects.get = vi.fn(async () => ({ id: 'project', project: { version } }));
    const root = {
      assets: [],
      entry: projectEntry(),
      exportThumbnails: [],
      exports: [],
      stepDocuments: [],
    };
    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        root,
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'skip',
      })
    ).resolves.toEqual({ conflicted: true, imported: false });
    expect(target.projects.put).not.toHaveBeenCalled();
    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        root,
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'duplicate',
      })
    ).rejects.toThrow('conflict changed after preflight');
    expect(target.projects.put).not.toHaveBeenCalled();
    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        root,
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'replace',
      })
    ).rejects.toThrow('Invalid scenario project cannot be replaced safely.');
    expect(target.projects.put).not.toHaveBeenCalled();
  }
);

it('restores an export catalogue with its independent Trash marker intact', async () => {
  const target = stores();
  const entry: ScenarioExportEntry = {
    id: 'export',
    projectId: 'project',
    format: 'html',
    filename: 'guide.html',
    createdAt: 1,
    size: 42,
    trashState: { updatedAt: 2, trashedAt: 3 },
  };
  await putScenarioProjectBackupRestore({
    operation: operation(),
    root: {
      assets: [],
      entry: projectEntry(),
      exportThumbnails: [],
      exports: [entry],
      stepDocuments: [],
    },
    stores: target,
    tx: restoreTransaction(target),
    strategy: 'replace',
  });
  expect(target.exports.put).toHaveBeenCalledWith(entry);
});

it.each(['old-export', 'restored-export'])('replaces HTML body ownership for %s', async (id) => {
  const target = stores();
  const old = {
    id: 'old-export',
    projectId: 'project',
    filename: 'old.html',
    format: 'html' as const,
    createdAt: 1,
    size: 4,
    html: { mode: 'guide' as const, assetId: 'old-body' },
  };
  target.projects.get = vi.fn(async () => projectEntry());
  target.exports.get = vi.fn(async (key: IDBValidKey) => (key === old.id ? old : undefined));
  target.exports.index = vi.fn(() => ({ getAll: vi.fn(async () => [old]) }));
  target.owners.get = vi.fn(async () => ({
    ownerKind: 'scenario-export',
    ownerId: old.id,
    role: 'body',
    assetId: 'old-body',
  }));
  const htmlRef = {
    ...ref,
    assetId: 'restored-body',
    location: { kind: 'opfs' as const, objectKey: 'objects/restored-body' },
    mimeType: 'text/html',
    size: 4,
  };
  const restored = {
    ...old,
    id,
    filename: 'renamed.html',
    html: { mode: 'tour' as const, assetId: htmlRef.assetId },
  };
  const deletion = operation();
  await putScenarioProjectBackupRestore({
    stores: target,
    tx: restoreTransaction(target),
    strategy: 'replace',
    operation: deletion,
    root: {
      entry: projectEntry(),
      assets: [],
      exports: [restored],
      exportRefs: [htmlRef],
      exportThumbnails: [],
      stepDocuments: [],
    },
  });
  expect(target.owners.delete).toHaveBeenCalledWith(['scenario-export', old.id, 'body']);
  if (id === old.id) expect(target.exports.delete).not.toHaveBeenCalled();
  else expect(target.exports.delete).toHaveBeenCalledExactlyOnceWith(old.id);
  expect(deletion.assetIds).toEqual(['old-body']);
  expect(target.refs.put).toHaveBeenCalledWith(htmlRef);
  expect(target.owners.put).toHaveBeenCalledWith({
    ownerKind: 'scenario-export',
    ownerId: restored.id,
    role: 'body',
    assetId: htmlRef.assetId,
  });
  expect(target.exports.put).toHaveBeenCalledWith(restored);
});

it.each(['document', 'asset', 'export'] as const)(
  'refuses malformed existing %s before replacing the scenario',
  async (kind) => {
    const target = stores();
    target.projects.get = vi.fn(async () => projectEntry());
    const childStore =
      kind === 'document'
        ? target.stepDocuments
        : kind === 'asset'
          ? target.assets
          : target.exports;
    childStore.index = vi.fn(() => ({
      getAll: vi.fn(async () => [{ id: 'broken', stepId: 'broken', projectId: 'project' }]),
    }));
    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        root: {
          assets: [],
          entry: projectEntry(),
          exports: [],
          exportThumbnails: [],
          stepDocuments: [],
        },
        stores: target,
        tx: restoreTransaction(target),
        strategy: 'replace',
      })
    ).rejects.toThrow();
    expect(target.projects.delete).not.toHaveBeenCalled();
    expect(target.owners.delete).not.toHaveBeenCalled();
  }
);

it.each([false, true])(
  'retains canonical byte collision refusal for borrowed=%s resources',
  async (borrowed) => {
    const target = stores();
    const { createMediaLibraryEntry } = await import('../projects/index.test-support');
    const media = createMediaLibraryEntry({
      id: 'scenario-asset:child',
      source: { kind: 'stored-asset', assetId: 'independent-bytes' },
    });
    const base = restoreTransaction(target);
    const tx = {
      objectStore: (name: Parameters<typeof base.objectStore>[0]) =>
        name === 'media_library' ? { get: async () => media } : base.objectStore(name),
    } as unknown as Parameters<typeof putScenarioProjectBackupRestore>[0]['tx'];
    await expect(
      putScenarioProjectBackupRestore({
        operation: operation(),
        strategy: 'replace',
        stores: target,
        tx,
        root: {
          entry: projectEntry(),
          assets: [
            {
              ref,
              entry: {
                id: 'child',
                projectId: 'project',
                assetId: ref.assetId,
                galleryAssetId: borrowed ? media.id : null,
                ...(borrowed ? { borrowedMediaId: media.id } : {}),
                mimeType: ref.mimeType,
                size: ref.size,
                width: 1,
                height: 1,
                createdAt: 1,
              },
            },
          ],
          exports: [],
          exportThumbnails: [],
          stepDocuments: [],
        },
      })
    ).rejects.toThrow('Scenario replacement cannot overwrite an independent Library identity');
    expect(target.projects.put).not.toHaveBeenCalled();
    expect(target.assets.put).not.toHaveBeenCalled();
    expect(target.owners.put).not.toHaveBeenCalled();
  }
);

it('pins a restored scenario source only after accepting its parent', async () => {
  const { createGuideStep, createGuideImageBlock } =
    await import('../../../features/scenario/project/factories');
  const { createMediaLibraryEntry } = await import('../projects/index.test-support');
  const entry = projectEntry();
  const step = createGuideStep('Imported');
  step.blocks = [
    createGuideImageBlock({
      id: 'block',
      assetId: 'child',
      width: 1,
      height: 1,
      source: { kind: 'import', filename: 'image.png' },
    }),
  ];
  entry.project.items = [step];
  const asset = {
    id: 'child',
    projectId: entry.id,
    assetId: 'local',
    galleryAssetId: 'original',
    mimeType: 'image/png',
    width: 1,
    height: 1,
    size: 1,
    createdAt: 1,
  };
  const media = createMediaLibraryEntry({
    id: 'original',
    lifecycle: { storageClass: 'temporary', savedAt: null, updatedAt: 1 },
  });
  for (const strategy of ['skip', 'replace'] as const) {
    const target = stores();
    target.projects.get = vi.fn(async () => entry);
    target.assets.get = vi.fn(async () => asset);
    const base = restoreTransaction(target);
    const put = vi.fn();
    const tx = {
      objectStore: (name: Parameters<typeof base.objectStore>[0]) =>
        name === 'media_library' ? { get: async () => media, put } : base.objectStore(name),
    } as typeof base;
    await putScenarioProjectBackupRestore({
      stores: target,
      tx,
      strategy,
      operation: operation(),
      root: {
        entry,
        assets: [{ entry: asset, ref }],
        exports: [],
        exportThumbnails: [],
        stepDocuments: [],
      },
    });
    if (strategy === 'skip') expect(put).not.toHaveBeenCalled();
    else
      expect(put).toHaveBeenCalledWith(
        expect.objectContaining({
          id: media.id,
          lifecycle: expect.objectContaining({ storageClass: 'library' }),
        })
      );
  }
});

it.each(
  ['exact', 'child', 'ref', 'owner'].flatMap((binding) =>
    ['current', 'history-only'].map((mode) => ({ binding, mode }))
  )
)(
  'uses child-only indexed admission for $mode and checks the $binding replacement binding',
  async ({ binding, mode }) => {
    const target = stores();
    const current = {
      id: 'child',
      projectId: 'project',
      assetId: ref.assetId,
      galleryAssetId: 'frozen-origin',
      mimeType: ref.mimeType,
      size: ref.size,
      width: 1,
      height: 1,
      createdAt: 1,
    };
    target.projects.get = vi.fn(async () => projectEntry());
    target.assets.get = vi.fn(async () => current);
    target.assets.index = vi.fn(() => ({ getAll: vi.fn(async () => [current]) }));
    target.refs.get = vi.fn(async () => ref);
    target.owners.get = vi.fn(async () => ({
      ownerKind: 'scenario-asset',
      ownerId: binding === 'owner' ? 'other-child' : current.id,
      role: 'body',
      assetId: current.assetId,
    }));
    const video = createVideoProjectEntryWithMediaClip();
    video.project.assets[0]!.source = { kind: 'scenario-asset', scenarioAssetId: current.id };
    const rootOnly = {
      ...video,
      id: 'root-only',
      project: {
        ...video.project,
        id: 'root-only',
        name: 123,
        assets: [],
        source: { kind: 'scenario', scenarioProjectId: 'project' },
      },
    };
    if (mode === 'history-only') {
      video.project = { ...video.project, assets: [], clips: [] };
      video.history = {
        version: 1,
        epoch: 'epoch',
        past: [],
        future: [{ assetId: 'inverse' }],
        sources: [{ kind: 'scenario-asset', id: current.id }],
      };
    }
    const queries = vi.fn();
    const result = putScenarioProjectBackupRestore({
      operation: operation(),
      strategy: 'replace',
      preserveVideoProjectSources: true,
      stores: target,
      tx: restoreTransaction(target, [rootOnly, video], queries),
      root: {
        entry: projectEntry(),
        exports: [],
        exportThumbnails: [],
        stepDocuments: [],
        assets: [
          {
            entry: { ...current, ...(binding === 'child' ? { width: 2 } : {}) },
            ref: { ...ref, ...(binding === 'ref' ? { sha256: 'a'.repeat(64) } : {}) },
          },
        ],
      },
    });
    if (binding === 'exact') {
      await expect(result).resolves.toEqual({ conflicted: true, imported: true });
      expect(target.assets.delete).not.toHaveBeenCalled();
      expect(target.owners.delete).not.toHaveBeenCalled();
    } else {
      await expect(result).rejects.toThrow(
        'Scenario replacement would change a required video project source'
      );
      expect(target.projects.delete).not.toHaveBeenCalled();
      expect(target.assets.delete).not.toHaveBeenCalled();
    }
    expect(queries).toHaveBeenCalledWith(rowReferenceKey('scenario-asset', current.id));
    expect(queries).not.toHaveBeenCalledWith(rowReferenceKey('scenario-project', 'project'));
  }
);
