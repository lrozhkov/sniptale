import { parseVideoProjectEntry } from '../projects/read-guards';
import type { RampWorkspace, VideoWorkspace } from '../review-workspaces/contracts';
import type { ReviewDocument } from '../../../features/video/review/types';
import { replayReviewHistory } from '../../../features/video/review/document';
import { collectSequenceReferences } from '../../../features/video/review/montage/references';
import {
  getAdmittedVideoWorkspaceDocument,
  parseVideoWorkspace,
} from '../review-workspaces/parser';
import { collectReviewAssetReferences } from '../review-workspaces/asset-refs';
import { collectVideoProjectWorkspaceSources } from '../projects/history-contracts';

export const USAGE_REFERENCE_INDEX = 'usageReferenceKeys';
export const USAGE_INDEX_MARKER = 'indexed:v2';

/** Typed locators distinguish Library identities, private resources and recording origins. */
export function usageReferenceKey(kind: string, id: string): string {
  return JSON.stringify([kind, id]);
}

/** Derived keys are recomputed at the owning write, never accepted from an imported index. */
export function withVideoProjectUsage<T extends object>(
  value: T
): T & { usageReferenceKeys: string[] } {
  const entry = parseVideoProjectEntry(value);
  const keys = new Set([USAGE_INDEX_MARKER]);
  if (entry) {
    for (const ref of collectVideoProjectWorkspaceSources(entry))
      keys.add(usageReferenceKey(ref.kind, ref.id));
  }
  return { ...value, usageReferenceKeys: [...keys] };
}

/** Video placement is distinct from the physical dependencies of Undo and Redo. */
export function activeReviewMedia(
  workspace: VideoWorkspace | RampWorkspace,
  current?: ReviewDocument
): ReadonlySet<string> {
  if (workspace.formatVersion !== 5 && workspace.formatVersion !== 7)
    return new Set([workspace.sourceMediaId ?? workspace.aggregateId]);
  const document =
    current ??
    getAdmittedVideoWorkspaceDocument(workspace) ??
    replayReviewHistory(workspace.history, workspace.cursor, workspace.source, workspace.baseline);
  if (!document.sequence) throw new RangeError('missing-video-sequence');
  return new Set(collectSequenceReferences(document.sequence).active.keys());
}

export function reviewWorkspaceUsageKeys(
  workspace: VideoWorkspace | RampWorkspace,
  current?: ReviewDocument
) {
  const keys = new Set([USAGE_INDEX_MARKER]);
  for (const id of activeReviewMedia(workspace, current))
    keys.add(usageReferenceKey('library-asset', id));
  for (const ref of collectReviewAssetReferences(workspace)) {
    if (ref.startsWith('project-asset:'))
      keys.add(usageReferenceKey('project-asset', ref.slice('project-asset:'.length)));
  }
  return [...keys];
}

/** Rebuild the catalogue from admitted content after import or an explicit metadata write. */
export function withReviewWorkspaceUsage<T extends object>(
  value: T
): T & { usageReferenceKeys: string[] } {
  const workspace = parseVideoWorkspace(value);
  return {
    ...value,
    usageReferenceKeys: workspace ? reviewWorkspaceUsageKeys(workspace) : [USAGE_INDEX_MARKER],
  };
}
