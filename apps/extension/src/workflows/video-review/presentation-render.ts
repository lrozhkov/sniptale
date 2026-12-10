import { createGlTransitionCanvas } from '../../features/video/composition/canvas/gl-transition';
import { createPresentationGpu } from './presentation-gpu';
import { resolveMediaFitFrame } from '../../features/video/project/window-geometry';
import type { GpuPreviewLayer } from '../../features/video/composition/canvas/gpu-preview';
import { drawCompositionColorOverlay } from '../../features/video/composition/canvas/scene-edges';
import { createCompositionJoinEndpoints } from '../../features/video/composition/canvas/join-endpoints';
import { evaluateCompositionJoin } from '../../features/video/project/scene/composition-join';
import { reviewWatermarkAssets } from './asset-bytes';
import type { InputAudioTrack } from 'mediabunny';
import type { QuickEditPresentationSettings } from '../../features/video/review/advanced/presentation';
import {
  iteratePresentationCandidates,
  planReviewPresentationSequence,
  presentationColorOpacity,
  presentationColor,
  presentationMainHoldTime,
  type PresentationCandidate,
  type PresentationJoin,
  type PresentationSequencePlan,
} from '../../features/video/review/presentation-sequence';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import type { RenderCanvasLease } from '../../features/video/composition/canvas/render-resources';
import {
  createReviewPresentationMain,
  type ReviewPresentationMainInput,
} from './presentation-main';
import { createReviewPresentationMedia } from './presentation-media';
import { createWatermarkRenderer } from '../../features/video/composition/canvas/watermark';
import { createPreviewRenderResources } from './preview-render-resources';

type Main = Awaited<ReturnType<typeof createReviewPresentationMain>>;
type Media = Awaited<ReturnType<typeof createReviewPresentationMedia>>;
type Watermark = Awaited<ReturnType<typeof createWatermarkRenderer>>;

/** Frozen planner output and the matching main composition snapshot. */
export interface ReviewPresentationRendererInput {
  plan: PresentationSequencePlan;
  renderer?: import('../../features/video/preview/preferences').VideoPreviewRenderer;
  allowDirectGpuOutput?: boolean;
  maximumLeasedFrames?: 1 | 2;
  maximumInFlight?: 1 | 2;
  settings: QuickEditPresentationSettings;
  main: ReviewPresentationMainInput;
}

type PresentationFrameLease =
  | (RenderCanvasLease & { outputKind?: 'canvas2d' })
  | {
      canvas: HTMLCanvasElement;
      context?: undefined;
      outputKind: 'gpu-surface';
      release(): void;
    };

/** Shared full-export and sparse-seam renderer; caller releases each frame before requesting another. */
export async function createReviewPresentationRenderer(args: ReviewPresentationRendererInput) {
  const plan = matchingPlan(args);
  const owner = new PresentationRenderer(args, plan);
  try {
    await owner.open();
    return {
      render: owner.render.bind(owner),
      /** Borrowed tracks expire on renderer disposal, cancellation or terminal render failure. */
      audioTracks: owner.audioTracks,
      dispose: owner.dispose,
    };
  } catch (error) {
    owner.dispose();
    throw error;
  }
}

function matchingPlan(args: ReviewPresentationRendererInput): PresentationSequencePlan {
  args.main.signal.throwIfAborted();
  const duration =
    buildReviewTimeMap(args.main.index.duration, args.main.edits).at(-1)?.resultEnd ?? 0;
  const result = planReviewPresentationSequence({
    settings: args.settings,
    mainDuration: duration,
    fragmentOffset: args.main.fragmentOffset,
    includeBookends: args.plan.includeBookends,
    rate: args.plan.rate,
  });
  // Plans are the canonical DTO returned by the pure planner, never independently assembled timelines.
  if (!result.ok || JSON.stringify(result.plan) !== JSON.stringify(args.plan))
    throw new Error('Presentation plan does not match its composition snapshot');
  const { canonical, backing } = args.main.dimensions;
  if (
    ![canonical.width, canonical.height].every((value) => Number.isFinite(value) && value > 0) ||
    ![backing.width, backing.height].every((value) => Number.isSafeInteger(value) && value > 0)
  )
    throw new Error('Invalid presentation dimensions');
  return result.plan;
}

