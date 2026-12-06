import { CaptureMessageType } from '@sniptale/runtime-contracts/messaging/capture-messages';
import {
  MessageType,
  type AppliedViewportPresetPayload,
} from '@sniptale/runtime-contracts/messaging/message-types';
import type {
  ContentPrivilegedActionActivationKey,
  ContentPrivilegedActionCapability,
  ContentPrivilegedActionRuntimeToken,
  ContentPrivilegedActionTrustedEventProof,
  RecentCaptureEditorAssetCapability,
} from '@sniptale/runtime-contracts/protocol/content-privileged-action';
import type { RuntimeResponseOverride } from './browser-mocks/browser-mocks.types';
import {
  createContentDevAiRuntimeController,
  installContentDevAiTextPortMock,
  type ContentDevAiRuntimeController,
  type ContentDevAiScenario,
  type ContentDevAiState,
  type ContentDevAiTimingOptions,
} from './dev-surface-content-ai';

type FrameAnnotationRasterJobsModule =
  typeof import('../../../apps/extension/src/composition/persistence/frame-annotation-raster-jobs');
type FrameAnnotationRasterReference = Parameters<
  FrameAnnotationRasterJobsModule['acquireFrameAnnotationRasterInput']
>[0];

const FORK_SESSION_STORAGE_KEY = 'sniptale-dev-surface:annotation-fork-session';
const TOKEN_TTL_MS = 120_000;

export interface ContentDevRuntimeState {
  screenshotModeEnabled: boolean;
  viewport: AppliedViewportPresetPayload | null;
  lastSavedAssetId: string | null;
  lastEditorUrl: string | null;
  lastSavedFilename: string | null;
  forkRevision: number;
  forkPayload: string | null;
  ai: ContentDevAiState;
}

