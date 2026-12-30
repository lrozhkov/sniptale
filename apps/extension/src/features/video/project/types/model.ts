import type { NativeRectangleMotion } from '../motion/rectangle';
import type { ReviewAnnotationTextClip } from '../../review/annotation-effects/types';
import type { projectReviewAnnotationEffect } from '../../review/annotation-effects/timing';
import type { QuickEditSourceStyleTransition } from '../../review/advanced/types';
import type { CursorMotion } from '../cursor-motion';
import type { ReviewInteractionTimeline } from '../../review/interaction-types';
import type { VideoProjectActionFeedback } from '../action-feedback/types';
import type { CameraShadowDirection } from '../camera/shadow-direction';
import type { CameraTransitionPhase } from '../camera/transition-phase';
import type { ReviewOriginalSpeech } from '../../review/original-speech';
import type { SourceAudioGainRange } from '../../audio/source-envelope';
import type { QuickEditAudioClip } from '../../review/advanced/types';
import type { ReviewTimeSegment } from '../../review/time-segment';
import type { VideoProjectTextBinding } from '../text/types';
import type { ReviewSpeechTranscript } from '../../review/speech-transcript';
import type { CameraHiddenRange } from '../camera/visibility';
import type { CameraAppearance, CameraCrop } from '../camera/appearance';
import type { CameraSplitSide, CameraScreenBehavior, CameraSplitFraming } from '../camera/split';
import type { VideoProjectVoiceTextSnapshot } from '../text/types';
import type { VideoMediaFitMode } from './media';
import type {
  VideoProjectActionEvent,
  VideoProjectActionPresentation,
  VideoProjectCursorTrack,
  VideoProjectMotionRegion,
  VideoProjectSource,
} from './interaction';
import type { VideoObjectTrack } from '../object-tracks/types';
import type { VideoProjectAnnotationFields } from './annotation';
import type {
  VideoProjectDurationMode,
  VideoProjectSceneBackground,
  VideoProjectShapeStyle,
  VideoProjectTextStyle,
  VideoProjectTrack,
  VideoProjectTransform,
} from './layout';
import type { VideoProjectMediaVisualFields } from './media';
import type { GlTransitionSelection } from '../transition/gl-catalog';
import type {
  VideoProjectEffectInstance,
  VideoProjectEffectSnapshot,
} from '../effect-instance/types';

/** Retained interaction authoring stays independent from immutable capture facts and current clip placements. */
export interface VideoProjectSourceInteractionDocument {
  id: string;
  binding: { assetId: string; sourceInstanceId: string };
  cursorMotions: (CursorMotion & {
    inherit?: import('../../review/advanced/types').QuickEditCursorMotionInherit;
  })[];
  cursorAppearance?: import('../../review/advanced/types').QuickEditCursorAppearance;
  cursorEnabled: boolean;
  timeline: ReviewInteractionTimeline;
  keyboardEnabled: boolean;
  mouseEnabled: boolean;
  actionOverrides?: VideoProjectActionFeedback['actionOverrides'];
  feedback?: Pick<VideoProjectActionFeedback, 'settings' | 'gestureStyles' | 'keyStyles'>;
}

/** Source content survives cuts and missing placements without extending the composition. */
export interface VideoProjectSourceAudioDocument {
  id: string;
  binding: { kind: 'source'; assetId: string; sourceInstanceId: string };
  ranges: SourceAudioGainRange[];
  mutes: SourceAudioGainRange[];
  /** Retained recognition metadata never schedules replacement audio or implicit gain. */
  speech?: ReviewOriginalSpeech;
}

/** Whole accepted samples and capture clock survive all current montage placements. */
export interface VideoProjectSourceVoiceoverDocument {
  id: string;
  binding: Extract<VideoProjectTextBinding, { kind: 'source' }>;
  trackId: string;
  reference: ReviewTimeSegment[];
  playbackClock?: VideoProjectSourceVoiceoverClock;
  take: QuickEditAudioClip;
  enabled: boolean;
  originalAudioMuteVolume?: number;
  /** Original sound may occupy a separate instance of this same media asset. */
  originalAudioSourceInstanceId?: string;
}