function assertCandidate(plan: PresentationSequencePlan, candidate: PresentationCandidate) {
  const segment = plan.segments.find((entry) => entry.name === candidate.segment);
  if (
    !segment ||
    !Number.isSafeInteger(candidate.tick) ||
    candidate.tick < segment.startTick ||
    candidate.tick >= segment.endTick
  )
    throw new Error('Candidate is outside the presentation plan');
  // Restrict iteration to one tick while retaining the original segment origin and global lattice.
  const expected = iteratePresentationCandidates({
    ...plan,
    segments: [{ ...segment, startTick: candidate.tick, endTick: candidate.tick + 1 }],
  })
    [Symbol.iterator]()
    .next();
  if (expected.done || JSON.stringify(candidate) !== JSON.stringify(expected.value))
    throw new Error('Candidate does not match the presentation lattice');
}

class PresentationRenderer {
  readonly audioTracks: {
    main: InputAudioTrack | null;
    intro: InputAudioTrack | null;
    outro: InputAudioTrack | null;
  } = {
    main: null,
    intro: null,
    outro: null,
  };
  private readonly controller = new AbortController();
  // Child canvases can remain borrowed after their render completes, until the outer GPU fence.
  private readonly children = new AbortController();
  private readonly owned: { dispose(): void }[] = [];
  private readonly resources;
  private readonly holdTime: number;
  private main: Main | null = null;
  private readonly media: Partial<Record<'intro' | 'outro', Media>> = {};
  private watermark: Watermark | null = null;
  private readonly maxFronts: 1 | 2;
  private readonly maxInFlight: 1 | 2;
  private readonly fronts = new Set<PresentationFrameLease>();
  private readonly joinEndpoints;
  private disposed = false;
  private retired = false;
  private exclusiveBusy = false;
  private activeMainDirectGpu = 0;
  private readonly admissionQueue: Array<() => boolean> = [];
  private readonly gpu;
  private glJoin: ReturnType<typeof createGlTransitionCanvas> | undefined;

  constructor(
    private readonly args: ReviewPresentationRendererInput,
    private readonly plan: PresentationSequencePlan
  ) {
    this.maxFronts = args.maximumLeasedFrames ?? 1;
    this.maxInFlight =
      args.maximumInFlight === 2 &&
      Boolean(args.allowDirectGpuOutput) &&
      (args.renderer ?? 'gpu') === 'gpu' &&
      !args.main.exportEnhancer
        ? 2
        : 1;
    this.gpu = (args.renderer ?? 'gpu') === 'gpu' ? createPresentationGpu() : null;
    const { backing } = args.main.dimensions;
    const extraFronts = this.maxFronts - 1;
    const hasGlJoin = plan.joins?.some((join) => join.type === 'gl') ?? false;
    const hasJoins = Boolean(plan.joins?.length);
    this.resources = createPreviewRenderResources({
      maximumCanvases: (hasJoins ? 4 : 1) + extraFronts,
      maximumManagedBytes:
        backing.width * backing.height * ((hasGlJoin ? 28 : hasJoins ? 16 : 4) + extraFronts * 4) +
        (hasGlJoin ? 32768 : 0),
    });
    this.joinEndpoints = createCompositionJoinEndpoints({
      resources: this.resources,
      size: backing,
      renderSample: (tick) => this.sampleEndpoint(tick),
      compose: async ({ context, outgoing, incoming, incomingWeight, signal }) =>
        (await this.gpu?.render({
          output: backing,
          context,
          signal,
          prepare: () => ({
            layers: [
              { ...this.layer(outgoing), opacity: 1 - incomingWeight },
              { ...this.layer(incoming), opacity: incomingWeight, blend: 'add' },
            ],
            release() {},
          }),
        })) ?? false,
    });
    this.holdTime = presentationMainHoldTime(plan);
    args.main.signal.addEventListener('abort', this.dispose, { once: true });
  }

