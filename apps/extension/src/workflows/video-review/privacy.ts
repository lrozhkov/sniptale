import { protectRecording, privacyRegionsAt } from '../../features/video/composition/draw/privacy';
import type { VideoCompositionFrameSource } from '../../features/video/composition/draw/media-source';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import { fitQuickEditSourceCrop } from '../../features/video/review/advanced/canvas';
import { previousInstant } from '../../features/video/review/montage/clock';
import type { PreviewScene } from './preview-scene';
import {
  reviewCutTransitionResultTimes,
  type ReviewTransitionFrames,
  type ReviewTransitionSample,
} from './cut-transition-frames';

type Source = Pick<VideoCompositionFrameSource, 'draw'> & {
  backing: { width: number; height: number };
  timestamp?: number;
  prepare?(signal: AbortSignal): Promise<void>;
  videoFrame?(): VideoFrame;
};

type Transition = {
  blend: Parameters<typeof reviewCutTransitionResultTimes>[0];
  frames: ReviewTransitionFrames;
  resultOffset?: number;
};

/** Media is borrowed. Only the protected rasters and their GPU uploads belong to this draw. */
export async function protectPreviewInputs(
  scene: PreviewScene,
  input: { source: Source; resultTime: number; transition?: Transition },
  resources: RenderResources,
  signal: AbortSignal
) {
  const annotations = scene.annotationEffects;
  if (
    !annotations?.lane.enabled ||
    !annotations.lane.shapeClips?.some((clip) => clip.enabled && clip.privacy)
  )
    return;
  const releases: (() => void)[] = [];
  const release = () => {
    for (const free of releases.reverse()) free();
  };
  const { source, transition, resultTime } = input;
  const crop = scene.canvas?.crop
    ? fitQuickEditSourceCrop(scene.source, scene.canvas, scene.canvas.crop)
    : undefined;
  const regionsAt = (time: number) =>
    privacyRegionsAt(annotations.lane, time, annotations.segments);
  function raster(
    sample: Pick<Source, 'draw' | 'timestamp'>,
    time: number,
    regions = regionsAt(time)
  ) {
    if (!regions.length) return;
    const lease = protectRecording(sample, scene.source, regions, resources, crop);
    releases.push(() => lease.release());
    const draw: Source['draw'] = (ctx, x, y, w, h) => ctx.drawImage(lease.canvas, x, y, w, h);
    const upload = () =>
      new VideoFrame(lease.canvas, { timestamp: Math.round((sample.timestamp ?? time) * 1e6) });
    return { draw, upload };
  }
  function endpoint(
    sample: ReviewTransitionSample,
    time: number,
    borrowed?: number
  ): ReviewTransitionSample {
    const regions = regionsAt(time);
    if (borrowed !== undefined && borrowed !== time) regions.push(...regionsAt(borrowed));
    const safe = raster(sample, time, regions);
    if (!safe) return sample;
    return {
      draw: safe.draw,
      timestamp: sample.timestamp,
      ...(sample.toVideoFrame ? { toVideoFrame: safe.upload } : {}),
      close() {},
    };
  }
  try {
    const current = regionsAt(resultTime);
    if (current.length) await source.prepare?.(signal);
    signal.throwIfAborted();
    const safe = raster(source, resultTime, current);
    let primary = source;
    if (safe) {
      let borrowed: VideoFrame | undefined;
      releases.push(() => borrowed?.close());
      primary = {
        draw: safe.draw,
        backing: scene.source,
        ...(source.timestamp !== undefined ? { timestamp: source.timestamp } : {}),
        ...(source.videoFrame ? { videoFrame: () => (borrowed ??= safe.upload()) } : {}),
      };
    }
    let sides: Transition | undefined;
    if (transition) {
      const times = reviewCutTransitionResultTimes(
        transition.blend,
        resultTime,
        transition.resultOffset
      );
      if (!times) throw Error('Privacy transition time unavailable.');
      // A standalone split keeps the camera on the current clock. Its fixed media
      // endpoint still needs any additional protection authored on the opposite side.
      const { plan, beforeSeam } = transition.blend;
      const split = plan.sourceSplit !== undefined && plan.type !== 'fade-black';
      const seam = plan.seam + (transition.resultOffset ?? 0);
      sides = {
        ...transition,
        frames: {
          left: endpoint(
            transition.frames.left,
            times[0],
            split && !beforeSeam && seam > 0 ? previousInstant(seam) : undefined
          ),
          right: endpoint(
            transition.frames.right,
            times[1] ?? times[0],
            split && beforeSeam ? seam : undefined
          ),
        },
      };
    }
    return { source: primary, ...(sides ? { transition: sides } : {}), release };
  } catch (error) {
    release();
    throw error;
  }
}
