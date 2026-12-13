import { resolveVideoSourceStyleFrame } from '../../../features/video/project/scene/source-style-frame';
import { sourceJoinAt, type SourceJoin } from './source-join';
import {
  resolveActiveVideoProjectCompositionJoinPlan,
  resolveVideoProjectCompositionJoinEndpoints,
} from '../../../features/video/project/scene/joins';
import type { VideoProjectCompositionJoinPlan } from '../../../features/video/project/scene/joins-types';
import type { VideoProject } from '../../../features/video/project/types';
import type { GlTransitionSelection } from '../../../features/video/project/transition/gl-catalog';
import type { GpuPreviewRasterProgram } from '../../../features/video/composition/canvas/gpu-preview-types';
import { hasCursorFollowingCameraAt } from '../../../features/video/composition/motion/camera-interval';
import { projectMotionSourcePhases } from '../../../features/video/project/motion/source-binding';
import {
  describeNativeAnnotationFrames,
  nativeCameraUsesDepth,
  nativeSceneGpuSupport,
  resolveNativeSceneRenderPasses,
  type UpcomingNativeEffectFrame,
} from './frame-plan';
import { acquireNativeSourceExposures, declareNativeSourceExposures } from './source-frames';
import { collectPreviewImageResourceDemand } from './image-resources';
import type { PreviewSceneRenderInput } from './types';
import { preloadNativeEffectTransport } from './effect-preparation';

