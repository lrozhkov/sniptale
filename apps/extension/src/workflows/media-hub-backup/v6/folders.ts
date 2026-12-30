import type { RampFormat } from '../../../features/video/review/speed-ramp-storage';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { ArchiveRootDescriptor } from '../../../composition/archive-transfer';
import {
  folderItemKey,
  indexFolders,
  parseFolderItem,
  type FolderItem,
  type FolderSnapshot,
} from '../../../features/media-hub/folders/model';
import type {
  ArchiveLibraryFolders,
  MediaHubBackupExportOptions,
  MediaHubBackupRootInventoryItem,
} from './contracts';
import { parsePortableMediaMetadata } from './root-codecs/media';
import {
  parsePortableScenarioProjectMetadata,
  parsePortableVideoProjectMetadata,
} from './root-codecs/projects';

/** Match the identities published by each root, including the children of a Scenario. */
export function collectArchiveFolderItems(
  members: Set<string>,
  descriptor: ArchiveRootDescriptor,
  metadata: unknown,
  reader?: RampFormat
): void {
  const id = descriptor.rootId;
  const add = (item: FolderItem) => {
    const key = folderItemKey(item);
    if (members.has(key)) throw new Error('Media backup folder item is duplicated.');
    members.add(key);
  };
  if (descriptor.rootKind === 'media') {
    if (descriptor.mediaSubtype !== 'library-item') return;
    const media = parsePortableMediaMetadata(metadata, { allowLibraryRelationships: true, reader });
    if (media.entry.id !== id) throw new Error('Media backup folder item identity changed.');
    if (media.linkedSourceMediaId) {
      add({ kind: media.workspace ? 'image-project' : 'video-review', id });
    } else if (
      media.savedIndependently !== false &&
      media.entry.lifecycle?.storageClass !== 'temporary'
    ) {
      add({ kind: 'media', id });
    }
    return;
  }
  if (descriptor.rootKind === 'video-project') {
    const project = parsePortableVideoProjectMetadata(metadata);
    if (project.entry.id !== id) throw new Error('Media backup folder item identity changed.');
    if (project.entry.lifecycle?.storageClass !== 'temporary') add({ kind: 'video-project', id });
    for (const asset of project.projectAssets) {
      if (!asset.libraryMediaId && asset.publishToLibrary !== false)
        add({ kind: 'media', id: `project-asset:${asset.entry.id}` });
    }
    for (const child of project.projectExports) {
      if (!child.libraryMediaId) add({ kind: 'media', id: `export:${child.entry.id}` });
    }
    return;
  }
  const scenario = parsePortableScenarioProjectMetadata(metadata);
  if (scenario.entry.id !== id) throw new Error('Media backup folder item identity changed.');
  if (
    scenario.entry.lifecycle?.storageClass === 'temporary' ||
    (isRecord(scenario.entry.project) && scenario.entry.project['purpose'] === 'step-template')
  )
    return;
  add({ kind: 'scenario-project', id });
  for (const child of scenario.exports) {
    if (child.projectId !== id) throw new Error('Media backup folder item parent changed.');
    add({ kind: 'scenario-export', id: child.id, projectId: id });
  }
}

/** The metadata of every placed item must survive export and pass inspection before staging. */
export function assertArchiveFolderItems(
  section: ArchiveLibraryFolders | undefined,
  members: ReadonlySet<string>
): void {
  if (section?.placements.some(({ item }) => !members.has(folderItemKey(item))))
    throw new Error('Media backup placement does not match an archived item.');
}

function selectedBranches(snapshot: FolderSnapshot, roots: readonly string[]) {
  const index = indexFolders(snapshot);
  const ids = new Set<string>();
  const pending = new Set(roots);
  for (const id of pending) {
    const folder = index.byId.get(id);
    if (!folder) throw new Error('Selected media backup folder is unavailable.');
    for (const parent of index.path(folder.id)) ids.add(parent.id);
    for (const child of index.children(folder.tree, id)) pending.add(child.id);
  }
  return ids;
}

function selectedFolderItems(options: MediaHubBackupExportOptions) {
  const media = new Set(options.selected?.mediaAssetIds);
  const projects = new Set(options.selected?.videoProjectIds);
  const scenarios = new Set(options.selected?.scenarioProjectIds);
  const items = new Map<string, FolderItem>();
  for (const raw of options.folderItems ?? []) {
    const item = parseFolderItem(raw);
    if (!item) throw new Error('Selected media backup item is invalid.');
    const selected =
      item.kind === 'video-project'
        ? projects.has(item.id)
        : item.kind === 'scenario-project' || item.kind === 'scenario-export'
          ? scenarios.has(item.projectId ?? item.id)
          : media.has(item.id);
    if (!selected) throw new Error('Media backup folder item is outside the selection.');
    items.set(folderItemKey(item), item);
  }
  return items;
}