export const SOURCE_VOICEOVER_CLOCK_PROJECT_VERSION = 60;

/** A reader must preserve disabled transitions and source frame holds. */
export const DISABLED_TIMELINE_EDITS_PROJECT_VERSION = 61;
export const FOCUS_KEYS_PROJECT_VERSION = 61;
export const RECTANGLE_PROJECT_VERSION = 62;
export const LIVE_REGION_PROJECT_VERSION = 63;
export const TRACK_MIX_PROJECT_VERSION = 64;
export const GAIN_POINTS_PROJECT_VERSION = 66;
export const BEAT_MARKERS_PROJECT_VERSION = 67;
export const GRAPHIC_KEYS_PROJECT_VERSION = 68;
export const VIRTUAL_CAMERA_PROJECT_VERSION = 69;
export const SHAPE_PARENT_PROJECT_VERSION = 70;
export const MOTION_VISIBILITY_PROJECT_VERSION = 71;
export const FOCUS_SPEED_PROJECT_VERSION = 72;
export const GRAPHIC_POSE_PROJECT_VERSION = 73;
export const TRACK_PROCESSING_PROJECT_VERSION = 65;

/** Freeze pauses on the original Gallery scene and its separate audio clock. */
export interface VideoProjectSourceVoiceoverClock {
  scene: VideoProjectSourceVoiceoverHold[];
  audio: VideoProjectSourceVoiceoverHold[];
  fill?: true;
}

export interface VideoProjectSourceVoiceoverHold {
  sourceTime: number;
  duration: number;
}

interface CameraPosition {
  /** An absent destination crop inherits the clip-wide source framing. */
  crop?: CameraCrop;
  cameraSplit?: CameraSplitSide | null;
  cameraScreenBehavior?: CameraScreenBehavior | undefined;
  cameraSplitFraming?: CameraSplitFraming | undefined;
  id: string;
  /** Source seconds keep the trajectory continuous across trims, splits and rate changes. */
  sourceTime: number;
  transform: VideoProjectTransform;
  fitMode: VideoMediaFitMode;
  transition: { kind: 'instant' | 'smooth' | 'shrink'; duration: number };
  /** Retained phase and predecessor pose from a Gallery timeline. */
  phase?: CameraTransitionPhase & {
    from?: Pick<
      CameraPosition,
      | 'transform'
      | 'fitMode'
      | 'crop'
      | 'cameraSplit'
      | 'cameraScreenBehavior'
      | 'cameraSplitFraming'
    >;
  };
}

export const VideoProjectAssetType = {
  RECORDING: 'RECORDING',
  VIDEO: 'VIDEO',
  IMAGE: 'IMAGE',
  AUDIO: 'AUDIO',
} as const;

export type VideoProjectAssetType =
  (typeof VideoProjectAssetType)[keyof typeof VideoProjectAssetType];

export const VideoProjectClipType = {
  VIDEO: 'VIDEO',
  AUDIO: 'AUDIO',
  IMAGE: 'IMAGE',
  TEXT: 'TEXT',
  ANNOTATION: 'ANNOTATION',
  EFFECT: 'EFFECT',
  SUBTITLE: 'SUBTITLE',
  SHAPE: 'SHAPE',
} as const;

export type VideoProjectClipType = (typeof VideoProjectClipType)[keyof typeof VideoProjectClipType];

export const VideoProjectShapeType = {
  RECTANGLE: 'RECTANGLE',
  ELLIPSE: 'ELLIPSE',
  LINE: 'LINE',
  ARROW: 'ARROW',
} as const;

export type VideoProjectShapeType =
  (typeof VideoProjectShapeType)[keyof typeof VideoProjectShapeType];

