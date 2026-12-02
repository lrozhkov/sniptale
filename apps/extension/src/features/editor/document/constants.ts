import {
  DEFAULT_WINDOW_HEADER,
  isWindowHeaderFavicon,
  type WindowHeaderPresentation,
} from '@sniptale/runtime-contracts/window-header';
import type {
  BrowserFrameState,
  EditorFrameSettings,
  EditorWorkspaceSettings,
  EditorWorkspaceDefaults,
} from './types';
import { DEFAULT_COLOR_GRID, DEFAULT_COLOR_WORKSPACE } from '@sniptale/ui/default-colors/constants';
import {
  normalizeEditorFrameGradientColorStops,
  normalizeEditorFrameGradientStops,
  parseEditorFrameGradient,
} from './frame-gradient';
import { DEFAULT_EDITOR_IMAGE_SETTINGS, normalizeEditorImageSettings } from './image-types';
export { DEFAULT_EDITOR_TOOL_SETTINGS } from './tool-defaults';
export { DEFAULT_EDITOR_IMAGE_SETTINGS, normalizeEditorImageSettings } from './image-types';
export {
  EDITOR_SCENE_BACKGROUND_PALETTE,
  EDITOR_TOOL_SHAPE_FILL_PALETTE,
  EDITOR_TOOL_SHAPE_STROKE_PALETTE,
  EDITOR_TOOL_TEXT_BACKGROUND_PALETTE,
  EDITOR_TOOL_TEXT_COLOR_PALETTE,
} from './palettes';

export const DEFAULT_EDITOR_FRAME_SETTINGS: EditorFrameSettings = {
  browserMode: false,
  paddingTop: 32,
  paddingRight: 32,
  paddingBottom: 32,
  paddingLeft: 32,
  backgroundMode: 'gradient',
  backgroundBlurAmount: 0,
  backgroundColor: 'transparent',
  backgroundGradientFrom: '#7c2d12',
  backgroundGradientTo: '#f59e0b',
  backgroundGradientStops: ['#7c2d12', '#f59e0b'],
  backgroundGradientColorStops: [
    { color: '#7c2d12', offset: 0 },
    { color: '#f59e0b', offset: 1 },
  ],
  backgroundGradientAngle: 145,
  backgroundImageData: null,
  backgroundImageFit: 'cover',
  sourceImage: DEFAULT_EDITOR_IMAGE_SETTINGS,
  layoutMode: 'expand-canvas',
  browserTitle: '',
  browserUrl: '',
};

export const MAX_EDITOR_BACKGROUND_BLUR_AMOUNT = 25;

function normalizeEditorBackgroundBlurAmount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_EDITOR_FRAME_SETTINGS.backgroundBlurAmount;
  }
  return Math.min(MAX_EDITOR_BACKGROUND_BLUR_AMOUNT, Math.max(0, value));
}

export const DEFAULT_BROWSER_FRAME_STATE = {
  ...DEFAULT_WINDOW_HEADER,
  title: '',
  url: '',
  faviconDataUrl: null,
  canvasMode: 'resize',
  contentMode: 'push-down',
} as const;

function normalizeBrowserFrameContentMode(value: unknown): BrowserFrameState['contentMode'] {
  const contentMode = value === 'keep-position' ? 'fit-content' : value;

  return contentMode === 'push-down' || contentMode === 'fit-content'
    ? contentMode
    : DEFAULT_BROWSER_FRAME_STATE.contentMode;
}

export function normalizeBrowserFrameState(
  browserFrame: Partial<BrowserFrameState> | null | undefined,
  frame?: Partial<EditorFrameSettings> | null
): BrowserFrameState {
  const header = resolveEditorWindowHeader(browserFrame);
  return {
    ...header,
    title: browserFrame?.title ?? frame?.browserTitle ?? DEFAULT_BROWSER_FRAME_STATE.title,
    url: browserFrame?.url ?? frame?.browserUrl ?? DEFAULT_BROWSER_FRAME_STATE.url,
    faviconDataUrl: header.faviconDataUrl ?? null,
    canvasMode: browserFrame?.canvasMode ?? DEFAULT_BROWSER_FRAME_STATE.canvasMode,
    contentMode: normalizeBrowserFrameContentMode(browserFrame?.contentMode),
    ...(browserFrame?.compositionBase
      ? { compositionBase: { ...browserFrame.compositionBase } }
      : {}),
  };
}

export const DEFAULT_EDITOR_WORKSPACE_SETTINGS: EditorWorkspaceSettings = {
  backgroundColor: DEFAULT_COLOR_WORKSPACE,
  hideSelectionWhileDragging: true,
  gridEnabled: false,
  gridSnapEnabled: false,
  magnetEnabled: false,
  gridSize: 24,
  gridColor: DEFAULT_COLOR_GRID,
};

