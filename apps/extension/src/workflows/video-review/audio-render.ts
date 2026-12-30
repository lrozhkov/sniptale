import type { AudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import {
  applyReviewPeakEnvelope,
  reviewPeakEnvelope,
  type ReviewPeakDip,
} from '../../features/video/audio/peak-reduction';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import type { ReviewOriginal } from './original-source';
import {
  createReviewProcessedClip,
  dryProcessing,
  hasReviewAudioProcessing,
} from './audio-clip-processing';
import type { AudioProcessingRenderer } from '../../features/video/audio/effects/prepare';
import { CANONICAL_AUDIO_RATE } from '../../features/video/audio/effects/source';
import type { RecordingProjectActionAudioSource } from './recording-action-audio';
import type { ReviewAudioClipInput } from './audio-clip-source';
import type { QuickEditOriginalAudioRange } from '../../features/video/review/advanced/types';
import { createTempoProcessor } from '../../features/video/audio/tempo';
import {
  AudioSample,
  AudioSampleSink,
  EncodedPacketSink,
  canEncodeAudio,
  type EncodedPacket,
  type InputAudioTrack,
} from 'mediabunny';
import { reviewSegmentAtResult } from '../../features/video/review/timeline';
import {
  reviewSegmentResultTime,
  sliceReviewSegment,
  type ReviewTimeSegment,
} from '../../features/video/review/time-segment';
import type { ReviewEdit } from '../../features/video/review/types';
import {
  buildQuickEditClipEnvelope,
  quickEditAudioSourceKey,
  iterateQuickEditActionAudioPlan,
  type QuickEditActionAudioSchedule,
} from '../../features/video/review/advanced/audio-plan';
import type { QuickEditAudioPlanEntry } from '../../features/video/review/advanced/audio-plan';
import { createReviewAudioClipRenderer, type ReviewAudioClipRenderer } from './audio-clip-render';

/** Borrowed revision and file reads. The transport or export owns the media view. */
export interface ReviewSequenceAudio {
  sequence: ReviewSequence;
  media: {
    read(sourceId: string, signal: AbortSignal): Promise<{ file: ReviewOriginal }>;
  };
}

export interface ReviewExportClipPlan {
  /** One linear correction on the final sum. A presentation applies it after its own envelope. */
  masterGain?: number | undefined;
  /** 48 kHz frames on this main output, including negative offsets for a partial dip. */
  peakDips?: readonly ReviewPeakDip[] | undefined;
  /** Sequence clips own the entire source mix, independent of the opening file's layout. */
  sequenceMix?: true;
  /** Fragment-local entries: output time is already shifted into the fragment. */
  entries: readonly QuickEditAudioPlanEntry[];
  /** Compact globally admitted action cues; never expands a whole typing interval. */
  action?: QuickEditActionAudioSchedule;
  recordingAction?: {
    source: RecordingProjectActionAudioSource;
    offset: number;
    bounds?: { start: number; end: number };
    busGain: number;
  };
  buffers: ReadonlyMap<string, ReviewAudioClipInput>;
  /** Releases job-owned decoder inputs; supplied AudioBuffer plans have no resources. */
  dispose?(): void;
  originalProcessing?: { configuration: AudioProcessing; segments: readonly Segment[] };
  originalTimeline?: {
    offset: number;
    segments: readonly Segment[];
    edits: readonly ReviewEdit[];
  };
  originalVolume: number;
  originalRanges?: readonly QuickEditOriginalAudioRange[];
  originalMuted: boolean;
}

type Segment = ReviewTimeSegment;
const outputRate = 48_000;
const paddingFrames = 960;

/** Capability is independent of packet-copy support; audio processing never enables video reencoding. */
export async function chooseReviewAudioCodec(
  track: InputAudioTrack | null,
  container: 'mp4' | 'webm'
) {
  if (typeof OfflineAudioContext === 'undefined') return null;
  let numberOfChannels = 2;
  if (track) {
    if (!(await track.canDecode())) return null;
    numberOfChannels = await track.getNumberOfChannels();
    const sampleRate = await track.getSampleRate();
    if (numberOfChannels < 1 || numberOfChannels > 8 || sampleRate < 8000 || sampleRate > 192_000)
      return null;
  }
  const options = { numberOfChannels, sampleRate: outputRate };
  if (container === 'mp4' && (await canEncodeAudio('aac', options))) return 'aac' as const;
  return (await canEncodeAudio('opus', options)) ? ('opus' as const) : null;
}

/** Splits a composition window at the original audio clock's own boundaries. */
export function* reviewExportAudioParts(
  segment: Segment,
  muted: boolean,
  plan: ReviewExportClipPlan | undefined
): Generator<{ segment: Segment; muted: boolean }> {
  const timeline = plan?.originalTimeline;
  if (!timeline) {
    yield { segment, muted };
    return;
  }
  const end = segment.resultEnd + timeline.offset;
  let time = segment.resultStart + timeline.offset;
  let resultStart = segment.resultStart;
  while (time < end) {
    const part = reviewSegmentAtResult(timeline.segments, time);
    const next = part ? Math.min(part.resultEnd, end) : end;
    const resultEnd = next === end ? segment.resultEnd : next - timeline.offset;
    if (!part || part.kind === 'freeze') {
      yield {
        segment: { kind: 'freeze', sourceStart: 0, sourceEnd: 0, rate: 0, resultStart, resultEnd },
        muted: true,
      };
    } else {
      yield {
        segment: { ...sliceReviewSegment(part, time, next), resultStart, resultEnd },
        muted:
          !!plan?.originalMuted ||
          timeline.edits.some(
            (edit) =>
              edit.kind === 'speed' &&
              edit.audio === 'mute' &&
              edit.start <= part.sourceStart &&
              edit.end >= part.sourceEnd
          ),
      };
    }
    time = next;
    resultStart = resultEnd;
  }
}

/** At most one second of output and four seconds of source PCM per yield, plus resampler context. */
export async function* renderReviewAudio(
  track: InputAudioTrack | null,
  segment: Segment,
  muted: boolean,
  signal: AbortSignal,
  exportAudio?: ReviewExportClipPlan,
  clipRenderer?: ReviewAudioClipRenderer
): AsyncGenerator<AudioSample, void, unknown> {
  const renderer = clipRenderer ?? createReviewAudioClipRenderer();
  try {
    for (const part of reviewExportAudioParts(segment, muted, exportAudio)) {
      yield* renderReviewAudioPart(
        exportAudio?.sequenceMix ? null : track,
        part.segment,
        part.muted,
        signal,
        renderer,
        exportAudio
      );
    }
  } finally {
    if (!clipRenderer) renderer.dispose?.();
  }
}

async function* renderReviewAudioPart(
  track: InputAudioTrack | null,
  segment: Segment,
  muted: boolean,
  signal: AbortSignal,
  renderer: ReviewAudioClipRenderer,
  exportAudio?: ReviewExportClipPlan
): AsyncGenerator<AudioSample, void, unknown> {
  let original: AudioRenderWindow['original'];
  try {
    const held = segment.kind === 'freeze';
    const sink = track && !held ? new AudioSampleSink(track) : null;
    const sourceRate = track ? await track.getSampleRate() : outputRate;
    const channels = track ? await track.getNumberOfChannels() : 2;
    if (track && sink && (exportAudio?.originalProcessing || segment.ramp)) {
      const intervals = exportAudio?.originalProcessing?.segments ??
        exportAudio?.originalTimeline?.segments ?? [segment];
      const origin = intervals.find(
        (part) =>
          part.kind !== 'cut' &&
          part.rate === segment.rate &&
          segment.sourceStart >= part.sourceStart - 1e-7 &&
          segment.sourceEnd <= part.sourceEnd + 1e-7
      );
      if (!origin) throw new Error('Processed original audio has no matching source interval.');
      const source: ReviewAudioClipInput = {
        sampleRate: sourceRate,
        numberOfChannels: channels,
        length: Math.ceil(origin.sourceEnd * sourceRate),
        dispose() {},
        async read(first, last, requestSignal) {
          const pcm = new AudioBuffer({
            numberOfChannels: channels,
            length: last - first,
            sampleRate: sourceRate,
          });
          await fillWindow(track, sink, pcm, {
            windowStart: first / sourceRate,
            start: first / sourceRate,
            end: last / sourceRate,
            signal: requestSignal,
          });
          return {
            start: first,
            planes: Array.from({ length: channels }, (_, channel) => pcm.getChannelData(channel)),
          };
        },
      };
      original = {
        elapsed:
          segment.ramp && origin.ramp
            ? segment.ramp.offset - origin.ramp.offset
            : (segment.sourceStart - origin.sourceStart) / origin.rate,
        renderer: await createReviewProcessedClip(
          {
            audioProcessing: exportAudio?.originalProcessing?.configuration ?? dryProcessing,
            sourceOffset: origin.sourceStart,
            duration:
              origin.ramp?.duration ?? (origin.sourceEnd - origin.sourceStart) / origin.rate,
            playbackRate: origin.rate,
            ...(origin.ramp && { ramp: origin.ramp }),
          },
          source,
          signal
        ),
      };
    }
    const tempo =
      !original && !held && segment.rate !== 1
        ? createReviewTempo(sourceRate, channels, segment.rate)
        : undefined;
    const peakEnvelope = exportAudio?.peakDips && reviewPeakEnvelope(exportAudio.peakDips);
    let frame = Math.round(segment.resultStart * outputRate);
    const end = Math.round(segment.resultEnd * outputRate);
    while (frame < end) {
      signal.throwIfAborted();
      const count = Math.min(outputRate, Math.floor((4 * outputRate) / segment.rate), end - frame);
      const buffer = await renderWindow({
        sink,
        track,
        sourceRate,
        channels,
        ...(tempo ? { tempo } : {}),
        segment,
        frame,
        count,
        muted: muted || held,
        signal,
        clipRenderer: renderer,
        peakEnvelope,
        ...(original ? { original } : {}),
        ...(exportAudio ? { exportAudio } : {}),
      });
      for (const sample of AudioSample.fromAudioBuffer(buffer, frame / outputRate)) {
        try {
          yield sample;
        } finally {
          sample.close();
        }
      }
      frame += count;
    }
  } finally {
    original?.renderer.dispose();
  }
}

interface AudioRenderWindow {
  sink: AudioSampleSink | null;
  track: InputAudioTrack | null;
  sourceRate: number;
  channels: number;
  segment: Segment;
  frame: number;
  count: number;
  muted: boolean;
  signal: AbortSignal;
  clipRenderer: ReviewAudioClipRenderer;
  peakEnvelope: ReturnType<typeof reviewPeakEnvelope> | undefined;
  exportAudio?: ReviewExportClipPlan;
  original?: { renderer: AudioProcessingRenderer; elapsed: number };
  tempo?: ReturnType<typeof createReviewTempo>;
}

async function renderWindow(args: AudioRenderWindow) {
  const { segment, frame, count, channels, sourceRate, signal } = args;
  const offline = new OfflineAudioContext(channels, paddingFrames + count, outputRate);
  if (!args.muted && args.sink && args.track) {
    const node = offline.createBufferSource();
    if (args.original) {
      const from = Math.round(
        (args.original.elapsed + (frame / outputRate - segment.resultStart)) * CANONICAL_AUDIO_RATE
      );
      const planes = await args.original.renderer.render(
        from - paddingFrames,
        from + count + paddingFrames
      );
      const pcm = new AudioBuffer({
        numberOfChannels: channels,
        length: count + 2 * paddingFrames,
        sampleRate: CANONICAL_AUDIO_RATE,
      });
      for (let channel = 0; channel < channels; channel++)
        pcm.getChannelData(channel).set(planes[channel]!);
      node.buffer = pcm;
    } else if (args.tempo) {
      node.buffer = await renderTempoWindow(offline, args, args.tempo);
    } else {
      const start = segment.sourceStart + (frame / outputRate - segment.resultStart) * segment.rate;
      const windowStart = start - (paddingFrames / outputRate) * segment.rate;
      const windowEnd = start + ((count + paddingFrames) / outputRate) * segment.rate;
      const pcm = offline.createBuffer(
        channels,
        Math.ceil((windowEnd - windowStart) * sourceRate),
        sourceRate
      );
      await fillWindow(args.track, args.sink, pcm, {
        windowStart,
        start: Math.max(windowStart, segment.sourceStart),
        end: Math.min(windowEnd, segment.sourceEnd),
        signal,
      });
      signal.throwIfAborted();
      node.buffer = pcm;
    }
    node.playbackRate.value = 1;
    applySourceRangeGains(
      node.buffer,
      args.exportAudio?.originalRanges,
      segment,
      frame / outputRate
    );
    connectOriginal(node, offline, args.exportAudio);
    node.start();
  }
  await scheduleClipWindows(offline, args);
  // A bounded render cannot be cancelled by Web Audio; check cancellation before using its result.
  const rendered = await offline.startRendering();
  signal.throwIfAborted();
  const result = new AudioBuffer({
    numberOfChannels: channels,
    length: count,
    sampleRate: outputRate,
  });
  const masterGain = args.exportAudio?.masterGain;
  for (let channel = 0; channel < channels; channel++) {
    const plane = rendered.getChannelData(channel).subarray(paddingFrames, paddingFrames + count);
    if (args.peakEnvelope) applyReviewPeakEnvelope(plane, frame, args.peakEnvelope);
    if (masterGain !== undefined && masterGain !== 1)
      for (let frame = 0; frame < count; frame++) plane[frame] = plane[frame]! * masterGain;
    result.copyToChannel(plane, channel);
  }
  return result;
}

/** Apply source-time automation only to the original PCM, before adding external clips. */
function applySourceRangeGains(
  buffer: AudioBuffer,
  ranges: readonly QuickEditOriginalAudioRange[] | undefined,
  segment: Segment,
  start: number
) {
  const frameAt = (at: number) => {
    if (!segment.ramp) {
      const first = segment.sourceStart + (start - segment.resultStart) * segment.rate;
      return Math.ceil(((at - first) / segment.rate + leadSeconds) * buffer.sampleRate);
    }
    const source = Math.max(segment.sourceStart, Math.min(segment.sourceEnd, at));
    const time = reviewSegmentResultTime(segment, source);
    return Math.ceil((time - start + leadSeconds) * buffer.sampleRate);
  };
  for (const range of ranges ?? []) {
    const from = Math.max(0, frameAt(range.start));
    const to = Math.min(buffer.length, frameAt(range.end));
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const plane = buffer.getChannelData(c);
      for (let i = from; i < to; i++) plane[i] = plane[i]! * range.volume;
    }
  }
}

