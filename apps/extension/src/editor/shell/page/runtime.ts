import {
  prepareEditorHistoryCheckpoint,
  flushDeferredEditorHistory,
  restoreEditorHistoryCheckpoint,
} from '../../controller/history';
import { createRuntimeMessagingTransport } from '../../../platform/runtime-messaging';
import { createSimplifyComputeClient } from '../../../workflows/simplify/compute-client';
import type { EditorEmbedMode } from '../../../features/editor/contracts/embed';
import { getAggregatePresentation } from '../../../composition/persistence/aggregate-presentations';
import { restoreImageAggregateOriginal } from '../../../composition/persistence/image-aggregates';
import type { EditorBootstrapPayload } from '../../../workflows/editor/bootstrap';
import { createImageEditorController, type ImageEditorController } from '../../controller';
import { waitForEditorControllerCanvas } from '../../controller/canvas-ready';
import {
  beginEditorDocumentOpenOperation,
  isCurrentEditorDocumentOpenOperation,
} from '../../document/file-actions/operation';
import { useEditorStore } from '../../state/useEditorStore';
import {
  createEditorSessionAutosaveService,
  type EditorSessionAutosaveService,
} from '../../document/session-autosave';
import {
  ensureEditorPageAggregateId,
  MissingEditorDraftAssetError,
  type EditorImageRecovery,
  readEditorPageLocationState,
  replaceEditorPageAggregateId,
  resolveEditorPageRestoreSource,
} from '../../document/page-session';
export { loadEditorPageDefaults } from './defaults';

interface EditorPageSessionRuntime {
  isCancelled: () => boolean;
  setPageTitle: (pageTitle: string) => void;
}

export type EditorPageServices = {
  autosaveService: EditorSessionAutosaveService;
  bootstrapRevision: number;
  recovery?: EditorImageRecovery | undefined;
  controller: ImageEditorController;
};

