import type { MediaHubBackupRootPreparation } from '../contracts';
import {
  inventoryProjectThumbnail,
  projectInventoryDescriptor,
  projectInventoryLoader,
} from './helpers';
import { getAllScenarioStoredProjects } from '../../../../composition/persistence/scenario/storage';
import {
  scenarioLibraryMediaId,
  UnavailableBorrowedScenarioSourceError,
} from '../../../../composition/persistence/scenario/library-publication';
import { isRecord } from '../../../../composition/persistence/infrastructure/indexed-db/read-primitives';
import { parseAssetRef, type AssetRef } from '../../../../composition/persistence/assets';
import type {
  ArchiveObjectRef,
  ArchivePathAllocator,
} from '../../../../composition/archive-transfer';
import { parseMediaThumbnailEntry } from '../../../../composition/persistence/media-library/read-guards';
import {
  MEDIA_LIBRARY_STORE,
  SCENARIO_ASSETS_STORE,
  SCENARIO_EXPORTS_STORE,
  SCENARIO_STEP_EDITOR_DOCUMENTS_STORE,
  THUMBNAILS_STORE,
} from '../../../../composition/persistence/infrastructure/indexed-db/core';
import {
  parseScenarioAssetEntry,
  parseScenarioExportEntry,
  parseScenarioProjectEntry,
  parseScenarioProjectSummary,
} from '../../../../composition/persistence/scenario/read-guards';
import { parseMediaLibraryEntry } from '../../../../composition/persistence/media-library/read-guards';
import type { ScenarioProjectEntry } from '../../../../composition/persistence/scenario/contracts';
import type { ScenarioExportEntry } from '../../../../composition/persistence/scenario/contracts';
import { parseScenarioStepEditorDocumentEntry } from '../../../../composition/persistence/scenario/editor-documents';
import { encodePortableEditorDocument } from '../root-codecs/editor-document';
import { encodePortableThumbnail } from '../root-codecs/media';
import {
  encodePortableScenarioProjectEntry,
  type PortableScenarioProjectMetadata,
} from '../root-codecs/projects';
import { projectScenarioPrivacy, projectStoredEditorDocumentPrivacy } from '../privacy';
import type { MediaHubBackupExportOptions } from '../contracts';
import type { MediaHubBackupRootInventoryItem } from '../export';
import {
  createObjectCollector,
  createReadableAssetFilename,
  type DeferredInventoryAssets,
  type InventoryDatabase,
} from './helpers';
import { METADATA_ROOT, withDraftRoot } from '../layout';
import { buildPortableAggregatePresentation } from './presentation';
import type { ScenarioAssetEntry } from '../../../../composition/persistence/scenario/contracts';
import type { MediaLibraryEntry } from '../../../../composition/persistence/media-library/contracts';

type BorrowedScenarioSourceReader = (
  asset: ScenarioAssetEntry,
  phase: 'prepare' | 'collect'
) => Promise<MediaLibraryEntry>;

/** Normal sync can retain admitted HTML; ordinary archive inventory still reads every body. */
interface DeferredScenarioExportInventory {
  refs: ReadonlyMap<string, AssetRef>;
  onObject(assetId: string, object: ArchiveObjectRef): void;
}

/** Select Scenario roots before archive reads or explicit Library preparation. */
export function isScenarioBackupProjectSelected(
  id: string,
  lifecycle: { storageClass: string } | undefined,
  options: MediaHubBackupExportOptions
): boolean {
  if (lifecycle?.storageClass === 'temporary' && !options.includeDrafts) return false;
  return options.scope === 'all' || Boolean(options.selected?.scenarioProjectIds.includes(id));
}