/** The original track gain lives in the mix so amplification is not capped by the element. */
function connectOriginal(
  node: AudioBufferSourceNode,
  offline: OfflineAudioContext,
  exportAudio?: ReviewExportClipPlan
) {
  const gain = exportAudio && exportAudio.originalVolume !== 1 ? offline.createGain() : null;
  if (gain && exportAudio) {
    gain.gain.value = exportAudio.originalVolume;
    node.connect(gain);
    gain.connect(offline.destination);
  } else node.connect(offline.destination);
}

const leadSeconds = paddingFrames / outputRate;

async function scheduleClipWindows(
  offline: OfflineAudioContext,
  args: Pick<AudioRenderWindow, 'frame' | 'count' | 'exportAudio' | 'signal' | 'clipRenderer'>
) {
  const { frame, count } = args;
  const plan = args.exportAudio;
  if (!plan || (!plan.entries.length && !plan.action && !plan.recordingAction)) return;
  const outStart = frame / outputRate;
  const outEnd = (frame + count) / outputRate;
  let windowPlan = plan;
  if (plan.recordingAction) {
    const { source, offset, bounds, busGain } = plan.recordingAction;
    const start = Math.max(0, outStart + offset, bounds?.start ?? 0);
    const end = Math.min(source.duration, outEnd + offset, bounds?.end ?? source.duration);
    const action =
      end > start
        ? await source.readWindow({ start, end }, args.signal)
        : { duration: source.duration, descriptors: [] };
    args.signal.throwIfAborted();
    windowPlan = {
      ...plan,
      action: { plan: action, offset, busGain, ...(bounds ? { bounds } : {}) },
    };
  }
  for (const entry of clipWindowEntries(windowPlan, { start: outStart, end: outEnd })) {
    const audibleFrom = Math.max(outStart, entry.timelineStart);
    const audibleTo = Math.min(outEnd, entry.timelineStart + entry.duration);
    if (audibleTo <= audibleFrom) continue;
    const buffer = plan.buffers.get(quickEditAudioSourceKey(entry.source));
    if (!buffer) {
      continue;
    }
    const direct =
      (entry.playbackRate ?? 1) === 1 && !hasReviewAudioProcessing(entry.audioProcessing);
    const localFrom = Math.max(0, audibleFrom - entry.timelineStart);
    const localTo = Math.max(0, audibleTo - entry.timelineStart);
    let offset = entry.sourceOffset + localFrom;
    let prepared: AudioBuffer;
    if (direct && 'read' in buffer) {
      const first = Math.floor((offset - leadSeconds) * buffer.sampleRate);
      const last = Math.ceil((entry.sourceOffset + localTo + leadSeconds) * buffer.sampleRate);
      const window = await buffer.read(first, last, args.signal);
      prepared = new AudioBuffer({
        length: Math.max(1, last - first),
        sampleRate: buffer.sampleRate,
        numberOfChannels: buffer.numberOfChannels,
      });
      window.planes.forEach((plane, channel) => prepared.getChannelData(channel).set(plane));
      offset -= first / buffer.sampleRate;
    } else if (direct && !('read' in buffer)) prepared = buffer;
    else prepared = await args.clipRenderer.render(entry, buffer, localFrom, localTo, args.signal);
    args.signal.throwIfAborted();
    const source = offline.createBufferSource();
    source.buffer = prepared;
    source.playbackRate.value = 1;
    const gain = offline.createGain();
    source.connect(gain);
    gain.connect(offline.destination);
    const localAt = (outputTime: number) => outputTime - entry.timelineStart;
    // Envelope automation is clip-local; points beyond the audible window are
    // skipped so gain events stay chronological for the offline context.
    const windowEndAt = leadSeconds + (audibleTo - outStart);
    if (!direct) {
      const precedingGain = buildQuickEditClipEnvelope({
        entry,
        duration: entry.duration,
        elapsed: Math.max(0, localFrom - leadSeconds),
        until: Math.max(0, localFrom - leadSeconds),
      })[0]![1];
      gain.gain.setValueAtTime(precedingGain, Math.max(0, audibleFrom - outStart));
    }
    const points = [
      ...buildQuickEditClipEnvelope({
        entry,
        duration: entry.duration,
        elapsed: Math.max(0, localAt(audibleFrom)),
        until: localTo,
      }),
    ].sort(([left], [right]) => left - right);
    let first = true;
    let previous = -Infinity;
    for (const [local, value] of points) {
      const at = leadSeconds + (entry.timelineStart + local - outStart);
      if (at < 0 || at > windowEndAt) continue;
      if (first || local === previous) {
        gain.gain.setValueAtTime(value, Math.max(0, at));
        first = false;
      } else gain.gain.linearRampToValueAtTime(value, at);
      previous = local;
    }
    const tailGain = buildQuickEditClipEnvelope({
      entry,
      duration: entry.duration,
      elapsed: Math.max(0, localAt(audibleTo)),
      until: localTo,
    })[0]![1];
    if (first) gain.gain.setValueAtTime(tailGain, windowEndAt);
    else if (!entry.sequenceGain) gain.gain.linearRampToValueAtTime(tailGain, windowEndAt);
    source.start(
      (direct ? leadSeconds : 0) + (audibleFrom - outStart),
      direct ? offset : 0,
      audibleTo - audibleFrom + (direct ? 0 : 2 * leadSeconds)
    );
  }
}

