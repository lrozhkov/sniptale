import type { ProjectedVisualClock, ReviewVisualPlacement } from '../visual-anchor';
import type { CursorCompositionSettings } from '../../project/motion/spatial';
import type { SpeechLevel } from '../../audio/speech-levels';
import type { SourceAudioGainRange } from '../../audio/source-envelope';
import type { AudioMixMode, VideoSceneBackgroundMotion } from '../../project/types/layout';
import type {
  CameraPerspective as QuickEditPerspective,
  CameraDepthOfField as QuickEditDepthOfField,
} from '../../project/motion/spatial';
export type {
  CameraPerspective as QuickEditPerspective,
  CameraDepthOfField as QuickEditDepthOfField,
  CameraSpatialFrame as QuickEditSpatialFrame,
  SpatialQuaternion,
} from '../../project/motion/spatial';
import type { CameraTransition } from '../../project/motion/transitions';
import type { MotionBlurPhases } from '../../project/motion/blur';
import type { Gradient, Paint } from '@sniptale/foundation/paint';
import type { ReviewTimeSegment, QuickEditVoiceoverAnchor } from '../time-segment';
export type { QuickEditVoiceoverAnchor } from '../time-segment';
import type { ReviewSpeechTranscript } from '../speech-transcript';
import type { SourceImageFilterStack } from '../../../image-filters/contract';
import type { CameraAppearance, CameraCrop } from '../../project/camera/appearance';
import type { CameraShadowDirection } from '../../project/camera/shadow-direction';
import type {
  CameraScreenBehavior,
  CameraSplitFraming,
  CameraSplitSide,
} from '../../project/camera/split';
import type { CameraHiddenRange } from '../../project/camera/visibility';
import type {
  QuickEditCameraTransform,
  QuickEditFocusKey,
} from '../../project/motion/focus-keyframes';
export type {
  QuickEditCameraTransform,
  QuickEditFocusKeyEasing,
  QuickEditSpotlightKeyPayload,
  QuickEditLensKeyPayload,
  QuickEditBorderKeyPayload,
  QuickEditZoomFocusKey,
  QuickEditSpotlightFocusKey,
  QuickEditLensFocusKey,
  QuickEditBorderFocusKey,
  QuickEditSpatialFocusKey,
  QuickEditFocusKey,
} from '../../project/motion/focus-keyframes';

export const QUICK_EDIT_ADVANCED_SCHEMA_VERSION = 69;

/** Bumped in v2: v1 placements were stored in source time, v2 stores result time. */
export const QUICK_EDIT_ADVANCED_SCHEMA_V1 = 1;

export type QuickEditTrack =
  | 'source'
  | 'actions'
  | 'keyboard'
  | 'mouse'
  | 'cursorMotion'
  | 'zoom'
  | 'text'
  | 'annotationEffects'
  | 'webcam'
  | 'originalAudio'
  | 'voiceover'
  | 'music';

export type ReviewTimelineTrack = QuickEditTrack | 'style' | 'composition' | 'canvasGraphics';

export const reviewLockableTracks = [
  'source',
  'zoom',
  'annotationEffects',
  'webcam',
  'cursorMotion',
  'mouse',
  'keyboard',
  'text',
  'originalAudio',
  'voiceover',
  'music',
] as const satisfies readonly QuickEditTrack[];

export const reviewUiOutputVisibilityTracks = ['keyboard', 'mouse', 'voiceover', 'music'] as const;
export type ReviewUiOutputVisibilityTrack = (typeof reviewUiOutputVisibilityTracks)[number];

export interface QuickEditTrackVisibility {
  cursorMotion?: boolean;
  text?: boolean;
  originalAudio?: boolean;
  voiceover?: boolean;
  music?: boolean;
  keyboard?: boolean;
  mouse?: boolean;
  actions: boolean;
  webcam?: boolean;
  annotationEffects?: boolean;
  zoom: boolean;
  audio: boolean;
}