  private assertLive(requestSignal?: AbortSignal) {
    this.args.main.signal.throwIfAborted();
    requestSignal?.throwIfAborted();
    this.controller.signal.throwIfAborted();
    if (this.disposed) throw new Error('Presentation renderer disposed');
  }

  private canEnterRender(parallelDirectGpu: boolean): boolean {
    if (parallelDirectGpu) {
      return (
        !this.exclusiveBusy &&
        this.activeMainDirectGpu < this.maxInFlight &&
        this.activeMainDirectGpu + this.fronts.size < 3
      );
    }
    return !this.exclusiveBusy && this.activeMainDirectGpu === 0 && this.fronts.size < 3;
  }

  private notifyAdmission() {
    while (this.admissionQueue.length > 0) {
      const head = this.admissionQueue[0]!;
      if (!head()) break;
    }
  }

  private admitParallelRender(
    parallelDirectGpu: boolean,
    requestSignal?: AbortSignal
  ): Promise<void> {
    if (this.admissionQueue.length === 0 && this.canEnterRender(parallelDirectGpu)) {
      if (parallelDirectGpu) this.activeMainDirectGpu += 1;
      else this.exclusiveBusy = true;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        const index = this.admissionQueue.indexOf(tryGrant);
        if (index !== -1) this.admissionQueue.splice(index, 1);
        requestSignal?.removeEventListener('abort', onAbort);
      };
      const fail = () => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          this.assertLive(requestSignal);
          reject(new Error('Presentation renderer disposed'));
        } catch (error) {
          reject(error);
        }
      };
      const onAbort = () => {
        fail();
        this.notifyAdmission();
      };
      const tryGrant = (): boolean => {
        if (settled) return true;
        if (
          this.disposed ||
          this.controller.signal.aborted ||
          this.args.main.signal.aborted ||
          requestSignal?.aborted
        ) {
          fail();
          return true;
        }
        if (!this.canEnterRender(parallelDirectGpu)) return false;
        settled = true;
        cleanup();
        if (parallelDirectGpu) this.activeMainDirectGpu += 1;
        else this.exclusiveBusy = true;
        resolve();
        return true;
      };
      this.admissionQueue.push(tryGrant);
      requestSignal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private adopt<T extends { dispose(): void }>(value: T): T {
    if (this.disposed) {
      value.dispose();
      this.assertLive();
    }
    this.owned.push(value);
    return value;
  }

  async open() {
    this.assertLive();
    const signal = this.children.signal;
    this.main = this.adopt(
      await createReviewPresentationMain({
        ...this.args.main,
        ...(this.maxFronts === 2 ? { maximumLeasedFrames: 2 } : {}),
        ...(this.maxInFlight === 2 ? { maximumInFlight: 2 } : {}),
        skipCameraSchedule: ({ timestampUs }) => {
          const type = this.joinAt(timestampUs)?.join.type;
          return type === 'dissolve' || type === 'gl';
        },
        renderer: this.args.renderer ?? 'gpu',
        signal,
      })
    );
    this.audioTracks.main = this.main.audioTrack;
    for (const name of ['intro', 'outro'] as const) {
      if (!this.plan.segments.some((segment) => segment.name === name)) continue;
      const slot = this.args.settings[name];
      if (slot.mode === 'none') throw new Error('Missing active presentation slot');
      const media = this.adopt(
        await createReviewPresentationMedia({
          slot,
          readAsset: this.args.main.readAsset,
          signal,
          output: this.args.main.dimensions.backing,
        })
      );
      this.media[name] = media;
      this.audioTracks[name] = media.audioTrack;
    }
    if (Object.keys(this.media).length)
      this.watermark = this.adopt(
        await createWatermarkRenderer(
          this.args.main.effective.watermark,
          this.args.main.dimensions.canonical,
          reviewWatermarkAssets(this.args.main.readAsset),
          signal
        )
      );
    this.assertLive();
  }

  async render(
    candidate: PresentationCandidate,
    requestSignal?: AbortSignal
  ): Promise<PresentationFrameLease> {
    this.assertLive(requestSignal);
    if (this.maxInFlight === 1) {
      if (this.exclusiveBusy || this.fronts.size >= this.maxFronts)
        throw new Error('Presentation frame is already leased');
    }
    assertCandidate(this.plan, candidate);
    const selected = this.joinAt(candidate.timestampUs);
    const join = selected?.join;
    const colors = [
      ...(selected && selected.join.type === 'fade-black'
        ? [{ opacity: selected.blend.black, color: selected.join.color ?? '#000000' }]
        : []),
      {
        opacity: presentationColorOpacity(this.plan, candidate.timestampUs),
        color: presentationColor(this.plan, candidate.timestampUs),
      },
    ].filter((color) => color.opacity > 0);
    const directGpu =
      candidate.segment === 'main' &&
      !selected &&
      colors.length === 0 &&
      !!this.args.allowDirectGpuOutput &&
      (this.args.renderer ?? 'gpu') === 'gpu' &&
      !this.args.main.exportEnhancer;
    const parallelDirectGpu = this.maxInFlight === 2 && directGpu;

    const onRequestAbort = requestSignal ? () => this.dispose() : undefined;
    if (requestSignal && onRequestAbort)
      requestSignal.addEventListener('abort', onRequestAbort, { once: true });

    let admitted = false;
    let output: PresentationFrameLease | undefined;
    try {
      if (this.maxInFlight === 2) {
        await this.admitParallelRender(parallelDirectGpu, requestSignal);
      } else {
        this.exclusiveBusy = true;
      }
      admitted = true;
      this.assertLive(requestSignal);
      if (join?.type !== 'dissolve' && join?.type !== 'gl') this.joinEndpoints.clear();
      if (selected?.join.type === 'gl')
        output = await this.gl(selected.join, selected.blend.incoming, requestSignal);
      else if (selected?.join.type === 'dissolve')
        output = await this.dissolve(selected.join, selected.blend.incoming, requestSignal);
      else {
        output = await this.renderContent(candidate, undefined, directGpu, requestSignal);
      }
      this.assertLive(requestSignal);
      if (colors.length) {
        const content = output;
        if (!content.context)
          throw new Error('Presentation color overlay requires a 2D canvas context');
        const rendered = await this.gpu?.render({
          output: this.args.main.dimensions.backing,
          context: content.context,
          signal: this.controller.signal,
          prepare: (primitives) => ({
            layers: [
              this.layer(content.canvas),
              ...colors.map((color) => primitives.color(color.color, color.opacity)),
            ],
            release() {},
          }),
        });
        this.assertLive(requestSignal);
        if (!rendered)
          for (const color of colors) this.drawColor(content.context, color.opacity, color.color);
      }
      const held = output;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        held.release();
        this.fronts.delete(lease);
        this.notifyAdmission();
        if (this.disposed && this.canRetire()) this.retire();
      };
      const lease: PresentationFrameLease =
        held.outputKind === 'gpu-surface'
          ? {
              canvas: held.canvas,
              outputKind: 'gpu-surface',
              release,
            }
          : {
              canvas: held.canvas,
              context: held.context,
              ...(held.outputKind ? { outputKind: held.outputKind } : {}),
              release,
            };
      this.fronts.add(lease);
      return lease;
    } catch (error) {
      output?.release();
      if (
        !parallelDirectGpu ||
        this.activeMainDirectGpu <= 1 ||
        this.args.main.signal.aborted ||
        requestSignal?.aborted
      ) {
        this.dispose();
      }
      throw error;
    } finally {
      if (requestSignal && onRequestAbort)
        requestSignal.removeEventListener('abort', onRequestAbort);
      if (admitted) {
        if (parallelDirectGpu) this.activeMainDirectGpu -= 1;
        else this.exclusiveBusy = false;
        this.notifyAdmission();
      }
      if (this.disposed && this.canRetire()) this.retire();
    }
  }

  private joinAt(timeUs: number) {
    for (const join of this.plan.joins ?? []) {
      const blend = evaluateCompositionJoin(
        timeUs,
        join.seamUs,
        join.beforeUs,
        join.afterUs,
        join.type === 'gl' ? join.easing : 'LINEAR'
      );
      if (blend) return { join, blend };
    }
    return null;
  }

  private renderContent(
    candidate: PresentationCandidate,
    cameraEndpoint: true,
    directGpu?: false,
    requestSignal?: AbortSignal
  ): Promise<RenderCanvasLease>;
  private renderContent(
    candidate: PresentationCandidate,
    cameraEndpoint?: true,
    directGpu?: boolean,
    requestSignal?: AbortSignal
  ): Promise<PresentationFrameLease>;
  private async renderContent(
    candidate: PresentationCandidate,
    cameraEndpoint?: true,
    directGpu = false,
    requestSignal?: AbortSignal
  ): Promise<PresentationFrameLease> {
    if (candidate.segment === 'main') {
      const options = {
        heldMainLocalTime: this.holdTime,
        ...(cameraEndpoint ? { cameraEndpoint } : {}),
        ...(directGpu && !cameraEndpoint ? { output: 'gpu-surface' as const } : {}),
        ...(requestSignal ? { signal: requestSignal } : {}),
      };
      return this.main!.render(candidate, options);
    }
    if (candidate.mapping.kind === 'main') throw new Error('Invalid bookend mapping');
    const frame = await this.media[candidate.segment]!.frame(candidate.mapping);
    let output: RenderCanvasLease | undefined;
    try {
      this.assertLive(requestSignal);
      output = this.resources.canvas('presentation-bookend', this.args.main.dimensions.backing);
      const target = output;
      const slot = this.args.settings[candidate.segment];
      if (slot.mode === 'none') throw new Error('Missing bookend placement');
      const framing = slot.mode === 'image' ? slot.image : slot.video;
      const source = slot.mode === 'image' ? slot.image : slot.video.source;
      const fit = resolveMediaFitFrame({
        source,
        output: this.args.main.dimensions.backing,
        fit: framing.fit,
        crop: framing.crop,
      });
      const rendered = await this.gpu?.render({
        output: this.args.main.dimensions.backing,
        context: target.context,
        signal: this.controller.signal,
        prepare: (primitives) => {
          const bitmap = frame.snapshot();
          try {
            return {
              layers: [
                primitives.color(framing.fillColor, 1),
                {
                  ...this.layer(bitmap),
                  rect: { x: fit.x, y: fit.y, width: fit.width, height: fit.height },
                },
                ...(this.watermark
                  ? [primitives.raster((context) => this.drawWatermark(context))]
                  : []),
              ],
              release: () => bitmap.close(),
            };
          } catch (error) {
            bitmap.close();
            throw error;
          }
        },
      });
      this.assertLive(requestSignal);
      if (!rendered) {
        frame.draw(target.context);
        this.drawWatermark(target.context);
      }
      return output;
    } catch (error) {
      output?.release();
      throw error;
    } finally {
      frame.release();
    }
  }

  private async sampleEndpoint(tick: number): Promise<RenderCanvasLease> {
    const candidate = iteratePresentationCandidates(this.plan, {
      startTick: tick,
      endTick: tick + 1,
    })
      [Symbol.iterator]()
      .next();
    if (candidate.done) throw new Error('Missing presentation transition endpoint');
    return this.renderContent(candidate.value, true);
  }

  private async gl(
    join: Extract<PresentationJoin, { type: 'gl' }>,
    progress: number,
    requestSignal?: AbortSignal
  ): Promise<RenderCanvasLease> {
    this.assertLive(requestSignal);
    const size = this.args.main.dimensions.backing;
    const output = this.resources.canvas('presentation-join', size);
    const signal = this.controller.signal;
    try {
      await this.joinEndpoints.withEndpoints(
        {
          key: join,
          outgoingTime: join.outgoingTick,
          incomingTime: join.incomingTick,
          incomingWeight: progress,
        },
        signal,
        async ({ outgoing, incoming }) => {
          const source = {
            kind: 'group' as const,
            output: size,
            logical: size,
            composition: { kind: 'gl-transition' as const, selection: join.selection, progress },
            layers: [this.layer(outgoing), this.layer(incoming)],
          };
          const rendered = await this.gpu?.render({
            output: size,
            context: output.context,
            signal,
            prepare: () => ({ layers: [this.layer(source)], release() {} }),
          });
          if (!rendered) {
            this.glJoin ??= createGlTransitionCanvas({
              ownerDocument: document,
              reserve: (bytes) => this.resources.bytes('presentation-gl-transition', bytes),
            });
            await this.glJoin.render({
              context: output.context,
              from: outgoing,
              to: incoming,
              ...size,
              selection: join.selection,
              progress,
              ratio: size.width / size.height,
              signal,
            });
          }
        }
      );
      this.assertLive(requestSignal);
      return output;
    } catch (error) {
      output.release();
      throw error;
    }
  }

  private async dissolve(
    join: PresentationJoin,
    incoming: number,
    requestSignal?: AbortSignal
  ): Promise<RenderCanvasLease> {
    this.assertLive(requestSignal);
    const output = this.resources.canvas('presentation-join', this.args.main.dimensions.backing);
    try {
      await this.joinEndpoints.draw(
        output.context,
        {
          key: join,
          outgoingTime: join.outgoingTick,
          incomingTime: join.incomingTick,
          incomingWeight: incoming,
        },
        this.controller.signal
      );
      this.assertLive(requestSignal);
      return output;
    } catch (error) {
      output.release();
      throw error;
    }
  }

  private drawWatermark(context: CanvasRenderingContext2D) {
    const { canonical, backing } = this.args.main.dimensions;
    context.save();
    try {
      context.setTransform(
        backing.width / canonical.width,
        0,
        0,
        backing.height / canonical.height,
        0,
        0
      );
      this.watermark?.draw(context);
    } finally {
      context.restore();
    }
  }

  private layer(source: GpuPreviewLayer['source']): GpuPreviewLayer {
    return {
      source,
      rect: { x: 0, y: 0, ...this.args.main.dimensions.backing },
      inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    };
  }

  private drawColor(context: CanvasRenderingContext2D, alpha: number, color: string) {
    const { backing } = this.args.main.dimensions;
    drawCompositionColorOverlay(context, alpha, color, {
      x: 0,
      y: 0,
      width: backing.width,
      height: backing.height,
    });
  }

  dispose = () => {
    if (this.disposed) return;
    this.disposed = true;
    this.args.main.signal.removeEventListener('abort', this.dispose);
    this.controller.abort();
    this.notifyAdmission();
    if (this.canRetire()) this.retire();
  };

  private hasActiveGpuFront() {
    for (const front of this.fronts) if (front.outputKind === 'gpu-surface') return true;
    return false;
  }

  private canRetire() {
    return (
      !this.exclusiveBusy &&
      this.activeMainDirectGpu === 0 &&
      (this.maxFronts === 1 || this.fronts.size === 0) &&
      !this.hasActiveGpuFront()
    );
  }

  private retire() {
    if (this.retired) return;
    this.retired = true;
    this.children.abort();
    this.gpu?.dispose();
    this.glJoin?.dispose();
    this.glJoin = undefined;
    for (const front of [...this.fronts]) front.release();
    this.fronts.clear();
    this.joinEndpoints.dispose();
    for (const owner of this.owned.splice(0).reverse()) owner.dispose();
    this.resources.dispose();
  }
}
