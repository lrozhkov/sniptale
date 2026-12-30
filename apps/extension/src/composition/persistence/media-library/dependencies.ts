import { retainedSequenceSources } from '../review-workspaces/sequence-sources';
import { activeReviewMedia } from './usage-index-keys';
import { isRetiredVideoProjectRow, parseProjectAssetEntry } from '../projects/read-guards';
import { MediaAssetDeletionBlockedError } from './deletion-errors';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type { MediaLibraryEntry } from './contracts';
import type { ScenarioAssetEntry } from '../scenario/contracts';
import type {
  VideoProject,
  VideoProjectAssetSource,
  VideoProjectSource,
} from '../../../features/video/project/types';
import type { RampWorkspace, VideoWorkspace } from '../review-workspaces/contracts';
import { collectReviewAssetReferences } from '../review-workspaces/asset-refs';
import { parsePersistedVideoProjectHistory } from '../projects/history-contracts';
import {
  collectVideoProjectHistorySources,
  VIDEO_PROJECT_HISTORY_SOURCE_KINDS,
  type VideoProjectHistorySourceReference,
} from '../../../features/video/project/history-capture';
import { isHydratableVideoProjectMetadata } from '../../../features/video/project/validation';
import { createProjectAssetMediaId } from '../../../features/media-hub/media-id';

/** Root identity used by every project projection, independent of presentation metadata. */
export type MediaDependencyTarget = Pick<MediaLibraryEntry, 'id' | 'source'> & {
  privateProjectAssetIds?: ReadonlySet<string>;
};

/** Compare source locators independently of serialized property order. */
export function sameMediaSource(
  a: MediaLibraryEntry['source'],
  b: MediaLibraryEntry['source']
): boolean {
  switch (a.kind) {
    case 'screenshot':
      return b.kind === a.kind;
    case 'stored-asset':
      return b.kind === a.kind && a.assetId === b.assetId;
    case 'recording':
      return b.kind === a.kind && a.recordingId === b.recordingId;
    case 'project-asset':
      return b.kind === a.kind && a.projectAssetId === b.projectAssetId;
    case 'project-export':
      return b.kind === a.kind && a.exportId === b.exportId && a.projectId === b.projectId;
    case 'web-snapshot':
      return b.kind === a.kind && a.snapshotId === b.snapshotId;
  }
}

type ScenarioMediaLocator = Pick<
  ScenarioAssetEntry,
  'id' | 'assetId' | 'galleryAssetId' | 'borrowedMediaId'
>;

/** Library insertion membership is distinct from immutable byte ownership. */
export function scenarioChildUsesMedia(
  child: ScenarioMediaLocator,
  media: MediaDependencyTarget
): boolean {
  return (
    child.galleryAssetId === media.id ||
    child.borrowedMediaId === media.id ||
    (media.source.kind === 'stored-asset' &&
      !child.borrowedMediaId &&
      media.id.startsWith('scenario-asset:') &&
      child.id === media.id.slice('scenario-asset:'.length))
  );
}

/** Primary recordings are required by project identity, independent of clip presence. */
export function isVideoPrimaryMediaSource(
  project: Pick<VideoProject, 'baseRecordingId' | 'source'>,
  media: MediaDependencyTarget
): boolean {
  return (
    media.source.kind === 'recording' &&
    (project.baseRecordingId === media.source.recordingId ||
      (project.source.kind === 'recording' &&
        project.source.recordingId === media.source.recordingId))
  );
}

/** Include private acquisition rows so identity is durable before a placement save. */
export function mediaDependencyTarget(
  media: Pick<MediaLibraryEntry, 'id' | 'source'>,
  rawAssets: readonly unknown[]
): MediaDependencyTarget {
  const privateProjectAssetIds = new Set<string>();
  for (const raw of rawAssets) {
    if (!isRecord(raw)) throw new MediaAssetDeletionBlockedError('invalid-graph');
    const origin = raw['originMediaId'];
    if (origin === undefined) continue;
    if (typeof origin !== 'string' || !origin)
      throw new MediaAssetDeletionBlockedError('invalid-graph');
    if (origin !== media.id) continue;
    const entry = parseProjectAssetEntry(raw);
    if (!entry) throw new MediaAssetDeletionBlockedError('source-unavailable');
    privateProjectAssetIds.add(entry.id);
  }
  return { ...media, privateProjectAssetIds };
}

