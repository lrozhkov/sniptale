import {
  editingMaterialExtension,
  type EditingRequest,
} from '@sniptale/runtime-contracts/video/editing';
import {
  reviewPrivacyOutput,
  resolveQuickEditEffectiveState,
  resolveQuickEditEffectiveEdits,
  resolveQuickEditEffectiveFeatures,
} from '../../features/video/review/advanced/effective';
import { ReviewMaterialExportError } from '../../workflows/video-review/material-export';
import { renderAgentVideo } from './agent-render';
import { exportAgentMaterial, resultSelection, type ReportHistory } from './agent-export';
import {
  compositionCrops,
  compositionTracks,
} from '../../features/video/review/montage/composition';
import {
  hasRestrictedClipSource,
  projectSequenceVisuals,
} from '../../features/video/review/montage/materials';
import type { ReviewSequence, SequenceTrack } from '../../features/video/review/montage/model';
import { resolvePresentationSettings } from '../../features/video/review/advanced/presentation';
import type {
  QuickEditAdvancedContent,
  QuickEditAdvancedState,
} from '../../features/video/review/advanced/types';
import {
  iteratePresentationCandidates,
  planReviewPresentationSequence,
  presentationMainSampleTime,
} from '../../features/video/review/presentation-sequence';
import {
  physicalSegment,
  sourceFrameSlices,
  sourceMasks,
  checkSourceAccess,
} from '../../workflows/video-review/source-access';
import { createReviewFragment } from '../../features/video/review/fragment';
import { createAgentPreview } from './agent-preview';
import { QuickEditExportUnavailable } from '../../workflows/video-review/export-unavailable';
import { readReviewFreezeFrame, probeReviewVideo } from '../../workflows/video-review/freeze-frame';
import { buildReviewTimeMap, createReviewTimeMap } from '../../features/video/review/timeline';
import { durationOf } from '../../features/video/review/document';
import { sameReviewValue } from '../../features/video/review/history-value';
import { effectiveSequence } from '../../features/video/review/montage/output';
import { endsAt, sequenceDuration, spanSegments } from '../../features/video/review/montage/clock';
import { withAgentSource, type AgentMediaContext } from './agent-media';
import { addressableTrack } from './agent-sequence-edit';
import { fetchEditorResource } from '../../platform/runtime-messaging/standalone';
import {
  createMediaHubBackupExportOptions,
  exportMediaHubBackup,
} from '../../workflows/media-hub-backup';
import { createReviewExportDiagnostics } from '../../workflows/video-review/export-diagnostics';
import { exportReviewedVideo } from '../../workflows/video-review/export-lifecycle';
import { writeReviewFrames } from '../../workflows/video-review/render-export';
import { resolveReviewOutputProfile } from '../../workflows/video-review/render-settings';
import { withReviewProbe } from '../../composition/video-review/use-size-estimate';
export type OutputContext = AgentMediaContext & {
  audioAssets?: ReadonlyMap<
    string,
    import('../../composition/video-review/review-resources').ReviewAudioAsset
  >;
};

/** Full frame probes include the bookends. Editing coordinates stay relative to the main video. */
export function inspectFrameTimeline(
  advanced: QuickEditAdvancedState,
  mainDuration: number,
  exporter?: OutputContext['exporter']
) {
  if (!advanced.presentation || advanced.ui.mode !== 'advanced') return;
  const settings = resolvePresentationSettings(advanced.presentation);
  if (settings.intro.mode === 'none' && settings.outro.mode === 'none') return;
  if (!exporter?.index) return { error: 'indexing' };
  try {
    const { rate } = resolveReviewOutputProfile(exporter.index, advanced, exporter.renderSettings);
    const result = planReviewPresentationSequence({
      settings,
      mainDuration,
      fragmentOffset: 0,
      includeBookends: true,
      rate,
    });
    if (!result.ok) return { error: 'invalid-presentation' };
    return {
      duration: result.plan.totalDurationUs / 1e6,
      segments: result.plan.segments.map(({ name, startUs, endUs }) => ({
        name,
        start: startUs / 1e6,
        end: endUs / 1e6,
      })),
    };
  } catch {
    return { error: 'invalid-output-profile' };
  }
}

