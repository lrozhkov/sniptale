import { z } from 'zod';
import {
  isFolderId,
  MAX_FOLDER_COUNT,
  MAX_PLACEMENTS,
} from '../../features/media-hub/folders/model';
import { runWithAssetResourceRead } from '../../composition/persistence/assets/resource-sessions';
import { prepareLibraryBackup } from '../../workflows/sync-transfer/retained-library';
import { exportMediaHubBackup, inspectLocalMediaHubBackup } from '../../workflows/media-hub-backup';
import { createOutputFilename } from '../../workflows/file-naming';
import type { LoadedReview } from '../../composition/video-review/use-session';

import type { ArchiveTransferProgress } from '../../composition/archive-transfer';
import { MAX_MEDIA_ARCHIVE_BYTES } from '../../composition/archive-transfer/contracts';
import {
  inspectMediaHubBackup,
  importMediaHubBackup,
  listResumableMediaHubRestores,
  readMediaHubRestoreSummary,
  resumeMediaHubBackupImport,
  type MediaHubImportConflictStrategy,
} from '../../workflows/media-hub-backup';

async function inspectArchive(file: File) {
  if (!file.size || file.size > MAX_MEDIA_ARCHIVE_BYTES) throw Error('invalid');
  const summary = await inspectMediaHubBackup(file);
  const pending = (await listResumableMediaHubRestores()).find(
    (item) => item.archiveFingerprint === summary.archiveFingerprint
  );
  return {
    summary,
    ...(pending
      ? { resumeOperationId: pending.operationId, resumeStrategy: pending.strategy }
      : {}),
  };
}

export function serverBackup() {
  type Inspection = Awaited<ReturnType<typeof inspectArchive>>;
  let pending: { ticket: string; file: File; inspection: Inspection } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active:
    | { ticket: string; controller: AbortController; progress?: ArchiveTransferProgress }
    | undefined;
  function clear() {
    clearTimeout(timer);
    pending = undefined;
  }
  async function inspect(file: File) {
    if (active) throw Error('busy');
    const inspection = await inspectArchive(file);
    const ticket = crypto.randomUUID();
    clear();
    pending = { file, ticket, inspection };
    timer = setTimeout(clear, 15 * 60 * 1000);
    return { ...inspection, ticket };
  }
  async function restore(ticket: string, strategy: MediaHubImportConflictStrategy) {
    if (active || pending?.ticket !== ticket) throw Error('stale');
    const { file, inspection } = pending;
    if (inspection.resumeStrategy && inspection.resumeStrategy !== strategy) throw Error('stale');
    clear();
    const controller = new AbortController();
    active = { ticket, controller };
    const { signal } = controller;
    const onProgress = (progress: ArchiveTransferProgress) => {
      if (active?.ticket === ticket) active.progress = progress;
    };
    let operationId = inspection.resumeOperationId;
    try {
      if (!operationId && strategy === 'replace') {
        const next = await inspectArchive(file);
        if (
          next.resumeOperationId ||
          JSON.stringify(next.summary.conflicts.toSorted()) !==
            JSON.stringify(inspection.summary.conflicts.toSorted())
        )
          throw Error('stale');
      }
      signal.throwIfAborted();
      const result = operationId
        ? await resumeMediaHubBackupImport({ file, operationId, onProgress, signal })
        : await importMediaHubBackup(file, strategy, {
            onSessionCreated: (id) => {
              operationId = id;
            },
            onProgress,
            signal,
          });
      return { result, failed: false, progress: active.progress };
    } catch {
      const state = operationId
        ? await readMediaHubRestoreSummary(operationId).catch(() => null)
        : null;
      return {
        failed: true,
        progress: active.progress,
        ...(state
          ? {
              result: {
                operationId: state.operationId,
                imported: state.committedRootCount - state.skippedRootCount,
                conflictsResolved: state.conflictedRootCount,
                skipped: state.skippedRootCount,
              },
            }
          : {}),
      };
    } finally {
      active = undefined;
    }
  }
  function status(ticket: string, cancel: boolean) {
    if (cancel && pending?.ticket === ticket) clear();
    if (active?.ticket !== ticket) return null;
    if (cancel) active.controller.abort();
    return active.progress ?? null;
  }
  return { inspect, restore, status, clear };
}

