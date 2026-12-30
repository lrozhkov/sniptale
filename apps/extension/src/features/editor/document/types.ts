import type { EditorVectorDefinition } from './vector-element';
import type { LinearGradient } from '@sniptale/foundation/paint';
import type {
  WindowHeader,
  WindowHeaderScaleMode,
} from '@sniptale/runtime-contracts/window-header';
import type { BorderPreset } from '../../highlighter/contracts';
import type { EditorRasterEffect } from './effects';
import type { EditorRichShapeDocumentObject } from './rich-shape/types';
import type { EditorImageSettings } from './image-types';
import type { EditorImageComposition } from './image-composition';
import type { EditorGradientColorStop } from './gradient';

export type EditorTool =
  | 'select'
  | 'pencil'
  | 'marker'
  | 'frame-annotation'
  | 'shape'
  | 'simplify'
  | 'blur'
  | 'arrow'
  | 'text'
  | 'step'
  | 'image'
  | 'crop';

export type EditorObjectType =
  | 'transparent-base'
  | 'source-image'
  | 'background'
  | 'pencil'
  | 'marker'
  | 'frame-annotation'
  | 'shape'
  | 'simplify'
  | 'blur'
  | 'arrow'
  | 'text'
  | 'step'
  | 'image'
  | 'browser-frame'
  | 'meta-stamp'
  | 'rich-shape'
  | 'vector-element'
  | 'compound-shape'
  | 'group';

type BrowserFrameCanvasMode = 'resize' | 'keep-size';
type BrowserFrameContentMode = 'push-down' | 'fit-content';
type EditorBackgroundMode = 'color' | 'gradient' | 'image';
type EditorBackgroundImageFit =
  | 'cover'
  | 'contain'
  | 'stretch'
  | 'tile'
  | 'fit-width'
  | 'fit-height';
type EditorFrameLayoutMode = 'expand-canvas' | 'fit-image';

/** Reference source size and canvas extents before padding and the header.
 * A crop can make canvas extents zero or negative. These are not bitmap dimensions.
 */
export interface EditorCompositionBase {
  sourceWidth: number;
  sourceHeight: number;
  canvasWidth: number;
  canvasHeight: number;
}

export interface BrowserFrameState extends Partial<
  Pick<WindowHeader, 'kind' | 'style' | 'theme' | 'faviconEnabled'>
> {
  enabled?: boolean;
  appearance?: 'header' | 'window';
  title: string;
  url: string;
  faviconDataUrl?: string | null;
  faviconSource?: WindowHeader['faviconSource'] | null;
  canvasMode: BrowserFrameCanvasMode;
  contentMode: BrowserFrameContentMode;
  scaleMode?: WindowHeaderScaleMode;
  /** Legacy header-only baseline. New documents use EditorDocument.compositionBase. */
  compositionBase?: EditorCompositionBase;
}

export interface EditorFrameSettings {
  browserMode: boolean;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  backgroundMode: EditorBackgroundMode;
  backgroundBlurAmount: number;
  backgroundColor: string;
  backgroundGradientFrom: string;
  backgroundGradientTo: string;
  backgroundGradientStops?: string[] | undefined;
  backgroundGradientColorStops?: EditorGradientColorStop[] | undefined;
  backgroundGradientAngle: number;
  /** Complete gradient; omitted for legacy documents. */
  backgroundGradient?: LinearGradient | undefined;
  backgroundImageData: string | null;
  backgroundImageFit: EditorBackgroundImageFit;
  sourceImage?: EditorImageSettings;
  layoutMode: EditorFrameLayoutMode;
  browserTitle: string;
  browserUrl: string;
}

export interface EditorShapeSettings {
  strokeColor: string;
  fillColor: string;
  strokeWidth: number;
  opacity: number;
  strokeOpacity: number;
  fillOpacity: number;
  borderPresetId: string | null;
  strokeStyle: BorderPreset['style'];
  radius: number;
  shadow: BorderPreset['shadow'];
  shadowAngle?: number;
  shadowBlur?: number;
  shadowColor?: string;
  shadowDistance?: number;
  customCss: string;
  inheritCustomCss: boolean;
}