type RangeFallback = 'first' | 'last';
type SamplePose = { time: number; fixed: boolean; fallback?: RangeFallback | undefined };
/** One output describes both the source samples and how their scenes compose. */
export type MaterializedOutputNode =
  | { kind: 'scene'; sourceJoin?: SourceJoin; time: number; fallback?: RangeFallback | undefined }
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
    const peer = times.find((sample) => sample !== time) ?? times[0]!;
    if (plan.boundary.scope === 'video')
      return {
        kind: 'scene',
        time,
        fallback: time < plan.seam ? 'last' : 'first',
        sourceJoin: sourceJoinAt(plan, time, time, endpoints ? peer : undefined)!,
      };
    return {
      kind: 'join',
      time,
      plan,
      inputs: times.map((sample) => {
        const source = materializedSampleSource(plan, cuts, sample);
        const sourceJoin = sourceJoinAt(plan, time, sample);
        if (sourceJoin)
          return {
            fixed: true,
            node: {
              kind: 'scene',
              time,
              sourceJoin,
              fallback: time < plan.seam ? 'last' : 'first',
            },
          };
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
    const peer = node.sourceJoin?.peerTime;
    if (peer !== undefined && peer !== node.time)
      visit(
        {
          kind: 'scene',
          time: peer,
          fallback: peer < node.sourceJoin!.plan.seam ? 'last' : 'first',
        },
        true
      );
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
  return leaves.flatMap((leaf) => {
    const style = resolveVideoSourceStyleFrame(projectAt(leaf.time), leaf.time);
    const views =
      style.edge && style.edge.transition.type !== 'fade-black' && style.from && style.to
        ? [style.from, style.to]
        : [style.project];
    return views.map((project, side) => ({
      ...leaf,
      style,
      side,
      passes: resolveNativeSceneRenderPasses({ ...input, project, currentTime: leaf.time }),
    }));
  });
}

function independentSourceDemands(
  input: PreviewSceneRenderInput,
  future: ReturnType<typeof describeNativeOutput>,
  occupiedTrees: readonly MaterializedOutputNode[]
) {
  if (!future.sources) return [];
  let independent = future.sources.demands;
  for (const tree of occupiedTrees) {
    const active = describeNativeOutput(input, tree, () => input.project).sources;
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

type NativeOutputProgram =
  | { kind: 'transition'; selection: GlTransitionSelection }
  | { kind: 'raster'; variant: GpuPreviewRasterProgram };

/** Current and future outputs resolve the same physical inputs and shader requirements. */
function describeNativeOutput(
  input: PreviewSceneRenderInput,
  root: MaterializedOutputNode,
  projectAt: (time: number) => VideoProject
) {
  const poses = sourcePoses(root);
  const exposures = resolveExposures(input, poses.leaves, projectAt);
  const frames = exposures.flatMap(({ passes }) => [
    passes.overlayFrame,
    ...passes.visualPasses.map((pass) => pass.frame),
  ]);
  const programs: NativeOutputProgram[] = transitionPrograms(root).map((selection) => ({
    kind: 'transition',
    selection,
  }));
  for (const frame of frames) {
    if (nativeCameraUsesDepth(frame.camera))
      programs.push({ kind: 'raster', variant: 'raster-effects' });
  }
  return {
    exposures,
    sources: declareNativeSourceExposures(input, exposures),
    programs,
    get cameraFacts() {
      return [...poses.times].some((time) => hasCursorFollowingCameraAt(projectAt(time), time));
    },
    get effectTransport() {
      return frames.some(({ effectRuntimePlans }) => effectRuntimePlans.length > 0);
    },
    frames,
    images: collectPreviewImageResourceDemand(frames),
    get annotations() {
      return exposures.flatMap(({ time, passes }) =>
        describeNativeAnnotationFrames(input, passes.overlayFrame, time, root.time)
      );
    },
  };
}

function annotationIdentity(frame: UpcomingNativeEffectFrame): string {
  return JSON.stringify([frame.layer.clipId, frame.plan.effectInstanceId]);
}

function transitionPrograms(node: MaterializedOutputNode): GlTransitionSelection[] {
  if (node.kind === 'scene') {
    const transition = node.sourceJoin?.plan.boundary.transition;
    return transition?.type === 'gl' ? [transition.selection] : [];
  }
  const transition = node.plan.boundary.transition;
  return [
    ...(transition?.type === 'gl' ? [transition.selection] : []),
    ...node.inputs.flatMap((input) => transitionPrograms(input.node)),
  ];
}

/** Declare upcoming source positions and programs to the mounted frame preparation queue. */
export function createNativeCompositionPreparation() {
  type Context = NonNullable<PreviewSceneRenderInput['effectPreparation']>['context'];
  let preparingAnnotation = false;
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
        images: Set<string>;
        annotations: Set<string>;
        cameraFacts: boolean;
        effectTransport: boolean;
      }
    | undefined;
  const clear = () => {
    scope?.controller.abort();
    scope = undefined;
  };
  return {
    clear,
    observe(
      input: PreviewSceneRenderInput,
      plans: readonly VideoProjectCompositionJoinPlan[],
      prepareCameraFacts?: (signal: AbortSignal) => Promise<unknown>
    ) {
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
        const times = input.project.clips.map((clip) => clip.startTime);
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
        for (const clip of input.project.clips) {
          const tick = Math.ceil(clip.startTime * fps - 1e-8);
          ticks.push((tick + 1) / fps);
        }
        // Phase entry may start at zero weight. Inspect the actual first and next output
        // sample of each projected interval edge, including the beginning of explicit links.
        for (const region of projectMotionSourcePhases(input.project).motionRegions ?? []) {
          if (region.sourceBinding?.dormant || region.duration <= 0) continue;
          for (const edge of [region.startTime, region.startTime + region.duration]) {
            const tick = Math.ceil(edge * fps - 1e-8);
            ticks.push(tick / fps, (tick + 1) / fps);
          }
        }
        const currentRoot = resolveMaterializedOutputTree(plans, fps, input.currentTime);
        const current = describeNativeOutput(input, currentRoot, () => input.project);
        scope = {
          context,
          runtime,
          device: input.gpuPreview,
          programs: new Set(),
          images: new Set(),
          annotations: new Set(current.annotations.map(annotationIdentity)),
          cameraFacts: !!prepareCameraFacts && current.cameraFacts,
          effectTransport: current.effectTransport,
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
        let future: ReturnType<typeof describeNativeOutput>;
        try {
          const tree = resolveMaterializedOutputTree(plans, fps, firstUse);
          future = describeNativeOutput(input, tree, () => input.project);
        } catch {
          // A bookend can have no sample at this cadence. Its error belongs to the requested frame.
          continue;
        }
        if (prepareCameraFacts && !interest.cameraFacts && future.cameraFacts) {
          interest.cameraFacts = true;
          context.queue.offer({
            key: prepareCameraFacts,
            scope: interest,
            firstUse,
            signal: interest.signal,
            tryStart: () => prepareCameraFacts(interest.signal),
          });
        }
        if (input.effectRuntimeExecutor && !interest.effectTransport && future.effectTransport) {
          interest.effectTransport = true;
          context.queue.offer({
            key: input.effectRuntimeExecutor,
            scope: interest,
            firstUse,
            signal: interest.signal,
            tryStart() {
              preloadNativeEffectTransport(input);
              return false;
            },
          });
        }
        const backend = input.gpuPreview?.acquireCompositionBackend;
        const prepareAnnotation = input.gpuPreview?.prepareAnnotation;
        if (backend && prepareAnnotation) {
          const upcoming = future.annotations.filter(
            (entry) => !interest.annotations.has(annotationIdentity(entry))
          );
          const first = upcoming[0];
          if (first) {
            let samples = upcoming;
            // A zero-phase sample can omit artwork which is visible on the following frame.
            if (
              upcoming.some((entry) => entry.plan.progress === 0) &&
              firstUse + 1 / fps < input.project.duration
            ) {
              const followingRoot = resolveMaterializedOutputTree(plans, fps, firstUse + 1 / fps);
              const following = describeNativeOutput(
                input,
                followingRoot,
                () => input.project
              ).annotations;
              samples = upcoming.map((entry) => {
                const next = following.find(
                  (candidate) => annotationIdentity(candidate) === annotationIdentity(entry)
                );
                return next && next.plan.progress > 0 ? { ...next, onset: firstUse } : entry;
              });
            }
            for (const entry of upcoming) interest.annotations.add(annotationIdentity(entry));
            const candidate = { ...samples[0]!, startupBatch: samples.slice(0, 4) };
            const deadline = new AbortController();
            const signal = AbortSignal.any([interest.signal, deadline.signal]);
            context.queue.offer({
              key: candidate,
              scope: interest,
              signal,
              firstUse,
              // The isolated worker prepares plans and pipeline descriptors; it does not
              // submit a presentation or reserve a physical GPU pixel producer.
              expire: () => deadline.abort(),
              tryStart() {
                if (preparingAnnotation) return undefined;
                preparingAnnotation = true;
                return (async () => {
                  const lease = await backend(signal);
                  try {
                    signal.throwIfAborted();
                    if (lease) await prepareAnnotation(input, lease.renderer, candidate, signal);
                  } finally {
                    lease?.release();
                  }
                })().finally(() => {
                  preparingAnnotation = false;
                });
              },
            });
          }
        }
        const futureImages = [...future.images.assets, ...future.images.headers.keys()].filter(
          (key) => !input.imageBank[key]?.complete && !interest.images.has(key)
        );
        if (futureImages.length && input.prepareImages) {
          for (const key of futureImages) interest.images.add(key);
          context.queue.offer({
            key: future.images,
            scope: interest,
            signal: interest.signal,
            firstUse,
            tryStart: () => input.prepareImages!(future.frames, interest.signal),
          });
        }
        if (backend) {
          for (const program of future.programs) {
            const key =
              program.kind === 'transition'
                ? 'gl:' + program.selection.name
                : 'raster:' + program.variant;
            if (interest.programs.has(key)) continue;
            interest.programs.add(key);
            context.queue.offer({
              key: program,
              scope: interest,
              signal: interest.signal,
              firstUse,
              async tryStart() {
                const lease = await backend(interest.signal);
                try {
                  interest.signal.throwIfAborted();
                  if (program.kind === 'transition')
                    await lease?.renderer.prepareGlTransition?.(program.selection, interest.signal);
                  else
                    await lease?.renderer.prepareRasterProgram?.(program.variant, interest.signal);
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
              future,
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
  const { exposures, sources } = describeNativeOutput(input, root, projectAt);
  if (!sources) return undefined;
  const acquired = await acquireNativeSourceExposures(input, exposures, input.currentTime, sources);
  if (!acquired) return undefined;
  return {
    root,
    projects: [...new Set(projects.values())],
    projectAt,
    canShareGpuDraw() {
      return exposures.every(
        ({ passes, style }) =>
          !style.edge &&
          nativeSceneGpuSupport(input, [
            passes.overlayFrame,
            ...passes.visualPasses.map((pass) => pass.frame),
          ]).independent
      );
    },
    leafAt(time: number, fallback: RangeFallback | undefined, side = 0) {
      const index = exposures.findIndex(
        (leaf) => leaf.time === time && leaf.fallback === fallback && leaf.side === side
      );
      const leaf = exposures[index];
      const frames = acquired.frames[index];
      if (!leaf || !frames) throw new Error('Unprepared composition source.');
      return { passes: leaf.passes, frames, style: leaf.style };
    },
    release: acquired.release,
  };
}