const ids = z.array(z.string().min(1).max(1024));
const folderId = z.custom<string>(isFolderId);
const folderItem = z.union([
  z.strictObject({ kind: z.literal('scenario-export'), id: folderId, projectId: folderId }),
  z.strictObject({
    kind: z.enum(['media', 'video-review', 'video-project', 'image-project', 'scenario-project']),
    id: folderId,
  }),
]);
const optionsSchema = z
  .strictObject({
    includeDrafts: z.boolean(),
    includeFolders: z.boolean().optional(),
    folderItems: z.array(folderItem).max(MAX_PLACEMENTS).optional(),
    folderIds: z.array(folderId).min(1).max(MAX_FOLDER_COUNT).optional(),
    folderRevision: folderId.optional(),
    includeSourceMetadata: z.boolean(),
    includeTelemetry: z.boolean(),
    includeWebSnapshots: z.boolean(),
    scope: z.enum(['all', 'selected']),
    selected: z
      .strictObject({ mediaAssetIds: ids, scenarioProjectIds: ids, videoProjectIds: ids })
      .optional(),
  })
  .refine((value) => (value.scope === 'selected') === !!value.selected)
  .refine((value) => !!value.folderIds === !!value.folderRevision)
  .refine(
    ({ folderItems, folderIds, selected, includeFolders }) =>
      (!folderItems && !folderIds) || (!!selected && includeFolders === true && !!folderItems)
  )
  .refine(
    ({ folderIds, selected }) =>
      !!folderIds || !selected || Object.values(selected).some((roots) => roots.length > 0)
  )
  .refine(({ folderItems, selected }) => {
    if (!selected || !folderItems) return true;
    const media = new Set(selected.mediaAssetIds);
    const scenarios = new Set(selected.scenarioProjectIds);
    const videos = new Set(selected.videoProjectIds);
    return folderItems.every((item) => {
      if (item.kind === 'scenario-project') return scenarios.has(item.id);
      if (item.kind === 'scenario-export') return scenarios.has(item.projectId);
      if (item.kind === 'video-project') return videos.has(item.id);
      return media.has(item.id);
    });
  })
  .transform(({ selected, includeFolders, folderItems, folderIds, folderRevision, ...flags }) => ({
    ...flags,
    ...(selected ? { selected } : {}),
    ...(includeFolders !== undefined ? { includeFolders } : {}),
    ...(folderItems ? { folderItems } : {}),
    ...(folderIds && folderRevision ? { folderIds, folderRevision } : {}),
  }));

export function inspectLibraryExport(raw: unknown) {
  return inspectLocalMediaHubBackup(optionsSchema.parse(raw));
}

type Snapshot = ReturnType<LoadedReview['session']['getSnapshot']>['snapshot'];
export async function exportLibraryArchive(raw: unknown, signal: AbortSignal, snapshot?: Snapshot) {
  const input = z
    .strictObject({
      kind: z.literal('archive'),
      ticket: z.uuid(),
      mode: z.enum(['review', 'selection', 'library']),
      options: optionsSchema,
      revision: z.number().int().nonnegative().optional(),
    })
    .parse(raw);
  const { options, mode } = input;
  if ((mode === 'review') !== !!snapshot || (mode !== 'library' && options.scope !== 'selected'))
    throw Error('invalid');
  if (snapshot) {
    const selection = options.selected;
    if (
      options.folderIds ||
      options.folderItems ||
      !selection ||
      selection.mediaAssetIds.length !== 1 ||
      selection.mediaAssetIds[0] !== snapshot.workspace.aggregateId ||
      selection.videoProjectIds.length ||
      selection.scenarioProjectIds.length ||
      snapshot.workspace.revision !== input.revision
    )
      throw Error('stale');
  }
  const name = await createOutputFilename({
    category: 'archives',
    type: mode === 'selection' ? 'media-hub-selection-backup' : 'media-hub-backup',
    extension: 'zip',
  });
  let omitted = 0;
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const blob = new Response(stream.readable).blob();
  void blob.catch(() => undefined);
  try {
    await runWithAssetResourceRead(async () => {
      const emptyFolder =
        options.folderIds &&
        options.selected &&
        Object.values(options.selected).every((roots) => roots.length === 0);
      const prepared = !emptyFolder && (await prepareLibraryBackup(options, signal));
      if (!prepared && mode === 'library') await inspectLocalMediaHubBackup(options);
      await exportMediaHubBackup(options, {
        signal,
        ...(snapshot ? { expectedReview: snapshot } : {}),
        ...(prepared ? { requirePreparedNative: true } : {}),
        ...(mode === 'library'
          ? {
              onOmittedRoots: (count: number) => {
                omitted = count;
              },
            }
          : { requireSelected: true }),
        createSink: async () => ({
          writable: stream.writable,
          close: () => stream.writable.close(),
          abort: (error) => stream.writable.abort(error),
        }),
      });
    });
    return { file: new File([await blob], name, { type: 'application/zip' }), omitted };
  } catch (error) {
    await stream.writable.abort().catch(() => undefined);
    throw error;
  }
}

/** Retain one completed archive until download, expiry or a session change. */
export function archiveRecovery() {
  type Output = Awaited<ReturnType<typeof exportLibraryArchive>>;
  let current: { ticket: string; output: Promise<Output> } | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function clear(ticket?: string) {
    if (ticket !== undefined && ticket !== current?.ticket) return;
    clearTimeout(expiry);
    current = undefined;
  }
  async function start(ticket: string, output: Promise<Output>) {
    clear();
    const job = { ticket, output };
    current = job;
    try {
      const result = await output;
      if (current !== job) throw Error('stale');
      expiry = setTimeout(() => clear(ticket), 30 * 60 * 1000);
      return result;
    } catch (error) {
      if (current === job) clear();
      throw error;
    }
  }
  async function pending() {
    const job = current;
    if (!job) return null;
    const result = await job.output.catch(() => null);
    return current === job && result
      ? { ticket: job.ticket, name: result.file.name, omitted: result.omitted }
      : null;
  }
  function file(ticket: string) {
    if (!current || current.ticket !== ticket) throw Error('stale');
    return current.output;
  }
  return { start, pending, file, clear };
}
