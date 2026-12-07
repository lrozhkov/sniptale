import {
  resolveActiveVideoProjectCompositionJoinPlan,
  resolveVideoProjectCompositionJoinEndpoints,
} from '../../../features/video/project/scene/joins';
import type { VideoProjectCompositionJoinPlan } from '../../../features/video/project/scene/joins-types';
import type { VideoProject } from '../../../features/video/project/types';
import type { GlTransitionSelection } from '../../../features/video/project/transition/gl-catalog';
import { nativeSceneGpuSupport, resolveNativeSceneRenderPasses } from './frame-plan';
import { acquireNativeSourceExposures, declareNativeSourceExposures } from './source-frames';
import type { PreviewSceneRenderInput } from './types';

type RangeFallback = 'first' | 'last';
type SamplePose = { time: number; fixed: boolean; fallback?: RangeFallback | undefined };
/** One output describes both the source samples and how their scenes compose. */
export type MaterializedOutputNode =
  | { kind: 'scene'; time: number; fallback?: RangeFallback | undefined }
  | {
      kind: 'join';
      time: number;
      plan: VideoProjectCompositionJoinPlan;
      inputs: readonly { fixed: boolean; node: MaterializedOutputNode }[];
    };

/** A two-source blend and a single-source color fade declare the same times they draw. */
export function materializedJoinEndpoints(
  plan: VideoProjectCompositionJoinPlan,
  fps: number,
  time: number
) {
  const type = plan.boundary.transition?.type;
  return type === 'gl' || type === 'dissolve'
    ? resolveVideoProjectCompositionJoinEndpoints(plan, fps, time)
    : undefined;
}

/** Presentation bookends can sample an inner cut. A source cut always samples the underlying scene. */
export function materializedSampleSource(
  parent: VideoProjectCompositionJoinPlan | undefined,
  cuts: readonly VideoProjectCompositionJoinPlan[],
  time: number
): { nested?: VideoProjectCompositionJoinPlan | undefined; fallback?: RangeFallback } {
  if (parent?.boundary.sampling === 'cut')
    return { fallback: time < parent.seam ? 'last' : 'first' };
  return { nested: resolveActiveVideoProjectCompositionJoinPlan(cuts, time) };
}

export function resolveMaterializedOutputTree(
  plans: readonly VideoProjectCompositionJoinPlan[],
  fps: number,
  outputTime: number
): MaterializedOutputNode {
  const cuts = plans.filter((plan) => plan.boundary.sampling === 'cut');
  const visit = (time: number, plan: VideoProjectCompositionJoinPlan): MaterializedOutputNode => {
    const endpoints = materializedJoinEndpoints(plan, fps, time);
    const times = endpoints ? [endpoints.outgoingTime, endpoints.incomingTime] : [time];
    return {
      kind: 'join',
      time,
      plan,
      inputs: times.map((sample) => {
        const source = materializedSampleSource(plan, cuts, sample);
        return {
          fixed: Boolean(endpoints && (plan.boundary.sampling !== 'cut' || time !== sample)),
          node: source.nested
            ? visit(sample, source.nested)
            : { kind: 'scene', time: sample, fallback: source.fallback },
        };
      }),
    };
  };
  const plan = resolveActiveVideoProjectCompositionJoinPlan(plans, outputTime);
  return plan ? visit(outputTime, plan) : { kind: 'scene', time: outputTime };
}

function sourcePoses(root: MaterializedOutputNode) {
  const times = new Set<number>();
  const leaves: SamplePose[] = [];
  const visit = (node: MaterializedOutputNode, held: boolean) => {
    times.add(node.time);
    if (node.kind === 'join') {
      for (const input of node.inputs) visit(input.node, held || input.fixed);
      return;
    }
    const previous = leaves.find(
      (leaf) => leaf.time === node.time && leaf.fallback === node.fallback
    );
    if (previous) previous.fixed &&= held;
    else leaves.push({ time: node.time, fallback: node.fallback, fixed: held });
  };
  visit(root, false);
  return { times, leaves };
}

function resolveExposures(
  input: PreviewSceneRenderInput,
  leaves: SamplePose[],
  projectAt: (time: number) => VideoProject
) {
  return leaves.map((leaf) => ({
    ...leaf,
    passes: resolveNativeSceneRenderPasses({
      ...input,
      project: projectAt(leaf.time),
      currentTime: leaf.time,
    }),
  }));
}

function independentSourceDemands(
  input: PreviewSceneRenderInput,
  futureTree: MaterializedOutputNode,
  occupiedTrees: readonly MaterializedOutputNode[]
) {
  const at = (root: MaterializedOutputNode) =>
    declareNativeSourceExposures(
      input,
      resolveExposures(input, sourcePoses(root).leaves, () => input.project)
    );
  const future = at(futureTree);
  if (!future) return [];
  let independent = future.demands;
  for (const tree of occupiedTrees) {
    const active = at(tree);
    if (!active) return [];
    independent = independent.filter(
      (demand) =>
        !active.demands.some(
          (existing) => existing.url === demand.url && existing.cursor === demand.cursor
        )
    );
  }
  return independent;
}

function transitionPrograms(node: MaterializedOutputNode): GlTransitionSelection[] {
  if (node.kind === 'scene') return [];
  const transition = node.plan.boundary.transition;
  return [
    ...(transition?.type === 'gl' ? [transition.selection] : []),
    ...node.inputs.flatMap((input) => transitionPrograms(input.node)),
  ];
}

