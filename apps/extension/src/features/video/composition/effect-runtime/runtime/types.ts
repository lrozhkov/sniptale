import type { GpuPreviewLayer } from '../../canvas/gpu-preview';
import type {
  VideoProjectEffectSnapshotAsset,
  VideoProjectEffectTarget,
} from '../../../project/effect-instance/types';

interface EffectRuntimeFrameDimensions {
  height: number;
  width: number;
}

export interface EffectRuntimeFramePlacement extends EffectRuntimeFrameDimensions {
  opacity: number;
  rotation: number;
  x: number;
  y: number;
}

type EffectRuntimeFrameTarget =
  | { kind: 'track'; trackId: string; clipIds: string[] }
  | { kind: 'video-group'; clipIds: string[] }
  | { clipId: string; kind: 'scene' }
  | {
      chainIndex: number;
      clipId: string;
      kind: 'clip';
      placement: EffectRuntimeFramePlacement;
    }
  | {
      kind: 'transition';
      leadingClipId: string;
      trailingClipId: string;
      transitionId: string;
    };

export interface EffectRuntimeFramePlan {
  /** Bitmap rectangle relative to the unrotated body, expressed as body-size ratios. */
  bitmapBounds?: { x: number; y: number; width: number; height: number };
  assets: readonly VideoProjectEffectSnapshotAsset[];
  controls: Readonly<Record<string, number | string>>;
  dimensions: EffectRuntimeFrameDimensions;
  documentSha256: string;
  documentSource: string;
  duration: number;
  effectInstanceId: string;
  fps: number;
  frameIndex: number;
  kind: 'standalone' | 'targetEffect' | 'transition';
  progress: number;
  renderDimensions: EffectRuntimeFrameDimensions;
  sceneScale?: { x: number; y: number };
  snapshotId: string;
  target: EffectRuntimeFrameTarget;
  time: number;
}

export interface EffectRuntimeRenderedFrame {
  bitmapBounds?: EffectRuntimeFramePlan['bitmapBounds'];
  bitmap: ImageBitmap;
  effectInstanceId: string;
  height: number;
  kind: EffectRuntimeFramePlan['kind'];
  logicalHeight: number;
  logicalWidth: number;
  snapshotId: string;
  target: EffectRuntimeFrameTarget;
  width: number;
}

export type EffectRuntimeRenderedFrameMap = ReadonlyMap<string, EffectRuntimeRenderedFrame>;

export interface EffectRuntimeRenderedComposition {
  framesByTime: ReadonlyMap<number, EffectRuntimeRenderedFrameMap>;
  overlayFrames: EffectRuntimeRenderedFrameMap;
  /** Prepare the requested exposure and release the previously consumed sampled rasters. */
  prepareVisualPass?(time: number): Promise<void>;
  /** Close retained rasters and refuse subsequent preparation, including late results. */
  dispose?(): void;
}

export function isSameEffectTarget(
  left: VideoProjectEffectTarget,
  right: VideoProjectEffectTarget
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'scene' || left.kind === 'video-group') return true;
  if (left.kind === 'track' && right.kind === 'track') return left.trackId === right.trackId;
  if (left.kind === 'clip' && right.kind === 'clip') return left.clipId === right.clipId;
  return (
    left.kind === 'transition' &&
    right.kind === 'transition' &&
    left.transitionId === right.transitionId
  );
}

/** Placement is independent of the concrete CPU bitmap or checked GPU scene representation. */
export type EffectRuntimeFrameMetadata = Omit<EffectRuntimeRenderedFrame, 'bitmap'>;
export interface EffectRuntimeGpuPreparedFrame extends EffectRuntimeFrameMetadata {
  /** Stable only while this owner retains the exact immutable bitmap contents. */
  rasterCache?: NonNullable<GpuPreviewLayer['cache']>;

  source: GpuPreviewLayer['source'];
  retain(): { release(): void };
  dispose(): void;
}
export interface EffectRuntimeGpuPreparedComposition {
  kind: 'gpu-scene';
  framesByTime: ReadonlyMap<number, ReadonlyMap<string, EffectRuntimeGpuPreparedFrame>>;
  overlayFrames: ReadonlyMap<string, EffectRuntimeGpuPreparedFrame>;
  prepareVisualPass?(time: number): Promise<void>;
  dispose(): void;
}
