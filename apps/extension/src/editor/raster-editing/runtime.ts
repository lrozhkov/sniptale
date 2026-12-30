import {
  mergeRasterPreferences,
  type RasterParameter,
  type RasterPreferences,
} from '../../features/editor/raster-parameters';
import { FabricImage, Group, type Canvas, type FabricObject } from 'fabric';
import { invalidateImagePlane } from '../objects/image-frame';
import type { RasterTarget, RasterTargetAdapter } from './adapters';
import { RasterComputeError, type RasterComputeClient } from './compute';
import { createRasterComputeWorkerClient } from './compute-worker-client';
import { mountRasterInteraction } from './interaction';
import { createRasterOverlay } from './overlay';
import { createRasterSession } from './session';
import type { RasterPixelData } from './pixels';

interface EditorRasterRuntimeOptions {
  preferences?: {
    load: () => Promise<RasterPreferences>;
    save: (patch: RasterPreferences) => Promise<void>;
    onError: () => void;
  };
  canvas: Canvas;
  adapter: RasterTargetAdapter;
  createCompute?: () => RasterComputeClient;
  onModeChange?: (active: boolean) => void;
  onActivityChange?: (editing: boolean, busy: boolean) => void;
  initialColor?: string;
  getMainTool?: () => string;
  isPanning?: () => boolean;
}
const runtimes = new WeakMap<Canvas, EditorRasterRuntime>();

/** Canvas removal fires for the root only, including when a document is replaced. */
function releaseImagePlanes(object: FabricObject) {
  if (object instanceof Group) object.getObjects().forEach(releaseImagePlanes);
  else if (object instanceof FabricImage) invalidateImagePlane(object);
}

