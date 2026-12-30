import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from 'mediabunny';
import { createReviewPrivacy } from '../../features/video/review/annotation-effects/shape';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createReviewFragment } from '../../features/video/review/fragment';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { configuredReviewExportPlan } from './export-configuration';
import { inspectReviewMedia } from './media-index';
import { writeReviewPackets } from './packet-export';
import { buildQuickEditClipEnvelope } from '../../features/video/review/advanced/audio-plan';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { createSequence } from '../../features/video/review/montage/clips';
import { editSequence } from '../../features/video/review/montage/commands';
import { parseReviewProvenance } from '../../features/video/review/provenance';
import { expect, it, vi } from 'vitest';
import { createReviewExportFixture as fixture } from './export-lifecycle.test-support';
import { exportReviewedVideo, type ReviewExportClipPlan } from './export-lifecycle';
import { reviewRenderFrameSchedule } from './render-schedule';

it('shifts fragment clip placements across a leading cut to global output time', async () => {
  const { args, deps } = fixture();
  args.snapshot.workspace.history[0]!.after = {
    id: 'cut',
    kind: 'cut',
    start: 1,
    end: 3,
    requestedStart: 1,
    requestedEnd: 3,
  };
  args.index.processedVideoCodec = 'vp8';
  deps.writeReviewFrames.mockResolvedValue({
    videoPackets: 40,
    audioPackets: 0,
    resultDuration: 3,
    audioRanges: [],
  });
  const advanced = args.snapshot.workspace.advanced;
  advanced.ui.mode = 'advanced';
  advanced.ui.tracks.audio = true;
  advanced.audio.music = [
    {
      id: 'm',
      assetId: 'project-asset:m',
      timelineStart: 1.5,
      sourceOffset: 0,
      duration: 2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData() {
        return { duration: 2, numberOfChannels: 2, getChannelData: () => new Float32Array(96_000) };
      }
    }
  );
  try {
    await exportReviewedVideo(
      { ...args, destination: 'download', selection: { kind: 'range', start: 2, end: 6 } },
      deps
    );
  } finally {
    vi.unstubAllGlobals();
  }
  expect(deps.writeReviewPackets).not.toHaveBeenCalled();
  const call = (deps.writeReviewFrames.mock.calls[0] ?? []) as unknown as Record<string, unknown>[];
  const exported = (call[0] ?? {}) as { exportAudio?: ReviewExportClipPlan };
  // Full-output time of source 2 is 1; the clip plays at 1.5 globally → 0.5 fragment-local.
  expect(exported.exportAudio!.entries[0]).toMatchObject({ timelineStart: 0.5 });
});

it('does not publish raw video on suppressed privacy or a failed protected render', async () => {
  const { args, deps, writer } = fixture();
  const workspace = args.snapshot.workspace;
  workspace.cursor = 0;
  workspace.history = [];
  workspace.advanced.ui.mode = 'advanced';
  const region = createReviewPrivacy(2, 4, 0, 'cover');
  workspace.advanced.annotationEffects = { enabled: true, instances: [], shapeClips: [region] };
  args.index.processedVideoCodec = 'vp8';
  const render = () =>
    exportReviewedVideo(
      {
        ...args,
        destination: 'download',
        selection: { kind: 'range', start: 2, end: 4 },
      },
      deps
    );
  region.enabled = false;
  await expect(render()).rejects.toMatchObject({ reasons: ['privacy-disabled'] });
  expect(deps.writeReviewFrames).not.toHaveBeenCalled();
  region.enabled = true;
  deps.writeReviewFrames.mockRejectedValueOnce(Error('Privacy raster unavailable.'));
  await expect(render()).rejects.toThrow('Privacy raster unavailable.');
  expect(deps.writeReviewFrames).toHaveBeenCalledOnce();
  expect(deps.writeReviewPackets).not.toHaveBeenCalled();
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
  expect(writer.finalize).not.toHaveBeenCalled();
});

