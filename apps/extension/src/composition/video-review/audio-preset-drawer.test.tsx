// @vitest-environment jsdom
import { act, useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openReviewAudioClipSource } from '../../workflows/video-review/audio-clip-source';
import { createAudioProcessingWorklet } from '../../features/video/audio/effects/worklet-node';
import { useAudioPresets } from '../audio-preset-resources/use-audio-presets';
import { translate } from '../../platform/i18n';
import {
  AudioTemplateHeader,
  ReviewAudioPresetControls,
  renderReviewAudioEffectAdd,
  useReviewAudioExamples,
  useTemplateOriginal,
  type ReviewAudioAuditionSource,
} from './audio-preset-drawer';

vi.mock('../../workflows/video-review/audio-clip-source', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/audio-clip-source')>()),
  openReviewAudioClipSource: vi.fn(),
}));

vi.mock('../../features/video/audio/effects/worklet-node', () => ({
  createAudioProcessingWorklet: vi.fn(),
}));

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) =>
    key.endsWith('presetDrawerListen') || key.endsWith('presetDrawerStopListening')
      ? `${key} {name}`
      : key,
}));

const contexts: ExampleContext[] = [];
const sampleRate = 48_000;
const asset = new Blob();
const audition = { asset, start: () => 1, end: 1.5 };
const openSource = vi.mocked(openReviewAudioClipSource);
const read = vi.fn(async (start: number, end: number) => {
  const samples = new Float32Array(end - start);
  if (start === sampleRate) samples.set([0.3, -0.2, 0.4]);
  return { start, planes: [samples] };
});
class ExampleContext {
  constructor() {
    contexts.push(this);
  }
  currentTime = 2;
  destination = {};
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
  createBuffer = vi.fn((_channels: number, length: number) => {
    const plane = new Float32Array(length);
    return { getChannelData: () => plane };
  });
  createGain = () => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() });
  source = {
    buffer: null,
    onended: null as (() => void) | null,
    connect: vi.fn(),
    disconnect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  };
  createBufferSource = () => this.source;
}

let host: HTMLDivElement;
let root: Root;
const worklet = vi.mocked(createAudioProcessingWorklet);
const mockWorklet = () => ({
  output: { connect: vi.fn() } as unknown as AudioNode,
  prime: vi.fn(async (): Promise<void> => undefined),
  start: vi.fn(),
  dispose: vi.fn(),
});
const add = vi.fn();
const apply = vi.fn();

const button = (text: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.getAttribute('aria-label') === text || node.textContent?.trim() === text
  )!;
const click = (node: HTMLButtonElement) => act(async () => node.click());
const delay = () => translate('audioProcessing.effects.delay');
const listen = (key: 'presetDrawerListen' | 'presetDrawerStopListening', name: string) =>
  button(translate(`gallery.videoReview.${key}`).replace('{name}', name));
const renderAdd = (source: ReviewAudioAuditionSource = audition) =>
  act(() =>
    root.render(
      renderReviewAudioEffectAdd(
        {
          options: [
            { value: 'delay', label: delay() },
            { value: 'reverb', label: translate('audioProcessing.effects.reverb') },
          ],
          add,
          disabled: false,
        },
        source
      )
    )
  );
const openAdd = () => click(button(translate('audioProcessing.addEffect')));
const dry = () => button(translate('gallery.videoReview.presetDrawerReference'));
const stopDry = () => button(translate('gallery.videoReview.presetDrawerStopReference'));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('AudioContext', ExampleContext);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  contexts.length = 0;
  add.mockClear();
  apply.mockClear();
  read.mockClear();
  openSource.mockReset().mockResolvedValue({
    sampleRate,
    numberOfChannels: 1,
    length: sampleRate * 10,
    read,
    dispose: vi.fn(),
  });
  worklet.mockReset().mockImplementation(async () => mockWorklet());
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('reuses one running context and the finite reference without retaining the prior sound', async () => {
  const instance = mockWorklet();
  worklet.mockResolvedValueOnce(instance);
  renderAdd();
  await openAdd();
  expect(openSource).not.toHaveBeenCalled();
  await click(dry());
  expect(contexts[0]!.source.start).toHaveBeenCalledOnce();
  expect(contexts[0]!.createBuffer).toHaveBeenCalledWith(1, 24_000, sampleRate);
  expect(read).toHaveBeenCalledWith(sampleRate, sampleRate * 1.5, expect.any(AbortSignal));
  expect(openSource).toHaveBeenCalledWith(asset, expect.any(AbortSignal));
  expect(stopDry().dataset['audioPreview']).toBe('playing');
  expect(stopDry().querySelector('svg.lucide-square')).not.toBeNull();
  await click(listen('presetDrawerListen', delay()));
  const call = worklet.mock.calls[0]![0];
  expect(call.processing.effects[0]?.kind).toBe('delay');
  expect(call.durationFrames).toBe(24_000);
  expect(await call.source.read(1, 5)).toEqual([new Float32Array([-0.2, 0.4, 0, 0])]);
  call.source.dispose();
  expect(openSource).toHaveBeenCalledOnce();
  expect(contexts).toHaveLength(1);
  expect(call.context).toBe(contexts[0]);
  expect(contexts[0]!.source.onended).toBeNull();
  expect(contexts[0]!.source.stop).toHaveBeenCalledOnce();
  expect(contexts[0]!.source.disconnect).toHaveBeenCalledOnce();
  expect(instance.prime).toHaveBeenCalledWith(0);
  expect(instance.start).toHaveBeenCalledWith(2.08);
  expect(add).not.toHaveBeenCalled();
  const stop = listen('presetDrawerStopListening', delay());
  expect(stop.querySelector('svg.lucide-square')).not.toBeNull();
  await click(stop);
  expect(call.signal.aborted).toBe(true);
  expect(contexts[0]!.close).not.toHaveBeenCalled();
  expect(listen('presetDrawerListen', delay())).toBeDefined();
  await click(button(translate('common.actions.cancel')));
  expect(contexts[0]!.close).toHaveBeenCalledOnce();
});

