import { createGradientPaint } from '@sniptale/foundation/paint';
import {
  DEFAULT_WINDOW_HEADER,
  type WindowHeader,
} from '@sniptale/runtime-contracts/window-header';
import {
  createSourceImageFilter,
  hasSourceImageFilters,
  type SourceImageFilter,
} from '../../../../apps/extension/src/features/image-filters/contract';
import { createQuickEditSourceStyle } from '../../../../apps/extension/src/features/video/review/advanced/source-style';
import { anchorReviewVisual } from '../../../../apps/extension/src/features/video/review/visual-anchor';
import { quickEditWebcamFrameAt } from '../../../../apps/extension/src/features/video/review/advanced/webcam';
import type {
  QuickEditBackgroundSettings,
  QuickEditWebcam,
  QuickEditWebcamPosition,
} from '../../../../apps/extension/src/features/video/review/advanced/types';
import { DEFAULT_CAMERA_APPEARANCE } from '../../../../apps/extension/src/features/video/project/camera/appearance';
import { DEFAULT_CAMERA_SPLIT_FRAMING } from '../../../../apps/extension/src/features/video/project/camera/split';
import type { Page } from '@playwright/test';
import {
  patchReviewClicks,
  REVIEW_CLICK_DEFAULT,
  type ReviewClickAnimation,
} from '../../../../apps/extension/src/features/video/review/advanced/click-animation';
import {
  REVIEW_KEY_DEFAULT,
  type ReviewKeyAnimation,
} from '../../../../apps/extension/src/features/video/project/action-feedback/key-animation';
import { normalizeVideoProjectCursorSkin } from '../../../../apps/extension/src/features/video/project/cursor';
import {
  CURSOR_MOTION_SHAPES,
  type CursorMotionPointEasing,
  type CursorMotionShape,
} from '../../../../apps/extension/src/features/video/project/cursor-motion';
import { encodeRecordingKeyboardRhythm } from '../../../../apps/extension/src/features/video/project/keyboard-rhythm';
import type {
  RecordingActionEvent,
  VideoActionKeyStyle,
} from '../../../../apps/extension/src/features/video/project/types';
import { isRecordingTelemetrySnapshot } from '../../../../apps/extension/src/features/video/project/validation/recording-telemetry';
import { createDefaultQuickEditCursorAppearance } from '../../../../apps/extension/src/features/video/review/advanced/cursor-appearance';
import { scheduleReviewClicks } from '../../../../apps/extension/src/features/video/review/click-animation';
import { scheduleReviewKeys } from '../../../../apps/extension/src/features/video/review/key-animation';
import { projectReviewTelemetry } from '../../../../apps/extension/src/features/video/review/telemetry';
import { createReviewCaptionSettings } from '../../../../apps/extension/src/features/video/review/text-document';
import type {
  CanvasComment,
  ReviewDocument,
  ReviewEdit,
  ReviewOperation,
  ReviewTransitionSettings,
} from '../../../../apps/extension/src/features/video/review/types';
import { createCanvasComment } from '../../../../apps/extension/src/features/video/review/comments';
import { createQuickEditWatermark } from '../../../../apps/extension/src/features/video/project/scene/watermark';
import { SpeedRamp } from '../../../../apps/extension/src/features/video/review/speed-ramp';
import { readSpeedRamps } from '../../../../apps/extension/src/features/video/review/speed-ramp-storage';
import {
  sequenceDuration,
  spanSegments,
} from '../../../../apps/extension/src/features/video/review/montage/clock';
import type { SequenceCommand } from '../../../../apps/extension/src/features/video/review/montage/commands';
import { planSequenceEdit } from '../../../../apps/extension/src/features/video/review/montage/history';
import type { ReviewSpeedRate } from '../../../../apps/extension/src/features/video/review/speed';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import { resolveEffectControlDefault } from '@sniptale/runtime-contracts/effect-controls';
import catalogue from '../../../../apps/extension/public/video-effects/collection.json' with { type: 'json' };
import { applyInitialEffectPreset } from '../../../../apps/extension/src/features/video/project/effect-bundle/catalog/presets';
import { initializeReviewAnnotationEffectAnchors } from '../../../../apps/extension/src/features/video/review/annotation-effects/layout';
import {
  REVIEW_TEXT_LOOPS,
  REVIEW_TEXT_TRANSITIONS,
  type ReviewAnnotationEffectSnapshot,
  type ReviewAnnotationEffects,
  type ReviewTextLoop,
  type ReviewTextTransition,
} from '../../../../apps/extension/src/features/video/review/annotation-effects/types';
import { createQuickEditZoomRegion } from '../../../../apps/extension/src/features/video/review/advanced/zoom';
import type { QuickEditZoomRegion } from '../../../../apps/extension/src/features/video/review/advanced/types';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
  type QuickEditBorder,
  type QuickEditSpotlight,
} from '../../../../apps/extension/src/features/video/project/scene/focus-appearance';

import type {
  QuickEditAdvancedContent,
  QuickEditCursorAppearance,
  QuickEditCursorMotion,
} from '../../../../apps/extension/src/features/video/review/advanced/types';
import {
  buildReviewCameraTimeMap,
  buildReviewTimeMap,
  reviewSegmentAtResult,
  reviewSegmentSourceTime,
  sourceToReviewResult,
} from '../../../../apps/extension/src/features/video/review/timeline';
import { projectReviewWebcam } from '../../../../apps/extension/src/features/video/review/timeline-placement';
import {
  createReviewCut,
  planReviewCutTransitions,
} from '../../../../apps/extension/src/features/video/review/cuts';
import { projectReviewFocus } from '../../../../apps/extension/src/features/video/review/focus-edits';
import { createReviewAnnotationTextClip } from '../../../../apps/extension/src/features/video/review/annotation-effects/text-animation';
import { legacyReviewTextAppearance } from '../../../../apps/extension/src/features/video/review/annotation-effects/text-appearance';
import {
  applyReviewTextTemplate,
  captureReviewTextTemplate,
  reviewBuiltinTextTemplates,
  REVIEW_TEXT_TEMPLATE_IDS,
} from '../../../../apps/extension/src/features/video/review/annotation-effects/text-templates';
import { projectReviewAnnotationEffect } from '../../../../apps/extension/src/features/video/review/annotation-effects/timing';
import { projectReviewTextFragment } from '../../../../apps/extension/src/features/video/review/text-projection';
import type { PreviewEffectWindow } from './preview-visible-frames';

import {
  GL_TRANSITIONS,
  createGlTransitionSelection,
} from '../../../../apps/extension/src/features/video/project/transition/gl-catalog';

interface PerformanceScenario {
  id: string;
  decorated?: boolean;
  header?: boolean;
  headerVariants?: WindowHeader['kind'];
  gradient?: 'linear' | 'radial' | 'conic';
  backgroundOnly?: boolean;
  backgroundImageFit?: 'contain' | 'cover';
  backgroundBlur?: boolean;
  borders?: number;
  style?: 'solid' | 'dashed';
  moving?: boolean;
  feedback?: boolean;
  recordedFeedback?: 'click' | 'gesture' | 'keyboard' | 'lens';
  motion?: 'clockwise' | 'counterclockwise' | 'pulse' | 'ripple';
  zoom?: boolean | 'sequence';
  zoomWindows?: readonly [{ start: number; end: number }, { start: number; end: number }];
  spatialRange?: { start: number; end: number };
  masks?: readonly ('dim' | 'blur' | 'magnify')[];
  maskInterval?: { start: number; duration: number };
  optical?: boolean;
  recordedCursor?: boolean;
  cursor?: {
    mode: QuickEditCursorAppearance['mode'];
    shape?: CursorMotionShape;
    enabled?: false;
    authored?: 'easing' | 'inheritance';
    follow?: true;
  };
  camera?: boolean;
  cameraVisibleRange?: { start: number; end: number };
  cameraHold?: 'moving' | 'held';
  cameraJoin?: 'dissolve' | 'gl';
  release?: boolean;
  audio?: import('./preview-audio-landmarks').AudioScene;
  glTransitions?: readonly string[];
  filterKinds?: readonly SourceImageFilter['kind'][];
  sourceFilterStack?: readonly SourceImageFilter['kind'][];
  packages?: readonly (typeof catalogue.documents)[number][];
  textRange?: { start: number; end: number };
  textAnimation?:
    | { kind: 'transition'; presets: readonly ReviewTextTransition['preset'][] }
    | { kind: 'loop'; presets: readonly ReviewTextLoop['preset'][] };
  borderRange?: { start: number; end: number };
  borderVariants?: readonly { name: string; settings: Partial<QuickEditBorder> }[];
  annotations?: number;
  annotationRange?: { start: number; end: number };
  crop?: boolean;
  watermark?: 'text-single' | 'text-tiled' | 'image-single' | 'image-tiled';
  operation?: 'playback' | 'drag';
  graphicsDrag?: 'shape' | 'text' | 'mixed' | 'dense' | 'copy';
  cameraVariant?: 'layout' | 'crop' | 'mirror' | 'shadow' | QuickEditWebcam['appearance']['shape'];
  cameraShadowDirection?: NonNullable<QuickEditWebcam['shadowDirection']>['mode'];
}

