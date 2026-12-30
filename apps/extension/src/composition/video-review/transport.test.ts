import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { describe, expect, it, vi } from 'vitest';
import {
  createReviewPreviewPerformance,
  type PreviewDiagnosticReport,
} from './preview-performance';
import {
  createReviewTransportController,
  type ReviewTransportConfiguration,
  type ReviewTransportDependencies,
  type ReviewTransportMediaObservation,
} from './transport';
import type { ReviewEdit } from '../../features/video/review/types';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function whenPlaying(controller: ReturnType<typeof createReviewTransportController>) {
  if (controller.getStatusSnapshot().playing) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const unsubscribe = controller.subscribeStatus(() => {
      const status = controller.getStatusSnapshot();
      if (status.playing || status.mode === 'failed') {
        unsubscribe();
        if (status.playing) resolve();
        else reject(new Error(`Transport failed: ${status.failure?.kind}`));
      }
    });
  });
}

function hold(id = 'hold', start = 4, duration = 2): ReviewEdit {
  return {
    id,
    kind: 'freeze',
    start,
    end: start,
    requestedStart: start,
    requestedEnd: start,
    duration,
    frameTime: Math.max(0, start - 0.02),
    frameDuration: 0.04,
  };
}
function fixture(patch: Partial<ReviewTransportConfiguration> = {}) {
  let now = 0;
  let audioTime: number | null = null;
  const clockIdentity = {};
  const media: ReviewTransportMediaObservation = {
    sourceId: 'source',
    time: 0,
    paused: true,
    ended: false,
    seeking: false,
    readyState: 4,
    errorCode: null,
  };
  const timers = new Map<number, { at: number; callback(): void }>();
  let sequence = 0;
  const dependencies: ReviewTransportDependencies = {
    now: vi.fn(() => now),
    schedule: vi.fn((delayMs, callback) => {
      const id = ++sequence;
      timers.set(id, { at: now + delayMs, callback });
      return () => {
        timers.delete(id);
      };
    }),
    media: {
      read: vi.fn(() => ({ ...media })),
      seek: vi.fn((time) => {
        media.time = time;
        media.ended = false;
      }),
      pause: vi.fn(() => {
        media.paused = true;
      }),
      play: vi.fn(async () => {
        media.paused = false;
        media.ended = false;
      }),
      configure: vi.fn(),
      recoveryMode: vi.fn(),
      reload: vi.fn(),
    },
    audio: {
      readClock: vi.fn(() =>
        audioTime === null
          ? null
          : { identity: clockIdentity, graphTime: audioTime, outputTime: audioTime }
      ),
      prepare: vi.fn(async () => true),
      start: vi.fn(),
      stop: vi.fn(),
    },
    onSeek: vi.fn(),
    onFailure: vi.fn(),
    onRecovered: vi.fn(),
    onInvalidRange: vi.fn(),
  };
  let configuration: ReviewTransportConfiguration = {
    sourceId: 'source',
    duration: 12,
    edits: [],
    original: { muted: false, volume: 1 },
    ...patch,
  };
  const controller = createReviewTransportController(configuration, dependencies);
  return {
    controller,
    dependencies,
    media,
    timers,
    audioTime(time: number | null) {
      audioTime = time;
    },
    advance(time: number) {
      now = time;
      for (const [id, timer] of [...timers])
        if (timer.at <= now) {
          timers.delete(id);
          timer.callback();
        }
    },
    configure(next: Partial<ReviewTransportConfiguration>) {
      configuration = { ...configuration, ...next };
      controller.configure(configuration);
    },
  };
}