it('plans exact advanced fragment cuts before selecting the frame renderer', async () => {
  const { args, deps } = fixture();
  args.snapshot.workspace.advanced.ui.mode = 'advanced';
  args.snapshot.workspace.history = [];
  args.snapshot.workspace.cursor = 0;
  args.index.processedVideoCodec = 'vp8';
  deps.writeReviewFrames.mockResolvedValue({
    videoPackets: 20,
    audioPackets: 0,
    resultDuration: 2,
    audioRanges: [],
  });
  const before = structuredClone(args.snapshot);
  const result = await exportReviewedVideo(
    { ...args, destination: 'download', selection: { kind: 'range', start: 0.1, end: 2.1 } },
    deps
  );
  expect(result.receipt.filename).toMatch(
    /^Sniptale_video-review_.*_fragment-0\.100-2\.100\.webm$/
  );
  expect(deps.writeReviewPackets).not.toHaveBeenCalled();
  expect(deps.writeReviewFrames).toHaveBeenCalledWith(
    expect.objectContaining({
      edits: [
        expect.objectContaining({ kind: 'cut', start: 0, end: 0.1 }),
        expect.objectContaining({ kind: 'cut', start: 2.1, end: 6 }),
      ],
    })
  );
  expect(args.snapshot).toEqual(before);
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
});

it.each([true, false])(
  'always omits fragment bookends even with legacy preference=%s',
  async (includeBookends) => {
    const { createNewWorkspacePresentationSettings } =
      await import('../../features/video/review/advanced/presentation');
    for (const fragment of [true, false]) {
      const { args, deps } = fixture();
      args.snapshot.workspace.advanced.ui.mode = 'advanced';
      args.snapshot.workspace.advanced.presentation = createNewWorkspacePresentationSettings();
      // A fragment's bookends are neutral; an authored canvas selects the frame writer.
      args.snapshot.workspace.advanced.canvas = { width: 320, height: 180 };
      args.index.processedVideoCodec = 'vp8';
      deps.writeReviewFrames.mockResolvedValue({
        videoPackets: 60,
        audioPackets: 0,
        resultDuration: 2,
        audioRanges: [],
      });
      const before = structuredClone(args.snapshot);
      const request = {
        ...args,
        destination: 'download' as const,
        includeBookends,
        ...(fragment ? { selection: { kind: 'range' as const, start: 0, end: 2 } } : {}),
      };
      await exportReviewedVideo(request, deps);
      expect(deps.writeReviewFrames).toHaveBeenCalledWith(
        expect.objectContaining({
          includeBookends: !fragment,
          advanced: expect.objectContaining({
            presentation: before.workspace.advanced.presentation,
          }),
        })
      );
      expect(args.snapshot).toEqual(before);
    }
  }
);

it('schedules the zoom on the held frames through the selected end of a download', async () => {
  const { args, deps } = fixture();
  args.index.processedVideoCodec = 'vp8';
  const { workspace } = args.snapshot;
  workspace.advanced.ui.mode = 'advanced';
  workspace.advanced.zoom.regions = [
    {
      id: 'zoom',
      start: 2,
      end: 4,
      transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
      enter: { type: 'none', duration: 0 },
      exit: { type: 'none', duration: 0 },
    },
  ];
  workspace.history.push({
    id: 'insert-hold',
    at: 2,
    target: 'edit',
    before: null,
    after: {
      id: 'hold',
      kind: 'freeze',
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 1.96,
      frameDuration: 0.04,
    },
  });
  workspace.cursor = 2;
  const writeReviewFrames = vi.fn<
    NonNullable<Parameters<typeof exportReviewedVideo>[1]>['writeReviewFrames']
  >(async ({ index, edits }) => {
    const schedule = reviewRenderFrameSchedule(index.duration, edits, 30);
    return {
      videoPackets: schedule.flatMap((window) => window.timestamps).length,
      audioPackets: 0,
      resultDuration: schedule.at(-1)!.segment.resultEnd,
      audioRanges: [],
    };
  });
  const selection = { kind: 'range' as const, start: 1.5, end: 2, result: { start: 1.5, end: 3 } };
  const before = structuredClone(args.snapshot);
  const output = await exportReviewedVideo(
    { ...args, destination: 'download', selection },
    {
      ...deps,
      writeReviewFrames,
    }
  );
  expect(output.receipt.filename).toMatch(/fragment-1\.500-3\.000\.webm$/);
  expect(writeReviewFrames).toHaveBeenCalledOnce();
  const call = writeReviewFrames.mock.calls[0]![0];
  expect(call.fragmentOffset).toBe(1.5);
  expect(call.advanced.zoom.regions).toEqual(workspace.advanced.zoom.regions);
  const schedule = reviewRenderFrameSchedule(args.index.duration, call.edits, 30);
  expect(schedule.map((window) => window.segment.kind)).toEqual(['keep', 'freeze']);
  expect(schedule[1]!.timestamps[0]! + call.fragmentOffset).toBe(2);
  expect(schedule[1]!.sourceTimes).toEqual(Array(30).fill(1.96));
  expect(schedule[1]!.segment.resultEnd).toBe(1.5);
  expect(args.snapshot).toEqual(before);
  expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
});