/** Add a descriptor to retain a measured Gallery workload. */
const authoredScenarios = [
  { id: 'plain', release: true },
  { id: 'source-trim-head', release: true },
  { id: 'source-trim-tail', release: true },
  { id: 'source-cut-only', release: true },
  { id: 'source-short-between-cuts', release: true },
  { id: 'two-zooms-moving-border', borders: 1, moving: true, zoom: 'sequence' },
  {
    id: 'two-zooms-moving-border-title',
    borders: 1,
    moving: true,
    zoom: 'sequence',
    annotations: 1,
  },
  {
    id: 'zoom-border-title-phases',
    release: true,
    borders: 1,
    moving: true,
    zoom: 'sequence',
    borderRange: { start: 2, end: 28 },
    annotations: 1,
    annotationRange: { start: 2.5, end: 27 },
  },
  {
    id: 'mixed-cut-freeze-mask',
    borders: 1,
    moving: true,
    zoom: 'sequence',
    borderRange: { start: 1, end: 29.5 },
    masks: ['dim'],
    maskInterval: { start: 9, duration: 3 },
    annotations: 1,
    annotationRange: { start: 1.5, end: 29.5 },
  },
  {
    id: 'everyday-screencast',
    recordedCursor: true,
    decorated: true,
    header: true,
    feedback: true,
    borders: 1,
    moving: true,
    borderRange: { start: 1, end: 28.5 },
    zoom: 'sequence',
    annotations: 2,
  },
  { id: 'bg-header-3d', release: true, decorated: true, gradient: 'linear', header: true },
  { id: 'window-headers-browser', release: true, headerVariants: 'browser' },
  { id: 'window-headers-application', release: true, headerVariants: 'application' },
  { id: 'background-solid-only', release: true, decorated: true, backgroundOnly: true },
  {
    id: 'background-linear-only',
    release: true,
    decorated: true,
    backgroundOnly: true,
    gradient: 'linear',
  },
  {
    id: 'background-radial-only',
    release: true,
    decorated: true,
    backgroundOnly: true,
    gradient: 'radial',
  },
  {
    id: 'background-conic-only',
    release: true,
    decorated: true,
    backgroundOnly: true,
    gradient: 'conic',
  },
  {
    id: 'background-image-contain',
    release: true,
    decorated: true,
    backgroundOnly: true,
    backgroundImageFit: 'contain',
  },
  {
    id: 'background-image-cover',
    release: true,
    decorated: true,
    backgroundOnly: true,
    backgroundImageFit: 'cover',
  },
  { id: 'text-templates', release: true },
  { id: 'static-text-attachment-order', release: true },
  { id: 'source-crop-only', release: true, crop: true },
  { id: 'watermark-text-single', release: true, watermark: 'text-single' },
  { id: 'watermark-text-tiled', release: true, watermark: 'text-tiled' },
  { id: 'watermark-image-single', release: true, watermark: 'image-single' },
  { id: 'watermark-image-tiled', release: true, watermark: 'image-tiled' },
  { id: 'comment-attachments', release: true },
  {
    id: 'crop-watermark-comment',
    release: true,
    crop: true,
    decorated: true,
    watermark: 'text-single',
    annotations: 1,
    annotationRange: { start: 7, end: 14 },
  },
  { id: 'sound-calibration', release: true, audio: 'calibration' },
  { id: 'sound-original', release: true, audio: 'original' },
  { id: 'sound-voiceover', release: true, audio: 'voiceover' },
  { id: 'sound-music', release: true, audio: 'music' },
  { id: 'sound-edit-mix', release: true, audio: 'mix' },
  { id: 'sound-staggered-mix', release: true, audio: 'staggered' },
  { id: 'sound-staggered-fades', release: true, audio: 'staggered' },
  {
    id: 'source-filters-1',
    release: true,
    filterKinds: ['color', 'monochrome', 'sepia', 'sharpen', 'pixelate'],
  },
  { id: 'source-filters-2', release: true, filterKinds: ['vignette', 'grain', 'blur', 'bloom'] },
  { id: 'source-color-controls', release: true },
  { id: 'source-filter-order', release: true },
  {
    id: 'dense-source-filters-typical',
    release: true,
    sourceFilterStack: ['color', 'sharpen'],
    zoom: 'sequence',
    zoomWindows: [
      { start: 3.25, end: 5.25 },
      { start: 5.25, end: 7.75 },
    ],
    borders: 1,
    borderRange: { start: 2.5, end: 8.5 },
    annotations: 1,
    annotationRange: { start: 3, end: 8 },
  },
  {
    id: 'dense-source-filters-high',
    release: true,
    sourceFilterStack: ['color', 'bloom', 'grain'],
    zoom: 'sequence',
    zoomWindows: [
      { start: 3.25, end: 5.25 },
      { start: 5.25, end: 7.75 },
    ],
    borders: 2,
    moving: true,
    borderRange: { start: 2.5, end: 8.5 },
    annotations: 3,
    annotationRange: { start: 3, end: 8 },
  },
  {
    id: 'dense-source-filters-spatial-camera',
    release: true,
    sourceFilterStack: ['blur', 'bloom'],
    decorated: true,
    spatialRange: { start: 3.25, end: 7.75 },
    borders: 2,
    borderRange: { start: 2.5, end: 8.5 },
    annotations: 2,
    annotationRange: { start: 3, end: 8 },
    camera: true,
    cameraVariant: 'rounded',
    cameraVisibleRange: { start: 2, end: 9 },
  },
  { id: 'local-style-filter-join', release: true, textRange: { start: 4, end: 20 } },
  { id: 'gl-single-accordion', release: true, glTransitions: ['Accordion'] },
  { id: 'gl-single-block-cover', release: true, glTransitions: ['BlockCover'] },
  { id: 'gl-single-bloom-dissolve', release: true, glTransitions: ['BloomDissolve'] },
  { id: 'gl-bloom-dissolve-wide', release: true, glTransitions: ['BloomDissolve'] },
  { id: 'gl-single-crumple', release: true, glTransitions: ['Crumple'] },
  { id: 'gl-single-defocus', release: true, glTransitions: ['DefocusBlur'] },
  { id: 'gl-single-displacement', release: true, glTransitions: ['DisplacementMap'] },
  { id: 'gl-single-lightning', release: true, glTransitions: ['LightningFlash'] },
  { id: 'gl-single-shatter', release: true, glTransitions: ['Shatter'] },
  {
    id: 'gl-shatter-title',
    release: true,
    glTransitions: ['Shatter'],
    annotations: 1,
    annotationRange: { start: 7, end: 14 },
  },
  { id: 'spatial-components', release: true, decorated: true, gradient: 'linear', header: true },
  { id: 'cursor-inherit', release: true, cursor: { mode: 'inherit' } },
  { id: 'cursor-dynamic', release: true, cursor: { mode: 'dynamic' } },
  ...CURSOR_MOTION_SHAPES.map((shape) => ({
    id: `cursor-fixed-${shape}` as const,
    release: true,
    cursor: { mode: 'fixed' as const, shape },
  })),
  { id: 'cursor-hidden', release: true, cursor: { mode: 'fixed', enabled: false } },
  { id: 'cursor-authored-motion', release: true, cursor: { mode: 'fixed', authored: 'easing' } },
  {
    id: 'cursor-authored-inheritance',
    release: true,
    cursor: { mode: 'fixed', authored: 'inheritance' },
  },
  { id: 'camera-cursor-follow', release: true, cursor: { mode: 'fixed', follow: true } },
  { id: 'mouse-click-effects', release: true, recordedFeedback: 'click' },
  { id: 'mouse-gesture-effects', release: true, recordedFeedback: 'gesture', recordedCursor: true },
  { id: 'mouse-lens-effects', release: true, recordedFeedback: 'lens' },
  { id: 'keyboard-effects', release: true, recordedFeedback: 'keyboard' },
  { id: 'zoom-cursor-click-lens', release: true, feedback: true, recordedCursor: true },
  {
    id: 'zoom-area-lens-ripple',
    release: true,
    feedback: true,
    recordedCursor: true,
    masks: ['magnify'],
    maskInterval: { start: 7, duration: 3 },
    optical: true,
  },
  { id: 'area-lens-variants', release: true },
  {
    id: 'border-stroke-variants',
    release: true,
    borderVariants: (['solid', 'dashed', 'dotted'] as const).map((style) => ({
      name: style,
      settings: { style },
    })),
  },
  {
    id: 'border-origin-variants',
    release: true,
    borderVariants: (
      ['top-center', 'top-left', 'top-right', 'bottom-right', 'bottom-left'] as const
    ).map((origin) => ({
      name: origin,
      settings: { origin, reveal: 'draw' as const, exitReveal: 'erase' as const },
    })),
  },
  {
    id: 'border-transition-variants',
    release: true,
    borderVariants: (
      [
        ['fade', 'fade'],
        ['draw', 'erase'],
        ['draw-ccw', 'erase-ccw'],
        ['draw-both', 'erase-both'],
      ] as const
    ).map(([reveal, exitReveal]) => ({ name: reveal, settings: { reveal, exitReveal } })),
  },
  {
    id: 'border-motion-variants',
    release: true,
    borderVariants: (['clockwise', 'counterclockwise', 'pulse', 'ripple'] as const).map(
      (motion) => ({
        name: motion,
        settings: { style: 'dashed' as const, motion, loop: true, segmentPercent: 35 },
      })
    ),
  },
  { id: 'spotlight-variants', release: true },
  { id: 'webcam-text-captions', release: true, camera: true, textRange: { start: 7, end: 17 } },
  { id: 'webcam-cut-freeze', release: true, camera: true, cameraHold: 'moving' },
  {
    id: 'webcam-cut-freeze-held',
    release: true,
    camera: true,
    cameraHold: 'held',
    textRange: { start: 9.75, end: 13.9 },
  },
  {
    id: 'webcam-cut-freeze-join',
    release: true,
    camera: true,
    cameraHold: 'held',
    cameraJoin: 'dissolve',
    textRange: { start: 9.75, end: 22 },
  },
  {
    id: 'webcam-cut-freeze-gl-join',
    release: true,
    camera: true,
    cameraHold: 'held',
    cameraJoin: 'gl',
    textRange: { start: 9.75, end: 22 },
  },
  { id: 'webcam-split-layout', release: true, camera: true, cameraVariant: 'layout' },
  { id: 'webcam-crop-keys', release: true, camera: true, cameraVariant: 'crop' },
  { id: 'webcam-rounded', release: true, camera: true, cameraVariant: 'rounded' },
  { id: 'webcam-soft', release: true, camera: true, cameraVariant: 'soft' },
  { id: 'webcam-ellipse', release: true, camera: true, cameraVariant: 'ellipse' },
  { id: 'webcam-circle', release: true, camera: true, cameraVariant: 'circle' },
  { id: 'webcam-mirrored', release: true, camera: true, cameraVariant: 'mirror' },
  { id: 'webcam-shadow', release: true, camera: true, cameraVariant: 'shadow' },
  {
    id: 'webcam-shadow-classic',
    release: true,
    camera: true,
    cameraVariant: 'shadow',
    cameraShadowDirection: 'classic',
  },
  {
    id: 'webcam-shadow-center',
    release: true,
    camera: true,
    cameraVariant: 'shadow',
    cameraShadowDirection: 'center',
  },
  {
    id: 'webcam-shadow-nearest-edge',
    release: true,
    camera: true,
    cameraVariant: 'shadow',
    cameraShadowDirection: 'nearest-edge',
  },
  { id: 'captions-only', release: true },
  { id: 'join-overlay', release: true, textRange: { start: 8, end: 14 }, annotations: 1 },
  { id: 'join-video-overlay', release: true, textRange: { start: 8, end: 14 }, annotations: 1 },
  { id: 'join-builtins', release: true },
  { id: 'join-eased-gl', release: true, glTransitions: ['Accordion'] },
  { id: 'speed-ramp', release: true },
  { id: 'speed-slow', release: true, textRange: { start: 2, end: 24 } },
  { id: 'speed-moderate', release: true, textRange: { start: 0.5, end: 29 } },
  { id: 'speed-eight', release: true, textRange: { start: 0.5, end: 26 } },
  { id: 'speed-sixteen', release: true, textRange: { start: 0.5, end: 26 } },
  {
    id: 'freeze-animated',
    release: true,
    textRange: { start: 14, end: 20 },
    borders: 1,
    moving: true,
    borderRange: { start: 14, end: 20 },
  },
  { id: 'advanced' },
  { id: 'spotlight' },
  { id: 'motion-spatial', decorated: true, header: true },
  { id: 'webcam', camera: true },
  { id: 'combined', decorated: true, header: true, feedback: true, camera: true },
  { id: 'background-shadow', decorated: true },
  { id: 'background-shadow-header', decorated: true, header: true },
  { id: 'gradient-shadow', decorated: true, gradient: 'linear' },
  {
    id: 'radial-background-blur-shadow',
    decorated: true,
    gradient: 'radial',
    backgroundBlur: true,
  },
  { id: 'three-solid-borders', borders: 3, style: 'solid' },
  { id: 'three-moving-borders', borders: 3, style: 'dashed', moving: true },
  {
    id: 'zoom-borders-shadow',
    borders: 3,
    style: 'dashed',
    moving: true,
    zoom: true,
    decorated: true,
  },
  { id: 'two-dim-masks', masks: ['dim', 'dim'] },
  { id: 'two-blur-masks', masks: ['blur', 'blur'] },
  { id: 'mixed-masks-lens', masks: ['dim', 'blur', 'magnify'], decorated: true },
  { id: 'optical-lens-border', masks: ['magnify'], optical: true, borders: 1, moving: true },
  { id: 'annotation', annotations: 1 },
  { id: 'annotation-border', annotations: 1, borders: 1, moving: true },
  { id: 'two-annotations-border', annotations: 2, borders: 1, moving: true, decorated: true },
  { id: 'three-annotations-zoom', annotations: 3, zoom: true },
  { id: 'keys-clicks', feedback: true },
  {
    id: 'zoom-borders-keys-clicks',
    borders: 3,
    moving: true,
    zoom: true,
    feedback: true,
    decorated: true,
  },
  {
    id: 'annotations-keys-clicks-shadow',
    annotations: 2,
    borders: 1,
    feedback: true,
    decorated: true,
  },
  { id: 'pulse-borders', borders: 3, moving: true, motion: 'pulse' },
  { id: 'ripple-borders', borders: 3, moving: true, motion: 'ripple' },
  { id: 'shape-drag', graphicsDrag: 'shape', operation: 'drag' },
  { id: 'text-drag', graphicsDrag: 'text', operation: 'drag' },
  { id: 'five-graphics-drag', graphicsDrag: 'mixed', operation: 'drag' },
  { id: 'twenty-graphics-drag', graphicsDrag: 'dense', operation: 'drag' },
  { id: 'shape-copy-drag', graphicsDrag: 'copy', operation: 'drag' },
  { id: 'annotation-drag', annotations: 1, operation: 'drag' },
  { id: 'annotation-border-drag', annotations: 1, borders: 1, operation: 'drag' },
  { id: 'border-drag', borders: 1, operation: 'drag' },
  { id: 'lens-drag', masks: ['magnify'], optical: true, operation: 'drag' },
] as const satisfies readonly PerformanceScenario[];
// Each cut removes distinct source frames. A clean interval separates adjacent catalogue entries.
const transitionsPerProject = 10;
const catalogueProjects = Array.from(
  { length: Math.ceil(GL_TRANSITIONS.length / transitionsPerProject) },
  (_, index) => ({
    id: `gl-transitions-${index + 1}` as const,
    release: true,
    glTransitions: GL_TRANSITIONS.slice(
      index * transitionsPerProject,
      (index + 1) * transitionsPerProject
    ).map((entry) => entry.name),
  })
);
const packagesPerProject = 5;
const packageProjects = Array.from(
  { length: Math.ceil(catalogue.documents.length / packagesPerProject) },
  (_, index) => ({
    id: `annotation-packages-${index + 1}` as const,
    release: true,
    packages: catalogue.documents.slice(
      index * packagesPerProject,
      (index + 1) * packagesPerProject
    ),
  })
);
const textTransitionsPerProject = 5;
const textTransitionProjects = Array.from(
  { length: Math.ceil(REVIEW_TEXT_TRANSITIONS.length / textTransitionsPerProject) },
  (_, index) => ({
    id: `text-transitions-${index + 1}` as const,
    release: true,
    textAnimation: {
      kind: 'transition' as const,
      presets: REVIEW_TEXT_TRANSITIONS.slice(
        index * textTransitionsPerProject,
        (index + 1) * textTransitionsPerProject
      ),
    },
  })
);
const textLoopProject = {
  id: 'text-loops',
  release: true,
  textAnimation: { kind: 'loop', presets: REVIEW_TEXT_LOOPS },
} as const satisfies PerformanceScenario;
export const previewPerformanceScenarios = [
  ...authoredScenarios,
  ...catalogueProjects,
  ...packageProjects,
  ...textTransitionProjects,
  textLoopProject,
];
export type Recipe = (typeof previewPerformanceScenarios)[number]['id'];
export const recipes = previewPerformanceScenarios.map((scenario) => scenario.id);
export function performanceScenario(id: Recipe): PerformanceScenario {
  const scenario = previewPerformanceScenarios.find((entry) => entry.id === id);
  if (!scenario) throw new Error(`Unknown performance scenario: ${id}`);
  return scenario;
}

const areaLensVariants = [
  { shape: 'circle', optics: 'flat' },
  { shape: 'circle', optics: 'optical' },
  { shape: 'rounded', optics: 'flat' },
  { shape: 'rounded', optics: 'optical' },
] as const;

const spotlightVariants = [
  { name: 'dim-fade', effect: 'dim', reveal: 'fade', start: 2, end: 6 },
  { name: 'blur-fade', effect: 'blur', reveal: 'fade', start: 7, end: 11 },
  { name: 'dim-contract', effect: 'dim', reveal: 'contract', start: 12, end: 16 },
  { name: 'blur-contract', effect: 'blur', reveal: 'contract', start: 17, end: 21 },
  { name: 'overlap-dim', effect: 'dim', reveal: 'fade', start: 22, end: 27 },
  { name: 'overlap-blur', effect: 'blur', reveal: 'contract', start: 23, end: 26 },
] as const satisfies readonly {
  name: string;
  effect: QuickEditSpotlight['effect'];
  reveal: QuickEditSpotlight['reveal'];
  start: number;
  end: number;
}[];

