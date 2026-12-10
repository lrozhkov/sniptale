import { getElementSelector } from '@sniptale/platform/browser/iframe-selectors/element';
import { cropImage } from '@sniptale/platform/browser/media/image-crop';
import {
  MessageType,
  type AppliedViewportPresetPayload,
  type ToolbarWorkingMode,
} from '@sniptale/runtime-contracts/messaging/message-types';
import type { ScenarioPageDescriptor } from '@sniptale/runtime-contracts/scenario/types/geometry';
import { rasterizeFrameAnnotations } from '../../../apps/extension/src/composition/frame-annotation-raster-client';
import type { ToolbarViewportSelection } from '../../../apps/extension/src/content/overlay/toolbar/types';
import { isContentOwnedElement } from '../../../apps/extension/src/content/platform/dom-host';
import { browserAnnotationSession } from '../../../apps/extension/src/content/parser/page-preparation/annotations';
import {
  createPreparationPopupExportController,
  createPreparationScenarioAutoClickCaptureTransport,
  handlePreparationPopupExportRequest,
  type PreparationAiPickSourceAdapter,
  type PreparationFrameSource,
  type PreparationHostPorts,
  type PreparationPageSnapshotSource,
  type PreparationPopupSendResponse,
  type ScreenshotCaptureAdapter,
} from '../../../apps/extension/src/content/public/preparation-surface';
import type { FrameData } from '../../../apps/extension/src/features/highlighter/contracts';
import { createFrameAnnotationSnapshot } from '../../../apps/extension/src/features/highlighter/frame-annotation';
import * as targetSemantics from '../../../apps/extension/src/features/scenario/capture-step/target-semantics';
import {
  blobToDataUrl,
  dataUrlToBlob,
} from '../../../apps/extension/src/platform/media-utils/data-url';
import { createRuntimeMessagingTransport } from '../../../apps/extension/src/platform/runtime-messaging';
import {
  PREPARATION_SURFACE_RESIZE,
  type ViewerPopupExportMessage,
  type ViewerPreparationCommand,
} from '../../../apps/extension/src/workflows/page-preparation';
import type { ContentDevAiScenario } from './dev-surface-content-ai';
import {
  getActiveContentDevRuntimeController,
  type ContentDevDesignReviewSessionState,
  type ContentDevRuntimeState,
} from './dev-surface-content-runtime';

export const CONTENT_FIXTURE_ATTR = 'dev-surface.content-fixture';

const VALID_WORKING_MODES: readonly ToolbarWorkingMode[] = [
  'cursor',
  'highlighter',
  'drawing',
  'quick-edit',
  'design-review',
];

const SKIPPED_CAPTURE_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'META', 'LINK', 'TITLE']);

export interface ContentSandboxDesignReviewState {
  annotationCount: number;
  markerNumbers: number[];
  nextMarkerNumber: number;
  session: ContentDevDesignReviewSessionState | null;
}

export interface ContentSandboxBridge {
  sendCommand: (command: ViewerPreparationCommand) => Promise<void>;
  selectMode: (mode: ToolbarWorkingMode) => Promise<void>;
  setAiScenario: (scenario: ContentDevAiScenario) => void;
  setViewport: (viewport: ToolbarViewportSelection) => Promise<void>;
  reset: () => Promise<void>;
  getState: () => ContentDevRuntimeState | null;
  getDesignReviewState: () => ContentSandboxDesignReviewState;
}

declare global {
  interface Window {
    __sniptaleContentSandbox?: ContentSandboxBridge;
  }
}

export function parseInitialWorkingMode(search: string): ToolbarWorkingMode | null {
  const mode = new URLSearchParams(search).get('mode');
  if (!mode) return null;
  return VALID_WORKING_MODES.find((candidate) => candidate === mode) ?? null;
}

function toAppliedViewportPresetPayload(
  viewport: ToolbarViewportSelection
): AppliedViewportPresetPayload | null {
  if (!viewport) return null;
  return {
    presetId: viewport.presetId ?? 'custom',
    target: 'window',
    width: viewport.width,
    height: viewport.height,
  };
}

