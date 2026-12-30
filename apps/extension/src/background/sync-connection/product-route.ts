import { isLibraryToolSender } from '../../platform/navigation/extension-pages/library-frame';
import { getMediaLibraryEntry } from '../../composition/persistence/media-library/index.library';
import {
  listVideoProjectsForEditing,
  listVideoWorkspaceSummaries,
} from '../../composition/persistence/review-workspaces/summaries';
import {
  readSyncCheckpointInterval,
  requestSyncCheckpointFlush,
  requestSyncCheckpointExit,
  updateSyncCheckpointInterval,
} from '../../composition/persistence/sync-capture/checkpoint-commands';
import { SecretProtectionLockedError } from '../../composition/persistence/secret-protection/model';
import { SyncLocalOnlyError } from '../../composition/persistence/remote-connection/local-only';
import { readCurrentCatalogCard } from '../../workflows/sync-transfer/catalog-view';
import { readNativeCacheStatus } from '../../workflows/sync-transfer/native-cache-policy';
import {
  readNativeCacheRootStatus,
  setNativeCacheBudget,
  setNativeCacheRootPinned,
} from '../../workflows/sync-transfer/native-cache';
import {
  MessageType,
  type ResponseSender,
} from '@sniptale/runtime-contracts/messaging/message-types';
import { parseSyncProductRequest } from '../../contracts/messaging/contracts/runtime/sync-product';
import type {
  SyncLibraryBackupOptions,
  SyncNativeEditingRoot,
  SyncProductCommand,
  SyncProductResult,
  SyncPopupRuntimeStatus,
} from '../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import { loadSyncConnection } from '../../composition/persistence/remote-connection/store';
import { loadSyncWorkspaceSelection } from '../../composition/persistence/remote-connection/workspace-selection';
import {
  classifySettingsPageSenderUrl,
  isGallerySenderUrl,
  isImageEditorSenderUrl,
  isScenarioEditorSenderUrl,
  isCanonicalPopupSenderUrl,
} from '../../platform/navigation/extension-pages/sender-url';
import {
  resolveVideoEditorDocument,
  type VideoEditorTarget,
} from '../../platform/navigation/extension-pages/video-editor';
import {
  SyncConnectionCoordinatorError,
  type createSyncConnectionCoordinator,
} from './coordinator';

type Coordinator = ReturnType<typeof createSyncConnectionCoordinator>;
let productCoordinator: Coordinator | null = null;
let enrollmentWakeup: (() => void) | undefined;
let runtimeStatusReader: (() => Promise<SyncPopupRuntimeStatus>) | undefined;
/** Runtime wiring retains the existing sync lifecycle owner, never a second executor. */
export function configureSyncProductRoute(
  coordinator: Coordinator,
  onEnrolled?: () => void,
  readRuntimeStatus?: () => Promise<SyncPopupRuntimeStatus>
): void {
  productCoordinator = coordinator;
  enrollmentWakeup = onEnrolled;
  runtimeStatusReader = readRuntimeStatus;
}
function wakeSyncQueue(): void {
  try {
    enrollmentWakeup?.();
  } catch {
    // The durable command survives a missed wakeup; the normal alarm can resume it.
  }
}
function matchesReviewRoot(target: VideoEditorTarget, root: SyncNativeEditingRoot): boolean {
  return (
    root.rootId === target.id &&
    ((target.kind === 'workspace' && root.rootKind === 'video-review') ||
      (target.kind === 'media' && root.rootKind === 'media'))
  );
}

function matchesReviewBackup(
  target: VideoEditorTarget,
  options: SyncLibraryBackupOptions
): boolean {
  const { selected } = options;
  return (
    target.kind === 'workspace' &&
    !options.requireFolders &&
    options.scope === 'selected' &&
    selected?.mediaAssetIds.length === 1 &&
    selected.mediaAssetIds[0] === target.id &&
    !selected.videoProjectIds.length &&
    !selected.scenarioProjectIds.length
  );
}

