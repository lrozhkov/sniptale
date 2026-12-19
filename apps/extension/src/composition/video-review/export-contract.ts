import { z } from 'zod';
import { VideoResolutionPreset, VideoQuality } from '@sniptale/runtime-contracts/video/types/types';
import type { ReviewExportReceipt } from '../../workflows/video-review/export-lifecycle';
import type { VideoProjectExportTimeEstimate } from '../../features/video/project/types/export';
export const settings = z.strictObject({
  format: z.enum(['mp4', 'webm']).optional(),
  codec: z.enum(['avc', 'hevc', 'vp8', 'vp9']).optional(),
  resolution: z.enum(VideoResolutionPreset).optional(),
  quality: z.enum(VideoQuality).optional(),
  detailEnhancement: z.enum(['off', 'bicubic-sharpen', 'clark-x2']).optional(),
  frameRate: z.literal([0, 24, 30, 60]),
  frameRateMode: z.enum(['constant', 'adaptive']).optional(),
});
const range = z.strictObject({ start: z.number().nonnegative(), end: z.number().positive() });
export const request = z.strictObject({
  destination: z.enum(['download', 'gallery', 'preview']),
  settings,
  selection: range.extend({ kind: z.literal('range'), result: range.optional() }).optional(),
});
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
};

export type ReviewSelectionPreviewResult = {
  file: File;
  receipt: ReviewExportReceipt;
  /** Admitted output size for initial modal layout; decoded intrinsic size takes precedence. */
  outputDimensions?: { width: number; height: number };
};

export type ReviewSelectionPreviewOptions = {
  signal: AbortSignal;
  onProgress?(percent: number): void;
  onTimeEstimate?(estimate: VideoProjectExportTimeEstimate | null): void;
};

export interface VideoClient {
  call<T>(input: unknown): Promise<T>;
  version(): string;
}
