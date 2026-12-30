import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';
import type {
  ReviewSpeechPhrase,
  ReviewSpeechProfile,
  ReviewSpeechWord,
} from './speech-transcript';

/** A field edit has one identity independent of idle and max-wait publication ticks. */
export interface ReviewTextTypingTarget {
  kind: 'text';
  fragmentId: string;
  field: 'text';
}

/** Provenance is descriptive, not an asset lease or authority to extract audio. */
export interface ReviewTextOrigin {
  kind: 'original' | 'voiceover';
  clipId?: string;
  /** Scope of original speech. Repeated insertions of a file are independently editable. */
  occurrenceId?: string;
  /** Native seconds of the recognized source, independent of the current placement. */
  start: number;
  end: number;
  words?: ReviewSpeechWord[];
}

/** Caption sizes are fractions of the final frame height, independent of camera zoom. */
export interface ReviewCaptionStyle {
  /** Older projects use the original bundled Golos Text stack. */
  font?: LibraryFont;
  position: 'top' | 'bottom';
  /** Distance from the selected edge as a fraction of frame height. Older styles use 5%. */
  margin?: number;
  fontSize: number;
  color: string;
  background: string;
}

export interface ReviewCaptionSettings {
  enabled: boolean;
  style: ReviewCaptionStyle;
}

/** Words, start and end share the declared clock; revision counts content changes only. */
export interface ReviewTextFragment extends ReviewSpeechPhrase {
  timeDomain: 'source' | 'result';
  /** Native text placement uses the voiceover timing rules; provenance remains descriptive. */
  sourceAnchor?: {
    duration: number;
    spans: import('./time-segment').QuickEditVoiceoverAnchor[];
    /** Word seconds relative to the retained native text interval. */
    words?: ReviewSpeechWord[];
  };
  /** Derived for display and rendering only. Physical samples and words stay on the original clock. */
  materialTime?: readonly import('./time-segment').ReviewTimeSegment[];
  timingRevision: number;
  showInVideo: boolean;
  style?: ReviewCaptionStyle;
  origin?: ReviewTextOrigin;
  /** Multiple descriptive sources after an explicitly permitted script rewrite. */
  origins?: ReviewTextOrigin[];
  language?: string;
  variantId?: string;
  derivedFrom?: string[];
}

/** Standalone authored text; audio clips and their lifetimes are independent. */
export interface ReviewTextDocument {
  version: 1;
  fragments: ReviewTextFragment[];
}

/** Immutable association retained by an ordinary voiceover clip, even after text deletion. */
export interface ReviewVoiceTextSnapshot {
  kind: 'ai' | 'microphone' | 'gallery';
  textId: string;
  /** Scope of the original sound to attenuate. Never a media lookup key. */
  occurrenceId?: string;
  revision: number;
  timingRevision: number;
  text: string;
  start: number;
  end: number;
  timeDomain: 'source' | 'result';
  profile?: ReviewSpeechProfile;
}

export type ReviewTextEditResult =
  | { ok: true; document: ReviewTextDocument }
  | { ok: false; reason: 'stale' | 'invalid' | 'alignment' | 'gap' };