it('keeps the first audition preparing when its control is clicked again', async () => {
  const instance = mockWorklet();
  let release!: () => void;
  instance.prime.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      })
  );
  worklet.mockResolvedValueOnce(instance);
  renderAdd();
  await openAdd();
  await click(listen('presetDrawerListen', delay()));
  const loading = host.querySelector<HTMLButtonElement>('[data-audio-preview="loading"]')!;
  expect(loading.getAttribute('aria-disabled')).toBe('true');
  expect(dry().hasAttribute('aria-disabled')).toBe(false);
  await click(loading);
  await act(async () => release());
  expect(openSource).toHaveBeenCalledOnce();
  expect(worklet.mock.calls[0]![0].signal.aborted).toBe(false);
  expect(instance.start).toHaveBeenCalledOnce();
  expect(loading.hasAttribute('aria-disabled')).toBe(false);
  expect(listen('presetDrawerStopListening', delay()).dataset['audioPreview']).toBe('playing');
});

it('aborts a loading audition when switching to another effect', async () => {
  const first = mockWorklet();
  const second = mockWorklet();
  let resolveFirst!: (value: typeof first) => void;
  worklet
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
    )
    .mockResolvedValueOnce(second);
  renderAdd();
  await openAdd();
  await click(listen('presetDrawerListen', delay()));
  const reverb = translate('audioProcessing.effects.reverb');
  await click(listen('presetDrawerListen', reverb));
  await act(async () => resolveFirst(first));
  expect(worklet.mock.calls[0]![0].signal.aborted).toBe(true);
  expect(worklet.mock.calls[1]![0].context).toBe(worklet.mock.calls[0]![0].context);
  expect(first.start).not.toHaveBeenCalled();
  expect(second.start).toHaveBeenCalledOnce();
  expect(listen('presetDrawerStopListening', reverb).dataset['audioPreview']).toBe('playing');
});

it('stops the old sample and releases its context when the source changes', async () => {
  renderAdd();
  await openAdd();
  await click(dry());
  const previous = contexts[0]!;
  const replacement = new Blob(['replacement']);
  renderAdd({ ...audition, asset: replacement });
  expect(previous.source.stop).toHaveBeenCalledOnce();
  expect(previous.close).toHaveBeenCalledOnce();
  await click(dry());
  expect(openSource).toHaveBeenLastCalledWith(replacement, expect.any(AbortSignal));
  expect(contexts).toHaveLength(2);
});

it('discards a late worklet result after dismissal and recovers from sample admission failure', async () => {
  const late = mockWorklet();
  let resolveLate!: (value: typeof late) => void;
  worklet.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveLate = resolve;
      })
  );
  renderAdd();
  await openAdd();
  await click(listen('presetDrawerListen', delay()));
  await click(button(translate('common.actions.cancel')));
  await act(async () => resolveLate(late));
  expect(worklet.mock.calls[0]![0].signal.aborted).toBe(true);
  expect(late.start).not.toHaveBeenCalled();
  await openAdd();
  openSource.mockRejectedValueOnce(new Error('Asset has no audio track'));
  await click(listen('presetDrawerListen', delay()));
  const failedContext = contexts.at(-1);
  expect(failedContext?.close).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="status"]')?.textContent).toBe(
    translate('gallery.videoReview.presetDrawerAudioUnavailable')
  );
  await click(listen('presetDrawerListen', delay()));
  const options = worklet.mock.calls.at(-1)![0];
  expect(options.context).not.toBe(failedContext);
  expect(listen('presetDrawerStopListening', delay())).toBeDefined();
  act(() => options.onEnded());
  expect(contexts.at(-1)!.close).not.toHaveBeenCalled();
  expect(listen('presetDrawerListen', delay())).toBeDefined();
  await click(button(translate('common.actions.cancel')));
  expect(contexts.at(-1)!.close).toHaveBeenCalledOnce();
});

