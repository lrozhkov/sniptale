import type { ReviewExportReceipt } from './export-lifecycle';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import type { RecordingTelemetryEntry } from '../../composition/persistence/recordings/contracts';
import { replayReviewHistory, reviewDocumentBaseline } from '../../features/video/review/document';
import { buildReviewTimeMap, mapReviewAnchor } from '../../features/video/review/timeline';
import { projectReviewTelemetry } from '../../features/video/review/telemetry';
import { projectVideoRegion } from '../../features/video/review/geometry';
import type { ReviewAnchor } from '../../features/video/review/types';
import type { ReviewExportProvenance } from '../../features/video/review/provenance';
import { clipEnd, sequenceDuration, spanSegments } from '../../features/video/review/montage/clock';
import { eventOnTimeline, sequenceEventRuns } from '../../features/video/review/montage/events';
import type {
  ReviewSequence,
  SequenceMediaSpan,
  SequenceRange,
} from '../../features/video/review/montage/model';
import { effectiveSequence } from '../../features/video/review/montage/output';
import type { ReviewSequenceMedia } from './sequence-media';
import { createReviewRecordingHistorySource } from './recording-review';

interface ReviewReportLabels {
  title: string;
  source: string;
  timeline: string;
  machineData: string;
  comment: string;
  cut: string;
  speed: string;
  transition: string;
  telemetry: string;
  excluded: string;
  empty: string;
  cursorSummary(count: number): string;
}

function microseconds(value: number): number {
  const result = Math.round(value * 1_000_000);
  if (!Number.isSafeInteger(result))
    throw new Error('Report timestamp is outside the supported range.');
  return result;
}

function anchorData(anchor: ReviewAnchor) {
  return anchor.kind === 'point'
    ? { kind: anchor.kind, timeUs: microseconds(anchor.time) }
    : { kind: anchor.kind, startUs: microseconds(anchor.start), endUs: microseconds(anchor.end) };
}