export const VideoClipLinkMode = {
  LINKED: 'LINKED',
  DETACHED: 'DETACHED',
} as const;

export type VideoClipLinkMode = (typeof VideoClipLinkMode)[keyof typeof VideoClipLinkMode];

export const VideoClipTransitionKind = {
  NONE: 'NONE',
  CROSSFADE: 'CROSSFADE',
} as const;

export type VideoClipTransitionKind =
  (typeof VideoClipTransitionKind)[keyof typeof VideoClipTransitionKind];

export const VideoTransitionKind = {
  GL: 'gl',
  AUDIO: 'audio',
} as const;

export type VideoTransitionKind = (typeof VideoTransitionKind)[keyof typeof VideoTransitionKind];

export const VideoTransitionEasing = {
  LINEAR: 'LINEAR',
  EASE_IN_OUT: 'EASE_IN_OUT',
} as const;

export type VideoTransitionEasing =
  (typeof VideoTransitionEasing)[keyof typeof VideoTransitionEasing];

export const VideoTimelinePlacementMode = {
  ALLOW_OVERLAP: 'ALLOW_OVERLAP',
  RIPPLE_PUSH: 'RIPPLE_PUSH',
  OVERWRITE: 'OVERWRITE',
} as const;

export type VideoTimelinePlacementMode =
  (typeof VideoTimelinePlacementMode)[keyof typeof VideoTimelinePlacementMode];

export type VideoProjectAssetSource =
  | {
      /** Stable library identity survives deletion of its originating workspace. */
      kind: 'library-asset';
      mediaId: string;
    }
  | {
      kind: 'recording';
      recordingId: string;
    }
  | {
      kind: 'project-asset';
      projectAssetId: string;
      originRecordingId?: string;
      /** Library insertion identity; rendering uses the project-owned representation. */
      originMediaId?: string;
    }
  | {
      kind: 'scenario-asset';
      scenarioAssetId: string;
    };

export interface VideoProjectAssetMetadata {
  width: number;
  height: number;
  duration: number | null;
  mimeType: string;
  size: number;
  hasAudio: boolean;
  audioPeaks: number[] | null;
}

export interface VideoProjectAsset {
  id: string;
  type: VideoProjectAssetType;
  name: string;
  source: VideoProjectAssetSource;
  metadata: VideoProjectAssetMetadata;
  /** Source composition survives deleting montage clips; groupId belongs to each insertion. */
  recordingPart?: {
    recordingId: string;
    role: 'primary' | 'camera' | 'video' | 'audio';
  };
  createdAt: number;
}

interface VideoProjectBaseClip {
  effectsBypassed?: boolean;
  id: string;
  trackId: string;
  timelineLaneId?: string | null;
  type: VideoProjectClipType;
  name: string;
  groupId: string | null;
  linkMode: VideoClipLinkMode;
  startTime: number;
  duration: number;
  /** Physical placement can differ from the retained content and envelope clocks. */
  playbackWindow?: {
    /** Elapsed content seconds at placement start, at the current playback rate. */
    offset: number;
    /** Original physical extent retained when an edge is trimmed or split. */
    extent?: number;
    /** Last valid visual content time. Audio continues on its independent source clock. */
    holdAt?: number;
    fadePhase?: { offset: number; duration: number };
    gainPhase?: { offset: number; duration: number };
  };
  muted: boolean;
  volume: number;
  audioGainStart?: number;
  audioGainEnd?: number;
  volumeEnvelopeStart?: number;
  volumeEnvelopeEnd?: number;
  fadeInMs: number;
  fadeOutMs: number;
  transitionIn: VideoClipTransitionKind;
  transitionOut: VideoClipTransitionKind;
  transform: VideoProjectTransform;
}

interface VideoProjectTransitionBoundary {
  id: string;
  leadingClipId: string;
  trailingClipId: string;
  duration: number;
  easing: VideoTransitionEasing;
}