export interface QuickEditUiState {
  /** Project note workflow outside the montage undo cursor. */
  review?: import('../ledger').ReviewLedger;
  /** Project workspace appearance, independent of authored scene and history. */
  workspaceColors?: Partial<Record<'light' | 'dark', string>>;
  /** Project-scoped timeline interaction preferences; missing legacy fields mean enabled. */
  liveSeekEnabled?: boolean;
  annotationMagnetEnabled?: boolean;
  mode: 'basic' | 'advanced';
  modeSelectionPending?: boolean;
  /** First entry reveals editing lanes; later mode switches preserve their settings. */
  advancedTracksInitialized?: boolean;
  tracks: QuickEditTrackVisibility;
  /** Absent in projects where View also controlled live fragments, borders and highlights. */
  independentGraphics?: true;
  /** Project edit protection. A lock does not disable rendering or selection. */
  lockedTracks?: Partial<Record<ReviewTimelineTrack, boolean>>;
  /** Output visibility for lanes without a dedicated content output flag; absent means visible. */
  outputVisibility?: Partial<Record<ReviewUiOutputVisibilityTrack, boolean>>;
  /** Editor-only overlay display; the data and the export flag are untouched. */
  overlaysVisible: boolean;
}

export type QuickEditZoomTransition = CameraTransition<'none' | 'linear' | 'ease-in-out'>;

/** Easing of an outgoing zoom link; absent on legacy documents means the smooth default. */
export type QuickEditZoomLinkEasing = 'linear' | 'ease-in-out';

export interface QuickEditRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Authored scene geometry plus the actual consuming output size. */
export type QuickEditCameraSceneInput = {
  output?: { width: number; height: number };
  canvas?: QuickEditCanvasSize | undefined;
  source: { width: number; height: number };
  background: QuickEditBackgroundSettings;
  windowHeader?: QuickEditWindowHeader | undefined;
};

type FocusClock = Pick<ProjectedVisualClock, 'offset' | 'motion'> & {
  rate: number;
  duration: number;
};
type FocusTransitionClock = FocusClock & {
  enter: QuickEditZoomTransition;
  exit: QuickEditZoomTransition;
};

/** Camera target normalized over the whole window (video plus optional header), excluding background. */
/**
 * Zoom interval on the quick-editor timeline. `start`/`end` are timeline seconds,
 * matching the shared ReviewTimeMap coordinate domain.
 */
export interface QuickEditZoomRegion extends ReviewVisualPlacement {
  binding?: 'timeline' | 'recording';
  timeDomain?: 'result';
  /** Independent spatial effect; it never occupies or moves the zoom camera. */
  effect?: '3d';
  /** Derived source clock for a cut/rate slice; storage admission drops this field. */
  spatialClock?: FocusClock;
  /** Derived phase clock for inserted time; storage admission drops this field. */
  phaseClock?: FocusTransitionClock;
  spatialMotion?: import('../../project/motion/spatial').CameraSpatialMotion;

  cameraFollow?: import('../../project/camera/cursor-policy').CameraFollowSettings;
  /** Explicit local camera policy; absence inherits the scene cursor-focus mode. */
  followCursor?: boolean;
  /** Disposable render context, dropped by storage admission. */
  cursorFocus?: {
    scene?: QuickEditCameraSceneInput;
    policy?: import('../../project/camera/cursor-policy').ResolvedCameraFollowPolicy;
    sourceFrame?: { headerHeight: number; height: number };
    path: import('../../project/cursor-focus-path/types').CursorFocusPath;
    observed?: import('../../project/cursor-focus-path/types').CursorFocusPath;
    timeMap?: readonly ReviewTimeSegment[];
  };
  cursorComposition?: CursorCompositionSettings;
  perspective?: QuickEditPerspective;
  depthOfField?: QuickEditDepthOfField;
  /** Optional camera exposure; absent or disabled leaves legacy rendering unchanged. */
  motionBlur?: MotionBlurPhases;
  border?: import('../../project/scene/focus-appearance').QuickEditBorder;
  /** Derived only; parser drops this projection clock before persistence admission. */
  borderClock?: FocusTransitionClock;
  spotlight?: import('../../project/scene/focus-appearance').QuickEditSpotlight;
  id: string;
  start: number;
  end: number;
  /** Authored source-frame footprint retained when result-time cuts hide all or part of the region. */
  sourceAnchor?: { start: number; end: number };
  transform: QuickEditCameraTransform;
  enter: QuickEditZoomTransition;
  exit: QuickEditZoomTransition;
  /** Optional smooth connection to the next region; ignored if that target is no longer adjacent. */
  linkTo?: string;
  /** Link easing; absent on legacy payloads applies the smooth default. */
  linkEasing?: QuickEditZoomLinkEasing;
  /** Camera copies yield to existing intervals and remain editable during a conflict. */
  overlapPolicy?: 'suppress';
  /** Optional ordered per-keyframe animation values in normalized authored phase [0, 1]. */
  keys?: QuickEditFocusKey[];
  /** Kept but not applied: its interval could not be proven in result time. */
  dormant?: boolean;
}