function fenced(value: string, language = '') {
  let length = 3;
  for (const match of value.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
  const fence = '`'.repeat(length);
  return `${fence}${language}\n${value}\n${fence}`;
}

type ReviewReportCursorSummary =
  | { availability: 'unavailable' }
  | {
      availability: 'present';
      representation: 'summary';
      captureMode: NonNullable<RecordingTelemetryEntry['cursorTrack']>['captureMode'];
      sampleCount: number;
      includedSampleCount: 0;
      omittedReason: 'summary-report';
    };

function cursorSummary(
  track: RecordingTelemetryEntry['cursorTrack'],
  count?: number
): ReviewReportCursorSummary {
  return track
    ? {
        availability: 'present',
        representation: 'summary',
        captureMode: track.captureMode,
        sampleCount: count ?? track.samples.length,
        includedSampleCount: 0,
        omittedReason: 'summary-report',
      }
    : { availability: 'unavailable' };
}

function telemetryData(telemetry: RecordingTelemetryEntry | null) {
  if (!telemetry) return { availability: 'unavailable' };
  return {
    availability: 'present',
    timeUnit: 'us',
    provenance: telemetry.provenance ?? null,
    captureMode: telemetry.captureMode,
    displaySurface: telemetry.displaySurface ?? null,
    viewport: telemetry.viewport,
    actionEvents: telemetry.actionEvents.map(
      ({ time, duration, animation, sourceAnchor, ...event }) => ({
        ...event,
        timeUs: microseconds(time),
        durationUs: microseconds(duration),
        ...(animation
          ? {
              animation: {
                startUs: microseconds(animation.start),
                endUs: microseconds(animation.end),
                durationUs: microseconds(animation.duration),
              },
            }
          : {}),
        ...(sourceAnchor
          ? {
              sourceAnchor: {
                ...sourceAnchor,
                sourceTime: undefined,
                sourceTimeUs: microseconds(sourceAnchor.sourceTime),
              },
            }
          : {}),
      })
    ),
    signals: telemetry.signals.map(({ startTime, endTime, ...signal }) => ({
      ...signal,
      startUs: microseconds(startTime),
      endUs: microseconds(endTime),
    })),
    cursorTrack: cursorSummary(telemetry.cursorTrack, telemetry.cursorTrajectory?.totalSamples),
  };
}

type ReportSource = { filename: string; telemetry: RecordingTelemetryEntry | null };

/** Source events are read once per file, never once per repeat. Do not fetch cursor blocks. */
export async function collectReviewReportSources(
  sequence: ReviewSequence,
  media: ReviewSequenceMedia
) {
  const controller = new AbortController();
  const { signal } = controller;
  const view = media.bind(sequence, signal);
  const sources = new Map<string, ReportSource>();
  try {
    for (const source of sequence.sources) {
      const material = await view.read(source.id, signal);
      const { telemetry, historyProject } = await material.history(signal);
      const entry = { filename: material.file.name, telemetry };
      sources.set(source.id, entry);
      if (!telemetry?.recordingEvents) continue;
      if (!historyProject || telemetry.recordingEvents.state !== 'complete')
        throw new Error('incomplete-event-archive');
      const events = createReviewRecordingHistorySource(historyProject, telemetry, undefined, {
        includeCursor: false,
      });
      const actions = new Map<string, RecordingTelemetryEntry['actionEvents'][number]>();
      const signals = new Map<string, RecordingTelemetryEntry['signals'][number]>();
      try {
        for (let start = 0; start < source.duration; start += 30) {
          const end = Math.min(start + 30, source.duration);
          const window = await events.read((start + end) / 2, { start, end }, signal);
          for (const action of window.telemetry.actionEvents) actions.set(action.id, action);
          for (const item of window.telemetry.signals) signals.set(item.id, item);
        }
        entry.telemetry = {
          ...telemetry,
          actionEvents: [...actions.values()],
          signals: [...signals.values()],
        };
      } finally {
        events.dispose();
      }
    }
    return sources;
  } finally {
    controller.abort();
    view.release();
  }
}

function ordinal() {
  const numbers = new Map<string, number>();
  return (key: string) => {
    if (!numbers.has(key)) numbers.set(key, numbers.size + 1);
    return numbers.get(key)!;
  };
}

function rangeData(range: SequenceRange) {
  return { startUs: microseconds(range.start), endUs: microseconds(range.end) };
}

function spanData(span: SequenceMediaSpan) {
  const freezes = spanSegments(span).filter((part) => part.kind === 'freeze');
  return {
    sourceStartUs: microseconds(span.sourceStart),
    sourceEndUs: microseconds(span.sourceEnd),
    resultStartUs: microseconds(span.start),
    resultEndUs: microseconds(clipEnd(span)),
    speed: span.rate,
    holds: span.holds.map((hold, index) => ({
      atUs: microseconds(hold.at),
      durationUs: microseconds(hold.duration),
      frameTimeUs: microseconds(hold.frameTime),
      frameDurationUs: microseconds(hold.frameDuration),
      resultStartUs: microseconds(freezes[index]!.resultStart),
      resultEndUs: microseconds(freezes[index]!.resultEnd),
      shiftCamera: hold.shiftCamera,
      shiftAudio: hold.shiftAudio,
    })),
  };
}

function sequenceReport(sequence: ReviewSequence, sources: ReadonlyMap<string, ReportSource>) {
  const file = ordinal(),
    lane = ordinal(),
    piece = ordinal(),
    occurrence = ordinal(),
    cut = ordinal();
  const originals = new Map<string, ReturnType<typeof projectReviewTelemetry>['markers']>();
  const files = sequence.sources.map((source) => {
    const item = sources.get(source.id);
    if (!item) throw new Error('missing-report-source');
    const { telemetry, filename } = item;
    if (telemetry)
      originals.set(
        source.id,
        projectReviewTelemetry({ ...telemetry, cursorTrack: null }, source.duration).markers
      );
    return {
      file: file(source.id),
      filename,
      durationUs: microseconds(source.duration),
      telemetry: telemetryData(telemetry),
    };
  });
  const tracks = sequence.tracks.map((track) => ({
    track: lane(track.id),
    visible: track.visible,
    hidden: track.hidden.map(rangeData),
    gains: track.gains.map((gain) => ({ ...rangeData(gain), volume: gain.volume })),
    styles: track.styles.map(rangeData),
    clips: track.clips.map((clip) => ({
      clip: piece(clip.id),
      file: file(clip.sourceId),
      occurrence: occurrence(clip.occurrenceId),
      ...spanData(clip),
      syncOffsetUs: microseconds(clip.syncOffset ?? 0),
      ...(clip.audio
        ? {
            audio: {
              ...clip.audio,
              offset: undefined,
              offsetUs: microseconds(clip.audio.offset ?? 0),
            },
          }
        : {}),
      ...(clip.cut ? { cut: cut(clip.cut.id), cutMode: clip.cut.mode } : {}),
    })),
    joins: track.joins.map((join) => ({
      left: piece(join.leftId),
      right: piece(join.rightId),
      type: join.settings.type,
      beforeUs: microseconds(join.settings.before),
      afterUs: microseconds(join.settings.after),
    })),
  }));
  const { runs, excluded } = sequenceEventRuns(sequence);
  const references = new Map<string, number>();
  let serial = 0;
  const events = [...runs, ...excluded].flatMap((run) => {
    const track = sequence.tracks.find((track) => track.id === run.trackId)!;
    return (originals.get(run.sourceId) ?? []).flatMap((marker) => {
      const item = eventOnTimeline(run, marker);
      if (!item?.sequenceEvent) return [];
      const hidden =
        !!run.excluded ||
        !track.visible ||
        track.hidden.some((range) => item.start >= range.start && item.start < range.end);
      const event = ++serial;
      references.set(JSON.stringify([item.ref.kind, item.ref.id]), event);
      return [
        {
          event,
          file: file(run.sourceId),
          track: lane(run.trackId),
          clip: piece(item.sequenceEvent.clipId),
          occurrence: occurrence(run.occurrenceId),
          sourceRef: marker.ref,
          eventType: marker.eventType,
          excludedFromResult: hidden,
          sourceStartUs: microseconds(marker.start),
          sourceEndUs: microseconds(marker.end),
          resultStartUs: hidden ? null : microseconds(item.start),
          resultEndUs: hidden ? null : microseconds(item.end),
        },
      ];
    });
  });
  const sounds = sequence.sounds.map((sound) => ({
    file: file(sound.sourceId),
    lane: sound.lane,
    ...spanData(sound),
    offsetUs: microseconds(sound.offset),
    speedMode: sound.speedMode ?? 'speed',
  }));
  return {
    data: { files, tracks, events, sounds, backgrounds: sequence.backgrounds.map(rangeData) },
    references,
  };
}

/** One revision, one serializer for copy/download; field recovery and undo versions are never exported. */
export function createVideoReviewReport(args: {
  snapshot: VideoWorkspaceSnapshot;
  filename: string;
  telemetry: RecordingTelemetryEntry | null;
  sequenceSources?: ReadonlyMap<string, ReportSource>;
  labels: ReviewReportLabels;
  exportReceipt?: ReviewExportReceipt;
  provenance?: ReviewExportProvenance;
}): string {
  const { workspace } = args.snapshot;
  const document = replayReviewHistory(
    workspace.history,
    workspace.cursor,
    workspace.source,
    reviewDocumentBaseline(workspace)
  );
  const sequence =
    document.sequence && effectiveSequence(document.sequence, workspace.advanced.ui.mode);
  const summary = sequence && sequenceReport(sequence, args.sequenceSources ?? new Map());
  const montage = summary?.data;
  const duration = sequence
    ? sequenceDuration(sequence, document.advancedContent.audio)
    : workspace.source.duration;
  const map = buildReviewTimeMap(duration, document.edits);
  const tasks = new Map(workspace.advanced.ui.review?.jobs.map((job) => [job.id, job]));
  const annotations = document.annotations.map((annotation) => {
    const temporal =
      annotation.anchor.kind === 'point' || annotation.anchor.kind === 'range'
        ? annotation.anchor
        : null;
    const ref = annotation.telemetryRef;
    const number = ref && summary?.references.get(JSON.stringify([ref.kind, ref.id]));
    const event = number ? montage?.events[number - 1] : undefined;
    const task = tasks.get(annotation.id);
    const mapped = event
      ? {
          excludedFromResult: event.excludedFromResult,
          partiallyExcluded: false,
          ranges:
            event.resultStartUs === null
              ? []
              : [{ start: event.resultStartUs / 1e6, end: event.resultEndUs! / 1e6 }],
        }
      : temporal
        ? mapReviewAnchor(temporal, map)
        : { excludedFromResult: false, partiallyExcluded: false, ranges: [] };
    return {
      ...annotation,
      ...(event ? { event, telemetryRef: event.sourceRef } : {}),
      ...(task ? { task: { state: task.state, revision: task.revision } } : {}),
      anchor: temporal ? anchorData(temporal) : annotation.anchor,
      ...(annotation.region
        ? {
            regionPixels: projectVideoRegion(annotation.region, {
              x: 0,
              y: 0,
              width: workspace.source.width,
              height: workspace.source.height,
            }),
          }
        : {}),
      excludedFromResult: mapped.excludedFromResult,
      partiallyExcluded: mapped.partiallyExcluded,
      resultRanges: mapped.ranges.map(({ start, end }) => ({
        startUs: microseconds(start),
        endUs: microseconds(end),
      })),
    };
  });
  const payload = {
    schemaVersion: 'sniptale.video-review.v2',
    reportKind: 'summary',
    timeUnit: 'us',
    revision: workspace.revision,
    ...(montage ? { montage: { ...montage, durationUs: microseconds(duration) } } : {}),
    editsState: args.exportReceipt?.revision === workspace.revision ? 'exported' : 'intent',
    exported: args.exportReceipt?.revision === workspace.revision,
    ...(args.exportReceipt
      ? {
          export: {
            revision: args.exportReceipt.revision,
            matchesCurrentRevision: args.exportReceipt.revision === workspace.revision,
            mediaId: args.exportReceipt.mediaId,
            filename: args.exportReceipt.filename,
            createdAt: new Date(args.exportReceipt.createdAt).toISOString(),
            resultDurationUs: microseconds(args.exportReceipt.resultDuration),
            videoReencoded: args.exportReceipt.videoReencoded ?? false,
            audioReencoded: args.exportReceipt.audioReencoded ?? false,
            outputAudioCodec: args.exportReceipt.outputAudioCodec ?? null,
            videoPackets: args.exportReceipt.videoPackets,
            audioPackets: args.exportReceipt.audioPackets,
            audioRanges: args.exportReceipt.audioRanges.map((range) => ({
              sourceStartUs: microseconds(range.sourceStart),
              sourceEndUs: microseconds(range.sourceEnd),
              resultStartUs: microseconds(range.resultStart),
              resultEndUs: microseconds(range.resultEnd),
            })),
          },
        }
      : {}),
    ...(args.provenance ? { sourceProvenance: args.provenance } : {}),
    source: {
      ...(montage ? {} : { mediaId: workspace.sourceMediaId ?? workspace.aggregateId }),
      filename: montage ? (workspace.project?.name ?? args.filename) : args.filename,
      durationUs: microseconds(duration),
      width: workspace.source.width,
      height: workspace.source.height,
      ...(montage ? {} : { mimeType: workspace.source.mimeType, size: workspace.source.size }),
    },
    annotations,
    edits: document.edits.map(({ start, end, requestedStart, requestedEnd, ...edit }) => ({
      ...(edit.kind === 'transition'
        ? { id: edit.id, kind: edit.kind, effect: edit.effect, splitUs: microseconds(edit.split) }
        : edit),
      startUs: microseconds(start),
      endUs: microseconds(end),
      requestedStartUs: microseconds(requestedStart),
      requestedEndUs: microseconds(requestedEnd),
    })),
    timeMap: map.map(({ sourceStart, sourceEnd, resultStart, resultEnd, ...segment }) => ({
      ...segment,
      sourceStartUs: microseconds(sourceStart),
      sourceEndUs: microseconds(sourceEnd),
      resultStartUs: microseconds(resultStart),
      resultEndUs: microseconds(resultEnd),
    })),
    telemetry: telemetryData(montage ? null : args.telemetry),
  };
  const entries = document.annotations.map((annotation, index) => ({
    time: annotations[index]?.event
      ? annotations[index].event.resultStartUs === null
        ? null
        : annotations[index].event.resultStartUs / 1e6
      : annotation.anchor.kind === 'point'
        ? annotation.anchor.time
        : annotation.anchor.kind === 'range'
          ? annotation.anchor.start
          : null,
    label: args.labels.comment,
    text: `${annotations[index]?.excludedFromResult ? `${args.labels.excluded}\n` : ''}${annotation.text}`,
  }));
  for (const edit of document.edits)
    entries.push({
      time: edit.start,
      label:
        edit.kind === 'cut'
          ? args.labels.cut
          : edit.kind === 'transition'
            ? args.labels.transition
            : args.labels.speed,
      text: [
        `${edit.start.toFixed(3)}–${edit.end.toFixed(3)} s`,
        edit.kind === 'speed' ? ` · ${edit.rate}× · ${edit.audio}` : '',
      ].join(''),
    });
  if (montage) {
    for (const event of montage.events) {
      entries.push({
        time: event.resultStartUs === null ? null : event.resultStartUs / 1e6,
        label: args.labels.telemetry,
        text: [
          event.excludedFromResult ? args.labels.excluded : '',
          event.eventType,
          montage.files[event.file - 1]?.filename,
          '#' + event.clip,
          event.sourceStartUs / 1e6 + ' s',
        ]
          .filter(Boolean)
          .join(' · '),
      });
    }
  } else if (args.telemetry)
    for (const marker of projectReviewTelemetry(
      { ...args.telemetry, cursorTrack: null },
      workspace.source.duration
    ).markers)
      entries.push({ time: marker.start, label: args.labels.telemetry, text: marker.eventType });
  entries.sort((a, b) => (a.time ?? -1) - (b.time ?? -1));
  return [
    `# ${args.labels.title}`,
    `## ${args.labels.source}`,
    fenced(payload.source.filename),
    `## ${args.labels.timeline}`,
    entries.length
      ? entries
          .map(
            (entry) =>
              `### ${entry.time === null ? '' : `${entry.time.toFixed(3)} s · `}${entry.label}\n\n${fenced(entry.text)}`
          )
          .join('\n\n')
      : args.labels.empty,
    ...(montage
      ? montage.files.flatMap((file) => {
          const track = file.telemetry.cursorTrack;
          return track?.availability === 'present'
            ? [args.labels.cursorSummary(track.sampleCount)]
            : [];
        })
      : args.telemetry?.cursorTrack
        ? [args.labels.cursorSummary(args.telemetry.cursorTrack.samples.length)]
        : []),
    `## ${args.labels.machineData}`,
    fenced(JSON.stringify(payload, null, 2), 'json'),
    '',
  ].join('\n\n');
}
