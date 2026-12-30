import { readFile } from 'node:fs/promises';
import { BlobSource, EncodedPacketSink, Input, MP4 } from 'mediabunny';
import { expect, it } from 'vitest';
import type { RecordingSetMember } from '../../contracts/native-app/recording-set-manifest';
import { inspectRecordingSetSource } from './recording-set';
import { inspectReviewVideo } from './source';

async function fixture() {
  const bytes = await readFile('tooling/test/e2e/fixtures/review-avc-aac.mp4');
  const member: RecordingSetMember = {
    key: '1'.repeat(32),
    role: 'screen',
    width: 160,
    height: 90,
    fpsNum: 10,
    fpsDen: 1,
    audio: 'aac',
    totalBytes: bytes.length,
    fileDurationUs: 12_000_000,
    chunkCount: 1,
    sha256: 'a'.repeat(64),
    runs: [[0, 12_000_000, 0, 12_000_000]],
    audioRuns: [[0, 12_000_000, 0, 12_000_000]],
  };
  return { bytes, member };
}

const signal = new AbortController().signal;
it('admits AVC with B frames, edit lists and AAC priming without a DOM decoder', async () => {
  const { bytes, member } = await fixture();
  await inspectRecordingSetSource(new Blob([bytes]), member, signal);
  await inspectRecordingSetSource(
    new Blob([bytes]),
    {
      ...member,
      runs: [
        [0, 3_000_000, 0, 3_000_000],
        [6_000_000, 10_000_000, 6_000_000, 10_000_000],
      ],
    },
    signal
  );
});

it('refuses inconsistent metadata and hostile compact runs before expanding them', async () => {
  const { bytes, member } = await fixture();
  const file = new Blob([bytes]);
  for (const patch of [
    { audio: 'none' as const },
    { width: 161 },
    { height: 91 },
    { totalBytes: 123 },
    { fpsNum: 1 },
    { fileDurationUs: 20_000_000 },
  ])
    await expect(
      inspectRecordingSetSource(file, { ...member, ...patch }, signal)
    ).rejects.toThrow();
  for (const [field, change] of [
    ['stts', 12],
    ['stsz', 12],
    ['elst', 16],
    ['stsc', 12],
  ] as const) {
    const altered = Buffer.from(bytes);
    const offset = bytes.indexOf(field);
    expect(offset).toBeGreaterThan(0);
    altered.writeUInt32BE(0xffff_ffff, offset + change);
    await expect(inspectRecordingSetSource(new Blob([altered]), member, signal)).rejects.toThrow();
  }
  await expect(inspectRecordingSetSource(file, member, AbortSignal.abort())).rejects.toThrow();
});

function words(...values: number[]) {
  const data = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => data.writeUInt32BE(value, i * 4));
  return data;
}

function box(label: string, ...parts: Buffer[]) {
  return Buffer.concat([
    words(8 + parts.reduce((sum, part) => sum + part.length, 0)),
    Buffer.from(label),
    ...parts,
  ]);
}