export interface QuickEditZoomState {
  enabled: boolean;
  regions: QuickEditZoomRegion[];
}

export interface QuickEditBackgroundLayout {
  /** Source-canvas pixels; absent in older workspaces means no blur. */
  blur?: number;
  padding: number;
  cornerRadius: number;
  shadow?: { intensity: number; color: string };
}

export type QuickEditBackgroundSettings = {
  motion?: VideoSceneBackgroundMotion;
  /** Last authored fill retained in image/disabled mode. */
  rememberedPaint?: Paint;
  /** Last authored geometry retained while the background is disabled. */
  rememberedLayout?: QuickEditBackgroundLayout;
  /** Last image retained while another background kind is active; reuses its project asset. */
  rememberedImage?: { assetId: string; imageFit: 'cover' | 'contain' };
  /** New modes zoom the joined video/header window over a fixed canvas; legacy values retain their rendering. */
  zoomBehavior?: 'fixed' | 'follow-video' | 'window' | 'content';
} & (
  | { enabled: false }
  | {
      enabled: true;
      type: 'solid';
      color: string;
      layout: QuickEditBackgroundLayout;
    }
  | {
      enabled: true;
      type: 'gradient';
      gradient: Gradient;
      layout: QuickEditBackgroundLayout;
    }
  | {
      enabled: true;
      type: 'image';
      assetId: string;
      imageFit: 'cover' | 'contain';
      layout: QuickEditBackgroundLayout;
    }
);

export const audioClipFields = {
  tempo: { min: 0.25, max: 4, initial: 1, step: 0.05, unit: 'ratio' },
  volume: { min: 0, max: 2, initial: 1, step: 0.01, unit: 'gain' },
  sourceOffset: { min: 0, max: 86400, initial: 0, unit: 'seconds', clock: 'asset' },
  duration: { min: 0.001, max: 86400, unit: 'seconds', clock: 'asset' },
  timelineStart: { min: 0, max: 86400, unit: 'seconds' },
} as const;

export const reviewMusicRoles = ['music', 'sfx', 'ambience'] as const;
export type ReviewMusicRole = (typeof reviewMusicRoles)[number];
export type ReviewAudioRole = ReviewMusicRole | 'voiceover';

/** One voiceover or music clip. Timeline coordinates are in seconds. */
export interface QuickEditAudioClip {
  beatMarkers?: number[];
  gainPoints?: import('../../audio/source-envelope').AudioGainPoint[];
  /** The music lane shares a clock and visibility. Each role has its own mix gain. */
  role?: ReviewMusicRole;
  /** Binding controls later video edits. Legacy clips retain their original placement rules. */
  binding?: 'timeline' | 'recording';
  timeDomain?: 'result';
  audioProcessing?: import('@sniptale/runtime-contracts/audio-effects').AudioProcessing;
  /** Immutable text association; deleting or editing text does not delete this audio. */
  textSnapshot?: import('../text-types').ReviewVoiceTextSnapshot;
  /** Optional native-asset transcript and immutable accepted speech replacements. */
  transcript?: ReviewSpeechTranscript;
  /** Native sample tempo, independent of video Speed; absent means 1x. */
  tempo?: number;
  /** Lossless source-video placement; audio offsets remain relative to the intact recording. */
  sourceAnchor?: QuickEditVoiceoverAnchor[];
  /** Source and Freeze spans retain the authored placement and result-time sample phase across Cuts. */
  freezePlacement?: NonNullable<ReviewVisualPlacement['visualAnchor']>;
  /** Derived playback projection only; storage parsing intentionally drops these fields. */
  playbackRate?: number;
  fadePhase?: { offset: number; duration: number };
  id: string;
  assetId: string;
  /** Kept but not applied: its start could not be proven in result time. */
  dormant?: boolean;
  timelineStart: number;
  sourceOffset: number;
  duration: number;
  volume: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
}

