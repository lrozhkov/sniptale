import type { StoredSpeedRamp } from '../speed-ramp';
import type { MediaSourceCrop } from '../../project/media-crop';
import type {
  QuickEditBackgroundSettings,
  QuickEditOriginalAudio,
  QuickEditSourceAppearance,
  QuickEditSourceStyleTransition,
  QuickEditWebcam,
  QuickEditWebcamPosition,
} from '../advanced/types';
import type { ReviewSource, ReviewTransitionSettings } from '../source-types';

/** Resource identity is independent of the optional catalogue entry and each insertion. */
export interface SequenceSource extends ReviewSource {
  id: string;
  assetId: string;
  mediaId?: string;
  hasAudio: boolean;
  recording?: {
    id: string;
    groupId: string;
    role: 'display' | 'camera' | 'microphone' | 'system';
    startedAt?: number;
    sharedAudioId?: string;
  };
}

export interface SequenceRange {
  start: number;
  end: number;
}

export interface ProjectScene extends SequenceRange {
  id: string;
  title: string;
  chapter: boolean;
  excluded: boolean;
}
export const markerColors = ['blue', 'teal', 'gold', 'rose', 'violet'] as const;
export interface ProjectMarker {
  id: string;
  time: number;
  title: string;
  chapter: boolean;
  color: (typeof markerColors)[number];
  clipId?: string;
}
export interface ProjectStructure {
  scenes: readonly ProjectScene[];
  markers: readonly ProjectMarker[];
}

/** Missing families inherit. An explicit null disables a header or filter stack. */
export interface AppearanceOverride {
  background?: QuickEditBackgroundSettings;
  windowHeader?: NonNullable<QuickEditSourceAppearance['windowHeader']> | null;
  sourceFilters?: NonNullable<QuickEditSourceAppearance['sourceFilters']> | null;
}

export interface SequenceStyle extends SequenceRange {
  binding?: 'timeline' | 'recording';
  id: string;
  appearance: AppearanceOverride;
  enter?: QuickEditSourceStyleTransition;
  exit?: QuickEditSourceStyleTransition;
  /** Elapsed and remaining seconds of the original effect outside this piece. */
  phaseIn?: number;
  phaseOut?: number;
}

export interface SequenceJoin {
  leftId: string;
  rightId: string;
  settings: ReviewTransitionSettings;
}

export interface SequenceHold {
  id: string;
  /** Phase on the original hold, scoped to this occurrence even after its left half is removed. */
  origin?: { id: string; offset: number };
  at: number;
  frameTime: number;
  frameDuration: number;
  duration: number;
  shiftCamera: boolean;
  shiftAudio: boolean;
}

/** A version of the link to a local Review object. Content and resources stay with their owners. */
export interface SequenceBinding {
  id: string;
  kind: 'focus' | 'effect' | 'label' | 'shape' | 'cursor' | 'press' | 'caption';
  itemId: string;
  /** Physical clip spans, or remaining project spans for a layer spanning gaps after a ripple. */
  anchor?: NonNullable<import('../visual-anchor').ReviewVisualPlacement['visualAnchor']>;
  time: 'material' | 'project';
  position: 'layer' | 'canvas';
  /** Omit to follow the same clip when it moves between tracks. */
  positionTrackId?: string;
  /** Result seconds between the material and an independently slipped authored layer. */
  timingOffset?: number;
}

export interface SequenceMediaSpan {
  sourceId: string;
  start: number;
  sourceStart: number;
  sourceEnd: number;
  rate: number;
  ramp?: StoredSpeedRamp;
  holds: readonly SequenceHold[];
}

export const STILL_CLIP_SECONDS = 5;

export type ClipFollower = {
  kind: 'music' | 'voiceover' | 'sound' | 'caption';
  itemId: string;
  /** Clip-local point that owns the whole item across a split. */
  at: number;
};

/** Source fractions for crop and fit basis, window fractions for offsets and anchor targets. */
export interface ClipFraming {
  fit?: 'contain' | 'cover';
  crop?: MediaSourceCrop;
  basis?: MediaSourceCrop;
  scale?: number;
  offsetX?: number;
  offsetY?: number;
  anchor?: { x: number; y: number; atX: number; atY: number };
}

