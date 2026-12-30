import {
  isSequenceWorkspace,
  VideoWorkspaceError,
  type DuplicateVideoWorkspaceProjectRequest,
  type VideoWorkspaceSnapshot,
} from '../../composition/persistence/review-workspaces/contracts';
import { getAdmittedVideoWorkspaceDocument } from '../../composition/persistence/review-workspaces/parser';
import {
  duplicateVideoWorkspaceProject,
  readVideoWorkspace,
} from '../../composition/persistence/review-workspaces/store';
import { publishMediaHubLibraryChanged } from '../../features/media-hub/events';
import { replayReviewHistory, reviewDocumentBaseline } from '../../features/video/review/document';
import { collectSequenceReferences } from '../../features/video/review/montage/references';
import { isSequenceVideo } from '../../features/video/review/source-identity';
import type { Failure } from './session-types';

const SUPPORTED_PROJECT_PREFIXES: readonly string[] = ['recording', 'project-asset', 'export'];

/** Builds a new independent project ID matching the originating source kind. */
export function createDuplicateProjectId(sourceMediaIdOrProjectId: string): string {
  const kind = sourceMediaIdOrProjectId.split(':', 1)[0] ?? '';
  if (!SUPPORTED_PROJECT_PREFIXES.includes(kind)) throw new VideoWorkspaceError('invalid');
  return `${kind}:quick-project:${crypto.randomUUID()}`;
}

interface DuplicateReviewProjectRequest {
  aggregateId: string;
  expectedRevision?: number | undefined;
  expectedSourceAssetId?: string | undefined;
  expectedGeneration?: string | undefined;
  newProjectId?: string | undefined;
  sourceMediaId?: string | undefined;
  name?: string | undefined;
  copyLabel?: string | undefined;
  initialCover?: Blob | undefined;
}

interface DuplicateReviewProjectResult {
  snapshot: VideoWorkspaceSnapshot;
  aggregateId: string;
  name: string;
  sourceMediaId: string;
}

interface DuplicateReviewProjectDeps {
  duplicateVideoWorkspaceProject?: (
    request: DuplicateVideoWorkspaceProjectRequest
  ) => Promise<VideoWorkspaceSnapshot>;
  readVideoWorkspace?: typeof readVideoWorkspace;
  publishLibraryChanged?: (ids: string[]) => void;
}

export function resolveDuplicateSourceMediaId(snapshot: VideoWorkspaceSnapshot): string {
  const { workspace } = snapshot;
  if (isSequenceWorkspace(workspace)) {
    const document =
      getAdmittedVideoWorkspaceDocument(workspace) ??
      replayReviewHistory(
        workspace.history,
        workspace.cursor,
        workspace.source,
        reviewDocumentBaseline(workspace)
      );
    const carrier =
      document.sequence?.sources.find(isSequenceVideo) ?? document.sequence?.sources[0];
    if (carrier?.mediaId) return carrier.mediaId;
  }
  return workspace.sourceMediaId ?? workspace.aggregateId;
}

function collectAffectedLibraryIds(
  sourceAggregateId: string,
  created: VideoWorkspaceSnapshot
): string[] {
  const { workspace } = created;
  const ids = new Set<string>([sourceAggregateId, workspace.aggregateId]);
  if (isSequenceWorkspace(workspace)) {
    const document =
      getAdmittedVideoWorkspaceDocument(workspace) ??
      replayReviewHistory(
        workspace.history,
        workspace.cursor,
        workspace.source,
        reviewDocumentBaseline(workspace)
      );
    if (document.sequence) {
      const { active } = collectSequenceReferences(document.sequence);
      for (const mediaId of active.keys()) ids.add(mediaId);
    }
  } else {
    ids.add(workspace.sourceMediaId ?? workspace.aggregateId);
  }
  return [...ids];
}

/**
 * Single command for duplicating a saved video project from both the editor menu
 * and the gallery inspector. Preserves CAS, generation checks, idempotent retry,
 * and library update notification.
 */
export async function duplicateReviewProject(
  request: DuplicateReviewProjectRequest,
  deps: DuplicateReviewProjectDeps = {}
): Promise<DuplicateReviewProjectResult> {
  const duplicate = deps.duplicateVideoWorkspaceProject ?? duplicateVideoWorkspaceProject;
  const read = deps.readVideoWorkspace ?? readVideoWorkspace;
  const publish =
    deps.publishLibraryChanged ?? ((ids: string[]) => publishMediaHubLibraryChanged('update', ids));

  let expectedRevision = request.expectedRevision;
  let expectedSourceAssetId = request.expectedSourceAssetId;
  let hasExpectedGeneration = 'expectedGeneration' in request;
  let expectedGeneration = request.expectedGeneration;
  let newProjectId = request.newProjectId;

  if (!newProjectId) {
    if (request.sourceMediaId) {
      newProjectId = createDuplicateProjectId(request.sourceMediaId);
    } else {
      const current = await read(request.aggregateId);
      if (!current) throw new VideoWorkspaceError('conflict');
      const sourceMediaId = resolveDuplicateSourceMediaId(current);
      newProjectId = createDuplicateProjectId(sourceMediaId);
      if (expectedRevision === undefined) expectedRevision = current.workspace.revision;
      if (expectedSourceAssetId === undefined)
        expectedSourceAssetId = current.workspace.sourceAssetId;
      if (!hasExpectedGeneration) {
        hasExpectedGeneration = true;
        expectedGeneration = current.workspace.generation;
      }
    }
  }

  const created = await duplicate({
    aggregateId: request.aggregateId,
    newProjectId,
    ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    ...(expectedSourceAssetId !== undefined ? { expectedSourceAssetId } : {}),
    ...(hasExpectedGeneration ? { expectedGeneration } : {}),
    ...(request.name !== undefined ? { name: request.name } : {}),
    ...(request.copyLabel !== undefined ? { copyLabel: request.copyLabel } : {}),
    ...(request.initialCover !== undefined ? { initialCover: request.initialCover } : {}),
  });

  publish(collectAffectedLibraryIds(request.aggregateId, created));

  return {
    snapshot: created,
    aggregateId: created.workspace.aggregateId,
    name: created.workspace.project?.name ?? '',
    sourceMediaId: created.workspace.sourceMediaId ?? created.workspace.aggregateId,
  };
}

/** Keep the same destination when the write might have succeeded without an acknowledgement. */
export function duplicateProjectFailure(code: Failure) {
  if (code === 'conflict') {
    return {
      messageKey: 'gallery.videoReview.projectDuplicateConflict',
      clearAttempt: true,
    } as const;
  }
  if (code === 'missing-media' || code === 'changed-source') {
    return {
      messageKey: 'gallery.videoReview.projectDuplicateSourceUnavailable',
      clearAttempt: true,
    } as const;
  }
  return { messageKey: 'gallery.videoReview.projectDuplicateFailed', clearAttempt: false } as const;
}

/** Retains a stable newProjectId across retries of one failed attempt, resetting on new commands. */
export function createDuplicateProjectAttemptTracker() {
  let pending: { aggregateId: string; revision: number | undefined; newProjectId: string } | null =
    null;
  return {
    acquire(aggregateId: string, revision: number | undefined, sourceMediaId: string): string {
      if (pending && pending.aggregateId === aggregateId && pending.revision === revision) {
        return pending.newProjectId;
      }
      const newProjectId = createDuplicateProjectId(sourceMediaId);
      pending = { aggregateId, revision, newProjectId };
      return newProjectId;
    },
    clear() {
      pending = null;
    },
  };
}