/** Counts the proposed connected backup before original files are available for inspection. */
export function estimateArchiveFolderCount(
  snapshot: FolderSnapshot,
  options: MediaHubBackupExportOptions
): number {
  if (!options.includeFolders) return 0;
  if (options.scope === 'all') return snapshot.folders.length;
  const branches = selectedBranches(snapshot, options.folderIds ?? []);
  const index = indexFolders(snapshot);
  for (const item of selectedFolderItems(options).values()) {
    for (const node of index.path(index.location(item))) branches.add(node.id);
  }
  return branches.size;
}

/** Keep explicitly selected subtrees even if a late omission removes their last file. */
export function selectArchiveFolderMembers(
  section: ArchiveLibraryFolders,
  members: ReadonlySet<string>,
  explicitBranches?: ReadonlySet<string>
): ArchiveLibraryFolders | undefined {
  const placements = section.placements.filter(({ item }) => members.has(folderItemKey(item)));
  if (!explicitBranches) return { ...section, placements };
  const retained = new Set(explicitBranches);
  const parents = new Map(section.folders.map((node) => [node.id, node.parentId]));
  for (const placement of placements) {
    let id: string | null = placement.folderId;
    while (id !== null && !retained.has(id)) {
      retained.add(id);
      id = parents.get(id) ?? null;
    }
  }
  const folders = section.folders.filter(({ id }) => retained.has(id));
  return folders.length ? { ...section, folders, placements } : undefined;
}

/** Convert one checked Library snapshot to portable metadata without exporting dependency paths. */
export async function planArchiveFolders(
  snapshot: FolderSnapshot,
  options: MediaHubBackupExportOptions,
  roots: readonly MediaHubBackupRootInventoryItem[],
  signal?: AbortSignal,
  reader?: RampFormat
): Promise<{ libraryFolders?: ArchiveLibraryFolders; explicitBranches?: ReadonlySet<string> }> {
  if (!options.includeFolders) return {};
  if (snapshot.incomplete || snapshot.conflicts.length)
    throw new Error('Media backup folder inventory is incomplete.');
  const selected = options.scope === 'selected';
  if (
    selected &&
    options.folderRevision !== undefined &&
    options.folderRevision !== snapshot.revision
  )
    throw new Error('Selected media backup folders changed.');
  const explicitBranches = selected
    ? selectedBranches(snapshot, options.folderIds ?? [])
    : undefined;
  if (!selected && !snapshot.folders.length) return {};
  const locations = new Map(
    snapshot.placements.map(({ item, folderId }) => [folderItemKey(item), folderId])
  );
  const placements = selected
    ? [...selectedFolderItems(options)].map(([key, item]) => ({
        item,
        folderId: locations.get(key) ?? null,
      }))
    : snapshot.placements.flatMap(({ folderId, item }) => (folderId ? [{ item, folderId }] : []));
  const members = new Set<string>();
  if (placements.length) {
    const rootIds = new Set<string>();
    for (const root of roots) {
      signal?.throwIfAborted();
      const { metadata } = await root.load(signal);
      collectArchiveFolderItems(members, root.descriptor, metadata, reader);
      if (
        selected &&
        (root.descriptor.rootKind !== 'media' || root.descriptor.mediaSubtype === 'library-item')
      )
        rootIds.add(root.descriptor.rootKind + ':' + root.descriptor.rootId);
    }
    if (selected) {
      for (const { item } of placements) {
        const owner =
          item.kind === 'scenario-export' || item.kind === 'scenario-project'
            ? 'scenario-project'
            : item.kind === 'video-project'
              ? 'video-project'
              : 'media';
        if (
          rootIds.has(owner + ':' + (item.projectId ?? item.id)) &&
          !members.has(folderItemKey(item))
        )
          throw new Error('Selected media backup export changed.');
      }
    }
  }
  const libraryFolders = selectArchiveFolderMembers(
    {
      version: 1,
      scope: options.scope,
      folders: snapshot.folders.map(({ id, tree, parentId, name }) => ({
        id,
        tree,
        parentId,
        name,
      })),
      placements,
    },
    members,
    explicitBranches
  );
  return {
    ...(libraryFolders ? { libraryFolders } : {}),
    ...(explicitBranches ? { explicitBranches } : {}),
  };
}
