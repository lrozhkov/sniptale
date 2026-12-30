import { z } from 'zod';
import { renderIntentSchema } from '@sniptale/runtime-contracts/video/render-jobs';
import {
  reviewEncoderCodecs,
  isReviewOutputCodec,
} from '../../features/video/review/output-codecs';
import { VideoResolutionPreset, VideoQuality } from '@sniptale/runtime-contracts/video/types/types';
import type { ReviewExportReceipt } from '../../workflows/video-review/export-lifecycle';
import type { VideoProjectExportTimeEstimate } from '../../features/video/project/types/export';
import {
  MATERIAL_ANIMATION_FPS_OPTIONS,
  MATERIAL_ANIMATION_MAX_DURATION_SECONDS,
  MATERIAL_ANIMATION_MAX_HEIGHT,
  MATERIAL_ANIMATION_MAX_WIDTH,
  MATERIAL_ANIMATION_RESOLUTIONS,
  type MaterialAnimationFormat,
  type MaterialAnimationFps,
  type MaterialAnimationResolution,
  type MaterialExportKind,
  type MaterialExportRequest,
} from '../../workflows/video-review/material-export';

export {
  MATERIAL_ANIMATION_FPS_OPTIONS,
  MATERIAL_ANIMATION_MAX_DURATION_SECONDS,
  MATERIAL_ANIMATION_MAX_HEIGHT,
  MATERIAL_ANIMATION_MAX_WIDTH,
  MATERIAL_ANIMATION_RESOLUTIONS,
};
export type {
  MaterialAnimationFormat,
  MaterialAnimationFps,
  MaterialAnimationResolution,
  MaterialExportKind,
  MaterialExportRequest,
};

export type ExportMode = 'video' | MaterialExportKind;

const settings = z
  .strictObject({
    format: z.enum(['mp4', 'webm']).exactOptional(),
    codec: z.enum(reviewEncoderCodecs).exactOptional(),
    resolution: z.enum(VideoResolutionPreset).exactOptional(),
    quality: z.enum(VideoQuality).exactOptional(),
    detailEnhancement: z.enum(['off', 'bicubic-sharpen', 'clark-x2']).exactOptional(),
    frameRate: z.literal([0, 24, 30, 60]),
    frameRateMode: z.literal('constant').exactOptional(),
  })
  .refine(
    (value) => !value.format || !value.codec || isReviewOutputCodec(value.format, value.codec)
  );

/** Store only the editable choices. The planner resolves capabilities for each new project. */
const savedPreset = z
  .strictObject({
    version: z.literal(1),
    preset: renderIntentSchema.shape.preset.unwrap(),
    targetBytes: renderIntentSchema.shape.targetBytes,
    settings,
  })
  .refine(
    ({ preset, targetBytes }) => renderIntentSchema.safeParse({ preset, targetBytes }).success
  )
  .refine(({ preset, settings }) => {
    if (preset === 'size') return settings.quality === undefined;
    if (preset !== 'compatible') return true;
    return (
      (!settings.format || settings.format === 'mp4') &&
      (!settings.codec || settings.codec === 'avc')
    );
  });

export type SavedRenderPreset = z.infer<typeof savedPreset>;

export function parseSavedRenderPreset(value: unknown): SavedRenderPreset | null {
  const parsed = savedPreset.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Connected pages can select browser profiles only. Desktop requires its own trusted action. */
const render = renderIntentSchema
  .refine(
    (intent) => !intent.provider || intent.provider === 'auto' || intent.provider === 'browser'
  )
  .exactOptional();

export const exportQuery = z.strictObject({
  action: z.enum(['codecs', 'estimate']),
  settings,
  render,
});

const range = z.strictObject({ start: z.number().nonnegative(), end: z.number().positive() });
const selectionRange = range.extend({ kind: z.literal('range'), result: range.exactOptional() });

const materialFrameRequest = z.strictObject({
  kind: z.literal('frame'),
  /** Result timeline position in seconds. */
  time: z.number().nonnegative(),
  resolution: z.enum(VideoResolutionPreset).optional(),
});

const materialAudioRequest = z.strictObject({
  kind: z.literal('audio'),
  scope: z.enum(['full', 'selection']),
  selection: selectionRange.optional(),
});

const materialAnimationRequest = z.strictObject({
  kind: z.literal('animation'),
  format: z.enum(['gif', 'webp']),
  fps: z.literal([10, 15, 20]),
  resolution: z.enum(MATERIAL_ANIMATION_RESOLUTIONS),
  selection: selectionRange.optional(),
  /** Result-clock interval used when exporting without a timeline range selection. */
  resultRange: range.optional(),
});

const materialRequest = z.discriminatedUnion('kind', [
  materialFrameRequest,
  materialAudioRequest,
  materialAnimationRequest,
]);

const videoRequest = z.strictObject({
  destination: z.enum(['download', 'gallery', 'preview']),
  settings,
  render,
  selection: selectionRange.optional(),
});

const materialExportRequest = z.strictObject({
  destination: z.literal('download'),
  material: materialRequest,
});

export const request = z.union([videoRequest, materialExportRequest]);
export type ExportRequest = z.input<typeof request>;

export type ExportStatus = {
  id: string;
  version: string;
  request: ExportRequest;
  phase: 'exporting' | 'publishing' | 'ready' | 'cancelled' | 'failed';
  progress: number;
  estimate: VideoProjectExportTimeEstimate | null;
  receipt?: ReviewExportReceipt;
  retained?: { id: string; filename: string };
  dimensions?: { width: number; height: number };
  errorCode?: string | undefined;
};

/** A comparison freezes the two editable profiles, without any executor credentials. */
export type PreviewComparison = readonly [SavedRenderPreset, SavedRenderPreset];

export type ReviewPreviewSample = {
  file: File;
  receipt: ReviewExportReceipt;
  /** Admitted output size for initial modal layout; decoded intrinsic size takes precedence. */
  outputDimensions?: { width: number; height: number };
};

export type ReviewSelectionPreviewResult = ReviewPreviewSample & {
  comparison?: { profiles: PreviewComparison; second: ReviewPreviewSample };
};

export type ReviewSelectionPreviewOptions = {
  signal: AbortSignal;
  compare?: PreviewComparison;
  onProgress?(percent: number): void;
  onTimeEstimate?(estimate: VideoProjectExportTimeEstimate | null): void;
};

export interface VideoClient {
  call<T>(input: unknown): Promise<T>;
  version(): string;
}