function dispatchFixtureClick(target: HTMLElement): void {
  const rect = target.getBoundingClientRect();
  const clientX = Math.round(rect.left + rect.width / 2);
  const clientY = Math.round(rect.top + rect.height / 2);
  for (const type of ['mousemove', 'mousedown', 'mouseup', 'click'] as const) {
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        button: 0,
      })
    );
  }
}

/**
 * Seeds frame, callout, and step-badge annotations through the real toolbar and highlighter runtime.
 */
export function seedFixtureAnnotations(fixture: HTMLElement, shadow: ParentNode): () => void {
  let cancelled = false;
  let attempts = 0;
  let timer = 0;

  const scheduleStep = (delayMs: number, run: () => void) => {
    timer = window.setTimeout(() => {
      if (!cancelled) run();
    }, delayMs);
  };

  const createSeededFrame = () => {
    const target = fixture.querySelector<HTMLElement>('[data-fixture-target="hero-card"]');
    if (target) dispatchFixtureClick(target);
  };

  const enableStepBadgeAndCreate = () => {
    const stepBadgeButton = shadow.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.future-frame-step-badge"]'
    );
    if (stepBadgeButton && stepBadgeButton.getAttribute('aria-pressed') !== 'true') {
      stepBadgeButton.click();
    }
    scheduleStep(60, createSeededFrame);
  };

  const pollToolbar = () => {
    const calloutButton = shadow.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.future-frame-callout"]'
    );
    const stepBadgeButton = shadow.querySelector<HTMLButtonElement>(
      '[data-ui="content.toolbar.future-frame-step-badge"]'
    );
    if (calloutButton && stepBadgeButton) {
      if (calloutButton.getAttribute('aria-pressed') !== 'true') {
        calloutButton.click();
      }
      scheduleStep(40, enableStepBadgeAndCreate);
      return;
    }
    attempts += 1;
    if (attempts < 50) {
      scheduleStep(40, pollToolbar);
    }
  };

  scheduleStep(120, pollToolbar);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}

function isTransparent(color: string): boolean {
  return !color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)';
}

function renderFixtureToCanvas(
  fixture: HTMLElement,
  mode: 'visible' | 'full'
): { dataUrl: string; offsetX: number; offsetY: number; width: number; height: number } {
  const rect = fixture.getBoundingClientRect();
  const width = Math.max(
    1,
    Math.round(mode === 'full' ? Math.max(fixture.scrollWidth, rect.width) : rect.width)
  );
  const height = Math.max(
    1,
    Math.round(mode === 'full' ? Math.max(fixture.scrollHeight, rect.height) : rect.height)
  );
  const scale = window.devicePixelRatio || 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Content preparation capture canvas is unavailable.');
  }
  ctx.scale(scale, scale);
  const rootStyle = window.getComputedStyle(fixture);
  ctx.fillStyle = isTransparent(rootStyle.backgroundColor) ? '#ffffff' : rootStyle.backgroundColor;
  ctx.fillRect(0, 0, width, height);

  const originLeft = rect.left - (mode === 'full' ? fixture.scrollLeft : 0);
  const originTop = rect.top - (mode === 'full' ? fixture.scrollTop : 0);

  const walker = document.createTreeWalker(fixture, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      if (SKIPPED_CAPTURE_TAGS.has(element.tagName)) continue;
      const box = element.getBoundingClientRect();
      const x = box.left - originLeft;
      const y = box.top - originTop;
      if (box.width <= 0 || box.height <= 0) continue;
      const style = window.getComputedStyle(element);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number(style.opacity) === 0
      ) {
        continue;
      }
      if (!isTransparent(style.backgroundColor)) {
        ctx.fillStyle = style.backgroundColor;
        ctx.fillRect(x, y, box.width, box.height);
      }
      const borderWidth = Number.parseFloat(style.borderTopWidth || '0');
      if (borderWidth > 0 && style.borderTopStyle !== 'none') {
        ctx.save();
        ctx.lineWidth = borderWidth;
        ctx.strokeStyle = style.borderTopColor || '#d1d5db';
        ctx.strokeRect(x, y, box.width, box.height);
        ctx.restore();
      }
      if (element.tagName === 'IMG') {
        const img = element as HTMLImageElement;
        if (img.complete && img.naturalWidth > 0) {
          try {
            ctx.drawImage(img, x, y, box.width, box.height);
          } catch {
            // Ignore cross-origin or unreadable image elements in fixture capture.
          }
        }
      }
    } else if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent?.replace(/\s+/gu, ' ').trim();
      const parent = node.parentElement;
      if (!text || !parent || SKIPPED_CAPTURE_TAGS.has(parent.tagName)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const clientRect = Array.from(range.getClientRects()).find((item) => item.width > 0);
      range.detach();
      if (!clientRect) continue;
      const style = window.getComputedStyle(parent);
      const x = clientRect.left - originLeft;
      const y = clientRect.top - originTop;
      ctx.save();
      ctx.fillStyle = style.color || '#111827';
      ctx.font = style.font || `${style.fontSize} ${style.fontFamily}`;
      ctx.textBaseline = 'top';
      ctx.fillText(text, x, y, Math.max(1, width - x));
      ctx.restore();
    }
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    offsetX: originLeft,
    offsetY: originTop,
    width,
    height,
  };
}

