import { afterEach, expect, it, vi } from 'vitest';
import {
  AUDIO_METER_PROCESSOR,
  type AudioMeterWindow,
} from '../../features/video/audio/effects/meter';
import { createReviewMaster } from './audio-master';

afterEach(() => vi.unstubAllGlobals());

function gainNode() {
  const gain = {
    value: 1,
    cancelScheduledValues: vi.fn<(time: number) => void>(),
    setValueAtTime: vi.fn<(value: number, time: number) => void>(),
    linearRampToValueAtTime: vi.fn<(value: number, time: number) => void>(),
  };
  return { gain, connect: vi.fn(), disconnect: vi.fn() };
}

function fixture() {
  let now = 2;
  const gains: ReturnType<typeof gainNode>[] = [];
  const addModule = vi.fn(async () => {});
  const create = vi.fn();
  const postMessage = vi.fn<(id: number) => void>();
  const port = {
    onmessage: null as ((event: MessageEvent<unknown>) => void) | null,
    close: vi.fn(),
    postMessage,
  };
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      get currentTime() {
        return now;
      }
      sampleRate = 48000;
      audioWorklet = { addModule };
      createGain() {
        const node = gainNode();
        gains.push(node);
        return node;
      }
    }
  );
  vi.stubGlobal(
    'AudioWorkletNode',
    class {
      port = port;
      constructor(...args: unknown[]) {
        create(...args);
      }
    }
  );
  const context = new AudioContext();
  const master = createReviewMaster();
  master.setGain(0.75);
  const graph = master.connect(context);
  return {
    master,
    output: graph,
    bus: graph.output,
    context,
    create,
    addModule,
    gains,
    advance(seconds: number) {
      now += seconds;
    },
    port,
    send(data: unknown) {
      port.onmessage?.(new MessageEvent('message', { data }));
    },
    generation: () => postMessage.mock.calls.at(-1)![0],
  };
}

function level(generation: number, start = 96000, value = 1.5): AudioMeterWindow {
  return {
    generation,
    start,
    end: start + 1920,
    channels: [
      { frame: start + 1440, value },
      { frame: start + 60, value: 0.5 },
    ],
    overload: value > 1 ? { frame: start + 960, channel: 0, value: 1.125 } : null,
  };
}

it('retains the first overload and highest sample on the result clock across a pause and seek', async () => {
  const { master, output, context, create, addModule, port, generation, bus, send } = fixture();
  const notify = vi.fn();
  const unsubscribe = master.subscribe(notify);
  await Promise.all([output.prepare(), output.prepare()]);
  expect(addModule).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledWith(context, AUDIO_METER_PROCESSOR, {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 2,
    channelCountMode: 'clamped-max',
  });
  expect(bus.connect).toHaveBeenCalledOnce();
  output.start(8, false);
  const first = generation();
  send(level(first));
  const observed = master.getSnapshot();
  expect(observed.levels).toEqual([1.5, 0.5]);
  expect(observed.holds).toEqual(observed.levels);
  expect(observed.overload).toMatchObject({ value: 1.125, channel: 0 });
  expect(observed.overload?.time).toBeCloseTo(8.02, 6);
  expect(observed.peak).toMatchObject({ value: 1.5, channel: 0 });
  expect(observed.peak?.time).toBeCloseTo(8.03, 6);
  send(level(first, 96000, 3));
  expect(master.getSnapshot()).toBe(observed);
  expect(notify).toHaveBeenCalledOnce();
  send(level(first, 97920, 1));
  expect(master.getSnapshot().levels[0]).toBeLessThan(1.5);
  expect(master.getSnapshot().holds[0]).toBe(1.5);
  send(level(first, 129600, 0.75));
  expect(master.getSnapshot().holds[0]).toBe(0.75);
  output.stop();
  expect(generation()).toBe(0);
  send(level(first, 131520, 2));
  expect(master.getSnapshot()).toMatchObject({
    levels: [0, 0],
    holds: [0, 0],
    overload: observed.overload,
    peak: { value: 2 },
  });
  output.start(17, false);
  send(level(first, 133440, 4));
  expect(master.getSnapshot().peak?.value).toBe(2);
  send(level(generation(), 96000, 2.5));
  expect(master.getSnapshot().peak?.time).toBeCloseTo(17.03, 6);
  expect(master.getSnapshot().overload).toBe(observed.overload);
  unsubscribe();
  notify.mockClear();
  master.reset();
  expect(master.getSnapshot()).toMatchObject({ peak: null, overload: null });
  expect(notify).not.toHaveBeenCalled();
  output.dispose();
  output.dispose();
  expect(port.close).toHaveBeenCalledOnce();
  expect(port.onmessage).toBeNull();
});