export type QuickEditOriginalAudioRange = SourceAudioGainRange;

/** Source attenuation follows an ordinary take until its first manual range edit. */
export type QuickEditOriginalAudioMute =
  | { id: string; kind: 'take'; clipId: string }
  | (QuickEditOriginalAudioRange & { kind: 'range'; occurrenceId?: string });

export interface QuickEditOriginalAudio {
  audioProcessing?: import('@sniptale/runtime-contracts/audio-effects').AudioProcessing;
  /** Source seconds, independent of result-time edits. */
  ranges?: QuickEditOriginalAudioRange[];
  /** Independent overlays preserve the authored manual gain envelope underneath. */
  mutes?: QuickEditOriginalAudioMute[];
  muted: boolean;
  volume: number;
}

/** Source coordinates remain independent of the decorated window. */
export type QuickEditWindowHeader =
  import('@sniptale/runtime-contracts/window-header').WindowHeaderPresentation;

/** An explicit base canvas size; absence means native source dimensions. */
export interface QuickEditCanvasSize {
  width: number;
  height: number;
  /** Static source-normalized crop. Omission retains the complete source. */
  crop?: QuickEditRect;
}

/** File times follow trims and speed edits. Repeated insertions have separate occurrence IDs. */
export interface ReviewSpeechEnhancement {
  kind: 'original' | 'voiceover' | 'occurrence' | 'sound';
  id: string;
  phrases: SpeechLevel[];
  denoise: boolean;
}

export interface QuickEditAudioState {
  /** Approved local reductions in 48 kHz editor time, valid only for the measured mix. */
  peakReduction?: {
    signal: string;
    count: number;
    dips: import('../../audio/peak-reduction').ReviewPeakDip[];
  };
  /** Optional non-destructive source-time corrections, separate from the authored effects. */
  speechEnhancement?: ReviewSpeechEnhancement[];
  /** One master correction per output. Measurements belong to the current editor only. */
  normalization?: 'tutorial-v1';
  /** Admitted alpha metadata; playback uses ordinary voiceover clips only. */
  originalSpeech?: import('../speech-transcript').ReviewOriginalSpeech;
  /** Current video mapping used only to project anchored voiceover into playback slices. */
  voiceoverSegments?: ReviewTimeSegment[];
  /** Master gains multiply individual clip gains; omitted means unity. */
  roleProcessing?: Partial<
    Record<ReviewAudioRole, import('@sniptale/runtime-contracts/audio-effects').AudioProcessing>
  >;
  roleModes?: Partial<Record<ReviewAudioRole, AudioMixMode>>;
  laneVolumes?: { voiceover: number; music: number; sfx?: number; ambience?: number };
  original: QuickEditOriginalAudio;
  voiceover: QuickEditAudioClip[];
  music: QuickEditAudioClip[];
}

/** Normalized against the complete output scene, independently of Focus transforms. */
export interface QuickEditWebcamPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type QuickEditWebcamCrop = CameraCrop;

export type ReviewWebcamPointAnchor =
  | { sourceTime: number }
  | { sourceTime: number; freezeId: string; offset: number };