async function renderFrames(
  { resource, exporter }: OutputContext,
  times: number[],
  signal: AbortSignal,
  sheet: boolean,
  range?: { start: number; end: number },
  settings?: ExportOptions
) {
  const { index } = exporter;
  const renderSettings = settings ? outputSettings(exporter, settings) : exporter.renderSettings;
  if (!index || exporter.checkingCodecs) throw new Error('indexing');
  return withReviewProbe(resource, index, renderSettings, signal, async (input) => {
    const { fps, width, height, rate } = resolveReviewOutputProfile(
      index,
      input.advanced,
      renderSettings
    );
    if (!sheet && times.length * width * height > 10000000) throw new Error('frame-budget');
    const ticks = times.map((time) => Math.floor(time * fps + 1e-9));
    const unique = [...new Set(ticks)].sort((a, b) => a - b);
    const frames = new Map<number, { time: number; width: number; height: number; png: string }>();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('canvas-unavailable');
    const columns = Math.min(2, unique.length);
    const scale = Math.min(560 / width, 420 / height);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const samples = new Map<number, number>();
    if (sheet) {
      canvas.width = columns * w;
      canvas.height = Math.ceil(unique.length / columns) * (h + 26);
      context.fillStyle = '#15171a';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = 'white';
      context.font = '16px monospace';
    }
    const fragment = range
      ? createReviewFragment({
          selection: { kind: 'range', ...range, result: range },
          duration: index.duration,
          boundaries: index.boundaries,
          snapToKeyframes: false,
          edits: input.edits,
        })
      : null;
    if (range && !fragment) throw new Error('invalid-range');
    const fragmentOffset = fragment?.result.start ?? 0;
    if (input.advanced.annotationEffects?.shapeClips?.some((clip) => clip.privacy)) {
      const effective = resolveQuickEditEffectiveState(
        input.advanced,
        input.cursorFacts,
        input.montage?.sequence
      );
      const assertEnabled = (target: number | { start: number; end: number }) => {
        if (
          reviewPrivacyOutput(
            {
              advanced: input.advanced,
              effective,
              sequence: input.montage?.sequence,
              timeline: { edits: input.edits, duration: index.duration },
            },
            target
          ) === 'disabled'
        )
          throw new Error('privacy-disabled');
      };
      // A contact sheet for a selection shares the selection's admission. Full probes sample
      // individual output ticks, which may fall on a bookend or a held main frame.
      if (fragment) assertEnabled(fragment.result);
      else if (effective.presentation) {
        const plan = planReviewPresentationSequence({
          settings: effective.presentation,
          mainDuration: input.captionTimeMap?.at(-1)?.resultEnd ?? index.duration,
          fragmentOffset: 0,
          includeBookends: true,
          rate,
        });
        if (!plan.ok) throw new Error('invalid-presentation');
        for (const tick of unique) {
          if (tick >= plan.plan.candidateCount) throw new Error('invalid-range');
          for (const candidate of iteratePresentationCandidates(plan.plan, {
            startTick: tick,
            endTick: tick + 1,
          })) {
            const mainTime = presentationMainSampleTime(plan.plan, candidate);
            if (mainTime !== undefined) assertEnabled(mainTime);
          }
        }
      } else for (const tick of unique) assertEnabled(tick / fps);
    }
    await writeReviewFrames({
      ...input,
      edits: fragment?.edits ?? input.edits,
      fragmentOffset,
      ...(fragment?.edits.some((edit) => edit.kind === 'transition')
        ? { transitionFragment: { edits: input.edits, offset: fragmentOffset } }
        : {}),
      includeBookends: !fragment,
      writer: {
        writeAt: async () => {
          throw new Error('unexpected-write');
        },
      },
      frameProbe: {
        // Presentation timestamps round to microseconds. Center each window on a single output tick.
        windows: unique.map((tick) => ({
          start: Math.max(0, (tick - 0.25) / fps),
          end: (tick + 0.25) / fps,
        })),
        async add(sample) {
          signal.throwIfAborted();
          const frame = sample.toVideoFrame();
          try {
            if (sheet) {
              const tick = Math.round(sample.timestamp * fps);
              const index = unique.indexOf(tick);
              if (index < 0) return;
              const x = (index % columns) * w;
              const y = Math.floor(index / columns) * (h + 26);
              context.drawImage(frame, x, y, w, h);
              const time = fragmentOffset + sample.timestamp;
              context.fillText(time.toFixed(2) + ' s', x + 8, y + h + 19);
              samples.set(tick, time);
              return;
            }
            canvas.width = frame.displayWidth;
            canvas.height = frame.displayHeight;
            context.drawImage(frame, 0, 0);
            const png = canvas.toDataURL('image/png').split(',')[1];
            if (!png) throw new Error('frame-unavailable');
            frames.set(Math.round(sample.timestamp * fps), {
              time: sample.timestamp,
              width: canvas.width,
              height: canvas.height,
              png,
            });
          } finally {
            frame.close();
          }
        },
      },
    });
    if (sheet) {
      const times = unique.map((tick) => {
        const time = samples.get(tick);
        if (time === undefined) throw new Error('invalid-range');
        return time;
      });
      const png = canvas.toDataURL('image/png').split(',')[1];
      if (!png) throw new Error('frame-unavailable');
      return {
        fps,
        frames: [{ time: times[0]!, width: canvas.width, height: canvas.height, png, times }],
      };
    }
    return {
      fps,
      frames: ticks.map((tick) => {
        const frame = frames.get(tick);
        if (!frame) throw new Error('invalid-range');
        return frame;
      }),
    };
  });
}