describe('Gallery transport position and status', () => {
  const leadingCut: ReviewEdit = {
    id: 'head',
    kind: 'cut',
    start: 0,
    end: 2,
    requestedStart: 0,
    requestedEnd: 2,
  };

  it('opens a saved leading trim at result zero before native metadata', () => {
    const f = fixture({ edits: [leadingCut] });
    const start = { resultTime: 0, source: { kind: 'video', sourceTime: 2, mediaTime: 2 } };
    expect(f.controller.getStatusSnapshot().position).toMatchObject(start);
    f.media.readyState = 0;
    f.configure({});
    expect(f.controller.readPosition()).toMatchObject(start);
    expect(f.dependencies.media.seek).not.toHaveBeenCalled();

    f.media.readyState = 1;
    f.controller.observeMedia('metadata');
    f.media.readyState = 4;
    f.controller.observeMedia('ready');
    f.controller.observeMedia('seeked');
    expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(2);
    expect(f.dependencies.onSeek).not.toHaveBeenCalled();
    expect(f.controller.readPosition()).toMatchObject({ ...start, media: { time: 2 } });
  });

  it('waits for the replacement source before aligning its leading trim', () => {
    const f = fixture();
    f.media.time = 7;
    f.configure({ sourceId: 'replacement', edits: [leadingCut] });
    f.controller.observeMedia('metadata');
    expect(f.dependencies.media.seek).not.toHaveBeenCalled();
    expect(f.controller.readPosition()).toMatchObject({
      resultTime: 0,
      source: { sourceTime: 2 },
      media: null,
    });

    Object.assign(f.media, { sourceId: 'replacement', time: 0, readyState: 1 });
    f.controller.observeMedia('metadata');
    expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(2);
    expect(f.controller.readPosition()).toMatchObject({
      resultTime: 0,
      media: { sourceId: 'replacement', time: 2 },
    });
  });

  it('honors explicit source navigation and raw recording time inside a leading trim', () => {
    const f = fixture({ edits: [leadingCut] });
    f.media.readyState = 0;
    f.controller.seekSource(1, false);
    f.media.readyState = 1;
    f.controller.observeMedia('metadata');
    expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(1);
    expect(f.controller.readPosition()).toMatchObject({
      resultTime: null,
      source: null,
      media: { time: 1 },
    });

    const raw = fixture({ edits: [leadingCut], silent: true, retainCutTime: true });
    raw.configure({});
    raw.controller.observeMedia('metadata');
    expect(raw.dependencies.media.seek).not.toHaveBeenCalled();
    expect(raw.controller.readPosition()).toMatchObject({
      resultTime: null,
      source: null,
      media: { time: 0 },
    });
  });

  it('opens a freeze at the first retained result time after a leading trim', () => {
    const f = fixture({ edits: [leadingCut, hold('first', 2)] });
    const start = { resultTime: 0, source: { kind: 'freeze', sourceTime: 2, mediaTime: 1.98 } };
    expect(f.controller.getStatusSnapshot().position).toMatchObject(start);
    f.configure({});
    f.controller.observeMedia('seeked');
    expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(1.98);
    expect(f.controller.readPosition()).toMatchObject(start);
  });

  it('reads source/result/map from one native observation and one monotonic sample', () => {
    const f = fixture({
      edits: [
        {
          id: 'fast',
          kind: 'speed',
          start: 2,
          end: 6,
          requestedStart: 2,
          requestedEnd: 6,
          rate: 2,
          audio: 'speed',
        },
      ],
    });
    f.controller.seekSource(4, false);
    vi.mocked(f.dependencies.media.read).mockClear();
    vi.mocked(f.dependencies.now).mockClear();
    expect(f.controller.readPosition()).toMatchObject({
      epoch: 1,
      mapRevision: 0,
      resultTime: 3,
      source: { kind: 'video', sourceTime: 4, mediaTime: 4 },
    });
    expect(f.dependencies.media.read).toHaveBeenCalledOnce();
    expect(f.dependencies.now).toHaveBeenCalledOnce();
  });

  it('keeps a cached discrete snapshot while ticks publish runtime positions', async () => {
    const f = fixture();
    const statuses = vi.fn(),
      positions = vi.fn();
    const stopStatus = f.controller.subscribeStatus(statuses);
    const stopPosition = f.controller.subscribePosition(positions);
    await f.controller.play();
    const status = f.controller.getStatusSnapshot();
    statuses.mockClear();
    for (const time of [1, 2, 3]) {
      f.media.time = time;
      f.controller.tick();
    }
    expect(statuses).not.toHaveBeenCalled();
    expect(f.controller.getStatusSnapshot()).toBe(status);
    expect(positions).toHaveBeenCalledTimes(3);
    f.controller.pause();
    expect(f.controller.getStatusSnapshot().position.source?.sourceTime).toBe(3);
    const paused = f.controller.getStatusSnapshot();
    f.controller.pause();
    expect(f.controller.getStatusSnapshot()).toBe(paused);
    stopStatus();
    stopPosition();
    statuses.mockClear();
    positions.mockClear();
    f.controller.seekSource(5, false);
    expect(statuses).not.toHaveBeenCalled();
    expect(positions).not.toHaveBeenCalled();
  });

  it('separates frame receipts and rejects old epochs/maps without moving logical time', () => {
    const f = fixture();
    f.controller.seekSource(5, false);
    const position = f.controller.readPosition();
    expect(
      f.controller.acceptsPresentation({
        epoch: position.epoch,
        mapRevision: position.mapRevision,
        resultTime: 2,
      })
    ).toBe(true);
    expect(f.controller.readPosition().resultTime).toBe(5);
    f.controller.seekSource(7, false);
    expect(
      f.controller.acceptsPresentation({
        epoch: position.epoch,
        mapRevision: position.mapRevision,
        resultTime: 2,
      })
    ).toBe(false);
    const afterSeek = f.controller.readPosition();
    f.configure({ edits: [hold()] });
    expect(
      f.controller.acceptsPresentation({
        epoch: afterSeek.epoch,
        mapRevision: afterSeek.mapRevision,
        resultTime: 2,
      })
    ).toBe(false);
    expect(
      f.controller.acceptsPresentation({ ...f.controller.readPosition(), resultTime: NaN })
    ).toBe(false);
  });

  it('changes temporal revision from accepted map content rather than document publication identity', () => {
    const f = fixture({ edits: [hold()] });
    const initial = f.controller.readPosition();
    f.configure({ edits: [hold()], original: { muted: false, volume: 2 } });
    expect(f.controller.readPosition().mapRevision).toBe(initial.mapRevision);
    f.configure({ edits: [hold('hold', 4, 3)] });
    expect(f.controller.readPosition().mapRevision).toBe(initial.mapRevision + 1);
    expect(f.controller.readPosition().epoch).toBe(initial.epoch);
    f.configure({ sourceId: 'replacement' });
    expect(f.controller.readPosition().epoch).toBe(initial.epoch + 1);
    expect(f.controller.readPosition().media).toBeNull();
  });

  it('invalidates playing audio in both directions of a shift-only history change', async () => {
    const original = hold();
    if (original.kind !== 'freeze') throw new Error('Missing fixture stop frame');
    const independent = { ...original, shiftAudio: false };
    const f = fixture({ edits: [original] });
    const scene = f.controller.getTimeMapSnapshot().segments;
    f.controller.seekSource(3, false);
    for (const edit of [independent, original]) {
      await f.controller.play();
      const previous = f.controller.readPosition();
      const calls = vi.mocked(f.dependencies.audio.stop).mock.calls.length;
      f.configure({ edits: [edit] });
      expect(f.controller.getStatusSnapshot().mode).toBe('paused');
      expect(f.controller.readPosition()).toMatchObject({
        resultTime: previous.resultTime,
        mapRevision: previous.mapRevision + 1,
      });
      expect(f.controller.getTimeMapSnapshot().segments).toBe(scene);
      expect(f.dependencies.audio.stop).toHaveBeenCalledTimes(calls + 1);
    }
  });

  it('does not publish an equal configuration or turn a repeated same-position seek into a new epoch', async () => {
    const f = fixture();
    f.controller.seekSource(2, false);
    const position = f.controller.readPosition();
    f.controller.seekSource(2, false);
    expect(f.controller.readPosition().epoch).toBe(position.epoch);
    await f.controller.play();
    const status = f.controller.getStatusSnapshot();
    const listener = vi.fn();
    f.controller.subscribeStatus(listener);
    f.media.time = 2.5;
    f.configure({ edits: [] });
    expect(f.controller.getStatusSnapshot()).toBe(status);
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('Gallery active audio reference', () => {
  it('uses the prepared audio clock across inserted video without stopping or preparing music again', async () => {
    const f = fixture({ edits: [hold()] });
    f.controller.seekSource(3.9, false);
    f.audioTime(100);
    await f.controller.play();
    const epoch = f.controller.readPosition().epoch;
    f.media.time = 3.95;
    f.advance(200);
    f.audioTime(100.2);
    f.controller.tick();
    expect(f.controller.readPosition()).toMatchObject({
      resultTime: expect.closeTo(4.1, 8),
      source: { kind: 'freeze', sourceTime: 4, mediaTime: 3.98 },
    });
    expect(f.media.paused).toBe(true);
    f.advance(2200);
    f.audioTime(102.2);
    f.controller.tick();
    await Promise.resolve();
    expect(f.controller.readPosition()).toMatchObject({
      resultTime: expect.closeTo(6.1, 8),
      source: { kind: 'video', sourceTime: expect.closeTo(4.1, 8) },
    });
    expect(f.dependencies.audio.prepare).toHaveBeenCalledOnce();
    expect(f.controller.readPosition().epoch).toBe(epoch);
  });

  it('switches audio availability without a position jump or an extra playback timer', async () => {
    const f = fixture();
    f.controller.seekSource(2, false);
    f.audioTime(10);
    await f.controller.play();
    f.media.time = 3;
    f.advance(1000);
    f.audioTime(11);
    f.controller.tick();
    f.advance(1500);
    f.audioTime(null);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(3.5, 8);
    f.controller.tick();
    f.advance(2000);
    f.audioTime(200);
    const before = f.controller.readPosition();
    f.controller.tick();
    expect(f.controller.readPosition().resultTime).toBeCloseTo(before.resultTime!, 8);
    expect(f.dependencies.audio.start).toHaveBeenCalledTimes(2);
    f.advance(2250);
    f.audioTime(200.25);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(4.25, 8);
    expect(f.dependencies.schedule).not.toHaveBeenCalled();
  });

  it.each([
    { audioElapsed: 1, starts: 2 },
    { audioElapsed: 2, starts: 1 },
  ])(
    'distinguishes a hidden context interruption from an ordinary long UI task ($audioElapsed audio seconds)',
    async ({ audioElapsed, starts }) => {
      const f = fixture();
      f.controller.seekSource(2, false);
      f.audioTime(10);
      await f.controller.play();
      f.advance(2000);
      f.audioTime(10 + audioElapsed);
      expect(f.controller.readPosition().resultTime).toBeCloseTo(4, 8);
      f.controller.tick();
      expect(f.dependencies.audio.start).toHaveBeenCalledTimes(starts);
      expect(f.dependencies.audio.prepare).toHaveBeenCalledOnce();
      f.advance(2100);
      f.audioTime(10 + audioElapsed + 0.1);
      expect(f.controller.readPosition().resultTime).toBeCloseTo(4.1, 8);
      expect(f.dependencies.schedule).not.toHaveBeenCalled();
    }
  );

  it('corrects material native drift without restarting audio or seeking every frame', async () => {
    const f = fixture();
    f.controller.seekSource(3, false);
    f.audioTime(100);
    await f.controller.play();
    vi.mocked(f.dependencies.media.seek).mockClear();
    vi.mocked(f.dependencies.audio.stop).mockClear();
    f.advance(600);
    f.audioTime(100.6);
    f.controller.tick();
    expect(f.media.time).toBeCloseTo(3.6, 8);
    expect(f.dependencies.media.seek).toHaveBeenCalledOnce();
    f.media.time = 3.61;
    f.advance(620);
    f.audioTime(100.62);
    f.controller.tick();
    expect(f.dependencies.media.seek).toHaveBeenCalledOnce();
    expect(f.dependencies.audio.stop).not.toHaveBeenCalled();
    expect(f.dependencies.audio.prepare).toHaveBeenCalledOnce();
  });

  it('aligns the native original before reopening its gate without restarting audio', async () => {
    const f = fixture({
      edits: [{ kind: 'cut', id: 'skip', start: 4, end: 7, requestedStart: 4, requestedEnd: 7 }],
    });
    f.controller.seekSource(3.9, false);
    f.audioTime(100);
    await f.controller.play();
    f.advance(100);
    f.audioTime(100.101);
    f.media.time = 4.001;
    f.media.seeking = true;
    expect(f.controller.alignNativeOriginal()).toBe(true);
    expect(f.media.time).toBeCloseTo(7.001, 8);
    expect(f.dependencies.media.configure).toHaveBeenLastCalledWith(
      expect.objectContaining({ muted: false })
    );
    expect(f.dependencies.audio.prepare).toHaveBeenCalledOnce();
    expect(f.dependencies.audio.start).toHaveBeenCalledOnce();
    f.audioTime(null);
    expect(f.controller.alignNativeOriginal()).toBe(false);
  });

  it('freezes a command activation snapshot even if the audio and native clocks advance before Pause', async () => {
    const f = fixture();
    f.controller.seekSource(2, false);
    f.audioTime(100);
    await f.controller.play();
    f.advance(100);
    f.audioTime(100.1);
    const position = f.controller.readPosition();
    f.advance(200);
    f.audioTime(100.2);
    f.media.time = 2.02;
    vi.mocked(f.dependencies.audio.readClock!).mockClear();
    expect(f.controller.pauseAt(position)).toBe(true);
    expect(f.dependencies.audio.readClock).not.toHaveBeenCalled();
    expect(f.controller.readPosition().resultTime).toBeCloseTo(2.1, 8);
    expect(f.media.time).toBeCloseTo(2.1, 8);
  });

  it('reanchors an audio-driven loop to the accepted range start exactly once', async () => {
    const f = fixture();
    f.controller.setRange({ start: 2, end: 3 });
    f.audioTime(100);
    await f.controller.play();
    const initial = f.controller.readPosition();
    const navigation = f.controller.getStatusSnapshot().navigationRevision;
    f.advance(1200);
    f.audioTime(101.2);
    f.controller.tick();
    await whenPlaying(f.controller);
    expect(f.controller.readPosition().resultTime).toBe(2);
    expect(f.controller.readPosition().epoch).toBe(initial.epoch + 1);
    expect(f.controller.getStatusSnapshot().navigationRevision).toBe(navigation);
    f.advance(1300);
    f.audioTime(101.3);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(2.1, 8);
  });

  it('pauses an audio target after a crossed hold without replaying that hold on resume', async () => {
    const f = fixture({ edits: [hold()] });
    f.controller.seekSource(3.9, false);
    f.audioTime(100);
    await f.controller.play();
    f.advance(2300);
    f.audioTime(102.3);
    const position = f.controller.readPosition();
    expect(position.resultTime).toBeCloseTo(6.2, 8);
    f.controller.pauseAt(position);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(6.2, 8);
    await f.controller.play();
    f.advance(2400);
    f.audioTime(102.4);
    f.controller.tick();
    expect(f.controller.readPosition()).toMatchObject({
      resultTime: expect.closeTo(6.3, 8),
      source: { kind: 'video' },
    });
  });
});

describe('Gallery source playback and ranges', () => {
  it.each([11.5, 11.50000065])(
    'shows the incoming frame for ruler input at a rounded cut end %s',
    (end) => {
      const f = fixture({
        duration: 12,
        edits: [
          { id: 'cut', kind: 'cut', start: 10, end, requestedStart: 10, requestedEnd: end },
          {
            id: 'tail',
            kind: 'cut',
            start: 11.75,
            end: 12,
            requestedStart: 11.75,
            requestedEnd: 12,
          },
        ],
      });
      f.controller.seekSource(end - 0.0000008, false);
      expect(f.controller.readPosition().resultTime).toBeCloseTo(10, 5);
      expect(Math.floor(f.media.time * 1e6) / 1e6).toBeGreaterThanOrEqual(end);
      f.controller.seekSource(end - 0.0001, false);
      expect(f.controller.readPosition().resultTime).toBeNull();
      f.controller.seekSource(9.9999, false);
      expect(f.controller.readPosition().resultTime).toBeCloseTo(9.9999, 8);
      f.controller.seekSource(11.9999992, false);
      expect(f.controller.readPosition().resultTime).toBeNull();
    }
  );

  it('reuses cut rounding, speed, mute and authored gain without a timer-driven clock', async () => {
    const end = 2.123456789;
    const f = fixture({
      edits: [
        { id: 'cut', kind: 'cut', start: 1, end, requestedStart: 1, requestedEnd: end },
        {
          id: 'speed',
          kind: 'speed',
          start: end,
          end: 4,
          requestedStart: end,
          requestedEnd: 4,
          rate: 2,
          audio: 'mute',
        },
      ],
      original: { muted: false, volume: 0.5 },
    });
    await f.controller.play();
    f.media.time = 1.5;
    f.controller.tick();
    expect(f.media.time).toBeGreaterThanOrEqual(end);
    expect(f.media.time - end).toBeLessThan(0.0000011);
    expect(f.dependencies.media.configure).toHaveBeenLastCalledWith({
      rate: 2,
      muted: true,
      volume: 0,
    });
    f.media.time = 4;
    f.controller.tick();
    expect(f.dependencies.media.configure).toHaveBeenLastCalledWith({
      rate: 1,
      muted: false,
      volume: 0.5,
    });
    expect(f.dependencies.schedule).not.toHaveBeenCalled();
  });

  it('retains raw recording observations in removed source time without a fake visible frame', async () => {
    const f = fixture({
      silent: true,
      retainCutTime: true,
      edits: [{ id: 'cut', kind: 'cut', start: 2, end: 5, requestedStart: 2, requestedEnd: 5 }],
    });
    f.controller.setRange({ start: 0, end: 1 });
    await f.controller.play();
    f.media.time = 3;
    f.controller.tick();
    expect(f.controller.readPosition()).toMatchObject({
      resultTime: null,
      source: null,
      media: { sourceId: 'source', time: 3 },
    });
    expect(f.media.time).toBe(3);
    expect(f.dependencies.media.configure).toHaveBeenLastCalledWith({
      rate: 1,
      muted: true,
      volume: 0,
    });
    expect(f.dependencies.audio.prepare).not.toHaveBeenCalled();
  });

  it('pauses and freezes the exact final source position before native pause confirmation', async () => {
    const f = fixture();
    await f.controller.play();
    f.media.time = 3.125;
    f.controller.pause();
    const status = f.controller.getStatusSnapshot();
    expect(status).toMatchObject({
      mode: 'paused',
      playing: false,
      position: { resultTime: 3.125 },
    });
    f.controller.observeMedia('pause');
    expect(f.controller.getStatusSnapshot()).toBe(status);
    expect(f.controller.readPosition().epoch).toBe(0);
  });

  it('treats native playback as observations rather than a second playing setter', async () => {
    const f = fixture();
    f.media.paused = false;
    f.controller.observeMedia('play');
    expect(f.media.paused).toBe(true);
    expect(f.controller.getStatusSnapshot().playing).toBe(false);
    await f.controller.play();
    f.media.time = 2.5;
    f.media.paused = true;
    f.controller.observeMedia('pause');
    expect(f.controller.getStatusSnapshot()).toMatchObject({
      mode: 'paused',
      position: { resultTime: 2.5 },
    });
  });

  it('restarts a range once and holds its target until audio preparation succeeds', async () => {
    const f = fixture();
    f.controller.setRange({ start: 3.865, end: 6.105 });
    await f.controller.play();
    const gate = deferred<boolean>();
    vi.mocked(f.dependencies.audio.prepare).mockReturnValueOnce(gate.promise);
    f.media.time = 6.2;
    f.controller.tick();
    const position = f.controller.readPosition();
    expect(position.source?.sourceTime).toBeCloseTo(3.865, 6);
    expect(f.controller.getStatusSnapshot().mode).toBe('preparing');
    expect(f.media.paused).toBe(true);
    f.controller.tick();
    f.controller.tick();
    expect(f.controller.readPosition().epoch).toBe(position.epoch);
    gate.resolve(true);
    await whenPlaying(f.controller);
    expect(f.controller.getStatusSnapshot().playing).toBe(true);
    expect(f.controller.getStatusSnapshot().range).toEqual({ start: 3.865, end: 6.105 });
    f.controller.seekSource(4, false);
    expect(f.controller.getStatusSnapshot().range).not.toBeNull();
    f.controller.seekSource(8, false);
    expect(f.controller.getStatusSnapshot().range).toBeNull();
  });

  it('refuses removed-only ranges and never starts an all-cut result', async () => {
    const f = fixture({
      edits: [{ id: 'cut', kind: 'cut', start: 0, end: 12, requestedStart: 0, requestedEnd: 12 }],
    });
    f.controller.setRange({ start: 3, end: 4 });
    expect(f.dependencies.onInvalidRange).toHaveBeenCalledOnce();
    expect(f.controller.getStatusSnapshot().range).toBeNull();
    await f.controller.play();
    expect(f.dependencies.media.play).not.toHaveBeenCalled();
    expect(f.controller.getStatusSnapshot().mode).toBe('ended');
  });

  it('clamps rounded EOF in the position contract without correcting the physical browser timestamp', async () => {
    const duration = 26.283316666666664;
    const f = fixture({ duration });
    await f.controller.play();
    vi.mocked(f.dependencies.media.seek).mockClear();
    f.media.time = 26.283317;
    f.media.ended = true;
    f.controller.observeMedia('ended');
    expect(f.controller.readPosition()).toMatchObject({
      resultTime: duration,
      source: { sourceTime: duration },
    });
    expect(f.dependencies.media.seek).not.toHaveBeenCalled();
    expect(f.controller.getStatusSnapshot().mode).toBe('ended');
  });
});

describe('Gallery inserted video segments', () => {
  it('pauses a crossed insertion before its frame callback without skipping or replaying it', async () => {
    const f = fixture({ edits: [hold()] });
    f.controller.seekSource(3.9, false);
    await f.controller.play();
    f.media.time = 4.01;
    const position = f.controller.readPosition();
    expect(position.source?.kind).toBe('freeze');
    f.controller.pauseAt(position);
    expect(f.controller.readPosition().resultTime).toBe(4);
    await f.controller.play();
    f.controller.tick();
    f.advance(2000);
    f.controller.tick();
    expect(f.controller.readPosition()).toMatchObject({ resultTime: 6, source: { kind: 'video' } });
  });
  it('keeps anchor and raster separate while logical time advances, pauses and resumes', async () => {
    const f = fixture({ edits: [hold()] });
    f.controller.seekSource(3.9, false);
    await f.controller.play();
    f.media.time = 4.01;
    const pending = f.controller.readPosition();
    expect(pending).toMatchObject({
      resultTime: 4,
      source: { kind: 'freeze', sourceTime: 4, mediaTime: 3.98 },
    });
    f.controller.tick();
    f.advance(100);
    f.controller.tick();
    const status = f.controller.getStatusSnapshot();
    f.advance(700);
    f.controller.tick();
    expect(f.controller.getStatusSnapshot()).toBe(status);
    expect(f.controller.readPosition()).toMatchObject({
      resultTime: 4.6,
      source: { sourceTime: 4, mediaTime: 3.98 },
    });
    expect(f.media.paused).toBe(true);
    f.controller.observeMedia('pause');
    expect(f.controller.getStatusSnapshot().playing).toBe(true);
    f.controller.pause();
    f.advance(1500);
    expect(f.controller.readPosition().resultTime).toBe(4.6);
    await f.controller.play();
    f.controller.tick();
    f.advance(2000);
    f.controller.tick();
    expect(f.controller.readPosition().resultTime).toBeCloseTo(5.1);
  });

  it('seeks and loops inside a freeze using exact result positions', async () => {
    const f = fixture({ edits: [hold()] });
    f.controller.setRange({ start: 4, end: 4, result: { start: 4.5, end: 5 } });
    expect(f.controller.readPosition().resultTime).toBe(4.5);
    await f.controller.play();
    f.controller.tick();
    f.advance(600);
    f.controller.tick();
    await Promise.resolve();
    await Promise.resolve();
    expect(f.controller.readPosition().resultTime).toBe(4.5);
    expect(f.controller.getStatusSnapshot().range?.result).toEqual({ start: 4.5, end: 5 });
  });

  it('publishes one complete result-seek position without an intermediate source-seek jump', () => {
    const f = fixture({ edits: [hold()] });
    const positions = vi.fn();
    f.controller.subscribePosition(positions);
    f.controller.seekResult(4.5);
    expect(positions).toHaveBeenCalledOnce();
    expect(positions.mock.calls[0]![0]).toMatchObject({
      resultTime: 4.5,
      source: { kind: 'freeze', sourceTime: 4, mediaTime: 3.98 },
    });
    const epoch = f.controller.readPosition().epoch;
    f.controller.seekResult(4.5);
    expect(f.controller.readPosition().epoch).toBe(epoch);
  });

  it('plays consecutive holds including EOF holds exactly once and then ends', async () => {
    const f = fixture({ duration: 4, edits: [hold('a', 4, 1), hold('b', 4, 1)] });
    await f.controller.play();
    f.media.time = 4;
    f.media.ended = true;
    f.controller.observeMedia('ended');
    f.controller.tick();
    f.advance(1000);
    f.controller.tick();
    expect(f.controller.readPosition().source?.segmentId).toBe('freeze:b');
    f.controller.tick();
    f.advance(2000);
    f.controller.tick();
    expect(f.controller.getStatusSnapshot().mode).toBe('ended');
    expect(f.controller.readPosition().resultTime).toBe(6);
    expect(f.dependencies.media.play).toHaveBeenCalledOnce();
  });

  it('retimes a retained result interval and removes a deleted active hold', () => {
    const f = fixture({ edits: [hold()] });
    f.controller.setRange({ start: 4, end: 5, result: { start: 4.5, end: 7 } });
    f.configure({ edits: [hold('hold', 4, 4)] });
    expect(f.controller.getStatusSnapshot().range?.result).toEqual({ start: 4.5, end: 9 });
    f.configure({ edits: [] });
    expect(f.controller.readPosition().source?.kind).toBe('video');
    expect(f.controller.getStatusSnapshot().playing).toBe(false);
  });
});

describe('Gallery output presentation projection', () => {
  function outputFixture(edits: readonly ReviewEdit[] = []) {
    const f = fixture({ edits });
    let sample = { identity: {}, graphTime: 10, outputTime: 9.95 as number | null | undefined };
    Object.assign(f.dependencies.audio, { readClock: vi.fn(() => sample) });
    return {
      ...f,
      pair(graphTime: number, outputTime: number | null | undefined, identity = sample.identity) {
        sample = { identity, graphTime, outputTime };
      },
    };
  }

  it('projects one scheduling anchor into output time and keeps native control in graph time', async () => {
    const f = outputFixture();
    f.controller.seekSource(3, false);
    await f.controller.play();
    expect(f.controller.readPosition().resultTime).toBe(3);
    f.advance(100);
    f.pair(10.1, 10.05);
    const listener = vi.fn();
    f.controller.subscribePosition(listener);
    const read = vi.mocked(f.dependencies.audio.readClock!);
    read.mockClear();
    f.controller.tick();
    expect(read).toHaveBeenCalledOnce();
    expect(listener.mock.lastCall?.[0].resultTime).toBeCloseTo(3.05, 8);
    const publications = listener.mock.calls.length;
    const seeks = vi.mocked(f.dependencies.media.seek).mock.calls.length;
    expect(f.controller.readPosition().resultTime).toBeCloseTo(3.05, 8);
    expect(listener).toHaveBeenCalledTimes(publications);
    expect(f.dependencies.media.seek).toHaveBeenCalledTimes(seeks);
    expect(f.controller.readSchedulingPosition().resultTime).toBeCloseTo(3.1, 8);
    expect(f.dependencies.audio.start).toHaveBeenCalledOnce();
    f.advance(400);
    f.pair(10.4, 10.35);
    f.controller.tick();
    expect(f.media.time).toBeCloseTo(3.4, 8);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(3.35, 8);
  });

  it('enters and leaves native holds in graph time while publishing the output map', async () => {
    const f = outputFixture([hold()]);
    f.controller.seekSource(3.9, false);
    await f.controller.play();
    f.advance(120);
    f.pair(10.12, 10.07);
    f.controller.tick();
    expect(f.media.paused).toBe(true);
    expect(f.media.time).toBe(3.98);
    expect(f.controller.readPosition().source?.kind).toBe('video');
    expect(f.controller.readPosition().resultTime).toBeCloseTo(3.97, 8);
    f.advance(200);
    f.pair(10.2, 10.15);
    f.controller.tick();
    expect(f.controller.readPosition().source?.kind).toBe('freeze');
    expect(f.controller.readPosition().resultTime).toBeCloseTo(4.05, 8);
    f.advance(2120);
    f.pair(12.12, 12.07);
    f.controller.tick();
    await Promise.resolve();
    expect(f.media.paused).toBe(false);
    expect(f.controller.readPosition().source?.kind).toBe('freeze');
    expect(f.dependencies.audio.start).toHaveBeenCalledOnce();
  });

  it.each(['AbortError', 'NotAllowedError'] as const)(
    'classifies %s from a pending hold-exit Play interrupted by its own range drain',
    async (name) => {
      const f = outputFixture([hold()]);
      f.controller.setRange({ start: 3.865, end: 4.105, result: { start: 3.865, end: 6.105 } });
      f.controller.seekResult(5.9);
      await f.controller.play();
      const native = deferred<void>();
      vi.mocked(f.dependencies.media.play).mockReturnValueOnce(native.promise);
      f.advance(120);
      f.pair(10.12, 10.07);
      f.controller.tick();
      expect(f.dependencies.media.play).toHaveBeenCalledOnce();
      expect(f.controller.readSchedulingPosition().resultTime).toBeCloseTo(6.02, 8);
      vi.mocked(f.dependencies.media.pause).mockImplementationOnce(() => {
        f.media.paused = true;
        native.reject(new DOMException('Pending Play interrupted by controller pause', name));
      });
      f.advance(240);
      f.pair(10.24, 10.19);
      f.controller.tick();
      await Promise.resolve();
      if (name === 'NotAllowedError') {
        expect(f.dependencies.onFailure).toHaveBeenCalledExactlyOnceWith({ kind: 'play' });
        expect(f.controller.getStatusSnapshot().mode).toBe('failed');
        return;
      }
      expect(f.dependencies.onFailure).not.toHaveBeenCalled();
      expect(f.controller.getStatusSnapshot().mode).toBe('playing');
      expect(f.controller.readPosition().resultTime).toBeCloseTo(6.09, 8);
      f.advance(280);
      f.pair(10.28, 10.23);
      f.controller.tick();
      await whenPlaying(f.controller);
      expect(f.controller.readPosition().resultTime).toBe(3.865);
      expect(f.dependencies.audio.start).toHaveBeenCalledTimes(2);
      expect(f.dependencies.onFailure).not.toHaveBeenCalled();
    }
  );

  it('keeps an unowned native AbortError fatal', async () => {
    const f = outputFixture();
    vi.mocked(f.dependencies.media.play).mockRejectedValueOnce(
      new DOMException('Native Play aborted', 'AbortError')
    );
    await f.controller.play();
    expect(f.dependencies.onFailure).toHaveBeenCalledExactlyOnceWith({ kind: 'play' });
    expect(f.controller.getStatusSnapshot().mode).toBe('failed');
  });

  it('keeps audio continuous when the next hold interrupts the previous hold-exit native Play', async () => {
    const f = outputFixture([hold(), hold('next', 4.05, 1)]);
    f.controller.seekResult(5.9);
    await f.controller.play();
    const native = deferred<void>();
    vi.mocked(f.dependencies.media.play).mockReturnValueOnce(native.promise);
    f.advance(120);
    f.pair(10.12, 10.07);
    f.controller.tick();
    vi.mocked(f.dependencies.media.pause).mockImplementationOnce(() => {
      f.media.paused = true;
      native.reject(new DOMException('Play interrupted by next hold', 'AbortError'));
    });
    f.advance(180);
    f.pair(10.18, 10.13);
    f.controller.tick();
    await Promise.resolve();
    expect(f.controller.readSchedulingPosition().source?.segmentId).toBe('freeze:next');
    expect(f.dependencies.audio.start).toHaveBeenCalledOnce();
    expect(f.dependencies.onFailure).not.toHaveBeenCalled();
    expect(f.controller.getStatusSnapshot().mode).toBe('playing');
  });

  it('drains output to exact EOF despite repeated native ended and pause receipts', async () => {
    const f = outputFixture();
    f.controller.seekSource(11.9, false);
    await f.controller.play();
    vi.mocked(f.dependencies.audio.stop).mockClear();
    f.advance(120);
    f.pair(10.12, 10.07);
    f.media.time = 12;
    f.media.ended = true;
    f.controller.tick();
    expect(f.controller.getStatusSnapshot().mode).toBe('playing');
    expect(f.controller.readPosition().resultTime).toBeCloseTo(11.97, 8);
    expect(f.dependencies.audio.stop).toHaveBeenCalledOnce();
    f.controller.observeMedia('ended');
    f.controller.observeMedia('pause');
    f.controller.observeMedia('ended');
    expect(f.controller.getStatusSnapshot().mode).toBe('playing');
    f.advance(140);
    f.pair(10.14, 10.09);
    f.controller.tick();
    expect(f.controller.readPosition().resultTime).toBeCloseTo(11.99, 8);
    expect(f.dependencies.audio.stop).toHaveBeenCalledOnce();
    f.advance(180);
    f.pair(10.18, 10.13);
    f.controller.tick();
    expect(f.controller.getStatusSnapshot().mode).toBe('ended');
    expect(f.controller.readPosition().resultTime).toBe(12);
    expect(f.dependencies.audio.stop).toHaveBeenCalledOnce();
  });

  it('drains the full result range before restarting and retains the running output clock', async () => {
    const f = outputFixture();
    f.controller.setRange({ start: 2, end: 3 });
    await f.controller.play();
    const epoch = f.controller.readPosition().epoch;
    vi.mocked(f.dependencies.audio.stop).mockClear();
    f.advance(1020);
    f.pair(11.02, 10.97);
    f.controller.tick();
    expect(f.controller.readPosition().epoch).toBe(epoch);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(2.97, 8);
    expect(f.dependencies.audio.start).toHaveBeenCalledOnce();
    expect(f.dependencies.audio.stop).toHaveBeenCalledOnce();
    f.controller.observeMedia('pause');
    f.media.ended = true;
    f.controller.observeMedia('ended');
    expect(f.controller.getStatusSnapshot().mode).toBe('playing');
    f.advance(1080);
    f.pair(11.08, 11.03);
    f.controller.tick();
    await whenPlaying(f.controller);
    expect(f.controller.readPosition().epoch).toBe(epoch + 1);
    expect(f.controller.readPosition().resultTime).toBe(2);
    expect(f.dependencies.audio.start).toHaveBeenCalledTimes(2);
    expect(f.dependencies.audio.stop).toHaveBeenCalledOnce();
    f.advance(1180);
    f.pair(11.18, 11.13);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(2.05, 8);
  });

  it('keeps cut and speed input transitions in graph phase while output maps the earlier sample', async () => {
    const f = outputFixture([
      { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
      {
        id: 'fast',
        kind: 'speed',
        start: 4,
        end: 6,
        requestedStart: 4,
        requestedEnd: 6,
        rate: 2,
        audio: 'speed',
      },
    ]);
    f.controller.seekSource(1.9, false);
    await f.controller.play();
    f.advance(200);
    f.pair(10.2, 10.15);
    f.controller.tick();
    expect(f.media.time).toBeCloseTo(4.2, 8);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(2.05, 8);
    expect(f.controller.readPosition().source?.sourceTime).toBeCloseTo(4.1, 8);
    expect(f.dependencies.media.configure).toHaveBeenLastCalledWith(
      expect.objectContaining({ rate: 2 })
    );
    expect(f.dependencies.audio.start).toHaveBeenCalledOnce();
  });

  it('resets output projection at a range loop and schedules only the accepted graph start', async () => {
    const f = outputFixture();
    f.controller.setRange({ start: 2, end: 3 });
    await f.controller.play();
    const epoch = f.controller.readPosition().epoch;
    f.advance(1100);
    f.pair(11.1, 11.05);
    f.controller.tick();
    await whenPlaying(f.controller);
    expect(f.controller.readPosition().epoch).toBe(epoch + 1);
    expect(f.controller.readPosition().resultTime).toBe(2);
    expect(f.dependencies.audio.start).toHaveBeenCalledTimes(2);
    expect(vi.mocked(f.dependencies.audio.start).mock.lastCall?.[0].position.resultTime).toBe(2);
    f.advance(1200);
    f.pair(11.2, 11.15);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(2.05, 8);
  });

  it('holds the projection floor when output returns behind it and resets on backward seek', async () => {
    const f = outputFixture();
    await f.controller.play();
    f.advance(200);
    f.pair(10.2, 10.15);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(0.15, 8);
    f.advance(400);
    f.pair(10.4, null);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(0.35, 8);
    f.advance(420);
    f.pair(10.42, 10.3);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(0.35, 8);
    f.advance(500);
    f.pair(10.5, 10.4);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(0.4, 8);
    f.controller.seekSource(0.1, false);
    expect(f.controller.readPosition().resultTime).toBe(0.1);
    expect(f.dependencies.audio.start).toHaveBeenCalledOnce();
  });

  it('keeps the accepted start at output startup and handles unavailable output without latency guesses', async () => {
    const pending = outputFixture();
    pending.pair(10, null);
    await pending.controller.play();
    pending.advance(20);
    pending.pair(10.02, null);
    expect(pending.controller.readPosition().resultTime).toBe(0);
    pending.advance(80);
    pending.pair(10.08, 10.03);
    expect(pending.controller.readPosition().resultTime).toBeCloseTo(0.03, 8);
    const unavailable = outputFixture();
    unavailable.pair(10, undefined);
    await unavailable.controller.play();
    unavailable.advance(100);
    unavailable.pair(10.1, undefined);
    expect(unavailable.controller.readPosition().resultTime).toBeCloseTo(0.1, 8);
    unavailable.advance(120);
    unavailable.pair(10.12, 10.07);
    expect(unavailable.controller.readPosition().resultTime).toBeCloseTo(0.1, 8);
  });

  it('discards old context calibration and projection floors on source replacement', async () => {
    const f = outputFixture();
    await f.controller.play();
    f.advance(100);
    f.pair(10.1, 10.05);
    f.controller.tick();
    const identity = {};
    f.advance(200);
    f.pair(10.2, 10.18, identity);
    f.controller.tick();
    expect(f.dependencies.audio.start).toHaveBeenCalledTimes(2);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(0.18, 8);
    f.configure({ sourceId: 'replacement' });
    f.media.sourceId = 'replacement';
    f.media.time = 0;
    f.pair(1, 0.95, {});
    await f.controller.play();
    expect(f.controller.readPosition().resultTime).toBe(0);
  });
});

describe('Gallery native activation and seek receipts', () => {
  it.each([1, 2] as const)(
    'waits for native readiness and anchors fresh mapped media at rate %s',
    async (rate) => {
      const f = fixture({
        edits:
          rate === 1
            ? []
            : [
                {
                  id: 'fast',
                  kind: 'speed',
                  start: 2,
                  end: 6,
                  requestedStart: 2,
                  requestedEnd: 6,
                  rate,
                  audio: 'speed',
                },
              ],
      });
      f.controller.seekSource(3, false);
      f.audioTime(10);
      vi.mocked(f.dependencies.audio.prepare).mockReturnValue(true);
      const gate = deferred<void>();
      vi.mocked(f.dependencies.media.play).mockReturnValueOnce(gate.promise);
      const pending = f.controller.play();
      f.advance(100);
      f.audioTime(10.1);
      expect(f.dependencies.audio.start).not.toHaveBeenCalled();
      expect(f.controller.getStatusSnapshot().mode).toBe('preparing');
      f.media.time = 3.02;
      f.media.paused = false;
      gate.resolve();
      await pending;
      const result = 2 + 1.02 / rate;
      expect(f.dependencies.audio.start).toHaveBeenCalledExactlyOnceWith({
        position: expect.objectContaining({ resultTime: result }),
        seekRevision: 1,
      });
      f.advance(120);
      f.audioTime(10.12);
      f.media.time = 3.02 + 0.02 * rate;
      expect(f.controller.readPosition().resultTime).toBeCloseTo(result + 0.02, 8);
      expect(f.controller.readPosition().resultTime! - (2 + (f.media.time - 2) / rate)).toBeCloseTo(
        0,
        8
      );
    }
  );

  it.each(['pause', 'seek', 'map', 'source'] as const)(
    'refuses audio activation after %s during native readiness',
    async (operation) => {
      const f = fixture();
      vi.mocked(f.dependencies.audio.prepare).mockReturnValue(true);
      const gate = deferred<void>();
      vi.mocked(f.dependencies.media.play).mockReturnValueOnce(gate.promise);
      const pending = f.controller.play();
      if (operation === 'pause') f.controller.pause();
      if (operation === 'seek') f.controller.seekSource(7, false);
      if (operation === 'map') f.configure({ edits: [hold()] });
      if (operation === 'source') f.configure({ sourceId: 'replacement' });
      gate.resolve();
      await pending;
      expect(f.dependencies.audio.start).not.toHaveBeenCalled();
      expect(f.dependencies.onRecovered).not.toHaveBeenCalled();
      expect(f.dependencies.onFailure).not.toHaveBeenCalled();
    }
  );

  it('requires new native readiness after a superseded pending Play', async () => {
    const f = fixture();
    vi.mocked(f.dependencies.audio.prepare).mockReturnValue(true);
    const old = deferred<void>(),
      fresh = deferred<void>();
    vi.mocked(f.dependencies.media.play)
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(fresh.promise);
    const oldPlay = f.controller.play();
    f.controller.seekSource(7, false);
    const newPlay = f.controller.play();
    const pauses = vi.mocked(f.dependencies.media.pause).mock.calls.length;
    old.resolve();
    await oldPlay;
    expect(f.dependencies.audio.start).not.toHaveBeenCalled();
    expect(f.dependencies.media.pause).toHaveBeenCalledTimes(pauses);
    expect(f.controller.getStatusSnapshot().mode).toBe('preparing');
    f.media.paused = false;
    fresh.resolve();
    await newPlay;
    expect(f.dependencies.audio.start).toHaveBeenCalledOnce();
    expect(f.controller.readPosition().resultTime).toBe(7);
  });

  it.each([1, 2] as const)(
    'aligns a delayed hold exit once to the continuous audio reference at rate %s',
    async (rate) => {
      const f = fixture({
        edits: [
          hold(),
          ...(rate === 1
            ? []
            : [
                {
                  id: 'fast',
                  kind: 'speed' as const,
                  start: 4,
                  end: 8,
                  requestedStart: 4,
                  requestedEnd: 8,
                  rate,
                  audio: 'speed' as const,
                },
              ]),
        ],
      });
      f.controller.seekResult(5.9);
      f.audioTime(10);
      await f.controller.play();
      const gate = deferred<void>();
      vi.mocked(f.dependencies.media.play).mockReturnValueOnce(gate.promise);
      f.advance(200);
      f.audioTime(10.2);
      f.controller.tick();
      expect(f.media.time).toBeCloseTo(4 + 0.1 * rate, 8);
      vi.mocked(f.dependencies.media.seek).mockClear();
      const delayedMs = rate === 1 ? 400 : 300;
      const delayedSeconds = delayedMs / 1000;
      const afterHoldSeconds = delayedSeconds - 0.1;
      f.advance(delayedMs);
      f.audioTime(10 + delayedSeconds);
      f.controller.tick();
      expect(f.dependencies.media.seek).not.toHaveBeenCalled();
      f.media.paused = false;
      gate.resolve();
      await Promise.resolve();
      expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(
        expect.closeTo(4 + afterHoldSeconds * rate, 8)
      );
      f.advance(delayedMs + 20);
      f.audioTime(10 + delayedSeconds + 0.02);
      f.media.time = 4 + (afterHoldSeconds + 0.02) * rate;
      f.controller.tick();
      expect(f.dependencies.media.seek).toHaveBeenCalledOnce();
      expect(f.dependencies.audio.start).toHaveBeenCalledOnce();
      expect(f.dependencies.audio.prepare).toHaveBeenCalledOnce();
    }
  );

  it('retains an exact result range on a rounded native receipt but clears it for an explicit outside seek', () => {
    const f = fixture({ edits: [hold()] });
    f.controller.setRange({ start: 3.8650003, end: 4.1, result: { start: 3.8650003, end: 6.1 } });
    const before = f.controller.getStatusSnapshot();
    f.media.time = 3.865;
    f.controller.observeMedia('seeked');
    expect(f.controller.getStatusSnapshot().range).toBe(before.range);
    expect(f.controller.getStatusSnapshot().navigationRevision).toBe(before.navigationRevision);
    expect(f.controller.getStatusSnapshot().seekRevision).toBe(before.seekRevision);
    expect(f.controller.readPosition().resultTime).toBe(3.8650003);
    f.controller.seekSource(3.865, false);
    expect(f.controller.getStatusSnapshot().range).toBeNull();
    expect(f.controller.readPosition().resultTime).toBe(3.865);
  });
});

describe('Gallery transport cancellation and recovery', () => {
  it('prepares audio and the first visual output concurrently before starting the transport clock', async () => {
    const f = fixture();
    const audio = deferred<boolean>();
    const visual = deferred<void>();
    vi.mocked(f.dependencies.audio.prepare).mockReturnValueOnce(audio.promise);
    const prepare = vi.fn(() => visual.promise);
    f.controller.registerVisualStart(prepare);
    const pending = f.controller.play();
    expect(prepare).toHaveBeenCalledOnce();
    expect(f.dependencies.audio.prepare).toHaveBeenCalledOnce();
    audio.resolve(true);
    await Promise.resolve();
    expect(f.controller.getStatusSnapshot().mode).toBe('preparing');
    expect(f.dependencies.media.play).not.toHaveBeenCalled();
    expect(f.dependencies.audio.start).not.toHaveBeenCalled();
    visual.resolve();
    await pending;
    expect(f.dependencies.media.play).toHaveBeenCalledOnce();
    expect(f.dependencies.audio.start).toHaveBeenCalledOnce();
    expect(f.controller.getStatusSnapshot().playing).toBe(true);
  });

  it('cancels the accepted visual interest on audio refusal without waiting for the visual provider', async () => {
    const f = fixture();
    const visual = deferred<void>();
    const prepare = vi.fn((_request: unknown, _signal: AbortSignal) => visual.promise);
    f.controller.registerVisualStart(prepare);
    vi.mocked(f.dependencies.audio.prepare).mockResolvedValueOnce(false);
    await f.controller.play();
    expect(prepare).toHaveBeenCalledOnce();
    expect(prepare.mock.calls[0]![1].aborted).toBe(true);
    expect(f.controller.getStatusSnapshot().mode).toBe('paused');
    expect(f.dependencies.audio.start).not.toHaveBeenCalled();
    visual.resolve();
  });

  it.each(['pause', 'seek', 'detach'] as const)(
    'releases an outstanding visual start gate on %s',
    async (operation) => {
      const f = fixture();
      const visual = deferred<void>();
      const prepare = vi.fn((_request: unknown, _signal: AbortSignal) => visual.promise);
      const detach = f.controller.registerVisualStart(prepare);
      const pending = f.controller.play();
      await Promise.resolve();
      expect(f.dependencies.media.play).not.toHaveBeenCalled();
      if (operation === 'pause') f.controller.pause();
      if (operation === 'seek') f.controller.seekSource(7, false);
      if (operation === 'detach') detach();
      await pending;
      expect(prepare.mock.calls[0]![1].aborted).toBe(true);
      expect(f.controller.getStatusSnapshot().playing).toBe(operation === 'detach');
      expect(f.dependencies.audio.start).toHaveBeenCalledTimes(operation === 'detach' ? 1 : 0);
      visual.resolve();
      detach();
    }
  );

  it.each(['pause', 'seek', 'replace', 'dispose'] as const)(
    'rejects audio preparation after %s',
    async (operation) => {
      const gate = deferred<boolean>();
      const f = fixture();
      vi.mocked(f.dependencies.audio.prepare).mockReturnValueOnce(gate.promise);
      const playing = f.controller.play();
      const signal = vi.mocked(f.dependencies.audio.prepare).mock.calls[0]![0];
      if (operation === 'pause') f.controller.pause();
      if (operation === 'seek') f.controller.seekSource(7, false);
      if (operation === 'replace') f.configure({ sourceId: 'replacement' });
      if (operation === 'dispose') f.controller.dispose();
      expect(signal.aborted).toBe(true);
      gate.resolve(true);
      await playing;
      expect(f.dependencies.audio.start).not.toHaveBeenCalled();
      expect(f.dependencies.media.play).not.toHaveBeenCalled();
      expect(f.dependencies.onFailure).not.toHaveBeenCalled();
    }
  );

  it('does not accept a late native Play completion after pause', async () => {
    const f = fixture();
    const gate = deferred<void>();
    vi.mocked(f.dependencies.media.play).mockReturnValueOnce(gate.promise);
    const pending = f.controller.play();
    await Promise.resolve();
    f.controller.pause();
    gate.resolve();
    await pending;
    expect(f.controller.getStatusSnapshot().playing).toBe(false);
    expect(f.dependencies.onRecovered).not.toHaveBeenCalled();
  });

  it('retains a terminal stopped snapshot after disposal without following a reused media adapter', async () => {
    const f = fixture();
    await f.controller.play();
    f.media.time = 3;
    f.controller.dispose();
    const position = f.controller.readPosition();
    f.media.time = 7;
    f.media.paused = false;
    f.controller.tick();
    f.controller.observeMedia('play');
    expect(f.controller.readPosition()).toBe(position);
    expect(position.resultTime).toBe(3);
    expect(f.controller.getStatusSnapshot().playing).toBe(false);
  });

  it('ignores queued ended/error observations after their native state has been replaced', async () => {
    const f = fixture();
    f.controller.seekSource(7, false);
    await f.controller.play();
    f.controller.observeMedia('ended');
    f.controller.observeMedia('error');
    expect(f.controller.getStatusSnapshot().playing).toBe(true);
    expect(f.dependencies.onFailure).not.toHaveBeenCalled();
  });

  it('invalidates old audio readiness when the accepted temporal map changes', async () => {
    const f = fixture();
    const gate = deferred<boolean>();
    vi.mocked(f.dependencies.audio.prepare).mockReturnValueOnce(gate.promise);
    const pending = f.controller.play();
    f.configure({ edits: [hold()] });
    gate.resolve(true);
    await pending;
    expect(f.dependencies.media.play).not.toHaveBeenCalled();
    expect(f.controller.getStatusSnapshot().mode).toBe('paused');
    expect(f.controller.readPosition().mapRevision).toBe(1);
  });

  it('accepts only the latest preparation after a newer seek and Play', async () => {
    const f = fixture();
    const first = deferred<boolean>(),
      second = deferred<boolean>();
    vi.mocked(f.dependencies.audio.prepare)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const oldPlay = f.controller.play();
    f.controller.seekSource(7, false);
    const newPlay = f.controller.play();
    first.resolve(true);
    await oldPlay;
    expect(f.dependencies.media.play).not.toHaveBeenCalled();
    second.resolve(true);
    await newPlay;
    expect(f.dependencies.media.play).toHaveBeenCalledOnce();
    expect(f.controller.getStatusSnapshot().position.source?.sourceTime).toBe(7);
  });

  it('keeps refused preparation paused and reports real failures', async () => {
    const f = fixture();
    vi.mocked(f.dependencies.audio.prepare).mockResolvedValueOnce(false);
    await f.controller.play();
    expect(f.controller.getStatusSnapshot().mode).toBe('paused');
    vi.mocked(f.dependencies.audio.prepare).mockRejectedValueOnce(new Error('DSP unavailable'));
    await f.controller.play();
    expect(f.controller.getStatusSnapshot().mode).toBe('failed');
    expect(f.dependencies.onFailure).toHaveBeenCalledWith({ kind: 'audio' });
  });

  it.each(['audio', 'play'] as const)(
    'keeps a real %s start failure classified at its owner',
    async (kind) => {
      const f = fixture();
      if (kind === 'audio')
        vi.mocked(f.dependencies.audio.start).mockImplementationOnce(() => {
          throw new Error('Processor refused start');
        });
      else
        vi.mocked(f.dependencies.media.play).mockRejectedValueOnce(
          new Error('Native Play refused')
        );
      await f.controller.play();
      expect(f.controller.getStatusSnapshot().mode).toBe('failed');
      expect(f.dependencies.onFailure).toHaveBeenCalledWith({ kind });
    }
  );

  it('normalizes a cut destination before starting the prepared audio clock', async () => {
    const f = fixture({
      edits: [{ id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 }],
    });
    f.controller.seekSource(3, false);
    vi.mocked(f.dependencies.audio.start).mockImplementationOnce(() => {
      expect(f.controller.readPosition().resultTime).toBe(2);
      expect(f.media.time).toBe(4);
    });
    await f.controller.play();
    expect(f.controller.getStatusSnapshot().playing).toBe(true);
  });

  it('performs one bounded automatic decoder reload and resumes only after restoration readiness', async () => {
    const f = fixture();
    await f.controller.play();
    f.media.time = 3.125;
    f.media.errorCode = 3;
    f.controller.observeMedia('error');
    expect(f.controller.getStatusSnapshot().mode).toBe('recovering');
    f.advance(499);
    expect(f.dependencies.media.reload).not.toHaveBeenCalled();
    f.advance(500);
    expect(f.dependencies.media.reload).toHaveBeenCalledOnce();
    f.media.time = 0;
    f.media.errorCode = null;
    f.controller.observeMedia('ready');
    expect(f.controller.getStatusSnapshot().mode).toBe('recovering');
    f.controller.observeMedia('metadata');
    expect(f.media.time).toBe(3.125);
    f.controller.observeMedia('ready');
    await whenPlaying(f.controller);
    expect(f.controller.getStatusSnapshot().playing).toBe(true);
    expect(f.timers.size).toBe(0);
    f.media.errorCode = 3;
    f.controller.observeMedia('error');
    expect(f.controller.getStatusSnapshot().mode).toBe('failed');
    expect(f.dependencies.media.reload).toHaveBeenCalledOnce();
  });

  it('times out decoder recovery and cancels pending lifecycle work on disposal', () => {
    const f = fixture();
    f.media.errorCode = 3;
    f.controller.observeMedia('error');
    f.advance(10000);
    expect(f.controller.getStatusSnapshot().mode).toBe('failed');
    expect(f.dependencies.onFailure).toHaveBeenCalledWith({ kind: 'media', code: 3 });
    const g = fixture();
    g.media.errorCode = 3;
    g.controller.observeMedia('error');
    g.controller.dispose();
    g.advance(10000);
    g.controller.observeMedia('ready');
    expect(g.timers.size).toBe(0);
    expect(g.dependencies.media.reload).not.toHaveBeenCalled();
    expect(g.dependencies.onFailure).not.toHaveBeenCalled();
  });

  it('retains decoder recovery when an explicit seek replaces the target and cancels its resume intent', async () => {
    const f = fixture();
    await f.controller.play();
    f.media.time = 3;
    f.media.errorCode = 3;
    f.controller.observeMedia('error');
    f.controller.seekSource(7, false);
    expect(f.controller.getStatusSnapshot().mode).toBe('recovering');
    f.advance(500);
    f.media.errorCode = null;
    f.media.time = 0;
    f.controller.observeMedia('metadata');
    f.controller.observeMedia('ready');
    expect(f.media.time).toBe(7);
    expect(f.controller.getStatusSnapshot().mode).toBe('paused');
    expect(f.dependencies.media.play).toHaveBeenCalledOnce();
  });

  it('allows an explicit retry after a failed automatic recovery and preserves paused recovery intent', async () => {
    const f = fixture();
    f.media.time = 3;
    f.media.errorCode = 3;
    f.controller.observeMedia('error');
    f.advance(500);
    f.media.time = 0;
    f.media.errorCode = null;
    f.controller.observeMedia('metadata');
    f.controller.observeMedia('ready');
    expect(f.controller.getStatusSnapshot().mode).toBe('paused');
    expect(f.dependencies.media.play).not.toHaveBeenCalled();
    f.media.errorCode = 3;
    f.controller.observeMedia('error');
    expect(f.controller.getStatusSnapshot().mode).toBe('failed');
    await f.controller.play();
    expect(f.controller.getStatusSnapshot().mode).toBe('recovering');
    f.advance(1000);
    f.media.time = 0;
    f.media.errorCode = null;
    f.controller.observeMedia('metadata');
    f.controller.observeMedia('ready');
    await whenPlaying(f.controller);
    expect(f.controller.getStatusSnapshot().playing).toBe(true);
    expect(f.dependencies.media.reload).toHaveBeenCalledTimes(2);
  });

  it.each([1, 2, 4])('reports native error %s without attempting decoder recovery', (code) => {
    const f = fixture();
    f.media.errorCode = code;
    f.controller.observeMedia('error');
    expect(f.controller.getStatusSnapshot().mode).toBe('failed');
    expect(f.dependencies.schedule).not.toHaveBeenCalled();
  });
});

describe('Gallery mapped-original freeze resume', () => {
  function mappedHoldFixture(
    edits: readonly ReviewEdit[] = [hold()],
    patch: Partial<ReviewTransportConfiguration> = {}
  ) {
    const f = fixture({ edits, ...patch });
    let sample: {
      identity: object;
      graphTime: number;
      outputTime: number | null | undefined;
      ownsMappedOriginal?: boolean;
    } = {
      identity: {},
      graphTime: 10,
      outputTime: 9.95,
      ownsMappedOriginal: true,
    };
    Object.assign(f.dependencies.audio, { readClock: vi.fn(() => sample) });
    return {
      ...f,
      clock(
        graphTime: number,
        outputTime: number | null | undefined,
        options?: { identity?: object; ownsMappedOriginal?: boolean }
      ) {
        const ownsMappedOriginal =
          options && 'ownsMappedOriginal' in options
            ? options.ownsMappedOriginal
            : sample.ownsMappedOriginal;
        sample = {
          identity: options?.identity ?? sample.identity,
          graphTime,
          outputTime,
          ...(ownsMappedOriginal !== undefined ? { ownsMappedOriginal } : {}),
        };
      },
    };
  }

  it('skips both hold-exit seeks when mapped original owns the active audio clock', async () => {
    const f = mappedHoldFixture();
    f.controller.seekResult(5.9);
    await f.controller.play();
    vi.mocked(f.dependencies.media.seek).mockClear();
    vi.mocked(f.dependencies.media.play).mockClear();
    const native = deferred<void>();
    vi.mocked(f.dependencies.media.play).mockReturnValueOnce(native.promise);
    f.advance(105);
    f.clock(10.105, 10.055);
    f.controller.tick();
    expect(f.dependencies.media.seek).not.toHaveBeenCalled();
    expect(f.dependencies.media.play).toHaveBeenCalledOnce();
    expect(f.media.time).toBe(3.98);
    expect(f.controller.readPosition().resultTime).toBeCloseTo(5.955, 8);
    f.advance(125);
    f.clock(10.125, 10.075);
    f.media.paused = false;
    f.media.time = 4.01;
    native.resolve();
    await Promise.resolve();
    expect(f.dependencies.media.seek).not.toHaveBeenCalled();
    expect(f.controller.readPosition().resultTime).toBeCloseTo(5.975, 8);
    expect(f.dependencies.audio.start).toHaveBeenCalledOnce();
  });

  it.each(['stalled', 'unavailable'] as const)(
    'seeks before native Play when audio clock restarts as Freeze ends (%s)',
    async (interruption) => {
      const f = mappedHoldFixture();
      f.controller.seekResult(5.8);
      await f.controller.play();
      vi.mocked(f.dependencies.media.seek).mockClear();
      vi.mocked(f.dependencies.media.play).mockClear();
      const native = deferred<void>();
      vi.mocked(f.dependencies.media.play).mockReturnValueOnce(native.promise);
      vi.mocked(f.dependencies.audio.start).mockImplementationOnce(() => {
        f.clock(10.02, 9.97, { ownsMappedOriginal: false });
      });
      if (interruption === 'unavailable') {
        f.advance(100);
        vi.mocked(f.dependencies.audio.readClock!).mockReturnValueOnce(null);
        f.controller.tick();
      }

      f.advance(205);
      f.clock(10.02, 9.97);
      f.controller.tick();

      expect(f.dependencies.audio.start).toHaveBeenCalledTimes(2);
      expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(4.005, 8));
      expect(f.dependencies.media.play).toHaveBeenCalledOnce();
      expect(vi.mocked(f.dependencies.media.seek).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(f.dependencies.media.play).mock.invocationCallOrder[0]!
      );
      native.resolve();
      await Promise.resolve();
    }
  );

  it.each([
    { scenario: 'inside the range', atRangeEnd: false },
    { scenario: 'past the range end', atRangeEnd: true },
  ])('handles a pending Freeze resume during audio restart $scenario', async ({ atRangeEnd }) => {
    const f = mappedHoldFixture();
    if (atRangeEnd)
      f.controller.setRange({ start: 3.8, end: 4.2, result: { start: 3.8, end: 6.2 } });
    f.controller.seekResult(5.9);
    await f.controller.play();
    vi.mocked(f.dependencies.media.seek).mockClear();
    const native = deferred<void>();
    vi.mocked(f.dependencies.media.play).mockReturnValueOnce(native.promise);
    f.advance(105);
    f.clock(10.105, 10.055);
    f.controller.tick();
    expect(f.dependencies.media.seek).not.toHaveBeenCalled();

    const audioStart = vi.mocked(f.dependencies.audio.start);
    audioStart.mockClear();
    audioStart.mockImplementationOnce(() => {
      f.clock(10.105, 10.055, { ownsMappedOriginal: false });
    });
    f.advance(325);
    f.controller.tick();

    if (atRangeEnd) {
      expect(f.dependencies.media.seek).not.toHaveBeenCalledWith(expect.closeTo(4.225, 8));
    } else {
      expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(4.225, 8));
      expect(audioStart).toHaveBeenCalledOnce();
      expect(vi.mocked(f.dependencies.media.seek).mock.invocationCallOrder[0]).toBeLessThan(
        audioStart.mock.invocationCallOrder[0]!
      );
    }
    native.resolve();
    await Promise.resolve();
  });

  it.each(['alignNativeOriginal', 'routeLoss'] as const)(
    'seeks on forced alignment and prevents post-Play skip after %s',
    async (trigger) => {
      const f = mappedHoldFixture();
      f.controller.seekResult(5.9);
      await f.controller.play();
      vi.mocked(f.dependencies.media.seek).mockClear();
      const native = deferred<void>();
      vi.mocked(f.dependencies.media.play).mockReturnValueOnce(native.promise);
      f.advance(105);
      f.clock(10.105, 10.055);
      f.controller.tick();
      expect(f.dependencies.media.seek).not.toHaveBeenCalled();
      if (trigger === 'alignNativeOriginal') {
        f.advance(115);
        f.clock(10.115, 10.065);
        expect(f.controller.alignNativeOriginal()).toBe(true);
        expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(4.015, 8));
        vi.mocked(f.dependencies.media.seek).mockClear();
      } else {
        f.clock(10.125, 10.075, { ownsMappedOriginal: false });
      }
      f.advance(125);
      f.clock(10.125, 10.075);
      f.media.paused = false;
      f.media.time = 4.01;
      native.resolve();
      await Promise.resolve();
      expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(4.025, 8));
    }
  );

  it.each(['unmapped', 'driftedPark', 'pastFrame', 'lowReadyState', 'shortTail'] as const)(
    'keeps hold-exit seek when %s makes mapped no-seek ineligible',
    async (reason) => {
      const f = mappedHoldFixture([hold()], reason === 'shortTail' ? { duration: 4.01 } : {});
      if (reason === 'unmapped') f.clock(10, 9.95, { ownsMappedOriginal: false });
      f.controller.seekResult(5.9);
      await f.controller.play();
      vi.mocked(f.dependencies.media.seek).mockClear();
      if (reason === 'driftedPark') f.media.time = 3.97;
      if (reason === 'lowReadyState') f.media.readyState = 2;
      const elapsed = reason === 'pastFrame' ? 0.13 : 0.105;
      f.advance(elapsed * 1000);
      f.clock(10 + elapsed, 9.95 + elapsed);
      f.controller.tick();
      expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(
        expect.closeTo(reason === 'pastFrame' ? 4.03 : 4.005, 8)
      );
    }
  );

  it.each([
    { reason: 'pastOneFrame', elapsed: 0.16, nativeTime: 4.01, target: 4.06 },
    { reason: 'beforeSegmentStart', elapsed: 0.115, nativeTime: 3.99, target: 4.015 },
    { reason: 'pastDriftTolerance', elapsed: 0.28, nativeTime: 4.01, target: 4.18 },
  ])(
    'keeps post-Play seek when Play settles $reason',
    async ({ reason, elapsed, nativeTime, target }) => {
      const edit = hold();
      if (edit.kind === 'freeze' && reason === 'pastDriftTolerance') edit.frameDuration = 0.5;
      const f = mappedHoldFixture([edit]);
      f.controller.seekResult(5.9);
      await f.controller.play();
      vi.mocked(f.dependencies.media.seek).mockClear();
      const native = deferred<void>();
      vi.mocked(f.dependencies.media.play).mockReturnValueOnce(native.promise);
      f.advance(105);
      f.clock(10.105, 10.055);
      f.controller.tick();
      expect(f.dependencies.media.seek).not.toHaveBeenCalled();
      f.advance(elapsed * 1000);
      f.clock(10 + elapsed, 9.95 + elapsed);
      f.media.paused = false;
      f.media.time = nativeTime;
      native.resolve();
      await Promise.resolve();
      expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(target, 8));
    }
  );

  it('keeps exact seek across adjacent cut or speed and avoids post-drain seeks', async () => {
    const cut = mappedHoldFixture([
      hold(),
      { id: 'cut', kind: 'cut', start: 4, end: 6, requestedStart: 4, requestedEnd: 6 },
    ]);
    cut.controller.seekResult(5.9);
    await cut.controller.play();
    vi.mocked(cut.dependencies.media.seek).mockClear();
    cut.advance(105);
    cut.clock(10.105, 10.055);
    cut.controller.tick();
    expect(cut.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(6.005, 8));

    const speed = mappedHoldFixture([
      hold(),
      {
        id: 'fast',
        kind: 'speed',
        start: 4,
        end: 8,
        requestedStart: 4,
        requestedEnd: 8,
        rate: 2,
        audio: 'speed',
      },
    ]);
    speed.controller.seekResult(5.9);
    await speed.controller.play();
    vi.mocked(speed.dependencies.media.seek).mockClear();
    speed.advance(105);
    speed.clock(10.105, 10.055);
    speed.controller.tick();
    expect(speed.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(4.01, 8));

    const drained = mappedHoldFixture();
    drained.controller.setRange({ start: 3.865, end: 4.105, result: { start: 3.865, end: 6.105 } });
    drained.controller.seekResult(5.9);
    await drained.controller.play();
    vi.mocked(drained.dependencies.media.seek).mockClear();
    const native = deferred<void>();
    vi.mocked(drained.dependencies.media.play).mockReturnValueOnce(native.promise);
    drained.advance(105);
    drained.clock(10.105, 10.055);
    drained.controller.tick();
    expect(drained.dependencies.media.seek).not.toHaveBeenCalled();
    drained.advance(220);
    drained.clock(10.22, 10.17);
    drained.media.paused = false;
    drained.media.time = 4.02;
    native.resolve();
    await Promise.resolve();
    expect(drained.dependencies.media.seek).not.toHaveBeenCalled();
    expect(drained.media.paused).toBe(true);
    expect(drained.controller.getStatusSnapshot().mode).toBe('playing');
  });
});