export interface QuickEditWebcamPosition {
  id: string;
  /** Authored time. A point anchor locates it on the retained timeline. */
  time: number;
  pointAnchor?: ReviewWebcamPointAnchor;
  transitionAnchor?: NonNullable<ReviewVisualPlacement['visualAnchor']>;
  /** Phase duration at authoring, including any part beyond the final retained frame. */
  transitionPhaseDuration?: number;
  placement: QuickEditWebcamPlacement;
  split?: CameraSplitSide | null;
  screenBehavior?: CameraScreenBehavior;
  splitFraming?: CameraSplitFraming;
  crop?: QuickEditWebcamCrop;
  transition: { type: 'none' | 'ease-in-out' | 'shrink'; duration: number };
}

/** Authored camera content. Disabled content still retains its immutable source. */
export interface QuickEditWebcam {
  /** Placement and visibility clock; camera pixels always retain source time. */
  timeDomain?: 'result';
  assetId: string;
  enabled: boolean;
  /** Positive values delay the camera: cameraTime = mainSourceTime - offsetSeconds. */
  offsetSeconds: number;
  mirrored: boolean;
  appearance: CameraAppearance;
  shadow?: { intensity: number; color: string };
  shadowDirection?: CameraShadowDirection;
  placement: QuickEditWebcamPlacement;
  split?: CameraSplitSide | undefined;
  screenBehavior?: CameraScreenBehavior;
  splitFraming?: CameraSplitFraming;
  positions: QuickEditWebcamPosition[];
  hiddenRanges: (CameraHiddenRange & ReviewVisualPlacement)[];
}

/** Effective base or override appearance for the three source-style families. */
export interface QuickEditSourceAppearance {
  readonly background: QuickEditBackgroundSettings;
  readonly windowHeader?: QuickEditWindowHeader | undefined;
  readonly sourceFilters?: SourceImageFilterStack | undefined;
}

/** Visible half-open result-time slice projected from an authored source style. */
export interface QuickEditSourceStyleSlice {
  readonly id: string;
  readonly styleId: string;
  readonly style: QuickEditSourceStyle;
  readonly appearance: QuickEditSourceAppearance;
  readonly start: number;
  readonly end: number;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly freezeId?: string;
  readonly continuity: boolean;
}

/** Advanced quick-editor state persisted beside the edit history in the same workspace record. */
export interface QuickEditAdvancedState extends QuickEditAdvancedContent {
  ui: QuickEditUiState;
  /** Current scene map for Focus and cursor projection. The workspace parser never loads it. */
  focusTimeline?: readonly ReviewTimeSegment[];
  /** Derived from the active edits by preview and export. The workspace parser never loads it. */
  cameraTimeline?: readonly ReviewTimeSegment[];
  /** Derived audio lane clock when Freeze settings differ from the scene clock. */
  audioTimeline?: readonly ReviewTimeSegment[];
  /** Raw v1 payload retained by the deterministic load-time migration. */
  recoveryV1?: string;
}

/**
 * Advanced content without editor chrome: the part that changes the rendered
 * result. It lives in the review history as `advancedContent` operations, so
 * zoom/background/audio changes join the same undo timeline as cuts.
 */
