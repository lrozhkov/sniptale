import { describe, expect, it, vi } from 'vitest';
import { createCursorObservationSource, type CursorSourceMoment } from './cursor-source';
import {
  isRecordingCursorObservationPacket,
  type RecordingCursorObservationPacket,
} from '../../../contracts/video/cursor-observations';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function moment(n: number, phase = 'phase-0'): CursorSourceMoment {
  return {
    sourceClockId: phase,
    observationTimeSeconds: n / 1000,
    viewport: {
      width: 1920,
      height: 1080,
      devicePixelRatio: 1,
      visualViewportScale: 1,
      visualViewportOffsetX: 0,
      visualViewportOffsetY: 0,
    },
  };
}
const point = {
  x: 12,
  y: 14,
  observed: true,
  visible: true,
  event: 'move' as const,
  button: 'none' as const,
  relatedLocalSequence: null,
};
function setup(send?: (packet: RecordingCursorObservationPacket) => Promise<void>) {
  const packets: RecordingCursorObservationPacket[] = [];
  const source = createCursorObservationSource({
    recordingId: 'recording-1',
    project: (input) => ({
      activeTimeUs: Math.round(input.observationTimeSeconds * 1_000_000),
      clockRevision: 0,
      clock: {
        source: 'dom-event-time',
        timestampQuantumUs: null,
        resolutionBoundUs: null,
        mappingUncertaintyUs: null,
      },
    }),
    send:
      send ??
      (async (packet) => {
        packets.push(packet);
      }),
  });
  return { source, packets };
}

