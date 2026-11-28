import { expect, it, vi } from 'vitest';
import { REVIEW_KEY_DEFAULT } from '../action-feedback/key-animation';
import { createVideoProjectFromRecording } from '../factories/creation';
import { applyVideoProjectMutationPatch } from '../mutation';
import { encodeRecordingEventCadence } from './records';
import { prepareRecordingEventsProject, type ReadRecordingEventRange } from './project-window';
import {
  recordingEventProjectActions,
  recordingEventProjectSignals,
  recordingEventProjectCadence,
  recordingEventsProjectCoversTime,
  type RecordingEventWindowRecord,
} from './project-facts';
import type { RecordingEventsDescriptor } from './types';

const descriptor: RecordingEventsDescriptor = {
  format: 'recording-events-v1',
  formatVersion: 1,
  algorithm: 'lossless-v1',
  encoding: 'json-utf8-v1',
  eventStreamId: 'a'.repeat(32),
  state: 'complete',
  finalized: true,
  totalBlocks: 10000,
  totalRecords: 1000000,
  totalBytes: 50000000,
  streamSha256: 'b'.repeat(64),
};
function fixture() {
  const project = createVideoProjectFromRecording({
    recordingId: 'recording',
    filename: 'source.webm',
    width: 640,
    height: 360,
    duration: 5000,
    mimeType: 'video/webm',
    size: 100,
    hasAudio: false,
    sourceNormalizedActionEvents: [],
    recordingSignals: [],
  });
  return applyVideoProjectMutationPatch(project, {
    actionFeedback: project.actionFeedback!.map((group) => ({ ...group, events: descriptor })),
  });
}
const readEmpty = () =>
  vi.fn<ReadRecordingEventRange>(async () => ({ writerGeneration: 'generation', records: [] }));

it('keeps nullable keyboard edges, anonymous holds and direct microsecond cadence outside project JSON', async () => {
  const project = fixture();
  const group = project.actionFeedback![0]!;
  const cadence = encodeRecordingEventCadence('exact-cadence', [86_400_000_001, 86_400_000_101]);
  const records: RecordingEventWindowRecord[] = [
    {
      kind: 'action',
      recordSeq: 1,
      segmentId: 0,
      activeTimeUs: 100,
      action: {
        id: 'unknown-down',
        kind: 'KEY',
        timeUs: 100,
        durationUs: 0,
        point: null,
        label: 'Ctrl+S',
        preset: 'NONE',
        data: {
          downTimeUs: null,
          upTimeUs: 100,
          pressDurationUs: null,
          lastObservedTimeUs: 100,
          repeatCount: 0,
          completion: 'released',
          keyboardAttackId: null,
          keyboardOnsetTimeUs: null,
          groupId: null,
          continuationOf: null,
          ctrlKey: true,
          altKey: null,
          shiftKey: false,
          metaKey: null,
        },
      },
    },
    {
      kind: 'signal',
      recordSeq: 2,
      segmentId: 0,
      activeTimeUs: 200,
      signal: {
        id: 'hold',
        kind: 'keyboard-hold',
        startTimeUs: 1,
        endTimeUs: 99,
        point: null,
        data: {
          privacy: 'normal',
          downTimeUs: 1,
          upTimeUs: null,
          pressDurationUs: null,
          lastObservedTimeUs: 99,
          repeatCount: 7,
          completion: 'lost',
        },
      },
    },
    {
      kind: 'keyboard-repeat-block',
      recordSeq: 3,
      segmentId: 0,
      activeTimeUs: 300,
      ownerKind: 'signal',
      ownerId: 'typing',
      phase: 'onset',
      cadence,
    },
  ];
  const before = JSON.stringify(project);
  const rendered = await prepareRecordingEventsProject(project, { start: 0, end: 1 }, async () => ({
    writerGeneration: 'generation',
    records,
  }));
  expect(recordingEventProjectActions(rendered)[0]?.data).toMatchObject({
    downTime: null,
    upTime: 0.0001,
    pressDuration: null,
    keyboardOnsetTime: null,
    combo: 'Ctrl+S',
    ctrlKey: true,
    altKey: null,
  });
  expect(recordingEventProjectActions(rendered)[0]?.anchor).toMatchObject({
    sourceEventId: 'unknown-down',
    sourceTime: 0.0001,
  });
  expect(recordingEventProjectSignals(rendered, group)[0]).toMatchObject({
    kind: 'typing',
    endTime: 0.000099,
    data: { keyboardHold: true, upTime: null, repeatCount: 7, completion: 'lost' },
  });
  expect(recordingEventProjectCadence(rendered, group, 'signal', 'typing')?.onsets).toEqual([
    cadence,
  ]);
  expect(recordingEventsProjectCoversTime(rendered, 0.5)).toBe(true);
  expect(recordingEventsProjectCoversTime(rendered, 2)).toBe(false);
  expect(JSON.stringify(rendered)).toBe(before);
  expect(JSON.stringify(project)).toBe(before);
});