function readSelectedScenarioProjects(
  rows: unknown[],
  options: MediaHubBackupExportOptions
): ScenarioProjectEntry[] {
  return rows
    .flatMap((raw) => {
      const summary = parseScenarioProjectSummary(raw);
      const id = summary?.id ?? (isRecord(raw) && typeof raw['id'] === 'string' ? raw['id'] : null);
      if (options.scope !== 'all' && (!id || !options.selected?.scenarioProjectIds.includes(id)))
        return [];
      if (summary && !isScenarioBackupProjectSelected(summary.id, summary.lifecycle, options))
        return [];
      const entry = parseScenarioProjectEntry(raw);
      if (!entry)
        throw new Error('A selected scenario project is unavailable and cannot be exported.');
      return [entry];
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

async function buildScenarioAssets(
  db: InventoryDatabase,
  entry: ScenarioProjectEntry,
  collector: ReturnType<typeof createObjectCollector>,
  readBorrowedSource?: BorrowedScenarioSourceReader
) {
  const assets = [];
  const rows = (await db.getAllFromIndex(SCENARIO_ASSETS_STORE, 'projectId', entry.id)).sort(
    (left, right) => {
      const leftEntry = parseScenarioAssetEntry(left);
      const rightEntry = parseScenarioAssetEntry(right);
      return (leftEntry?.id ?? '').localeCompare(rightEntry?.id ?? '');
    }
  );
  for (const [index, raw] of rows.entries()) {
    const asset = parseScenarioAssetEntry(raw);
    if (!asset) throw new Error('Stored scenario asset is invalid and cannot be exported.');
    const originId =
      asset.borrowedMediaId ?? asset.galleryAssetId ?? scenarioLibraryMediaId(asset.id);
    const media =
      asset.borrowedMediaId && readBorrowedSource
        ? await readBorrowedSource(asset, 'collect')
        : parseMediaLibraryEntry(await db.get(MEDIA_LIBRARY_STORE, originId));
    const filename = media?.filename ?? createReadableAssetFilename(index, asset.mimeType);
    const { assetId: _assetId, ...portable } = asset;
    assets.push({
      entry:
        !asset.borrowedMediaId &&
        !asset.galleryAssetId &&
        media?.source.kind === 'stored-asset' &&
        media.source.assetId !== asset.assetId
          ? { ...portable, galleryAssetId: media.id }
          : portable,
      objectId: await collector.addAsset(
        db,
        asset.assetId,
        filename,
        asset.mimeType,
        withDraftRoot(entry.lifecycle?.storageClass === 'temporary', [
          'Scenarios',
          entry.project.name,
          'Assets',
        ])
      ),
    });
  }
  return assets;
}

async function buildScenarioDocuments(
  db: InventoryDatabase,
  entry: ScenarioProjectEntry,
  collector: ReturnType<typeof createObjectCollector>,
  options: MediaHubBackupExportOptions
) {
  const documents = [];
  const rows = await db.getAllFromIndex(
    SCENARIO_STEP_EDITOR_DOCUMENTS_STORE,
    'projectId',
    entry.id
  );
  rows.sort((left, right) => {
    const leftEntry = parseScenarioStepEditorDocumentEntry(left);
    const rightEntry = parseScenarioStepEditorDocumentEntry(right);
    return (leftEntry?.stepId ?? '').localeCompare(rightEntry?.stepId ?? '');
  });
  for (const raw of rows) {
    const stored = parseScenarioStepEditorDocumentEntry(raw);
    if (!stored)
      throw new Error('Stored scenario editor document is invalid and cannot be exported.');
    const document = projectStoredEditorDocumentPrivacy(stored.document, options);
    const objectsByAssetId = new Map<string, string>();
    for (const asset of document.assets) {
      if (objectsByAssetId.has(asset.assetId)) continue;
      objectsByAssetId.set(
        asset.assetId,
        await collector.addAsset(db, asset.assetId, `${stored.stepId}-${asset.role}`)
      );
    }
    documents.push({
      ...stored,
      document: encodePortableEditorDocument({ document, objectsByAssetId }),
    });
  }
  return documents;
}

async function buildScenarioExportThumbnails(
  db: InventoryDatabase,
  exports: PortableScenarioProjectMetadata['exports'],
  collector: ReturnType<typeof createObjectCollector>
) {
  const output = [];
  for (const entry of exports) {
    const thumbnail = parseMediaThumbnailEntry(
      await db.get(THUMBNAILS_STORE, `scenario-export:${entry.id}`)
    );
    if (!thumbnail) continue;
    output.push({
      exportId: entry.id,
      thumbnail: encodePortableThumbnail(
        thumbnail,
        collector.addObject(
          thumbnail.blob,
          `${entry.id}-thumbnail`,
          thumbnail.blob.type || 'image/png'
        )
      ),
    });
  }
  return output;
}

async function buildScenarioExports(
  db: InventoryDatabase,
  project: ScenarioProjectEntry,
  collector: ReturnType<typeof createObjectCollector>,
  deferredExports?: DeferredScenarioExportInventory
): Promise<PortableScenarioProjectMetadata['exports']> {
  const rows = (await db.getAllFromIndex(SCENARIO_EXPORTS_STORE, 'projectId', project.id))
    .map(parseScenarioExportEntry)
    .filter((value): value is ScenarioExportEntry => value !== null)
    .sort((left, right) => left.id.localeCompare(right.id));
  const exports: PortableScenarioProjectMetadata['exports'] = [];
  for (const row of rows) {
    const { html, ...metadata } = row;
    if (!html) {
      exports.push(metadata);
      continue;
    }
    const directory = withDraftRoot(project.lifecycle?.storageClass === 'temporary', [
      'Scenarios',
      project.project.name,
      'Exports',
    ]);
    const deferred = deferredExports?.refs.get(html.assetId);
    let objectId: string;
    if (deferred) {
      const native = parseAssetRef(await db.get('asset_refs', html.assetId));
      const admitted = parseAssetRef(deferred);
      if (
        !native ||
        !admitted ||
        JSON.stringify(native) !== JSON.stringify(admitted) ||
        native.size !== row.size ||
        !/^text\/html(?:;charset=utf-8)?$/iu.test(native.mimeType)
      )
        throw new Error('Deferred HTML descriptor differs from its native reference.');
      const object = collector.addObjectDescriptor(
        native.size,
        row.filename,
        'text/html',
        directory
      );
      deferredExports!.onObject(html.assetId, object);
      objectId = object.objectId;
    } else {
      const native = parseAssetRef(await db.get('asset_refs', html.assetId));
      if (
        !native ||
        native.size !== row.size ||
        !/^text\/html(?:;charset=utf-8)?$/iu.test(native.mimeType)
      )
        throw new Error('Stored HTML export differs from its catalogue.');
      objectId = await collector.addAsset(db, html.assetId, row.filename, 'text/html', directory);
    }
    exports.push({ ...metadata, html: { mode: html.mode, objectId } });
  }
  return exports;
}

async function buildScenarioProjectRoot(args: {
  db: InventoryDatabase;
  entry: ScenarioProjectEntry;
  index: number;
  options: MediaHubBackupExportOptions;
  paths: ArchivePathAllocator;
  prepareRoot?: MediaHubBackupRootPreparation;
  deferredAssets?: DeferredInventoryAssets;
  deferredExports?: DeferredScenarioExportInventory;
  readBorrowedSource?: BorrowedScenarioSourceReader;
}): Promise<MediaHubBackupRootInventoryItem> {
  await args.prepareRoot?.({ rootKind: 'scenario-project', rootId: args.entry.id });
  const collector = createObjectCollector(
    `scenario-${String(args.index + 1).padStart(6, '0')}`,
    args.paths,
    args.deferredAssets
  );
  const assets = await buildScenarioAssets(args.db, args.entry, collector, args.readBorrowedSource);
  const exports = await buildScenarioExports(args.db, args.entry, collector, args.deferredExports);
  const stepDocuments = await buildScenarioDocuments(args.db, args.entry, collector, args.options);
  const exportThumbnails = await buildScenarioExportThumbnails(args.db, exports, collector);
  const projectThumbnail = await inventoryProjectThumbnail(
    args.db,
    `scenario:${args.entry.id}`,
    args.entry.id,
    collector
  );
  const presentation = await buildPortableAggregatePresentation({
    addObject: collector.addObject,
    aggregateId: args.entry.id,
    aggregateKind: 'scenario',
    db: args.db,
  });
  const { history, editingHistory, ...portableEntry } = encodePortableScenarioProjectEntry(
    projectScenarioPrivacy(args.entry, args.options)
  );
  const historyBody = editingHistory ?? history;
  const historyObjectId =
    editingHistory || history?.length
      ? collector.addObject(
          new Blob([JSON.stringify(historyBody)], { type: 'application/json' }),
          'saved-versions.json',
          'application/json'
        )
      : undefined;
  const metadata: PortableScenarioProjectMetadata = {
    assets,
    entry: portableEntry,
    ...(historyObjectId ? { historyObjectId } : {}),
    exportThumbnails,
    exports,
    stepDocuments,
    ...(projectThumbnail ? { thumbnail: projectThumbnail } : {}),
    ...(presentation ? { presentation } : {}),
  };
  return {
    descriptor: projectInventoryDescriptor(
      'scenario-project',
      args.entry.id,
      `${METADATA_ROOT}/scenario-projects/${encodeURIComponent(args.entry.id)}.json`,
      collector.references
    ),
    load: projectInventoryLoader(metadata, collector.objects),
    summary: {
      draftCount: args.entry.lifecycle?.storageClass === 'temporary' ? 1 : 0,
      recordingCount: 0,
      sourceMetadataCount: 0,
      telemetryCount: 0,
      thumbnailCount:
        exportThumbnails.length +
        (projectThumbnail ? 1 : 0) +
        (presentation ? 1 + (presentation.previewObjectId ? 1 : 0) : 0),
      webSnapshotCount: 0,
    },
  };
}

export async function buildScenarioProjectRootInventory(args: {
  db: InventoryDatabase & Parameters<typeof getAllScenarioStoredProjects>[0];
  options: MediaHubBackupExportOptions;
  paths: ArchivePathAllocator;
  prepareRoot?: MediaHubBackupRootPreparation;
  deferredAssets?: DeferredInventoryAssets;
  deferredExports?: DeferredScenarioExportInventory;
  readBorrowedSource?: BorrowedScenarioSourceReader;
  onUnavailableBorrowedSource?: (scenarioId: string) => void;
}): Promise<MediaHubBackupRootInventoryItem[]> {
  const projects = readSelectedScenarioProjects(
    await getAllScenarioStoredProjects(args.db),
    args.options
  );
  const roots: MediaHubBackupRootInventoryItem[] = [];
  for (const [index, entry] of projects.entries()) {
    try {
      if (args.prepareRoot && args.readBorrowedSource && args.onUnavailableBorrowedSource) {
        // Admit borrowed origins before native preparation, whose errors are not source-specific.
        const rows = await args.db.getAllFromIndex(SCENARIO_ASSETS_STORE, 'projectId', entry.id);
        for (const raw of rows) {
          const asset = parseScenarioAssetEntry(raw);
          if (asset?.borrowedMediaId) await args.readBorrowedSource(asset, 'prepare');
        }
      }
      roots.push(await buildScenarioProjectRoot({ ...args, entry, index }));
    } catch (error) {
      if (
        !args.onUnavailableBorrowedSource ||
        !(error instanceof UnavailableBorrowedScenarioSourceError)
      )
        throw error;
      args.onUnavailableBorrowedSource(entry.id);
    }
  }
  return roots;
}