/** Reuse the repository fixture's codec headers and key packet. Only the sample tables matter. */
async function windowsClock(
  fps: number,
  frames: number,
  packets: number,
  timing?: {
    videoTicks: number;
    audioTicks: number;
    composition: Buffer;
    decode?: Buffer;
    movie?: { scale: number; video: number; end: number };
  }
) {
  const { bytes, member } = await fixture();
  const input = new Input({ source: new BlobSource(new Blob([bytes])), formats: [MP4] });
  const start = bytes.indexOf('moov');
  const template = (name: string, audio = false) => {
    const first = bytes.indexOf(name, start);
    const at = (audio ? bytes.indexOf(name, first + 4) : first) - 4;
    expect(at).toBeGreaterThan(0);
    return Buffer.from(bytes.subarray(at, at + bytes.readUInt32BE(at)));
  };
  const prefix = Buffer.concat([
    bytes.subarray(0, bytes.readUInt32BE(0)),
    box('uuid', Buffer.alloc(31)),
  ]);
  const payloads: Buffer[] = [];
  const scale = timing?.movie?.scale ?? fps * 1000;
  let offset = prefix.length + 8;
  async function track(audio: boolean) {
    const n = audio ? packets : frames;
    const step = audio ? 1024 : 1000;
    const rate = audio ? 48_000 : fps * 1000;
    const duration = timing ? (audio ? timing.audioTicks : timing.videoTicks) : n * step - 1;
    const source = audio ? await input.getPrimaryAudioTrack() : await input.getPrimaryVideoTrack();
    const sample = await new EncodedPacketSink(source!).getFirstPacket();
    const packet = Buffer.from(sample!.data);
    const payload = Buffer.concat(Array.from({ length: n }, () => packet));
    payloads.push(payload);
    const composition = Array.from({ length: n }, (_, i) => {
      if (audio) return 0;
      const frame = i % fps;
      if (frame === 0 || frame === fps - 1 || i === n - 1) return 1000;
      return frame % 2 ? 2000 : 0;
    });
    const ctts =
      timing?.composition ?? box('ctts', words(0, n, ...composition.flatMap((time) => [1, time])));
    const table = box(
      'stbl',
      template('stsd', audio),
      !audio && timing?.decode ? timing.decode : box('stts', words(0, 1, n, step)),
      ...(audio && timing ? [] : [ctts]),
      box('stsc', words(0, 1, 1, n, 1)),
      box('stsz', words(0, packet.length, n)),
      box('stco', words(0, 1, offset)),
      ...(audio ? [] : [box('stss', words(0, 1, 1))])
    );
    offset += payload.length;
    const media = template('mdhd', audio);
    media.writeUInt32BE(rate, 20);
    media.writeUInt32BE(duration, 24);
    const header = template('tkhd', audio);
    const end =
      !audio && timing?.movie ? timing.movie.video : Math.floor((duration * scale) / rate);
    header.writeUInt32BE(end, 28);
    const info = box('minf', template(audio ? 'smhd' : 'vmhd'), template('dinf', audio), table);
    return box('trak', header, box('mdia', media, template('hdlr', audio), info));
  }
  try {
    const header = template('mvhd');
    header.writeUInt32BE(scale, 20);
    header.writeUInt32BE(timing?.movie?.end ?? timing?.videoTicks ?? frames * 1000 - 1, 24);
    const tracks = [await track(false)];
    if (packets) tracks.push(await track(true));
    const data = Buffer.concat([prefix, box('mdat', ...payloads), box('moov', header, ...tracks)]);
    const first = Math.floor(1e6 / fps);
    const end = Math.floor(((frames + 1) * 1e6) / fps);
    const sound = Math.floor((packets * 1024 * 1e6) / 48_000);
    member.fpsNum = fps;
    member.totalBytes = data.length;
    member.fileDurationUs = end;
    member.runs = [[first, end, first, end]];
    member.audio = packets ? 'aac' : 'none';
    member.audioRuns = packets ? [[0, sound, 0, sound]] : [];
    return { data, member };
  } finally {
    input.dispose();
  }
}