it('queries trimmed and rated source ranges with the admitted feedback reach', async () => {
  const project = fixture();
  const clip = project.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Missing source.');
  clip.startTime = 2;
  clip.sourceStart = 100;
  clip.sourceDuration = 20;
  clip.duration = 10;
  clip.playbackRate = 2;
  const read = readEmpty();
  await prepareRecordingEventsProject(project, { start: 2, end: 3 }, read);
  expect(read).toHaveBeenCalledWith(
    expect.objectContaining({ fromTimeUs: 86_000_000, toTimeUs: 116_000_000 }),
    descriptor
  );
});

it('uses the held source frame rather than advancing capture time during a playback hold', async () => {
  const project = fixture();
  const clip = project.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Missing source.');
  clip.startTime = 100;
  clip.sourceStart = 0;
  clip.sourceDuration = 20;
  clip.duration = 5;
  clip.playbackRate = 2;
  clip.playbackWindow = { offset: 2, extent: 7, holdAt: 1 };
  const read = readEmpty();
  await prepareRecordingEventsProject(project, { start: 100.2, end: 100.5 }, read);
  expect(read).toHaveBeenCalledWith(
    expect.objectContaining({ fromTimeUs: 0, toTimeUs: 16_000_000 }),
    descriptor
  );
});

it('queries disjoint source appearances separately and rejects a generation change across them', async () => {
  const project = fixture();
  const clip = project.clips[0]!;
  if (clip.type !== 'VIDEO') throw new Error('Missing source.');
  clip.duration = 1;
  clip.sourceStart = 100;
  clip.sourceDuration = 1;
  project.clips.push({ ...clip, id: 'second', sourceStart: 1000 });
  const read = readEmpty();
  await prepareRecordingEventsProject(project, { start: 0, end: 1 }, read);
  expect(read.mock.calls.map(([range]) => [range.fromTimeUs, range.toTimeUs])).toEqual([
    [93_000_000, 108_000_000],
    [993_000_000, 1008_000_000],
  ]);
  read
    .mockResolvedValueOnce({ writerGeneration: 'first', records: [] })
    .mockResolvedValueOnce({ writerGeneration: 'successor', records: [] });
  await expect(prepareRecordingEventsProject(project, { start: 0, end: 1 }, read)).rejects.toThrow(
    'source changed'
  );
});

it(
  'invalidates copied render facts after source timing or descriptor changes but keeps ' +
    'authored key style changes',
  async () => {
    const project = fixture();
    const group = project.actionFeedback![0]!;
    const rendered = await prepareRecordingEventsProject(
      project,
      { start: 0, end: 1 },
      async () => ({
        writerGeneration: 'generation',
        records: [
          {
            kind: 'signal',
            recordSeq: 1,
            segmentId: 0,
            activeTimeUs: 1000000,
            signal: {
              id: 'idle',
              kind: 'cursor-idle',
              startTimeUs: 0,
              endTimeUs: 1000000,
              point: null,
              data: { source: 'browser-cursor' },
            },
          },
        ],
      })
    );
    expect(recordingEventProjectSignals(rendered, group)).toHaveLength(1);
    const styled = applyVideoProjectMutationPatch(rendered, {
      actionFeedback: [{ ...group, keyDefaults: { ...REVIEW_KEY_DEFAULT, enabled: true } }],
    });
    expect(recordingEventsProjectCoversTime(styled, 0.5)).toBe(true);
    expect(recordingEventProjectSignals(styled, styled.actionFeedback![0]!)).toHaveLength(1);
    const moved = applyVideoProjectMutationPatch(rendered, {
      clips: rendered.clips.map((clip) => ({ ...clip, startTime: 100 })),
    });
    expect(recordingEventsProjectCoversTime(moved, 0.5)).toBe(false);
    expect(recordingEventProjectSignals(moved, group)).toEqual([]);
    const changed = applyVideoProjectMutationPatch(rendered, {
      actionFeedback: [{ ...group, events: { ...descriptor, streamSha256: 'c'.repeat(64) } }],
    });
    expect(recordingEventsProjectCoversTime(changed, 0.5)).toBe(false);
    expect(recordingEventProjectSignals(changed, changed.actionFeedback![0]!)).toEqual([]);
  }
);

