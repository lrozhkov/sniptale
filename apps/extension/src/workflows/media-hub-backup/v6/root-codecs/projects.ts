import {
  parseProjectAssetEntry,
  parseProjectExportEntry,
} from '../../../../composition/persistence/projects/read-guards';
import { encodePortableTour } from './scenario-tour';
import type {
  StoredProjectAssetEntry,
  StoredProjectExportEntry,
  VideoProjectEntry,
} from '../../../../composition/persistence/projects/contracts';
import type {
  ScenarioAssetEntry,
  ScenarioExportEntry,
  ScenarioProjectEntry,
  StoredScenarioStepEditorDocumentEntry,
} from '../../../../composition/persistence/scenario/contracts';
import type { VideoProjectEffectSnapshot } from '../../../../features/video/project/effect-instance/types';
import { assertPortableEditorDocument, type PortableEditorDocument } from './editor-document';
import type { PortableAggregatePresentation, PortableMediaThumbnail } from './media';
import {
  SCENARIO_HISTORY_LIMIT,
  SCENARIO_HISTORY_BYTE_LIMIT,
  parseScenarioSavedVersions,
} from '../../../../composition/persistence/scenario/history-model';
import { GUIDE_LIMITS, type GuideProject } from '@sniptale/runtime-contracts/scenario/types/guide';
import { parseGuideProject } from '@sniptale/runtime-contracts/scenario/guide-parser';
import type { JsonValue } from '../contracts';
import {
  parsePortableVideoReview,
  type PortableVideoReview,
} from '../../../../composition/persistence/review-workspaces/backup-restore';
import { assertExactPortableVideoProjectAssetInventory } from './video-project-asset-inventory';
import { assertUniquePortableScenarioChildIdentities } from './scenario-project-identities';
import { parseScenarioExportEntry } from '../../../../composition/persistence/scenario/read-guards';
import {
  encodePortableScenarioUnitHistory,
  decodePortableScenarioUnitHistory,
  type PortableScenarioUnitHistory,
} from './scenario-history';
import { sameScenarioStoredValue } from '../../../../composition/persistence/scenario/storage-units';
import {
  parsePortableVideoProjectHistory,
  type PortableVideoProjectHistory,
} from './video-project-history';

/** Portable image keys add eight bytes per image; array separators add one per version. */
export const MAX_PORTABLE_SCENARIO_HISTORY_BYTES =
  SCENARIO_HISTORY_BYTE_LIMIT +
  SCENARIO_HISTORY_LIMIT * GUIDE_LIMITS.maxItems * GUIDE_LIMITS.maxBlocksPerStep * 8 +
  SCENARIO_HISTORY_LIMIT +
  1;

interface PortableProjectAsset {
  entry: Omit<StoredProjectAssetEntry, 'assetId'>;
  filename: string;
  objectId: string;
  publishToLibrary?: boolean;
  libraryMediaId?: string;
  videoReview?: PortableVideoReview;
}

interface PortableProjectExport {
  libraryMediaId?: string;
  entry: Omit<StoredProjectExportEntry, 'assetId'>;
  objectId: string;
  thumbnail?: PortableMediaThumbnail;
  videoReview?: PortableVideoReview;
}

interface PortableEffectSnapshot extends Omit<VideoProjectEffectSnapshot, 'assets'> {
  assets: Array<Omit<VideoProjectEffectSnapshot['assets'][number], 'blob'> & { objectId: string }>;
}

export interface PortableVideoProjectMetadata {
  entry: Omit<VideoProjectEntry, 'project' | 'history' | 'historyPublicationId'> & {
    project: Omit<VideoProjectEntry['project'], 'effectSnapshots'> & {
      effectSnapshots?: PortableEffectSnapshot[];
    };
  };
  presentation?: PortableAggregatePresentation;
  projectAssets: PortableProjectAsset[];
  projectExports: PortableProjectExport[];
  thumbnail?: PortableMediaThumbnail;
  history?: PortableVideoProjectHistory;
}

/** Removes the local byte identity from a native video project asset row. */
export function encodePortableVideoProjectAsset(
  entry: StoredProjectAssetEntry
): PortableProjectAsset['entry'] {
  const { assetId: _assetId, ...portable } = entry;
  return portable;
}

