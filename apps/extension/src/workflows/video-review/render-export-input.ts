import type { ReviewSequenceExecution } from './sequence-frames';
import type { ReviewExportCheckpointIdentity } from './export-checkpoints';
import type { ReviewRecordingRenderSource } from './recording-render';
import type { VideoSample } from 'mediabunny';
import type { SeekableAssetObjectWriter } from '../../composition/persistence/assets';
import type { VideoProjectExportTimeEstimate } from '../../features/video/project/types/export';
import type { VideoExportSampleWindow } from '../../features/video/project/export/size-estimate';
import type { ReviewEdit } from '../../features/video/review/types';
import type { ReviewTimeSegment } from '../../features/video/review/time-segment';
import type { QuickEditAdvancedState } from '../../features/video/review/advanced/types';
import type { CanvasCommentExport } from '../../features/video/review/comments';
import type { ReviewClickCue } from '../../features/video/review/click-animation';
import type { ReviewKeyCue } from '../../features/video/review/key-animation';
import type { ReviewMediaIndex, ReviewRenderSettings } from './media-index';
import type { ReviewExportClipPlan } from './audio-render';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';

/** Caller-owned inputs shared by ordinary and presentation frame export. */
export interface ReviewFrameExportInput {
  recordingHistory?: ReviewRecordingRenderSource;
  /** Full immutable export only; probes and adaptive exports never retain rendered chunks. */
  checkpoint?: ReviewExportCheckpointIdentity;
  cursorFacts?: {
    facts:
      | import('../../features/video/review/advanced/cursor-focus-path').ReviewCursorFacts
      | null;
    source: { width: number; height: number; duration: number };
  };
  keyCues?: readonly ReviewKeyCue[] | undefined;
  clickCues?: readonly ReviewClickCue[];
  renderSettings?: ReviewRenderSettings | undefined;
  /** Read-only bounded probe sink; bypasses muxing, audio rendering and writer use. */
  frameProbe?: {
    windows?: readonly VideoExportSampleWindow[];
    add(sample: VideoSample): Promise<void>;
  };
  montage?: ReviewSequenceExecution;
  file: Blob;
  index: ReviewMediaIndex;
  /** Fragment-local edits; `fragmentOffset` maps local time back to global output time. */
  edits: readonly ReviewEdit[];
  /** Full source edits keep standalone transition timing across temporary fragment cuts. */
  transitionFragment?: { edits: readonly ReviewEdit[]; offset: number };
  /** Full document clocks preserve caption slots and annotation phase in fragments. */
  captionTimeMap?: readonly ReviewTimeSegment[];
  /** Immutable sources outside history; rendering never rereads the effect catalog. */
  effectSnapshots?: readonly ReviewAnnotationEffectSnapshot[];
  advanced: QuickEditAdvancedState;
  /** Text-resolved overlays; burning follows each comment's own renderToVideo flag. */
  comments?: readonly CanvasCommentExport[];
  fragmentOffset: number;
  /** Fragment exports may explicitly omit remembered intro/outro slots. */
  includeBookends?: boolean;
  writer: Pick<SeekableAssetObjectWriter, 'writeAt'>;
  signal: AbortSignal;
  provenance?: string;
  exportAudio?: ReviewExportClipPlan;
  readProjectAsset(assetId: string): Promise<Blob | null>;
  onProgress?(fraction: number): void;
  onCheckpointReuse?(): void;
  onTimeEstimate?(estimate: VideoProjectExportTimeEstimate | null): void;
}

/** Adapts the shared export source and decorations to the main composition owner. */
export function reviewPresentationMainInput(args: ReviewFrameExportInput) {
  return {
    ...(args.montage ? { montage: args.montage } : {}),
    file: args.file,
    index: args.index,
    edits: args.edits,
    ...(args.transitionFragment ? { transitionFragment: args.transitionFragment } : {}),
    ...(args.captionTimeMap ? { captionTimeMap: args.captionTimeMap } : {}),
    ...(args.effectSnapshots ? { effectSnapshots: args.effectSnapshots } : {}),
    fragmentOffset: args.fragmentOffset,
    readAsset: args.readProjectAsset,
    signal: args.signal,
    ...reviewFrameDecorations(args),
  };
}

export function reviewFrameDecorations(
  args: Pick<ReviewFrameExportInput, 'comments' | 'clickCues' | 'keyCues' | 'recordingHistory'>
) {
  return {
    ...(args.recordingHistory ? { recordingHistory: args.recordingHistory } : {}),
    ...(args.comments ? { comments: args.comments } : {}),
    ...(args.clickCues ? { clickCues: args.clickCues } : {}),
    ...(args.keyCues ? { keyCues: args.keyCues } : {}),
  };
}