it('reads the authored action reach and rejects a cached window with obsolete reach', async () => {
  const project = fixture();
  const read = readEmpty();
  const rendered = await prepareRecordingEventsProject(project, { start: 100, end: 101 }, read);
  const changed = applyVideoProjectMutationPatch(rendered, {
    actionFeedback: rendered.actionFeedback!.map((group) => ({
      ...group,
      actionOverrides: [{ id: 'action', presentation: { duration: 20, offset: -3 } }],
    })),
  });
  expect(recordingEventsProjectCoversTime(changed, 100)).toBe(false);
  read.mockClear();
  await prepareRecordingEventsProject(changed, { start: 100, end: 101 }, read);
  expect(read).toHaveBeenCalledWith(
    expect.objectContaining({ fromTimeUs: 77000000, toTimeUs: 124000000 }),
    descriptor
  );
});

it('reads only the retained source interval for a moved event and invalidates it after authoring changes', async () => {
  const seed = fixture();
  const clip = seed.clips.find((clip) => clip.type === 'VIDEO')!;
  const project = applyVideoProjectMutationPatch(seed, {
    sourceInteractionDocuments: [
      {
        id: 'authored',
        binding: { assetId: clip.assetId, sourceInstanceId: clip.sourceInstanceId! },
        cursorMotions: [],
        cursorEnabled: false,
        keyboardEnabled: true,
        mouseEnabled: true,
        timeline: {
          presses: [],
          overrides: [
            {
              ref: { kind: 'action', id: 'moved' },
              start: 100,
              end: 101,
              enabled: true,
              sourceRange: { start: 2000, end: 2001 },
            },
          ],
        },
      },
    ],
  });
  const read = readEmpty();
  const rendered = await prepareRecordingEventsProject(project, { start: 100, end: 101 }, read);
  expect(read.mock.calls.map(([range]) => [range.fromTimeUs, range.toTimeUs])).toEqual([
    [93000000, 108000000],
    [2000000000, 2001000000],
  ]);
  expect(recordingEventsProjectCoversTime(rendered, 100.5)).toBe(true);
  const changed = applyVideoProjectMutationPatch(rendered, {
    sourceInteractionDocuments: [
      { ...project.sourceInteractionDocuments![0]!, timeline: { presses: [], overrides: [] } },
    ],
  });
  expect(recordingEventsProjectCoversTime(changed, 100.5)).toBe(false);
  read.mockClear();
  await prepareRecordingEventsProject(changed, { start: 100, end: 101 }, read);
  expect(read.mock.calls.map(([range]) => [range.fromTimeUs, range.toTimeUs])).toEqual([
    [93000000, 108000000],
  ]);
});

it('queries a retained source range through the result clock after a converted clip moves', async () => {
  const seed = fixture();
  const clip = seed.clips.find((clip) => clip.type === 'VIDEO')!;
  const project = applyVideoProjectMutationPatch(seed, {
    clips: seed.clips.map((item) =>
      item.id === clip.id
        ? { ...clip, sourceInteractionTiming: { time: 100, sourceTime: 0, rate: 1 } }
        : item
    ),
    sourceInteractionDocuments: [
      {
        id: 'authored',
        binding: { assetId: clip.assetId, sourceInstanceId: clip.sourceInstanceId! },
        cursorMotions: [],
        cursorEnabled: false,
        keyboardEnabled: true,
        mouseEnabled: true,
        timeline: {
          presses: [],
          overrides: [
            {
              ref: { kind: 'action', id: 'moved' },
              start: 200,
              end: 201,
              timeDomain: 'result',
              enabled: true,
              sourceRange: { start: 2000, end: 2001 },
            },
          ],
        },
      },
    ],
  });
  const read = readEmpty();
  await prepareRecordingEventsProject(project, { start: 100, end: 101 }, read);
  expect(read.mock.calls.map(([range]) => [range.fromTimeUs, range.toTimeUs])).toEqual([
    [93000000, 108000000],
    [2000000000, 2001000000],
  ]);
});