export interface SequenceClip extends SequenceMediaSpan {
  framing?: ClipFraming;
  followers?: readonly ClipFollower[];
  /** A static image is held for its entire result interval, including in basic mode. */
  still?: true;
  id: string;
  occurrenceId: string;
  /** File seconds subtracted from the picture only. This never relocates a key or an edit. */
  syncOffset?: number;
  /** Requested picture fades in result seconds. A configured join takes precedence. */
  fadeIn?: number;
  fadeOut?: number;
  bindings?: readonly SequenceBinding[];
  /** A ripple cut retains the material at its collapsed boundary for explicit recovery. */
  cut?: {
    id: string;
    mode: 'ripple' | 'background';
    /** Unsnapped selection on the result clock when the operation was accepted. First piece only. */
    requested?: SequenceRange;
    saved?: Pick<SequenceTrack, 'positions' | 'styles' | 'gains' | 'hidden'>;
  };
  appearance?: AppearanceOverride;
  audio?: {
    offset?: number;
    volume?: number;
    muted?: boolean;
    detached?: boolean;
    fadeIn?: number;
    fadeOut?: number;
    speedMode?: 'speed' | 'mute';
  };
}

export interface SequenceGain extends SequenceRange {
  id: string;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  phaseIn?: number;
  phaseOut?: number;
}

/** A transfer retains the sampled material, never a live reference to its former clip. */
export interface SequenceSound extends SequenceMediaSpan {
  fadeIn?: number;
  fadeOut?: number;
  id: string;
  lane: 'voiceover' | 'music';
  speedMode?: 'speed' | 'mute';
  /** File seconds consumed during earlier holds that kept playing the sound. */
  audioAdvance?: number;
  /** Exclusive file boundary of the continuous insertion before applying offset. */
  audioEnd?: number;
  offset: number;
  audio: QuickEditOriginalAudio;
  gains: readonly SequenceGain[];
}

export type SequenceLayout =
  | { kind: 'window' | 'full' }
  | { kind: 'pair'; partnerId: string }
  | { kind: 'grid' | 'column'; partnerIds: readonly string[]; ownerIndex?: number };

export interface SequencePosition {
  cameraHidden?: boolean;
  layout: SequenceLayout;
  placement: QuickEditWebcamPosition['placement'];
  crop?: QuickEditWebcamPosition['crop'];
  gridColumns?: number;
  lastRow?: 'start' | 'center' | 'end';
  columnLimit?: number;
  gridFlow?: 'auto' | 'rows' | 'columns';
  stripSide?: 'left' | 'right' | 'top' | 'bottom';
  split?: QuickEditWebcamPosition['split'];
  splitFraming?: QuickEditWebcamPosition['splitFraming'];
  screenBehavior?: QuickEditWebcamPosition['screenBehavior'];
}

export interface SequencePositionKey extends SequencePosition {
  id: string;
  time: number;
  transition: QuickEditWebcamPosition['transition'];
}

export const videoOutputLanes = [
  'zoom',
  'annotationEffects',
  'cursorMotion',
  'mouse',
  'keyboard',
] as const;
export type VideoOutputLane = (typeof videoOutputLanes)[number];

export interface WebcamLayout {
  enabled: boolean;
  position: SequencePosition;
  positions: readonly SequencePositionKey[];
  decoration: NonNullable<SequenceTrack['decoration']>;
}

export interface SequenceTrack {
  layerStyle?: Pick<import('../annotation-effects/layer-style').LayerStyle, 'blend' | 'mask'>;
  webcam?: WebcamLayout;
  name?: string;
  id: string;
  bindings?: readonly SequenceBinding[];
  locked: boolean;
  visible: boolean;
  styleHidden?: true;
  hiddenLanes?: readonly VideoOutputLane[];
  clips: readonly SequenceClip[];
  /** Vacant output time that keeps this track's background, including a trailing gap. */
  gaps?: readonly SequenceRange[];
  joins: readonly SequenceJoin[];
  appearance: QuickEditSourceAppearance;
  styles: readonly SequenceStyle[];
  position: SequencePosition;
  positions: readonly SequencePositionKey[];
  decoration?: Pick<QuickEditWebcam, 'appearance' | 'mirrored' | 'shadow' | 'shadowDirection'>;
  hidden: readonly SequenceRange[];
  audio: QuickEditOriginalAudio;
  gains: readonly SequenceGain[];
}