describe('Gallery dry-native freeze resume', () => {
  it('skips duplicate post-Play seek on dry hold-exit within tolerance and keeps later correction', async () => {
    const sync = fixture({ edits: [hold()] });
    sync.controller.seekResult(5.9);
    sync.audioTime(10);
    await sync.controller.play();
    vi.mocked(sync.dependencies.media.seek).mockClear();
    sync.advance(120);
    sync.audioTime(10.12);
    sync.controller.tick();
    await Promise.resolve();
    expect(sync.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(4.02, 8));
    expect(sync.media.paused).toBe(false);
    expect(sync.dependencies.audio.start).toHaveBeenCalledOnce();

    const delayed = fixture({ edits: [hold()] });
    delayed.controller.seekResult(5.9);
    delayed.audioTime(10);
    await delayed.controller.play();
    vi.mocked(delayed.dependencies.media.seek).mockClear();
    const gate = deferred<void>();
    vi.mocked(delayed.dependencies.media.play).mockReturnValueOnce(gate.promise);
    delayed.advance(120);
    delayed.audioTime(10.12);
    delayed.controller.tick();
    expect(delayed.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(
      expect.closeTo(4.02, 8)
    );
    delayed.advance(230);
    delayed.audioTime(10.23);
    delayed.media.paused = false;
    delayed.media.time = 4.06;
    gate.resolve();
    await Promise.resolve();
    expect(delayed.dependencies.media.seek).toHaveBeenCalledOnce();
    expect(delayed.dependencies.audio.start).toHaveBeenCalledOnce();
    expect(delayed.dependencies.audio.prepare).toHaveBeenCalledOnce();

    // Later drift beyond NATIVE_DRIFT_SECONDS still triggers normal tick correction.
    delayed.advance(500);
    delayed.audioTime(10.5);
    delayed.controller.tick();
    expect(delayed.dependencies.media.seek).toHaveBeenCalledTimes(2);
    expect(delayed.dependencies.media.seek).toHaveBeenLastCalledWith(expect.closeTo(4.4, 8));
  });

  it.each([
    { reason: 'pastDriftTolerance', elapsed: 0.28, nativeTime: 4.02, target: 4.18 },
    { reason: 'beforeSegmentStart', elapsed: 0.16, nativeTime: 3.99, target: 4.06 },
    { reason: 'lowReadyState', elapsed: 0.16, nativeTime: 4.04, target: 4.06 },
    { reason: 'forcedAlignment', elapsed: 0.16, nativeTime: 4.04, target: 4.06 },
  ] as const)(
    'keeps recovery post-Play seek on dry hold-exit when Play settles $reason',
    async ({ reason, elapsed, nativeTime, target }) => {
      const f = fixture({ edits: [hold()] });
      f.controller.seekResult(5.9);
      f.audioTime(10);
      await f.controller.play();
      vi.mocked(f.dependencies.media.seek).mockClear();
      const gate = deferred<void>();
      vi.mocked(f.dependencies.media.play).mockReturnValueOnce(gate.promise);
      f.advance(120);
      f.audioTime(10.12);
      f.controller.tick();
      expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(4.02, 8));
      vi.mocked(f.dependencies.media.seek).mockClear();
      if (reason === 'forcedAlignment') {
        f.advance(140);
        f.audioTime(10.14);
        expect(f.controller.alignNativeOriginal()).toBe(true);
        expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(4.04, 8));
        vi.mocked(f.dependencies.media.seek).mockClear();
      }
      f.advance(elapsed * 1000);
      f.audioTime(10 + elapsed);
      f.media.paused = false;
      f.media.time = nativeTime;
      if (reason === 'lowReadyState') f.media.readyState = 2;
      gate.resolve();
      await Promise.resolve();
      expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(target, 8));
    }
  );

  it.each(['pause', 'seek', 'map'] as const)(
    'keeps stale dry hold-exit Play receipt unaffected after %s',
    async (operation) => {
      const f = fixture({ edits: [hold()] });
      f.controller.seekResult(5.9);
      f.audioTime(10);
      await f.controller.play();
      vi.mocked(f.dependencies.media.seek).mockClear();
      const gate = deferred<void>();
      vi.mocked(f.dependencies.media.play).mockReturnValueOnce(gate.promise);
      f.advance(120);
      f.audioTime(10.12);
      f.controller.tick();
      expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(expect.closeTo(4.02, 8));
      if (operation === 'pause') f.controller.pause();
      if (operation === 'seek') f.controller.seekSource(7, false);
      if (operation === 'map') f.configure({ edits: [hold('hold', 4, 3)] });
      vi.mocked(f.dependencies.media.seek).mockClear();
      vi.mocked(f.dependencies.media.pause).mockClear();
      f.media.paused = false;
      gate.resolve();
      await Promise.resolve();
      expect(f.dependencies.media.seek).not.toHaveBeenCalled();
      expect(f.dependencies.media.pause).toHaveBeenCalledOnce();
      expect(f.controller.getStatusSnapshot().playing).toBe(false);
      expect(f.dependencies.onFailure).not.toHaveBeenCalled();
    }
  );
});

