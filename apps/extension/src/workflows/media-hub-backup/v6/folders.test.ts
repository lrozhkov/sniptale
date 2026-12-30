import { describe, expect, it } from 'vitest';
import { createPersistedEditorDocumentFixture } from '../../../composition/persistence/document-assets/test-support';
import { createEditorDocumentFixture } from '../../../editor/document/page-session/document.test-support';
import {
  emptyFolderSnapshot,
  folderItemKey,
  MAX_FOLDER_DEPTH,
  type FolderItem,
  type FolderSnapshot,
} from '../../../features/media-hub/folders/model';
import { createGuideProject } from '../../../features/scenario/project/public';
import { assertMetadataJson, parseBoundedJson, parseManifestV6 } from './codec';
import type { ArchiveLibraryFolders, MediaHubBackupRootInventoryItem } from './contracts';
import { buildMediaHubBackupExportPlanV6 } from './export';
import {
  assertArchiveFolderItems,
  collectArchiveFolderItems,
  estimateArchiveFolderCount,
  planArchiveFolders,
  selectArchiveFolderMembers,
} from './folders';
import { createMediaHubBackupExportOptions } from './options';
import { encodePortableEditorDocument } from './root-codecs/editor-document';
import { encodePortableScenarioProjectEntry } from './root-codecs/projects';

const child: FolderItem = { kind: 'scenario-export', id: 'one', projectId: 'guide' };
const folder = { id: 'folder', tree: 'files' as const, name: 'Report', parentId: null };
const media = { kind: 'media' as const, id: 'source' };
const placement = { item: child, folderId: folder.id };
const section: ArchiveLibraryFolders = {
  version: 1,
  scope: 'selected',
  folders: [folder],
  placements: [placement],
};

function snapshot(): FolderSnapshot {
  const revision = 'private-revision';
  return {
    ...emptyFolderSnapshot(),
    folders: [
      { ...folder, revision },
      { ...folder, revision, id: 'branch', name: 'Branch', parentId: folder.id },
      { ...folder, revision, id: 'empty', name: 'Empty', parentId: 'branch' },
      { ...folder, revision, id: 'other', name: 'Private' },
      { ...folder, revision, id: 'projects', name: 'Private project', tree: 'projects' },
    ],
    placements: [
      { item: child, folderId: 'branch', revision },
      { item: { ...child, id: 'two' }, folderId: 'other', revision },
      { item: { kind: 'scenario-project', id: 'guide' }, folderId: 'projects', revision },
      { item: media, folderId: 'other', revision },
    ],
  };
}

function root(
  rootId: string,
  metadata: unknown,
  rootKind: 'media' | 'scenario-project' = 'media'
): MediaHubBackupRootInventoryItem {
  assertMetadataJson(metadata);
  return {
    descriptor: {
      rootId,
      totalBytes: 0,
      objectCount: 0,
      metadataPath: '_sniptale/metadata/' + rootId,
      ...(rootKind === 'media'
        ? { rootKind, mediaSubtype: 'library-item' as const }
        : { rootKind }),
    },
    summary: {
      draftCount: 0,
      recordingCount: 0,
      sourceMetadataCount: 0,
      telemetryCount: 0,
      thumbnailCount: 0,
      webSnapshotCount: 0,
    },
    load: async () => ({ metadata, objects: [] }),
  };
}

function roots() {
  return [
    root('source', {
      entry: { id: 'source', tags: [], source: { kind: 'screenshot' } },
      originalObjectId: 'bytes',
    }),
    root(
      'guide',
      {
        entry: encodePortableScenarioProjectEntry({
          id: 'guide',
          project: createGuideProject('Guide', 'guide', 1),
          createdAt: 1,
          updatedAt: 1,
          workspaceRevision: 1,
        }),
        assets: [],
        exportThumbnails: [],
        stepDocuments: [],
        exports: ['one', 'two'].map((id) => ({
          id,
          projectId: 'guide',
          format: 'html',
          filename: id + '.html',
          size: 4,
          createdAt: 1,
          html: { mode: 'guide', objectId: 'body-' + id },
        })),
      },
      'scenario-project'
    ),
  ];
}

