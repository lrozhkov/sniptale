import type { StoredSpeedRamp } from './speed-ramp';
import type { SequenceAction } from './montage/model';
import type { ReviewTransitionSettings } from './source-types';
export type { ReviewSource, ReviewTransitionSettings } from './source-types';
/** Commands move the existing history cursor without appending an operation. */
/** An exact selection uses a retained operation identity rather than a mutable array position. */
export type ReviewHistoryMove = 'undo' | 'redo' | 'start' | { entryId: string };

import type { Paint } from '@sniptale/foundation/paint';

/** Coordinates in the oriented intrinsic video, excluding player letterboxing. */
export interface ReviewRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ReviewAnchor =
  | { kind: 'point'; time: number }
  | { kind: 'range'; start: number; end: number };

export type ReviewNoteContext =
  | ReviewAnchor
  | { kind: 'project' }
  | {
      kind: 'element';
      type:
        | 'text'
        | 'title'
        | 'zoom'
        | 'edit'
        | 'voiceover'
        | 'music'
        | 'effect'
        | 'canvas-comment';
      id: string;
    };

export interface ReviewAnnotation {
  /** The source sample at the point or start of the task range follows this clip. */
  clipId?: string;
  id: string;
  text: string;
  anchor: ReviewNoteContext;
  region?: ReviewRegion;
  telemetryRef?: { kind: 'action' | 'signal' | 'cursor'; id: string };
}

interface ReviewEditRange {
  id: string;
  requestedStart: number;
  requestedEnd: number;
  start: number;
  end: number;
}

/** Display-clock seconds from the start of an inserted freeze. */
export type ReviewTransitionFreezeStart = { freezeId: string; offset: number };

/** Authored split and optional start independent of the source interval used as a fallback. */
export type ReviewTransitionPlacement = {
  split: number;
  freezeStart?: ReviewTransitionFreezeStart;
  displaySourceStart?: number;
};

/** A visual effect on retained source time with an independently authored internal seam. */
export type ReviewTransitionEdit = ReviewEditRange &
  ReviewTransitionPlacement & {
    kind: 'transition';
    effect:
      | Omit<Extract<ReviewTransitionSettings, { type: 'gl' }>, 'before' | 'after'>
      | Omit<Exclude<ReviewTransitionSettings, { type: 'gl' }>, 'before' | 'after'>;
  };

export type ReviewEdit =
  | ReviewTransitionEdit
  | (ReviewEditRange &
      (
        | { kind: 'cut'; transition?: ReviewTransitionSettings }
        | { kind: 'speed'; rate: number; audio: 'speed' | 'mute'; ramp?: StoredSpeedRamp }
        | {
            kind: 'freeze';
            /** Added project seconds; the original source interval stays empty. */
            duration: number;
            /** Exact original decoded frame interval, independent of preview raster size. */
            frameTime: number;
            frameDuration: number;
            /** Missing switches use the existing ripple behavior. */
            shiftCamera?: boolean;
            shiftAudio?: boolean;
          }
      ));

export type ReviewTimelineStep =
  | ReviewEdit
  | { kind: 'replace'; before: ReviewEdit; after: ReviewEdit | null };

export interface ReviewDocument {
  /** Required for montage baselines. Source-only projections have no authored tracks. */
  sequence?: import('./montage/model').ReviewSequence;
  annotations: ReviewAnnotation[];
  edits: ReviewEdit[];
  canvasComments: CanvasComment[];
  /** Derived advanced content; history `advancedContent` operations replay onto the baseline. */
  advancedContent: import('./advanced/types').QuickEditAdvancedContent;
}

/**
 * Overlay comment pinned to the final frame; times are seconds on the original video.
 * Content positions are normalized to the padded content area so zoom drags them along;
 * viewport positions are normalized to the output canvas and ignore the camera.
 * `annotationId` links an overlay to a saved annotation: the annotation owns the text,
 * the overlay only references it, so both stay one source of truth.
 */
export interface CanvasComment {
  id: string;
  annotationId?: string;
  text: string;
  start?: number;
  end?: number;
  visible: boolean;
  renderToVideo: boolean;
  attachment: 'content' | 'viewport';
  position: { x: number; y: number };
  /** Bubble placement relative to the anchor point; missing means above. */
  placement?: 'above' | 'below';
  /** Bubble surface colors and corner rounding. */
  style: {
    fillPaint: Paint;
    textColor: string;
    radius: number;
    width?: number;
    fontSize?: number;
    padding?: number;
  };
}