export const DEFAULT_EDITOR_WORKSPACE_DEFAULTS: EditorWorkspaceDefaults = {
  backgroundColor: DEFAULT_EDITOR_WORKSPACE_SETTINGS.backgroundColor,
  hideSelectionWhileDragging: DEFAULT_EDITOR_WORKSPACE_SETTINGS.hideSelectionWhileDragging,
};

export function normalizeEditorFrameSettings(
  frame: Partial<EditorFrameSettings> | null | undefined
): EditorFrameSettings {
  const backgroundGradientFrom =
    frame?.backgroundGradientFrom ?? DEFAULT_EDITOR_FRAME_SETTINGS.backgroundGradientFrom;
  const backgroundGradientTo =
    frame?.backgroundGradientTo ?? DEFAULT_EDITOR_FRAME_SETTINGS.backgroundGradientTo;

  const backgroundGradient = parseEditorFrameGradient(frame?.backgroundGradient);

  return {
    browserMode: frame?.browserMode ?? DEFAULT_EDITOR_FRAME_SETTINGS.browserMode,
    paddingTop: frame?.paddingTop ?? DEFAULT_EDITOR_FRAME_SETTINGS.paddingTop,
    paddingRight: frame?.paddingRight ?? DEFAULT_EDITOR_FRAME_SETTINGS.paddingRight,
    paddingBottom: frame?.paddingBottom ?? DEFAULT_EDITOR_FRAME_SETTINGS.paddingBottom,
    paddingLeft: frame?.paddingLeft ?? DEFAULT_EDITOR_FRAME_SETTINGS.paddingLeft,
    backgroundMode: frame?.backgroundMode ?? DEFAULT_EDITOR_FRAME_SETTINGS.backgroundMode,
    backgroundBlurAmount: normalizeEditorBackgroundBlurAmount(frame?.backgroundBlurAmount),
    backgroundColor: frame?.backgroundColor ?? DEFAULT_EDITOR_FRAME_SETTINGS.backgroundColor,
    backgroundGradientFrom,
    backgroundGradientTo,
    backgroundGradientStops:
      frame?.backgroundGradientStops ??
      normalizeEditorFrameGradientStops({
        backgroundGradientFrom,
        backgroundGradientTo,
      }),
    backgroundGradientColorStops: normalizeEditorFrameGradientColorStops({
      backgroundGradientColorStops: frame?.backgroundGradientColorStops,
      backgroundGradientFrom,
      backgroundGradientStops: frame?.backgroundGradientStops,
      backgroundGradientTo,
    }),
    ...(backgroundGradient ? { backgroundGradient } : {}),
    backgroundGradientAngle:
      frame?.backgroundGradientAngle ?? DEFAULT_EDITOR_FRAME_SETTINGS.backgroundGradientAngle,
    backgroundImageData:
      frame?.backgroundImageData ?? DEFAULT_EDITOR_FRAME_SETTINGS.backgroundImageData,
    backgroundImageFit:
      frame?.backgroundImageFit ?? DEFAULT_EDITOR_FRAME_SETTINGS.backgroundImageFit,
    sourceImage: normalizeEditorImageSettings(frame?.sourceImage),
    layoutMode: frame?.layoutMode ?? DEFAULT_EDITOR_FRAME_SETTINGS.layoutMode,
    browserTitle: frame?.browserTitle ?? DEFAULT_EDITOR_FRAME_SETTINGS.browserTitle,
    browserUrl: frame?.browserUrl ?? DEFAULT_EDITOR_FRAME_SETTINGS.browserUrl,
  };
}

/** Project image settings projected into the shared, renderer-neutral header contract. */
export function resolveEditorWindowHeader(
  frame: Partial<BrowserFrameState> | null | undefined
): WindowHeaderPresentation {
  const faviconEnabled = frame?.faviconEnabled ?? false;
  const faviconDataUrl = frame?.faviconDataUrl;
  return {
    kind: frame?.kind ?? DEFAULT_WINDOW_HEADER.kind,
    style: frame?.style ?? DEFAULT_WINDOW_HEADER.style,
    theme: frame?.theme ?? DEFAULT_WINDOW_HEADER.theme,
    title: (frame?.title ?? '').slice(0, 512).replace(/[\uD800-\uDFFF]/gu, ''),
    url: (frame?.url ?? '').slice(0, 2048).replace(/[\uD800-\uDFFF]/gu, ''),
    faviconEnabled,
    ...(frame?.scaleMode === 'auto' || frame?.scaleMode === 'original'
      ? { scaleMode: frame.scaleMode }
      : {}),
    ...(faviconEnabled && (frame?.faviconSource === 'site' || frame?.faviconSource === 'file')
      ? { faviconSource: frame.faviconSource }
      : {}),
    ...(faviconEnabled && isWindowHeaderFavicon(faviconDataUrl) ? { faviconDataUrl } : {}),
  };
}