it('auditions the authored built-in processing before applying it to the clip', async () => {
  function Fixture() {
    const presets = useAudioPresets('example', undefined);
    return (
      <ReviewAudioPresetControls
        {...presets}
        audition={audition}
        hasValue={false}
        disabled={false}
        onApply={apply}
      />
    );
  }
  await act(async () => root.render(<Fixture />));
  await click(button(translate('audioProcessing.presets.title')));
  const telephone = translate('audioProcessing.presets.telephone');
  await click(listen('presetDrawerListen', telephone));
  expect(worklet.mock.calls[0]![0].processing.effects.map((effect) => effect.kind)).toEqual([
    'highpass',
    'lowpass',
  ]);
  expect(apply).not.toHaveBeenCalled();
  await click(button(telephone));
  await click(button(translate('gallery.videoReview.presetDrawerApply')));
  expect(apply).toHaveBeenCalledOnce();
  expect(contexts[0]!.close).toHaveBeenCalledOnce();
});

it('shows only the named audio preset trigger and import when empty', async () => {
  function Fixture() {
    const presets = useAudioPresets('example', undefined);
    return (
      <>
        <ReviewAudioPresetControls
          {...presets}
          audition={audition}
          hasValue={false}
          disabled={false}
          onApply={apply}
        />
        {renderReviewAudioEffectAdd(
          {
            options: [{ value: 'delay', label: delay() }],
            add,
            disabled: false,
          },
          audition
        )}
      </>
    );
  }
  await act(async () => root.render(<Fixture />));
  const presetTrigger = button(translate('audioProcessing.presets.title'));
  expect(presetTrigger.textContent).toBe(translate('audioProcessing.presets.title'));
  expect(presetTrigger.querySelector('svg.lucide-plus')).toBeNull();
  expect(presetTrigger.querySelector('svg.lucide-audio-lines')).not.toBeNull();

  expect(button(translate('audioProcessing.presets.import'))).toBeDefined();
  expect(button(translate('audioProcessing.presets.save'))).toBeUndefined();
  expect(button(translate('audioProcessing.presets.rename'))).toBeUndefined();
  expect(button(translate('audioProcessing.presets.remove'))).toBeUndefined();
  expect(button(translate('audioProcessing.presets.export'))).toBeUndefined();

  const addTrigger = button(translate('audioProcessing.addEffect'));
  expect(addTrigger.querySelector('svg.lucide-plus')).not.toBeNull();

  await click(presetTrigger);
  await click(button(translate('common.actions.cancel')));
  expect(document.activeElement).toBe(presetTrigger);
});

it('cancels a detached sound read when the audio drawer closes', async () => {
  let complete!: (file: Blob) => void;
  const asset = vi.fn(
    (_signal: AbortSignal) =>
      new Promise<Blob>((resolve) => {
        complete = resolve;
      })
  );
  renderAdd({ ...audition, asset });
  await openAdd();
  expect(asset).not.toHaveBeenCalled();
  await click(dry());
  const loading = button(translate('gallery.videoReview.presetDrawerPreparingAudio'));
  expect(loading.getAttribute('aria-disabled')).toBe('true');
  const signal = asset.mock.calls[0]![0];
  expect(signal.aborted).toBe(false);
  await click(button(translate('common.actions.cancel')));
  expect(signal.aborted).toBe(true);
  await act(async () => complete(new Blob(['late'])));
  expect(openSource).not.toHaveBeenCalled();
});

it('binds original previews to the active insertion, stops on switch and refuses an absent range', async () => {
  function Source({ current }: { current: ReviewAudioAuditionSource | undefined }) {
    useTemplateOriginal(current, current?.asset === asset ? 'A' : 'B:7-9');
    return null;
  }
  function Header({ current }: { current: ReviewAudioAuditionSource | undefined }) {
    const [original, setOriginal] = useState<ReviewAudioAuditionSource>();
    const owner = useMemo(() => ({ setRole: vi.fn(), setOriginal }), []);
    const examples = useReviewAudioExamples({ audition: original, prepare: () => null });
    return (
      <AudioTemplateHeader value={owner}>
        <Source current={current} />
        {examples.footerStart}
        {examples.notice}
      </AudioTemplateHeader>
    );
  }
  const show = (current?: ReviewAudioAuditionSource) =>
    act(() => root.render(<Header current={current} />));
  show(audition);
  await click(dry());
  expect(openSource).toHaveBeenLastCalledWith(asset, expect.any(AbortSignal));
  read.mockClear();
  const second = new Blob(['B']);
  show({ asset: second, start: () => 1, end: 3 });
  expect(contexts[0]!.source.stop).toHaveBeenCalledOnce();
  await click(dry());
  expect(openSource).toHaveBeenLastCalledWith(second, expect.any(AbortSignal));
  let frame = sampleRate;
  for (const [start, end] of read.mock.calls) {
    expect(start).toBe(frame);
    expect(end).toBeGreaterThan(start);
    frame = end;
  }
  expect(frame).toBe(3 * sampleRate);
  show();
  expect(dry().disabled).toBe(true);
  await click(dry());
  expect(host.textContent).not.toContain(
    translate('gallery.videoReview.presetDrawerAudioUnavailable')
  );
  expect(openSource).toHaveBeenCalledTimes(2);
});