/** Commit-time anchor and timing preservation flags recorded on source edit operations. */
export interface ReviewEditPolicyFlags {
  /** Commit-time policy; absent on historical operations with fixed result-time focus. */
  preserveFocusAnchors?: true;
  /** New non-destructive policy; absent historical operations keep their recorded replay behavior. */
  preserveUnderCuts?: true;
  /** Retains the authored visual intervals when CUT changes. */
  preserveVisualAnchors?: true;
  /** Retains authored annotation text intervals when CUT changes; absent on legacy history. */
  preserveAnnotationTextAnchors?: true;
  /** Retains authored keyboard/mouse intervals when CUT changes; absent on legacy history. */
  preserveInteractionAnchors?: true;
  /** Retains authored camera points and visibility when Cut changes. */
  preserveWebcamAnchors?: true;
  /** Preserves whole voiceover records in source coordinates; playback alone is projected. */
  preserveVoiceoverAnchors?: true;
  /** Anchors non-hold music and imported voiceover clips across CUT changes; absent on legacy history. */
  preserveAudioAnchors?: true;
  /** Preserves result audio placed through Freeze intervals when Cut changes. */
  preserveHeldAudioAnchors?: true;
  /** Text follows native voiceover timing only for operations that record this policy. */
  preserveTextAnchors?: true;
  /** Result-time text keeps offsets inside inserted holds; absent on legacy history. */
  preserveResultText?: true;
  /** Limits result-clock retiming to text that overlaps an inserted hold. */
  preserveHeldResultText?: true;
  /** New Speed commands restore native sample timing before applying their absolute rate. */
  normalizeVoiceoverTempo?: true;
}

/** One atomic source edit deletion step inside an `editBatch` operation. */
export interface ReviewEditBatchDeleteStep {
  before: ReviewEdit;
  after: null;
}

/** One user commit; before/after values make linear undo deterministic after a restart. */
export type ReviewOperation = { id: string; at: number } & (
  | {
      target: 'sequence';
      action: SequenceAction;
      change: import('./montage/change').SequenceChange;
      /** An atomic content edit on the resulting timeline, stored only when it changed. */
      content?: {
        before: import('./advanced/types').QuickEditAdvancedContent;
        after: import('./advanced/types').QuickEditAdvancedContent;
      };
      before?: never;
      after?: never;
    }
  | { target: 'annotation'; before: ReviewAnnotation | null; after: ReviewAnnotation | null }
  | ({
      target: 'edit';
      before: ReviewEdit | null;
      after: ReviewEdit | null;
    } & ReviewEditPolicyFlags)
  | ({
      /** Atomic batch deletion of 2+ distinct source edits; single deletions stay `target: 'edit'`. */
      target: 'editBatch';
      before?: never;
      after?: never;
      operations: readonly ReviewEditBatchDeleteStep[];
    } & ReviewEditPolicyFlags)
  | ({
      /** Atomic mixed deletion of 1+ distinct source edits followed by an advancedContent change. */
      target: 'timelineDeleteBatch';
      edits: readonly ReviewEditBatchDeleteStep[];
      before: import('./advanced/types').QuickEditAdvancedContent;
      after: import('./advanced/types').QuickEditAdvancedContent;
    } & ReviewEditPolicyFlags)
  | ({
      /** Legacy insertions replay in order. A recut projects all replacements together. */
      target: 'timelineInsertBatch';
      edits: readonly ReviewTimelineStep[];
      before: import('./advanced/types').QuickEditAdvancedContent;
      after: import('./advanced/types').QuickEditAdvancedContent;
    } & ReviewEditPolicyFlags)
  | {
      target: 'canvasComment';
      before: CanvasComment | null;
      after: CanvasComment | null;
    }
  | {
      /** Master source gain only; ranges, mute bindings and other content stay in the document. */
      target: 'sourceAudio';
      before: Pick<import('./advanced/types').QuickEditOriginalAudio, 'muted' | 'volume'>;
      after: Pick<import('./advanced/types').QuickEditOriginalAudio, 'muted' | 'volume'>;
    }
  | {
      /** Whole-content advanced snapshot; `ui` chrome never travels through history. */
      target: 'advancedContent';
      before: import('./advanced/types').QuickEditAdvancedContent;
      after: import('./advanced/types').QuickEditAdvancedContent;
    }
);

/**
 * One active selection shared by Delete, the inspector, handles, and keyboard
 * navigation; not persistent content. Cut removal and lane deletion resolve
 * through the same owner, so a stale edit never hides behind a newer selection.
 */
export type ReviewSelection =
  | { kind: 'cursor-motion'; id: string; pointId?: string }
  | { kind: 'cursor-focus'; id: string; time: number }
  | { kind: 'none' }
  | { kind: 'webcam' }
  | { kind: 'webcam-position'; id: string }
  | { kind: 'webcam-hidden'; id: string }
  | { kind: 'telemetry'; ref: NonNullable<ReviewAnnotation['telemetryRef']> }
  | { kind: 'edit'; id: string }
  | { kind: 'source-style'; id: string }
  | { kind: 'annotation'; id: string }
  | { kind: 'annotation-effect'; id: string }
  | { kind: 'text'; id: string }
  | { kind: 'original-audio'; id: string }
  | { kind: 'zoom'; id: string; keyId?: string }
  | { kind: 'zoom-link'; id: string }
  | { kind: 'audio'; lane: 'voiceover' | 'music'; id: string };