it('includes post-gap anchored override sourceRange when render window hits a later visualAnchor span', async () => {
  const seed = fixture();
  const clip = seed.clips.find((clip) => clip.type === 'VIDEO')!;
  const project = applyVideoProjectMutationPatch(seed, {
    clips: seed.clips.map((item) =>
      item.id === clip.id
        ? { ...clip, sourceInteractionTiming: { time: 0, sourceTime: 0, rate: 1 } }
        : item
    ),
    sourceInteractionDocuments: [
      {
        id: 'authored-anchored',
        binding: { assetId: clip.assetId, sourceInstanceId: clip.sourceInstanceId! },
        cursorMotions: [],
        cursorEnabled: false,
        keyboardEnabled: true,
        mouseEnabled: true,
        timeline: {
          presses: [],
          overrides: [
            {
              ref: { kind: 'signal', id: 'typing-gap' },
              start: 1.8,
              end: 2.2,
              timeDomain: 'result',
              visualAnchor: [
                { start: 1.8, end: 2.0, offset: 0, rate: 1 },
                { start: 150, end: 150.2, offset: 0.2, rate: 1 },
              ],
              enabled: true,
              sourceRange: { start: 2000, end: 2001 },
            },
          ],
        },
      },
    ],
  });
  expect(project.version).toBe(57);
  const read = readEmpty();
  // Window [149, 151] is far past override.end (2.2) but hits the post-gap visualAnchor span [150, 150.2].
  await prepareRecordingEventsProject(project, { start: 149, end: 151 }, read);
  expect(read.mock.calls.map(([range]) => [range.fromTimeUs, range.toTimeUs])).toEqual([
    [142_000_000, 158_000_000],
    [2_000_000_000, 2_001_000_000],
  ]);
});

it('checks override eligibility before span scans and indexes canonical spans', async () => {
  const seed = fixture();
  const baseClip = seed.clips.find((clip) => clip.type === 'VIDEO')!;
  if (baseClip.type !== 'VIDEO') throw new Error('Missing video clip');
  const clips = Array.from({ length: 16 }, (_, i) => ({
    ...baseClip,
    id: `win-clip-${i}`,
    startTime: i,
    duration: 1,
    sourceStart: i,
    sourceDuration: 1,
    sourceInteractionTiming: { time: i, sourceTime: i, rate: 1 },
  }));

  let inertReads = 0;
  const inertSpans = Array.from(
    { length: 64 },
    (_, i) =>
      new Proxy(
        { start: 100 + i * 2, end: 100 + i * 2 + 1, offset: i, rate: 1 },
        {
          get(target, prop, receiver) {
            if (prop === 'start' || prop === 'end') inertReads += 1;
            return Reflect.get(target, prop, receiver);
          },
        }
      )
  );
  let canonicalReads = 0;
  const canonicalSpans = Array.from(
    { length: 64 },
    (_, i) =>
      new Proxy(
        { start: 100 + i * 2, end: 100 + i * 2 + 0.5, offset: i, rate: 1 },
        {
          get(target, prop, receiver) {
            if (prop === 'start' || prop === 'end') canonicalReads += 1;
            return Reflect.get(target, prop, receiver);
          },
        }
      )
  );

  const project = {
    ...seed,
    duration: 16,
    clips,
    sourceInteractionDocuments: [
      {
        id: 'doc-elig',
        binding: { assetId: baseClip.assetId, sourceInstanceId: baseClip.sourceInstanceId! },
        cursorMotions: [],
        cursorEnabled: false,
        keyboardEnabled: true,
        mouseEnabled: true,
        timeline: {
          presses: [],
          overrides: [
            {
              ref: { kind: 'action' as const, id: 'disabled-ov' },
              timeDomain: 'result' as const,
              start: 100,
              end: 228,
              enabled: false,
              sourceRange: { start: 180, end: 185 },
              visualAnchor: inertSpans,
            },
            {
              ref: { kind: 'action' as const, id: 'missing-range-ov' },
              timeDomain: 'result' as const,
              start: 100,
              end: 228,
              enabled: true,
              visualAnchor: inertSpans,
            },
            {
              ref: { kind: 'action' as const, id: 'canonical-nonmatch' },
              timeDomain: 'result' as const,
              start: 100,
              end: 228,
              enabled: true,
              sourceRange: { start: 190, end: 195 },
              visualAnchor: canonicalSpans,
            },
            {
              ref: { kind: 'action' as const, id: 'non-monotonic-match' },
              timeDomain: 'result' as const,
              start: 15,
              end: 15.5,
              enabled: true,
              sourceRange: { start: 300, end: 302 },
              visualAnchor: [
                { start: 50, end: 51, offset: 0, rate: 1 },
                { start: 15.2, end: 15.4, offset: 1, rate: 1 },
              ],
            },
          ],
        },
      },
    ],
  };

  const queriedRanges: [number, number][] = [];
  const read = vi.fn<ReadRecordingEventRange>(async (range) => {
    queriedRanges.push([range.fromTimeUs, range.toTimeUs]);
    return { writerGeneration: 'gen-1', records: [] };
  });
  await prepareRecordingEventsProject(project, { start: 0, end: 16 }, read);
  expect(inertReads).toBe(0);
  expect(canonicalReads).toBeLessThan(400);
  expect(queriedRanges.some(([from, to]) => from <= 300_000_000 && to >= 302_000_000)).toBe(true);
});