function checkSourceTrack(
  sequence: ReviewSequence,
  track: SequenceTrack,
  content: QuickEditAdvancedContent,
  requested: number
) {
  const { webcam } = track;
  if (
    compositionCrops(sequence, track.id).length ||
    track.position.crop ||
    track.positions.some((point) => point.crop) ||
    track.clips.some((clip) => clip.cut?.saved?.positions.some((point) => point.crop)) ||
    (track.decoration?.appearance.zoom ?? 1) > 1 ||
    webcam?.position.crop ||
    webcam?.positions.some((point) => point.crop) ||
    (webcam?.decoration.appearance.zoom ?? 1) > 1
  )
    throw Error('protected-source:crop:ms:' + Math.round(requested * 1000));
  if (track.layerStyle?.mask)
    throw Error('protected-source:mask:ms:' + Math.round(requested * 1000));
  for (const appearance of [
    track.appearance,
    ...track.styles.map((style) => style.appearance),
    ...track.clips.flatMap((clip) => [
      clip.appearance,
      ...(clip.cut?.saved?.styles.map((style) => style.appearance) ?? []),
    ]),
  ]) {
    if (appearance?.sourceFilters)
      checkSourceAccess(
        { ...content, sourceFilters: appearance.sourceFilters },
        [],
        [],
        [],
        requested
      );
  }
}

function sequenceFrameUses(sequence: ReviewSequence, assetId: string, duration: number) {
  const ids = new Set(
    sequence.sources.filter((source) => source.assetId === assetId).map((source) => source.id)
  );
  const { composition } = sequence;
  const scenes = composition ? [composition.initial, ...composition.points] : [];
  const receivers = new Set<string>();
  const windows = scenes.flatMap((scene, index) => {
    const point = composition?.points[index - 1];
    return scene.items.flatMap(({ id, fragment }) => {
      if (
        !fragment ||
        (!ids.has(fragment.sourceId) &&
          !fragment.montage?.clips.some((clip) => ids.has(clip.sourceId)))
      )
        return [];
      receivers.add(id);
      // Fragments can loop, hold, or retime a captured montage. The receiving
      // layer keeps its own clock. Initial items can be inherited at later points.
      const start = point ? Math.max(0, point.time - point.transition.duration) : 0;
      const end = point ? (composition?.points[index]?.time ?? duration) : duration;
      return [{ start, end }];
    });
  });
  const tracks = compositionTracks(sequence).flatMap((track) => {
    const clips = track.clips.filter((clip) => ids.has(clip.sourceId));
    if (receivers.has(track.id)) return [track];
    return clips.length ? [{ ...track, clips }] : [];
  });
  const uses = tracks.flatMap((track) => {
    const before = new Map(track.joins.map((join) => [join.rightId, join.settings.before]));
    const after = new Map(track.joins.map((join) => [join.leftId, join.settings.after]));
    return track.clips
      .filter((clip) => !clip.cut && ids.has(clip.sourceId))
      .map((clip) => ({
        clip,
        parts: spanSegments(clip).map((part) => physicalSegment(part, clip.syncOffset)),
        before: before.get(clip.id),
        after: after.get(clip.id),
      }));
  });
  function project(frameTime: number, frameDuration: number) {
    const protection = [...windows];
    const resultSlices = uses.flatMap(({ clip, parts, before, after }) => {
      const slices = sourceFrameSlices(parts, frameTime, frameDuration);
      const end = slices.at(-1)?.end;
      // A join keeps the opposite endpoint visible while the style clock advances.
      if (before && slices[0]?.start === clip.start)
        protection.push({ start: clip.start - before, end: clip.start });
      if (after && end !== undefined && endsAt(clip, end))
        protection.push({ start: end, end: end + after });
      return slices;
    });
    return { resultSlices, protection };
  }
  return { tracks, project };
}