/** A URL binds an ID but cannot establish whether the named Review or original is still active. */
async function hasEditingTarget(target: VideoEditorTarget) {
  if (target.kind === 'workspace') {
    const [review] = await listVideoWorkspaceSummaries([target.id]);
    return (
      review?.aggregateId === target.id &&
      review.lifecycle.trashedAt === undefined &&
      review.unavailableReason === null
    );
  }
  if (target.kind !== 'media') return false;
  const entry = await getMediaLibraryEntry(target.id);
  if (
    !entry ||
    entry.id !== target.id ||
    entry.lifecycle?.trashedAt !== undefined ||
    !entry.mimeType.startsWith('video/') ||
    (entry.recordingGroup && entry.recordingGroup.role !== 'display')
  )
    return false;
  return (
    entry.savedIndependently !== false || (await listVideoProjectsForEditing(target.id)).length > 0
  );
}

// Only the initiating Review document can observe or cancel its chosen Library file.
const reviewSelections = new Map<
  string,
  { documentId: string; kind: 'file-read' | 'replica-prepare' | 'native-prepare' }
>();

function reviewPickerCommand(command: SyncProductCommand, start = false) {
  if (command.kind === 'native-prepare')
    return (
      command.fromPicker === true &&
      (command.root.rootKind === 'media' || (start && command.root.rootKind === 'video-review'))
    );
  if (command.kind === 'file-read')
    return command.selection.rootKind === 'media' && command.exportId === null;
  if (command.kind === 'replica-prepare')
    return (
      command.preserveNative === true &&
      (command.selection.rootKind === 'media' || command.selection.rootKind === 'video-review')
    );
  return false;
}

async function hasReviewStartSelection(
  command: Extract<SyncProductCommand, { kind: 'replica-prepare' | 'file-read' }>
) {
  const card = await readCurrentCatalogCard(command.selection);
  if (
    !card ||
    card.lifecycle?.trashedAt !== undefined ||
    card.lifecycle?.storageClass === 'temporary'
  )
    return false;
  if (command.selection.rootKind === 'video-review')
    return command.kind === 'replica-prepare' && card.kind === 'video-review';
  return (
    command.selection.rootKind === 'media' &&
    card.kind === 'video' &&
    card.mimeType?.startsWith('video/') === true &&
    !card.auxiliaryRecording &&
    (!card.recordingGroup || card.recordingGroup.role === 'display')
  );
}

const reviewObservationPolicy = {
  policyStateId: 'sync-review-selections',
  allows(
    target: VideoEditorTarget | null,
    command: Extract<SyncProductCommand, { kind: 'inspect' | 'cancel' }>,
    documentId?: string
  ) {
    if (command.advisory) return false;
    const chosen = reviewSelections.get(command.requestId);
    if (chosen) return chosen.documentId === documentId;
    return !!target && command.kind === 'inspect';
  },
} as const;

function allowsReviewCommand(
  target: VideoEditorTarget | null,
  command: SyncProductCommand,
  documentId?: string
) {
  if (command.kind === 'checkpoint-wake') return true;
  if (target && target.kind !== 'media' && target.kind !== 'workspace') return false;
  if (documentId && reviewPickerCommand(command, !target)) return true;
  if (command.kind === 'cancel' || command.kind === 'inspect')
    return reviewObservationPolicy.allows(target, command, documentId);
  if (!target) return false;
  if (command.kind === 'checkpoint-exit') return matchesReviewRoot(target, command.receipt);
  if (command.kind === 'native-prepare')
    return !command.fromPicker && matchesReviewRoot(target, command.root);
  if (command.kind === 'library-backup-prepare')
    return matchesReviewBackup(target, command.options);
  return false;
}

/** Completion contains resource identities. Never return another operation's payload. */
function matchesReviewOperation(
  target: VideoEditorTarget,
  id: string,
  result: SyncProductResult
): boolean {
  if (result.kind !== 'operation' || result.job?.requestId !== id) return false;
  const { job, completion } = result;
  if (job.kind === 'native-prepare')
    return (
      !completion || (completion.kind === 'native' && matchesReviewRoot(target, completion.root))
    );
  if (job.kind === 'library-backup-prepare' && target.kind === 'workspace')
    return (
      !completion ||
      (completion.kind === 'library-backup' && matchesReviewBackup(target, completion.options))
    );
  return false;
}