export type VideoProjectTransition = VideoProjectTransitionBoundary &
  ({ kind: 'gl'; selection: GlTransitionSelection; presetId?: string } | { kind: 'audio' });

export interface VideoProjectTransitionSegment {
  end: number;
  id: string;
  leadingClip: VideoProjectClip;
  leadingClipId: string;
  start: number;
  trailingClip: VideoProjectClip;
  trailingClipId: string;
  transition: VideoProjectTransition;
}

export interface VideoProjectUtilityLaneState {
  visible: boolean;
  locked: boolean;
}

export interface VideoProjectUtilityLanes {
  actions: VideoProjectUtilityLaneState;
  camera: VideoProjectUtilityLaneState & { hiddenFamily?: 'view' | 'graphics' };
}

export interface VideoProjectDisabledFreeze {
  /** A prior stationary hold can detach the original camera from the moving group. */
  cameraSourceInstanceId?: string;
  /** Phase slices use seconds relative to the beginning of this hold. */
  annotations?: { clipId: string; clock: AnimationClock }[];
  sourceStyles?: VideoSourceStyle[];
  id: string;
  sourceTime: number;
  duration: number;
  frameTime: number;
  frameDuration: number;
  shiftCamera?: boolean;
  shiftAudio?: boolean;
}

export interface VideoProjectVideoClip extends VideoProjectBaseClip, VideoProjectMediaVisualFields {
  /** Dormant source points add no project time until the user inserts a held clip. */
  disabledFreezes?: VideoProjectDisabledFreeze[];
  /** Authored placement processing; source-level edits update bound placements explicitly. */
  audioProcessing?: import('@sniptale/runtime-contracts/audio-effects').AudioProcessing;
  sourceStyles?: VideoSourceStyle[];
  sourceFilters?: import('../../../image-filters/contract').SourceImageFilterStack;
  cameraShadowDirection?: CameraShadowDirection;
  cameraSplit?: CameraSplitSide | undefined;
  cameraScreenBehavior?: CameraScreenBehavior | undefined;
  cameraSplitFraming?: CameraSplitFraming | undefined;
  /** Camera-native source seconds survive cuts, rates and project moves. */
  cameraHiddenRanges?: CameraHiddenRange[];
  /** Authored camera anchors use main-source seconds; media seconds subtract the offset. */
  cameraTiming?: {
    offsetSeconds: number;
    transitions: 'bounded';
    timeDomain?: 'result';
    /** Immutable layout origin. Placement, source trims and playback rate map back to this clock. */
    layoutClock?: { time: number; sourceTime: number; rate: number };
  };
  /** Immutable result origin for retained source interaction authoring. */
  sourceInteractionTiming?: { time: number; sourceTime: number; rate: number };
  cameraPositions?: CameraPosition[];
  cameraAppearance?: CameraAppearance;
  /** Reflect camera pixels within their window; the source clock and placement stay unchanged. */
  cameraMirrored?: boolean;
  type: typeof VideoProjectClipType.VIDEO;
  assetId: string;
  /** A placement's identity survives cuts and timing edits; a duplicate gets a new identity. */
  sourceInstanceId?: string;
  playbackRate?: number;
  sourceStart: number;
  sourceDuration: number;
}

export interface VideoProjectAudioClip extends VideoProjectBaseClip {
  beatMarkers?: number[];
  gainPoints?: import('../../audio/source-envelope').AudioGainPoint[];
  audioProcessing?: import('@sniptale/runtime-contracts/audio-effects').AudioProcessing;
  /** Retain the full take without extending the montage when set to project. */
  durationMode?: VideoProjectDurationMode;
  /** Independent attenuation follows this take; targets confer no resource ownership. */
  originalAudioMute?: {
    volume: number;
    targets: { assetId: string; sourceInstanceId: string }[];
  };
  /** Accepted speech keeps its original text even after that text or source is removed. */
  textSnapshot?: VideoProjectVoiceTextSnapshot;
  /** Passive legacy recognition metadata never schedules replacement playback. */
  transcript?: ReviewSpeechTranscript;
  /** Stable text/speech placement identity; split retains it and duplicate replaces it. */
  sourceInstanceId?: string;
  type: typeof VideoProjectClipType.AUDIO;
  assetId: string;
  playbackRate?: number;
  sourceStart: number;
  sourceDuration: number;
}