export function reviewReferencesForMedia(media: MediaDependencyTarget): ReadonlySet<string> {
  return new Set([
    ...(media.source.kind === 'project-asset'
      ? [`project-asset:${media.source.projectAssetId}`]
      : []),
    ...[...(media.privateProjectAssetIds ?? [])].map((id) => `project-asset:${id}`),
  ]);
}

/** Auxiliary quick-edit refs include saved history/recovery, excluding the root's own sidecar. */
export function reviewWorkspaceUsesMedia(
  workspace: VideoWorkspace | RampWorkspace,
  media: MediaDependencyTarget,
  includeHistory = true
): boolean {
  if (includeHistory && (workspace.formatVersion === 5 || workspace.formatVersion === 7)) {
    if (retainedSequenceSources(workspace).some((source) => source.mediaId === media.id))
      return true;
  } else if (activeReviewMedia(workspace).has(media.id)) return true;
  const refs = collectReviewAssetReferences(workspace);
  return [...reviewReferencesForMedia(media)].some((ref) => refs.has(ref));
}

interface VideoSourceReference {
  kind: VideoProjectAssetSource['kind'];
  id: string;
}

/** Enumerate insertion identities once for warning, mutation and retention projections. */
export function videoSourceReferences(source: VideoProjectAssetSource): VideoSourceReference[] {
  switch (source.kind) {
    case 'library-asset':
      return [{ kind: source.kind, id: source.mediaId }];
    case 'recording':
      return [{ kind: source.kind, id: source.recordingId }];
    case 'scenario-asset':
      return [{ kind: source.kind, id: source.scenarioAssetId }];
    case 'project-asset':
      return [
        { kind: source.kind, id: source.projectAssetId },
        ...(source.originMediaId
          ? [{ kind: 'library-asset' as const, id: source.originMediaId }]
          : []),
        ...(source.originRecordingId
          ? [{ kind: 'recording' as const, id: source.originRecordingId }]
          : []),
      ];
  }
}

/** Match insertion identities without using filenames or shared bytes as identity. */
export function videoSourceUsesMedia(
  source: VideoProjectAssetSource,
  media: MediaDependencyTarget,
  scenarioChildIds: ReadonlySet<string>
): boolean {
  return videoSourceReferences(source).some((ref) =>
    sourceReferenceUsesMedia(ref, media, scenarioChildIds)
  );
}

function sourceReferenceUsesMedia(
  ref: { kind: unknown; id: string },
  media: MediaDependencyTarget,
  scenarioChildIds: ReadonlySet<string>
): boolean {
  return (
    (ref.kind === 'library-asset' && ref.id === media.id) ||
    (ref.kind === 'recording' &&
      media.source.kind === 'recording' &&
      ref.id === media.source.recordingId) ||
    (ref.kind === 'project-asset' &&
      ((media.source.kind === 'project-asset' && ref.id === media.source.projectAssetId) ||
        media.privateProjectAssetIds?.has(ref.id))) ||
    (ref.kind === 'scenario-asset' && scenarioChildIds.has(ref.id))
  );
}

/** Retained targets are dependencies even after their final current placement is removed. */
export function videoHistoryUsesMedia(
  sources: readonly VideoProjectHistorySourceReference[],
  media: MediaDependencyTarget,
  scenarioChildIds: ReadonlySet<string>
): boolean {
  return sources.some((source) => sourceReferenceUsesMedia(source, media, scenarioChildIds));
}

/** Prove disjointness from every scenario source locator before bypassing full content admission. */
export function scenarioChildIsUnrelated(value: unknown, media: MediaDependencyTarget): boolean {
  return scenarioChildRelation(value, media) === 'unrelated';
}

