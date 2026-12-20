import { expect, it } from 'vitest';
import type { RecordingTelemetryEntry } from '../../composition/persistence/recordings/contracts';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoProjectCursorTrack } from '../../features/video/project/defaults';
import { createVideoReviewReport } from './report';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { sequenceEventId } from '../../features/video/review/montage/events';

it('exports exact times and excluded comments, without leaking draft or undo text through hostile fences', () => {
  const annotation = {
    id: 'a',
    text: 'Look here\n```json\n{"fake":true}\n```\n<img src=x>',
    anchor: { kind: 'point' as const, time: 2.123456 },
    region: { x: 0.25, y: 0, width: 0.5, height: 1 },
  };
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'private-local-object',
      formatVersion: 1,
      source: { duration: 10, width: 800, height: 400, size: 12, mimeType: 'video/webm' },
      revision: 4,
      cursor: 2,
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 4,
      history: [
        { id: 'a1', at: 1, target: 'annotation', before: null, after: annotation },
        {
          id: 'c1',
          at: 2,
          target: 'edit',
          before: null,
          after: {
            id: 'cut',
            kind: 'cut',
            start: 2,
            end: 4,
            requestedStart: 1.9,
            requestedEnd: 4.1,
          },
        },
        {
          id: 'a2',
          at: 3,
          target: 'annotation',
          before: annotation,
          after: { ...annotation, text: 'UNDO_PRIVATE' },
        },
      ],
    },
    draft: {
      aggregateId: 'recording:r',
      revision: 1,
      before: annotation,
      annotation: { ...annotation, text: 'DRAFT_PRIVATE' },
      updatedAt: 4,
    },
  };
  const report = createVideoReviewReport({
    snapshot,
    filename: 'clip.webm',
    telemetry: null,
    labels: {
      title: 'Review',
      source: 'Source',
      timeline: 'Timeline',
      machineData: 'Machine data',
      comment: 'Comment',
      cut: 'Cut',
      speed: 'Speed',
      transition: 'Transition',
      telemetry: 'Telemetry',
      excluded: 'Excluded',
      empty: 'Empty',
      cursorSummary: (count: number) => `${count} cursor points recorded; trajectory omitted.`,
    },
  });
  expect(report).not.toContain('DRAFT_PRIVATE');
  expect(report).not.toContain('UNDO_PRIVATE');
  expect(report).not.toContain('private-local-object');
  const json = report.slice(report.indexOf('````json\n') + 9).split('\n````')[0]!;
  const payload = JSON.parse(json);
  expect(payload.timeUnit).toBe('us');
  expect(payload.annotations[0]).toMatchObject({
    anchor: { timeUs: 2123456 },
    excludedFromResult: true,
    regionPixels: { x: 200, y: 0, width: 400, height: 400 },
  });
  expect(payload.annotations[0].text).toBe(annotation.text);
  expect(payload.edits[0]).toMatchObject({ requestedStartUs: 1900000, endUs: 4000000 });
  expect(payload.exported).toBe(false);
});