export interface VideoProjectImageClip extends VideoProjectBaseClip, VideoProjectMediaVisualFields {
  type: typeof VideoProjectClipType.IMAGE;
  assetId: string;
}

export interface VideoProjectTextClip extends VideoProjectBaseClip {
  animationClock?: AnimationClock;
  title?: AnimatedTitle;
  attachment?: NonNullable<VideoProjectEffectClip['attachment']>;
  type: typeof VideoProjectClipType.TEXT;
  text: string;
  style: VideoProjectTextStyle;
}

export interface VideoProjectAnnotationClip
  extends VideoProjectBaseClip, VideoProjectAnnotationFields {
  type: typeof VideoProjectClipType.ANNOTATION;
}

/**
 * Extension-owned timeline/canvas host for a standalone EffectV1 instance.
 * Geometry and timing belong to this clip; the referenced instance owns the
 * immutable runtime snapshot and document controls.
 */
export interface VideoProjectEffectClip extends VideoProjectBaseClip {
  animationClock?: AnimationClock;
  type: typeof VideoProjectClipType.EFFECT;
  effectInstanceId: string;
  /** Original authoring interval; dormant content is retained without contributing output time. */
  sourceRange?: {
    assetId: string;
    sourceInstanceId: string;
    start: number;
    end: number;
    dormant?: true;
  };
  /** Omission retains Native camera policy; explicit placement uses the selected coordinate plane. */
  attachment?: { kind: 'viewport' } | { kind: 'source'; assetId: string; sourceInstanceId: string };
}

export interface VideoProjectSubtitleClip extends VideoProjectBaseClip {
  type: typeof VideoProjectClipType.SUBTITLE;
  text: string;
}

export interface VideoProjectShapeClip extends VideoProjectBaseClip {
  type: typeof VideoProjectClipType.SHAPE;
  rectangle?: NativeRectangleMotion;
  animationClock?: AnimationClock;
  shapeType: VideoProjectShapeType;
  style: VideoProjectShapeStyle;
  embeddedAsset?: {
    assetId: string;
    opacity?: number;
    placement: Pick<VideoProjectTransform, 'height' | 'width' | 'x' | 'y'>;
  };
}

export type VideoProjectClip =
  | VideoProjectVideoClip
  | VideoProjectAudioClip
  | VideoProjectImageClip
  | VideoProjectTextClip
  | VideoProjectAnnotationClip
  | VideoProjectEffectClip
  | VideoProjectSubtitleClip
  | VideoProjectShapeClip;