type MediaDependencyRelation = 'unrelated' | 'linked' | 'unknown';

export function scenarioChildRelation(
  value: unknown,
  media: MediaDependencyTarget
): MediaDependencyRelation {
  if (
    !isRecord(value) ||
    typeof value['id'] !== 'string' ||
    typeof value['assetId'] !== 'string' ||
    (value['galleryAssetId'] !== null && typeof value['galleryAssetId'] !== 'string') ||
    (value['borrowedMediaId'] !== undefined && typeof value['borrowedMediaId'] !== 'string')
  )
    return 'unknown';
  return scenarioChildUsesMedia(
    {
      id: value['id'],
      assetId: value['assetId'],
      galleryAssetId: value['galleryAssetId'],
      ...(typeof value['borrowedMediaId'] === 'string'
        ? { borrowedMediaId: value['borrowedMediaId'] }
        : {}),
    },
    media
  )
    ? 'linked'
    : 'unrelated';
}

function parseVideoDependencySource(value: unknown): VideoProjectAssetSource | null {
  if (!isRecord(value)) return null;
  if (value['kind'] === 'library-asset' && typeof value['mediaId'] === 'string' && value['mediaId'])
    return { kind: 'library-asset', mediaId: value['mediaId'] };
  if (
    value['kind'] === 'recording' &&
    typeof value['recordingId'] === 'string' &&
    value['recordingId']
  )
    return { kind: 'recording', recordingId: value['recordingId'] };
  if (
    value['kind'] === 'project-asset' &&
    typeof value['projectAssetId'] === 'string' &&
    value['projectAssetId']
  ) {
    if (
      (value['originMediaId'] !== undefined &&
        (typeof value['originMediaId'] !== 'string' || !value['originMediaId'])) ||
      (value['originRecordingId'] !== undefined &&
        (typeof value['originRecordingId'] !== 'string' || !value['originRecordingId']))
    )
      return null;
    return {
      kind: 'project-asset',
      projectAssetId: value['projectAssetId'],
      ...(typeof value['originMediaId'] === 'string'
        ? { originMediaId: value['originMediaId'] }
        : {}),
      ...(typeof value['originRecordingId'] === 'string'
        ? { originRecordingId: value['originRecordingId'] }
        : {}),
    };
  }
  if (
    value['kind'] === 'scenario-asset' &&
    typeof value['scenarioAssetId'] === 'string' &&
    value['scenarioAssetId']
  )
    return { kind: 'scenario-asset', scenarioAssetId: value['scenarioAssetId'] };
  return null;
}

function parseVideoDependencyOrigin(value: unknown): VideoProjectSource | null {
  if (!isRecord(value)) return null;
  if (value['kind'] === 'manual') return { kind: 'manual' };
  if (
    value['kind'] === 'recording' &&
    typeof value['recordingId'] === 'string' &&
    value['recordingId']
  )
    return { kind: 'recording', recordingId: value['recordingId'] };
  if (
    value['kind'] === 'scenario' &&
    typeof value['scenarioProjectId'] === 'string' &&
    value['scenarioProjectId']
  )
    return { kind: 'scenario', scenarioProjectId: value['scenarioProjectId'] };
  return null;
}

interface VideoDependencyEnvelope {
  source: VideoProjectSource;
  baseRecordingId: string | null;
  sources: VideoProjectAssetSource[];
  historySources: readonly VideoProjectHistorySourceReference[];
  recordingIds: ReadonlySet<string>;
}