it('serializes native telemetry summaries and speed intent in microseconds, retaining mapped range comments', () => {
  const source = { duration: 4, width: 320, height: 180, size: 5, mimeType: 'video/webm' };
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'private',
      formatVersion: 1,
      source,
      revision: 3,
      cursor: 2,
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 2,
      history: [
        {
          id: 'comment',
          at: 1,
          target: 'annotation',
          before: null,
          after: {
            id: 'range',
            text: 'Read while typing',
            anchor: { kind: 'range', start: 0, end: 3 },
          },
        },
        {
          id: 'speed',
          at: 2,
          target: 'edit',
          before: null,
          after: {
            id: 'fast',
            kind: 'speed',
            rate: 2,
            audio: 'mute',
            start: 1,
            end: 3,
            requestedStart: 1,
            requestedEnd: 3,
          },
        },
      ],
    },
    draft: null,
  };
  const labels = {
    title: 'Review',
    source: 'Source',
    timeline: 'Timeline',
    machineData: 'Data',
    comment: 'Comment',
    cut: 'Cut',
    speed: 'Speed',
    transition: 'Transition',
    telemetry: 'Telemetry',
    excluded: 'Excluded',
    empty: 'Empty',
    cursorSummary: (count: number) => `${count} cursor points recorded; trajectory omitted.`,
  };
  const sourceAnchor = {
    kind: 'recording-source' as const,
    recordingId: 'r',
    sourceClipId: 'clip',
    sourceTime: 1.25,
  };
  const report = createVideoReviewReport({
    snapshot,
    filename: 'video.webm',
    labels,
    telemetry: {
      recordingId: 'r',
      createdAt: 1,
      updatedAt: 1,
      captureMode: null,
      viewport: null,
      provenance: {
        source: 'native',
        normalizationVersion: 1,
        timeUnit: 'seconds',
        coordinateSpace: 'desktop',
      },
      actionEvents: [
        {
          id: 'click',
          kind: 'CLICK',
          time: 1.25,
          duration: 0.1,
          animation: { start: 1.25, end: 1.35, duration: 0.1 },
          timeBasis: 'project',
          sourceAnchor,
          point: { x: -200, y: 100 },
          label: 'Click',
          data: {},
          preset: 'NONE',
        },
      ],
      signals: [
        { id: 'typing', kind: 'typing', startTime: 1, endTime: 2, point: null, data: { count: 4 } },
      ],
      cursorTrack: {
        captureMode: 'separate',
        skin: {
          animationPreset: 'NONE',
          color: '#fff',
          hidden: false,
          preset: 'ARROW',
          scale: 1,
          shadow: false,
        },
        samples: [
          { id: 'cursor', time: 1.25, x: -200, y: 100, visible: true, sourceAnchor },
          { id: 'next', time: 1.5, x: 10, y: 20, visible: false },
        ],
      },
    },
  });
  const payload = JSON.parse(report.split('```json\n')[1]!.split('\n```')[0]!);
  expect(payload.telemetry.actionEvents[0]).toMatchObject({
    id: 'click',
    timeUs: 1250000,
    durationUs: 100000,
    preset: 'NONE',
    timeBasis: 'project',
    animation: { startUs: 1250000, endUs: 1350000, durationUs: 100000 },
    sourceAnchor: {
      kind: 'recording-source',
      recordingId: 'r',
      sourceClipId: 'clip',
      sourceTimeUs: 1250000,
    },
  });
  expect(payload.telemetry.actionEvents[0]).not.toHaveProperty('anchor');
  expect(payload.telemetry.actionEvents[0]).not.toHaveProperty('time');
  expect(payload.telemetry.actionEvents[0]).not.toHaveProperty('duration');
  expect(payload).toMatchObject({
    schemaVersion: 'sniptale.video-review.v2',
    reportKind: 'summary',
  });
  expect(payload.telemetry.cursorTrack).toEqual({
    availability: 'present',
    representation: 'summary',
    captureMode: 'separate',
    sampleCount: 2,
    includedSampleCount: 0,
    omittedReason: 'summary-report',
  });
  expect(payload.annotations[0].anchor).toEqual({ kind: 'range', startUs: 0, endUs: 3000000 });
  expect(payload.annotations[0].excludedFromResult).toBe(false);
  expect(payload.edits[0]).toMatchObject({ kind: 'speed', rate: 2, audio: 'mute' });
  expect(report).toContain('2×');
  const empty = createVideoReviewReport({
    snapshot: { ...snapshot, workspace: { ...snapshot.workspace, history: [], cursor: 0 } },
    filename: 'video.webm',
    labels,
    telemetry: null,
  });
  expect(empty).toContain('Empty');
});

it('binds actual export timing to its revision without claiming later edits were exported', () => {
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'private',
      formatVersion: 1,
      source: { duration: 8, width: 160, height: 90, size: 100, mimeType: 'video/webm' },
      revision: 2,
      cursor: 1,
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 2,
      history: [
        {
          id: 'op',
          at: 2,
          target: 'edit',
          before: null,
          after: {
            id: 'cut',
            kind: 'cut',
            start: 2,
            end: 4,
            requestedStart: 1.9,
            requestedEnd: 4.1,
          },
        },
      ],
    },
    draft: null,
  };
  const args = {
    snapshot,
    filename: 'source.webm',
    telemetry: null,
    labels: {
      title: 'Review',
      source: 'Source',
      timeline: 'Timeline',
      machineData: 'Data',
      comment: 'Comment',
      cut: 'Cut',
      speed: 'Speed',
      transition: 'Transition',
      telemetry: 'Telemetry',
      excluded: 'Excluded',
      empty: 'Empty',
      cursorSummary: (count: number) => `${count} cursor points recorded; trajectory omitted.`,
    },
    exportReceipt: {
      revision: 2,
      mediaId: 'recording:copy',
      filename: 'copy.webm',
      createdAt: 1000,
      videoPackets: 60,
      audioPackets: 300,
      resultDuration: 6,
      audioRanges: [{ sourceStart: 4.001, sourceEnd: 8.001, resultStart: 2, resultEnd: 6 }],
      videoReencoded: true,
    },
  };
  const report = createVideoReviewReport(args);
  expect(report).toContain('"exported": true');
  expect(report).toContain('"sourceStartUs": 4001000');
  expect(report).toContain('"resultDurationUs": 6000000');
  expect(report).toContain('"videoReencoded": true');
  expect(report).not.toContain('private');
  snapshot.workspace.revision = 3;
  const later = createVideoReviewReport(args);
  expect(later).toContain('"exported": false');
  expect(later).toContain('"matchesCurrentRevision": false');
  expect(later).toContain('"mediaId": "recording:copy"');
});