function* clipWindowEntries(plan: ReviewExportClipPlan, window: { start: number; end: number }) {
  yield* plan.entries;
  if (plan.action)
    for (const batch of iterateQuickEditActionAudioPlan(plan.action, window)) yield* batch;
}

/** Use codec sample duration, not muxer timestamps or a fixed assumed Opus frame size. */
export function audioPacketDuration(
  packet: EncodedPacket,
  codec: 'aac' | 'opus',
  sampleRate: number
) {
  if (codec === 'aac') return 1024 / sampleRate;
  const toc = packet.data[0];
  if (toc === undefined) throw new Error('Empty Opus packet.');
  const config = toc >> 3;
  const frameMs =
    config >= 16
      ? 2.5 * 2 ** (config & 3)
      : config >= 12
        ? 10 * 2 ** (config & 1)
        : [10, 20, 40, 60][config & 3]!;
  const code = toc & 3;
  const count = code === 0 ? 1 : code === 3 ? (packet.data[1] ?? 0) & 63 : 2;
  const duration = (count * frameMs) / 1000;
  if (duration <= 0 || duration > 0.12) throw new Error('Invalid Opus packet duration.');
  return duration;
}

async function fillWindow(
  track: InputAudioTrack,
  sink: AudioSampleSink,
  pcm: AudioBuffer,
  bounds: { windowStart: number; start: number; end: number; signal: AbortSignal }
) {
  const codec = track.codec;
  if (codec !== 'aac' && codec !== 'opus') throw new Error('Unsupported processed audio codec.');
  const packets = new EncodedPacketSink(track);
  // Opus needs decoder preroll after seeking; discard it rather than mixing it across edits.
  const decodeStart = codec === 'opus' ? Math.max(0, bounds.start - 0.08) : bounds.start;
  let packet = (await packets.getPacket(decodeStart)) ?? (await packets.getFirstPacket());
  let run: { start: number; end: number } | null = null;
  while (packet && packet.timestamp < bounds.end) {
    bounds.signal.throwIfAborted();
    const duration = audioPacketDuration(packet, codec, pcm.sampleRate);
    if (packet.timestamp + duration > decodeStart) {
      if (run && packet.timestamp - run.end > duration / 2) {
        // Chromium can smooth discontinuous audio timestamps. Restart decoding across real packet gaps.
        await fillRun(sink, pcm, {
          ...bounds,
          decodeStart: run.start,
          start: Math.max(bounds.start, run.start),
          end: run.end,
        });
        run = null;
      }
      run ??= { start: Math.max(decodeStart, packet.timestamp), end: decodeStart };
      run.end = Math.min(bounds.end, packet.timestamp + duration);
    }
    packet = await packets.getNextPacket(packet);
  }
  if (run)
    await fillRun(sink, pcm, {
      ...bounds,
      decodeStart: run.start,
      start: Math.max(bounds.start, run.start),
      end: run.end,
    });
}

