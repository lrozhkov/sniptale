import { createRecordingCursorTrajectoryStore } from '../../../../composition/persistence/recordings/cursor-trajectory/store';
import type { VideoProjectEntry } from '../../../../composition/persistence/projects/contracts';
import {
  readSpeedRamps,
  type RampFormat,
} from '../../../../features/video/review/speed-ramp-storage';
import {
  isRampStorageVersion,
  type RampWorkspaceSnapshot,
  type VideoWorkspaceSnapshot,
} from '../../../../composition/persistence/review-workspaces/contracts';
import { parsePortableVideoProjectMetadata } from '../root-codecs/projects';
import {
  initDB,
  ASSET_REFS_STORE,
  IMAGE_WORKSPACES_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  STORE_NAME,
  VIDEO_WORKSPACES_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import { readUntilIndexedDbTransactionEnds } from '../../../../composition/persistence/infrastructure/indexed-db/transaction';
import { createArchivePathAllocator } from '../../../../composition/archive-transfer';
import { parseMediaLibraryEntry } from '../../../../composition/persistence/media-library/read-guards';
import { listGallerySavedViews } from '../../../../composition/persistence/gallery-saved-views';
import { readLibraryFolders } from '../../../../composition/persistence/library-folders/commands';
import { planArchiveFolders } from '../folders';
import { buildMediaHubBackupExportPlanV6 } from '../export';
import type { MediaHubBackupExportOptions, MediaHubBackupRootPreparation } from '../contracts';
import { buildEffectBundleRootInventory } from './effect-bundles';
import { isRampSnapshot } from '../../../../composition/persistence/review-workspaces/backup-restore';
import { buildMediaRootInventory, readArchivedReview } from './media';
import { retainedSequenceSources } from '../../../../composition/persistence/review-workspaces/sequence-sources';
import { buildScenarioProjectRootInventory } from './scenario-projects';
import { buildVideoProjectRootInventory } from './video-projects';
import {
  assertFailedMediaSourcesAreIndependent,
  resolveBackupDependencySelection,
} from './scenario-dependencies';
import { MEDIA_HUB_BACKUP_SHARED_LAYOUT } from '../layout';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { parseImageWorkspaceEntry } from '../../../../composition/persistence/image-workspaces/parser';
import {
  readBorrowedScenarioAssetBinding,
  UnavailableBorrowedScenarioSourceError,
} from '../../../../composition/persistence/scenario/library-publication';
import type { ScenarioAssetEntry } from '../../../../composition/persistence/scenario/contracts';
import {
  MissingAssetObjectError,
  readAssetFile,
  type AssetRef,
} from '../../../../composition/persistence/assets';

interface LibraryInventoryAdmission {
  reader?: RampFormat;
  expectedReview?: VideoWorkspaceSnapshot | undefined;
  requireSelected?: boolean;
  prepareRoot?: MediaHubBackupRootPreparation;
  archive?: boolean;
  allowPartialLibraryBackup?: boolean;
  signal?: AbortSignal;
}

async function assertBorrowedObjectExists(ref: AssetRef, filename: string): Promise<void> {
  try {
    await readAssetFile(ref, filename);
  } catch (error) {
    if (
      error instanceof MissingAssetObjectError ||
      (error instanceof DOMException && error.name === 'NotFoundError')
    )
      throw new UnavailableBorrowedScenarioSourceError('Borrowed scenario object is missing.');
    throw error;
  }
}

function selectLinkedImageProjects(workspaces: unknown[], selected: ReadonlySet<string> | null) {
  return workspaces.flatMap((row) => {
    if (
      !isRecord(row) ||
      row['sourceMediaId'] === undefined ||
      (selected !== null &&
        (typeof row['aggregateId'] !== 'string' || !selected.has(row['aggregateId'])))
    )
      return [];
    const entry = parseImageWorkspaceEntry(row);
    if (!entry?.sourceMediaId) throw new Error('Image project backup metadata is invalid.');
    return [{ ...entry, sourceMediaId: entry.sourceMediaId }];
  });
}

function imageInventoryIdentity(project: ReturnType<typeof selectLinkedImageProjects>[number]) {
  return JSON.stringify([
    project.aggregateId,
    project.sourceMediaId,
    project.revision,
    project.updatedAt,
    project.publicationId,
    project.lifecycle,
  ]);
}

function assertPortableImageWorkspaceSelection(
  workspaces: unknown[],
  selected: ReadonlySet<string> | null
): void {
  if (
    workspaces.some(
      (row) =>
        isRecord(row) &&
        row['sourceMediaId'] !== undefined &&
        (selected === null ||
          (typeof row['aggregateId'] === 'string' && selected.has(row['aggregateId'])))
    )
  ) {
    throw new Error('This backup format cannot include independent image projects.');
  }
}

async function collectNativeLibraryRoots(
  options: MediaHubBackupExportOptions,
  admission: LibraryInventoryAdmission
) {
  const db = await initDB();
  const selected = options.scope === 'all' ? null : new Set(options.selected?.mediaAssetIds);
  const checkImageProjects = selected === null || selected.size > 0;
  const snapshot = db.transaction([MEDIA_LIBRARY_STORE, IMAGE_WORKSPACES_STORE], 'readonly');
  const mediaRead: Promise<unknown[]> = snapshot.objectStore(MEDIA_LIBRARY_STORE).getAll();
  const imageRead: Promise<unknown[]> = checkImageProjects
    ? snapshot.objectStore(IMAGE_WORKSPACES_STORE).getAll()
    : Promise.resolve([]);
  const [mediaRows, workspaces] = await Promise.all([mediaRead, imageRead]);
  await snapshot.done;
  if (!admission.archive) assertPortableImageWorkspaceSelection(workspaces, selected);
  const imageProjects = admission.archive ? selectLinkedImageProjects(workspaces, selected) : [];
  const reviewWorkspaceHeads: unknown[] = await db.getAll(VIDEO_WORKSPACES_STORE);
  const items = mediaRows
    .map(parseMediaLibraryEntry)
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .map((entry) => ({ ...entry, hasThumbnail: false }));
  const allowPartial = admission.allowPartialLibraryBackup && !admission.requireSelected;
  const missingScreenshots = new Set<string>();
  if (allowPartial) {
    for (const item of items) {
      if (
        item.source.kind === 'screenshot' &&
        !item.blob &&
        item.imageContentState === 'original' &&
        item.workspaceRevision === 0 &&
        (options.includeDrafts || item.lifecycle?.storageClass !== 'temporary') &&
        (selected?.has(item.id) ?? item.savedIndependently !== false)
      ) {
        missingScreenshots.add(item.id);
      }
    }
    for (const workspace of workspaces) {
      if (isRecord(workspace) && typeof workspace['aggregateId'] === 'string')
        missingScreenshots.delete(workspace['aggregateId']);
    }
  }
  const paths = createArchivePathAllocator();
  let omittedVideoProjects = 0;
  const admittedVideoProjects: VideoProjectEntry[] = [];
  const buildVideoProjects = (projectOptions: MediaHubBackupExportOptions) =>
    buildVideoProjectRootInventory({
      db,
      options: projectOptions,
      ...(admission.prepareRoot ? { prepareRoot: admission.prepareRoot } : {}),
      ...(allowPartial
        ? {
            onOmittedRoot: () => {
              omittedVideoProjects++;
            },
            onAdmittedProject: (entry: VideoProjectEntry) => {
              admittedVideoProjects.push(entry);
            },
          }
        : {}),
      paths,
    });
  // An omitted project must not confer access to an implicitly selected source.
  const partialVideoProjects = allowPartial ? await buildVideoProjects(options) : undefined;
  const unavailableScenarioIds = new Set<string>();
  const buildScenarioProjects = (projectOptions: MediaHubBackupExportOptions) =>
    buildScenarioProjectRootInventory({
      db,
      options: projectOptions,
      ...(admission.prepareRoot ? { prepareRoot: admission.prepareRoot } : {}),
      ...(allowPartial
        ? {
            async readBorrowedSource(asset: ScenarioAssetEntry, phase: 'prepare' | 'collect') {
              admission.signal?.throwIfAborted();
              const tx = db.transaction(
                [MEDIA_LIBRARY_STORE, PROJECT_ASSETS_STORE, STORE_NAME, ASSET_REFS_STORE],
                'readonly'
              );
              const { media, ref } = await readUntilIndexedDbTransactionEnds(tx, () =>
                readBorrowedScenarioAssetBinding(tx, asset)
              );
              if (phase === 'prepare') {
                admission.signal?.throwIfAborted();
                await assertBorrowedObjectExists(ref, media.filename);
              }
              return media;
            },
            onUnavailableBorrowedSource(id: string) {
              admission.signal?.throwIfAborted();
              unavailableScenarioIds.add(id);
            },
          }
        : {}),
      paths,
    });
  const linkedOriginalIds = new Set(imageProjects.map((project) => project.sourceMediaId));
  const rampProjects = new Map<string, RampWorkspaceSnapshot>();
  if (admission.archive) {
    for (const row of reviewWorkspaceHeads) {
      if (
        !isRecord(row) ||
        typeof row['aggregateId'] !== 'string' ||
        (selected && !selected.has(row['aggregateId']))
      )
        continue;
      const id = row['aggregateId'];
      const version = row['formatVersion'];
      if (version === 8 || isRampStorageVersion(version)) {
        const snapshot = await readArchivedReview(db, id, admission.reader);
        if (isRampSnapshot(snapshot)) {
          if (
            !isRampStorageVersion(version) ||
            admission.reader !== readSpeedRamps ||
            snapshot.workspace.generation !== row['generation'] ||
            snapshot.workspace.revision !== row['revision']
          )
            throw new Error('Review project changed before backup.');
          rampProjects.set(id, snapshot);
        } else if (isRampStorageVersion(version))
          throw new Error('Review project changed before backup.');
        const { workspace } = snapshot;
        if (workspace.formatVersion === 6) {
          if (!workspace.sourceMediaId)
            throw new Error('Review original is unavailable for backup.');
          linkedOriginalIds.add(workspace.sourceMediaId);
        } else {
          for (const source of retainedSequenceSources(workspace)) {
            if (!source.mediaId) throw new Error('Review media is unavailable for backup.');
            linkedOriginalIds.add(source.mediaId);
          }
        }
      } else if (typeof row['sourceMediaId'] === 'string')
        linkedOriginalIds.add(row['sourceMediaId']);
    }
  }
  const resolveDependencies = () =>
    resolveBackupDependencySelection(db, options, {
      ...(partialVideoProjects ? { admittedVideoProjects } : {}),
      rampProjects,
      includeAllDependencies: Boolean(
        admission.archive &&
        (rampProjects.size > 0 ||
          missingScreenshots.size > 0 ||
          mediaRows.some((raw) => isRecord(raw) && raw['savedIndependently'] === false))
      ),
      unavailableScenarioIds,
    });
  let dependencies = await resolveDependencies();
  const partialScenarioProjects = allowPartial
    ? await buildScenarioProjects(withRequiredBackupDependencies(options, dependencies))
    : undefined;
  // Re-evaluate implicit media and Montage only when a selected Scenario failed admission.
  if (unavailableScenarioIds.size) dependencies = await resolveDependencies();
  if (admission.archive) {
    for (const id of linkedOriginalIds) dependencies.media.required.add(id);
    if (selected !== null)
      dependencies.media.selected = [
        ...new Set([...dependencies.media.selected, ...linkedOriginalIds]),
      ];
  }
  const effectiveOptions = withRequiredBackupDependencies(options, dependencies);
  const videoProjects = partialVideoProjects
    ? partialVideoProjects.filter(
        (root) => !dependencies.omittedVideoProjectIds.has(root.descriptor.rootId)
      )
    : await buildVideoProjects(effectiveOptions);
  const coveredProjectMediaIds = await coveredProjectMedia(videoProjects);
  for (const id of linkedOriginalIds) coveredProjectMediaIds.delete(id);
  for (const id of dependencies.media.required) missingScreenshots.delete(id);
  for (const id of coveredProjectMediaIds) missingScreenshots.delete(id);
  const failedStoredMedia = new Map<string, unknown>();
  const workspaceIds = new Set(
    [...workspaces, ...reviewWorkspaceHeads].flatMap((row) =>
      isRecord(row) && typeof row['aggregateId'] === 'string' ? [row['aggregateId']] : []
    )
  );
  const media = await buildMediaRootInventory({
    cursorStore: createRecordingCursorTrajectoryStore({
      database: async () => db,
      mintGeneration: () => crypto.randomUUID(),
    }),
    coveredProjectMediaIds,
    expectedReview: admission.expectedReview,
    reviewWorkspaceHeads,
    ...(admission.archive
      ? {
          imageProjects,
          reader: admission.reader,
          rampProjects,
          includeLibraryRelationships: true,
          requiredMediaIds: dependencies.media.required,
        }
      : {}),
    db,
    items: items.filter((item) => !missingScreenshots.has(item.id)),
    options: effectiveOptions,
    ...(admission.prepareRoot ? { prepareRoot: admission.prepareRoot } : {}),
    ...(allowPartial
      ? {
          onRootFailure(item: (typeof items)[number], error: unknown) {
            admission.signal?.throwIfAborted();
            if (
              item.source.kind !== 'stored-asset' ||
              item.savedIndependently === false ||
              item.imageContentState === 'edited' ||
              (item.workspaceRevision ?? 0) !== 0 ||
              workspaceIds.has(item.id) ||
              dependencies.media.required.has(item.id)
            )
              return false;
            failedStoredMedia.set(item.id, error);
            return true;
          },
        }
      : {}),
    paths,
  });
  const exportedMediaIds = new Set(media.map((root) => root.descriptor.rootId));
  const missingDependency = [...dependencies.media.required].find(
    (id) =>
      !exportedMediaIds.has(id) &&
      (linkedOriginalIds.has(id) ||
        (options.scope === 'selected' && !coveredProjectMediaIds.has(id)))
  );
  if (missingDependency) {
    throw new Error(
      `Selected project requires an excluded draft media item: ${missingDependency}.`
    );
  }
  const selectedScenarioIds = new Set(dependencies.scenarios.selected);
  const scenarioProjects = partialScenarioProjects
    ? partialScenarioProjects.filter(
        (root) => options.scope === 'all' || selectedScenarioIds.has(root.descriptor.rootId)
      )
    : await buildScenarioProjects(effectiveOptions);
  await assertFailedMediaSourcesAreIndependent({
    reader: admission.reader,
    failures: failedStoredMedia,
    media,
    scenarios: scenarioProjects,
    videos: videoProjects,
    admittedVideoProjects: admittedVideoProjects.filter(
      (entry) => !dependencies.omittedVideoProjectIds.has(entry.id)
    ),
  });
  const exportedScenarioIds = new Set(scenarioProjects.map((root) => root.descriptor.rootId));
  const missingScenarioDependency = [...dependencies.scenarios.required].find(
    (id) => !exportedScenarioIds.has(id)
  );
  if (missingScenarioDependency && options.scope === 'selected') {
    throw new Error(
      `Selected video project requires an excluded scenario project: ${missingScenarioDependency}.`
    );
  }
  if (admission.requireSelected)
    assertExplicitBackupTargets(options, {
      mediaAssetIds: new Set([...exportedMediaIds, ...coveredProjectMediaIds]),
      scenarioProjectIds: exportedScenarioIds,
      videoProjectIds: new Set(videoProjects.map((root) => root.descriptor.rootId)),
    });
  // Individual root preparation can reread native state after the initial inventory.
  if (checkImageProjects) {
    const current: unknown[] = await db.getAll(IMAGE_WORKSPACES_STORE);
    if (admission.archive) {
      const currentProjects = selectLinkedImageProjects(current, selected);
      if (
        currentProjects.length !== imageProjects.length ||
        currentProjects.some(
          (project, index) =>
            imageInventoryIdentity(project) !== imageInventoryIdentity(imageProjects[index]!)
        ) ||
        current.some(
          (workspace) =>
            isRecord(workspace) &&
            typeof workspace['aggregateId'] === 'string' &&
            (missingScreenshots.has(workspace['aggregateId']) ||
              failedStoredMedia.has(workspace['aggregateId']))
        )
      )
        throw new Error('Image project inventory changed during backup preparation.');
    } else {
      assertPortableImageWorkspaceSelection(current, selected);
    }
  }
  return {
    db,
    paths,
    media,
    scenarioProjects,
    videoProjects,
    omittedRootCount:
      missingScreenshots.size +
      failedStoredMedia.size +
      omittedVideoProjects +
      unavailableScenarioIds.size +
      dependencies.omittedVideoProjectIds.size,
  };
}

/** Prepare the canonical native graph without browser-storage-only archive settings. */
export async function prepareMediaHubBackupRootsFromLibraryV6(
  options: MediaHubBackupExportOptions,
  admission: { prepareRoot: MediaHubBackupRootPreparation; requireSelected?: boolean }
): Promise<void> {
  await collectNativeLibraryRoots(options, admission);
}

export async function buildMediaHubBackupExportPlanFromLibraryV6(
  options: MediaHubBackupExportOptions,
  admission: LibraryInventoryAdmission = {}
) {
  const { db, paths, media, scenarioProjects, videoProjects, omittedRootCount } =
    await collectNativeLibraryRoots(options, { ...admission, archive: true });
  const effects = options.scope === 'all' ? await buildEffectBundleRootInventory(db, paths) : [];
  const roots = [...media, ...effects, ...scenarioProjects, ...videoProjects];
  const includeFolders =
    options.includeFolders &&
    (options.scope === 'all' || options.folderItems?.length || options.folderIds?.length);
  const { libraryFolders, explicitBranches } = includeFolders
    ? await planArchiveFolders(
        await readLibraryFolders(),
        options,
        roots,
        admission.signal,
        admission.reader
      )
    : {};
  const plan = await buildMediaHubBackupExportPlanV6({
    layout: MEDIA_HUB_BACKUP_SHARED_LAYOUT,
    ...(libraryFolders ? { libraryFolders } : {}),
    ...(options.scope === 'all' ? { galleryViews: await listGallerySavedViews() } : {}),
    privacy: {
      includeSourceMetadata: options.includeSourceMetadata,
      includeTelemetry: options.includeTelemetry,
      includeWebSnapshots: options.includeWebSnapshots,
    },
    roots,
  });
  const explicitRootKeys =
    options.scope === 'selected'
      ? new Set([
          ...(options.selected?.mediaAssetIds ?? []).map((id) =>
            `media:library-item:${id}`.toLocaleLowerCase('en-US')
          ),
          ...(options.selected?.scenarioProjectIds ?? []).map((id) =>
            `scenario-project:${id}`.toLocaleLowerCase('en-US')
          ),
          ...(options.selected?.videoProjectIds ?? []).map((id) =>
            `video-project:${id}`.toLocaleLowerCase('en-US')
          ),
        ])
      : undefined;
  return {
    ...plan,
    ...(explicitRootKeys ? { explicitRootKeys } : {}),
    ...(explicitBranches ? { explicitBranches } : {}),
    omittedRootCount,
  };
}

async function coveredProjectMedia(
  videoProjects: Awaited<ReturnType<typeof buildVideoProjectRootInventory>>
): Promise<Set<string>> {
  const coveredProjectMediaIds = new Set<string>();
  for (const root of videoProjects) {
    const { metadata } = await root.load();
    const project = parsePortableVideoProjectMetadata(metadata);
    for (const asset of project.projectAssets) {
      if (!asset.libraryMediaId && asset.publishToLibrary !== false)
        coveredProjectMediaIds.add(`project-asset:${asset.entry.id}`);
    }
    for (const item of project.projectExports) {
      if (!item.libraryMediaId) coveredProjectMediaIds.add(`export:${item.entry.id}`);
    }
  }
  return coveredProjectMediaIds;
}

/** Direct item commands must not silently omit requested roots; the full export modal retains its filters. */
function assertExplicitBackupTargets(
  options: MediaHubBackupExportOptions,
  available: Record<keyof NonNullable<MediaHubBackupExportOptions['selected']>, ReadonlySet<string>>
) {
  if (options.scope !== 'selected' || !options.selected) return;
  for (const kind of ['mediaAssetIds', 'scenarioProjectIds', 'videoProjectIds'] as const) {
    if (options.selected[kind].some((id) => !available[kind].has(id)))
      throw new Error('A selected backup item is missing or excluded.');
  }
}

/** Preserve explicit roots and add only dependencies admitted by the existing resolver. */
function withRequiredBackupDependencies(
  options: MediaHubBackupExportOptions,
  dependencies: Awaited<ReturnType<typeof resolveBackupDependencySelection>>
): MediaHubBackupExportOptions {
  if (options.scope !== 'selected') return options;
  return {
    ...options,
    selected: {
      mediaAssetIds: dependencies.media.selected,
      scenarioProjectIds: dependencies.scenarios.selected,
      videoProjectIds: options.selected?.videoProjectIds ?? [],
    },
  };
}