async function sourceFrames(
  { resource, exporter }: OutputContext,
  times: number[],
  signal: AbortSignal,
  sheet: boolean,
  sourceId?: string
) {
  const index = exporter.index?.physical ?? exporter.index;
  if (!index) throw new Error('indexing');
  const state = resource.session.getSnapshot();
  const { workspace } = state.snapshot;
  const sequence = state.document.sequence;
  const implicit = !sourceId && sequence ? addressableTrack(sequence) : undefined;
  const selected = sourceId ?? implicit?.clips[0]?.sourceId;
  const material = sequence?.sources.find((item) => item.id === selected);
  if (
    sequence &&
    (!material ||
      !sameReviewValue(material, resource.sequenceSource) ||
      !sequence.tracks.some((track) => track.clips.some((clip) => clip.sourceId === selected)))
  )
    throw Error('choose-source');
  const source = material ?? workspace.source;
  const sourceAssetId = material?.id ?? workspace.sourceAssetId;
  const width = index.width ?? source.width;
  const height = index.height ?? source.height;
  if (!sheet && times.length * width * height > 10000000) throw new Error('frame-budget');
  if (times.some((time) => time > source.duration)) throw new Error('invalid-range');
  const ordered = sheet ? [...new Set(times)].sort((a, b) => a - b) : times;
  const duration = durationOf(state.document, workspace.source);
  const segments = buildReviewTimeMap(duration, sequence ? [] : state.document.edits);
  // Keep authored local filters as well as the projected material bindings.
  const content = projectSequenceVisuals(sequence, state.document.advancedContent, true);
  const masks = sourceMasks(content, segments);
  if (sequence && material && hasRestrictedClipSource(sequence, material.assetId))
    throw Error('protected-source:crop:ms:' + Math.round(ordered[0]! * 1000));
  const uses = sequence && material && sequenceFrameUses(sequence, material.assetId, duration);
  if (sequence && uses)
    for (const track of uses.tracks) checkSourceTrack(sequence, track, content, ordered[0]!);
  const columns = sheet ? Math.min(2, ordered.length) : 1;
  const scale = sheet ? Math.min(560 / width, 420 / height) : 1;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w * columns;
  canvas.height = sheet ? Math.ceil(ordered.length / columns) * (h + 26) : h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas-unavailable');
  ctx.fillStyle = '#15171a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'white';
  ctx.font = '16px monospace';
  const picture = () => {
    const png = canvas.toDataURL('image/png').split(',')[1];
    if (!png) throw new Error('frame-unavailable');
    return { png, width: canvas.width, height: canvas.height };
  };
  const frames = [];
  const mapping = [];
  for (const [i, requested] of ordered.entries()) {
    const x = (i % columns) * w;
    const y = sheet ? Math.floor(i / columns) * (h + 26) : 0;
    const { frameTime, frameDuration } = await readReviewFreezeFrame(
      resource.file,
      requested,
      source.duration,
      signal,
      (sample) => sample.draw(ctx, x, y, w, h)
    );
    const { resultSlices, protection } = uses?.project(frameTime, frameDuration) ?? {
      resultSlices: sourceFrameSlices(segments, frameTime, frameDuration),
      protection: [],
    };
    checkSourceAccess(content, segments, masks, [...resultSlices, ...protection], requested);
    const sample = { requested, sourceTime: frameTime, resultSlices };
    mapping.push(sample);
    if (sheet) ctx.fillText(frameTime.toFixed(2) + ' s', x + 8, y + h + 19);
    else frames.push({ ...picture(), time: frameTime, mapping: [sample] });
  }
  if (sheet)
    frames.push({
      ...picture(),
      time: mapping[0]!.sourceTime,
      times: mapping.map((m) => m.sourceTime),
      mapping,
    });
  return { fps: index.frameRate, sourceId: sourceAssetId, timeDomain: 'source', frames };
}