describe('Gallery revocable native decoder suspension', () => {
  function suspensionFixture(
    edits: readonly ReviewEdit[] = [
      hold('hold', 4, 2),
      { id: 'cut', kind: 'cut', start: 6, end: 8, requestedStart: 6, requestedEnd: 8 },
    ],
    patch: Partial<ReviewTransportConfiguration> = {}
  ) {
    const f = fixture({ duration: 12, edits, ...patch });
    let sample: {
      identity: object;
      graphTime: number;
      outputTime: number | null | undefined;
      ownsMappedOriginal: boolean | undefined;
      nativeDryMuted: boolean | undefined;
      nativeElementSilent?: true;
    } = {
      identity: {},
      graphTime: 10,
      outputTime: 9.95,
      ownsMappedOriginal: true,
      nativeDryMuted: true,
    };
    Object.assign(f.dependencies.audio, { readClock: vi.fn(() => sample) });
    const owner = {};
    const grantLease = (
      override?: Partial<{
        owner: object;
        sourceIdentity: string;
        epoch: number;
        mapRevision: number;
      }>
    ) => {
      const position = f.controller.readPosition();
      const token = override?.owner ?? owner;
      f.controller.setDecodedSurfaceOwnership(token, {
        owner: token,
        sourceIdentity: override?.sourceIdentity ?? 'source',
        epoch: override?.epoch ?? position.epoch,
        mapRevision: override?.mapRevision ?? position.mapRevision,
      });
      return token;
    };
    return {
      ...f,
      owner,
      grantLease,
      clock(
        graphTime: number,
        outputTime: number | null | undefined,
        options?: {
          identity?: object;
          ownsMappedOriginal?: boolean;
          nativeDryMuted?: boolean;
          nativeElementSilent?: true;
        }
      ) {
        sample = {
          identity: options?.identity ?? sample.identity,
          graphTime,
          outputTime,
          ownsMappedOriginal:
            options && 'ownsMappedOriginal' in options
              ? options.ownsMappedOriginal
              : sample.ownsMappedOriginal,
          nativeDryMuted:
            options && 'nativeDryMuted' in options ? options.nativeDryMuted : sample.nativeDryMuted,
          ...(options?.nativeElementSilent ? { nativeElementSilent: true } : {}),
        };
      },
    };
  }

  it('suspends native play and seeks across cuts and Freeze with accepted GPU and audio ownership', async () => {
    const f = suspensionFixture();
    await f.controller.play();
    expect(f.media.paused).toBe(false);
    vi.mocked(f.dependencies.media.seek).mockClear();
    vi.mocked(f.dependencies.media.play).mockClear();
    vi.mocked(f.dependencies.media.pause).mockClear();

    // Without lease, native stays running.
    f.advance(500);
    f.clock(10.5, 10.45);
    f.media.time = 0.5;
    f.controller.tick();
    expect(f.media.paused).toBe(false);

    // Wrong epoch or sourceIdentity is refused.
    f.grantLease({ epoch: 99 });
    f.advance(600);
    f.clock(10.6, 10.55);
    f.media.time = 0.6;
    f.controller.tick();
    expect(f.media.paused).toBe(false);

    // Exact lease activates suspension and pauses native video once.
    f.grantLease();
    f.advance(700);
    f.clock(10.7, 10.65);
    f.controller.tick();
    expect(f.media.paused).toBe(true);
    expect(f.dependencies.media.pause).toHaveBeenCalledOnce();
    expect(f.dependencies.media.seek).not.toHaveBeenCalled();
    expect(f.dependencies.media.play).not.toHaveBeenCalled();

    // Native pause event from suspension must not pause logical playback; stray play re-pauses.
    f.controller.observeMedia('pause');
    expect(f.controller.getStatusSnapshot().mode).toBe('playing');
    f.media.paused = false;
    f.controller.observeMedia('play');
    expect(f.media.paused).toBe(true);

    // Advance through Freeze and the cut while the native decoder is suspended.
    for (const elapsed of [4.2, 5.5, 6.2, 8.5]) {
      f.advance(elapsed * 1000);
      f.clock(10 + elapsed, 9.95 + elapsed);
      f.controller.tick();
    }
    expect(f.dependencies.media.seek).not.toHaveBeenCalled();
    expect(f.dependencies.media.play).not.toHaveBeenCalled();
    expect(f.media.paused).toBe(true);
    expect(f.controller.getStatusSnapshot().mode).toBe('playing');
    expect(f.controller.readSchedulingPosition().source?.sourceTime).toBeCloseTo(8.5, 6);
  });

  it.each([
    'noDryMute',
    'unmapped',
    'mutedOriginal',
    'silent',
    'retainCutTime',
    'staleMap',
  ] as const)('refuses native suspension when %s fails eligibility', async (reason) => {
    const f = suspensionFixture(
      [hold('hold', 4, 2)],
      reason === 'mutedOriginal'
        ? { original: { muted: true, volume: 1 } }
        : reason === 'silent'
          ? { silent: true }
          : reason === 'retainCutTime'
            ? { retainCutTime: true }
            : {}
    );
    if (reason === 'noDryMute') f.clock(10, 9.95, { nativeDryMuted: false });
    if (reason === 'unmapped') f.clock(10, 9.95, { ownsMappedOriginal: false });
    await f.controller.play();
    f.grantLease(reason === 'staleMap' ? { mapRevision: 99 } : undefined);
    f.advance(500);
    f.clock(10.5, 10.45);
    f.media.time = 0.5;
    f.controller.tick();
    expect(f.media.paused).toBe(false);
  });

  it.each([
    { muted: true, volume: 1 },
    { muted: false, volume: 0 },
  ])(
    'parks silent original media through a cut and aligns before restoring its volume ($muted / $volume)',
    async (original) => {
      const edits = [
        { id: 'cut', kind: 'cut' as const, start: 2, end: 5, requestedStart: 2, requestedEnd: 5 },
      ];
      const f = suspensionFixture(edits, { original });
      const external = {
        ownsMappedOriginal: false,
        nativeDryMuted: false,
        nativeElementSilent: true as const,
      };
      f.clock(10, 9.95, external);
      await f.controller.play();
      f.grantLease();
      f.advance(500);
      f.clock(10.5, 10.45, external);
      f.controller.tick();
      expect(f.media.paused).toBe(true);
      vi.mocked(f.dependencies.media.seek).mockClear();
      f.advance(2500);
      f.clock(12.5, 12.45, external);
      f.controller.tick();
      expect(f.controller.readSchedulingPosition().source?.sourceTime).toBeCloseTo(5.5);
      expect(f.dependencies.media.seek).not.toHaveBeenCalled();
      f.media.seeking = true;
      f.configure({ original: { muted: false, volume: 0.6 } });
      expect(f.dependencies.media.configure).toHaveBeenLastCalledWith(
        expect.objectContaining({ muted: true })
      );
      f.clock(12.5, 12.45, { ownsMappedOriginal: false, nativeDryMuted: false });
      f.controller.tick();
      await Promise.resolve();
      expect(f.dependencies.media.seek).toHaveBeenCalledWith(expect.closeTo(5.5));
      expect(f.dependencies.media.configure).toHaveBeenLastCalledWith(
        expect.objectContaining({ muted: true })
      );
      f.media.seeking = false;
      f.controller.observeMedia('seeked');
      f.controller.tick();
      expect(f.dependencies.media.configure).toHaveBeenLastCalledWith(
        expect.objectContaining({ muted: false, volume: 0.6 })
      );
      expect(f.controller.getStatusSnapshot().playing).toBe(true);
    }
  );

  it('ignores stale old owner revocations while active owner remains valid', async () => {
    const f = suspensionFixture();
    await f.controller.play();
    const firstOwner = {};
    const secondOwner = {};
    f.grantLease({ owner: firstOwner });
    f.grantLease({ owner: secondOwner });
    f.advance(500);
    f.clock(10.5, 10.45);
    f.controller.tick();
    expect(f.media.paused).toBe(true);
    vi.mocked(f.dependencies.media.seek).mockClear();
    vi.mocked(f.dependencies.media.play).mockClear();

    // Old owner revoking must be ignored.
    f.controller.setDecodedSurfaceOwnership(firstOwner, null);
    f.grantLease({ owner: firstOwner, epoch: f.controller.readPosition().epoch + 1 });
    expect(f.controller.isNativeVisualGated()).toBe(true);
    expect(f.dependencies.media.seek).not.toHaveBeenCalled();
    expect(f.dependencies.media.play).not.toHaveBeenCalled();
    expect(f.media.paused).toBe(true);
  });

  it('keeps stale native pixels hidden until an explicit seek receives the new frame', async () => {
    const f = suspensionFixture();
    await f.controller.play();
    f.grantLease();
    f.advance(1000);
    f.clock(11, 10.95);
    f.controller.tick();
    expect(f.controller.isNativeVisualGated()).toBe(true);
    const previousTime = f.media.time;
    vi.mocked(f.dependencies.media.seek).mockImplementationOnce(() => {
      f.media.seeking = true;
    });
    f.controller.seekSource(3, false);
    expect(f.media.time).toBe(previousTime);
    expect(f.controller.isNativeVisualGated()).toBe(true);
    f.media.seeking = false;
    f.controller.observeMedia('ready');
    expect(f.controller.isNativeVisualGated()).toBe(true);
    f.media.time = 3;
    f.controller.observeMedia('seeked');
    expect(f.controller.isNativeVisualGated()).toBe(false);
  });

  it('waits for native seek and play to settle and prevents another suspension in the same play', async () => {
    const f = suspensionFixture();
    await f.controller.play();
    f.grantLease();
    f.advance(2000);
    f.clock(12, 11.95);
    f.controller.tick();
    expect(f.media.paused).toBe(true);
    vi.mocked(f.dependencies.media.seek).mockClear();
    vi.mocked(f.dependencies.media.play).mockClear();

    const gatedChanges = vi.fn();
    const unsubscribe = f.controller.subscribeNativeVisualGated(gatedChanges);
    const nativePlay = deferred<void>();
    vi.mocked(f.dependencies.media.play).mockReturnValueOnce(nativePlay.promise);
    vi.mocked(f.dependencies.media.seek).mockImplementationOnce((time) => {
      f.media.time = time;
      f.media.seeking = true;
      f.media.readyState = 1;
    });

    const onAligned = vi.fn();
    const onFailed = vi.fn();
    expect(f.controller.alignNativeOriginal({ onAligned, onFailed })).toBe('pending');
    expect(f.controller.isNativeVisualGated()).toBe(true);
    expect(gatedChanges).not.toHaveBeenCalled();
    expect(f.dependencies.media.seek).toHaveBeenCalledWith(expect.closeTo(2, 6));
    expect(f.dependencies.media.play).toHaveBeenCalledOnce();
    expect(onAligned).not.toHaveBeenCalled();

    // Play settles while seek is still in progress -> must stay gated and not invoke onAligned.
    f.media.paused = false;
    nativePlay.resolve();
    await Promise.resolve();
    expect(f.controller.isNativeVisualGated()).toBe(true);
    expect(onAligned).not.toHaveBeenCalled();

    // Seek settles with readyState >= 2 -> alignment completes and visual gate clears.
    f.media.seeking = false;
    f.media.readyState = 4;
    f.controller.observeMedia('seeked');
    expect(f.controller.isNativeVisualGated()).toBe(false);
    expect(onAligned).toHaveBeenCalledOnce();
    expect(onFailed).not.toHaveBeenCalled();
    expect(gatedChanges).toHaveBeenCalledOnce();

    // Re-granting lease during the same play must not re-suspend after route loss.
    f.grantLease();
    f.advance(2100);
    f.clock(12.1, 12.05);
    f.media.time = 2.1;
    f.controller.tick();
    expect(f.media.paused).toBe(false);
    unsubscribe();
  });

  it('parks exact frame and stays paused during Freeze fallback until seeked and ready', async () => {
    const f = suspensionFixture();
    await f.controller.play();
    f.grantLease();
    f.advance(4500);
    f.clock(14.5, 14.45);
    f.controller.tick();
    expect(f.controller.readPosition().source?.kind).toBe('freeze');
    expect(f.media.paused).toBe(true);
    vi.mocked(f.dependencies.media.seek).mockClear();
    vi.mocked(f.dependencies.media.play).mockClear();

    vi.mocked(f.dependencies.media.seek).mockImplementationOnce((time) => {
      f.media.time = time;
      f.media.seeking = true;
      f.media.readyState = 1;
    });
    const onAligned = vi.fn();
    const onFailed = vi.fn();
    expect(f.controller.alignNativeOriginal({ onAligned, onFailed })).toBe('pending');
    expect(f.controller.isNativeVisualGated()).toBe(true);
    expect(f.dependencies.media.seek).toHaveBeenCalledExactlyOnceWith(3.98);
    expect(f.dependencies.media.play).not.toHaveBeenCalled();
    expect(f.media.paused).toBe(true);

    f.media.seeking = false;
    f.media.readyState = 3;
    f.controller.observeMedia('seeked');
    expect(f.controller.isNativeVisualGated()).toBe(false);
    expect(onAligned).toHaveBeenCalledOnce();
    expect(f.dependencies.media.play).not.toHaveBeenCalled();
    expect(f.media.paused).toBe(true);
  });

  it('fails native alignment on timeout and discards callbacks after Pause', async () => {
    const f = suspensionFixture();
    await f.controller.play();
    f.grantLease();
    f.advance(1000);
    f.clock(11, 10.95);
    f.controller.tick();

    const stalledPlay = deferred<void>();
    vi.mocked(f.dependencies.media.play).mockReturnValueOnce(stalledPlay.promise);
    const onAligned = vi.fn();
    const onFailed = vi.fn();
    expect(f.controller.alignNativeOriginal({ onAligned, onFailed })).toBe('pending');
    expect(f.controller.isNativeVisualGated()).toBe(true);

    // Bounded timeout fails alignment and transport cleanly.
    f.advance(6000);
    expect(f.controller.isNativeVisualGated()).toBe(false);
    expect(onFailed).toHaveBeenCalledOnce();
    expect(onAligned).not.toHaveBeenCalled();
    expect(f.controller.getStatusSnapshot().mode).toBe('failed');

    // Fresh play -> cancel alignment via explicit pause -> late play resolve never invokes callbacks.
    const f2 = suspensionFixture();
    await f2.controller.play();
    f2.grantLease();
    f2.advance(1000);
    f2.clock(11, 10.95);
    f2.controller.tick();
    const latePlay = deferred<void>();
    vi.mocked(f2.dependencies.media.play).mockReturnValueOnce(latePlay.promise);
    const cb = { onAligned: vi.fn(), onFailed: vi.fn() };
    expect(f2.controller.alignNativeOriginal(cb)).toBe('pending');
    f2.controller.pause();
    expect(f2.controller.isNativeVisualGated()).toBe(false);
    latePlay.resolve();
    await Promise.resolve();
    expect(cb.onAligned).not.toHaveBeenCalled();
    expect(cb.onFailed).not.toHaveBeenCalled();
  });

  it('preserves explicit transport commands and synchronous alignment outside suspension', async () => {
    const f = suspensionFixture();
    await f.controller.play();
    // Synchronous no-suspension align behavior preserved.
    const syncCb = { onAligned: vi.fn(), onFailed: vi.fn() };
    expect(f.controller.alignNativeOriginal(syncCb)).toBe('ready');
    expect(syncCb.onAligned).not.toHaveBeenCalled();
    expect(f.controller.isNativeVisualGated()).toBe(false);

    // Fresh play allows suspension, and explicit pause seeks native to exact logical frame.
    f.controller.pause();
    await f.controller.play();
    f.grantLease();
    f.advance(2500);
    f.clock(12.5, 12.45);
    f.controller.tick();
    expect(f.media.paused).toBe(true);
    vi.mocked(f.dependencies.media.seek).mockClear();
    f.controller.pause();
    expect(f.dependencies.media.seek).toHaveBeenCalledWith(expect.closeTo(2.45, 6));
    expect(f.controller.getStatusSnapshot().mode).toBe('paused');

    // Explicit seek and fresh play re-enter suspension cleanly.
    f.controller.seekSource(1, false);
    expect(f.media.time).toBe(1);
    await f.controller.play();
    f.grantLease();
    f.advance(2600);
    f.clock(12.6, 12.55);
    f.controller.tick();
    expect(f.media.paused).toBe(true);
  });
});