/** Removes the local byte identity while the caller owns export privacy policy. */
export function encodePortableVideoProjectExport(
  entry: StoredProjectExportEntry
): PortableProjectExport['entry'] {
  const { assetId: _assetId, ...portable } = entry;
  return portable;
}

/** Rebinds a portable asset row after the caller selects its restored identities. */
export function preparePortableVideoProjectAsset(args: {
  entry: PortableProjectAsset['entry'];
  id: string | undefined;
  originalRef: Pick<StoredProjectAssetEntry, 'assetId' | 'mimeType' | 'size'>;
}): StoredProjectAssetEntry {
  const parsed = parseProjectAssetEntry({
    ...args.entry,
    assetId: args.originalRef.assetId,
    id: args.id,
    mimeType: args.originalRef.mimeType,
    size: args.originalRef.size,
  });
  if (!parsed) throw new Error('Restored video project asset metadata is invalid.');
  return parsed;
}

/** Rebinds a portable export row after the caller selects its restored identities. */
export function preparePortableVideoProjectExport(args: {
  entry: PortableProjectExport['entry'];
  id: string;
  projectId: string;
  originalRef: Pick<StoredProjectAssetEntry, 'assetId' | 'mimeType' | 'size'>;
}): StoredProjectExportEntry {
  const parsed = parseProjectExportEntry({
    ...args.entry,
    assetId: args.originalRef.assetId,
    id: args.id,
    projectId: args.projectId,
    mimeType: args.originalRef.mimeType,
    size: args.originalRef.size,
  });
  if (!parsed) throw new Error('Restored video project export metadata is invalid.');
  return parsed;
}

interface PortableScenarioAsset {
  entry: Omit<ScenarioAssetEntry, 'assetId'>;
  objectId: string;
}

interface PortableScenarioStepDocument extends Omit<
  StoredScenarioStepEditorDocumentEntry,
  'document'
> {
  document: PortableEditorDocument;
}

interface PortableScenarioSavedVersion {
  revision: number;
  savedAt: number;
  project: JsonValue;
}
type EncodedScenarioProjectEntry = PortableScenarioProjectMetadata['entry'] & {
  history?: PortableScenarioSavedVersion[];
  editingHistory?: PortableScenarioUnitHistory;
};

export interface PortableScenarioProjectMetadata {
  assets: PortableScenarioAsset[];
  entry: Omit<ScenarioProjectEntry, 'project' | 'history' | 'editingHistory'> & {
    project: JsonValue;
  };
  historyObjectId?: string;
  exportThumbnails: Array<{ exportId: string; thumbnail: PortableMediaThumbnail }>;
  exports: Array<
    Omit<ScenarioExportEntry, 'html'> & { html?: { mode: 'guide' | 'tour'; objectId: string } }
  >;
  presentation?: PortableAggregatePresentation;
  stepDocuments: PortableScenarioStepDocument[];
  thumbnail?: PortableMediaThumbnail;
}

export function encodePortableScenarioProjectEntry(
  entry: ScenarioProjectEntry
): EncodedScenarioProjectEntry {
  const versions = parseScenarioSavedVersions(
    entry.history,
    entry.id,
    entry.workspaceRevision,
    entry.project.updatedAt
  );
  if (!versions) throw new Error('Saved guide history is invalid.');
  const { history: _history, editingHistory: _editingHistory, ...rest } = entry;
  return {
    ...rest,
    project: encodePortableGuideProject(entry.project),
    ...(entry.editingHistory === undefined
      ? {}
      : {
          editingHistory: encodePortableScenarioUnitHistory(entry),
        }),
    ...(versions.length && entry.editingHistory === undefined
      ? {
          history: versions.map((version) => ({
            ...version,
            project: encodePortableGuideProject(version.project),
          })),
        }
      : {}),
  };
}