/** Exact product documents receive only their finite verb set. */
export function isSyncProductSenderAllowed(
  command: SyncProductCommand,
  sender: chrome.runtime.MessageSender
): boolean {
  if (sender.frameId !== undefined && sender.frameId !== 0) return false;
  return allowsProductCommand(command, sender, sender.frameId === 0);
}

/** Keep top-level admission synchronous. Recheck a child at both ingress and dispatch. */
export function authorizeSyncProductSender(
  command: SyncProductCommand,
  sender: chrome.runtime.MessageSender
): boolean | Promise<boolean> {
  if (!sender.frameId) return isSyncProductSenderAllowed(command, sender);
  if (!isImageEditorSenderUrl(sender.url) && !isScenarioEditorSenderUrl(sender.url)) return false;
  return (
    allowsProductCommand(command, sender, true) &&
    isLibraryToolSender(sender, isImageEditorSenderUrl(sender.url) ? 'image' : 'scenario')
  );
}

function allowsProductCommand(
  command: SyncProductCommand,
  sender: chrome.runtime.MessageSender,
  identifiedDocument: boolean
): boolean {
  if (sender.documentLifecycle !== undefined && sender.documentLifecycle !== 'active') return false;
  if (isCanonicalPopupSenderUrl(sender.url)) {
    return (
      sender.id === globalThis.chrome?.runtime?.id &&
      !!sender.id &&
      !sender.tab &&
      (command.kind === 'runtime-status' || command.kind === 'checkpoint-flush')
    );
  }
  if (command.kind === 'runtime-status') return false;
  const settings = classifySettingsPageSenderUrl(sender.url) === 'ordinary-settings-page';
  const gallery = isGallerySenderUrl(sender.url);
  const review = resolveVideoEditorDocument(sender);
  if (review) return allowsReviewCommand(review.target, command, sender.documentId);
  const editor = isImageEditorSenderUrl(sender.url) || isScenarioEditorSenderUrl(sender.url);
  if (command.kind === 'checkpoint-exit') {
    if (!identifiedDocument) return false;
    const kind = command.receipt.rootKind;
    if (isImageEditorSenderUrl(sender.url)) return kind === 'media' || kind === 'image-project';
    if (isScenarioEditorSenderUrl(sender.url)) return kind === 'scenario-project';
    return gallery && (kind === 'video-review' || kind === 'media');
  }
  if (command.kind === 'checkpoint-wake')
    return identifiedDocument && (settings || gallery || editor);
  if (
    command.kind === 'connection-resume' ||
    command.kind === 'connection-authentication' ||
    command.kind === 'connection-local-only' ||
    command.kind === 'checkpoint-interval' ||
    command.kind === 'checkpoint-policy' ||
    command.kind === 'checkpoint-flush'
  )
    return settings;
  if (command.kind === 'file-read')
    return gallery || (editor && command.selection.rootKind === 'media');
  if (command.kind === 'replica-prepare')
    return gallery || ((settings || editor) && command.preserveNative === true);
  if (command.kind === 'cache-status') return settings || gallery;
  if (command.kind === 'native-repair') return gallery && sender.frameId === 0;
  if (command.kind === 'cache-budget' || command.kind === 'cache-trim') return settings;
  if (
    command.kind === 'cache-root-status' ||
    command.kind === 'cache-pin' ||
    command.kind === 'native-release'
  )
    return gallery;
  if (command.kind === 'scenario-export-prepare' || command.kind === 'library-backup-prepare')
    return gallery;
  if (command.kind === 'backup-prepare') return settings || gallery || editor;
  if (command.kind === 'native-prepare') return gallery || editor;
  if (editor) return command.kind === 'inspect' || command.kind === 'cancel';
  if (
    command.kind === 'status' ||
    command.kind === 'inspect' ||
    command.kind === 'cancel' ||
    command.kind === 'catalog-refresh'
  )
    return settings || gallery;
  if (
    command.kind === 'workspace-create' ||
    command.kind === 'workspace-discover' ||
    command.kind === 'workspace-join' ||
    command.kind === 'workspace-retry' ||
    command.kind === 'workspace-enroll' ||
    command.kind === 'workspace-abandon'
  )
    return settings;
  return gallery;
}
async function execute(
  command: SyncProductCommand,
  requestId: string,
  sync: Coordinator,
  sender: chrome.runtime.MessageSender
): Promise<SyncProductResult> {
  if (command.kind === 'runtime-status') {
    if (!runtimeStatusReader || sync !== productCoordinator)
      throw new Error('Sync runtime status unavailable');
    const read = runtimeStatusReader;
    const status = await read();
    if (sync !== productCoordinator || read !== runtimeStatusReader)
      throw new Error('Sync runtime status replaced');
    return { kind: 'runtime-status', status };
  }
  if (command.kind === 'checkpoint-exit') {
    const connection = await loadSyncConnection();
    if (!connection) return { kind: 'checkpoint-exit', outcome: 'unconfigured' };
    const result = await requestSyncCheckpointExit(
      connection.binding,
      connection.identity,
      command.receipt
    );
    if (
      sync === productCoordinator &&
      (result.outcome === 'requested' || result.outcome === 'already-due')
    )
      wakeSyncQueue();
    return { kind: 'checkpoint-exit', outcome: result.outcome };
  }
  if (command.kind === 'checkpoint-wake') {
    if (sync === productCoordinator) wakeSyncQueue();
    return { kind: 'checkpoint-woken' };
  }
  if (
    command.kind === 'checkpoint-policy' ||
    command.kind === 'checkpoint-interval' ||
    command.kind === 'checkpoint-flush'
  ) {
    const connection = await loadSyncConnection();
    if (!connection) throw new Error('Sync product command refused');
    const scope = connection.binding;
    if (command.kind === 'checkpoint-policy')
      return { kind: 'checkpoint-policy', intervalMs: await readSyncCheckpointInterval(scope) };
    if (command.kind === 'checkpoint-interval') {
      const { intervalMs } = await updateSyncCheckpointInterval(scope, command.intervalMs);
      if (sync === productCoordinator) wakeSyncQueue();
      return { kind: 'checkpoint-policy', intervalMs };
    }
    const result = await requestSyncCheckpointFlush(scope, connection.identity);
    if (sync === productCoordinator) wakeSyncQueue();
    return { kind: 'checkpoint-flushed', ...result };
  }
  if (command.kind === 'connection-local-only') {
    try {
      const history = await sync.localOnly(command.expected, command.snapshotDigest, requestId);
      return { kind: 'local-only', history };
    } catch (error) {
      if (error instanceof SyncLocalOnlyError)
        return { kind: 'local-only-refused', code: error.code };
      if (error instanceof SyncConnectionCoordinatorError && error.code === 'catalog-changed')
        return { kind: 'local-only-refused', code: 'catalog-changed' };
      throw error;
    }
  }
  if (command.kind === 'cache-status')
    return { kind: 'cache-status', status: await readNativeCacheStatus() };
  if (command.kind === 'cache-budget') {
    const settings = await setNativeCacheBudget(command.budgetBytes, command.revision);
    return { kind: 'cache-budget', budgetBytes: settings.budgetBytes, revision: settings.revision };
  }
  if (command.kind === 'cache-root-status')
    return { kind: 'cache-root', status: await readNativeCacheRootStatus(command.root) };
  if (command.kind === 'cache-pin') {
    await setNativeCacheRootPinned(command.root, command.pinned);
    const status = await readNativeCacheRootStatus(command.root);
    if (!command.pinned || status.ready) return { kind: 'cache-root', status };
    const response = await sync.productCommand(
      requestId,
      { kind: 'native-prepare', root: command.root },
      'gallery'
    );
    if (!response.success) throw new Error('Sync product command refused');
    return response.result;
  }
  if (command.kind === 'connection-resume') {
    await sync.resumeConnection(command.expected);
    if (sync === productCoordinator) wakeSyncQueue();
    return execute({ kind: 'status' }, requestId, sync, sender);
  }
  if (command.kind === 'connection-authentication') {
    await sync.updateAuthentication(command.expected, command.authentication);
    return execute({ kind: 'status' }, requestId, sync, sender);
  }
  if (command.kind === 'status') {
    const showRepair = sender.frameId === 0 && isGallerySenderUrl(sender.url);
    const [connection, workspace, snapshot] = await Promise.all([
      loadSyncConnection(),
      loadSyncWorkspaceSelection(),
      sync.inspect(),
    ]);
    return {
      kind: 'status',
      status: {
        connection: connection
          ? {
              expected: connection.identity,
              phase: connection.phase,
              rootUrl: connection.binding.rootUrl,
              accountId: connection.binding.accountId,
              ...(connection.binding.s3 ? { s3: connection.binding.s3 } : {}),
            }
          : null,
        workspace: workspace
          ? {
              source: workspace.source,
              phase: workspace.phase,
              rootUrl: workspace.rootUrl,
              accountId: workspace.accountId,
              ...(workspace.s3 ? { s3: workspace.s3 } : {}),
            }
          : null,
        workspaceJob: snapshot?.workspace ?? null,
        products: connection
          ? (snapshot?.products ?? []).filter(
              (job) =>
                job.kind !== 'thumbnail-read' &&
                job.kind !== 'automatic-sync' &&
                (job.kind !== 'native-repair' || showRepair)
            )
          : [],
      },
    };
  }
  if (command.kind === 'workspace-create' || command.kind === 'workspace-discover') {
    const source = await sync.planWorkspace(
      command.kind === 'workspace-create'
        ? {
            kind: 'allocation',
            parentUrl: command.parentUrl,
            accountId: command.accountId,
            ...(command.s3 ? { s3: command.s3 } : {}),
          }
        : {
            kind: 'join',
            rootUrl: command.rootUrl,
            accountId: command.accountId,
            previous: command.previous,
            ...(command.s3 ? { s3: command.s3 } : {}),
          }
    );
    await sync.startWorkspace({
      source,
      authentication: command.authentication,
      requestId,
      ...(command.kind === 'workspace-discover' ? { operation: 'discover' as const } : {}),
    });
    return { kind: 'accepted', requestId };
  }
  if (command.kind === 'workspace-join') {
    const source = await sync.selectWorkspace({
      source: command.source,
      prefix: command.prefix,
      expected: command.expected,
    });
    await sync.startWorkspace({ source, authentication: command.authentication, requestId });
    return { kind: 'accepted', requestId };
  }
  if (command.kind === 'workspace-retry') {
    await sync.startWorkspace({
      source: command.source,
      authentication: command.authentication,
      requestId,
      ...(command.operation ? { operation: command.operation } : {}),
    });
    return { kind: 'accepted', requestId };
  }
  if (command.kind === 'workspace-abandon') return sync.abandonWorkspace(command.source);
  if (command.kind === 'workspace-enroll') {
    await sync.enrollWorkspace({
      source: command.source,
      authentication: command.authentication,
      storagePolicy: command.storagePolicy,
    });
    if (sync === productCoordinator) {
      try {
        enrollmentWakeup?.();
      } catch {
        /* The committed connection survives a missed wakeup. */
      }
    }
    return { kind: 'enrolled' };
  }
  const review = resolveVideoEditorDocument(sender);
  const target = review?.target;
  if (
    target &&
    (command.kind === 'native-prepare' ||
      command.kind === 'library-backup-prepare' ||
      reviewPickerCommand(command)) &&
    !(await hasEditingTarget(target))
  )
    throw new Error('Sync product command refused');
  if (
    review?.target === null &&
    (command.kind === 'file-read' || command.kind === 'replica-prepare') &&
    !(await hasReviewStartSelection(command))
  )
    throw new Error('Sync product command refused');
  if (command.kind === 'native-prepare' && command.fromPicker) {
    if (command.root.rootKind === 'video-review') {
      if (!(await hasEditingTarget({ kind: 'workspace', id: command.root.rootId })))
        throw new Error('Sync product command refused');
    } else {
      const entry = await getMediaLibraryEntry(command.root.rootId);
      if (
        !entry ||
        entry.id !== command.root.rootId ||
        entry.savedIndependently === false ||
        entry.lifecycle?.trashedAt !== undefined ||
        entry.lifecycle?.storageClass === 'temporary' ||
        (review?.target === null &&
          (!entry.mimeType.startsWith('video/') ||
            (entry.recordingGroup && entry.recordingGroup.role !== 'display')))
      )
        throw new Error('Sync product command refused');
    }
  }
  const observation = command.kind === 'inspect' || command.kind === 'cancel';
  const consumer =
    classifySettingsPageSenderUrl(sender.url) === 'ordinary-settings-page'
      ? 'settings'
      : observation && (!isGallerySenderUrl(sender.url) || sender.frameId !== 0)
        ? 'editor'
        : 'gallery';
  // The advisory completion channel exposes operation IDs to other extension documents.
  // Never reuse a caller-supplied ID to start or adopt a Review selection.
  const picker = review && reviewPickerCommand(command, !target);
  const operationId = observation ? command.requestId : picker ? crypto.randomUUID() : requestId;
  const response = await sync.productCommand(operationId, command, consumer);
  if (!response.success) throw new Error('Sync product command refused');
  if (
    review &&
    picker &&
    (command.kind === 'replica-prepare' ||
      command.kind === 'file-read' ||
      (command.kind === 'native-prepare' && command.fromPicker))
  ) {
    if (
      response.result.kind !== 'accepted' ||
      response.result.requestId !== operationId ||
      reviewSelections.has(operationId)
    )
      throw new Error('Sync product command refused');
    if (reviewSelections.size >= 128)
      reviewSelections.delete(reviewSelections.keys().next().value!);
    reviewSelections.set(operationId, {
      documentId: review.documentId,
      kind: command.kind,
    });
  }
  if (
    review &&
    command.kind === 'inspect' &&
    (reviewSelections.has(command.requestId) ||
      !target ||
      !matchesReviewOperation(target, command.requestId, response.result))
  ) {
    const chosen = reviewSelections.get(command.requestId);
    const result = response.result;
    if (
      !chosen ||
      chosen.documentId !== sender.documentId ||
      result.kind !== 'operation' ||
      result.job?.kind !== chosen.kind ||
      result.job.requestId !== command.requestId ||
      (result.completion &&
        result.completion.kind !==
          (chosen.kind === 'file-read'
            ? 'file'
            : chosen.kind === 'native-prepare'
              ? 'native'
              : 'replica'))
    )
      throw new Error('Sync product command refused');
    if (result.job.state !== 'running') reviewSelections.delete(command.requestId);
  }
  return response.result;
}
/** The kernel authorizes first; the owner repeats exact parsing and verb admission before effects. */
export function routeSyncProductCommand(
  input: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: ResponseSender,
  coordinator: Coordinator | null = productCoordinator
): boolean {
  const request = parseSyncProductRequest(input);
  if (!request) return false;
  if (request.type !== MessageType.SYNC_PRODUCT_COMMAND) return false;
  const admission = coordinator && authorizeSyncProductSender(request.command, sender);
  if (!coordinator || !admission) {
    sendResponse({ success: false, error: 'Sync product command refused' });
    return true;
  }
  const run = () => execute(request.command, request.requestId, coordinator, sender);
  const result =
    admission === true
      ? run()
      : admission.then((allowed) => {
          if (!allowed) throw new Error('Sync product command refused');
          return run();
        });
  void result.then(
    (result) => sendResponse({ success: true, result }),
    (error) =>
      sendResponse({
        success: false,
        error:
          error instanceof SecretProtectionLockedError
            ? 'secrets-locked'
            : 'Sync product command refused',
      })
  );
  return true;
}