describe('bounded browser cursor source', () => {
  it('keeps time-based motion within one pixel and retains every click and reversal', async () => {
    const { source, packets } = setup();
    const path = Array.from({ length: 1001 }, (_, i) => ({
      ...point,
      x: 500 - Math.abs(500 - i),
      y: 80 + Math.sin(i / 70) * 50,
    }));
    path.forEach((value, i) => source.sample(moment(i), value));
    const last = path.at(-1)!;
    source.sample(moment(1001), { ...last, event: 'down', button: 'left' });
    const up = source.sample(moment(1002), { ...last, event: 'up', button: 'left' });
    source.sample(moment(1003), {
      ...last,
      event: 'click',
      button: 'left',
      relatedLocalSequence: up,
    });
    await source.flush();
    const samples = packets.flatMap((p) => p.records).filter((s) => s.kind === 'sample');
    expect(samples.length).toBeLessThan(100);
    expect(samples.map((s) => s.localSequence)).toEqual(samples.map((_, i) => i));
    expect(samples.slice(-3).map((s) => [s.event, s.activeTimeUs])).toEqual([
      ['down', 1001000],
      ['up', 1002000],
      ['click', 1003000],
    ]);
    expect(samples.at(-1)?.relatedLocalSequence).toBe(samples.at(-2)?.localSequence);
    expect(samples.some((s) => s.x === 500)).toBe(true);
    let cursor = 1;
    let error = 0;
    path.forEach(({ x, y }, i) => {
      while (samples[cursor]!.activeTimeUs < i * 1000) cursor++;
      const a = samples[cursor - 1]!,
        b = samples[cursor]!;
      const t = (i * 1000 - a.activeTimeUs) / (b.activeTimeUs - a.activeTimeUs);
      error = Math.max(
        error,
        Math.hypot(x - a.x! - (b.x! - a.x!) * t, y - a.y! - (b.y! - a.y!) * t)
      );
    });
    expect(error).toBeLessThanOrEqual(1);
  });

  it('batches independent pointer tasks without exhausting the tab message budget', async () => {
    vi.useFakeTimers();
    try {
      const { source, packets } = setup();
      for (let frame = 0; frame < 720; frame++) {
        source.sample(moment(frame * 16), { ...point, x: frame });
        await vi.advanceTimersByTimeAsync(16);
      }
      expect(packets).toHaveLength(3);
      source.close();
      expect(await source.flush()).toBe(true);
      expect(packets.flatMap((packet) => packet.records).at(-1)).toMatchObject({ x: 719 });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('streams more than 4096 distinct turns without a lifetime cap or fixed-rate filter', async () => {
    const { source, packets } = setup();
    for (let chunk = 0; chunk < 100; chunk++) {
      for (let i = 0; i < 100; i++)
        source.sample(moment(chunk * 100 + i), { ...point, x: 10 * (i % 2) });
      expect(await source.flush()).toBe(true);
    }
    expect(packets.flatMap((packet) => packet.records)).toHaveLength(10000);
    expect(packets.every(isRecordingCursorObservationPacket)).toBe(true);
    expect(packets.every((packet, i) => packet.batchSequence === i)).toBe(true);
    expect(source.pendingCount).toBe(0);
  });
  it('bounds the pending queue and sends an explicit loss range before Stop', async () => {
    const gate = deferred();
    const { source, packets } = setup();
    source.waitForCalibration(gate.promise);
    for (let i = 0; i < 10000; i++) source.sample(moment(i), { ...point, x: 10 * (i % 2) });
    source.boundary(moment(10000), 'stop');
    expect(source.pendingCount).toBe(512);
    gate.resolve();
    expect(await source.flush()).toBe(true);
    const records = packets.flatMap((packet) => packet.records);
    expect(records.filter((record) => record.kind === 'sample')).toHaveLength(512);
    expect(records.at(-2)).toEqual({
      kind: 'gap',
      reason: 'input-overflow',
      fromTimeUs: 512000,
      toTimeUs: 10000000,
      firstLostLocalSequence: 512,
      lastLostLocalSequence: 9999,
    });
    expect(records.at(-1)).toEqual({ kind: 'boundary', activeTimeUs: 10000000, reason: 'stop' });
  });
  it('retries identical bytes and sequence after a transport refusal', async () => {
    const attempts: RecordingCursorObservationPacket[] = [];
    const send = vi.fn(async (packet: RecordingCursorObservationPacket) => {
      attempts.push(structuredClone(packet));
      if (attempts.length === 1) {
        packet.records.length = 0;
        throw new Error('refused');
      }
    });
    const { source } = setup(send);
    source.sample(moment(42), point);
    expect(await source.flush()).toBe(false);
    expect(await source.flush()).toBe(true);
    expect(attempts[1]).toEqual(attempts[0]);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('drains Stop queued during pump completion before its final flush resolves', async () => {
    const terminalSend = deferred();
    const stopped = deferred();
    const packets: RecordingCursorObservationPacket[] = [];
    let finished = false;
    let finalFlush: Promise<boolean> | undefined;
    const { source } = setup(async (packet) => {
      packets.push(packet);
      if (packets.length === 1) {
        queueMicrotask(() =>
          queueMicrotask(() => {
            source.boundary(moment(2), 'stop');
            source.close();
            finalFlush = source.flush();
            void finalFlush.then(() => {
              finished = true;
            });
            stopped.resolve();
          })
        );
      } else await terminalSend.promise;
    });
    source.sample(moment(1), point);
    const initialFlush = source.flush();
    await stopped.promise;
    for (let turn = 0; turn < 6; turn++) await Promise.resolve();
    expect.soft(packets).toHaveLength(2);
    expect.soft(finished).toBe(false);
    terminalSend.resolve();
    expect(await finalFlush).toBe(true);
    expect(await initialFlush).toBe(true);
    expect(packets.flatMap((packet) => packet.records).at(-1)).toEqual({
      kind: 'boundary',
      activeTimeUs: 2000,
      reason: 'stop',
    });
    expect(source.pendingCount).toBe(0);
  });
  it('keeps source event time and applies calibration before the first drain', async () => {
    const gate = deferred();
    let offset = 0;
    const packets: RecordingCursorObservationPacket[] = [];
    const source = createCursorObservationSource({
      recordingId: 'recording-1',
      project: (input) => ({
        activeTimeUs: Math.round(input.observationTimeSeconds * 1_000_000) + offset,
        clockRevision: 7,
        clock: {
          source: 'dom-event-time',
          timestampQuantumUs: null,
          resolutionBoundUs: null,
          mappingUncertaintyUs: 400,
        },
      }),
      send: async (packet) => {
        packets.push(packet);
      },
    });
    source.waitForCalibration(gate.promise);
    source.sample(moment(15), point);
    source.sample(moment(25), point);
    expect(packets).toHaveLength(0);
    offset = 2000;
    gate.resolve();
    expect(await source.flush()).toBe(true);
    expect(packets[0]?.records).toMatchObject([{ activeTimeUs: 17000 }, { activeTimeUs: 27000 }]);
  });
  it('separates packets by phase and viewport and snapshots input coordinates', async () => {
    const { source, packets } = setup();
    const input = moment(1);
    const viewport = { ...input.viewport };
    input.viewport = viewport;
    source.sample(input, point);
    viewport.width = 1280;
    source.sample(input, point);
    source.sample(moment(2, 'phase-1'), point);
    await source.flush();
    expect(packets).toHaveLength(3);
    expect(packets[0]?.sourceInstanceId).toEqual(expect.any(String));
    expect(new Set(packets.map((packet) => packet.sourceInstanceId)).size).toBe(1);
    expect(packets.map((packet) => [packet.sourceClockId, packet.viewport.width])).toEqual([
      ['phase-0', 1920],
      ['phase-0', 1280],
      ['phase-1', 1920],
    ]);
  });
  it('keeps one in-flight packet and refuses new input after close while draining accepted input', async () => {
    const gate = deferred();
    const packets: RecordingCursorObservationPacket[] = [];
    let active = 0;
    let maximum = 0;
    const { source } = setup(async (packet) => {
      maximum = Math.max(maximum, ++active);
      packets.push(packet);
      if (packets.length === 1) await gate.promise;
      active--;
    });
    source.sample(moment(1), point);
    await Promise.resolve();
    for (let i = 2; i < 100; i++) source.sample(moment(i), { ...point, x: 10 * (i % 2) });
    source.close();
    source.sample(moment(100), point);
    gate.resolve();
    expect(await source.flush()).toBe(true);
    expect(maximum).toBe(1);
    expect(packets.flatMap((packet) => packet.records)).toHaveLength(99);
  });
});