async function fillRun(
  sink: AudioSampleSink,
  pcm: AudioBuffer,
  bounds: {
    windowStart: number;
    decodeStart: number;
    start: number;
    end: number;
    signal: AbortSignal;
  }
) {
  if (bounds.end <= bounds.start) return;
  for await (const sample of sink.samples(bounds.decodeStart, bounds.end)) {
    try {
      bounds.signal.throwIfAborted();
      if (sample.sampleRate !== pcm.sampleRate || sample.numberOfChannels !== pcm.numberOfChannels)
        throw new Error('Audio parameters changed within the source track.');
      const offset = Math.max(0, Math.ceil((bounds.start - sample.timestamp) * pcm.sampleRate));
      const end = Math.min(
        sample.numberOfFrames,
        Math.floor((bounds.end - sample.timestamp) * pcm.sampleRate)
      );
      const destination = Math.round(
        (sample.timestamp + offset / pcm.sampleRate - bounds.windowStart) * pcm.sampleRate
      );
      if (end <= offset || destination < 0 || destination >= pcm.length) continue;
      const count = Math.min(end - offset, pcm.length - destination);
      for (let channel = 0; channel < pcm.numberOfChannels; channel++)
        sample.copyTo(pcm.getChannelData(channel).subarray(destination, destination + count), {
          planeIndex: channel,
          format: 'f32-planar',
          frameOffset: offset,
          frameCount: count,
        });
    } finally {
      sample.close();
    }
  }
}