export interface ContentDevRuntimeController {
  ai: ContentDevAiRuntimeController;
  responses: Record<string, RuntimeResponseOverride>;
  getState: () => ContentDevRuntimeState;
  setAiScenario: (scenario: ContentDevAiScenario) => void;
  setViewport: (viewport: AppliedViewportPresetPayload | null) => void;
  reset: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function readNumber(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function nextMockId(prefix: string, seq: number): string {
  return `${prefix}-${seq}-${Date.now().toString(36)}`;
}

function readStoredForkPayload(): string | null {
  try {
    return typeof localStorage !== 'undefined'
      ? localStorage.getItem(FORK_SESSION_STORAGE_KEY)
      : null;
  } catch {
    return null;
  }
}

function writeStoredForkPayload(payload: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (payload === null) localStorage.removeItem(FORK_SESSION_STORAGE_KEY);
    else localStorage.setItem(FORK_SESSION_STORAGE_KEY, payload);
  } catch {
    // Ignore storage quota or sandbox restrictions in unit test environments.
  }
}

function buildLocalEditorUrl(assetId: string): string {
  const current =
    typeof location !== 'undefined' ? new URL(location.href) : new URL('http://127.0.0.1/');
  const target = new URL('/apps/extension/src/editor/index.html', current.origin);
  target.searchParams.set('profile', 'image-editor');
  target.searchParams.set('assetId', assetId);
  for (const key of ['locale', 'theme']) {
    const value = current.searchParams.get(key);
    if (value) target.searchParams.set(key, value);
  }
  return target.href;
}

async function persistDataUrlToMediaLibrary(
  dataUrl: string,
  filename: string
): Promise<{ assetId: string }> {
  const [{ dataUrlToBlob }, { saveScreenshotMediaAsset }] = await Promise.all([
    import('../../../apps/extension/src/platform/media-utils/data-url'),
    import('../../../apps/extension/src/composition/persistence/media-library'),
  ]);
  const blob = await dataUrlToBlob(dataUrl);
  const entry = await saveScreenshotMediaAsset({
    blob,
    filename,
    sourceTitle: typeof document !== 'undefined' ? document.title : 'Content Preparation Sandbox',
    sourceUrl: typeof location !== 'undefined' ? location.href : 'http://127.0.0.1/',
  });
  return { assetId: entry.id };
}

function parseFrameAnnotationRasterReference(
  value: unknown
): FrameAnnotationRasterReference | null {
  if (!isRecord(value)) return null;
  const jobId = readString(value, 'jobId');
  const inputSha256 = readString(value, 'inputSha256');
  const revision = readNumber(value, 'revision');
  if (
    !jobId ||
    !inputSha256 ||
    !/^[a-f0-9]{64}$/u.test(inputSha256) ||
    revision === null ||
    !Number.isSafeInteger(revision) ||
    revision < 0
  ) {
    return null;
  }
  return { jobId, revision, inputSha256 };
}

async function handleFrameAnnotationRasterize(message: unknown): Promise<unknown> {
  if (!isRecord(message)) {
    return { success: false, error: 'Invalid rasterize message' };
  }
  const operation = readString(message, 'operation');
  const leaseId = readString(message, 'leaseId') ?? 'dev-surface-raster';
  if (operation === 'prepare' || operation === 'confirm') {
    return { success: true, result: leaseId };
  }
  if (operation === 'cancel') {
    return { success: true };
  }
  if (operation === 'rasterize') {
    const reference = parseFrameAnnotationRasterReference(message['reference']);
    if (!reference) {
      return { success: false, error: 'Invalid frame annotation raster reference' };
    }
    const [
      { acquireFrameAnnotationRasterInput, completeFrameAnnotationRasterJob },
      { FrameAnnotationRasterizer },
    ] = await Promise.all([
      import('../../../apps/extension/src/composition/persistence/frame-annotation-raster-jobs'),
      import('../../../apps/extension/src/offscreen/frame-annotation-rasterizer'),
    ]);
    const input = await acquireFrameAnnotationRasterInput(reference);
    const result = await new FrameAnnotationRasterizer().rasterize(input);
    await completeFrameAnnotationRasterJob(reference, result.blob, result.metadata);
    return { success: true };
  }
  return { success: false, error: 'Unsupported frame annotation raster operation' };
}

/**
 * Stateful local runtime mock for the content-preparation development surface.
 * Handles toolbar/annotation/capture/editor workflow messages without a background worker.
 */
export function createContentDevRuntimeController(options?: {
  aiScenario?: ContentDevAiScenario;
  aiTiming?: ContentDevAiTimingOptions;
  now?: () => number;
  openEditorUrl?: (url: string) => void;
  persistImage?: (dataUrl: string, filename: string) => Promise<{ assetId: string }>;
}): ContentDevRuntimeController {
  const now = options?.now ?? (() => Date.now());
  const persistImage = options?.persistImage ?? persistDataUrlToMediaLibrary;
  const aiController = createContentDevAiRuntimeController({
    now,
    ...(options?.aiScenario === undefined ? {} : { scenario: options.aiScenario }),
    ...(options?.aiTiming === undefined ? {} : { timing: options.aiTiming }),
  });
  let tokenSeq = 0;

  const state: Omit<ContentDevRuntimeState, 'ai'> = {
    screenshotModeEnabled: true,
    viewport: null,
    lastSavedAssetId: null,
    lastEditorUrl: null,
    lastSavedFilename: null,
    forkRevision: 1,
    forkPayload: readStoredForkPayload(),
  };

  const openEditorUrl =
    options?.openEditorUrl ??
    ((url: string) => {
      if (typeof window === 'undefined') return;
      const openSelf = new URL(window.location.href).searchParams.get('openEditor') === 'self';
      if (openSelf) {
        window.location.assign(url);
        return;
      }
      window.open(url, '_blank', 'noopener');
    });

  const handleAnnotationForkSession = (message: unknown) => {
    if (!isRecord(message)) return { success: false, error: 'Invalid fork session payload' };
    const operation = readString(message, 'operation');
    if (operation === 'read') {
      return {
        success: true,
        revision: state.forkRevision,
        ...(state.forkPayload !== null ? { payload: state.forkPayload } : {}),
      };
    }
    const expectedRevision = readNumber(message, 'expectedRevision');
    if (expectedRevision !== null && expectedRevision !== state.forkRevision) {
      return { success: true, result: 'stale', revision: state.forkRevision };
    }
    if (operation === 'write') {
      const payload = readString(message, 'payload');
      if (payload === null) return { success: false, error: 'Missing fork session payload' };
      state.forkPayload = payload;
      state.forkRevision += 1;
      writeStoredForkPayload(payload);
      return { success: true, result: 'written', revision: state.forkRevision };
    }
    if (operation === 'clear') {
      state.forkPayload = null;
      state.forkRevision += 1;
      writeStoredForkPayload(null);
      return { success: true, result: 'cleared', revision: state.forkRevision };
    }
    return { success: false, error: 'Unsupported fork session operation' };
  };

  const handleSaveScreenshotToGallery = async (message: unknown) => {
    if (!isRecord(message)) return { success: false, error: 'Invalid save screenshot payload' };
    const dataUrl = readString(message, 'dataUrl');
    if (!dataUrl) return { success: false, error: 'Missing screenshot dataUrl' };
    const filename = readString(message, 'filename') ?? `dev-surface-${now()}.png`;
    const { assetId } = await persistImage(dataUrl, filename);
    state.lastSavedAssetId = assetId;
    state.lastSavedFilename = filename;
    const editorAssetCapability: RecentCaptureEditorAssetCapability = {
      requestId: nextMockId('dev-editor-req', ++tokenSeq),
      token: nextMockId('dev-editor-cap', tokenSeq),
    };
    return {
      success: true,
      assetId,
      dataUrl,
      filename,
      editorAssetCapability,
    };
  };

  const handleOpenEditorWithImage = async (message: unknown) => {
    if (!isRecord(message)) return { success: false, error: 'Invalid open editor payload' };
    let assetId = readString(message, 'assetId');
    if (!assetId) {
      const dataUrl = readString(message, 'dataUrl');
      if (!dataUrl) return { success: false, error: 'Missing image for editor workflow' };
      const saved = await persistImage(dataUrl, `dev-surface-editor-${now()}.png`);
      assetId = saved.assetId;
    }
    const editorUrl = buildLocalEditorUrl(assetId);
    state.lastSavedAssetId = assetId;
    state.lastEditorUrl = editorUrl;
    openEditorUrl(editorUrl);
    return { success: true, assetId, editorUrl };
  };

  const responses: Record<string, RuntimeResponseOverride> = {
    ...aiController.responses,
    [MessageType.SCREENSHOT_MODE_STATUS]: () => ({
      success: true,
      enabled: state.screenshotModeEnabled,
      pageZoom: 1,
      viewport: state.viewport,
    }),
    [CaptureMessageType.RENEW_SCREENSHOT_SURFACE_SESSION]: () => ({ success: true }),
    [MessageType.ANNOTATION_FORK_SESSION]: handleAnnotationForkSession,
    [MessageType.REQUEST_CONTENT_PRIVILEGED_ACTION_ACTIVATION_KEY]: () => {
      const activationKey: ContentPrivilegedActionActivationKey = {
        expiresAtEpochMs: now() + TOKEN_TTL_MS,
        keyId: nextMockId('dev-key', ++tokenSeq),
        secret: nextMockId('dev-secret', tokenSeq),
      };
      return { success: true, activationKey };
    },
    [MessageType.REQUEST_CONTENT_PRIVILEGED_ACTION_RUNTIME_TOKEN]: () => {
      const runtimeToken: ContentPrivilegedActionRuntimeToken = {
        runtimeToken: nextMockId('dev-runtime-token', ++tokenSeq),
      };
      return { success: true, runtimeToken };
    },
    [MessageType.REQUEST_CONTENT_PRIVILEGED_ACTION_PROOF]: () => {
      const trustedEventProof: ContentPrivilegedActionTrustedEventProof = {
        proofToken: nextMockId('dev-proof', ++tokenSeq),
      };
      return { success: true, trustedEventProof };
    },
    [MessageType.REQUEST_CONTENT_PRIVILEGED_ACTION_CAPABILITY]: (message: unknown) => {
      const requestId =
        (isRecord(message) ? readString(message, 'requestId') : null) ??
        nextMockId('dev-req', ++tokenSeq);
      const contentIntent: ContentPrivilegedActionCapability = {
        requestId,
        token: nextMockId('dev-cap', ++tokenSeq),
      };
      return { success: true, contentIntent };
    },
    [MessageType.ENABLE_SCREENSHOT_MODE]: () => {
      state.screenshotModeEnabled = true;
      return { success: true };
    },
    [MessageType.DISABLE_SCREENSHOT_MODE]: () => {
      state.screenshotModeEnabled = false;
      return { success: true };
    },
    [MessageType.DESTROY_UI_TOOLBAR]: () => {
      state.screenshotModeEnabled = false;
      return { success: true };
    },
    [MessageType.ENABLE_HIGHLIGHTER_MODE]: () => ({ success: true }),
    [MessageType.DISABLE_HIGHLIGHTER_MODE]: () => ({ success: true }),
    [MessageType.ENABLE_QUICK_EDIT_MODE]: () => ({ success: true }),
    [MessageType.DISABLE_QUICK_EDIT_MODE]: () => ({ success: true }),
    [MessageType.FRAME_ANNOTATION_RASTERIZE]: handleFrameAnnotationRasterize,
    [MessageType.SAVE_SCREENSHOT_TO_GALLERY]: handleSaveScreenshotToGallery,
    [MessageType.OPEN_EDITOR_WITH_IMAGE]: handleOpenEditorWithImage,
    [MessageType.EXECUTE_SAVE]: (message: unknown) => {
      if (isRecord(message)) {
        state.lastSavedFilename = readString(message, 'filename') ?? state.lastSavedFilename;
      }
      return { success: true };
    },
    [MessageType.DOWNLOAD_BROWSER_ANNOTATIONS]: () => ({ success: true }),
    [MessageType.OPEN_EXPORT_MODAL]: () => ({ success: true }),
    [MessageType.SIMPLIFY_COMMAND]: () => ({
      success: false,
      error: 'Simplify command is unavailable in the local dev-surface fixture.',
    }),
  };

  return {
    ai: aiController,
    responses,
    getState: () => ({ ...state, ai: aiController.getState() }),
    setAiScenario: (scenario) => {
      aiController.setScenario(scenario);
    },
    setViewport: (viewport) => {
      state.viewport = viewport;
    },
    reset: () => {
      state.screenshotModeEnabled = true;
      state.viewport = null;
      state.lastSavedAssetId = null;
      state.lastEditorUrl = null;
      state.lastSavedFilename = null;
      state.forkPayload = null;
      state.forkRevision += 1;
      writeStoredForkPayload(null);
      aiController.reset();
    },
  };
}

let activeController: ContentDevRuntimeController | null = null;

export function getActiveContentDevRuntimeController(): ContentDevRuntimeController | null {
  return activeController;
}

export function createContentDevRuntimeResponses(): Record<string, RuntimeResponseOverride> {
  activeController = createContentDevRuntimeController();
  return activeController.responses;
}

export function installContentDevRuntimeMocks(): void {
  installContentDevAiTextPortMock(() => activeController?.ai ?? null);
}