function encodePortableGuideProject(value: GuideProject): JsonValue {
  const parsed = parseGuideProject(value);
  if (parsed.status !== 'ok') throw new Error('Only current guide projects can be exported.');
  const project = {
    ...parsed.project,
    ...(parsed.project.tour ? { tour: encodePortableTour(parsed.project.tour) } : {}),
    items: parsed.project.items.map((item) =>
      item.kind !== 'step'
        ? item
        : {
            ...item,
            blocks: item.blocks.map((block) => {
              if (block.kind !== 'image') return block;
              const { assetId, ...rest } = block;
              return { ...rest, scenarioAssetId: assetId };
            }),
          }
    ),
  };
  if (!isJsonValue(project)) throw new Error('Portable guide is not JSON data.');
  return project;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertPortableProjectBase(
  value: unknown,
  kind: 'video' | 'scenario'
): asserts value is Record<string, unknown> {
  if (!isRecord(value) || !isRecord(value['entry']) || typeof value['entry']['id'] !== 'string') {
    throw new Error(`Portable ${kind} project metadata is invalid.`);
  }
}

function isJsonValue(value: unknown): value is JsonValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return true;
  }
  if (Array.isArray(value)) return value.every(isJsonValue);
  return isRecord(value) && Object.values(value).every(isJsonValue);
}

function isPortableThumbnail(value: unknown): value is PortableMediaThumbnail {
  return isRecord(value) && typeof value['objectId'] === 'string';
}

function isPortablePresentation(value: unknown): value is PortableAggregatePresentation {
  return (
    isRecord(value) &&
    isRecord(value['entry']) &&
    typeof value['thumbnailObjectId'] === 'string' &&
    (value['previewObjectId'] === undefined || typeof value['previewObjectId'] === 'string')
  );
}

function isPortableProjectAsset(value: unknown): value is PortableProjectAsset {
  return (
    isRecord(value) &&
    isRecord(value['entry']) &&
    !('assetId' in value['entry']) &&
    typeof value['entry']['id'] === 'string' &&
    typeof value['filename'] === 'string' &&
    (value['publishToLibrary'] === undefined || typeof value['publishToLibrary'] === 'boolean') &&
    (value['libraryMediaId'] === undefined ||
      (value['libraryMediaId'] === `project-asset:${value['entry']['id']}` &&
        value['publishToLibrary'] !== false)) &&
    typeof value['objectId'] === 'string'
  );
}

function isPortableProjectExport(value: unknown): value is PortableProjectExport {
  return (
    isRecord(value) &&
    isRecord(value['entry']) &&
    !('assetId' in value['entry']) &&
    typeof value['entry']['id'] === 'string' &&
    typeof value['objectId'] === 'string' &&
    (value['libraryMediaId'] === undefined ||
      value['libraryMediaId'] === `export:${value['entry']['id']}`) &&
    (value['thumbnail'] === undefined || isPortableThumbnail(value['thumbnail']))
  );
}

function isPortableScenarioAsset(value: unknown): value is PortableScenarioAsset {
  return (
    isRecord(value) &&
    isRecord(value['entry']) &&
    !('assetId' in value['entry']) &&
    typeof value['entry']['id'] === 'string' &&
    typeof value['objectId'] === 'string'
  );
}

function isPortableStepDocument(value: unknown): value is PortableScenarioStepDocument {
  return (
    isRecord(value) &&
    typeof value['projectId'] === 'string' &&
    typeof value['stepId'] === 'string' &&
    isRecord(value['document']) &&
    Array.isArray(value['document']['assets'])
  );
}

function hasOptionalPortableSidecars(value: Record<string, unknown>): boolean {
  return (
    (value['thumbnail'] === undefined || isPortableThumbnail(value['thumbnail'])) &&
    (value['presentation'] === undefined || isPortablePresentation(value['presentation']))
  );
}

function isPortableVideoProjectMetadata(value: unknown): value is PortableVideoProjectMetadata {
  return (
    isRecord(value) &&
    isRecord(value['entry']) &&
    !Object.hasOwn(value['entry'], 'history') &&
    !Object.hasOwn(value['entry'], 'historyPublicationId') &&
    typeof value['entry']['id'] === 'string' &&
    isRecord(value['entry']['project']) &&
    Array.isArray(value['projectAssets']) &&
    value['projectAssets'].every(isPortableProjectAsset) &&
    Array.isArray(value['projectExports']) &&
    value['projectExports'].every(isPortableProjectExport) &&
    hasOptionalPortableSidecars(value)
  );
}