/** Keeps WSOLA overlap state across bounded decoder windows; each edit owns its own processor. */
async function renderTempoWindow(
  offline: OfflineAudioContext,
  args: AudioRenderWindow,
  tempo: ReturnType<typeof createReviewTempo>
) {
  const { segment, frame, count, sourceRate, channels, signal } = args;
  const relativeFrame = frame - Math.round(segment.resultStart * outputRate);
  const nativeCount = Math.max(
    1,
    Math.round(((relativeFrame + count) * sourceRate) / outputRate) -
      Math.round((relativeFrame * sourceRate) / outputRate)
  );
  const needed = nativeCount + tempo.padding - tempo.pending[0]!.length;
  const range = tempo.processor.inputRange(needed);
  const source = offline.createBuffer(channels, range.end - range.start, sourceRate);
  const origin = segment.sourceStart + range.start / sourceRate;
  await fillWindow(args.track!, args.sink!, source, {
    windowStart: origin,
    start: origin,
    end: Math.min(segment.sourceEnd, segment.sourceStart + range.end / sourceRate),
    signal,
  });
  signal.throwIfAborted();
  const planes = Array.from({ length: channels }, (_, c) => source.getChannelData(c));
  const stretched = tempo.processor.render((c, i) => planes[c]![i - range.start] ?? 0, needed);
  const result = new AudioBuffer({
    length: nativeCount + 2 * tempo.padding,
    numberOfChannels: channels,
    sampleRate: sourceRate,
  });
  for (let c = 0; c < channels; c++) {
    const output = result.getChannelData(c);
    output.set(tempo.previous[c]!);
    output.set(tempo.pending[c]!, tempo.padding);
    output.set(stretched[c]!, tempo.padding + tempo.pending[c]!.length);
    tempo.previous[c] = output.slice(nativeCount, nativeCount + tempo.padding);
    tempo.pending[c] = output.slice(nativeCount + tempo.padding);
  }
  return result;
}

/** Native-rate context on both sides keeps the browser resampler continuous at chunk seams. */
function createReviewTempo(sampleRate: number, channels: number, rate: number) {
  const padding = Math.round(sampleRate * leadSeconds);
  return {
    processor: createTempoProcessor(sampleRate, channels, rate),
    padding,
    previous: Array.from({ length: channels }, () => new Float32Array(padding)),
    pending: Array.from({ length: channels }, () => new Float32Array(0)),
  };
}
