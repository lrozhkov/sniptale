import { parseRecordingMetadata } from '../../../features/media-hub/recording-metadata';
import {
  VideoExportFormat,
  type VideoExportFormat as VideoExportFormatValue,
  type VideoProject,
} from '../../../features/video/project/types';
import {
  parseHydratableVideoProject,
  isHydratableVideoProjectMetadata,
  type VideoProjectMetadata,
} from '../../../features/video/project/validation';
import { isNumber, isRecord, isString } from '../infrastructure/indexed-db/read-primitives';
import type {
  StoredProjectAssetEntry,
  StoredProjectExportEntry,
  UnsupportedVideoProjectMetadata,
  VideoProjectEntry,
  VideoProjectMetadataEntry,
  VideoProjectEntryReadResult,
} from './contracts';
import { parseLibraryLifecycle } from '../library-lifecycle/parser';
import { parsePersistedVideoProjectHistory } from './history-contracts';

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || isString(value);
}

function isOptionalVideoExportFormat(value: unknown): value is VideoExportFormatValue | undefined {
  return value === undefined || value === VideoExportFormat.WEBM || value === VideoExportFormat.MP4;
}

function isVideoProject(value: unknown): value is VideoProject {
  return parseHydratableVideoProject(value) !== null;
}

export function parseProjectAssetEntry(value: unknown): StoredProjectAssetEntry | null {
  if (!isRecord(value)) return null;
  if (
    !isString(value['id']) ||
    !isString(value['assetId']) ||
    !isString(value['mimeType']) ||
    !isNumber(value['createdAt']) ||
    !isNumber(value['size']) ||
    (value['originMediaId'] !== undefined &&
      (!isString(value['originMediaId']) || value['originMediaId'].length === 0))
  ) {
    return null;
  }
  return {
    assetId: value['assetId'],
    createdAt: value['createdAt'],
    id: value['id'],
    mimeType: value['mimeType'],
    size: value['size'],
    ...(typeof value['originMediaId'] === 'string'
      ? { originMediaId: value['originMediaId'] }
      : {}),
  };
}

export function parseProjectExportEntry(value: unknown): StoredProjectExportEntry | null {
  if (!isRecord(value)) return null;
  const recordingMetadata =
    value['recordingMetadata'] === undefined
      ? undefined
      : parseRecordingMetadata(value['recordingMetadata']);
  if (recordingMetadata === null) return null;
  const format = value['format'];
  const mimeType = value['mimeType'];
  if (
    !isString(value['id']) ||
    !isString(value['assetId']) ||
    !isString(value['projectId']) ||
    !isString(value['filename']) ||
    !isNumber(value['createdAt']) ||
    !isNumber(value['size']) ||
    !isNumber(value['duration']) ||
    !isNumber(value['width']) ||
    !isNumber(value['height']) ||
    !isNumber(value['fps']) ||
    !isOptionalVideoExportFormat(format) ||
    !isOptionalString(mimeType)
  ) {
    return null;
  }
  return {
    assetId: value['assetId'],
    createdAt: value['createdAt'],
    duration: value['duration'],
    filename: value['filename'],
    fps: value['fps'],
    height: value['height'],
    id: value['id'],
    projectId: value['projectId'],
    size: value['size'],
    width: value['width'],
    ...(recordingMetadata === undefined ? {} : { recordingMetadata }),
    ...(format === undefined ? {} : { format }),
    ...(mimeType === undefined ? {} : { mimeType }),
  };
}

/** Resolve the legacy format only for native consumers. Keep stored digests and wire rows unchanged. */
export function withProjectExportMimeType(
  entry: StoredProjectExportEntry
): StoredProjectExportEntry {
  return { ...entry, mimeType: entry.mimeType ?? 'video/webm' };
}

export function isRetiredVideoProjectRow(value: unknown): boolean {
  return isRecord(value) && value['__sniptaleRetiredVideoProjectV1'] === true;
}

export function parseVideoProjectEntry(value: unknown): VideoProjectEntry | null {
  const result = parseVideoProjectEntryResult(value);
  return result.status === 'ready' ? result.entry : null;
}

/** Admit metadata with the same entry identity, lifecycle and revision rules as native rows. */
export function parseVideoProjectMetadataEntry(value: unknown): VideoProjectMetadataEntry | null {
  const result = parseProjectEntryResult(value, isHydratableVideoProjectMetadata);
  return result.status === 'ready' ? result.entry : null;
}