export function sceneRegions(recipe: Recipe): QuickEditZoomRegion[] {
  const scenario = performanceScenario(recipe);
  const enter = { type: 'ease-in-out', duration: 0.6 } as const;
  const exit = { type: 'ease-in-out', duration: 0.6 } as const;
  if (recipe === 'static-text-attachment-order')
    return [
      {
        ...createQuickEditZoomRegion({ id: 'text-attachment-zoom', at: 6, duration: 8 }),
        enter,
        exit,
        transform: { scale: 1.4, centerX: 0.38, centerY: 0.48 },
      },
    ];
  if (scenario.borderVariants) {
    return scenario.borderVariants.map(({ name, settings }, index) => ({
      ...createQuickEditZoomRegion({ id: `border-${name}`, at: 2 + 5 * index, duration: 4 }),
      enter,
      exit,
      border: { ...createQuickEditBorder(), width: 7, ...settings },
    }));
  }
  if (recipe === 'spotlight-variants') {
    return spotlightVariants.map(({ name, effect, reveal, start, end }) => ({
      ...createQuickEditZoomRegion({ id: `spotlight-${name}`, at: start, duration: end - start }),
      enter,
      exit,
      spotlight: {
        ...createQuickEditSpotlight(),
        effect,
        reveal,
        exitReveal: reveal,
        ...(name === 'overlap-blur'
          ? { area: { x: 0.47, y: 0.34, width: 0.42, height: 0.4 } }
          : {}),
      },
    }));
  }
  const regions: QuickEditZoomRegion[] = [];
  if (recipe === 'area-lens-variants') {
    for (const [index, { shape, optics }] of areaLensVariants.entries()) {
      regions.push({
        ...createQuickEditZoomRegion({
          id: `area-lens-${shape}-${optics}`,
          at: 3 + index * 6,
          duration: 4,
        }),
        enter: { type: 'ease-in-out', duration: 0.35 },
        exit: { type: 'ease-in-out', duration: 0.35 },
        spotlight: {
          ...createQuickEditSpotlight(),
          effect: 'magnify',
          area: { x: 0.32, y: 0.18, width: 0.38, height: 0.45 },
          lensShape: shape,
          lensOptics: optics,
          magnification: 2.4,
          lensEdgeWidth: 10,
        },
      });
    }
  }
  if (recipe === 'crop-watermark-comment')
    regions.push({
      ...createQuickEditZoomRegion({ id: 'crop-zoom', at: 6, duration: 6 }),
      transform: { scale: 1.55, centerX: 0.42, centerY: 0.48 },
    });
  if (scenario.cursor?.follow)
    regions.push({
      ...createQuickEditZoomRegion({ id: 'follow-recorded-cursor', at: 7, duration: 7 }),
      transform: { scale: 1.6, centerX: 0.5, centerY: 0.5 },
      followCursor: true,
    });
  if (recipe === 'spotlight' || recipe === 'combined')
    regions.push({
      ...createQuickEditZoomRegion({
        id: 'performance-spotlight',
        at: 0,
        duration: 40,
        endMax: 40,
      }),
      spotlight: {
        ...createQuickEditSpotlight(),
        effect: 'blur',
        blur: 24,
        area: { x: 0.15, y: 0.2, width: 0.4, height: 0.4 },
      },
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
    });
  if (recipe === 'bg-header-3d' || recipe === 'spatial-components' || scenario.spatialRange) {
    const components =
      recipe === 'spatial-components'
        ? (['perspective', 'depthOfField', 'motionBlur'] as const)
        : (['all'] as const);
    for (const [index, component] of components.entries()) {
      const all = component === 'all';
      regions.push({
        ...createQuickEditZoomRegion({
          id: all ? 'spatial-window' : component,
          at: scenario.spatialRange?.start ?? (all ? 6 : 2 + 9 * index),
          duration: scenario.spatialRange
            ? scenario.spatialRange.end - scenario.spatialRange.start
            : 8,
          endMax: 40,
        }),
        transform: { scale: 1.15, centerX: 0.47, centerY: 0.52 },
        ...(all || component === 'perspective'
          ? {
              perspective: { enabled: true, rotateX: 14, rotateY: 32, rotateZ: 5, strength: 0.7 },
            }
          : {}),
        ...(all || component === 'depthOfField'
          ? {
              depthOfField: {
                enabled: true,
                mode: 'area' as const,
                x: 0.45,
                y: 0.55,
                width: 0.23,
                softness: 0.25,
                strength: 0.5,
              },
            }
          : {}),
        ...(all || component === 'motionBlur'
          ? {
              motionBlur: {
                enter: { enabled: true, strength: 0.4 },
                exit: { enabled: true, strength: 0.4 },
              },
            }
          : {}),
        enter: { type: 'ease-in-out', duration: 2 },
        exit: { type: 'ease-in-out', duration: 2 },
      });
    }
  }
  if (recipe === 'zoom-cursor-click-lens' || recipe === 'zoom-area-lens-ripple')
    regions.push({
      ...createQuickEditZoomRegion({ id: 'lens-zoom', at: 4, duration: 10 }),
      transform: { scale: 1.4, centerX: 0.52, centerY: 0.45 },
    });
  if (recipe === 'motion-spatial' || recipe === 'combined') {
    // Consecutive transition spans exercise motion across the entire timed window, not only a startup animation.
    for (let index = 0; index < 10; index++)
      regions.push({
        ...createQuickEditZoomRegion({
          id: `performance-motion-${index}`,
          at: index * 4,
          duration: 4,
          endMax: 40,
        }),
        transform: { scale: 1.4, centerX: index % 2 ? 0.6 : 0.4, centerY: 0.5 },
        perspective: {
          enabled: true,
          rotateX: 20,
          rotateY: index % 2 ? 35 : -35,
          rotateZ: 8,
          strength: 0.7,
        },
        depthOfField: {
          enabled: true,
          mode: 'area',
          x: 0.5,
          y: 0.5,
          width: 0.2,
          softness: 0.25,
          strength: 0.6,
        },
        motionBlur: {
          enter: { enabled: true, strength: 0.5 },
          exit: { enabled: true, strength: 0.5 },
        },
        enter: { type: 'ease-in-out', duration: 2 },
        exit: { type: 'ease-in-out', duration: 2 },
      });
  }
  for (let index = 0; index < (scenario.borders ?? 0); index++)
    regions.push({
      ...createQuickEditZoomRegion({
        id: `border-${index}`,
        at: scenario.borderRange?.start ?? 0,
        duration: scenario.borderRange ? scenario.borderRange.end - scenario.borderRange.start : 40,
        endMax: 40,
      }),
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
      border: {
        ...createQuickEditBorder(),
        style: scenario.style ?? 'dashed',
        loop: scenario.moving ?? false,
        motion: scenario.motion ?? 'clockwise',
        segmentPercent: scenario.moving ? 35 : 100,
        area: { x: 0.1 + index * 0.12, y: 0.1 + index * 0.12, width: 0.45, height: 0.45 },
      },
    });
  for (const [index, effect] of (scenario.masks ?? []).entries())
    regions.push({
      ...createQuickEditZoomRegion({
        id: `mask-${index}`,
        at: scenario.maskInterval?.start ?? 0,
        duration: scenario.maskInterval?.duration ?? 40,
        endMax: 40,
      }),
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
      spotlight: {
        ...createQuickEditSpotlight(),
        effect,
        blur: 24,
        lensOptics: scenario.optical ? 'optical' : 'flat',
        area:
          recipe === 'zoom-area-lens-ripple'
            ? { x: 0.62, y: 0.2, width: 0.25, height: 0.32 }
            : { x: 0.12 + index * 0.2, y: 0.18 + index * 0.1, width: 0.35, height: 0.4 },
      },
    });
  if (scenario.zoom === 'sequence') {
    const mixed = recipe === 'mixed-cut-freeze-mask';
    const phases =
      mixed || recipe === 'zoom-border-title-phases' || recipe === 'everyday-screencast';
    regions.push(
      {
        ...createQuickEditZoomRegion({
          id: 'first-zoom',
          at: scenario.zoomWindows?.[0].start ?? (phases ? 3 : 2),
          duration: scenario.zoomWindows
            ? scenario.zoomWindows[0].end - scenario.zoomWindows[0].start
            : phases
              ? 9
              : 12,
        }),
        transform: { scale: 1.4, centerX: 0.38, centerY: 0.45 },
      },
      {
        ...createQuickEditZoomRegion({
          id: 'second-zoom',
          at: scenario.zoomWindows?.[1].start ?? (mixed ? 14.5 : phases ? 16 : 17),
          duration: scenario.zoomWindows
            ? scenario.zoomWindows[1].end - scenario.zoomWindows[1].start
            : mixed
              ? 11.5
              : phases
                ? 10
                : 14,
        }),
        transform: { scale: 1.8, centerX: 0.64, centerY: 0.55 },
      }
    );
  } else if (scenario.zoom)
    regions.push({
      ...createQuickEditZoomRegion({ id: 'zoom', at: 0, duration: 40, endMax: 40 }),
      transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
    });
  return regions;
}

const builtinJoins: readonly {
  id: string;
  start: number;
  transition?: ReviewTransitionSettings;
}[] = [
  { id: 'join-hard', start: 4 },
  { id: 'join-dissolve', start: 10, transition: { type: 'dissolve', before: 0.6, after: 0.6 } },
  {
    id: 'join-color',
    start: 16,
    transition: { type: 'fade-black', before: 0.7, after: 0.7, color: '#264f71' },
  },
  { id: 'join-one-side', start: 24, transition: { type: 'dissolve', before: 0, after: 1.1 } },
];

const wideBloomDissolve = { spread: 0.6, intensity: 4 };

function performanceRamp() {
  return SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  );
}

/** Use the same result-clock commands as a new Gallery project, including a focused tail cut. */
export function performanceRampOperations(document: ReviewDocument, focusedEnd?: number) {
  const initial = document.sequence;
  const track = initial?.tracks[0];
  if (!initial || !track || initial.tracks.length !== 1 || track.clips.length !== 1)
    throw new Error('Speed ramp measurement requires the initial Gallery video track.');
  let sequence = initial;
  let content = document.advancedContent;
  let ordinal = 0;
  const nextId = () => 'performance-ramp-' + ++ordinal;
  const operations: ReviewOperation[] = [];
  function commit(command: Extract<SequenceCommand, { kind: 'speed' | 'cut' }>) {
    const plan = planSequenceEdit(
      sequence,
      command,
      nextId,
      undefined,
      content,
      undefined,
      readSpeedRamps
    );
    if (!plan) throw new Error('The performance command had no effect: ' + command.kind);
    operations.push({
      id: nextId(),
      at: Date.now(),
      target: 'sequence',
      action: command.kind,
      change: plan.change,
      ...(plan.content && { content: plan.content }),
    });
    sequence = plan.after;
    content = plan.content?.after ?? content;
  }
  const motion = performanceRamp();
  const { sourceStart: start, sourceEnd: end, rate } = motion.profile;
  commit({
    kind: 'speed',
    trackIds: [track.id],
    range: { start, end },
    rate,
    ramp: motion.store(),
    spacing: 'ripple',
    audio: 'speed',
  });
  if (focusedEnd !== undefined) {
    if (focusedEnd - 1 < start + motion.profile.seconds)
      throw new Error('The focused sample must include both speed transitions.');
    commit({
      kind: 'cut',
      trackId: track.id,
      mode: 'ripple',
      discard: true,
      range: { start: focusedEnd, end: sequenceDuration(sequence, content.audio) },
    });
  }
  return operations;
}

/** Observe the two transitions separately on the replayed clip, without a second speed conversion. */
export function performanceRampEvidence(document: ReviewDocument) {
  const { sequence, advancedContent } = document;
  const clip = sequence?.tracks[0]?.clips[1];
  const expected = performanceRamp();
  if (
    !sequence ||
    !clip ||
    clip.start !== expected.profile.sourceStart ||
    clip.rate !== expected.profile.rate ||
    !isDeepStrictEqual(clip.ramp, expected.store())
  )
    throw new Error('The saved Gallery sequence lost its speed profile.');
  const segment = spanSegments(clip)[0];
  if (!segment?.ramp || segment.ramp.duration !== expected.profile.seconds)
    throw new Error('The saved speed profile is not continuous.');
  const { resultStart, resultEnd } = segment;
  const { inSeconds, outSeconds } = segment.ramp.profile;
  const windows: PreviewEffectWindow[] = [
    { name: 'speed-ramp-ease-in', start: resultStart, end: resultStart + inSeconds },
    { name: 'speed-ramp-ease-out', start: resultEnd - outSeconds, end: resultEnd },
  ];
  return {
    resultDuration: sequenceDuration(sequence, advancedContent.audio),
    rate: clip.rate,
    ramp: clip.ramp,
    windows,
  };
}

const speedMontages: Partial<
  Record<Recipe, readonly [rate: ReviewSpeedRate, start: number, duration: number][]>
> = {
  'speed-slow': [
    [0.0625, 4, 0.125],
    [0.125, 6, 0.25],
    [0.25, 8, 0.5],
    [0.5, 10, 1],
    [0.75, 13, 1.5],
  ],
  'speed-moderate': [
    [0.75, 1, 9],
    [1.25, 12, 2.5],
    [1.5, 16, 3],
    [2, 21, 4],
    [4, 27, 4],
  ],
  'speed-eight': [
    [0.75, 1, 14],
    [8, 17, 8],
  ],
  'speed-sixteen': [
    [0.75, 1, 14],
    [16, 17, 8],
  ],
};

function performanceSpeedEdits(
  recipe: Recipe,
  fps: number
): Extract<ReviewEdit, { kind: 'speed' }>[] {
  return (speedMontages[recipe] ?? []).map(([rate, start, duration]) => {
    const end = start + Math.round(duration * fps) / fps;
    return {
      id: 'speed-' + rate + 'x',
      kind: 'speed',
      rate,
      audio: 'speed',
      start,
      end,
      requestedStart: start,
      requestedEnd: end,
    };
  });
}