it('keeps temporary audition visible without contaminating project marks or accepting late blocks', async () => {
  const { master, output, generation, send } = fixture();
  await output.prepare();
  output.start(3, false);
  send(level(generation(), 96000, 1));
  const projectPeak = master.getSnapshot().peak;
  expect(projectPeak?.value).toBe(1);
  output.start(0, true);
  const isolated = generation();
  send(level(isolated, 96000, 2));
  expect(master.getSnapshot()).toMatchObject({
    audition: true,
    peak: projectPeak,
    overload: null,
    levels: [2, 0.5],
  });
  output.stop();
  send(level(isolated, 97920, 3));
  expect(master.getSnapshot().peak).toBe(projectPeak);
  output.start(3, false);
  const resumed = generation();
  master.reset();
  send(level(resumed));
  expect(master.getSnapshot()).toMatchObject({ audition: false, peak: null, overload: null });
  send(level(generation()));
  expect(master.getSnapshot().overload?.time).toBeCloseTo(3.02, 6);
  output.dispose();
});

it('applies the project gain once and ramps in-flight changes without reconnecting the graph', async () => {
  const { master, output, bus, generation, send } = fixture();
  const { gain } = bus;
  await output.prepare();
  expect(gain.value).toBe(0.75);
  master.setGain(1.5);
  expect(gain.setValueAtTime).toHaveBeenCalledWith(1.5, 2);
  output.start(0, false);
  const first = generation();
  send(level(first));
  master.setGain(0.5);
  master.setGain(0.5);
  master.setGain(-3);
  master.setGain(NaN);
  expect(master.getGain()).toBe(0.5);
  expect(gain.cancelScheduledValues).toHaveBeenCalledWith(2);
  expect(gain.setValueAtTime).toHaveBeenLastCalledWith(gain.value, 2);
  expect(gain.linearRampToValueAtTime).toHaveBeenCalledExactlyOnceWith(0.5, 2.01);
  expect(bus.connect).toHaveBeenCalledOnce();
  send(level(first, 97920, 2));
  expect(master.getSnapshot().overload).toBeNull();
  output.dispose();
});

const dip = { start: 48000, end: 48480, db: 6 };
const reduced = 10 ** (-dip.db / 20);

it('resumes inside a dip and rebases its ramps on a backward seek without stopping', () => {
  const { master, output, advance } = fixture();
  const { gain } = output.input;
  master.setPeakDips([dip]);
  output.start(1.005, false);
  expect(gain.setValueAtTime).toHaveBeenLastCalledWith(expect.closeTo(reduced, 6), 2);
  const ramps = vi.mocked(gain.linearRampToValueAtTime);
  expect(ramps.mock.calls).toEqual([
    [expect.closeTo(reduced, 6), expect.closeTo(2.005, 6)],
    [1, expect.closeTo(2.02, 6)],
  ]);
  ramps.mockClear();
  advance(1);
  output.start(0.9975, false);
  expect(gain.cancelScheduledValues).toHaveBeenLastCalledWith(3);
  expect(gain.setValueAtTime).toHaveBeenLastCalledWith(expect.closeTo((1 + reduced) / 2, 6), 3);
  expect(ramps.mock.calls).toEqual([
    [expect.closeTo(reduced, 6), expect.closeTo(3.0025, 6)],
    [expect.closeTo(reduced, 6), expect.closeTo(3.0125, 6)],
    [1, expect.closeTo(3.0275, 6)],
  ]);
  output.stop();
  advance(2);
  output.start(1.0175, false);
  expect(gain.setValueAtTime).toHaveBeenLastCalledWith(expect.closeTo((1 + reduced) / 2, 6), 5);
  expect(ramps).toHaveBeenLastCalledWith(1, expect.closeTo(5.0075, 6));
  output.dispose();
});