export function parseVideoProjectEntryResult(value: unknown): VideoProjectEntryReadResult {
  return parseProjectEntryResult(value, isVideoProject);
}

/** Current-only reads do not admit or load history. Full native reads and retention stay strict. */
export function parseVideoProjectCurrentEntryResult(value: unknown): VideoProjectEntryReadResult {
  return parseProjectEntryResult(value, isVideoProject, 'current');
}

function parseProjectEntryResult<Project extends VideoProjectMetadata>(
  value: unknown,
  admitProject: (project: unknown) => project is Project,
  scope: 'full' | 'current' = 'full'
):
  | { status: 'ready'; entry: Omit<VideoProjectEntry, 'project'> & { project: Project } }
  | Exclude<VideoProjectEntryReadResult, { status: 'ready' }> {
  if (value === undefined || isRetiredVideoProjectRow(value)) return { status: 'notFound' };
  if (!isRecord(value)) {
    return { diagnostics: ['invalid-video-project-entry'], status: 'invalid' };
  }
  const metadata = parseUnsupportedMetadata(value);
  if (
    metadata &&
    isRecord(value['project']) &&
    Object.hasOwn(value['project'], 'templateInstances')
  ) {
    return {
      metadata,
      reason: 'engine1-template-instances',
      status: 'unsupported',
    };
  }
  if (
    !isString(value['id']) ||
    !admitProject(value['project']) ||
    value['project'].id !== value['id'] ||
    !isNumber(value['createdAt']) ||
    !isNumber(value['updatedAt'])
  ) {
    return {
      diagnostics: ['invalid-video-project-entry'],
      ...(isString(value['id']) ? { opaqueId: value['id'].slice(0, 128) } : {}),
      status: 'invalid',
    };
  }
  const lifecycle = parseLibraryLifecycle(value['lifecycle'], {
    storageClass: 'library',
    updatedAt: value['updatedAt'],
  });
  if (lifecycle === null) {
    return { diagnostics: ['invalid-video-project-entry'], status: 'invalid' };
  }
  const workspaceRevision = value['workspaceRevision'];
  if (
    workspaceRevision !== undefined &&
    !(
      typeof workspaceRevision === 'number' &&
      Number.isInteger(workspaceRevision) &&
      workspaceRevision >= 0
    )
  ) {
    return { diagnostics: ['invalid-video-project-entry'], status: 'invalid' };
  }
  const history =
    scope === 'current' || value['history'] === undefined
      ? undefined
      : parsePersistedVideoProjectHistory(value['history']);
  const historyPublicationId = scope === 'current' ? undefined : value['historyPublicationId'];
  if (
    history === null ||
    (historyPublicationId !== undefined &&
      (!history ||
        typeof historyPublicationId !== 'string' ||
        historyPublicationId.length === 0 ||
        historyPublicationId.length > 200))
  )
    return { diagnostics: ['invalid-video-project-entry'], status: 'invalid' };
  return {
    entry: {
      createdAt: value['createdAt'],
      id: value['id'],
      project: value['project'],
      updatedAt: value['updatedAt'],
      workspaceRevision: workspaceRevision ?? 0,
      ...(history ? { history } : {}),
      ...(typeof historyPublicationId === 'string' ? { historyPublicationId } : {}),
      ...(lifecycle === undefined ? {} : { lifecycle }),
    },
    status: 'ready',
  };
}

function parseUnsupportedMetadata(
  value: Record<string, unknown>
): UnsupportedVideoProjectMetadata | null {
  const project = value['project'];
  if (
    !isString(value['id']) ||
    !isNumber(value['createdAt']) ||
    !isNumber(value['updatedAt']) ||
    !isRecord(project) ||
    project['id'] !== value['id'] ||
    !isString(project['name']) ||
    !isNumber(project['duration']) ||
    !isNumber(project['width']) ||
    !isNumber(project['height'])
  ) {
    return null;
  }
  return {
    createdAt: value['createdAt'],
    duration: project['duration'],
    height: project['height'],
    id: value['id'],
    name: project['name'].slice(0, 512),
    updatedAt: value['updatedAt'],
    width: project['width'],
  };
}