export function performanceEdits(recipe: Recipe, fps: number, duration?: number): ReviewEdit[] {
  const { cameraHold, cameraJoin } = performanceScenario(recipe);
  if (cameraHold) {
    const edits: ReviewEdit[] = [
      { id: 'camera-cut', kind: 'cut', requestedStart: 6, requestedEnd: 8, start: 6, end: 8 },
      {
        id: 'camera-freeze',
        kind: 'freeze',
        requestedStart: 13,
        requestedEnd: 13,
        start: 13,
        end: 13,
        frameTime: 13,
        frameDuration: 1 / fps,
        duration: 1.5,
        shiftCamera: cameraHold === 'held',
      },
    ];
    if (cameraJoin) {
      const selection = cameraJoin === 'gl' ? createGlTransitionSelection('BookFlip') : undefined;
      if (cameraJoin === 'gl' && !selection)
        throw new Error('The physical GL join fixture requires BookFlip.');
      edits.push({
        id: 'camera-text-join',
        kind: 'cut',
        requestedStart: 19,
        requestedEnd: 20,
        start: 19,
        end: 20,
        transition: selection
          ? { type: 'gl', selection, easing: 'LINEAR', before: 0.6, after: 0.6 }
          : { type: 'dissolve', before: 0.6, after: 0.6 },
      });
    }
    return edits;
  }
  if (recipe === 'source-trim-head' || recipe === 'source-trim-tail') {
    if (duration === undefined || duration <= 33)
      throw new Error('The trim fixture requires the full moving source.');
    const [start, end] = recipe === 'source-trim-head' ? [0, 2] : [31, duration];
    const edit = createReviewCut({
      id: recipe + '-cut',
      selection: { kind: 'range', start, end },
      boundaries: [0, duration],
      snapToKeyframes: false,
      duration,
      edits: [],
    });
    if (!edit) throw new Error('The edit owner rejected the Gallery trim fixture.');
    return [edit];
  }
  if (recipe === 'source-cut-only' || recipe === 'source-short-between-cuts') {
    const ranges: [number, number][] =
      recipe === 'source-cut-only'
        ? [[7, 10]]
        : [
            [8, 10],
            [10 + 3 / fps, 11 + 3 / fps],
          ];
    return ranges.map(([start, end], index) => ({
      id: 'source-cut-' + index,
      kind: 'cut',
      start,
      end,
      requestedStart: start,
      requestedEnd: end,
    }));
  }
  if (speedMontages[recipe]) return performanceSpeedEdits(recipe, fps);
  const audio = performanceScenario(recipe).audio;
  if (audio && audio !== 'calibration') {
    return [
      {
        id: 'audio-cut',
        kind: 'cut',
        start: 10,
        end: 11.5,
        requestedStart: 10,
        requestedEnd: 11.5,
      },
      {
        id: 'audio-speed',
        kind: 'speed',
        start: 14.5,
        end: 20.5,
        requestedStart: 14.5,
        requestedEnd: 20.5,
        rate: 2,
        audio: 'speed',
      },
      {
        id: 'audio-hold',
        kind: 'freeze',
        start: 23.5,
        end: 23.5,
        requestedStart: 23.5,
        requestedEnd: 23.5,
        frameTime: 23.5,
        frameDuration: 1 / fps,
        duration: 1,
      },
    ];
  }
  if (recipe === 'local-style-filter-join')
    return [
      {
        id: 'styled-join',
        kind: 'cut',
        start: 13,
        end: 15,
        requestedStart: 13,
        requestedEnd: 15,
        transition: { type: 'dissolve', before: 1, after: 1 },
      },
    ];
  if (recipe === 'join-builtins') {
    return builtinJoins.map(({ id, start, transition }) => {
      const end = start + 0.7;
      return {
        id,
        kind: 'cut',
        start,
        end,
        requestedStart: start,
        requestedEnd: end,
        ...(transition ? { transition } : {}),
      };
    });
  }
  const shaders = performanceScenario(recipe).glTransitions;
  if (shaders)
    return shaders.map((name, index) => {
      const selection = createGlTransitionSelection(name);
      if (!selection)
        throw new Error('Unavailable transition in the Gallery performance catalogue: ' + name);
      if (recipe === 'gl-bloom-dissolve-wide')
        selection.values = { ...selection.values, ...wideBloomDissolve };
      // Keep the 30-second result inside the moving part of the 40-second source.
      const eased = recipe === 'join-eased-gl';
      const start = recipe === 'gl-shatter-title' || eased ? 9 : 2 + index * 2.95;
      const end = start + 0.2;
      return {
        id: 'gl-' + name,
        kind: 'cut',
        requestedStart: start,
        requestedEnd: end,
        start,
        end,
        transition: {
          type: 'gl',
          selection,
          easing: eased ? 'EASE_IN_OUT' : 'LINEAR',
          before: eased ? 1.1 : 0.6,
          after: eased ? 0.7 : 0.6,
        },
      };
    });
  if (recipe === 'join-overlay' || recipe === 'join-video-overlay') {
    return [
      {
        id: 'clip-join',
        kind: 'cut',
        requestedStart: 11,
        start: 11,
        requestedEnd: 15,
        end: 15,
        transition: {
          type: 'dissolve',
          before: 1,
          after: 1,
          ...(recipe === 'join-video-overlay' ? { scope: 'video' as const } : {}),
        },
      },
    ];
  }
  if (recipe !== 'mixed-cut-freeze-mask' && recipe !== 'freeze-animated') return [];
  const at = recipe === 'freeze-animated' ? 16 : 18;
  const edits: ReviewEdit[] = [];
  if (recipe === 'mixed-cut-freeze-mask')
    edits.push({ id: 'cut', kind: 'cut', requestedStart: 5, requestedEnd: 7, start: 5, end: 7 });
  edits.push({
    id: 'freeze',
    kind: 'freeze',
    requestedStart: at,
    requestedEnd: at,
    start: at,
    end: at,
    frameTime: at,
    frameDuration: 1 / fps,
    duration: 1.5,
  });
  return edits;
}

function performanceWindowHeaders(
  kind: WindowHeader['kind'],
  segments: ReturnType<typeof buildReviewTimeMap>
) {
  const headers: { id: string; settings: WindowHeader }[] = (
    ['windows', 'macos', 'linux'] as const
  ).flatMap((style) =>
    (['light', 'dark'] as const).map((theme) => ({
      id: `header-${kind}-${style}-${theme}`,
      settings: {
        ...DEFAULT_WINDOW_HEADER,
        kind,
        style,
        theme,
        title: 'Preview benchmark',
        url: 'https://example.test',
      },
    }))
  );
  if (kind === 'browser') {
    const bytes = readFileSync(
      new URL('../../../../apps/extension/public/icons/icon-16.png', import.meta.url)
    );
    headers.push({
      id: 'header-retained-icon',
      settings: {
        ...headers[0]!.settings,
        faviconEnabled: true,
        faviconSource: 'file',
        faviconDataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
      },
    });
  }
  return headers.map(({ id, settings }, index) => {
    const start = 2 + index * 4;
    const style = createQuickEditSourceStyle({
      id,
      placement: anchorReviewVisual({ start, end: start + 2.5 }, segments),
      inherit: { background: true, sourceFilters: true },
      appearance: { windowHeader: settings },
    });
    if (!style?.windowHeader) throw new Error(`The project header style is unavailable: ${id}`);
    return style;
  });
}

export function performanceSourceStyles(
  recipe: Recipe,
  duration: number,
  edits: readonly ReviewEdit[]
) {
  const { headerVariants, filterKinds: kinds } = performanceScenario(recipe);
  if (headerVariants)
    return performanceWindowHeaders(headerVariants, buildReviewTimeMap(duration, edits));
  const combined = recipe === 'local-style-filter-join';
  if (!kinds && !combined && recipe !== 'source-filter-order' && recipe !== 'source-color-controls')
    return [];
  const color = createSourceImageFilter('color', 'color');
  if (color.kind !== 'color') throw new Error('The color filter default is unavailable.');
  const adjusted = (parameters: Partial<typeof color.parameters>) => ({
    ...color,
    parameters: { ...color.parameters, ...parameters },
  });
  const tint = adjusted({ exposure: 0.75, temperature: 0.35 });
  const bloom = createSourceImageFilter('bloom', 'bloom');
  const controls = {
    brightness: 1.25,
    exposure: 0.75,
    contrast: 1.4,
    saturation: 0.35,
    temperature: 0.65,
    tint: 0.55,
  };
  let stacks: { id: string; filters: SourceImageFilter[] }[];
  if (kinds)
    stacks = kinds.map((kind) => ({
      id: 'filter-' + kind,
      filters: [kind === 'color' ? tint : createSourceImageFilter(kind, kind)],
    }));
  else if (recipe === 'source-color-controls')
    stacks = Object.entries(controls).map(([field, value]) => ({
      id: 'color-' + field,
      filters: [adjusted({ [field]: value })],
    }));
  else if (combined) stacks = [{ id: 'styled-color', filters: [tint] }];
  else
    stacks = [
      { id: 'color-before-bloom', filters: [tint, bloom] },
      { id: 'bloom-before-color', filters: [bloom, tint] },
    ];
  const segments = buildReviewTimeMap(duration, edits);
  return stacks.map(({ id, filters }, index) => {
    const stack = { version: 1 as const, filters };
    if (!hasSourceImageFilters(stack)) throw new Error('Neutral filter case: ' + id);
    const start = combined ? 6 : 2 + index * 4.5;
    const placement = anchorReviewVisual({ start, end: combined ? 15 : start + 3.5 }, segments);
    const style = createQuickEditSourceStyle({
      id,
      placement,
      ...(combined
        ? {
            appearance: {
              sourceFilters: stack,
              background: {
                enabled: true,
                type: 'solid',
                color: '#315f7dff',
                layout: {
                  padding: 38,
                  cornerRadius: 16,
                  shadow: { intensity: 55, color: '#181828cc' },
                },
              },
              windowHeader: {
                ...DEFAULT_WINDOW_HEADER,
                kind: 'browser',
                title: 'Local style',
                url: 'https://example.test',
              },
            },
          }
        : {
            inherit: { background: true, windowHeader: true },
            appearance: { sourceFilters: stack },
          }),
    });
    if (!style) throw new Error('The project source style is unavailable: ' + id);
    return style;
  });
}

/** The source inspector stack applies all filters to the same video frame, in order. */
export function performanceSourceFilterStack(recipe: Recipe) {
  const kinds = performanceScenario(recipe).sourceFilterStack;
  if (!kinds) return undefined;
  const filters = kinds.map((kind) => {
    const filter = createSourceImageFilter(kind, kind);
    return filter.kind === 'color'
      ? { ...filter, parameters: { ...filter.parameters, contrast: 1.2, saturation: 0.8 } }
      : filter;
  });
  for (const filter of filters)
    if (!hasSourceImageFilters({ version: 1, filters: [filter] }))
      throw new Error('Neutral filter in the simultaneous stack: ' + filter.id);
  return { version: 1 as const, filters };
}

export function performanceCaptions(recipe: Recipe) {
  if (recipe === 'captions-only') {
    const captions = { ...createReviewCaptionSettings(), enabled: true };
    const phrases = [
      { start: 4, end: 8, text: 'Open the project' },
      { start: 8, end: 12, text: 'Play the selection' },
      {
        start: 16,
        end: 24,
        text: 'The result stays in place while the recording keeps playing and the subtitle wraps onto another line.',
        style: {
          position: 'top' as const,
          fontSize: 0.065,
          color: '#fff3b0ff',
          background: '#251a4dee',
        },
      },
    ];
    return {
      captions,
      text: {
        version: 1 as const,
        fragments: phrases.map((phrase, index) => ({
          ...phrase,
          id: `caption-${index}`,
          originalText: phrase.text,
          timeDomain: 'result' as const,
          alignment: 'manual' as const,
          revision: 0,
          timingRevision: 0,
          showInVideo: true,
        })),
      },
    };
  }
  if (recipe !== 'everyday-screencast' && recipe !== 'webcam-text-captions') return {};
  const camera = recipe === 'webcam-text-captions';
  const lines = camera
    ? ['First speaker', 'Second speaker']
    : ['Open the recording', 'Select a region', 'Review the result'];
  const fragments = lines.map((text, i) => ({
    id: `caption-${i}`,
    start: camera ? 9 + i * 2 : 2 + i * 9,
    end: camera ? 11 + i * 2 : 7 + i * 9,
    text,
    originalText: text,
    timeDomain: 'result' as const,
    alignment: 'manual' as const,
    revision: 0,
    timingRevision: 0,
    showInVideo: true,
  }));
  return {
    captions: { ...createReviewCaptionSettings(), enabled: true },
    text: { version: 1 as const, fragments },
  };
}

export function performanceWebcam(recipe: Recipe, acquired: QuickEditWebcam | undefined) {
  const {
    cameraVariant: variant,
    cameraShadowDirection = 'angle',
    cameraHold: montage,
    cameraVisibleRange = { start: 2, end: 25 },
  } = performanceScenario(recipe);
  if (!variant && recipe !== 'webcam-text-captions' && !montage) return undefined;
  if (!acquired) throw new Error('Camera acquisition did not persist');
  const hiddenRanges = [
    { id: 'camera-before', start: 0, end: cameraVisibleRange.start },
    { id: 'camera-after', start: cameraVisibleRange.end, end: 39 },
  ];
  if (montage)
    return {
      ...acquired,
      enabled: true,
      timeDomain: 'result' as const,
      offsetSeconds: 0.75,
      placement: { x: 0.56, y: 0.23, width: 0.37, height: 0.37 },
      positions: [],
      hiddenRanges,
    };
  if (!variant) {
    return {
      ...acquired,
      offsetSeconds: 0.75,
      placement: { x: 0.59, y: 0.28, width: 0.32, height: 0.32 },
      hiddenRanges,
    };
  }

  const placement = { x: 0.56, y: 0.23, width: 0.37, height: 0.48 };
  const webcam: QuickEditWebcam = {
    assetId: acquired.assetId,
    enabled: true,
    timeDomain: 'result',
    offsetSeconds: 0.75,
    mirrored: variant === 'mirror',
    appearance: { ...DEFAULT_CAMERA_APPEARANCE },
    placement,
    positions: [],
    hiddenRanges,
  };
  if (variant === 'layout') {
    const framing = DEFAULT_CAMERA_SPLIT_FRAMING;
    const positions = [
      {
        id: 'split-left',
        time: 4,
        split: 'left',
        screenBehavior: 'shrink',
        splitFraming: framing,
        transition: { type: 'none', duration: 0 },
      },
      {
        id: 'split-right',
        time: 8,
        split: 'right',
        screenBehavior: 'shift',
        splitFraming: { ratio: '1/3', screenPan: { x: 0.2, y: -0.3 } },
        transition: { type: 'ease-in-out', duration: 1.2 },
      },
      {
        id: 'split-top',
        time: 13,
        split: 'top',
        screenBehavior: 'overlay',
        splitFraming: { ...framing, ratio: '1/4' },
        transition: { type: 'shrink', duration: 1.2 },
      },
      {
        id: 'split-bottom',
        time: 18,
        split: 'bottom',
        screenBehavior: 'shrink',
        splitFraming: framing,
        transition: { type: 'ease-in-out', duration: 1.2 },
      },
      {
        id: 'split-docked',
        time: 22,
        split: null,
        transition: { type: 'ease-in-out', duration: 1.2 },
      },
    ] satisfies readonly Omit<QuickEditWebcamPosition, 'placement'>[];
    webcam.positions = positions.map((position) => ({ ...position, placement }));
  } else if (variant === 'crop') {
    webcam.positions = [
      {
        id: 'webcam-crop-in',
        time: 7,
        placement,
        crop: { zoom: 2.2, panX: -0.32, panY: 0.31 },
        transition: { type: 'ease-in-out', duration: 1.2 },
      },
      {
        id: 'webcam-crop-out',
        time: 16,
        placement,
        crop: { zoom: 1.35, panX: 0.38, panY: -0.24 },
        transition: { type: 'shrink', duration: 1.2 },
      },
    ];
  } else if (variant === 'shadow') {
    webcam.shadow = { intensity: 83, color: '#061743df' };
    webcam.shadowDirection = { mode: cameraShadowDirection, angle: 132 };
  } else if (variant !== 'mirror') {
    webcam.appearance = { ...webcam.appearance, shape: variant, roundness: 64 };
  }
  return webcam;
}

export const staticTextControls = {
  colors: { content: '#dd33a9', viewport: '#28dc83', lower: '#285ae3', upper: '#fc9024' },
  times: { content: 4, both: 5.5, zoomed: 8.5, viewport: 15.5, upper: 21, overlap: 23, lower: 27 },
};

export const cameraHoldControlTimes = [11.2, 11.7, 12.2] as const;

