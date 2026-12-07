import type {
  GpuPreviewGroup,
  GpuPreviewLayer,
  GpuPreviewRenderer,
} from '../../../features/video/composition/canvas/gpu-preview';
import { evaluateCompositionJoin } from '../../../features/video/project/scene/composition-join';
import type { VideoProjectCompositionJoinPlan } from '../../../features/video/project/scene/joins-types';
import type { MaterializedOutputNode } from './materializer-join-plan';
import type { VideoEditorPreviewRasterSize } from './types';

type Size = VideoEditorPreviewRasterSize;
type Source = GpuPreviewLayer['source'];
type Scene = Extract<MaterializedOutputNode, { kind: 'scene' }>;
type Consume = (source: Source) => Promise<void>;
type FixedInput = {
  renderer: GpuPreviewRenderer;
  plan: VideoProjectCompositionJoinPlan;
  index: number;
  time: number;
  source: Source;
  readers: number;
  release(): void;
};

/** Place a completed subscene over the whole join raster in its original orientation. */
export function materializedSourceLayer(source: Source, size: Size): GpuPreviewLayer {
  return {
    source,
    rect: { x: 0, y: 0, ...size },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    clampSourceEdges: ['left', 'top', 'right', 'bottom'],
  };
}

/** Preserve the authored cut or bookend blend on either retained or live scene inputs. */
export function materializedGpuBlend(
  plan: VideoProjectCompositionJoinPlan,
  weight: number,
  outgoing: Source,
  incoming: Source,
  size: Size
): GpuPreviewGroup {
  const gl = plan.boundary.transition?.type === 'gl' ? plan.boundary.transition : undefined;
  const over = gl || plan.boundary.sampling === 'cut';
  return {
    kind: 'group',
    output: size,
    logical: size,
    ...(gl
      ? {
          composition: {
            kind: 'gl-transition',
            selection: gl.selection,
            progress: weight,
          } as const,
        }
      : {}),
    layers: [
      { ...materializedSourceLayer(outgoing, size), opacity: over ? 1 : 1 - weight },
      {
        ...materializedSourceLayer(incoming, size),
        opacity: gl ? 1 : weight,
        blend: over ? 'over' : 'add',
      },
    ],
  };
}

/** Retain only stationary inputs. A live child stays borrowed until its enclosing GPU draw completes. */
export function createMaterializedGpuGraph(
  size: Size,
  colorLayer: (color: string, opacity: number) => GpuPreviewLayer
) {
  const retained = new Set<FixedInput>();
  let version = 0;
  let latest = 0;
  const retire = (entry: FixedInput) => {
    if (retained.delete(entry) && !entry.readers) entry.release();
  };
  return {
    clear() {
      version++;
      for (const entry of retained) retire(entry);
    },
    retireUnused() {
      latest++;
      for (const entry of retained) retire(entry);
    },
    async draw(
      root: MaterializedOutputNode,
      renderer: GpuPreviewRenderer,
      signal: AbortSignal,
      withScene: (node: Scene, consume: Consume) => Promise<void>,
      present: Consume
    ) {
      const currentVersion = version;
      const request = ++latest;
      const used = new Set<FixedInput>();
      const borrow = (entry: FixedInput) => {
        if (!used.has(entry)) {
          used.add(entry);
          entry.readers++;
        }
        return entry.source;
      };
      const check = () => {
        signal.throwIfAborted();
        if (version !== currentVersion) throw new DOMException('Composition changed', 'AbortError');
      };
      const withSource = async (node: MaterializedOutputNode, consume: Consume): Promise<void> => {
        check();
        if (node.kind === 'scene') return withScene(node, consume);
        const transition = node.plan.boundary.transition!;
        const blend = evaluateCompositionJoin(
          node.time,
          node.plan.seam,
          node.plan.before,
          node.plan.after,
          transition.type === 'gl' ? transition.easing : 'LINEAR'
        )!;
        const sources: Source[] = [];
        let moving: number | undefined;
        // A cut owns one moving side. Prepare the held side before borrowing the moving scene's draw slot.
        for (const [index, input] of node.inputs.entries()) {
          const cached = [...retained].find(
            (entry) =>
              entry.plan === node.plan &&
              entry.renderer === renderer &&
              entry.index === index &&
              entry.time === input.node.time
          );
          if (cached) {
            sources[index] = borrow(cached);
            continue;
          }
          if (!input.fixed) {
            moving = index;
            continue;
          }
          await withSource(input.node, async (source) => {
            const group =
              'kind' in source &&
              source.kind === 'group' &&
              !source.composition &&
              source.output.width === size.width &&
              source.output.height === size.height
                ? source
                : undefined;
            const request = {
              output: size,
              logical: group?.logical ?? size,
              layers: group?.layers ?? [materializedSourceLayer(source, size)],
              signal,
            };
            const material = renderer.renderMaterial
              ? await renderer.renderMaterial(request)
              : await renderer
                  .render(request)
                  .then((bitmap) => ({ source: bitmap, release: () => bitmap.close() }));
            try {
              check();
            } catch (error) {
              material.release();
              throw error;
            }
            const entry = {
              plan: node.plan,
              renderer,
              index,
              time: input.node.time,
              readers: 0,
              ...material,
            };
            retained.add(entry);
            sources[index] = borrow(entry);
          });
        }
        const mix = () => {
          check();
          if (transition.type !== 'fade-black')
            return consume(
              materializedGpuBlend(node.plan, blend.incoming, sources[0]!, sources[1]!, size)
            );
          const layers = [materializedSourceLayer(sources[0]!, size)];
          if (blend.black > 0) layers.push(colorLayer(transition.color ?? '#000000', blend.black));
          return consume({ kind: 'group', output: size, logical: size, layers });
        };
        if (moving === undefined) return mix();
        const index = moving;
        await withSource(node.inputs[index]!.node, (source) => {
          sources[index] = source;
          return mix();
        });
      };
      try {
        await withSource(root, (source) => {
          // A continuous stream can start its next frame before any earlier fence settles.
          if (latest === request) for (const entry of retained) if (!used.has(entry)) retire(entry);
          return present(source);
        });
        check();
      } catch (error) {
        if (latest === request) for (const entry of used) retire(entry);
        throw error;
      } finally {
        for (const entry of used) {
          entry.readers--;
          if (!entry.readers && !retained.has(entry)) entry.release();
        }
      }
    },
  };
}