export interface VideoProject {
  videoEffectsBypassed?: boolean;
  version:
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 13
    | 14
    | 15
    | 16
    | 17
    | 18
    | 19
    | 20
    | 21
    | 22
    | 23
    | 24
    | 25
    | 26
    | 27
    | 28
    | 29
    | 30
    | 31
    | 32
    | 33
    | 34
    | 35
    | 36
    | 37
    | 38
    | 39
    | 40
    | 41
    | 42
    | 43
    | 44
    | 45
    | 46
    | 47
    | 48
    | 49
    | 50
    | 51
    | 52
    | 53
    | 54
    | 55
    | 56
    | 57
    | 58
    | 59
    | 60
    | 61
    | 62
    | 63
    | 64
    | 65
    | 66
    | 67
    | 68
    | 69
    | 70
    | 71
    | 72
    | 73;
  sourceInteractionDocuments?: VideoProjectSourceInteractionDocument[];
  sourceVoiceoverDocuments?: VideoProjectSourceVoiceoverDocument[];
  sourceAudioDocuments?: VideoProjectSourceAudioDocument[];
  commentDocuments?: import('../comments/types').VideoProjectCommentDocument[];
  textDocuments?: import('../text/types').VideoProjectTextDocument[];
  cameraFollowDefaults?: import('../camera/cursor-policy').CameraFollowSettings;
  id: string;
  name: string;
  source: VideoProjectSource;
  baseRecordingId: string | null;
  width: number;
  height: number;
  /** Inactive authored canvas offered as an ordinary resolution choice. */
  rememberedCanvas?: { width: number; height: number };
  fps: number;
  backgroundColor: string;
  sceneBackground?: VideoProjectSceneBackground;
  /** Final-canvas watermark; image references name a declared project material. */
  watermark?: import('../scene/watermark-types').QuickEditWatermarkSettings;
  /** Suppress the authored watermark without rewriting its selected mode. */
  watermarkEnabled?: false;
  /** Passive experimental metadata retained for recovery. Watermarks render on the final canvas. */
  watermarkSource?: { assetId: string; sourceInstanceId: string };
  /** Project-clock presentation after the complete visual and audio composition. */
  sceneEdges?: import('../scene/edge-fades').VideoProjectSceneEdges;
  /** Authored insertion recipes; existing timeline instances remain independent. */
  bookendPresets?: import('../scene/bookend-presets-types').VideoProjectBookendPresets;
  /** Whole-frame joins retain explicit ordinary media clip-edge anchors. */
  compositionJoins?: import('../scene/joins-types').VideoProjectCompositionJoin[];
  timelinePlacementMode: VideoTimelinePlacementMode;
  duration: number;
  createdAt: number;
  updatedAt: number;
  assets: VideoProjectAsset[];
  tracks: VideoProjectTrack[];
  clips: VideoProjectClip[];
  transitions?: VideoProjectTransition[];
  /** A separated pair retains its authored settings until its overlap returns. */
  inactiveTransitions?: VideoProjectTransition[];
  effectInstances?: VideoProjectEffectInstance[];
  effectSnapshots?: VideoProjectEffectSnapshot[];
  objectTracks?: VideoObjectTrack[];
  utilityLanes?: VideoProjectUtilityLanes;
  motionRegions?: VideoProjectMotionRegion[];
  /** Authored focus geometry never replaces retained recording samples. */
  actionFeedback?: import('../action-feedback/types').VideoProjectActionFeedback[];
  cursorFocusPath?: import('../cursor-focus-path/types').CursorFocusPath;
  cursorTrack: VideoProjectCursorTrack | null;
  actionEvents: VideoProjectActionEvent[];
  actionPresentation?: VideoProjectActionPresentation;
}

/** Source seconds on a moving clip, elapsed seconds on an inserted hold.
 * Missing families inherit current clip settings. Null explicitly turns a family off.
 */
export interface VideoSourceStyle {
  id: string;
  start: number;
  end: number;
  disabled?: true;
  background?: {
    fill: VideoProjectSceneBackground;
    layout: NonNullable<VideoProjectVideoClip['rememberedWindowLayout']>;
  };
  windowHeader?: NonNullable<VideoProjectVideoClip['windowHeader']> | null;
  sourceFilters?: NonNullable<VideoProjectVideoClip['sourceFilters']> | null;
  enter?: QuickEditSourceStyleTransition;
  exit?: QuickEditSourceStyleTransition;
}

/** Host owns editable text, geometry, placement and trim. This clock retains authored animation time. */
export type AnimatedTitle = Pick<
  ReviewAnnotationTextClip,
  | 'id'
  | 'parent'
  | 'clipToBox'
  | 'motionRotation'
  | 'enabled'
  | 'fontSize'
  | 'color'
  | 'appearance'
  | 'entrance'
  | 'exit'
  | 'loop'
> & {
  duration: number;
  offset: number;
  rate: number;
  dormant?: true;
};

export type AnimationClock = ReturnType<typeof projectReviewAnnotationEffect>;