it('reports baked v2 source provenance without adding its edits to current history', async () => {
  const { createPresentationReviewProvenance } =
    await import('../../features/video/review/provenance');
  const { createNeutralPresentationSettings } =
    await import('../../features/video/review/advanced/presentation');
  const { planReviewPresentationSequence } =
    await import('../../features/video/review/presentation-sequence');
  const source = { duration: 10, width: 160, height: 90, mimeType: 'video/webm', size: 100 };
  const plan = planReviewPresentationSequence({
    settings: createNeutralPresentationSettings(),
    mainDuration: 10,
    fragmentOffset: 0,
    includeBookends: false,
    rate: { numerator: 30000, denominator: 1001 },
  });
  if (!plan.ok) throw new Error('Invalid fixture plan');
  const provenance = createPresentationReviewProvenance({
    base: {
      timeUnit: 'seconds',
      revision: 8,
      exportedAt: 1,
      source: { ...source, duration: 12, filename: 'original.webm' },
      audioReencoded: true,
      edits: [
        { id: 'original-cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
      ],
    },
    plan: plan.plan,
    output: {
      format: 'webm',
      videoCodec: 'vp9',
      width: 160,
      height: 90,
      frameRateMode: 'constant',
    },
    includeBookends: false,
    watermarkBaked: true,
  });
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:baked',
      formatVersion: 1,
      revision: 1,
      source,
      sourceAssetId: 'baked-bytes',
      advanced: createQuickEditAdvancedState(),
      history: [],
      cursor: 0,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const report = createVideoReviewReport({
    snapshot,
    filename: 'baked.webm',
    telemetry: null,
    provenance,
    labels: {
      title: 'Review',
      source: 'Source',
      timeline: 'Timeline',
      machineData: 'Data',
      comment: 'Comment',
      cut: 'Cut',
      speed: 'Speed',
      transition: 'Transition',
      telemetry: 'Telemetry',
      excluded: 'Excluded',
      empty: 'Empty',
      cursorSummary: (count: number) => `${count} cursor points recorded; trajectory omitted.`,
    },
  });
  const fenced = report.match(/```json\n([\s\S]*?)\n```/);
  expect(fenced).not.toBeNull();
  const data: unknown = JSON.parse(fenced![1]!);
  expect(data).toMatchObject({
    sourceProvenance: provenance,
    edits: [],
    source: { durationUs: 10000000 },
  });
});

function summaryFixture(sampleCount: number) {
  const samples: NonNullable<RecordingTelemetryEntry['cursorTrack']>['samples'] = [];
  samples.length = sampleCount;
  const guarded = new Proxy(samples, {
    get(target, key) {
      if (key === 'length') return target.length;
      throw new Error('Summary must never read cursor sample contents');
    },
  });
  const telemetry: RecordingTelemetryEntry = {
    recordingId: 'summary-recording',
    createdAt: 1,
    updatedAt: 1,
    captureMode: null,
    viewport: null,
    actionEvents: [],
    signals: [],
    cursorTrack: { ...createVideoProjectCursorTrack('embedded-fallback'), samples: guarded },
  };
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:summary-recording',
      sourceAssetId: 'private',
      formatVersion: 1,
      source: { duration: 338.35, width: 1280, height: 720, size: 100, mimeType: 'video/webm' },
      revision: 1,
      cursor: 0,
      advanced: createQuickEditAdvancedState(),
      history: [],
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const labels = {
    title: 'Review',
    source: 'Source',
    timeline: 'Timeline',
    machineData: 'Data',
    comment: 'Comment',
    cut: 'Cut',
    speed: 'Speed',
    transition: 'Transition',
    telemetry: 'Telemetry',
    excluded: 'Excluded',
    empty: 'Empty',
    cursorSummary: (count: number) => `${count} cursor points recorded; trajectory omitted.`,
  };
  return { snapshot, filename: 'clip.webm', telemetry, labels };
}

it('projects a large cursor history before traversal and grows only by count digits', () => {
  const args = summaryFixture(64688);
  const report = createVideoReviewReport(args);
  const payload = JSON.parse(report.split('```json\n')[1]!.split('\n```')[0]!);
  expect(payload).toMatchObject({
    schemaVersion: 'sniptale.video-review.v2',
    reportKind: 'summary',
    telemetry: {
      cursorTrack: {
        availability: 'present',
        representation: 'summary',
        captureMode: 'embedded-fallback',
        sampleCount: 64688,
        includedSampleCount: 0,
        omittedReason: 'summary-report',
      },
    },
  });
  expect(payload.telemetry.cursorTrack).not.toHaveProperty('samples');
  expect(payload.telemetry.cursorTrack).not.toHaveProperty('skin');
  expect(report).toContain('64688 cursor points recorded; trajectory omitted.');
  expect(new TextEncoder().encode(report).length).toBeLessThan(128 * 1024);
  const larger = createVideoReviewReport(summaryFixture(646880));
  expect(larger.length - report.length).toBe(2);
  expect(args.telemetry.cursorTrack?.samples.length).toBe(64688);
});

it('distinguishes unavailable telemetry, absent trajectory and recorded empty trajectory', () => {
  const args = summaryFixture(0);
  const read = (report: string) =>
    JSON.parse(report.split('```json\n')[1]!.split('\n```')[0]!).telemetry;
  expect(read(createVideoReviewReport(args)).cursorTrack).toMatchObject({
    availability: 'present',
    sampleCount: 0,
  });
  expect(
    read(createVideoReviewReport({ ...args, telemetry: { ...args.telemetry, cursorTrack: null } }))
      .cursorTrack
  ).toEqual({ availability: 'unavailable' });
  expect(read(createVideoReviewReport({ ...args, telemetry: null }))).toEqual({
    availability: 'unavailable',
  });
});

it('keeps task links, physical times, repeats and excluded events without exporting the cursor or the ledger', () => {
  const args = summaryFixture(64688);
  const { workspace } = args.snapshot;
  const original = sequenceFixture();
  const a = original.sources[0]!;
  const b = { ...a, id: 'B', duration: 4, mediaId: 'media-B', assetId: 'private-b' };
  let id = 0;
  const allocate = () => String(++id);
  const insert = {
    kind: 'insert',
    trackId: 'screen',
    source: b,
    time: 6,
    ripple: true,
    newTrack: false,
  } as const;
  const first = editSequence(original, insert, allocate);
  const next = editSequence(first, { ...insert, source: a, time: 16 }, allocate);
  const sequence = editSequence(
    next,
    { kind: 'cut', trackId: 'screen', mode: 'ripple', range: { start: 10, end: 12 } },
    allocate
  );
  const ref = { kind: 'action' as const, id: sequenceEventId('first', 'cl') };
  workspace.formatVersion = 5;
  workspace.source = a;
  workspace.advanced.ui.mode = 'advanced';
  workspace.advanced.ui.review = {
    clock: 4,
    jobs: [
      {
        id: 'note',
        created: 1,
        revision: 4,
        state: 'queued',
        sent: 2,
        completed: 0,
        messages: [{ role: 'answer', text: 'private answer' }],
        applied: [],
      },
    ],
  };
  workspace.baseline = {
    sequence,
    edits: [],
    advancedContent: workspace.advanced,
    canvasComments: [],
    annotations: [
      { id: 'note', text: 'Comment', anchor: { kind: 'point', time: 11 }, telemetryRef: ref },
    ],
  };
  const telemetry = {
    ...args.telemetry,
    actionEvents: [
      {
        id: 'cl',
        kind: 'CLICK' as const,
        time: 7.123456,
        duration: 0.1,
        label: 'click',
        preset: 'NONE' as const,
        point: null,
        data: {},
      },
    ],
  };
  const sequenceSources = new Map([
    ['A', { filename: 'A.webm', telemetry }],
    ['B', { filename: 'B.webm', telemetry: null }],
  ]);
  const report = createVideoReviewReport({ ...args, sequenceSources });
  const payload = JSON.parse(report.split('```json\n')[1]!.split('\n```')[0]!);
  expect(payload.montage.durationUs).toBe(26000000);
  expect(payload.montage.events).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        file: 1,
        sourceRef: { kind: 'action', id: 'cl' },
        sourceStartUs: 7123456,
        excludedFromResult: true,
        resultStartUs: null,
      }),
      expect.objectContaining({
        file: 1,
        sourceStartUs: 7123456,
        excludedFromResult: false,
        resultStartUs: 21123456,
      }),
    ])
  );
  expect(payload.annotations[0]).toMatchObject({
    excludedFromResult: true,
    task: { state: 'queued', revision: 4 },
    event: { file: 1, occurrence: 1 },
  });
  expect(payload.source.durationUs).toBe(26000000);
  expect(report).not.toContain('media-A');
  expect(report).not.toContain('screen');
  expect(report).toContain('64688 cursor points recorded; trajectory omitted.');
  expect(report).not.toContain('private-b');
  expect(report).not.toContain('private answer');
  expect(report).not.toContain('"samples"');
  expect(() => createVideoReviewReport({ ...args, sequenceSources: new Map() })).toThrow(
    'missing-report-source'
  );
});