export function performanceTextClips(recipe: Recipe) {
  if (recipe === 'static-text-attachment-order') {
    const { colors } = staticTextControls;
    return [
      {
        id: 'upper',
        text: 'Layer order',
        start: 20,
        end: 26,
        order: 4,
        x: 0.3,
        y: 0.4,
        color: colors.upper,
      },
      {
        id: 'lower',
        text: 'Layer order',
        start: 22,
        end: 28,
        order: 3,
        x: 0.3,
        y: 0.4,
        color: colors.lower,
      },
      {
        id: 'content',
        text: 'Text on video',
        start: 3,
        end: 12,
        order: 1,
        x: 0.37,
        y: 0.57,
        color: colors.content,
      },
      {
        id: 'viewport',
        text: 'Text on screen',
        start: 5,
        end: 17,
        order: 2,
        x: 0.28,
        y: 0.17,
        color: colors.viewport,
      },
    ].map(({ id, text, start, end, order, x, y, color }) => ({
      ...createReviewAnnotationTextClip('static-text-' + id, text, start, end, order),
      attachment: id === 'content' ? ('content' as const) : ('viewport' as const),
      transform: { x, y, width: 0.4, height: 0.14, rotation: 0 },
      appearance: {
        ...legacyReviewTextAppearance,
        family: 'golos' as const,
        background: {
          mode: 'block' as const,
          color,
          opacity: 1,
          paddingX: 0.55,
          paddingY: 0.45,
          radius: 0,
        },
      },
    }));
  }
  if (recipe === 'text-templates')
    return REVIEW_TEXT_TEMPLATE_IDS.map((id, index) => {
      const start = 1.3 + index * 4.6;
      const clip = createReviewAnnotationTextClip(
        `text-template-${id}`,
        'Gallery preview',
        start,
        start + 3.4,
        index
      );
      return applyReviewTextTemplate(
        { ...clip, attachment: 'viewport' },
        reviewBuiltinTextTemplates[id]
      );
    });
  const { textAnimation, textRange: range, cameraHold } = performanceScenario(recipe);
  if (textAnimation?.kind === 'transition')
    return textAnimation.presets.map((preset, index) => {
      const start = 1.3 + index * 5.3;
      const clip = createReviewAnnotationTextClip(
        `text-transition-${preset}`,
        'Gallery preview\nThree visible words',
        start,
        start + 4.2,
        index
      );
      return {
        ...clip,
        attachment: 'viewport' as const,
        entrance: { ...clip.entrance, preset, direction: 'left' as const, duration: 0.85 },
        exit: { ...clip.exit, preset, direction: 'down' as const, duration: 0.75 },
      };
    });
  if (textAnimation?.kind === 'loop')
    return textAnimation.presets.map((preset, index) => {
      const start = 1.3 + index * 4.1;
      const clip = createReviewAnnotationTextClip(
        `text-loop-${preset}`,
        'Gallery preview',
        start,
        start + 3.2,
        index
      );
      return {
        ...clip,
        attachment: 'viewport' as const,
        loop: { preset, period: 0.93, amount: 0.7 },
      };
    });
  if (!range) return [];
  const clip = createReviewAnnotationTextClip(
    'screen-text',
    'Gallery preview',
    range.start,
    range.end,
    1
  );
  if (cameraHold === 'held')
    return [
      {
        ...clip,
        attachment: 'viewport' as const,
        transform: { x: 0.12, y: 0.86, width: 0.5, height: 0.1, rotation: 0 },
        appearance: {
          ...legacyReviewTextAppearance,
          family: 'golos' as const,
          background: {
            mode: 'block' as const,
            color: '#e5c72a',
            opacity: 1,
            paddingX: 0.55,
            paddingY: 0.45,
            radius: 0,
          },
        },
        loop: { preset: 'float' as const, amount: 0.8, period: 0.93 },
      },
    ];
  return [
    {
      ...clip,
      attachment: 'viewport' as const,
      transform: { x: 0.22, y: 0.3, width: 0.5, height: 0.18, rotation: 0 },
      entrance: { ...clip.entrance, preset: 'fade' as const },
      loop: { ...clip.loop, preset: 'pulse' as const, amount: 0.6, period: 0.9 },
      exit: { ...clip.exit, preset: 'slide' as const },
    },
  ];
}

export async function performanceAnnotations(
  recipe: Recipe,
  bounds: { width: number; height: number }
) {
  const scenario = performanceScenario(recipe);
  if (!scenario.packages?.length && !scenario.annotations) return null;
  const title = catalogue.documents.find((entry) => entry.id === 'sniptale-title');
  if (!title) throw new Error('Missing built-in Title annotation');
  const documents = scenario.packages ?? [title];
  const snapshots: ReviewAnnotationEffectSnapshot[] = [];
  const instances: ReviewAnnotationEffects['instances'] = [];
  for (const [documentIndex, entry] of documents.entries()) {
    const source = await readFile('apps/extension/public/video-effects/' + entry.path, 'utf8');
    const sha256 = createHash('sha256').update(source).digest('hex');
    const parsed = parseAnimationTemplateSource(source);
    if (
      !parsed.ok ||
      !parsed.template ||
      parsed.template.id !== entry.id ||
      sha256 !== entry.sha256 ||
      Buffer.byteLength(source) !== entry.byteLength
    )
      throw new Error('Invalid built-in performance annotation: ' + entry.id);
    const document = parsed.template;
    const snapshot: ReviewAnnotationEffectSnapshot = {
      id: 'effect:' + sha256,
      sha256,
      schemaVersion: 'sniptale.animation.v1',
      kind: 'standalone',
      documentId: document.id,
      source,
      retainedByteLength: entry.byteLength,
      assets: [],
    };
    snapshots.push(snapshot);
    const controls = applyInitialEffectPreset(
      document,
      Object.fromEntries(
        document.controls.map((control) => [control.id, resolveEffectControlDefault(control, 'en')])
      )
    );
    for (let index = 0; index < (scenario.annotations ?? 1); index++) {
      const dailyRange =
        recipe === 'everyday-screencast'
          ? index === 0
            ? { start: 1.75, end: 28.5 }
            : { start: 6, end: 26 }
          : undefined;
      const range = scenario.annotationRange ?? dailyRange;
      const start =
        range?.start ??
        (scenario.packages ? 2 + documentIndex * 5.5 : recipe.startsWith('join-') ? 8 : 0);
      const end =
        range?.end ?? (scenario.packages ? start + 4 : recipe.startsWith('join-') ? 14 : 40);
      const transform = {
        x: 0.12,
        y: 0.12 + index * 0.18,
        rotation: 0,
        width: document.animation.w / bounds.width,
        height: document.animation.h / bounds.height,
      };
      const anchors = initializeReviewAnnotationEffectAnchors(
        document,
        transform,
        controls,
        bounds
      );
      instances.push({
        id: scenario.packages ? entry.id : `performance-annotation-${index}`,
        snapshotId: snapshot.id,
        enabled: true,
        start,
        end,
        ...(recipe.startsWith('join-') ? { timeDomain: 'result' as const } : {}),
        attachment: recipe === 'everyday-screencast' && index === 1 ? 'viewport' : 'content',
        order: instances.length,
        transform,
        controls: Object.fromEntries(
          Object.entries(controls).filter(
            ([id]) =>
              !document.objectLayout?.handles?.some(
                (handle) => handle.xControl === id || handle.yControl === id
              )
          )
        ),
        ...(anchors ? { anchors } : {}),
      });
    }
  }
  return { snapshots, instances };
}

export function performanceWatermark(
  recipe: Recipe,
  imported: QuickEditAdvancedContent['watermark']
) {
  const variant = performanceScenario(recipe).watermark;
  if (!variant && recipe !== 'combined') return;
  const defaults = createQuickEditWatermark('Preview benchmark');
  if (recipe === 'combined')
    return { ...defaults, mode: 'text' as const, layout: 'tiled' as const };
  if (!variant) return;
  const mode = variant.startsWith('image-') ? ('image' as const) : ('text' as const);
  if (mode === 'image' && !imported?.image)
    throw new Error('Missing user-imported watermark image');
  return {
    ...defaults,
    mode,
    layout: variant.endsWith('-tiled') ? ('tiled' as const) : ('single' as const),
    text: { ...defaults.text, value: 'Gallery', size: 0.06, color: '#f86400dd' },
    placement: { anchor: 'center' as const, margin: 0.02, position: { x: 0.53, y: 0.43 } },
    ...(imported?.image ? { image: { ...imported.image, size: 0.18, opacity: 0.8 } } : {}),
  };
}

export function performanceCommentOperations(recipe: Recipe): ReviewOperation[] {
  if (recipe !== 'comment-attachments' && recipe !== 'crop-watermark-comment') return [];
  const combined = recipe === 'crop-watermark-comment';
  const cases = combined
    ? (['viewport'] as const)
    : (['content', 'viewport', 'linked', 'editor-only'] as const);
  const ops: ReviewOperation[] = [];
  for (const [index, kind] of cases.entries()) {
    const id = 'comment-' + kind;
    const start = combined ? 7 : 3 + index * 6;
    const end = combined ? 14 : start + 4;
    const annotationId = kind === 'linked' ? 'linked-review-note' : undefined;
    if (annotationId)
      ops.push({
        id: 'add-linked-note',
        at: Date.now(),
        target: 'annotation',
        before: null,
        after: {
          id: annotationId,
          anchor: { kind: 'range', start, end },
          text: 'Linked review note',
        },
      });
    const comment = createCanvasComment({
      id,
      start,
      end,
      position: { x: 0.52, y: 0.45 },
      ...(annotationId ? { annotationId } : {}),
    });
    ops.push({
      id: 'add-' + id,
      at: Date.now(),
      target: 'canvasComment',
      before: null,
      after: {
        ...comment,
        attachment: kind === 'viewport' ? 'viewport' : 'content',
        renderToVideo: kind !== 'editor-only',
        text: annotationId ? '' : 'Review ' + kind,
        style: { ...comment.style, fontSize: 24 },
      },
    });
  }
  return ops;
}

const cursorEasings: readonly CursorMotionPointEasing[] = ['linear', 'smooth', 'hold'];
const cursorGestureEvents = [
  {
    id: 'performance-cursor-pointer',
    time: 7,
    duration: 0,
    data: { targetKind: 'button', targetSource: 'html' },
  },
  {
    id: 'performance-cursor-text',
    time: 15,
    duration: 0,
    data: { targetTag: 'input', targetType: 'text' },
  },
  {
    id: 'performance-cursor-grab',
    time: 23,
    duration: 0.6,
    data: {
      completion: 'released',
      downTime: 23,
      upTime: 23.6,
      recordingUpX: 0.7,
      recordingUpY: 0.5,
      gestureType: 'drag',
    },
  },
] satisfies Array<Pick<RecordingActionEvent, 'id' | 'time' | 'duration' | 'data'>>;

export function performanceCursorState(recipe: Recipe) {
  const cursor = performanceScenario(recipe).cursor;
  if (!cursor) return null;
  const cursorAppearance = {
    ...createDefaultQuickEditCursorAppearance(true),
    mode: cursor.mode,
    shape: cursor.shape ?? 'arrow',
    size: 96,
    color: '#ffcb21',
    outline: '#192540',
  } satisfies QuickEditCursorAppearance;
  const paths: {
    name: string;
    easing: CursorMotionPointEasing;
    inherit?: QuickEditCursorMotion['inherit'];
  }[] =
    cursor.authored === 'inheritance'
      ? [
          { name: 'inherit-appearance', easing: 'linear', inherit: { appearance: true } },
          { name: 'inherit-path', easing: 'linear', inherit: { path: true } },
          {
            name: 'inherit-appearance-and-path',
            easing: 'linear',
            inherit: { appearance: true, path: true },
          },
        ]
      : cursor.authored === 'easing'
        ? cursorEasings.map((easing) => ({ name: easing, easing }))
        : [];
  const cursorMotions: QuickEditCursorMotion[] = paths.map(({ name, easing, inherit }, index) => {
    const start = 4 + 8 * index;
    return {
      id: 'authored-cursor-' + name,
      start,
      end: start + 4,
      timeDomain: 'result',
      enabled: true,
      shape: 'crosshair',
      size: cursorAppearance.size,
      color: '#3af3f1',
      outline: cursorAppearance.outline,
      shadow: false,
      easing: 'linear',
      points: [
        { id: 'start', at: 0, x: 0.24, y: 0.25, easing },
        { id: 'middle', at: 0.6, x: 0.69, y: 0.35, easing },
        { id: 'end', at: 1, x: 0.76, y: 0.71 },
      ],
      ...(inherit ? { inherit } : {}),
    };
  });
  return {
    cursorAppearance,
    cursorMotions,
    cursorMotionEnabled: cursor.enabled !== false,
    ...(cursor.mode === 'dynamic'
      ? {
          clickAnimations: cursorGestureEvents
            .map((event) => ({
              ...REVIEW_CLICK_DEFAULT,
              id: event.id,
              effect: 'off' as const,
            }))
            .sort((left, right) => left.id.localeCompare(right.id)),
        }
      : {}),
  };
}

function recordedPerformancePoint(time: number) {
  return { x: 0.5 + 0.25 * Math.sin(time), y: 0.5 + 0.2 * Math.cos(time) };
}

function performanceCursorTrack(bounds: { width: number; height: number }) {
  return {
    captureMode: 'separate' as const,
    skin: normalizeVideoProjectCursorSkin(undefined),
    samples: Array.from({ length: 401 }, (_, index) => {
      const time = index / 10;
      const recordingPoint = recordedPerformancePoint(time);
      return {
        id: `cursor-${index}`,
        time,
        recordingPoint,
        x: recordingPoint.x * bounds.width,
        y: recordingPoint.y * bounds.height,
        captureSegment: 0,
        observation: 'observed' as const,
        visible: true,
      };
    }),
  };
}

