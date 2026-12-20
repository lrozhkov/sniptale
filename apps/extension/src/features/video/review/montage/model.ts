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

/** Missing families inherit. An explicit null disables a header or filter stack. */
export interface AppearanceOverride {
  background?: QuickEditBackgroundSettings;
  windowHeader?: NonNullable<QuickEditSourceAppearance['windowHeader']> | null;
  sourceFilters?: NonNullable<QuickEditSourceAppearance['sourceFilters']> | null;
}

export interface SequenceStyle extends SequenceRange {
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
  /** Physical interval and its phase at attachment, including offsets inside holds. */
  anchor?: NonNullable<import('../visual-anchor').ReviewVisualPlacement['visualAnchor']>;
  time: 'material' | 'project';
  position: 'layer' | 'canvas';
  /** Omit to follow the same clip when it moves between tracks. */
  positionTrackId?: string;
}

export interface SequenceMediaSpan {
  sourceId: string;
  start: number;
  sourceStart: number;
  sourceEnd: number;
  rate: number;
  holds: readonly SequenceHold[];
}

export interface SequenceClip extends SequenceMediaSpan {
  id: string;
  occurrenceId: string;
  /** File seconds subtracted from the picture only. This never relocates a key or an edit. */
  syncOffset?: number;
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
  layout: SequenceLayout;
  placement: QuickEditWebcamPosition['placement'];
  crop?: QuickEditWebcamPosition['crop'];
  split?: QuickEditWebcamPosition['split'];
  splitFraming?: QuickEditWebcamPosition['splitFraming'];
  screenBehavior?: QuickEditWebcamPosition['screenBehavior'];
}

export interface SequencePositionKey extends SequencePosition {
  id: string;
  time: number;
  transition: QuickEditWebcamPosition['transition'];
}

export interface SequenceTrack {
  id: string;
  bindings?: readonly SequenceBinding[];
  locked: boolean;
  visible: boolean;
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

/** Authored output clock. Tracks paint in array order, independent of editor row order. */
export interface ReviewSequence {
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
  'lock',
  'speed',
  'background',
  'binding',
  'target',
  'move',
  'duplicate',
  'order',
  'delete-track',
  'clip-audio',
  'detach',
  'position',
  'remove-position',
  'sound',
  'track-audio',
  'remove-gain',
  'sync',
  'hidden',
  'decoration',
] as const;
export type SequenceAction = (typeof sequenceActions)[number];