describe('Gallery transport diagnostic clock snapshot', () => {
  it('returns fixed enums, counters, and numeric times without mutating projection or media', async () => {
    const f = fixture();
    let audioClock: {
      identity: object;
      graphTime: number;
      outputTime: number | null;
    } | null = {
      identity: {},
      graphTime: 10,
      outputTime: null,
    };
    vi.mocked(f.dependencies.audio.readClock!).mockImplementation(() => audioClock);

    // Paused state reports none without side effects.
    expect(f.controller.readDiagnosticClock()).toEqual({
      referenceKind: 'none',
      reason: 'none',
      mode: 'paused',
      epoch: 0,
      mapRevision: 0,
      seekRevision: 0,
      resultTime: 0,
      graphTime: 10,
      nativeMediaTime: 0,
    });

    await f.controller.play();
    vi.mocked(f.dependencies.media.seek).mockClear();
    vi.mocked(f.dependencies.media.pause).mockClear();

    // Projection pending while outputTime is null.
    f.advance(500);
    audioClock = { ...audioClock, graphTime: 10.5, outputTime: null };
    const pendingSnap = f.controller.readDiagnosticClock();
    expect(pendingSnap).toEqual({
      referenceKind: 'audio',
      reason: 'projection-pending',
      mode: 'playing',
      epoch: 0,
      mapRevision: 0,
      seekRevision: 0,
      resultTime: 0,
      graphTime: 10.5,
      nativeMediaTime: 0,
    });
    expect(Object.keys(pendingSnap)).not.toEqual(
      expect.arrayContaining(['sourceId', 'segmentId', 'identity'])
    );

    // Pure diagnostic peek with a later outputTime must not mutate projection pending/floor.
    const identity = audioClock.identity;
    audioClock = { identity, graphTime: 10.65, outputTime: 10.6 };
    const peeked = f.controller.readDiagnosticClock();
    expect(peeked).toMatchObject({
      referenceKind: 'audio',
      reason: 'none',
      graphTime: 10.65,
      outputTime: 10.6,
    });
    expect(peeked.resultTime).toBeCloseTo(0.6, 6);

    // Returning outputTime to null proves projection remained pending (unmutated by readDiagnosticClock).
    audioClock = { identity, graphTime: 10.7, outputTime: null };
    expect(f.controller.readPosition().resultTime).toBe(0);

    // Audio interruption is surfaced directly from transport state.
    f.advance(1000);
    audioClock = { identity, graphTime: 10.2, outputTime: 10.15 };
    expect(f.controller.readDiagnosticClock()).toMatchObject({
      referenceKind: 'audio',
      reason: 'audio-interrupted',
      mode: 'playing',
    });
    expect(f.dependencies.media.seek).not.toHaveBeenCalled();
    expect(f.dependencies.media.pause).not.toHaveBeenCalled();
  });

  it('records parallel audio/visual playStart completions without inflating the faster branch', async () => {
    const f = fixture();
    const audioGate = deferred<boolean>();
    const visualGate = deferred<void>();
    const visualRecorded = deferred<void>();
    const nativeStarted = deferred<void>();
    const nativeGate = deferred<void>();
    vi.mocked(f.dependencies.audio.prepare).mockImplementationOnce(() => audioGate.promise);
    vi.mocked(f.dependencies.media.play).mockImplementationOnce(async () => {
      nativeStarted.resolve();
      await nativeGate.promise;
      f.media.paused = false;
    });
    f.controller.registerVisualStart(() => visualGate.promise);
    const recorded: unknown[] = [];
    let active = true;
    const unregister = f.controller.registerPlayStartObserver({
      active: () => active,
      record: (event) => {
        recorded.push(event);
        if (event.stage === 'visual-prepare-end') visualRecorded.resolve();
      },
    });

    f.advance(100);
    const firstPlay = f.controller.play();
    // Visual completes quickly while audio is still running.
    f.advance(120);
    visualGate.resolve();
    await visualRecorded.promise;

    // Audio completes much later; wait until native play is actually invoked before advancing clock.
    f.advance(420);
    audioGate.resolve(true);
    await nativeStarted.promise;

    // Native play completes after both gates.
    f.advance(470);
    nativeGate.resolve();
    await firstPlay;

    expect(recorded).toEqual([
      expect.objectContaining({ attemptId: 1, stage: 'play-request', cold: true, retry: false }),
      expect.objectContaining({ attemptId: 1, stage: 'audio-prepare-start' }),
      expect.objectContaining({
        attemptId: 1,
        stage: 'visual-prepare-end',
        durationMs: 20,
        outcome: 'ok',
      }),
      expect.objectContaining({
        attemptId: 1,
        stage: 'audio-prepare-end',
        durationMs: 320,
        outcome: 'ok',
      }),
      expect.objectContaining({ attemptId: 1, stage: 'native-play-start' }),
      expect.objectContaining({
        attemptId: 1,
        stage: 'native-play-end',
        durationMs: 50,
        outcome: 'ok',
      }),
      expect.objectContaining({ attemptId: 1, stage: 'audio-start' }),
      expect.objectContaining({
        attemptId: 1,
        stage: 'playing',
        durationMs: 370,
        outcome: 'ok',
        cold: true,
        retry: false,
      }),
    ]);

    // Repeat play on same source marks cold: false; disabled observer passes no reporter.
    f.controller.pause();
    recorded.length = 0;
    f.advance(500);
    await f.controller.play();
    expect(recorded[0]).toMatchObject({
      attemptId: 2,
      stage: 'play-request',
      cold: false,
      retry: false,
    });

    f.controller.pause();
    recorded.length = 0;
    active = false;
    let seenReporter: unknown = 'unset';
    vi.mocked(f.dependencies.audio.prepare).mockImplementationOnce((_signal, request) => {
      seenReporter = request.reportPlayStartStage;
      return true;
    });
    await f.controller.play();
    expect(seenReporter).toBeUndefined();
    expect(recorded).toEqual([]);
    unregister();
  });

  it('correlates playStart abort, refusal, failure, retry, and drops late stale-attempt callbacks', async () => {
    const f = fixture();
    const recorded: Array<Record<string, unknown>> = [];
    f.controller.registerPlayStartObserver({
      active: () => true,
      record: (event) => recorded.push(event as Record<string, unknown>),
    });

    // 1. Abort via pause during preparing; late audio/visual callbacks must be ignored.
    const slowAudio = deferred<boolean>();
    const slowVisual = deferred<void>();
    let staleReport: ((stage: 'audio-admit-end') => void) | undefined;
    vi.mocked(f.dependencies.audio.prepare).mockImplementationOnce((_signal, request) => {
      staleReport = request.reportPlayStartStage as typeof staleReport;
      return slowAudio.promise;
    });
    f.controller.registerVisualStart(() => slowVisual.promise);
    f.advance(10);
    const abortedPlay = f.controller.play();
    f.advance(40);
    f.controller.pause();
    staleReport?.('audio-admit-end');
    slowVisual.resolve();
    slowAudio.resolve(true);
    await abortedPlay;
    expect(recorded.filter((entry) => entry['attemptId'] === 1).at(-1)).toMatchObject({
      attemptId: 1,
      stage: 'attempt-end',
      outcome: 'aborted',
      reason: 'paused',
      retry: false,
    });
    expect(recorded.some((entry) => entry['stage'] === 'audio-admit-end')).toBe(false);

    // 2. Refusal (audio.prepare -> false) marks retry: true after previous abort.
    recorded.length = 0;
    vi.mocked(f.dependencies.audio.prepare).mockResolvedValueOnce(false);
    f.controller.registerVisualStart(() => undefined);
    f.advance(60);
    await f.controller.play();
    expect(recorded.at(-1)).toMatchObject({
      attemptId: 2,
      stage: 'attempt-end',
      outcome: 'refused',
      reason: 'audio-refused',
      retry: true,
    });

    // 3. Native play rejection records native-play-failed (not aborted).
    recorded.length = 0;
    vi.mocked(f.dependencies.audio.prepare).mockResolvedValueOnce(true);
    vi.mocked(f.dependencies.media.play).mockRejectedValueOnce(new Error('decode blocked'));
    f.advance(100);
    await f.controller.play();
    expect(recorded.at(-1)).toMatchObject({
      attemptId: 3,
      stage: 'attempt-end',
      outcome: 'failed',
      reason: 'native-play-failed',
      retry: true,
    });

    // 4. Visual failure records visual-failed.
    recorded.length = 0;
    vi.mocked(f.dependencies.audio.prepare).mockResolvedValueOnce(true);
    f.controller.registerVisualStart(() => Promise.reject(new Error('gpu lost')));
    f.advance(140);
    await f.controller.play();
    expect(recorded.at(-1)).toMatchObject({
      attemptId: 4,
      stage: 'attempt-end',
      outcome: 'failed',
      reason: 'visual-failed',
      retry: true,
    });
  });

  it('rejects stale playStart subphases and terminals across stop, save, and restart while pending', async () => {
    const f = fixture();
    let clockMs = 0;
    const reports: PreviewDiagnosticReport[] = [];
    const recorder = createReviewPreviewPerformance({
      now: () => clockMs,
      autoSample: false,
      save: async (report, onState) => {
        reports.push(report);
        onState('complete');
      },
    });
    const recordSpy = vi.fn((event: Parameters<typeof recorder.playStart>[0]) =>
      recorder.playStart(event)
    );
    const unregister = f.controller.registerPlayStartObserver({
      active: () => recorder.readStatus() === 'recording',
      recordingId: () => recorder.readRecordingId(),
      record: recordSpy,
    });

    // Recording 1: start Play with pending audio and visual prepare gates.
    recorder.setPlayback(true, false);
    recorder.start({ resultTime: 0 });
    const audioGate1 = deferred<boolean>();
    const visualGate1 = deferred<void>();
    let staleReport1: ((stage: 'audio-admit-end') => void) | undefined;
    vi.mocked(f.dependencies.audio.prepare).mockImplementationOnce((_signal, request) => {
      staleReport1 = request.reportPlayStartStage as typeof staleReport1;
      return audioGate1.promise;
    });
    f.controller.registerVisualStart(() => visualGate1.promise);

    clockMs = 10;
    f.advance(10);
    const pendingPlay1 = f.controller.play();

    // Stop -> save -> Start recording 2 while attempt 1 prepare is still pending.
    clockMs = 25;
    await recorder.stop();
    recorder.start({ resultTime: 0 });
    recordSpy.mockClear();

    // Late subphase, visual/audio prepare completions, playing, and advancing
    // publication from attempt 1 must not enter recording 2.
    clockMs = 40;
    f.advance(40);
    staleReport1?.('audio-admit-end');
    visualGate1.resolve();
    audioGate1.resolve(true);
    await pendingPlay1;
    expect(f.controller.getStatusSnapshot().mode).toBe('playing');
    recorder.setPlayback(true, true);
    clockMs = 60;
    recorder.publish({ acceptedResultTime: 0.05, route: 'decoded' });
    expect(recordSpy).not.toHaveBeenCalled();

    // Also verify abort terminal (attempt-end) does not leak across Stop -> save -> Start into recording 3.
    f.controller.pause();
    recorder.setPlayback(true, false);
    const audioGate2 = deferred<boolean>();
    vi.mocked(f.dependencies.audio.prepare).mockImplementationOnce(() => audioGate2.promise);
    f.controller.registerVisualStart(() => undefined);
    clockMs = 80;
    f.advance(80);
    const pendingPlay2 = f.controller.play();
    clockMs = 95;
    await recorder.stop();
    recorder.start({ resultTime: 0 });
    recordSpy.mockClear();
    f.controller.pause();
    audioGate2.resolve(true);
    await pendingPlay2;
    expect(recordSpy).not.toHaveBeenCalled();

    // A fresh Play in recording 3 records the complete playStart lifecycle and first advancing publication.
    vi.mocked(f.dependencies.audio.prepare).mockResolvedValueOnce(true);
    clockMs = 120;
    f.advance(120);
    await f.controller.play();
    recorder.setPlayback(true, true);
    clockMs = 145;
    recorder.publish({ acceptedResultTime: 0.1, route: 'decoded' });
    await recorder.stop();

    const recording1PlayStart = reports[0]!.events.filter((entry) => entry.kind === 'playStart');
    const recording2PlayStart = reports[1]!.events.filter((entry) => entry.kind === 'playStart');
    const recording3PlayStart = reports[2]!.events.filter((entry) => entry.kind === 'playStart');

    expect(recording1PlayStart.map((entry) => [entry.attemptId, entry.stage])).toEqual([
      [1, 'play-request'],
      [1, 'audio-prepare-start'],
    ]);
    expect(recording2PlayStart.map((entry) => [entry.attemptId, entry.stage])).toEqual([
      [2, 'play-request'],
      [2, 'visual-prepare-end'],
      [2, 'audio-prepare-start'],
    ]);
    expect(recording3PlayStart.map((entry) => [entry.attemptId, entry.stage])).toEqual([
      [3, 'play-request'],
      [3, 'visual-prepare-end'],
      [3, 'audio-prepare-start'],
      [3, 'audio-prepare-end'],
      [3, 'native-play-start'],
      [3, 'native-play-end'],
      [3, 'audio-start'],
      [3, 'playing'],
      [3, 'first-advancing-publication'],
    ]);
    unregister();
  });
});