/** Mount exactly one raster owner for this Canvas. All external effects are explicit dependencies. */
export function mountEditorRasterRuntime(options: EditorRasterRuntimeOptions) {
  unmountEditorRasterRuntime(options.canvas);
  let reportError: ((error: unknown) => void) | undefined;
  const { canvas, adapter } = options,
    overlay = createRasterOverlay(canvas, { adapter, onError: (error) => reportError?.(error) });
  let disposed = false;
  let boundaryCompute: RasterComputeClient | undefined;
  let pendingBoundary: Promise<void> | undefined;
  const idleWaiters = new Set<() => void>();
  function materialize(target: RasterTarget, pixels: RasterPixelData | null) {
    if (!target.metadata.sniptaleRasterTiles || !adapter.isCurrent(target, true))
      return Promise.resolve();
    const operation = (pendingBoundary ?? Promise.resolve())
      .catch(() => undefined)
      .then(async () => {
        if (disposed || !adapter.isCurrent(target, true)) return;
        const compute = (boundaryCompute ??=
          options.createCompute?.() ?? createRasterComputeWorkerClient());
        const decoded = pixels
          ? { kind: 'decoded' as const, pixels }
          : await compute.run({ kind: 'decode', metadata: target.metadata });
        if (disposed || !adapter.isCurrent(target, true)) return;
        if (decoded.kind !== 'decoded') throw new RasterComputeError('compute-failed');
        const result = await compute.run({
          kind: 'encode',
          metadata: target.metadata,
          before: decoded.pixels,
          after: decoded.pixels,
        });
        if (disposed || !adapter.isCurrent(target, true)) return;
        if (result.kind !== 'encoded' || !(await adapter.rebasePixels(target, result.candidate)))
          throw new RasterComputeError('compute-failed');
      });
    const queued = operation.finally(() => {
      if (pendingBoundary !== queued) return;
      pendingBoundary = undefined;
      publishActivity();
    });
    pendingBoundary = queued;
    publishActivity();
    return queued;
  }
  const session = createRasterSession({
    adapter,
    compute: options.createCompute?.() ?? createRasterComputeWorkerClient(),
    presentation: overlay,
    onPixelDraftExit: (target, pixels) => {
      void materialize(target, pixels).catch((error: unknown) => {
        if (!disposed) reportError?.(error);
      });
    },
    ...(options.onModeChange ? { onModeChange: options.onModeChange } : {}),
    ...(options.initialColor ? { initialColor: options.initialColor } : {}),
  });
  reportError = session.reportError;
  const preferences = options.preferences;
  let earlyChanges: RasterPreferences | null = {};
  let reported = false;
  function preferenceFailure() {
    if (!disposed && !reported) {
      reported = true;
      preferences?.onError();
    }
  }
  if (preferences)
    void preferences
      .load()
      .then((saved) => {
        if (
          !disposed &&
          (Object.keys(saved.values ?? {}).length || Object.keys(saved.quick ?? {}).length)
        )
          session.applyParameterPreferences(mergeRasterPreferences(saved, earlyChanges ?? {}));
      })
      .catch(preferenceFailure)
      .finally(() => {
        earlyChanges = null;
      });
  function remember(change: RasterPreferences) {
    if (!preferences) return;
    if (earlyChanges) earlyChanges = mergeRasterPreferences(earlyChanges, change);
    void preferences.save(change).then(() => {
      reported = false;
    }, preferenceFailure);
  }
  function releaseIdleWaiters() {
    for (const resolve of idleWaiters) resolve();
    idleWaiters.clear();
  }
  function waitUntilIdle() {
    return new Promise<void>((resolve) => idleWaiters.add(resolve));
  }
  function publishActivity() {
    if (disposed) return;
    const { editing, busy } = session.getSnapshot();
    if (!busy) releaseIdleWaiters();
    options.onActivityChange?.(
      editing || pendingBoundary !== undefined,
      busy || pendingBoundary !== undefined
    );
  }
  const unsubscribeActivity = session.subscribe(publishActivity);
  const interaction = mountRasterInteraction({
    canvas,
    session,
    ...(options.getMainTool ? { getMainTool: options.getMainTool } : {}),
    ...(options.isPanning ? { isPanning: options.isPanning } : {}),
  });
  let refreshSequence = 0;
  function refresh() {
    session.refresh();
    const sequence = ++refreshSequence;
    if ('hydrateTarget' in adapter && typeof adapter.hydrateTarget === 'function')
      void adapter.hydrateTarget().then(
        () => {
          if (!disposed && sequence === refreshSequence) session.refresh();
        },
        () => {
          if (!disposed && sequence === refreshSequence) session.refresh();
        }
      );
  }
  function selectionChanged() {
    session.cancel();
    refresh();
  }
  const removers = [
    canvas.on('selection:created', ({ selected }) => {
      if (!session.retainOwnReplacementEvent('selected', selected)) selectionChanged();
    }),
    canvas.on('selection:updated', ({ selected, deselected }) => {
      if (
        !session.retainOwnReplacementEvent('selected', selected) ||
        !session.retainOwnReplacementEvent('cleared', deselected)
      )
        selectionChanged();
    }),
    canvas.on('selection:cleared', ({ deselected }) => {
      if (!session.retainOwnReplacementEvent('cleared', deselected)) selectionChanged();
    }),
    canvas.on('object:modified', refresh),
    canvas.on('object:removed', ({ target }) => {
      releaseImagePlanes(target);
      if (!session.retainOwnReplacementEvent('removed', [target])) refresh();
    }),
    canvas.on('object:added', ({ target }) => {
      if (!session.retainOwnReplacementEvent('added', [target])) refresh();
    }),
  ];
  let preparingSave: Promise<void> | undefined;
  async function prepareRasterSave() {
    while (!disposed) {
      if (pendingBoundary) await pendingBoundary.catch(() => undefined);
      else if (session.getSnapshot().busy) await waitUntilIdle();
      else break;
    }
    if (disposed || !adapter.resolvePixelDrafts().length) return;
    const suspension = session.suspendForHistory();
    try {
      for (const { id } of adapter.resolvePixelDrafts()) {
        const target = adapter.resolveById(id);
        if (target) await materialize(target, null);
      }
      if (!disposed && adapter.resolvePixelDrafts().length)
        throw new RasterComputeError('cancelled');
    } finally {
      suspension?.complete();
      if (!disposed) session.refresh();
    }
  }
  const runtime = {
    ...session,
    previewSettings: session.updateSettings,
    setQuickParameter(name: RasterParameter, quick: boolean) {
      if (disposed) return;
      const patch = { quick: { [name]: quick } };
      session.applyParameterPreferences(patch);
      remember(patch);
    },
    updateSettings(change: Parameters<typeof session.updateSettings>[0]) {
      if (disposed) return;
      const before = session.getSnapshot().settings;
      session.updateSettings(change);
      if (before === session.getSnapshot().settings) return;
      const { color: _color, ...values } = change;
      if (Object.keys(values).length) remember({ values });
    },
    adapter,
    prepareRasterSave() {
      preparingSave ??= prepareRasterSave().finally(() => {
        preparingSave = undefined;
      });
      return preparingSave;
    },
    /** Keep the editing target through the queued document transition and its rollback. */
    async preserveEditingForHistory(operation: () => Promise<void>) {
      const restore = session.suspendForHistory();
      try {
        await operation();
      } finally {
        try {
          if (restore?.isCurrent()) {
            const selectionStillOnTarget = () => {
              const selected = canvas.getActiveObjects();
              return (
                !selected.length ||
                (selected.length === 1 && selected[0]?.sniptaleId === restore.targetId)
              );
            };
            if (selectionStillOnTarget()) {
              try {
                await adapter.hydrateTarget(undefined, restore.targetId);
              } catch {
                // An unavailable target ends editing; the history result remains authoritative.
              }
              if (restore.isCurrent() && selectionStillOnTarget()) {
                const next = adapter.resolveById(restore.targetId);
                if (next?.permission === 'allowed') {
                  canvas.setActiveObject(next.identity);
                  canvas.requestRenderAll();
                }
              }
            }
          }
        } finally {
          restore?.complete();
        }
      }
    },
    finishEditing() {
      const finish = () => {
        if (disposed || !session.getSnapshot().editing) return;
        session.exitEditing();
        canvas.discardActiveObject();
        canvas.requestRenderAll();
      };
      if (session.getSnapshot().busy) void waitUntilIdle().then(finish);
      else finish();
    },
    refresh,
    dispose() {
      if (disposed) return;
      disposed = true;
      releaseIdleWaiters();
      refreshSequence++;
      for (const remove of removers) remove();
      canvas.getObjects().forEach(releaseImagePlanes);
      interaction.dispose();
      unsubscribeActivity();
      session.dispose();
      boundaryCompute?.dispose();
      options.onActivityChange?.(false, false);
      overlay.dispose();
      if (runtimes.get(canvas) === runtime) runtimes.delete(canvas);
    },
  };
  runtimes.set(canvas, runtime);
  refresh();
  return runtime;
}
export type EditorRasterRuntime = ReturnType<typeof mountEditorRasterRuntime>;
/** Read the Canvas-scoped runtime without constructing hidden dependencies. */
export function getEditorRasterRuntime(
  canvas: Canvas | null | undefined
): EditorRasterRuntime | null {
  return canvas ? (runtimes.get(canvas) ?? null) : null;
}
/** Dispose every transient projection, listener and Worker belonging to this Canvas. */
export function unmountEditorRasterRuntime(canvas: Canvas): void {
  runtimes.get(canvas)?.dispose();
}
