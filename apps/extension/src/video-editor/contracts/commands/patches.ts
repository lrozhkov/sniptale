import type { VideoSourceStyle } from '../../../features/video/project/scene/source-styles';
import type { GlTransitionSelection } from '../../../features/video/project/transition/gl-catalog';
import type { MotionFocusEdit } from '../../../features/video/project/motion/focus-appearance';
import type { MotionSpatialEdit } from '../../../features/video/project/motion/spatial';
import type { MotionTransitionPhaseEdit } from '../../../features/video/project/motion/transitions';
import type { MotionBlurPhaseEdit } from '../../../features/video/project/motion/blur';
import type { MediaSourceCrop } from '../../../features/video/project/media-crop';
import type { VideoClipTransitionKind } from '../../../features/video/project/types/index';
import type {
  VideoProjectSceneBackground,
  VideoProject,
  VideoProjectMotionRegion,
} from '../../../features/video/project/types/index';
import type { VideoProjectEffectInstance } from '../../../features/video/project/effect-instance/types';

/** Replace the paint or edit its common blur under the current project authority. */
export type VideoEditorSceneBackgroundEdit =
  | VideoProjectSceneBackground
  | { blur: number }
  | { zoomBehavior: NonNullable<VideoProjectSceneBackground['zoomBehavior']> };

export type VideoEditorAudioEnvelopePatch = {
  beatMarkers?: number[];
  gainPoints?: import('../../../features/video/audio/source-envelope').AudioGainPoint[];
  volumeEnvelopeEnd?: number;
  volumeEnvelopeStart?: number;
};

export type VideoEditorFadePatch = {
  fadeInMs?: number;
  fadeOutMs?: number;
};

export type VideoEditorTransitionPatch = {
  transitionIn?: VideoClipTransitionKind;
  transitionOut?: VideoClipTransitionKind;
};

export type VideoEditorCursorSkinPatch = Partial<
  NonNullable<NonNullable<VideoProject['cursorTrack']>['skin']>
>;

export type VideoEditorActionEventPatch = {
  /** Moves the presentation of this appearance, retaining its captured anchor. */
  time?: number;
  /** Exact current appearance that authorizes a point edit. */
  clipId?: string | null;
  /** Point placement updates the visual override, preserving the captured point. */
  point?: VideoProject['actionEvents'][number]['point'];
  /** Replaces the sparse override; null restores all inherited settings. */
  presentation?:
    | import('../../../features/video/project/types').VideoProjectActionPresentationOverride
    | null;
};

export type MotionKeyEdit =
  | {
      kind: 'camera-preset';
      preset: import('@sniptale/runtime-contracts/video/spatial').CameraPreset;
    }
  | { kind: 'add'; time: number; id: string }
  | {
      kind: 'speed';
      id: string;
      speed: import('@sniptale/runtime-contracts/video/rectangle').KeySpeed;
    }
  | { kind: 'detach' }
  | { kind: 'delete'; id: string }
  | { kind: 'move'; id: string; time: number }
  | {
      kind: 'transition';
      id: string;
      transition: import('../../../features/video/project/motion/focus-keyframes').QuickEditFocusKeyEasing;
    }
  | {
      kind: 'zoom';
      id: string;
      transform: Partial<{ scale: number; centerX: number; centerY: number }>;
    }
  | {
      kind: 'blur';
      id: string;
      patch: Partial<import('../../../features/video/project/motion/blur').MotionBlurSetting>;
    }
  | { kind: 'appearance'; id: string; edit: MotionFocusEdit }
  | { kind: 'value'; id: string; edit: MotionSpatialEdit };

export type VideoEditorMotionRegionPatch = Partial<
  Pick<
    VideoProjectMotionRegion,
    | 'startTime'
    | 'duration'
    | 'incomingConnection'
    | 'easing'
    | 'focusArea'
    | 'focusMode'
    | 'motionBlurAmount'
    | 'overlayZoomMode'
    | 'focusPoint'
    | 'scale'
    | 'targetAction'
    | 'zoomInDuration'
    | 'zoomOutDuration'
  >
> & {
  sourceClipId?: string | null;
  cameraTarget?: 'scene' | 'window';
  focusEdit?: MotionFocusEdit;
  motionBlurPhase?: MotionBlurPhaseEdit;
  spatialEdit?: MotionSpatialEdit;
  keyEdit?: MotionKeyEdit;
  motionTransitionPhase?: MotionTransitionPhaseEdit;
  cameraFollow?: VideoProjectMotionRegion['cameraFollow'] | null;
};

export type VideoEditorTransitionTemplatePatch = {
  selection: GlTransitionSelection;
  presetId?: string | null;
};

export type VideoProjectEffectInstancePatch = {
  phaseChange?: {
    phase: import('../../../features/video/review/annotation-effects/types').ReviewAnnotationPhaseKey;
    value: number;
    previous: number;
  };
  duration?: number;
  rangeMode?: 'owner' | 'interval';
  sceneAnchors?: VideoProjectEffectInstance['sceneAnchors'];
  controls?: Partial<VideoProjectEffectInstance['controls']>;
  enabled?: boolean;
  startTime?: number;
};

export type SourceCursorEdit = Pick<
  import('../../../features/video/project/types/model').VideoProjectSourceInteractionDocument,
  'cursorEnabled' | 'cursorMotions' | 'cursorAppearance'
>;

/** Original-source media edits; placement and source timing remain independent. */
export type VideoEditorMediaClipEdit =
  | {
      kind: 'source-cursor';
      previous: SourceCursorEdit | undefined;
      value: SourceCursorEdit;
      sourceInstanceId: string;
    }
  | { kind: 'source-styles'; styles: VideoSourceStyle[]; previous: VideoSourceStyle[] | undefined }
  | {
      kind: 'source-filters';
      stack: import('../../../features/image-filters/contract').SourceImageFilterStack | null;
    }
  | { kind: 'padding'; padding: number }
  | { kind: 'source-crop'; crop: MediaSourceCrop | null }
  | { kind: 'window-corner-radius'; radius: number | null }
  | { kind: 'window-layout-restore' };