async function composeFixtureOverlays(args: {
  baseDataUrl: string;
  frames: FrameData[];
  height: number;
  offsetX: number;
  offsetY: number;
  width: number;
}): Promise<string> {
  if (args.frames.length === 0) return args.baseDataUrl;
  const scale = window.devicePixelRatio || 1;
  const snapshots = args.frames.map((frame, ordering) =>
    createFrameAnnotationSnapshot(
      {
        ...frame,
        x: frame.x - args.offsetX,
        y: frame.y - args.offsetY,
      },
      ordering
    )
  );
  try {
    const output = await rasterizeFrameAnnotations({
      transport: createRuntimeMessagingTransport(),
      input: {
        baseImage: await dataUrlToBlob(args.baseDataUrl),
        width: args.width,
        height: args.height,
        requestedWidth: Math.round(args.width * scale),
        requestedHeight: Math.round(args.height * scale),
        snapshots,
      },
    });
    return await blobToDataUrl(output.blob);
  } catch {
    return args.baseDataUrl;
  }
}

export function createContentPreparationCaptureAdapter(args: {
  frameSource: PreparationFrameSource;
  getFixtureRoot: () => HTMLElement | null;
}): ScreenshotCaptureAdapter {
  const resolveFixture = (): HTMLElement => {
    const root = args.getFixtureRoot();
    if (!root) {
      throw new Error('Content preparation fixture root is unavailable.');
    }
    return root;
  };

  const captureViewport = async (mode: 'visible' | 'full'): Promise<string> => {
    const fixture = resolveFixture();
    const base = renderFixtureToCanvas(fixture, mode);
    return composeFixtureOverlays({
      baseDataUrl: base.dataUrl,
      frames: args.frameSource.getFrames(),
      height: base.height,
      offsetX: base.offsetX,
      offsetY: base.offsetY,
      width: base.width,
    });
  };

  return {
    captureViewport,
    async captureSelection(): Promise<string> {
      const fixture = resolveFixture();
      const base = renderFixtureToCanvas(fixture, 'visible');
      const composed = await composeFixtureOverlays({
        baseDataUrl: base.dataUrl,
        frames: args.frameSource.getFrames(),
        height: base.height,
        offsetX: base.offsetX,
        offsetY: base.offsetY,
        width: base.width,
      });
      const insetX = Math.round(base.width * 0.08);
      const insetY = Math.round(base.height * 0.08);
      return cropImage(composed, {
        x: insetX,
        y: insetY,
        width: Math.max(1, base.width - insetX * 2),
        height: Math.max(1, base.height - insetY * 2),
      });
    },
    getViewportBounds() {
      const rect = resolveFixture().getBoundingClientRect();
      return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
    },
  };
}

function createFixtureSnapshotSource(fixture: HTMLElement): PreparationPageSnapshotSource {
  const href = typeof location !== 'undefined' ? location.href : 'http://127.0.0.1/';
  const hostname = typeof location !== 'undefined' ? location.hostname : '127.0.0.1';
  return {
    document,
    pageHostname: hostname,
    pageTitle: document.title || 'Content Preparation Sandbox',
    pageUrl: href,
    root: fixture,
  };
}