/** Declare upcoming source positions and programs to the mounted frame preparation queue. */
export function createMaterializedJoinPreparation() {
  type Context = NonNullable<PreviewSceneRenderInput['effectPreparation']>['context'];
  let scope:
    | {
        context: Context;
        runtime: PreviewSceneRenderInput['sourceRuntime'];
        device: PreviewSceneRenderInput['gpuPreview'];
        controller: AbortController;
        signal: AbortSignal;
        fps: number;
        boundaries: { firstUse: number }[];
        next: number;
        lastTime: number;
        programs: Set<string>;
      }
    | undefined;
  const clear = () => {
    scope?.controller.abort();
    scope = undefined;
  };
  return {
    clear,
    observe(input: PreviewSceneRenderInput, plans: readonly VideoProjectCompositionJoinPlan[]) {
      const context = input.effectPreparation?.context;
      const runtime = input.sourceRuntime;
      if (!input.isPlaybackFrame || !context?.queue || context.signal.aborted) {
        clear();
        return;
      }
      const fps = input.sampleFps ?? input.project.fps;
      if (
        !scope ||
        scope.context !== context ||
        scope.runtime !== runtime ||
        scope.device !== input.gpuPreview ||
        scope.fps !== fps ||
        input.currentTime < scope.lastTime
      ) {
        clear();
        const controller = new AbortController();
        const times = input.project.clips
          .filter((clip) => clip.type === 'VIDEO')
          .map((clip) => clip.startTime);
        times.push(
          ...plans.flatMap((plan) =>
            plan.boundary.sampling === 'cut'
              ? [plan.seam - plan.before, plan.seam]
              : [plan.seam - plan.before]
          )
        );
        const ticks = times.map((time) => {
          const nearest = Math.round(time * fps);
          return (nearest / fps >= time ? nearest : nearest + 1) / fps;
        });
        scope = {
          context,
          runtime,
          device: input.gpuPreview,
          programs: new Set(),
          next: 0,
          fps,
          lastTime: input.currentTime,
          controller,
          signal: AbortSignal.any([controller.signal, context.signal]),
          boundaries: [...new Set(ticks)].sort((a, b) => a - b).map((firstUse) => ({ firstUse })),
        };
      }
      const interest = scope;
      interest.lastTime = input.currentTime;
      while (interest.next < interest.boundaries.length) {
        const boundary = interest.boundaries[interest.next]!;
        const firstUse = boundary.firstUse;
        if (firstUse > input.currentTime + 1) break;
        interest.next++;
        if (firstUse <= input.currentTime) continue;
        let futureTree: MaterializedOutputNode;
        try {
          futureTree = resolveMaterializedOutputTree(plans, fps, firstUse);
        } catch {
          // A bookend can have no sample at this cadence. Its error belongs to the requested frame.
          continue;
        }
        const backend = input.gpuPreview?.acquireCompositionBackend;
        if (backend) {
          for (const program of transitionPrograms(futureTree)) {
            if (interest.programs.has(program.name)) continue;
            interest.programs.add(program.name);
            context.queue.offer({
              key: program,
              scope: interest,
              signal: interest.signal,
              firstUse,
              async tryStart() {
                const lease = await backend(interest.signal);
                try {
                  interest.signal.throwIfAborted();
                  await lease?.renderer.prepareGlTransition?.(program, interest.signal);
                } finally {
                  lease?.release();
                }
              },
            });
          }
        }
        if (!runtime?.selected || !runtime.prefetch) continue;
        context.queue.offer({
          key: boundary,
          scope: interest,
          firstUse,
          signal: interest.signal,
          rendersPixels: true,
          tryStart() {
            // A later boundary cannot move a reader that is needed now or already starts earlier.
            const previousTick = (Math.round(firstUse * fps) - 1) / fps;
            const occupied = new Set([
              interest.lastTime,
              Math.max(interest.lastTime, previousTick),
            ]);
            const demands = independentSourceDemands(
              input,
              futureTree,
              [...occupied].map((time) => resolveMaterializedOutputTree(plans, fps, time))
            );
            return demands.length ? runtime.prefetch!(demands, interest.signal, firstUse) : false;
          },
        });
      }
    },
  };
}

/** Resolve every sampled scene before taking one lease on its physical sources at their first output use. */
export async function captureMaterializedSources(
  input: PreviewSceneRenderInput,
  plans: readonly VideoProjectCompositionJoinPlan[],
  fps: number,
  hydrate: (times: ReadonlySet<number>) => Promise<ReadonlyMap<number, VideoProject>>
) {
  const root = resolveMaterializedOutputTree(plans, fps, input.currentTime);
  const poses = sourcePoses(root);
  const projects = await hydrate(poses.times);
  const projectAt = (time: number) => {
    const project = projects.get(time);
    if (!project) throw new Error('Unprepared composition time.');
    return project;
  };
  const exposures = resolveExposures(input, poses.leaves, projectAt);
  const acquired = await acquireNativeSourceExposures(input, exposures, input.currentTime);
  if (!acquired) return undefined;
  return {
    root,
    projectAt,
    canShareGpuDraw() {
      return exposures.every(
        ({ passes }) =>
          nativeSceneGpuSupport(input, [
            passes.overlayFrame,
            ...passes.visualPasses.map((pass) => pass.frame),
          ]).independent
      );
    },
    leafAt(time: number, fallback: RangeFallback | undefined) {
      const index = exposures.findIndex((leaf) => leaf.time === time && leaf.fallback === fallback);
      const leaf = exposures[index];
      const frames = acquired.frames[index];
      if (!leaf || !frames) throw new Error('Unprepared composition source.');
      return { passes: leaf.passes, frames };
    },
    release: acquired.release,
  };
}