it('keeps the positive video PTS and the final frame beyond the Windows movie header', async () => {
  for (const [fps, frames, packets] of [
    [30, 154, 0],
    [24, 278, 515],
  ] as const) {
    const { data, member } = await windowsClock(fps, frames, packets);
    const blob = new Blob([data]);
    const mimeType = await inspectRecordingSetSource(blob, member, signal);
    const end = member.fileDurationUs;
    const file = new File([data], 'desktop.mp4', { type: 'video/mp4' });
    const id = 'recording-' + 'a'.repeat(64);
    const inspected = await inspectReviewVideo(file, signal);
    expect(inspected.source.mimeType).toMatch(/^video\/mp4; codecs="avc1\./);
    expect(inspected.source.mimeType).toBe(mimeType);
    expect(inspected.source.duration).toBeLessThan(end / 1e6);
    const source = {
      ...inspected.source,
      duration: end / 1e6,
      id,
      assetId: 'original',
      mediaId: 'recording:' + id,
      hasAudio: !!packets,
      recording: { id, role: 'display' as const, groupId: 'group', startedAt: 0 },
    };
    const reopened = await inspectReviewVideo(file, signal, source);
    expect(reopened.source).toEqual({ ...inspected.source, duration: end / 1e6 });
    expect(reopened.hasAudio).toBe(!!packets);
    expect(
      (await inspectReviewVideo(file, signal, { ...source, id: 'initial-source' })).source
    ).toEqual(inspected.source);
    const swapped = { ...source, duration: (end - 1) / 1e6 };
    expect((await inspectReviewVideo(file, signal, swapped)).source.duration).not.toBe(
      swapped.duration
    );
    const early: RecordingSetMember = { ...member, runs: [[0, end, 0, end]] };
    await expect(inspectRecordingSetSource(blob, early, signal)).rejects.toThrow();
    await expect(
      inspectRecordingSetSource(blob, { ...member, fileDurationUs: end + 1 }, signal)
    ).rejects.toThrow();
    if (packets) {
      expect(member.audioRuns).toEqual([[0, 10_986_666, 0, 10_986_666]]);
      const late: RecordingSetMember = { ...member, audioRuns: [[0, end, 0, end]] };
      await expect(inspectRecordingSetSource(blob, late, signal)).rejects.toThrow();
    }
    for (const tag of ['tkhd', 'mdhd', 'mvhd']) {
      const wrong = Buffer.from(data);
      const offset = data.indexOf(tag, data.lastIndexOf('moov')) + (tag === 'tkhd' ? 24 : 20);
      wrong.writeUInt32BE(frames * 1000 - 3, offset);
      await expect(inspectRecordingSetSource(new Blob([wrong]), member, signal)).rejects.toThrow();
    }
  }
});

/** Measured Windows sample tables for a two-window capture and a synthetic camera sweep. */
function shiftedComposition(frames: number, period: number, base: number, halfTick: boolean) {
  const rows: number[] = [];
  for (let i = 0; i < frames; i++) {
    if (i === period) continue;
    if (i === period - 1) rows.push(2, base + 1000);
    else if (!i || (i === frames - 1 && i % 2)) rows.push(1, base + 1000);
    else {
      // The exact half-tick input alternates between two bases inside the same GOP.
      const extra = halfTick && [0, 1, 4].includes(i % 6) ? 1 : 0;
      rows.push(1, base + (i % 2 ? 2000 : 0) + extra);
    }
  }
  return box('ctts', words(0, rows.length / 2, ...rows));
}

interface MeasuredClock {
  video: [fps: number, frames: number, period: number, base: number, ticks: number];
  audio: [packets: number, ticks: number];
  times: [shiftUs: number, firstUs: number, endUs: number, audioEndUs: number];
}

const primary: MeasuredClock = {
  video: [30, 104, 60, 1757, 105_756],
  audio: [163, 166_912],
  times: [541_632, 91_900, 3_558_566, 3_477_333],
};
const camera: MeasuredClock = {
  video: [30, 104, 90, 1756, 105_756],
  audio: [165, 168_959],
  times: [0, 91_866, 3_558_533, 3_520_000],
};
const camera60: MeasuredClock = {
  video: [60, 104, 180, 3513, 107_512],
  audio: [84, 86_015],
  times: [0, 75_216, 1_808_550, 1_792_000],
};

async function shiftedClock(
  clock: MeasuredClock,
  variation: { halfTick?: boolean; decode?: Buffer } = {}
) {
  const [fps, frames, period, base, videoTicks] = clock.video;
  const [packets, audioTicks] = clock.audio;
  const [shift, start, end, sound] = clock.times;
  const { data, member } = await windowsClock(fps, frames, packets, {
    videoTicks,
    audioTicks,
    composition: shiftedComposition(frames, period, base, variation.halfTick ?? false),
    ...(variation.decode ? { decode: variation.decode } : {}),
    // At 60 fps AAC sets the movie duration even though video has a later final PTS.
    ...(fps === 60 ? { movie: { scale: 48_000, video: 86_010, end: 86_015 } } : {}),
  });
  member.fileDurationUs = end;
  member.runs = [[shift + start, shift + end, start, end]];
  member.audioRuns = packets ? [[shift, shift + sound, 0, sound]] : [];
  const file = new File([data], 'desktop.mp4', { type: 'video/mp4' });
  const id = 'recording-' + 'b'.repeat(64);
  const retained = {
    ...(await inspectReviewVideo(file, signal)).source,
    duration: end / 1e6,
    id,
    assetId: 'original',
    mediaId: 'recording:' + id,
    hasAudio: packets > 0,
    recording: { id, role: 'display' as const, groupId: 'group', startedAt: (shift + start) / 1e6 },
  };
  return { data, file, member, retained };
}

it('admits Media Foundation clocks with both exact header roundings and early AAC', async () => {
  const cases: MeasuredClock[] = [
    primary,
    { video: [30, 119, 60, 0, 118_999], audio: [0, 0], times: [100_255, 33_333, 4_000_000, 0] },
    camera,
    { ...camera, video: [30, 104, 90, 1757, 105_756], times: [0, 91_900, 3_558_566, 3_520_000] },
    {
      video: [24, 104, 72, 1405, 105_405],
      audio: [205, 209_919],
      times: [0, 100_208, 4_433_541, 4_373_333],
    },
    camera60,
    { ...camera60, video: [60, 104, 180, 3513, 107_513] },
  ];
  for (const clock of cases) {
    const { file, member, retained } = await shiftedClock(clock);
    const mimeType = await inspectRecordingSetSource(file, member, signal);
    const reopened = await inspectReviewVideo(file, signal, retained);
    expect(reopened.source.mimeType).toBe(mimeType);
    expect(reopened.source.duration).toBe(retained.duration);
    expect(reopened.hasAudio).toBe(retained.hasAudio);
  }
  const split = await shiftedClock(primary, {
    decode: box('stts', words(0, 2, 52, 1000, 52, 1000)),
  });
  await inspectRecordingSetSource(split.file, split.member, signal);
});

it('rejects Media Foundation clocks with uneven PTS or incompatible headers and spans', async () => {
  const half = await shiftedClock(camera, { halfTick: true });
  await expect(inspectRecordingSetSource(half.file, half.member, signal)).rejects.toThrow();
  await expect(inspectReviewVideo(half.file, signal, half.retained)).rejects.toThrow();

  const uneven = await shiftedClock(primary, {
    decode: box('stts', words(0, 2, 52, 999, 52, 1001)),
  });
  await expect(inspectRecordingSetSource(uneven.file, uneven.member, signal)).rejects.toThrow();
  const silent = await shiftedClock({ ...primary, audio: [0, 0] });
  await expect(inspectRecordingSetSource(silent.file, silent.member, signal)).rejects.toThrow();
  const { data, file, member } = await shiftedClock(primary);
  for (const duration of [105_755, 105_758]) {
    const wrong = Buffer.from(data);
    for (const tag of ['tkhd', 'mdhd', 'mvhd']) {
      const field = wrong.indexOf(tag, wrong.lastIndexOf('moov')) + (tag === 'tkhd' ? 24 : 20);
      wrong.writeUInt32BE(duration, field);
    }
    await expect(inspectRecordingSetSource(new Blob([wrong]), member, signal)).rejects.toThrow();
  }
  // A later v0 offset crosses INT32_MAX. The first key packet still has a positive PTS.
  const large = await windowsClock(60, 4, 1, {
    videoTicks: 2_147_486_000,
    audioTicks: 1024,
    composition: shiftedComposition(4, 180, 2_147_482_000, false),
  });
  large.member.fileDurationUs = 35_791_450_000;
  large.member.runs = [[35_791_383_333, 35_791_450_000, 35_791_383_333, 35_791_450_000]];
  await expect
    .soft(inspectRecordingSetSource(new Blob([large.data]), large.member, signal), 'ctts sign bit')
    .rejects.toThrow();
  for (const tag of ['stts', 'ctts']) {
    const flagged = Buffer.from(data);
    flagged.writeUInt8(1, flagged.indexOf(tag, flagged.lastIndexOf('moov')) + 7);
    await expect
      .soft(inspectRecordingSetSource(new Blob([flagged]), member, signal), tag + ' flags')
      .rejects.toThrow();
  }
  const ctts = data.indexOf('ctts', data.lastIndexOf('moov'));
  const signed = Buffer.from(data);
  signed.writeUInt8(1, ctts + 4);
  await expect(inspectRecordingSetSource(new Blob([signed]), member, signal)).rejects.toThrow();
  // Reverse a B-frame pair without changing the count, min, max or sum of offsets.
  const reordered = Buffer.from(data);
  reordered.writeUInt32BE(1757, ctts + 24);
  reordered.writeUInt32BE(3757, ctts + 32);
  await expect(inspectRecordingSetSource(new Blob([reordered]), member, signal)).rejects.toThrow();
  for (const patch of [
    { fileDurationUs: 3_617_100 },
    { runs: [[633_531, 4_100_198, 91_899, 3_558_566]] },
    { audioRuns: [[541_632, 4_018_966, 0, 3_477_334]] },
  ] satisfies Partial<RecordingSetMember>[]) {
    await expect(
      inspectRecordingSetSource(file, { ...member, ...patch }, signal)
    ).rejects.toThrow();
  }
});