function recordedPerformanceFeedback(
  kind: NonNullable<PerformanceScenario['recordedFeedback']>,
  bounds: { width: number; height: number }
) {
  const actionEvents: RecordingActionEvent[] = [];
  const keyAnimations: ReviewKeyAnimation[] = [];
  let clickAnimations: ReviewClickAnimation[] = [];
  if (kind === 'lens') {
    const variants = [
      ['circle', 'flat'],
      ['circle', 'optical'],
      ['rounded', 'flat'],
      ['rounded', 'optical'],
    ] as const;
    for (const [index, [lensShape, lensOptics]] of variants.entries()) {
      const id = `performance-lens-${lensShape}-${lensOptics}`;
      const time = 4 + 7 * index;
      const recordingPoint = recordedPerformancePoint(time);
      actionEvents.push({
        id,
        time,
        duration: 0,
        kind: 'CLICK',
        recordingPoint,
        label: '',
        preset: 'NONE',
        point: { x: recordingPoint.x * bounds.width, y: recordingPoint.y * bounds.height },
        data: {},
      });
      clickAnimations = patchReviewClicks(clickAnimations, [id], {
        effect: 'magnify',
        lensShape,
        lensOptics,
        magnification: 2.2,
        radius: 112,
        before: 0.3,
        after: 0.75,
        offset: 0.1,
        x: 0.045,
        y: -0.035,
      });
    }
  } else if (kind === 'keyboard') {
    const positions = [
      'bottom-left',
      'bottom-center',
      'bottom-right',
      'top-left',
      'top-center',
      'top-right',
    ] as const satisfies readonly VideoActionKeyStyle['position'][];
    const entrances = ['none', 'fade', 'slide'] as const;
    const keyCases = positions.map((position, index) => ({
      id: `performance-key-${position}`,
      time: 3 + index * 4,
      duration: 0.11,
      combo: index === 1 ? 'Ctrl+Shift+S' : 'Enter',
      position,
      entrance: entrances[index % entrances.length]!,
      repeats: [] as number[],
    }));
    keyCases.push({
      id: 'performance-key-hold',
      time: 27,
      duration: 1.2,
      combo: 'ArrowDown',
      position: 'top-center',
      entrance: 'slide',
      repeats: [27.4, 27.65, 27.9, 28.15],
    });
    for (const { id, time, duration, combo, position, entrance, repeats } of keyCases) {
      actionEvents.push({
        id,
        time,
        duration,
        kind: 'KEY',
        point: null,
        label: combo,
        preset: 'NONE',
        data: {
          combo,
          keyboardAttackId: id + '-attack',
          keyboardOnsetTime: time,
          downTime: time,
          upTime: time + duration,
          pressDuration: duration,
          repeatCount: repeats.length,
        },
        ...(repeats.length
          ? { keyboardRepeats: [encodeRecordingKeyboardRhythm(id + '-repeats', repeats)] }
          : {}),
      });
      keyAnimations.push({
        ...REVIEW_KEY_DEFAULT,
        id,
        enabled: true,
        after: repeats.length ? 1.5 : 0.85,
        style: { ...REVIEW_KEY_DEFAULT.style, position, entrance },
      });
    }
  } else {
    const variants =
      kind === 'gesture'
        ? (['halo', 'path', 'area'] as const).map((gestureAppearance, index) => ({
            name: gestureAppearance,
            gestureAppearance,
            time: 5 + index * 8,
            duration: 1.2,
            effect: 'ripple' as const,
          }))
        : (['off', 'ripple', 'press', 'glow'] as const).map((effect, index) => ({
            name: effect,
            gestureAppearance: undefined,
            time: 3 + index * 7,
            duration: 0.1,
            effect,
          }));
    for (const { name, time, duration, gestureAppearance } of variants) {
      const id = 'performance-mouse-' + name;
      const recordingPoint = recordedPerformancePoint(time);
      const up = gestureAppearance ? recordedPerformancePoint(time + duration) : recordingPoint;
      const point = { x: recordingPoint.x * bounds.width, y: recordingPoint.y * bounds.height };
      const upX = up.x * bounds.width,
        upY = up.y * bounds.height;
      actionEvents.push({
        id,
        time,
        duration,
        kind: 'CLICK',
        point,
        recordingPoint,
        label: '',
        preset: 'NONE',
        data: {
          gestureId: id + '-gesture',
          gestureType: gestureAppearance ? 'drag' : 'click',
          button: 0,
          completion: 'released',
          downTime: time,
          upTime: time + duration,
          pressDuration: duration,
          downX: point.x,
          downY: point.y,
          upX,
          upY,
          recordingUpX: up.x,
          recordingUpY: up.y,
          maxExcursionCssPx: Math.hypot(upX - point.x, upY - point.y),
        },
      });
    }
    const cursorTrack = kind === 'gesture' ? performanceCursorTrack(bounds) : null;
    const { markers } = projectReviewTelemetry({ actionEvents, signals: [], cursorTrack }, 30);
    for (const { name, gestureAppearance, effect } of variants) {
      clickAnimations = patchReviewClicks(
        clickAnimations,
        ['performance-mouse-' + name],
        {
          effect,
          ...(gestureAppearance ? { gestureAppearance } : {}),
          color: '#ffcb21',
          radius: 112,
          stroke: 8,
          after: 0.75,
        },
        markers
      );
    }
  }
  return {
    actionEvents,
    clickAnimations,
    keyAnimations: keyAnimations.sort((a, b) => a.id.localeCompare(b.id)),
  };
}

export function performanceFeedback(recipe: Recipe, bounds: { width: number; height: number }) {
  const scenario = performanceScenario(recipe);
  if (scenario.recordedFeedback)
    return recordedPerformanceFeedback(scenario.recordedFeedback, bounds);
  if (!scenario.feedback) return null;
  const lensScene = recipe === 'zoom-cursor-click-lens' || recipe === 'zoom-area-lens-ripple';
  const actionCount = recipe === 'everyday-screencast' ? 14 : 19;
  const clicks = Array.from({ length: lensScene ? 1 : actionCount }, (_, index) => ({
    id: `performance-click-${index}`,
    time: lensScene ? 8 : 1 + index * 2,
    recordingPoint: { x: 0.2 + (index % 4) * 0.15, y: 0.3 + (index % 3) * 0.1 },
  }));
  const keys = Array.from({ length: lensScene ? 0 : actionCount }, (_, index) => ({
    id: `performance-key-${index}`,
    time: 1.3 + index * 2,
  }));
  return {
    actionEvents: [
      ...clicks.map((click) => ({
        ...click,
        kind: 'CLICK',
        duration: 0,
        point: {
          x: click.recordingPoint.x * bounds.width,
          y: click.recordingPoint.y * bounds.height,
        },
        label: '',
        data: {},
        preset: 'NONE',
      })),
      ...keys.map((key) => ({
        ...key,
        kind: 'KEY',
        duration: 0,
        point: null,
        label: 'Ctrl+Shift+S',
        data: {},
        preset: 'NONE',
      })),
    ].sort((left, right) => left.time - right.time),
    clickAnimations: clicks.map(({ id }) => ({
      ...REVIEW_CLICK_DEFAULT,
      id,
      effect: recipe === 'zoom-cursor-click-lens' ? ('magnify' as const) : ('ripple' as const),
      ...(recipe === 'zoom-cursor-click-lens'
        ? { magnification: 2.2, lensOptics: 'optical' as const }
        : {}),
      before: lensScene ? 0.1 : REVIEW_CLICK_DEFAULT.before,
      after: lensScene ? 0.8 : 1.2,
    })),
    keyAnimations: keys.map(({ id }) => ({
      ...REVIEW_KEY_DEFAULT,
      id,
      enabled: true,
      style:
        recipe === 'everyday-screencast'
          ? { ...REVIEW_KEY_DEFAULT.style, position: 'top-left' as const }
          : REVIEW_KEY_DEFAULT.style,
    })),
  };
}

function recordedFeedbackWindows(
  kind: NonNullable<PerformanceScenario['recordedFeedback']>,
  content: QuickEditAdvancedContent,
  segments: ReturnType<typeof buildReviewTimeMap>,
  source: { width: number; height: number; duration: number }
): PreviewEffectWindow[] {
  const expected = recordedPerformanceFeedback(kind, source);
  const clicks = content.clickAnimations ?? [];
  const keys = content.keyAnimations ?? [];
  if (
    !isDeepStrictEqual(clicks, expected.clickAnimations) ||
    !isDeepStrictEqual(keys, expected.keyAnimations)
  )
    throw new Error('The saved Gallery project lost its recorded feedback settings: ' + kind);
  const cursorTrack = kind === 'gesture' ? performanceCursorTrack(source) : null;
  const { markers } = projectReviewTelemetry(
    { actionEvents: expected.actionEvents, signals: [], cursorTrack },
    source.duration
  );
  const mouse = scheduleReviewClicks(markers, clicks, segments);
  const keyboard = scheduleReviewKeys(markers, keys, segments);
  return expected.actionEvents.flatMap((event) => {
    const time = sourceToReviewResult(event.time, segments);
    if (time === null)
      throw new Error('The feedback event is outside the saved montage: ' + event.id);
    const click = mouse.find((cue) => cue.id === event.id);
    const key = keys.find((style) => style.id === event.id);
    const cue = key ? keyboard.find((cue) => cue.settings === key) : click;
    if (clicks.some((style) => style.id === event.id && style.effect === 'off')) {
      if (cue) throw new Error('An off mouse effect scheduled visible feedback: ' + event.id);
      return [{ name: event.id + '-off', start: time - 0.25, end: time + 0.25 }];
    }
    if (!cue || (kind === 'gesture' && (!click?.gesture || click.gesture.path.length < 3)))
      throw new Error('Recorded feedback has no visible interval or verified path: ' + event.id);
    const middle = (cue.start + cue.end) / 2;
    return [
      { name: event.id + '-entry', start: cue.start - 0.2, end: cue.start + 0.3 },
      { name: event.id + '-middle', start: middle - 0.25, end: middle + 0.25 },
      { name: event.id + '-exit', start: cue.end - 0.3, end: cue.end + 0.2 },
      ...(kind === 'lens' && click
        ? [{ name: event.id + '-peak', start: click.anchor - 0.25, end: click.anchor + 0.25 }]
        : []),
    ];
  });
}