/** Admits the bounded history object before its project/image references are remapped. */
export function decodePortableScenarioHistory(
  value: unknown,
  projectId: string
): PortableScenarioSavedVersion[] {
  if (!isPortableScenarioHistory(value, projectId))
    throw new Error('Portable guide history is invalid.');
  return value;
}

/** Legacy arrays and compact checkpoint graphs use the same bounded history object role. */
export function decodePortableScenarioHistoryBody(
  value: unknown,
  projectId: string,
  current: JsonValue
): {
  history: PortableScenarioSavedVersion[];
  editingHistory?: { version: 1; past: JsonValue[]; future: JsonValue[] };
} {
  if (Array.isArray(value)) return { history: decodePortableScenarioHistory(value, projectId) };
  if (
    new TextEncoder().encode(JSON.stringify(value)).byteLength > MAX_PORTABLE_SCENARIO_HISTORY_BYTES
  )
    throw new Error('Portable guide history exceeds the metadata limit.');
  const entry = decodePortableScenarioUnitHistory(value, projectId);
  if (!sameScenarioStoredValue(encodePortableGuideProject(entry.project), current))
    throw new Error('Portable Scenario history current project differs from metadata.');
  return {
    history: (entry.history ?? []).map((version) => ({
      ...version,
      project: encodePortableGuideProject(version.project),
    })),
    editingHistory: {
      version: 1,
      past: entry.editingHistory!.past.map(encodePortableGuideProject),
      future: entry.editingHistory!.future.map(encodePortableGuideProject),
    },
  };
}

function isPortableScenarioHistory(
  value: unknown,
  projectId: string
): value is PortableScenarioSavedVersion[] {
  return (
    Array.isArray(value) &&
    value.length <= SCENARIO_HISTORY_LIMIT &&
    value.every(
      (version) =>
        isRecord(version) &&
        typeof version['revision'] === 'number' &&
        Number.isSafeInteger(version['revision']) &&
        version['revision'] >= 0 &&
        typeof version['savedAt'] === 'number' &&
        Number.isFinite(version['savedAt']) &&
        isRecord(version['project']) &&
        version['project']['id'] === projectId &&
        isJsonValue(version['project'])
    ) &&
    new TextEncoder().encode(JSON.stringify(value)).byteLength <=
      MAX_PORTABLE_SCENARIO_HISTORY_BYTES
  );
}

function isPortableScenarioExport(
  value: unknown
): value is PortableScenarioProjectMetadata['exports'][number] {
  if (!isRecord(value) || !parseScenarioExportEntry({ ...value, html: undefined })) return false;
  const html = value['html'];
  return (
    html === undefined ||
    (value['format'] === 'html' &&
      typeof value['size'] === 'number' &&
      Number.isSafeInteger(value['size']) &&
      value['size'] > 0 &&
      isRecord(html) &&
      (html['mode'] === 'guide' || html['mode'] === 'tour') &&
      !('assetId' in html) &&
      typeof html['objectId'] === 'string' &&
      html['objectId'].length > 0 &&
      html['objectId'].length <= 160)
  );
}

function isPortableScenarioProjectMetadata(
  value: unknown
): value is PortableScenarioProjectMetadata {
  return (
    isRecord(value) &&
    isRecord(value['entry']) &&
    typeof value['entry']['id'] === 'string' &&
    isJsonValue(value['entry']['project']) &&
    value['entry']['history'] === undefined &&
    value['entry']['editingHistory'] === undefined &&
    (value['historyObjectId'] === undefined ||
      (typeof value['historyObjectId'] === 'string' &&
        value['historyObjectId'].length > 0 &&
        value['historyObjectId'].length <= 160)) &&
    Array.isArray(value['assets']) &&
    value['assets'].every(isPortableScenarioAsset) &&
    Array.isArray(value['exports']) &&
    value['exports'].every(isPortableScenarioExport) &&
    Array.isArray(value['exportThumbnails']) &&
    value['exportThumbnails'].every(
      (item) =>
        isRecord(item) &&
        typeof item['exportId'] === 'string' &&
        isPortableThumbnail(item['thumbnail'])
    ) &&
    Array.isArray(value['stepDocuments']) &&
    value['stepDocuments'].every(isPortableStepDocument) &&
    hasOptionalPortableSidecars(value)
  );
}

