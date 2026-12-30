import { isRampStorageVersion } from './contracts';
import { inspectStoredWorkspace, readWorkspaceStorage } from './storage';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import type { QuickEditAdvancedContent } from '../../../features/video/review/advanced/types';
import { loadQuickEditAdvancedState } from '../../../features/video/review/advanced/validation';
import { reviewHistoryContent } from '../../../features/video/review/history-value';
import { parseReviewSource } from '../../../features/video/review/source-identity';
import type { ReviewOperation } from '../../../features/video/review/types';
import {
  parseReviewDocumentBaseline,
  parseReviewOperation,
} from '../../../features/video/review/validation';
import type { IndexedDbWriteTransaction } from '../infrastructure/indexed-db/core';
import {
  VIDEO_WORKSPACES_STORE,
  VIDEO_WORKSPACE_DRAFTS_STORE,
  VIDEO_WORKSPACE_HISTORY_STORE,
} from '../infrastructure/indexed-db/core.stores';
import {
  inspectVideoWorkspace,
  parseRetainedVideoWorkspaceDraft,
  workspaceOperationDuration,
} from './parser';
import { parseWorkspaceProject } from './project-metadata';
import {
  WORKSPACE_CURRENT_DOCUMENT_ORDINAL,
  WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL,
  computeReviewDocumentDigest,
  isValidBaselineSchemaVersion,
  isValidHistoryOperationIds,
  parseWorkspaceStorageLayout,
} from './storage-format';

function collectContent(content: QuickEditAdvancedContent, retained: Set<string>) {
  const retain = (value: unknown) => {
    if (isLibraryFont(value) && value.startsWith('face-file-')) retained.add(value);
  };
  retain(content.captions?.style.font);
  retain(content.watermark?.text.font);
  for (const fragment of content.text?.fragments ?? []) retain(fragment.style?.font);
  for (const clip of content.annotationEffects?.textClips ?? []) retain(clip.appearance?.family);
}

function collectRecovery(value: unknown, retained: Set<string>) {
  if (value === undefined) return;
  if (typeof value !== 'string') throw new Error('Invalid review recovery.');
  const raw: unknown = JSON.parse(value);
  if (!isRecord(raw) || 'recoveryV1' in raw) throw new Error('Invalid review recovery.');
  const recovery = loadQuickEditAdvancedState(raw, []);
  if (!recovery) throw new Error('Unsupported review recovery.');
  collectContent(recovery, retained);
}

function collectOperation(operation: ReviewOperation, retained: Set<string>) {
  const content = reviewHistoryContent(operation);
  if (!content) return;
  collectContent(content.before, retained);
  collectContent(content.after, retained);
}