it.each([
  ['preview', 'split'],
  ['download', 'gain'],
  ['download', 'mute'],
] as const)(
  'copies only the snapped sequence fragment and its provenance for %s with %s without a video encoder',
  async (destination, operation) => {
    const { args, deps, original } = fixture();
    const { workspace } = args.snapshot;
    workspace.advanced.ui.mode = 'basic';
    workspace.source.duration = args.index.duration = 12;
    args.index.boundaries = [0, 2, 4, 6, 8, 10, 12];
    args.index.audioCodec = 'opus';
    const item = {
      ...workspace.source,
      id: 'A',
      mediaId: workspace.aggregateId,
      assetId: workspace.sourceAssetId,
      hasAudio: true,
    };
    const initial = createSequence(item, {
      trackId: 'screen',
      clipId: 'first',
      occurrenceId: 'initial',
    });
    const remix = operation !== 'split';
    if (operation === 'mute') {
      workspace.advanced.audio.original.mutes = [
        { id: 'manual', kind: 'range', occurrenceId: 'initial', start: 1, end: 7, volume: 0 },
      ];
    }
    const sequence =
      operation === 'mute'
        ? initial
        : editSequence(
            initial,
            remix
              ? { kind: 'clip-audio', trackId: 'screen', clipId: 'first', patch: { volume: 0.5 } }
              : { kind: 'split', trackId: 'screen', clipId: 'first', time: 3.5 },
            () => crypto.randomUUID()
          );
    Object.assign(workspace, {
      formatVersion: 5,
      baseline: {
        sequence,
        edits: [],
        annotations: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(workspace.advanced),
      },
      history: [],
      cursor: 0,
    });
    deps.loadVideoReviewSource.mockResolvedValue({
      source: workspace.source,
      snapshot: args.snapshot,
      filename: 'clip.webm',
      file: original,
      telemetry: null,
      sequenceSource: item,
    });
    const writeReviewPackets = vi.fn<
      NonNullable<Parameters<typeof exportReviewedVideo>[1]>['writeReviewPackets']
    >(deps.writeReviewPackets);
    const before = structuredClone(args.snapshot);
    const output = await exportReviewedVideo(
      {
        ...args,
        indexAssetId: item.assetId,
        destination,
        selection: { kind: 'range', start: 2.1, end: 5.9 },
      },
      { ...deps, writeReviewPackets }
    );
    await output.release?.();
    expect(writeReviewPackets).toHaveBeenCalledOnce();
    const packet = writeReviewPackets.mock.calls[0]![0];
    expect(packet.index).toBe(args.index);
    expect(packet.edits).toMatchObject([
      { kind: 'cut', start: 0, end: 2 },
      { kind: 'cut', start: 6, end: 12 },
    ]);
    expect(parseReviewProvenance(packet.provenance)).toMatchObject({
      edits: packet.edits,
      audioReencoded: remix,
    });
    if (remix) {
      expect(packet.exportAudio?.entries).toMatchObject([{ timelineStart: -2 }]);
      const entry = packet.exportAudio!.entries[0]!;
      const volume = operation === 'mute' ? 0 : 0.5;
      expect(buildQuickEditClipEnvelope({ entry, elapsed: 2, until: 6, duration: 12 })).toEqual([
        [2, volume],
        [6, volume],
      ]);
    } else {
      expect(packet.exportAudio).toBeUndefined();
    }
    expect(output.receipt.filename).toMatch(/_fragment-2\.000-6\.000\.webm$/);
    expect(deps.writeReviewFrames).not.toHaveBeenCalled();
    expect(deps.saveRecordingsBatchSafely).not.toHaveBeenCalled();
    expect(args.snapshot).toEqual(before);
  }
);