interface EditorDocumentBase {
  sourceImageData: string;
  sourceName: string | null;
  /** Editable document caption; legacy workspaces retain their aggregate caption. */
  displayName?: string;
  sourceWidth: number;
  sourceHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  sourceLeft: number;
  sourceTop: number;
  sourceDisplayWidth: number;
  sourceDisplayHeight: number;
  frame: EditorFrameSettings;
  browserFrame?: BrowserFrameState;
  compositionBase?: EditorCompositionBase;
  canvasJson: string;
  richShapes?: EditorRichShapeDocumentObject[];
  vectorDefinitions?: Record<string, EditorVectorDefinition>;
}

export type EditorDocument = EditorDocumentBase &
  (
    | { version: 2 }
    | { version: 3 }
    | { version: 4 }
    | { version: 5 }
    | { version: 6 }
    | { version: 7 }
    | { version: 8 }
  );

export interface EditorLayerMaskPreview {
  enabled: boolean;
  linked: boolean;
  editable: boolean;
  editing: boolean;
  content: string | null;
  mask: string | null;
}

export interface EditorLayerChild {
  layerMask?: EditorLayerMaskPreview;
  compoundPart?: boolean;
  composition?: EditorImageComposition;
  effects?: EditorRasterEffect[];
  id: string;
  name: string;
  type: EditorObjectType;
  typeLabel: string;
  selected?: boolean;
  locked?: boolean;
  visible?: boolean;
  containsSelection?: boolean;
  groupChildren?: EditorLayerChild[];
}

export interface EditorLayerItem {
  layerMask?: EditorLayerMaskPreview;
  composition?: EditorImageComposition;
  effectCount: number;
  effects: EditorRasterEffect[];
  id: string;
  immutable?: boolean;
  reorderable?: boolean;
  type: EditorObjectType;
  previewColor: string | null;
  previewDataUrl: string | null;
  previewTransparent: boolean;
  raster: boolean;
  rasterizable?: boolean;
  name: string;
  locked: boolean;
  selected: boolean;
  selectedCount: number;
  typeLabel: string;
  groupSize?: number;
  containsSelection?: boolean;
  groupChildren?: EditorLayerChild[];
  visible: boolean;
}

export interface EditorSelectionState {
  hasSelection: boolean;
  selectedObjectsAreDrawing?: boolean;
  selectedObjectCount: number;
  selectedObjectType: EditorObjectType | null;
  selectedObjectId: string | null;
  selectedObjectIds: string[];
  selectedObjectLabel?: string | null;
  selectedObjectLocked?: boolean;
  selectedObjectWidth: number | null;
  selectedObjectHeight: number | null;
}

export interface EditorViewportState {
  zoomPercent: number;
  canvasWidth: number;
  canvasHeight: number;
  sourceWidth: number;
  sourceHeight: number;
  sourceName: string | null;
  viewportWidth: number;
  viewportHeight: number;
  scrollLeft: number;
  scrollTop: number;
  scaledCanvasWidth: number;
  scaledCanvasHeight: number;
  canvasOffsetLeft: number;
  canvasOffsetTop: number;
}

export interface EditorHistoryState {
  /** Owner revision, including entry changes that leave a capped cursor and size unchanged. */
  revision?: number;
  canUndo: boolean;
  canRedo: boolean;
  index: number;
  size: number;
}

/** Persisted workspace preferences shared by editor state and its storage adapter. */
export interface EditorWorkspaceDefaults {
  backgroundColor: string;
  hideSelectionWhileDragging: boolean;
}

export interface EditorWorkspaceSettings {
  backgroundColor: string;
  hideSelectionWhileDragging: boolean;
  gridEnabled: boolean;
  gridSnapEnabled: boolean;
  magnetEnabled: boolean;
  gridSize: number;
  gridColor: string;
}