type Job = {
  version: string;
  jobId: string;
  progress: number;
  state: 'running' | 'ready' | 'cancelled' | 'failed';
  verification?: Awaited<ReturnType<typeof probeReviewVideo>> | 'unavailable';
  file?: string;
  mediaId?: string;
  audioRequirement?: 'presentation-aac';
  error?: string;
};

function exportFailureCode(error: unknown) {
  if (error instanceof ReviewMaterialExportError) return error.code;
  if (error instanceof QuickEditExportUnavailable && error.reasons.length)
    return error.reasons.join(',');
  return error instanceof Error && /^[a-z-]+$/.test(error.message)
    ? error.message
    : 'export-failed';
}

type ExportRequest = Extract<EditingRequest, { type: 'export.start' }>;
type ExportOptions = ExportRequest['settings'];
function outputSettings(exporter: OutputContext['exporter'], overrides: ExportOptions) {
  const settings = { ...exporter.renderSettings };
  if (overrides?.frameRate !== undefined) settings.frameRate = overrides.frameRate;
  if (overrides?.frameRateMode !== undefined) settings.frameRateMode = overrides.frameRateMode;
  if (overrides?.quality !== undefined) settings.quality = overrides.quality;
  if (overrides?.resolution !== undefined) settings.resolution = overrides.resolution;
  if (overrides?.detailEnhancement !== undefined)
    settings.detailEnhancement = overrides.detailEnhancement;
  return settings;
}

function materialOffset(context: OutputContext, material: NonNullable<ExportRequest['material']>) {
  if (material.kind !== 'subtitles' && material.kind !== 'chapters') return 0;
  const {
    snapshot: { workspace },
    document,
  } = context.resource.session.getSnapshot();
  const duration = durationOf(document, workspace.source);
  const end = buildReviewTimeMap(duration, document.edits).at(-1)?.resultEnd ?? 0;
  const timeline = inspectFrameTimeline(
    { ...document.advancedContent, ui: workspace.advanced.ui },
    end,
    context.exporter
  );
  if (!timeline) return 0;
  if (timeline.error) throw Error(timeline.error);
  const main = timeline.segments?.find((segment) => segment.name === 'main');
  if (!main) throw Error('invalid-presentation');
  return main.start;
}

function videoSelection(
  {
    snapshot: { workspace },
    document,
  }: ReturnType<OutputContext['resource']['session']['getSnapshot']>,
  range: NonNullable<ExportRequest['selection']>
) {
  const selection = resultSelection(range);
  const { mode } = workspace.advanced.ui;
  if (mode === 'advanced') return selection;
  // Basic video can snap source bounds to keyframes. Project the saved cuts first.
  const map = createReviewTimeMap(
    document.sequence
      ? sequenceDuration(effectiveSequence(document.sequence, mode), document.advancedContent.audio)
      : workspace.source.duration,
    resolveQuickEditEffectiveEdits(document.edits, mode)
  );
  const start = map.timelineToSource(range.start);
  const end = map.timelineToSource(range.end);
  if (start === null || end === null || end <= start) throw Error('invalid-range');
  return { ...selection, start, end };
}