describe('Library folder projection', () => {
  const options = createMediaHubBackupExportOptions({
    scope: 'selected',
    folderItems: [child],
    selected: { mediaAssetIds: [], scenarioProjectIds: ['guide'], videoProjectIds: [] },
  });

  it('keeps only the selected Scenario export path alongside its sibling, source and project', async () => {
    const data = snapshot();
    const { libraryFolders } = await planArchiveFolders(data, options, roots());
    expect(estimateArchiveFolderCount(data, options)).toBe(2);
    expect(libraryFolders).toEqual({
      ...section,
      folders: [folder, { ...folder, id: 'branch', name: 'Branch', parentId: folder.id }],
      placements: [{ item: child, folderId: 'branch' }],
    });
    expect(selectArchiveFolderMembers(libraryFolders!, new Set(), new Set())).toBeUndefined();
    await expect(
      planArchiveFolders(data, { ...options, folderItems: [media] }, roots())
    ).rejects.toThrow('outside the selection');
    await expect(
      planArchiveFolders(data, { ...options, folderItems: [{ ...child, id: 'deleted' }] }, roots())
    ).rejects.toThrow('export changed');
    await expect(
      planArchiveFolders(
        emptyFolderSnapshot(),
        { ...options, folderItems: [{ ...child, id: 'deleted' }] },
        roots()
      )
    ).rejects.toThrow('export changed');
  });

  it('keeps an explicit subtree, even if its only file is omitted later', async () => {
    const explicit = { ...options, folderIds: ['branch'] };
    const { libraryFolders, explicitBranches } = await planArchiveFolders(
      snapshot(),
      explicit,
      roots()
    );
    expect(estimateArchiveFolderCount(snapshot(), explicit)).toBe(3);
    const remaining = selectArchiveFolderMembers(libraryFolders!, new Set(), explicitBranches);
    expect(remaining?.placements).toEqual([]);
    expect(remaining?.folders.map((row) => row.id)).toEqual([folder.id, 'branch', 'empty']);
  });

  it('keeps all eligible identities and strips local revisions from both trees', async () => {
    const { libraryFolders } = await planArchiveFolders(
      snapshot(),
      createMediaHubBackupExportOptions(),
      roots()
    );
    expect(libraryFolders?.folders).toHaveLength(5);
    expect(libraryFolders?.placements).toHaveLength(4);
    expect(JSON.stringify(libraryFolders)).not.toContain('private-revision');
  });

  it('distinguishes an image project from a hidden original and rejects a different child owner', () => {
    const members = new Set<string>();
    const original = {
      id: media.id,
      kind: 'screenshot',
      mimeType: 'image/png',
      tags: [],
      source: { kind: 'screenshot' },
      lifecycle: { storageClass: 'library' },
    };
    collectArchiveFolderItems(members, root(media.id, {}).descriptor, {
      entry: original,
      originalObjectId: 'bytes',
      savedIndependently: false,
    });
    collectArchiveFolderItems(members, root('image', {}).descriptor, {
      entry: { ...original, id: 'image' },
      originalObjectId: 'bytes',
      linkedSourceMediaId: media.id,
      workspace: {
        aggregateId: 'image',
        document: encodePortableEditorDocument({
          document: createPersistedEditorDocumentFixture(createEditorDocumentFixture(), 'source'),
          objectsByAssetId: new Map([['source', 'workspace']]),
        }),
      },
    });
    expect([...members]).toEqual([folderItemKey({ kind: 'image-project', id: 'image' })]);
    members.add(folderItemKey({ ...child, projectId: 'different' }));
    expect(() => assertArchiveFolderItems(section, members)).toThrow('does not match');
  });

  it('records a Montage and its own exports without claiming hidden inputs or shared media twice', () => {
    const members = new Set<string>();
    collectArchiveFolderItems(
      members,
      {
        rootKind: 'video-project',
        rootId: 'montage',
        totalBytes: 0,
        objectCount: 0,
        metadataPath: '_sniptale/metadata/video-projects/montage.json',
      },
      {
        entry: {
          id: 'montage',
          project: { assets: [{ source: { kind: 'project-asset', projectAssetId: 'internal' } }] },
        },
        projectAssets: [
          {
            entry: { id: 'internal' },
            filename: 'input',
            objectId: 'input',
            publishToLibrary: false,
          },
        ],
        projectExports: [
          { entry: { id: 'local' }, objectId: 'local' },
          { entry: { id: 'saved' }, objectId: 'saved', libraryMediaId: 'export:saved' },
        ],
      }
    );
    expect([...members]).toEqual([
      folderItemKey({ kind: 'video-project', id: 'montage' }),
      folderItemKey({ kind: 'media', id: 'export:local' }),
    ]);
  });
});

describe('Library folder manifest admission', () => {
  const manifest = {
    ...buildMediaHubBackupExportPlanV6({
      roots: [],
      libraryFolders: section,
      privacy: {
        includeSourceMetadata: false,
        includeTelemetry: false,
        includeWebSnapshots: false,
      },
    }).manifest,
    sharedObjects: [],
  };
  it('requires an exact v8 section and preserves the UTF-8 byte limit', () => {
    expect(parseManifestV6(manifest).libraryFolders).toEqual(section);
    expect(() => parseManifestV6({ ...manifest, layout: 'library-folders-v7' })).toThrow();
    const { libraryFolders: _removed, ...withoutFolders } = manifest;
    expect(() => parseManifestV6(withoutFolders)).toThrow();
    expect(
      parseManifestV6({ ...withoutFolders, layout: 'library-folders-v7' }).libraryFolders
    ).toBeUndefined();
    expect(() =>
      parseBoundedJson(JSON.stringify({ ...manifest, padding: '中'.repeat(1_400_000) }))
    ).toThrow('byte budget');
  });

  it.each([
    { version: 2 },
    { scope: 'support' },
    { localKey: 'secret' },
    { folders: [{ ...folder, name: '../other' }] },
    { folders: [{ ...folder, revision: 'local' }] },
    { folders: [folder, folder] },
    { folders: [folder, { ...folder, id: 'other', name: 'REPORT' }] },
    { folders: [{ ...folder, parentId: folder.id }] },
    { folders: [{ ...folder, tree: 'projects' }] },
    {
      folders: Array.from({ length: MAX_FOLDER_DEPTH + 1 }, (_, index) => ({
        ...folder,
        id: String(index),
        parentId: index ? String(index - 1) : null,
      })),
      placements: [],
    },
    { placements: [placement, placement] },
    { placements: [placement, { ...placement, item: { ...child, projectId: 'other' } }] },
    { placements: [{ ...placement, folderId: 'missing' }] },
    { placements: [{ ...placement, item: { kind: 'scenario-export', id: 'one' } }] },
    { placements: [{ ...placement, item: { ...media, projectId: 'other' } }] },
  ])('refuses malformed folder metadata %#', (invalid) => {
    expect(() =>
      parseManifestV6({ ...manifest, libraryFolders: { ...section, ...invalid } })
    ).toThrow();
  });
});