/** Admit every reference-bearing field independently of render metadata. */
export function parseVideoDependencyEnvelope(value: unknown): VideoDependencyEnvelope | null {
  if (!isRecord(value) || !isRecord(value['project'])) return null;
  const publicationId = value['historyPublicationId'];
  if (
    publicationId !== undefined &&
    (value['history'] === undefined ||
      typeof publicationId !== 'string' ||
      publicationId.length === 0 ||
      publicationId.length > 200)
  )
    return null;
  const history =
    value['history'] === undefined
      ? undefined
      : parsePersistedVideoProjectHistory(value['history']);
  if (history === null) return null;
  const project = value['project'];
  if (
    Object.hasOwn(project, 'templateInstances') ||
    !Array.isArray(project['assets']) ||
    !(project['baseRecordingId'] === null || typeof project['baseRecordingId'] === 'string')
  )
    return null;

  const recordingIds = new Set<string>();
  if (isHydratableVideoProjectMetadata(project)) {
    for (const reference of collectVideoProjectHistorySources(project))
      if (reference.kind === 'recording') recordingIds.add(reference.id);
  } else if (
    project['version'] !== 2 &&
    project['version'] !== 3 &&
    project['version'] !== 4 &&
    project['version'] !== 5
  ) {
    return null;
  }

  const source = parseVideoDependencyOrigin(project['source']);
  if (!source) return null;
  const sources: VideoProjectAssetSource[] = [];
  for (const asset of project['assets']) {
    if (!isRecord(asset)) return null;
    const locator = parseVideoDependencySource(asset['source']);
    if (!locator) return null;
    sources.push(locator);
  }
  return {
    source,
    baseRecordingId: project['baseRecordingId'],
    sources,
    historySources: history?.sources ?? [],
    recordingIds,
  };
}

/** Prove disjoint video source envelopes without depending on unrelated render metadata. */
export function videoEntryIsUnrelated(
  value: unknown,
  media: MediaDependencyTarget,
  scenarioChildIds: ReadonlySet<string>
): boolean {
  return videoEntryRelation(value, media, scenarioChildIds) === 'unrelated';
}

export function videoEntryRelation(
  value: unknown,
  media: MediaDependencyTarget,
  scenarioChildIds: ReadonlySet<string>
): MediaDependencyRelation {
  const envelope = parseVideoDependencyEnvelope(value);
  if (!envelope) return 'unknown';
  return videoEnvelopeUsesMedia(envelope, media, scenarioChildIds) ? 'linked' : 'unrelated';
}

/** Older Library rows can carry the project asset identity only in their Library key. */
export function mediaProjectAssetKeyAlias(media: MediaDependencyTarget): string | undefined {
  const prefix = createProjectAssetMediaId('');
  return media.id.startsWith(prefix) ? media.id.slice(prefix.length) || undefined : undefined;
}

/** Add the legacy alias to a read-only Montage dependency target. */
export function withProjectAssetKeyAlias(media: MediaDependencyTarget): MediaDependencyTarget {
  const projectAssetId = mediaProjectAssetKeyAlias(media);
  return projectAssetId
    ? {
        ...media,
        privateProjectAssetIds: new Set([...(media.privateProjectAssetIds ?? []), projectAssetId]),
      }
    : media;
}

/** Check only already-retired Montage rows during unattended Trash cleanup. */
export function videoProjectIsUnrelatedForAutomaticTrashCleanup(
  value: unknown,
  media: MediaDependencyTarget,
  scenarioChildIds: ReadonlySet<string>
): boolean {
  if (isRetiredVideoProjectRow(value) && isRecord(value))
    return !retiredVideoProjectUsesMedia(value, media, scenarioChildIds);
  return videoEntryIsUnrelated(value, media, scenarioChildIds);
}

/** Check native project rows that cannot be opened during confirmed Library deletion. */
export function videoProjectIsUnrelatedForMediaDeletion(
  value: unknown,
  media: MediaDependencyTarget,
  scenarioChildIds: ReadonlySet<string>
): boolean {
  const target = withProjectAssetKeyAlias(media);
  if (isRetiredVideoProjectRow(value) && isRecord(value))
    return !retiredVideoProjectUsesMedia(value, target, scenarioChildIds);

  const envelope = parseVideoDependencyEnvelope(value);
  if (envelope) return !videoEnvelopeUsesMedia(envelope, target, scenarioChildIds);

  if (!isRecord(value) || !isRecord(value['project'])) return false;
  const { templateInstances, ...project } = value['project'];
  if (
    !Array.isArray(templateInstances) ||
    templateInstances.length !== 0 ||
    !isHydratableVideoProjectMetadata(project)
  )
    return false;

  const standard = parseVideoDependencyEnvelope({ ...value, project });
  return standard !== null && !videoEnvelopeUsesMedia(standard, target, scenarioChildIds);
}