const PORTABLE_PROJECT_REF_KEY = 'projectAssetRef';

/**
 * Portable metadata forbids local asset keys; every project asset reference
 * inside the project tree (clips, embedded shapes, scene background) travels
 * renamed and is remapped through the restored asset id map on publication.
 */
export function encodePortableVideoProjectAssetRefs(project: unknown): unknown {
  return renameProjectAssetRefs(project, 'assetId', PORTABLE_PROJECT_REF_KEY);
}

export function decodePortableVideoProjectAssetRefs(project: unknown): unknown {
  return renameProjectAssetRefs(project, PORTABLE_PROJECT_REF_KEY, 'assetId');
}

function renameProjectAssetRefs(value: unknown, sourceKey: string, targetKey: string): unknown {
  if (Array.isArray(value))
    return value.map((item) => renameProjectAssetRefs(item, sourceKey, targetKey));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key === sourceKey && typeof child === 'string' ? targetKey : key,
      key === sourceKey && typeof child === 'string'
        ? child
        : renameProjectAssetRefs(child, sourceKey, targetKey),
    ])
  );
}

export function parsePortableVideoProjectMetadata(value: unknown): PortableVideoProjectMetadata {
  assertPortableProjectBase(value, 'video');
  if (!isPortableVideoProjectMetadata(value)) {
    throw new Error('Portable video project children are invalid.');
  }
  const projectAssets = value.projectAssets.map((asset) => {
    if (asset.videoReview === undefined) return asset;
    if (typeof asset.entry.mimeType !== 'string' || !asset.entry.mimeType.startsWith('video/'))
      throw new Error('Video review requires video media.');
    const videoReview = parsePortableVideoReview(
      asset.videoReview,
      `project-asset:${asset.entry.id}`
    );
    if (videoReview.workspace.source.size !== asset.entry.size)
      throw new Error('Video review source size is inconsistent.');
    return { ...asset, videoReview };
  });
  const projectExports = value.projectExports.map((item) => {
    if (item.videoReview === undefined) return item;
    if (!(item.entry.mimeType ?? 'video/webm').startsWith('video/'))
      throw new Error('Video review requires video media.');
    const videoReview = parsePortableVideoReview(item.videoReview, `export:${item.entry.id}`);
    if (videoReview.workspace.source.size !== item.entry.size)
      throw new Error('Video review source size is inconsistent.');
    return { ...item, videoReview };
  });
  assertExactPortableVideoProjectAssetInventory({
    project: value.entry.project,
    projectAssets,
    projectExports,
    ...(value.history
      ? { historicalSources: parsePortableVideoProjectHistory(value.history).sources }
      : {}),
  });
  return {
    ...value,
    projectAssets,
    projectExports,
    ...(value.history === undefined
      ? {}
      : { history: parsePortableVideoProjectHistory(value.history) }),
  };
}

/** Retained versions can reference a step document absent from the current project. */
export function layerMaskScenarioVersion(value: unknown) {
  const steps = isRecord(value) ? value['stepDocuments'] : undefined;
  if (!Array.isArray(steps)) return undefined;
  let required = 0;
  for (const entry of steps) {
    const document = isRecord(entry) ? entry['document'] : undefined;
    const stored = isRecord(document) ? document['version'] : undefined;
    if (typeof stored === 'number' && Number.isSafeInteger(stored))
      required = Math.max(required, stored - 1);
  }
  return required >= 6 ? required : undefined;
}

export function parsePortableScenarioProjectMetadata(
  value: unknown
): PortableScenarioProjectMetadata {
  assertPortableProjectBase(value, 'scenario');
  if (!isPortableScenarioProjectMetadata(value)) {
    throw new Error('Portable scenario project children are invalid.');
  }
  assertUniquePortableScenarioChildIdentities(value);
  for (const entry of value.stepDocuments) assertPortableEditorDocument(entry.document);
  return value;
}