export interface QuickEditAdvancedContent {
  /** Source color processing is independent of presentation mode and overlay visibility. */
  sourceFilters?: import('../../../image-filters/contract').SourceImageFilterStack;
  /** Non-overlapping authored overrides of the base background, window header, and source filters. */
  sourceStyles?: QuickEditSourceStyle[];
  /** Gallery cursor track appearance; absent on legacy workspaces until explicitly edited. */
  cursorAppearance?: QuickEditCursorAppearance;
  cursorMotionEnabled?: boolean;
  cursorMotions?: QuickEditCursorMotion[];
  cameraFollowDefaults?: import('../../project/camera/cursor-policy').CameraFollowSettings;
  cursorFocusPath?: import('../../project/cursor-focus-path/types').CursorFocusPath;
  text?: import('../text-types').ReviewTextDocument;
  captions?: import('../text-types').ReviewCaptionSettings;
  annotationEffects?: import('../annotation-effects/types').ReviewAnnotationEffects;
  /** Missing on older projects means enabled. */
  actionsEnabled?: boolean;
  interactionTimeline?: import('../interaction-types').ReviewInteractionTimeline;
  keyAnimations?: import('../../project/action-feedback/key-animation').ReviewKeyAnimation[];
  clickAnimations?: import('../../project/action-feedback/types').ReviewClickAnimation[];
  actionAudio?: import('../../project/action-feedback/types').ReviewActionAudioSetting[];
  /** Version travels with each history payload so persisted operations are fixed-point parseable. */
  schemaVersion: typeof QUICK_EDIT_ADVANCED_SCHEMA_VERSION;
  zoom: QuickEditZoomState;
  background: QuickEditBackgroundSettings;
  canvas?: QuickEditCanvasSize;
  windowHeader?: QuickEditWindowHeader;
  webcam?: QuickEditWebcam;
  watermark?: import('../../project/scene/watermark-types').QuickEditWatermarkSettings;
  presentation?: import('./presentation').QuickEditPresentationSettings;
  audio: QuickEditAudioState;
}

export type QuickEditCursorAppearanceMode = 'inherit' | 'dynamic' | 'fixed';

export type QuickEditCursorAppearanceSet = 'apple';

export interface QuickEditCursorAppearance {
  mode: QuickEditCursorAppearanceMode;
  set: QuickEditCursorAppearanceSet;
  shape: import('../../project/cursor-motion').CursorMotionShape;
  size: number;
  color: string;
  outline: string;
  shadow: boolean;
}

export interface QuickEditCursorMotionInherit {
  appearance?: true;
  path?: true;
}

export type QuickEditCursorMotion = import('../../project/cursor-motion').CursorMotion &
  ReviewVisualPlacement & {
    binding?: 'timeline' | 'recording';
    /** Gallery-only inheritance flags; absent on legacy clips means explicit custom style and path. */
    inherit?: QuickEditCursorMotionInherit;
  };

/** Transient sample clock and untouched authored spline for camera and pointer. */
export type ProjectedCursorMotion = QuickEditCursorMotion & {
  projection?: {
    clock: ProjectedVisualClock;
    source: import('../../project/cursor-focus-path/types').CursorFocusSegment;
  };
};

export type QuickEditSourceStyleFamily = 'background' | 'windowHeader' | 'sourceFilters';

export interface QuickEditSourceStyleInherit {
  background?: true;
  windowHeader?: true;
  sourceFilters?: true;
}

export type QuickEditSourceStyleTransition = { duration: number } & (
  | {
      type: 'gl';
      selection: import('../../project/transition/gl-catalog').GlTransitionSelection;
      easing: 'LINEAR' | 'EASE_IN_OUT';
      color?: never;
    }
  | { type: 'dissolve' | 'fade-black'; color?: string }
);

/**
 * Authored source appearance override over one visual placement.
 * Families flagged in `inherit` track the live base document values.
 * Without an `inherit` flag, absent `windowHeader` or `sourceFilters` explicitly
 * disable those families while active, and `background` is required.
 */
export interface QuickEditSourceStyle extends ReviewVisualPlacement {
  id: string;
  visualAnchor: NonNullable<ReviewVisualPlacement['visualAnchor']>;
  /** Families inheriting live base settings; absent on v37/v38 means full override. */
  inherit?: QuickEditSourceStyleInherit;
  /** Required unless `inherit?.background === true`; must be absent when inheriting. */
  background?: QuickEditBackgroundSettings;
  /** Must be absent when `inherit?.windowHeader === true`; absent while custom means Off. */
  windowHeader?: QuickEditWindowHeader;
  /** Must be absent when `inherit?.sourceFilters === true`; absent while custom means Off. */
  sourceFilters?: import('../../../image-filters/contract').SourceImageFilterStack;
  /** Optional result-time entry transition; absent means a hard switch. */
  enter?: QuickEditSourceStyleTransition;
  /** Optional result-time exit transition; absent means a hard switch. */
  exit?: QuickEditSourceStyleTransition;
}
