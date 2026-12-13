import type {
  VideoCompositionFrameSource,
  VideoCompositionMediaSource,
} from '../../../features/video/composition/draw/media-source';
import type { VideoProject } from '../../../features/video/project/types';
import type { VideoProjectCompositionJoinPlan } from '../../../features/video/project/scene/joins-types';
import { evaluateCompositionJoin } from '../../../features/video/project/scene/composition-join';
import { isClipActiveAtTime } from '../../../features/video/project/timeline/basics';
import { resolveClipLogicalLaneId } from '../../../features/video/project/timeline/logical-lanes';
import { createNativeGlTrackCanvas } from './gl-track-canvas';
import type { PreviewSceneSourceFrames } from './types';

export type SourceJoin = {
  plan: VideoProjectCompositionJoinPlan;
  time: number;
  peerTime?: number;
};

export function sourceJoinAt(
  plan: VideoProjectCompositionJoinPlan,
  time: number,
  sample: number,
  peer?: number
): SourceJoin | undefined {
  if (plan.boundary.scope === 'video')
    return { plan, time, ...(peer !== undefined ? { peerTime: peer } : {}) };
  if (plan.boundary.point && plan.boundary.point.clock !== 'splice' && time !== sample)
    return { plan, time, peerTime: sample };
  return undefined;
}

function sourceClip(project: VideoProject, plan: VideoProjectCompositionJoinPlan, time: number) {
  const clip = project.clips.find((item) => item.id === plan.boundary.clipId);
  if (clip?.type !== 'VIDEO') throw new Error('Missing source transition anchor.');
  if (isClipActiveAtTime(clip, time)) return clip;
  return project.clips.find(
    (other) =>
      other.type === 'VIDEO' &&
      other.assetId === clip.assetId &&
      other.trackId === clip.trackId &&
      resolveClipLogicalLaneId(other) === resolveClipLogicalLaneId(clip) &&
      (other.sourceInstanceId ?? other.id) === (clip.sourceInstanceId ?? clip.id) &&
      isClipActiveAtTime(other, time)
  );
}

/** The scene clock keeps moving. Only this placement borrows a retained source sample. */
export async function prepareSourceJoin(
  project: VideoProject,
  join: SourceJoin,
  current: PreviewSceneSourceFrames,
  peer: PreviewSceneSourceFrames | undefined,
  ownerDocument: Document,
  signal: AbortSignal
): Promise<PreviewSceneSourceFrames> {
  const { plan, time, peerTime } = join;
  let disposeRaster: (() => void) | undefined;
  const release = () => {
    disposeRaster?.();
    peer?.release();
    current.release();
  };
  try {
    signal.throwIfAborted();
    const clip = sourceClip(project, plan, time);
    const moving = clip && current.nominal.get(clip.id);
    // A hidden track contributes no pixels, even when the join is active.
    if (!clip || !moving) return { ...current, release };
    const other = peerTime === undefined ? undefined : sourceClip(project, plan, peerTime);
    const retained = other && peer?.nominal.get(other.id);
    if (peerTime !== undefined && !retained)
      throw new Error('Missing retained video transition frame.');
    let source = retained;
    if (plan.boundary.scope === 'video') {
      const raster = await blendSourceFrames(join, moving, retained, ownerDocument, signal);
      disposeRaster = raster.release;
      source = raster.source;
    }
    if (!source) throw new Error('Missing source transition frame.');
    const replace = <T extends VideoCompositionMediaSource>(media: ReadonlyMap<string, T>) => {
      const result = new Map<string, T | VideoCompositionFrameSource>(media);
      if (result.has(clip.id)) result.set(clip.id, source);
      return result;
    };
    // Canvas resolves every pass by source object identity. Keep original bindings
    // for other layers and register the replacement under the same lease.
    const bindings = new Map(current.bindings);
    const retainedBinding =
      peer && [...peer.bindings.values()].find((binding) => binding.source === source);
    if (bindings.size)
      bindings.set(
        'join:' + plan.boundary.id,
        retainedBinding ?? { source, target: time, timestamp: time }
      );
    const sampling = current.sampling;
    return {
      nominal: replace(current.nominal),
      bindings,
      media: (...args) => replace(current.media(...args)),
      ...(sampling
        ? {
            sampling(frame, at) {
              const pass = sampling(frame, at);
              return {
                ...pass,
                forDemand: (id) => replace(pass.forDemand(id)),
                effectMedia: (effect) => replace(pass.effectMedia(effect)),
              };
            },
          }
        : {}),
      release,
    };
  } catch (error) {
    release();
    throw error;
  }
}

async function blendSourceFrames(
  join: SourceJoin,
  moving: VideoCompositionFrameSource,
  retained: VideoCompositionFrameSource | undefined,
  ownerDocument: Document,
  signal: AbortSignal
) {
  const { plan, time } = join;
  const transition = plan.boundary.transition!;
  const blend = evaluateCompositionJoin(
    time,
    plan.seam,
    plan.before,
    plan.after,
    transition.type === 'gl' ? transition.easing : 'LINEAR'
  )!;
  const width = moving.sourceWidth,
    height = moving.sourceHeight;
  const left = blend.beforeSeam ? moving : retained;
  const right = blend.beforeSeam ? retained : moving;
  const renderer = createNativeGlTrackCanvas(ownerDocument);
  try {
    const raster = await renderer.render({
      width,
      height,
      ratio: width / height,
      signal,
      root:
        transition.type === 'gl'
          ? {
              kind: 'gl',
              junction: {
                id: plan.boundary.id,
                leadingClipId: 'left',
                trailingClipId: 'right',
                start: plan.seam - plan.before,
                selection: transition.selection,
                progress: blend.incoming,
              },
              before: { kind: 'state', clipIds: ['left'] },
              after: { kind: 'state', clipIds: ['right'] },
            }
          : { kind: 'state', clipIds: [] },
      async paintState({ context }, ids) {
        if (transition.type === 'gl') {
          (ids[0] === 'left' ? left : right)!.draw(context, 0, 0, width, height);
          return;
        }
        context.save();
        try {
          if (transition.type === 'dissolve') {
            left!.draw(context, 0, 0, width, height);
            context.globalAlpha = blend.incoming;
            right!.draw(context, 0, 0, width, height);
          } else {
            moving.draw(context, 0, 0, width, height);
            context.globalAlpha = blend.black;
            context.fillStyle = transition.color ?? '#000000';
            context.fillRect(0, 0, width, height);
          }
        } finally {
          context.restore();
        }
      },
    });
    const source: VideoCompositionFrameSource = {
      sourceWidth: width,
      sourceHeight: height,
      draw: (ctx, x, y, w, h) => ctx.drawImage(raster.canvas, x, y, w, h),
      toVideoFrame: () => new VideoFrame(raster.canvas, { timestamp: Math.round(time * 1e6) }),
    };
    return { source, release: () => raster.release() };
  } finally {
    renderer.dispose();
  }
}