it('restores two dips on reconnect and replaces automation on audition and undo', () => {
  const { master, context, output, advance } = fixture();
  const second = { start: 53040, end: 53520, db: 3 };
  master.setPeakDips([dip, second]);
  const graph = master.connect(context);
  expect(output.input.disconnect).toHaveBeenCalledOnce();
  const { gain } = graph.input;
  graph.start(0, false);
  expect(gain.setValueAtTime).toHaveBeenLastCalledWith(1, 2);
  const ramps = vi.mocked(gain.linearRampToValueAtTime);
  expect(ramps.mock.calls).toHaveLength(8);
  expect(ramps.mock.calls[0]).toEqual([1, expect.closeTo(2.995, 6)]);
  expect(ramps.mock.calls.slice(3, 5)).toEqual([
    [1, expect.closeTo(3.025, 6)],
    [1, expect.closeTo(3.1, 6)],
  ]);
  expect(ramps.mock.calls.at(-1)).toEqual([1, expect.closeTo(3.13, 6)]);
  ramps.mockClear();
  master.setPeakDips([{ ...dip }, { ...second }]);
  expect(ramps).not.toHaveBeenCalled();
  advance(1);
  master.setPeakDips([{ ...dip, db: 3 }]);
  expect(gain.cancelScheduledValues).toHaveBeenLastCalledWith(3);
  expect(gain.setValueAtTime).toHaveBeenLastCalledWith(expect.closeTo(10 ** (-3 / 20), 6), 3);
  expect(ramps.mock.calls).toHaveLength(2);
  ramps.mockClear();
  graph.start(1, true);
  expect(gain.setValueAtTime).toHaveBeenLastCalledWith(1, 3);
  expect(ramps).not.toHaveBeenCalled();
  expect(master.getPeakDips()).toEqual([{ ...dip, db: 3 }]);
  graph.start(1, false);
  expect(gain.setValueAtTime).toHaveBeenLastCalledWith(expect.closeTo(10 ** (-3 / 20), 6), 3);
  advance(0.005);
  master.setPeakDips(undefined);
  expect(master.getPeakDips()).toBeUndefined();
  expect(gain.cancelScheduledValues).toHaveBeenLastCalledWith(3.005);
  expect(gain.setValueAtTime).toHaveBeenLastCalledWith(1, 3.005);
  expect(graph.output.gain.value).toBe(0.75);
  graph.dispose();
});

it('meters an independent comparison at unity and restores the original graph and alerts', async () => {
  const project = fixture();
  project.master.setPeakDips([{ start: 0, end: 480, db: 6 }]);
  await project.output.prepare();
  project.output.start(5, false);
  project.send(level(project.generation()));
  project.output.stop();
  const saved = project.master.getSnapshot();
  const comparison = fixture();
  const tap = project.master.audition(comparison.context);
  await tap.prepare();
  expect(tap.input.gain.value).toBe(1);
  expect(tap.input.gain.setValueAtTime).not.toHaveBeenCalled();
  expect(tap.input.gain.linearRampToValueAtTime).not.toHaveBeenCalled();
  expect(comparison.gains.at(-1)!.connect).toHaveBeenCalledOnce();
  expect(project.bus.disconnect).not.toHaveBeenCalled();
  comparison.send(level(comparison.generation(), 96000, 3));
  expect(project.master.getSnapshot()).toMatchObject({
    audition: true,
    levels: [3, 0.5],
    peak: saved.peak,
    overload: saved.overload,
  });
  project.master.reset();
  expect(project.master.getSnapshot()).toMatchObject({
    audition: true,
    levels: [3, 0.5],
    peak: null,
    overload: null,
  });
  tap.dispose();
  expect(project.master.getSnapshot()).toMatchObject({ audition: false, levels: [0, 0] });
  expect(comparison.port.close).toHaveBeenCalledOnce();
  expect(project.port.close).not.toHaveBeenCalled();
  project.output.start(10, false);
  project.send(level(project.generation(), 144000, 1));
  expect(project.master.getSnapshot().peak?.value).toBe(1);
  expect(project.bus.gain.value).toBe(0.75);
  project.output.dispose();
});

it('keeps the audible output through tap failure and ignores a disposed registration', async () => {
  const { master, output, bus, addModule, create, port, send } = fixture();
  master.setPeakDips([dip]);
  addModule.mockRejectedValueOnce(new Error('Worklet unavailable'));
  await output.prepare();
  expect(master.getSnapshot().unavailable).toBe(true);
  expect(bus.disconnect).not.toHaveBeenCalled();
  output.start(1, false);
  expect(output.input.gain.setValueAtTime).toHaveBeenLastCalledWith(expect.closeTo(reduced, 6), 2);
  await output.prepare();
  expect(master.getSnapshot().unavailable).toBe(false);
  send({ generation: 1, channels: [] });
  expect(port.close).toHaveBeenCalledOnce();
  expect(master.getSnapshot().unavailable).toBe(true);
  expect(bus.disconnect).not.toHaveBeenCalledWith();
  const pending = output.prepare();
  output.dispose();
  await pending;
  expect(create).toHaveBeenCalledOnce();
  expect(bus.disconnect).toHaveBeenCalledWith();
});