async function collectRows(
  tx: IndexedDbWriteTransaction,
  head: Record<string, unknown>,
  retained: Set<string>
) {
  if (isRampStorageVersion(head['formatVersion']) && typeof head['aggregateId'] === 'string') {
    const storage = await readWorkspaceStorage(tx, head['aggregateId']);
    const { workspace } = inspectStoredWorkspace(storage);
    if (!workspace?.baseline) throw new Error('Invalid speed profile history.');
    collectContent(workspace.baseline.advancedContent, retained);
    collectContent(workspace.advanced, retained);
    collectRecovery(workspace.advanced.recoveryV1, retained);
    for (const operation of workspace.history) collectOperation(operation, retained);
    return {
      rows: storage.rows.length,
      source: workspace.source,
      formatVersion: workspace.formatVersion,
    };
  }
  if (head['formatVersion'] === 1) {
    const { workspace } = inspectVideoWorkspace(head, 'transient');
    if (!workspace) throw new Error('Invalid inline review history.');
    collectContent(workspace.advanced, retained);
    collectRecovery(workspace.advanced.recoveryV1, retained);
    for (const operation of workspace.history) collectOperation(operation, retained);
    return { rows: 0, source: workspace.source, formatVersion: workspace.formatVersion };
  }
  const layout = parseWorkspaceStorageLayout(head);
  const source = parseReviewSource(head['source']);
  const ids = head['historyOperationIds'];
  const cursor = head['cursor'];
  if (
    !source ||
    !layout ||
    typeof cursor !== 'number' ||
    !Number.isSafeInteger(cursor) ||
    cursor < 0 ||
    cursor > layout.count ||
    (layout.hasProject ? !parseWorkspaceProject(head['project']) : 'project' in head) ||
    (layout.hasCurrentDocument &&
      (!isValidHistoryOperationIds(ids, layout.count) ||
        !isValidBaselineSchemaVersion(head['baselineSchemaVersion'])))
  )
    throw new Error('Invalid review history layout.');

  // The compound primary key makes ordinals unique. Their range and count prove coverage.
  const formatVersion = layout.logicalVersion;
  const seen = new Set<string>();
  const history = tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE);
  let rows = 0;
  let item = await history.index('aggregateId').openCursor(layout.aggregateId);
  while (item) {
    const row: unknown = item.value;
    if (!layout.acceptsRow(row)) throw new Error('Unexpected review history row.');
    if (row.ordinal > 0) {
      const duration = workspaceOperationDuration(formatVersion, source.duration, row['operation']);
      const operation = parseReviewOperation(row['operation'], duration, 'transient');
      if (
        !operation ||
        seen.has(operation.id) ||
        (Array.isArray(ids) && ids[row.ordinal - layout.start - 1] !== operation.id)
      )
        throw new Error('Invalid review history operation.');
      seen.add(operation.id);
      collectOperation(operation, retained);
    } else if (row.ordinal === 0 && !layout.complete) {
      const advanced = loadQuickEditAdvancedState(row['advanced'], []);
      if (!advanced || row['advanced'] === undefined) throw new Error('Invalid review state.');
      collectContent(advanced, retained);
      collectRecovery(advanced.recoveryV1, retained);
    } else if (row.ordinal !== WORKSPACE_EFFECT_SNAPSHOTS_ORDINAL) {
      const current = row.ordinal === WORKSPACE_CURRENT_DOCUMENT_ORDINAL;
      const raw = row[current ? 'document' : 'baseline'];
      const document = parseReviewDocumentBaseline(raw, source.duration);
      if (
        !document ||
        (formatVersion === 5) !== Boolean(document.sequence) ||
        (current && computeReviewDocumentDigest(raw) !== head['currentDocumentDigest'])
      )
        throw new Error('Invalid review document.');
      collectContent(document.advancedContent, retained);
      if (!current) collectRecovery(row['recoveryV1'], retained);
    }
    rows++;
    item = await item.continue();
  }
  if (rows !== layout.rowCount) throw new Error('Incomplete review history.');
  return { rows, source, formatVersion };
}

/** Scan every persisted branch and reject missing or detached rows in the deletion transaction. */
export async function collectReviewFontReferences(
  tx: IndexedDbWriteTransaction,
  retained: Set<string>
): Promise<void> {
  const drafts = tx.objectStore(VIDEO_WORKSPACE_DRAFTS_STORE);
  let historyRows = 0;
  let draftRows = 0;
  let cursor = await tx.objectStore(VIDEO_WORKSPACES_STORE).openCursor();
  while (cursor) {
    const head: unknown = cursor.value;
    if (!isRecord(head) || typeof head['aggregateId'] !== 'string' || !head['aggregateId'])
      throw new Error('Invalid review head.');
    const workspace = await collectRows(tx, head, retained);
    historyRows += workspace.rows;
    const draft: unknown = await drafts.get(head['aggregateId']);
    if (draft !== undefined) {
      // Drafts hold plain annotation text only. Never treat a matching string as a face.
      if (!parseRetainedVideoWorkspaceDraft(draft, workspace))
        throw new Error('Invalid review draft.');
      draftRows++;
    }
    cursor = await cursor.continue();
  }
  if (
    historyRows !== (await tx.objectStore(VIDEO_WORKSPACE_HISTORY_STORE).count()) ||
    draftRows !== (await drafts.count())
  )
    throw new Error('Detached review history or draft.');
}