/** Gallery presentation is a preview; editable source and objects are saved separately. */
function getAutosavePresentationSize(size: { width: number; height: number }) {
  const width = Math.max(1, size.width);
  const height = Math.max(1, size.height);
  const scale = Math.min(1, 2048 / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function beginEditorPageBootstrapRevision(services: EditorPageServices): number {
  services.bootstrapRevision = (services.bootstrapRevision ?? 0) + 1;
  return services.bootstrapRevision;
}

function isCurrentEditorPageBootstrapRevision(
  services: EditorPageServices,
  revision: number
): boolean {
  return services.bootstrapRevision === revision;
}

function beginEditorPageHydration(runtime: EditorPageSessionRuntime, services: EditorPageServices) {
  const token = beginEditorDocumentOpenOperation(services.controller);
  const revision = beginEditorPageBootstrapRevision(services);
  const isCurrent = () =>
    !runtime.isCancelled() &&
    isCurrentEditorPageBootstrapRevision(services, revision) &&
    isCurrentEditorDocumentOpenOperation(token);
  return { isCurrent, lease: services.autosaveService.beginHydration(isCurrent) };
}

async function openRestoredEditorAsset(
  restoreSource: Extract<
    Awaited<ReturnType<typeof resolveEditorPageRestoreSource>>,
    { kind: 'asset' }
  >,
  runtime: EditorPageSessionRuntime,
  services: EditorPageServices
) {
  services.autosaveService.updateContext({
    requireExistingRoot: !restoreSource.original,
    ...(restoreSource.original ? { original: restoreSource.original } : {}),
    durableRevision: restoreSource.nativeRevision,
    sourceGeneration: restoreSource.sourceGeneration,
    sourceUrl: restoreSource.sourceUrl,
    sourceTitle: restoreSource.sourceTitle,
  });
  runtime.setPageTitle(restoreSource.sourceTitle);
  await services.controller.openImage(restoreSource.dataUrl, restoreSource.filename, {
    browserFrameUrl: restoreSource.sourceUrl,
    pageTitle: restoreSource.sourceTitle,
    sourceFaviconUrl: restoreSource.sourceFaviconUrl,
  });
}

async function openRestoredEditorDraft(
  restoreSource: Extract<
    Awaited<ReturnType<typeof resolveEditorPageRestoreSource>>,
    { kind: 'draft' }
  >,
  aggregateId: string,
  runtime: EditorPageSessionRuntime,
  services: EditorPageServices,
  isCurrent: () => boolean
): Promise<void> {
  runtime.setPageTitle(restoreSource.entry.sourceTitle ?? '');
  const history = restoreSource.entry.history
    ? restoreEditorHistoryCheckpoint(restoreSource.entry.history)
    : null;
  if (restoreSource.entry.history && !history) throw new Error('Stored image history is invalid.');
  await services.controller.loadDocument(restoreSource.entry.document);
  if (!isCurrent()) return;
  if (history) {
    services.controller.history = history;
    services.controller.syncRuntimeState();
  }
  useEditorStore.getState().setCapturedAt(restoreSource.capturedAt);

  const durableRevision = services.autosaveService.getDurableRevision();
  if (durableRevision === null) return;
  const presentation = await getAggregatePresentation({ id: aggregateId, kind: 'image' }).catch(
    () => null
  );
  if (!isCurrent()) return;
  if (presentation?.presentationRevision !== durableRevision) {
    services.autosaveService.schedulePresentation();
  }
}

export function resolveEditorPageSessionSeed() {
  const locationState = readEditorPageLocationState();
  const aggregateId = ensureEditorPageAggregateId(locationState);

  return {
    locationState,
    aggregateId,
  };
}

/** Reset only the exact document observed by the failed opening. */
export async function recoverMissingEditorPageDocument(
  recovery: EditorImageRecovery
): Promise<void> {
  const location = readEditorPageLocationState();
  if (location.assetId !== recovery.routeAssetId || location.originalId)
    throw new Error('The selected Image project changed before recovery.');
  await restoreImageAggregateOriginal(
    recovery.aggregateId,
    recovery.revision,
    recovery.generation,
    recovery.sourceMediaId
  );
  if (
    recovery.aggregateId !== recovery.routeAssetId &&
    readEditorPageLocationState().assetId === recovery.routeAssetId
  )
    replaceEditorPageAggregateId(recovery.aggregateId);
}

export function createEditorPageServices(
  embedMode: EditorEmbedMode | null = null
): EditorPageServices {
  const transport = createRuntimeMessagingTransport();
  const controller = createImageEditorController({
    createSimplifyCompute: () =>
      createSimplifyComputeClient({ send: (request) => transport.sendRuntimeMessage(request) }),
  });
  const autosaveService = createEditorSessionAutosaveService({
    beforeExplicitCapture: async () => {
      await controller.getRasterRuntime()?.prepareRasterSave();
    },
    prepareHistory: (document, mode) => {
      if (mode === 'explicit') flushDeferredEditorHistory(controller.history);
      const history = controller.history;
      const capture = prepareEditorHistoryCheckpoint(
        history,
        mode === 'explicit' ? document : undefined
      );
      return () => (controller.history === history ? capture() : null);
    },
  });
  if (embedMode !== 'scenario') controller.autosaveService = autosaveService;

  return {
    autosaveService,
    bootstrapRevision: 0,
    controller,
  };
}

export async function openEditorBootstrapPayload(
  payload: EditorBootstrapPayload,
  runtime: EditorPageSessionRuntime,
  services: EditorPageServices,
  restoredCapturedAt: number | null = null
): Promise<void> {
  const hydration = beginEditorPageHydration(runtime, services);
  try {
    await loadEditorBootstrapPayload(
      payload,
      runtime,
      services,
      restoredCapturedAt,
      hydration.isCurrent,
      hydration.lease.saveNow
    );
    hydration.lease.finish(hydration.isCurrent());
  } catch (error) {
    hydration.lease.finish(false);
    throw error;
  }
}

async function loadEditorBootstrapPayload(
  payload: EditorBootstrapPayload,
  runtime: EditorPageSessionRuntime,
  services: EditorPageServices,
  restoredCapturedAt: number | null,
  isCurrent: () => boolean,
  saveInitial: EditorSessionAutosaveService['saveNow']
): Promise<void> {
  const { aggregateId } = resolveEditorPageSessionSeed();
  const capturedAt = restoredCapturedAt ?? payload.capturedAt ?? Date.now();

  services.autosaveService.activate(
    {
      aggregateId,
      capturedAt,
      durableRevision: 0,
      renderPresentation: (signal) =>
        services.controller.renderForExport(
          {
            format: 'png',
            quality: 1,
            ...(signal ? { signal } : {}),
            outputSize: getAutosavePresentationSize(services.controller.canvasDocumentSize),
          },
          'committed'
        ),
      sourceUrl: payload.url ?? '',
      sourceTitle: payload.title ?? '',
    },
    { preserveMode: true }
  );
  services.autosaveService.updateContext({
    sourceUrl: payload.url ?? '',
    sourceTitle: payload.title ?? '',
  });

  runtime.setPageTitle(payload.title ?? '');
  await waitForEditorControllerCanvas(services.controller);
  if (!isCurrent()) {
    return;
  }

  if (payload.document) {
    await services.controller.loadDocument(payload.document);
  } else {
    await services.controller.openImage(payload.dataUrl, undefined, {
      browserFrameUrl: payload.url ?? '',
      pageTitle: payload.title ?? '',
      sourceFaviconUrl: payload.sourceFaviconUrl ?? null,
    });
  }
  if (!isCurrent()) return;
  const initialDocument = services.controller.exportDocument();
  await saveInitial(() => initialDocument);
  if (isCurrent()) {
    useEditorStore.getState().setCapturedAt(capturedAt);
  }
}

export async function bootstrapEditorPageSession(
  runtime: EditorPageSessionRuntime,
  services: EditorPageServices
): Promise<void> {
  services.recovery = undefined;
  const hydration = beginEditorPageHydration(runtime, services);
  const isCurrent = hydration.isCurrent;
  try {
    const ready = await restoreEditorPageSession(
      runtime,
      services,
      isCurrent,
      hydration.lease.saveNow
    );
    hydration.lease.finish(ready && isCurrent());
  } catch (error) {
    if (isCurrent() && error instanceof MissingEditorDraftAssetError)
      services.recovery = error.recovery;
    hydration.lease.finish(false);
    throw error;
  }
}

async function restoreEditorPageSession(
  runtime: EditorPageSessionRuntime,
  services: EditorPageServices,
  isCurrent: () => boolean,
  saveInitial: EditorSessionAutosaveService['saveNow']
): Promise<boolean> {
  const { aggregateId, locationState } = resolveEditorPageSessionSeed();

  services.autosaveService.activate(
    {
      aggregateId,
      durableRevision: 0,
      renderPresentation: (signal) =>
        services.controller.renderForExport(
          {
            format: 'png',
            quality: 1,
            ...(signal ? { signal } : {}),
            outputSize: getAutosavePresentationSize(services.controller.canvasDocumentSize),
          },
          'committed'
        ),
      sourceUrl: null,
      sourceTitle: null,
    },
    { preserveMode: true }
  );

  const restoreSource = await resolveEditorPageRestoreSource(
    locationState,
    aggregateId,
    services.autosaveService,
    isCurrent
  );
  if (!isCurrent()) {
    return false;
  }

  await waitForEditorControllerCanvas(services.controller);
  if (!isCurrent()) {
    return false;
  }

  if (restoreSource.kind === 'draft') {
    const draftId = restoreSource.entry.aggregateId;
    if (draftId !== aggregateId) replaceEditorPageAggregateId(draftId);
    await openRestoredEditorDraft(restoreSource, draftId, runtime, services, isCurrent);
    return isCurrent();
  }

  if (restoreSource.kind === 'bootstrap') {
    await loadEditorBootstrapPayload(
      restoreSource.payload,
      runtime,
      services,
      restoreSource.capturedAt,
      isCurrent,
      saveInitial
    );
    return isCurrent();
  }

  if (restoreSource.kind === 'asset') {
    await openRestoredEditorAsset(restoreSource, runtime, services);
    if (isCurrent()) {
      useEditorStore.getState().setCapturedAt(restoreSource.capturedAt);
    }
    return isCurrent();
  }
  return false;
}

export function flushEditorAutosaveIfNeeded(
  services: EditorPageServices,
  hasImage: () => boolean
): void {
  if (!hasImage() || !services.controller.isDocumentReadyForExport()) {
    return;
  }

  void services.autosaveService
    .flushAutosave(() => services.controller.exportDocument(), { background: true })
    .catch(() => undefined);
}

/** Binds disposable input activity to the page-owned background scheduler. */
export function bindEditorAutosaveActivity(
  service: Pick<EditorSessionAutosaveService, 'setInteractionActive'>
): () => void {
  const pointers = new Set<number>();
  let composing = false;
  let inputTimer = 0;
  const sync = () =>
    service.setInteractionActive(
      pointers.size > 0 ||
        composing ||
        inputTimer !== 0 ||
        useEditorStore.getState().framePreviewActive
    );
  const unsubscribePreview = useEditorStore.subscribe((state, previous) => {
    if (state.framePreviewActive !== previous.framePreviewActive) sync();
  });
  const pulse = () => {
    window.clearTimeout(inputTimer);
    inputTimer = window.setTimeout(() => {
      inputTimer = 0;
      sync();
    }, 500);
    sync();
  };
  const down = (event: PointerEvent) => {
    pointers.add(event.pointerId);
    sync();
  };
  const up = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    sync();
  };
  const compositionStart = () => {
    composing = true;
    sync();
  };
  const compositionEnd = () => {
    composing = false;
    pulse();
  };
  const reset = () => {
    pointers.clear();
    composing = false;
    window.clearTimeout(inputTimer);
    inputTimer = 0;
    sync();
  };
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  window.addEventListener('keydown', pulse, true);
  window.addEventListener('input', pulse, true);
  window.addEventListener('compositionstart', compositionStart, true);
  window.addEventListener('compositionend', compositionEnd, true);
  window.addEventListener('blur', reset);
  sync();
  return () => {
    unsubscribePreview();
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
    window.removeEventListener('keydown', pulse, true);
    window.removeEventListener('input', pulse, true);
    window.removeEventListener('compositionstart', compositionStart, true);
    window.removeEventListener('compositionend', compositionEnd, true);
    window.removeEventListener('blur', reset);
    window.clearTimeout(inputTimer);
    service.setInteractionActive(false);
  };
}