async function fragmentPackets(file: Blob, kind: 'video' | 'audio') {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track =
      kind === 'video' ? await input.getPrimaryVideoTrack() : await input.getPrimaryAudioTrack();
    const packets = [];
    for await (const packet of new EncodedPacketSink(track!).packets()) {
      packets.push({
        timestamp: packet.timestamp,
        hash: createHash('sha256').update(packet.data).digest('hex'),
      });
    }
    return packets;
  } finally {
    input.dispose();
  }
}

it.each(['avc-aac.mp4', 'vp9-opus.webm'])(
  'keeps only the selected 2–6 second sequence packets from %s',
  async (name) => {
    const file = new Blob([await readFile(`tooling/test/e2e/fixtures/review-${name}`)]);
    const signal = new AbortController().signal;
    const index = await inspectReviewMedia(file, signal);
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = 'basic';
    const fragment = createReviewFragment({
      selection: { kind: 'range', start: 2.1, end: 5.9 },
      duration: index.duration,
      boundaries: index.boundaries,
      edits: [],
    })!;
    expect(fragment).toMatchObject({ start: 2, end: 6 });
    const plan = configuredReviewExportPlan({
      index,
      advanced,
      document: {
        sequence: sequenceFixture(index.duration),
        edits: fragment.edits,
        canvasComments: [],
      },
      sequenceFragment: true,
      videoCopyBoundaries: index.boundaries,
    });
    if (
      plan.kind !== 'ready' ||
      plan.video !== 'copy' ||
      plan.audio !== 'copy' ||
      !plan.packetEdits
    )
      throw new Error('Expected packet copy for both tracks');
    let bytes = new Uint8Array(0);
    const receipt = await writeReviewPackets({
      file,
      index,
      signal,
      edits: plan.packetEdits,
      writer: {
        async writeAt(offset, chunk) {
          const next = new Uint8Array(Math.max(bytes.length, offset + chunk.size));
          next.set(bytes);
          next.set(new Uint8Array(await chunk.arrayBuffer()), offset);
          bytes = next;
        },
      },
    });
    const result = new Blob([bytes]);
    // The final Opus packet can extend the video by one WebM tick.
    expect(Math.abs(Math.round(receipt.resultDuration * 1000) - 4000)).toBeLessThanOrEqual(1);
    expect(receipt.videoPackets).toBe(40);
    expect(receipt.audioRanges).toHaveLength(1);
    const audio = receipt.audioRanges[0]!;
    expect(receipt.resultDuration).toBe(Math.max(4, audio.resultEnd));
    expect(Math.abs(audio.sourceStart - 2)).toBeLessThan(0.022);
    expect(Math.abs(audio.sourceEnd - 6)).toBeLessThan(0.022);
    // Reopening the exported file verifies the independent entry point.
    expect((await inspectReviewMedia(result, signal)).boundaries[0]).toBe(0);
    for (const kind of ['video', 'audio'] as const) {
      const expected = (await fragmentPackets(file, kind)).filter(({ timestamp }) =>
        kind === 'video'
          ? timestamp >= 2 && timestamp < 6
          : timestamp >= audio.sourceStart && timestamp < audio.sourceEnd - 0.001
      );
      const actual = await fragmentPackets(result, kind);
      expect(actual.map((p) => p.hash)).toEqual(expected.map((p) => p.hash));
      for (const [i, packet] of actual.entries()) {
        expect(Math.abs(packet.timestamp - (expected[i]!.timestamp - 2))).toBeLessThanOrEqual(
          kind === 'video' ? 0.001 : 0.022
        );
      }
    }
  }
);