function buildFixturePageDescriptor(fixture: HTMLElement | null): ScenarioPageDescriptor {
  const rect = fixture?.getBoundingClientRect();
  return {
    title: document.title || 'Content Preparation Sandbox',
    url: typeof location !== 'undefined' ? location.href : null,
    viewport: {
      x: rect?.left ?? 0,
      y: rect?.top ?? 0,
      width: rect?.width ?? window.innerWidth,
      height: rect?.height ?? window.innerHeight,
    },
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    devicePixelRatio: window.devicePixelRatio || 1,
  };
}

export interface CreateContentPreparationPortsOptions {
  getFixtureRoot: () => HTMLElement | null;
  initialMode?: ToolbarWorkingMode | null;
  onViewportMutated?: (viewport: ToolbarViewportSelection) => void;
  /** Reload a live review fixture rather than invalidating its mounted session lease. */
  reloadReviewFixture?: () => void;
}

/**
 * Local PreparationHostPorts implementation for the interactive content-preparation dev surface.
 */
export function createContentPreparationPorts(options: CreateContentPreparationPortsOptions): {
  ports: PreparationHostPorts;
  dispose: () => void;
} {
  const acceptsElement = (element: HTMLElement): boolean => {
    if (isContentOwnedElement(element)) return false;
    const fixtureRoot = options.getFixtureRoot();
    if (!fixtureRoot) return false;
    return fixtureRoot === element || fixtureRoot.contains(element);
  };

  let commandHandler: ((command: ViewerPreparationCommand) => void | Promise<void>) | null = null;
  const popupExportController = createPreparationPopupExportController({
    resolveSnapshotSource: () => {
      const fixture = options.getFixtureRoot();
      if (!fixture) throw new Error('Content preparation fixture root is unavailable.');
      return createFixtureSnapshotSource(fixture);
    },
  });

  const dispatchCommand = async (command: ViewerPreparationCommand): Promise<void> => {
    if (!commandHandler) return;
    await commandHandler(command);
  };

  const mutateViewport = async (viewport: ToolbarViewportSelection): Promise<void> => {
    const fixture = options.getFixtureRoot();
    if (fixture) {
      if (viewport) {
        fixture.style.width = `${viewport.width}px`;
        fixture.style.maxWidth = `${viewport.width}px`;
        fixture.style.minHeight = `${viewport.height}px`;
      } else {
        fixture.style.removeProperty('width');
        fixture.style.removeProperty('max-width');
        fixture.style.removeProperty('min-height');
      }
    }
    const runtime = getActiveContentDevRuntimeController();
    runtime?.setViewport(toAppliedViewportPresetPayload(viewport));
    options.onViewportMutated?.(viewport);
  };

  const connectPort: PreparationHostPorts['connectPort'] = (onCommand) => {
    commandHandler = onCommand;
    const initialCommand = {
      type: MessageType.ENABLE_SCREENSHOT_MODE,
      toolbarVisible: true,
      ...(options.initialMode ? { workingMode: options.initialMode } : {}),
    } as ViewerPreparationCommand;

    const enableTimer = window.setTimeout(() => {
      void dispatchCommand(initialCommand);
    }, 0);

    window.__sniptaleContentSandbox = {
      sendCommand: dispatchCommand,
      selectMode: (mode) =>
        dispatchCommand({
          type: MessageType.ENABLE_SCREENSHOT_MODE,
          toolbarVisible: true,
          workingMode: mode,
        } as ViewerPreparationCommand),
      setAiScenario: (scenario) => {
        getActiveContentDevRuntimeController()?.setAiScenario(scenario);
      },
      setViewport: async (viewport) => {
        await mutateViewport(viewport);
        await dispatchCommand({
          type: PREPARATION_SURFACE_RESIZE,
          viewport: toAppliedViewportPresetPayload(viewport),
        });
      },
      reset: async () => {
        const runtime = getActiveContentDevRuntimeController();
        if (
          options.reloadReviewFixture &&
          (options.initialMode === 'design-review' ||
            runtime?.designReviewSession.getState().hasPayload)
        ) {
          options.reloadReviewFixture();
          return;
        }
        await dispatchCommand({ type: MessageType.DISABLE_SCREENSHOT_MODE });
        browserAnnotationSession.resetForDocument();
        runtime?.reset();
        await mutateViewport(null);
        await dispatchCommand({
          type: MessageType.ENABLE_SCREENSHOT_MODE,
          toolbarVisible: true,
        });
      },
      getState: () => getActiveContentDevRuntimeController()?.getState() ?? null,
      getDesignReviewState: () => {
        const snapshot = browserAnnotationSession.getState();
        const designReviewRecords = snapshot.domRecords.filter(
          (record) =>
            Boolean(record.comment) ||
            Boolean(record.designReview?.action) ||
            record.propertyChanges.length > 0
        );
        return {
          annotationCount: designReviewRecords.length,
          markerNumbers: designReviewRecords
            .map((record) => record.markerNumber)
            .filter((marker): marker is number => marker !== undefined),
          nextMarkerNumber: snapshot.nextMarkerNumber,
          session: getActiveContentDevRuntimeController()?.designReviewSession.getState() ?? null,
        };
      },
    };

    return () => {
      window.clearTimeout(enableTimer);
      if (commandHandler === onCommand) commandHandler = null;
      Reflect.deleteProperty(window, '__sniptaleContentSandbox');
    };
  };

  const ports: PreparationHostPorts = {
    acceptsElement,
    connectPort,
    createCaptureAdapter: (frameSource) =>
      createContentPreparationCaptureAdapter({
        frameSource,
        getFixtureRoot: options.getFixtureRoot,
      }),
    createScenarioAutoClickCaptureTransport: createPreparationScenarioAutoClickCaptureTransport,
    createScenarioAutoClickListenerRegistry: () => (handlers) => {
      const fixture = options.getFixtureRoot();
      if (!fixture) return () => undefined;
      const onPointerDown = (event: PointerEvent) => handlers.pointerDownHandler(event);
      const onPointerMove = (event: PointerEvent) => handlers.pointerMoveHandler(event);
      const onPointerUp = (event: PointerEvent) => handlers.pointerUpHandler(event);
      const onKeyUp = (event: KeyboardEvent) => handlers.keyboardCaptureHandler(event);
      fixture.addEventListener('pointerdown', onPointerDown, { capture: true });
      fixture.addEventListener('click', handlers.clickReplayHandler, { capture: true });
      fixture.addEventListener('pointermove', onPointerMove, { capture: true });
      fixture.addEventListener('pointerup', onPointerUp, { capture: true });
      document.addEventListener('keyup', onKeyUp, { capture: true });
      return () => {
        fixture.removeEventListener('pointerdown', onPointerDown, { capture: true });
        fixture.removeEventListener('click', handlers.clickReplayHandler, { capture: true });
        fixture.removeEventListener('pointermove', onPointerMove, { capture: true });
        fixture.removeEventListener('pointerup', onPointerUp, { capture: true });
        document.removeEventListener('keyup', onKeyUp, { capture: true });
      };
    },
    createScenarioCaptureSourceAdapter: () => ({
      buildPageDescriptor: () => buildFixturePageDescriptor(options.getFixtureRoot()),
      buildTargetDescriptor: (target, framePadding) => {
        if (!acceptsElement(target)) return null;
        const rect = target.getBoundingClientRect();
        return {
          ...targetSemantics.buildScenarioTargetSemanticFields(target, { ellipsis: '...' }),
          selector: getElementSelector(target),
          iframeSelector: null,
          rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
          framePadding,
        };
      },
      normalizePoint: (point) => point,
      normalizeCaptureMetadata: (metadata) => metadata,
    }),
    mutateViewport,
    onPopupExportRequest: (
      request: ViewerPopupExportMessage,
      sendResponse: PreparationPopupSendResponse
    ) => {
      handlePreparationPopupExportRequest({
        controller: popupExportController,
        request,
        sendResponse,
      });
    },
    resolveAiPickSource: (): PreparationAiPickSourceAdapter | null => {
      const fixture = options.getFixtureRoot();
      if (!fixture) return null;
      return {
        acceptsTarget: acceptsElement,
        snapshotSource: createFixtureSnapshotSource(fixture),
      };
    },
  };

  return {
    ports,
    dispose: () => {
      popupExportController.dispose();
    },
  };
}