const speedRampEdit = (curve: 'smooth' | 'linear'): ReviewEdit => ({
  id: 'accelerate',
  kind: 'speed',
  start: 2,
  end: 10,
  requestedStart: 2,
  requestedEnd: 10,
  rate: 4,
  audio: 'speed',
  ramp: SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve, inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  ).store(),
});

it('advances a speed ramp on the result clock without audio and invalidates a changed curve', async () => {
  const f = fixture({ edits: [speedRampEdit('smooth')] });
  await f.controller.play();
  f.advance(2200);
  f.controller.tick();
  const live = f.controller.readPosition();
  expect(live.resultTime).toBeCloseTo(2.2, 10);
  expect(live.source?.mediaTime).toBeCloseTo(2.3125, 10);
  f.configure({ edits: [speedRampEdit('linear')] });
  expect(f.controller.getStatusSnapshot().playing).toBe(false);
  expect(f.controller.readPosition().mapRevision).toBe(live.mapRevision + 1);
  f.controller.seekResult(2.2);
  expect(f.media.time).toBeCloseTo(2.35, 10);
  f.controller.seekResult(4.65);
  expect(f.media.time).toBeCloseTo(10.2, 10);
});

it('samples a held frame inside the ramp on the graph clock and resumes the same motion', async () => {
  const f = fixture({ edits: [speedRampEdit('smooth'), hold('middle', 6, 1)] });
  f.audioTime(0);
  await f.controller.play();
  f.audioTime(3.2);
  f.controller.tick();
  expect(f.controller.readPosition().source).toMatchObject({
    kind: 'freeze',
    sourceTime: 6,
    mediaTime: 5.98,
  });
  f.audioTime(5.05);
  f.controller.tick();
  expect(f.controller.readPosition().source?.mediaTime).toBeCloseTo(9.375, 10);
  f.controller.pause();
  expect(f.media.time).toBeCloseTo(9.375, 10);
  await f.controller.play();
  f.audioTime(5.65);
  expect(f.controller.readPosition().source?.mediaTime).toBeCloseTo(10.2, 10);
});