/** Sample the timings admitted by history replay, in the same result clock as exported overlays. */
export function performanceEffectWindows(
  recipe: Recipe,
  content: QuickEditAdvancedContent,
  edits: readonly ReviewEdit[],
  source: { width: number; height: number; duration: number; fps: number },
  comments: readonly CanvasComment[] = []
): PreviewEffectWindow[] {
  const segments = buildReviewTimeMap(source.duration, edits);
  const windows: PreviewEffectWindow[] = [];
  const around = (name: string, start: number, end = start) => {
    windows.push({ name, start: Math.max(0, start - 0.25), end: end + 0.25 });
  };
  const explicitCuts = recipe === 'source-cut-only' || recipe === 'source-short-between-cuts';
  const trim = recipe === 'source-trim-head' || recipe === 'source-trim-tail';
  if (trim) {
    if (!isDeepStrictEqual(edits, performanceEdits(recipe, source.fps, source.duration)))
      throw new Error('The saved Gallery project lost its source trim.');
    const kept = segments.filter((segment) => segment.kind === 'keep');
    if (
      kept.length !== 1 ||
      kept[0]?.sourceStart !== (recipe === 'source-trim-head' ? 2 : 0) ||
      kept[0].sourceEnd !== (recipe === 'source-trim-tail' ? 31 : source.duration)
    )
      throw new Error('The saved Gallery project lost its retained source interval.');
    around(recipe + '-start', 0.55);
    around(recipe + '-middle', 14);
    around(recipe + '-before-end', 29.45);
  }
  if (explicitCuts) {
    const authored = performanceEdits(recipe, source.fps);
    if (!isDeepStrictEqual(edits, authored))
      throw new Error('The saved Gallery project lost its source cuts.');
    for (const edit of authored) {
      const incoming = segments.find((segment) => segment.sourceStart === edit.end);
      if (!incoming) throw new Error('The Gallery source cut lost its retained incoming segment.');
      const seam = incoming.resultStart;
      around(edit.id + '-before', seam - 1 / source.fps);
      around(edit.id + '-seam', seam);
      around(edit.id + '-after', seam + 1 / source.fps);
    }
    if (recipe === 'source-short-between-cuts') {
      const kept = segments.find(
        (segment) => segment.sourceStart === 10 && segment.sourceEnd === 10 + 3 / source.fps
      );
      if (!kept) throw new Error('The Gallery montage lost the three source frames between cuts.');
      around('short-retained-source-flash', kept.resultStart + 1 / source.fps);
    }
  }
  const cursor = performanceCursorState(recipe);
  if (cursor) {
    if (
      !isDeepStrictEqual(content.cursorAppearance, cursor.cursorAppearance) ||
      !isDeepStrictEqual(content.cursorMotions ?? [], cursor.cursorMotions) ||
      (content.cursorMotionEnabled !== false) !== cursor.cursorMotionEnabled ||
      (cursor.clickAnimations &&
        !isDeepStrictEqual(content.clickAnimations, cursor.clickAnimations))
    )
      throw new Error('The saved Gallery project lost its cursor controls: ' + recipe);
    for (const [index, time] of [2, 15, 27].entries()) around(recipe + '-source-' + index, time);
    for (const motion of cursor.cursorMotions) {
      around(motion.id + '-entry', motion.start);
      const phase = motion.inherit?.path ? 0.5 : motion.points[1]!.at;
      around(
        motion.id + (motion.inherit?.path ? '-middle' : '-change'),
        motion.start + (motion.end - motion.start) * phase
      );
      around(motion.id + '-exit', motion.end);
    }
    if (cursor.cursorAppearance.mode === 'dynamic')
      for (const event of cursorGestureEvents) {
        if (event.duration === 0) {
          around(event.id, event.time);
          continue;
        }
        around(event.id, event.time, event.time + event.duration);
        around(event.id + '-entry', event.time);
        around(event.id + '-middle', event.time + event.duration / 2);
        around(event.id + '-exit', event.time + event.duration);
      }
    if (
      performanceScenario(recipe).cursor?.follow &&
      (!content.zoom.enabled ||
        !content.zoom.regions.some(
          (region) =>
            region.id === 'follow-recorded-cursor' && region.followCursor && !region.dormant
        ))
    )
      throw new Error('The saved Gallery project lost the camera following its recorded cursor.');
  }
  if (speedMontages[recipe]) {
    const clips = content.annotationEffects;
    const text =
      clips?.enabled &&
      clips.textClips?.find((clip) => clip.enabled && clip.loop.preset === 'pulse');
    for (const authored of performanceSpeedEdits(recipe, source.fps)) {
      const saved = edits.find((edit) => edit.id === authored.id);
      const segment = segments.find(
        (part) => part.kind === 'speed' && part.sourceStart === authored.start
      );
      if (
        saved?.kind !== 'speed' ||
        saved.rate !== authored.rate ||
        saved.end !== authored.end ||
        saved.audio !== authored.audio ||
        !segment ||
        segment.rate !== authored.rate ||
        !text ||
        text.start > segment.resultStart ||
        text.end < segment.resultEnd
      )
        throw new Error(
          'The saved Gallery montage lost an authored speed or its animated overlay: ' + authored.id
        );
      around(authored.id + '-entry', segment.resultStart);
      around(authored.id + '-middle', (segment.resultStart + segment.resultEnd) / 2);
      windows.push({
        name: authored.id + '-active',
        start: segment.resultStart,
        end: segment.resultEnd,
      });
      around(authored.id + '-exit', segment.resultEnd);
    }
  }
  if (performanceScenario(recipe).audio === 'staggered') {
    for (const lane of ['voiceover', 'music'] as const) {
      const clip = content.audio[lane][0];
      if (!clip || clip.muted) throw new Error('Missing staggered Gallery audio clip: ' + lane);
      around(lane + '-start', clip.timelineStart);
      around(lane + '-end', clip.timelineStart + clip.duration);
      if (recipe === 'sound-staggered-fades') {
        around(lane + '-fade-in', clip.timelineStart, clip.timelineStart + clip.fadeIn);
        around(
          lane + '-fade-out',
          clip.timelineStart + clip.duration - clip.fadeOut,
          clip.timelineStart + clip.duration
        );
      }
    }
    windows.push({ name: 'voice-music-original-overlap', start: 4, end: 22 });
  }
  if (performanceScenario(recipe).crop || performanceScenario(recipe).watermark) {
    for (const [index, time] of [2, 15, 27].entries())
      around(recipe + '-canvas-' + index, time, time + 1);
  }
  const backgroundScenario = performanceScenario(recipe);
  if (backgroundScenario.backgroundOnly) {
    const expected = backgroundScenario.backgroundImageFit
      ? 'image'
      : backgroundScenario.gradient
        ? 'gradient'
        : 'solid';
    const background = content.background;
    if (
      !background.enabled ||
      background.type !== expected ||
      !background.layout.padding ||
      (background.type === 'gradient' &&
        background.gradient.type !== backgroundScenario.gradient) ||
      (background.type === 'image' &&
        (!background.assetId || background.imageFit !== backgroundScenario.backgroundImageFit))
    )
      throw new Error('The saved Gallery project lost its requested background: ' + recipe);
    for (const [index, time] of [2, 15, 27].entries())
      around(recipe + '-backdrop-' + index, time, time + 1);
  }
  for (const comment of comments) {
    if (comment.start === undefined || comment.end === undefined) continue;
    const start = sourceToReviewResult(comment.start, segments),
      end = sourceToReviewResult(comment.end, segments);
    if (start === null || end === null || end <= start) continue;
    around(comment.id + '-entry', start);
    around(comment.id + '-middle', (start + end) / 2);
    around(comment.id + '-exit', end);
  }
  if (recipe === 'crop-watermark-comment') {
    const comment = comments.find(
      (c) => c.renderToVideo && c.visible && c.attachment === 'viewport'
    );
    const title = content.annotationEffects?.instances.find(
      (c) => c.enabled && c.attachment === 'content'
    );
    const zoom = content.zoom.regions.find((r) => !r.dormant && r.id === 'crop-zoom');
    if (
      !comment ||
      !title ||
      !zoom ||
      !content.canvas?.crop ||
      !content.background.enabled ||
      !content.background.layout?.cornerRadius ||
      content.watermark?.mode !== 'text'
    )
      throw new Error('Missing persisted component of the cropped Gallery composition');
    const start = Math.max(comment.start!, title.start, zoom.start);
    const end = Math.min(comment.end!, title.end, zoom.end);
    if (start !== 7 || end !== 12)
      throw new Error('The saved Gallery layers do not overlap at the authored times');
    windows.push({ name: 'crop-watermark-comment-overlap', start, end });
  }
  if (recipe === 'zoom-border-title-phases') {
    const border = content.zoom.regions.find(
      (region) => !region.dormant && region.id === 'border-0' && region.border?.loop
    );
    const title =
      content.annotationEffects?.enabled &&
      content.annotationEffects.instances.find((clip) => clip.enabled);
    for (const id of ['first-zoom', 'second-zoom']) {
      const zoom = content.zoom.regions.find((region) => !region.dormant && region.id === id);
      if (
        !content.zoom.enabled ||
        !zoom ||
        !border ||
        !title ||
        Math.max(border.start, title.start) > zoom.start ||
        Math.min(border.end, title.end) < zoom.end
      )
        throw new Error('Both saved Gallery zooms must overlap the running border and Title.');
      windows.push({ name: id + '-border-title-overlap', start: zoom.start, end: zoom.end });
    }
  }
  for (const style of content.sourceStyles ?? []) {
    around(style.id + '-entry', style.start);
    around(style.id + '-middle', (style.start + style.end) / 2);
    around(style.id + '-exit', style.end);
    windows.push({ name: style.id + '-active', start: style.start, end: style.end });
  }
  for (const segment of segments) {
    if (segment.kind === 'keep') continue;
    if (segment.kind === 'cut' && (explicitCuts || trim)) continue;
    if (segment.kind === 'speed' && speedMontages[recipe]) continue;
    around(segment.kind + '-entry', segment.resultStart);
    if (segment.resultEnd > segment.resultStart) {
      around(segment.kind + '-active', segment.resultStart, segment.resultEnd);
      around(segment.kind + '-exit', segment.resultEnd);
    }
  }
  for (const edit of edits) {
    if (edit.kind !== 'cut') continue;
    const seam = segments.find(
      (segment) => segment.kind === 'cut' && segment.sourceStart === edit.start
    )?.resultStart;
    if (seam == null) continue;
    if (!edit.transition) {
      if (recipe === 'join-builtins' && edit.id === 'join-hard') around(edit.id, seam);
      continue;
    }
    const transitionStart = seam - edit.transition.before;
    const transitionEnd = seam + edit.transition.after;
    around(edit.id + '-transition-entry', transitionStart);
    around(edit.id + '-transition-middle', (transitionStart + transitionEnd) / 2);
    around(edit.id + '-transition-exit', transitionEnd);
    if (recipe === 'gl-single-block-cover')
      around(edit.id + '-full-cover', transitionStart + (transitionEnd - transitionStart) * 0.425);
    if (recipe === 'gl-shatter-title') {
      const spans = (content.annotationEffects?.instances ?? [])
        .filter((clip) => clip.enabled)
        .flatMap((clip) => projectReviewAnnotationEffect(clip, segments).slices);
      let coveredThrough = transitionStart;
      for (const slice of spans) {
        if (slice.start <= coveredThrough + 0.000001)
          coveredThrough = Math.max(coveredThrough, slice.end);
      }
      if (coveredThrough < transitionEnd)
        throw new Error('The saved Title must cover the entire Shatter transition.');
      windows.push({ name: 'shatter-title-overlap', start: transitionStart, end: transitionEnd });
    }
  }
  if (recipe === 'join-builtins') {
    for (const authored of builtinJoins) {
      const edit = edits.find((entry) => entry.id === authored.id);
      if (
        edit?.kind !== 'cut' ||
        edit.transition?.type !== authored.transition?.type ||
        edit.transition?.before !== authored.transition?.before ||
        edit.transition?.after !== authored.transition?.after ||
        edit.transition?.color !== authored.transition?.color
      )
        throw new Error('The Gallery project lost the authored join: ' + authored.id);
    }
  }
  if (recipe === 'join-eased-gl') {
    const edit = edits.find((entry) => entry.id === 'gl-Accordion');
    if (
      edit?.kind !== 'cut' ||
      edit.transition?.type !== 'gl' ||
      edit.transition.selection.name !== 'Accordion' ||
      edit.transition.easing !== 'EASE_IN_OUT' ||
      edit.transition.before !== 1.1 ||
      edit.transition.after !== 0.7
    )
      throw new Error('The Gallery project lost asymmetric GL easing.');
  }
  if (recipe === 'gl-bloom-dissolve-wide') {
    const edit = edits.find((entry) => entry.id === 'gl-BloomDissolve');
    if (
      edit?.kind !== 'cut' ||
      edit.transition?.type !== 'gl' ||
      edit.transition.selection.name !== 'BloomDissolve' ||
      edit.transition.before !== 0.6 ||
      edit.transition.after !== 0.6 ||
      edit.transition.selection.values.spread !== wideBloomDissolve.spread ||
      edit.transition.selection.values.intensity !== wideBloomDissolve.intensity ||
      !windows.some((window) => window.name === 'gl-BloomDissolve-transition-middle')
    )
      throw new Error('The Gallery project lost the wide BloomDissolve controls or transition.');
  }
  if (recipe === 'webcam-text-captions') {
    const camera = content.webcam;
    const opening = camera?.hiddenRanges.find((range) => range.id === 'camera-before');
    const closing = camera?.hiddenRanges.find((range) => range.id === 'camera-after');
    if (
      !camera?.enabled ||
      camera.offsetSeconds !== 0.75 ||
      opening?.start !== 0 ||
      opening.end !== 2 ||
      closing?.start !== 25 ||
      closing.end !== 39
    )
      throw new Error('The saved Gallery project lost the camera visibility intervals or offset.');
    around('camera-entry', opening.end);
    windows.push({ name: 'camera-active', start: opening.end, end: closing.start });
    around('camera-exit', closing.start);
    around('camera-text-caption-one', 9, 11);
    around('camera-text-caption-two', 11, 13);
  }
  const { cameraHold, cameraJoin } = performanceScenario(recipe);
  if (cameraHold) {
    const camera = content.webcam;
    const incoming = segments.find(
      (segment) => segment.kind === 'keep' && segment.sourceStart === 8
    );
    const hold = segments.find((segment) => segment.kind === 'freeze');
    if (
      !camera ||
      !isDeepStrictEqual(camera, performanceWebcam(recipe, camera)) ||
      !isDeepStrictEqual(edits, performanceEdits(recipe, source.fps)) ||
      incoming?.resultStart !== 6 ||
      hold?.resultStart !== 11 ||
      hold.resultEnd !== 12.5 ||
      hold.frameTime !== 13
    )
      throw new Error('The saved Gallery project lost the result-clock camera montage.');
    const projected = projectReviewWebcam(camera, buildReviewCameraTimeMap(source.duration, edits));
    if (!projected || quickEditWebcamFrameAt(projected, 8, source.duration, 6)?.time !== 7.25)
      throw new Error('The saved Gallery project lost the camera sample at the source cut.');
    for (const [index, time] of cameraHoldControlTimes.entries()) {
      const sample = quickEditWebcamFrameAt(projected, hold.frameTime, source.duration, time);
      const expected =
        hold.frameTime - 0.75 + (cameraHold === 'moving' ? time - hold.resultStart : 0);
      if (!sample || Math.abs(sample.time - expected) > 0.000001)
        throw new Error('The camera clock lost its authored hold setting.');
      around('camera-hold-sample-' + (index + 1), time);
    }
    if (cameraHold === 'held') {
      const expected = performanceTextClips(recipe)[0]!;
      const lane = content.annotationEffects;
      const clip = lane?.enabled
        ? lane.textClips?.find((item) => item.id === expected.id)
        : undefined;
      if (
        !clip?.enabled ||
        clip.start !== expected.start ||
        clip.end !== expected.end ||
        !isDeepStrictEqual(clip.transform, expected.transform) ||
        !isDeepStrictEqual(clip.loop, expected.loop)
      )
        throw new Error('The saved Gallery project lost the text animation during the hold.');
      if (cameraJoin) {
        const join = edits.find((edit) => edit.kind === 'cut' && edit.id === 'camera-text-join');
        const seam = segments.find(
          (segment) => segment.kind === 'cut' && segment.sourceStart === join?.start
        )?.resultStart;
        if (join?.kind !== 'cut' || join.transition?.type !== cameraJoin || seam === undefined)
          throw new Error('The saved Gallery project lost the camera and text transition.');
        if (cameraJoin === 'gl') {
          const plan = planReviewCutTransitions(source.duration, edits).find(
            (candidate) => candidate.seam === seam
          );
          if (
            plan?.type !== 'gl' ||
            plan.scope === 'video' ||
            plan.sourceSplit !== undefined ||
            plan.before <= 0 ||
            plan.after <= 0
          )
            throw new Error('The saved GL join lost one physical composition side.');
        }
        for (const time of [seam - join.transition.before, seam, seam + join.transition.after]) {
          const segment = reviewSegmentAtResult(segments, time);
          if (
            clip.start >= time ||
            clip.end <= time ||
            !segment ||
            !quickEditWebcamFrameAt(
              projected,
              reviewSegmentSourceTime(segment, time),
              source.duration,
              time
            )
          )
            throw new Error('The authored transition lost its overlapping camera or text.');
        }
      }
    }
    around('camera-entry', 2);
    around('camera-cut-before', 6 - 1 / source.fps);
    around('camera-cut-seam', 6);
    around('camera-cut-after', 6 + 1 / source.fps);
    around('camera-hold-entry', hold.resultStart);
    around('camera-hold-exit', hold.resultEnd);
    around('camera-exit', 25);
  }
  if (performanceScenario(recipe).cameraVariant) {
    const camera = content.webcam;
    if (!camera || !isDeepStrictEqual(camera, performanceWebcam(recipe, camera)))
      throw new Error('The saved Gallery project lost its camera variant: ' + recipe);
    const customRange = performanceScenario(recipe).cameraVisibleRange;
    const range = customRange ?? { start: 2, end: 25 };
    around('camera-entry', range.start);
    around('camera-exit', range.end);
    if (!camera.positions.length) {
      const midpoint = customRange ? (range.start + range.end) / 2 : 12;
      around('camera-appearance', midpoint - 1, midpoint + 1);
    }
    for (const [index, position] of camera.positions.entries()) {
      const { time, transition } = position;
      const end = time + transition.duration;
      around(`${position.id}-entry`, time);
      if (transition.duration > 0) {
        around(`${position.id}-middle`, (time + end) / 2);
        around(`${position.id}-exit`, end);
      }
      const next = camera.positions[index + 1]?.time ?? range.end;
      windows.push({ name: `${position.id}-held`, start: end + 0.25, end: next - 0.25 });
    }
  }
  const focus = projectReviewFocus(content.zoom.regions, segments);
  if (performanceScenario(recipe).borderVariants || recipe === 'spotlight-variants') {
    for (const authored of sceneRegions(recipe)) {
      const saved = focus.find((region) => region.id === authored.id && !region.dormant);
      if (
        !content.zoom.enabled ||
        !saved ||
        saved.start !== authored.start ||
        saved.end !== authored.end ||
        !isDeepStrictEqual(saved.enter, authored.enter) ||
        !isDeepStrictEqual(saved.exit, authored.exit) ||
        !isDeepStrictEqual(saved.border, authored.border) ||
        !isDeepStrictEqual(saved.spotlight, authored.spotlight)
      )
        throw new Error(
          'The saved Gallery project lost an authored border or mask: ' + authored.id
        );
    }
    if (recipe === 'spotlight-variants') {
      const dim = focus.find((region) => region.id === 'spotlight-overlap-dim')!;
      const blur = focus.find((region) => region.id === 'spotlight-overlap-blur')!;
      windows.push({
        name: 'spotlight-overlap',
        start: Math.max(dim.start, blur.start),
        end: Math.min(dim.end, blur.end),
      });
    }
  }
  if (recipe === 'area-lens-variants') {
    for (const [index, { shape, optics }] of areaLensVariants.entries()) {
      const id = `area-lens-${shape}-${optics}`;
      const saved = focus.find((region) => region.id === id && !region.dormant);
      const lens = saved?.spotlight;
      if (
        !content.zoom.enabled ||
        lens?.effect !== 'magnify' ||
        lens.lensShape !== shape ||
        lens.lensOptics !== optics ||
        lens.magnification !== 2.4 ||
        lens.lensEdgeWidth !== 10 ||
        saved?.start !== 3 + index * 6 ||
        saved.end !== 7 + index * 6
      )
        throw new Error('The saved Gallery project lost a planned area lens: ' + id);
    }
  }
  for (const region of focus) {
    if (region.dormant) continue;
    around(region.id + '-entry', region.start, region.start + region.enter.duration);
    around(region.id + '-middle', (region.start + region.end) / 2);
    around(region.id + '-exit', region.end - region.exit.duration, region.end);
  }
  const clips = content.annotationEffects;
  const expectedStack = performanceSourceFilterStack(recipe);
  if (expectedStack) {
    const scenario = performanceScenario(recipe);
    if (
      !isDeepStrictEqual(content.sourceFilters, expectedStack) ||
      content.sourceStyles?.length ||
      !content.zoom.enabled ||
      !clips?.enabled
    )
      throw new Error('The saved Gallery project lost its simultaneous main-video filter stack.');
    const authoredRegions = sceneRegions(recipe);
    const regions = authoredRegions.map((region) => {
      const saved = focus.find((item) => item.id === region.id && !item.dormant);
      if (
        !saved ||
        saved.start !== region.start ||
        saved.end !== region.end ||
        !isDeepStrictEqual(saved.transform, region.transform) ||
        !isDeepStrictEqual(saved.perspective, region.perspective) ||
        !isDeepStrictEqual(saved.depthOfField, region.depthOfField) ||
        !isDeepStrictEqual(saved.motionBlur, region.motionBlur) ||
        !isDeepStrictEqual(saved.border, region.border) ||
        !isDeepStrictEqual(saved.enter, region.enter) ||
        !isDeepStrictEqual(saved.exit, region.exit)
      )
        throw new Error('Missing or changed dense workload region: ' + region.id);
      return saved;
    });
    const borders = regions.filter((region) => region.border);
    const cameras = regions.filter((region) => !region.border);
    const annotations = clips.instances.filter((clip) => clip.enabled);
    if (
      annotations.length !== scenario.annotations ||
      borders.length !== scenario.borders ||
      annotations.some(
        (clip, index) =>
          clip.id !== `performance-annotation-${index}` ||
          clip.start !== scenario.annotationRange?.start ||
          clip.end !== scenario.annotationRange?.end
      )
    )
      throw new Error('The saved Gallery project lost a simultaneous border or annotation.');
    const projectedCamera = projectReviewWebcam(content.webcam, segments);
    for (const region of cameras) {
      const { start, end } = region;
      if (
        borders.some((border) => border.start > start || border.end < end) ||
        annotations.some(
          (clip) =>
            !projectReviewAnnotationEffect(clip, segments).slices.some(
              (slice) => slice.start <= start && slice.end >= end
            )
        )
      )
        throw new Error('The dense workload layers fail to overlap: ' + region.id);
      if (
        scenario.camera &&
        (!projectedCamera ||
          [start + 0.05, (start + end) / 2, end - 0.05].some(
            (time) => !quickEditWebcamFrameAt(projectedCamera, time, source.duration, time)
          ))
      )
        throw new Error('The dense 3D workload lost the overlapping webcam.');
      const prefix = 'dense-all-layers-' + region.id;
      const middle = (start + end) / 2;
      windows.push(
        { name: prefix + '-motion-in', start: start + 0.05, end: start + 0.55 },
        { name: prefix + '-middle', start: middle - 0.25, end: middle + 0.25 },
        { name: prefix + '-motion-out', start: end - 0.55, end: end - 0.05 },
        { name: prefix + '-active', start, end }
      );
    }
  }
  if (recipe === 'static-text-attachment-order') {
    const expected = performanceTextClips(recipe);
    if (
      !clips?.enabled ||
      clips.textClips?.length !== expected.length ||
      !content.zoom.enabled ||
      !focus.some(
        (region) =>
          region.id === 'text-attachment-zoom' &&
          !region.dormant &&
          region.start === 6 &&
          region.end === 14
      )
    )
      throw new Error('The saved Gallery project lost the static text or its zoom.');
    for (const authored of expected) {
      const clip = clips.textClips.find((item) => item.id === authored.id);
      if (
        !clip?.enabled ||
        clip.start !== authored.start ||
        clip.end !== authored.end ||
        clip.order !== authored.order ||
        clip.attachment !== authored.attachment ||
        clip.text !== authored.text ||
        !isDeepStrictEqual(clip.transform, authored.transform) ||
        !isDeepStrictEqual(clip.appearance, authored.appearance) ||
        clip.entrance.preset !== 'none' ||
        clip.loop.preset !== 'none' ||
        clip.exit.preset !== 'none'
      )
        throw new Error('The saved Gallery project changed a static text clip: ' + authored.id);
    }
    for (const [phase, time] of Object.entries(staticTextControls.times))
      around('static-text-proof-' + phase, time);
  }
  if (recipe === 'text-templates' || performanceScenario(recipe).textAnimation) {
    for (const expected of performanceTextClips(recipe)) {
      const clip = clips?.enabled
        ? clips.textClips?.find((item) => item.id === expected.id)
        : undefined;
      if (
        !clip?.enabled ||
        clip.start < 0.25 ||
        clip.end + 0.25 >= 30 ||
        clip.attachment !== expected.attachment ||
        Math.abs(clip.start - expected.start) > 0.000001 ||
        Math.abs(clip.end - expected.end) > 0.000001 ||
        JSON.stringify(captureReviewTextTemplate(clip)) !==
          JSON.stringify(captureReviewTextTemplate(expected))
      )
        throw new Error('The saved Gallery clip lost its visible text settings: ' + expected.id);
      const activeStart =
        clip.start + (clip.entrance.preset === 'none' ? 0 : clip.entrance.duration);
      const activeEnd = clip.end - (clip.exit.preset === 'none' ? 0 : clip.exit.duration);
      const active = activeEnd - activeStart;
      around(clip.id + '-entry', clip.start, activeStart);
      around(clip.id + '-first-phase', activeStart + active / 3);
      around(clip.id + '-second-phase', activeStart + (2 * active) / 3);
      around(clip.id + '-exit', activeEnd, clip.end);
    }
  } else if (clips?.enabled) {
    for (const clip of [
      ...clips.instances,
      ...(clips.textClips ?? []).map((text) => ({ ...text, timeDomain: 'result' as const })),
    ]) {
      if (!clip.enabled) continue;
      for (const [index, slice] of projectReviewAnnotationEffect(clip, segments).slices.entries()) {
        const id = index === 0 ? clip.id : `${clip.id}-slice-${index}`;
        around(id + '-entry', slice.start);
        around(id + '-middle', (slice.start + slice.end) / 2);
        around(id + '-exit', slice.end);
      }
    }
  }
  for (const caption of content.text?.fragments ?? []) {
    if (!content.captions?.enabled || !caption.showInVideo) continue;
    for (const range of projectReviewTextFragment(caption, segments).ranges)
      around(caption.id, range.start, range.end);
  }
  if (recipe === 'captions-only') {
    const expected = performanceCaptions(recipe);
    if (
      !expected.text ||
      !content.captions?.enabled ||
      content.text?.fragments.length !== expected.text.fragments.length
    )
      throw new Error('The saved Gallery project lost the standalone captions.');
    for (const phrase of expected.text.fragments) {
      const saved = content.text.fragments.find((entry) => entry.id === phrase.id);
      if (
        !saved?.showInVideo ||
        saved.text !== phrase.text ||
        saved.start !== phrase.start ||
        saved.end !== phrase.end ||
        JSON.stringify(saved.style) !== JSON.stringify(phrase.style)
      )
        throw new Error('A saved standalone caption lost its text, style or timing.');
      around(phrase.id + '-entry', phrase.start);
      around(phrase.id + '-exit', phrase.end);
    }
    around('caption-change-before', 8 - 1 / source.fps);
    around('caption-gap', 14);
  }
  const settings = new Map(
    [...(content.clickAnimations ?? []), ...(content.keyAnimations ?? [])].map(
      (style) => [style.id, style] as const
    )
  );
  const feedback = performanceScenario(recipe).recordedFeedback;
  if (feedback) windows.push(...recordedFeedbackWindows(feedback, content, segments, source));
  else
    for (const event of performanceFeedback(recipe, source)?.actionEvents ?? []) {
      const time = sourceToReviewResult(event.time, segments);
      const style = settings.get(event.id);
      if (time !== null && style)
        around(event.id, time + style.offset - style.before, time + style.offset + style.after);
    }
  if (recipe === 'mixed-cut-freeze-mask') {
    const freeze = segments.find((part) => part.kind === 'freeze');
    const border = focus.find((region) => region.id === 'border-0' && region.border?.loop);
    const dim = focus.find(
      (region) => region.id === 'mask-0' && region.spotlight?.effect === 'dim'
    );
    const zoom = focus.find((region) => region.id === 'first-zoom');
    const title = clips?.enabled && clips.instances.find((clip) => clip.enabled);
    if (!content.zoom.enabled || !dim || !zoom || !border || !freeze || !title)
      throw new Error('Missing layer in the saved Gallery freeze and mask montage.');
    const dimStart = Math.max(dim.start, zoom.start);
    const dimEnd = Math.min(dim.end, zoom.end);
    const titleSpans = projectReviewAnnotationEffect(title, segments).slices;
    const freezeStart = freeze.resultStart;
    const freezeEnd = freeze.resultEnd;
    if (
      dimEnd <= dimStart ||
      border.start >= freezeStart ||
      border.end <= freezeEnd ||
      !titleSpans.some((slice) => slice.start < freezeStart && slice.end >= freezeStart) ||
      !titleSpans.some((slice) => slice.start <= freezeStart && slice.end >= freezeEnd) ||
      !titleSpans.some((slice) => slice.start <= freezeEnd && slice.end > freezeEnd)
    )
      throw new Error('The saved Gallery montage lost an overlap with the mask or freeze.');
    windows.push({ name: 'zoom-dim-overlap', start: dimStart, end: dimEnd });
    windows.push({ name: 'freeze-running-title-border', start: freezeStart, end: freezeEnd });
  }
  if (recipe === 'everyday-screencast') {
    const caption =
      content.captions?.enabled &&
      content.text?.fragments.find((line) => line.id === 'caption-1' && line.showInVideo);
    const click = settings.get('performance-click-5');
    const key = settings.get('performance-key-5');
    const titles = (clips?.enabled ? clips.instances : []).filter((clip) => clip.enabled);
    const overlapStart = 11.3;
    const overlapEnd = 12.2;
    if (
      !caption ||
      caption.start > overlapStart ||
      caption.end < overlapEnd ||
      !click ||
      !key ||
      !('effect' in click) ||
      click.effect === 'off' ||
      !('enabled' in key) ||
      !key.enabled ||
      11 + click.offset + click.after < overlapEnd ||
      11.3 + key.offset + key.after < overlapEnd ||
      titles.length !== 2 ||
      !titles.every((clip) => clip.start <= overlapStart && clip.end >= overlapEnd)
    )
      throw new Error(
        'The saved Gallery project lost the shared caption, feedback and Title window.'
      );
    windows.push({
      name: 'caption-click-key-two-titles-overlap',
      start: overlapStart,
      end: overlapEnd,
    });
  }
  return windows;
}