function someRecord(
  values: unknown,
  predicate: (value: Record<string, unknown>) => boolean
): boolean {
  return (
    Array.isArray(values) && values.some((value: unknown) => isRecord(value) && predicate(value))
  );
}

function field(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

/** Keep independently readable locators even when the retired document cannot be parsed. */
function retiredVideoProjectUsesMedia(
  value: Record<string, unknown>,
  media: MediaDependencyTarget,
  scenarioChildIds: ReadonlySet<string>
): boolean {
  const matches = (kind: unknown, id: unknown) =>
    typeof id === 'string' &&
    id.length > 0 &&
    sourceReferenceUsesMedia({ kind, id }, media, scenarioChildIds);
  if (
    someRecord(field(value['history'], 'sources'), (source) => {
      const kind = source['kind'];
      const id = source['id'];
      if (VIDEO_PROJECT_HISTORY_SOURCE_KINDS.some((knownKind) => knownKind === kind))
        return matches(kind, id);
      return VIDEO_PROJECT_HISTORY_SOURCE_KINDS.some((knownKind) => matches(knownKind, id));
    })
  )
    return true;

  const project = value['project'];
  if (!isRecord(project)) return false;
  const origin = project['source'];
  if (
    (media.source.kind === 'recording' &&
      project['baseRecordingId'] === media.source.recordingId) ||
    matches('recording', field(origin, 'recordingId'))
  )
    return true;

  if (
    someRecord(project['assets'], (asset) => {
      const source = asset['source'];
      return (
        matches('recording', field(asset['recordingPart'], 'recordingId')) ||
        matches('library-asset', field(source, 'mediaId')) ||
        matches('recording', field(source, 'recordingId')) ||
        matches('scenario-asset', field(source, 'scenarioAssetId')) ||
        matches('project-asset', field(source, 'projectAssetId')) ||
        matches('library-asset', field(source, 'originMediaId')) ||
        matches('recording', field(source, 'originRecordingId'))
      );
    })
  )
    return true;

  if (media.source.kind !== 'recording') return false;
  const recordingId = media.source.recordingId;
  const cursor = project['cursorTrack'];
  const usesRecordingAnchor = (anchor: unknown) =>
    field(anchor, 'kind') === 'recording-source' && field(anchor, 'recordingId') === recordingId;
  return (
    someRecord(
      field(cursor, 'sourceObservations'),
      (group) => group['recordingId'] === recordingId
    ) ||
    someRecord(
      field(cursor, 'samples'),
      (sample) => field(sample['sourceAnchor'], 'recordingId') === recordingId
    ) ||
    someRecord(field(project['cursorFocusPath'], 'segments'), (segment) =>
      usesRecordingAnchor(segment['binding'])
    ) ||
    someRecord(project['actionFeedback'], (group) => group['recordingId'] === recordingId) ||
    someRecord(project['actionEvents'], (event) => usesRecordingAnchor(event['anchor']))
  );
}

function videoEnvelopeUsesMedia(
  envelope: VideoDependencyEnvelope,
  media: MediaDependencyTarget,
  scenarioChildIds: ReadonlySet<string>
): boolean {
  return (
    isVideoPrimaryMediaSource(envelope, media) ||
    (media.source.kind === 'recording' && envelope.recordingIds.has(media.source.recordingId)) ||
    videoHistoryUsesMedia(envelope.historySources, media, scenarioChildIds) ||
    envelope.sources.some((source) => videoSourceUsesMedia(source, media, scenarioChildIds))
  );
}