function videoExportOptions(
  request: ExportRequest,
  exporter: OutputContext['exporter'],
  key: string
) {
  const { index } = exporter;
  if (!index) throw new Error('indexing');
  const physical = index.physical ?? index;
  const { requestId, version, verify, render, container, settings } = request;
  if (render)
    return {
      index: physical,
      render,
      command: { key, requestId, version, verify: verify ?? false, container, settings },
    };
  if (exporter.checkingCodecs) throw new Error('indexing');
  if (!container && !settings) return { index: physical, renderSettings: exporter.renderSettings };
  const preferred = outputSettings(exporter, settings);
  if (container && container !== (preferred.format ?? index.container)) {
    preferred.format = container;
    delete preferred.codec;
  }
  return { index: physical, renderSettings: preferred };
}

type AcceptedJob = { job: Job; identity: string; key: string };

async function transfer(
  context: OutputContext,
  request: ExportRequest,
  { key, job }: AcceptedJob,
  signal: AbortSignal,
  reports: ReportHistory,
  renderTicket?: string
) {
  const { format, verify, container, material, selection, destination = 'download' } = request;
  const { resource, exporter } = context;
  const accepted = resource.session.getSnapshot();
  const { snapshot, document } = accepted;
  const onProgress = (fraction: number) => {
    job.progress = Math.min(0.99, fraction);
  };
  const post = async (action: string, body: Blob) => {
    const response = await fetchEditorResource('/output/' + job.jobId + '/' + action, {
      method: 'POST',
      body,
    });
    if (!response.ok) throw new Error('output-failed');
    return response.text();
  };
  const write = async (blob: Blob) => {
    for (let i = 0; i < blob.size; i += 2 ** 20) {
      signal.throwIfAborted();
      await post('write', blob.slice(i, i + 2 ** 20));
    }
  };
  const diagnostics = createReviewExportDiagnostics({ destination, signal });
  let extension = 'zip';
  let published: ReportHistory['lastVideo'];
  let presentationRoute: boolean | undefined;
  try {
    if (request.render?.provider === 'server') {
      await renderAgentVideo(
        context,
        accepted,
        request,
        key,
        renderTicket,
        signal,
        onProgress,
        (result) => {
          job.file = result.file;
          if (verify) job.verification = result.verification;
          job.state = 'ready';
          job.progress = 1;
        }
      );
      return;
    }
    if (format === 'archive') {
      const options = createMediaHubBackupExportOptions({
        includeDrafts: true,
        scope: 'selected',
        selected: {
          mediaAssetIds: [snapshot.workspace.aggregateId],
          scenarioProjectIds: [],
          videoProjectIds: [],
        },
      });
      await exportMediaHubBackup(options, {
        signal,
        expectedReview: snapshot,
        requireSelected: true,
        createSink: async () => {
          const writable = new WritableStream<Uint8Array>({
            write: (chunk) => write(new Blob([new Uint8Array(chunk)])),
          });
          return {
            writable,
            close: async () => {
              if (!writable.locked) await writable.close();
            },
            abort: async () => {
              if (!writable.locked) await writable.abort();
            },
          };
        },
      });
    } else if (format === 'material') {
      if (!material) throw Error('invalid-request');
      extension = editingMaterialExtension(material);
      const file = await exportAgentMaterial(
        { resource, exporter, ...reports },
        material,
        materialOffset(context, material),
        signal,
        onProgress
      );
      await write(file);
    } else {
      const options = videoExportOptions(request, exporter, key);
      const output = await exportReviewedVideo({
        diagnostics: {
          ...diagnostics,
          setRoute(route) {
            presentationRoute = route === 'presentation';
            diagnostics.setRoute(route);
          },
        },
        snapshot,
        ...options,
        indexAssetId: resource.sequenceSource?.assetId,
        signal,
        destination,
        ...(selection && { selection: videoSelection(accepted, selection) }),
        onProgress,
      });
      try {
        if (destination === 'gallery') {
          if (!output.receipt.mediaId) throw Error('missing-publication');
          job.mediaId = output.receipt.mediaId;
        } else {
          extension = output.receipt.filename.toLowerCase().endsWith('.mp4') ? 'mp4' : 'webm';
          await write(output.file);
        }
        if (!selection) published = output.receipt;
        if (verify)
          job.verification = await probeReviewVideo(output.file, signal).catch(
            () => 'unavailable' as const
          );
      } finally {
        await output.release?.();
      }
    }
    // A completed Gallery publication remains authoritative after a late cancellation.
    if (!job.mediaId) {
      signal.throwIfAborted();
      job.file = await post(extension, new Blob());
    }
    if (published) reports.lastVideo = published;
    job.state = 'ready';
    job.progress = 1;
  } catch (error) {
    const cancelled = signal.aborted;
    if (format === 'video') diagnostics.reportFailure(error);
    if (request.render?.provider !== 'server' && destination !== 'gallery')
      await post('abort', new Blob()).catch(() => undefined);
    job.state = cancelled ? 'cancelled' : 'failed';
    if (!cancelled) {
      job.error = exportFailureCode(error);
      if (
        format === 'video' &&
        job.error === 'audio-encoder' &&
        (container ?? exporter.renderSettings?.format ?? exporter.index?.container) === 'mp4' &&
        (presentationRoute ??
          (!selection &&
            document?.advancedContent.presentation &&
            resolveQuickEditEffectiveFeatures({
              ...document.advancedContent,
              ui: snapshot.workspace.advanced.ui,
            }).presentationApplied))
      )
        job.audioRequirement = 'presentation-aac';
    }
  }
}