export async function seedPerformanceFeedback(
  page: Page,
  recipe: Recipe,
  bounds: { width: number; height: number }
) {
  const feedback = performanceFeedback(recipe, bounds);
  const scenario = performanceScenario(recipe);
  if (!feedback && !scenario.cursor && !scenario.recordedCursor) return;
  const cursorTrack =
    scenario.recordedCursor || scenario.cursor ? performanceCursorTrack(bounds) : null;
  const dynamicEvents: RecordingActionEvent[] =
    scenario.cursor?.mode === 'dynamic'
      ? cursorGestureEvents.map((event) => ({
          ...event,
          kind: 'CLICK',
          point: { x: bounds.width * 0.5, y: bounds.height * 0.5 },
          recordingPoint: { x: 0.5, y: 0.5 },
          label: '',
          preset: 'NONE',
        }))
      : [];
  const telemetry = {
    recordingId: 'beta-v1-recording',
    captureMode: 'TAB',
    createdAt: 1,
    updatedAt: 1,
    viewport: null,
    cursorTrack,
    signals: [],
    actionEvents: feedback?.actionEvents ?? dynamicEvents,
  };
  if (!isRecordingTelemetrySnapshot(telemetry))
    throw new Error('Invalid recording telemetry in Gallery performance fixture: ' + recipe);
  await page.evaluate(async (telemetry) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('sniptale-db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = db.transaction('recording_telemetry', 'readwrite');
      const done = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
      transaction.objectStore('recording_telemetry').put(telemetry);
      await done;
    } finally {
      db.close();
    }
  }, telemetry);
}

export function performanceBackground(
  recipe: Recipe,
  imported?: QuickEditBackgroundSettings
): QuickEditBackgroundSettings | null {
  const scenario = performanceScenario(recipe);
  if (!scenario.decorated) return null;
  const layout = scenario.backgroundOnly
    ? { padding: 108, cornerRadius: 0 }
    : {
        padding: 8,
        cornerRadius: 12,
        shadow: { color: '#000000ff', intensity: 50 },
        ...(scenario.backgroundBlur ? { blur: 16 } : {}),
      };
  if (scenario.backgroundImageFit) {
    if (!imported?.enabled || imported.type !== 'image')
      throw new Error('Missing user-imported background image');
    return { ...imported, imageFit: scenario.backgroundImageFit, layout };
  }
  if (!scenario.gradient)
    return {
      enabled: true,
      type: 'solid',
      color: scenario.backgroundOnly ? '#426d98bd' : '#778899ff',
      zoomBehavior: 'follow-video',
      layout,
    };
  let stop = 0;
  const paint = createGradientPaint(
    '#778899ff',
    () => `performance-stop-${stop++}`,
    scenario.gradient
  );
  if (paint.kind !== 'gradient') throw new Error('Performance gradient fixture is invalid');
  return {
    enabled: true,
    type: 'gradient',
    layout,
    zoomBehavior: 'follow-video',
    gradient: {
      ...paint.gradient,
      stops: paint.gradient.stops.map((entry, index) => ({
        ...entry,
        color: index ? '#111827ff' : '#778899ff',
      })),
    },
  };
}