/** Items are keyed by video identity, independent of lane order. */
export interface FragmentMontage {
  clips: readonly (SequenceMediaSpan &
    Pick<SequenceClip, 'id' | 'occurrenceId' | 'syncOffset' | 'framing'>)[];
  joins: readonly SequenceJoin[];
}

export interface CompositionFragment {
  /** When present, start and end are on the captured track clock. */
  montage?: FragmentMontage;
  sourceId: string;
  start: number;
  end: number;
  mode: 'still' | 'hold' | 'repeat' | 'fit' | 'hide';
}

export interface CompositionItem {
  fragment?: CompositionFragment | null;
  id: string;
  position?: SequencePosition;
  decoration?: NonNullable<SequenceTrack['decoration']> | null;
  hidden?: boolean;
  fit?: 'contain' | 'cover';
  border?: { width: number; color: string };
}

export interface Carousel {
  visible?: number;
  mode: 'strip' | 'fan' | 'orbit';
  ids: readonly string[];
  centerId: string;
  direction: 'auto' | 'forward' | 'backward';
  vertical: boolean;
  loop: boolean;
  size: number;
  spacing: number;
  depth: number;
  angle: number;
  scale: number;
  dim: number;
  blur: number;
  tilt: number;
}

export interface CompositionScene {
  automatic?: boolean;
  carousel?: Carousel;
  /** An explicit null leaves single-video mode inherited from the project. */
  soloId?: string | null;
  items: readonly CompositionItem[];
  padding?: number;
  edges?: { left: number; right: number; top: number; bottom: number };
  gap?: number;
  rowGap?: number;
  order?: readonly string[];
  background?: QuickEditBackgroundSettings;
}

export type CompositionPoint = CompositionScene &
  Pick<SequencePositionKey, 'id' | 'time' | 'transition'> & {
    backgroundTransition?: { type: 'none' | 'ease-in-out'; duration: number };
  };

export interface SequenceComposition {
  /** Visual-only participants. They have no timeline clips or audio. */
  slots?: readonly string[];
  initial: CompositionScene;
  points: readonly CompositionPoint[];
}

/** Authored output clock. Tracks paint in array order, independent of editor row order. */
export interface ReviewSequence {
  /** Absent on legacy sequences whose layout follows the original recording. */
  canvasLayout?: true;
  /** Copied on insertion only. Absence preserves automatic composition framing. */
  defaultFit?: 'contain' | 'cover';
  structure?: ProjectStructure;
  composition?: SequenceComposition;
  /** Removing the last target does not turn its annotations into global overlays. */
  unplaced?: readonly Pick<SequenceBinding, 'kind' | 'itemId'>[];
  sources: readonly SequenceSource[];
  tracks: readonly SequenceTrack[];
  sounds: readonly SequenceSound[];
  backgrounds: readonly (SequenceRange & { id: string })[];
}

export type SequenceIds = () => string;

/** Persisted operation names are shared with the admission schema. */
export const sequenceActions = [
  'structure',
  'replace-source',
  'insert',
  'split',
  'trim',
  'remove',
  'cut',
  'restore',
  'hold',
  'update-hold',
  'shift',
  'appearance',
  'style',
  'remove-style',
  'split-style',
  'join',
  'gain',
  'visibility',
  'style-visibility',
  'lock',
  'speed',
  'background',
  'binding',
  'target',
  'move',
  'duplicate',
  'order',
  'add-track',
  'rename-track',
  'webcam-layout',
  'delete-track',
  'clip-audio',
  'detach',
  'composition',
  'position',
  'remove-position',
  'sound',
  'track-audio',
  'remove-gain',
  'sync',
  'clip-fade',
  'clip-framing',
  'framing-default',
  'canvas-layout',
  'hidden',
  'layer-style',
  'decoration',
] as const;
export type SequenceAction = (typeof sequenceActions)[number];
