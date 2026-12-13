import { createGlTransitionCanvas } from '../../../features/video/composition/canvas/gl-transition';
import { drawCompositionColorOverlay } from '../../../features/video/composition/canvas/scene-edges';
import type { resolveVideoSourceStyleFrame } from '../../../features/video/project/scene/source-style-frame';
import type { VideoProject } from '../../../features/video/project/types';
import { createPreviewRenderResources } from '../../video-review/preview-render-resources';

type StyleFrame = ReturnType<typeof resolveVideoSourceStyleFrame>;

/** Endpoints paint the same media instant. The source join is already part of each view. */
export function createStyleRenderer(
  ownerDocument: Document,
  size: { width: number; height: number }
) {
  const resources = createPreviewRenderResources({
    maximumCanvases: 2,
    maximumManagedBytes: size.width * size.height * 24 + 32768,
    createCanvas: () => ownerDocument.createElement('canvas'),
  });
  let gl: ReturnType<typeof createGlTransitionCanvas> | undefined;
  return {
    dispose() {
      gl?.dispose();
      resources.dispose();
    },
    async draw<T>(
      frame: StyleFrame,
      target: CanvasRenderingContext2D,
      signal: AbortSignal,
      paint: (project: VideoProject, context: CanvasRenderingContext2D, side: 0 | 1) => Promise<T>
    ) {
      signal.throwIfAborted();
      const { edge, from, to } = frame;
      if (!edge || !from || !to) return paint(frame.project, target, 0);
      if (edge.transition.type === 'fade-black') {
        const result = await paint(frame.project, target, 0);
        signal.throwIfAborted();
        drawCompositionColorOverlay(target, edge.fadeOpacity, edge.transition.color ?? '#000000');
        return result;
      }
      const left = resources.canvas('style-outgoing', size);
      try {
        const right = resources.canvas('style-incoming', size);
        try {
          const first = await paint(from, left.context, 0);
          signal.throwIfAborted();
          const second = await paint(to, right.context, 1);
          signal.throwIfAborted();
          if (edge.transition.type === 'gl') {
            gl ??= createGlTransitionCanvas({
              ownerDocument,
              reserve: (bytes) => resources.bytes('style-gl', bytes),
            });
            await gl.render({
              context: target,
              from: left.canvas,
              to: right.canvas,
              width: size.width,
              height: size.height,
              selection: edge.transition.selection,
              progress: edge.progress,
              ratio: size.width / size.height,
              signal,
            });
          } else {
            target.save();
            try {
              target.setTransform(1, 0, 0, 1, 0, 0);
              target.globalAlpha = 1;
              target.globalCompositeOperation = 'copy';
              target.drawImage(left.canvas, 0, 0);
              target.globalCompositeOperation = 'source-over';
              target.globalAlpha = edge.progress;
              target.drawImage(right.canvas, 0, 0);
            } finally {
              target.restore();
            }
          }
          return edge.beforeMidpoint ? first : second;
        } finally {
          right.release();
        }
      } finally {
        left.release();
      }
    },
  };
}