export function createAgentOutput(context: () => OutputContext) {
  const preview = createAgentPreview(context, (value, times, signal, range) =>
    renderFrames(value, times, signal, true, range)
  );
  // Another client can finish a job between polls. Retain status only for this session.
  const jobs = new Map<string, AcceptedJob>();
  const identity = (request: ExportRequest) => JSON.stringify({ ...request, waitMs: undefined });
  // Inputs are canonicalized by parseEditingRequest. A client timeout only changes the wait.
  const replay = (request: ExportRequest) => {
    const prior = jobs.get(request.requestId);
    if (!prior) return;
    if (prior.identity !== identity(request)) throw new Error('request-conflict');
    return { ...prior.job };
  };
  const reports: ReportHistory = {};
  let controller: AbortController | undefined;
  return {
    preview,
    busy: () => Boolean(controller) || preview.busy(),
    close() {
      controller?.abort();
      jobs.clear();
      preview.close();
    },
    async frames(
      times: number[],
      sheet = false,
      timeDomain: 'source' | 'result' = 'result',
      settings?: ExportOptions,
      sourceId?: string
    ) {
      const owner = new AbortController();
      controller = owner;
      try {
        if (timeDomain === 'source') {
          if (!sourceId) return await sourceFrames(context(), times, owner.signal, sheet);
          return await withAgentSource(
            context(),
            sourceId,
            owner.signal,
            (selected) => sourceFrames(selected, times, owner.signal, sheet, sourceId),
            () => owner.signal.throwIfAborted()
          );
        }
        return await renderFrames(context(), times, owner.signal, sheet, undefined, settings);
      } finally {
        controller = undefined;
      }
    },
    replay,
    start(request: ExportRequest, renderTicket?: string) {
      const prior = replay(request);
      if (prior) return prior;
      if (controller || preview.busy()) throw Error('busy');
      const accepted = context();
      const job: Job = {
        version: request.version,
        jobId: request.requestId,
        progress: 0,
        state: 'running',
      };
      const entry = { job, key: crypto.randomUUID(), identity: identity(request) };
      jobs.set(job.jobId, entry);
      // A client without a managed grant must release its output reservation on this same call.
      if (request.render?.provider === 'server' && !renderTicket) {
        job.state = 'failed';
        job.error = 'unsupported';
        return { ...job };
      }
      controller = new AbortController();
      void transfer(accepted, request, entry, controller.signal, reports, renderTicket).finally(
        () => {
          controller = undefined;
        }
      );
      return { ...job };
    },
    status(jobId: string, cancel: boolean) {
      const range = preview.status(jobId, cancel);
      if (range) return range;
      const current = jobs.get(jobId)?.job;
      if (!current) throw new Error('unknown-job');
      if (cancel && current.state === 'running') controller?.abort();
      return { ...current };
    },
  };
}
