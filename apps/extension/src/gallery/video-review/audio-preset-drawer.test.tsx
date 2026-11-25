// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAudioProcessingWorklet } from '../../features/video/audio/effects/worklet-node';
import { useAudioPresets } from '../../composition/audio-preset-resources/use-audio-presets';
import { translate } from '../../platform/i18n';
import { ReviewAudioPresetControls, renderReviewAudioEffectAdd } from './audio-preset-drawer';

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
const input = new Float32Array([0.3, -0.2, 0.4]);
class ExampleContext {
  constructor() {
    contexts.push(this);
  }
  currentTime = 2;
  destination = {};
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
  decodeAudioData = vi.fn(async () => ({ getChannelData: () => input }));
  createGain = () => ({ gain: { value: 0 }, connect: vi.fn() });
  source = { buffer: null, onended: null as (() => void) | null, connect: vi.fn(), start: vi.fn() };
  createBufferSource = () => this.source;
}

let host: HTMLDivElement;
let root: Root;
const worklet = vi.mocked(createAudioProcessingWorklet);
const mockWorklet = () => ({
  output: { connect: vi.fn() } as unknown as AudioNode,
  prime: vi.fn(async () => undefined),
  start: vi.fn(),
  dispose: vi.fn(),
});
const fetchExample = vi.fn(async () => new Response(new ArrayBuffer(0)));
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
const renderAdd = () =>
  act(() =>
    root.render(
      renderReviewAudioEffectAdd({
        options: [
          { value: 'delay', label: delay() },
          { value: 'reverb', label: translate('audioProcessing.effects.reverb') },
        ],
        add,
        disabled: false,
      })
    )
  );
const openAdd = () => click(button(translate('audioProcessing.addEffect')));
const dry = () => button(translate('gallery.videoReview.presetDrawerReference'));
const stopDry = () => button(translate('gallery.videoReview.presetDrawerStopReference'));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('AudioContext', ExampleContext);
  vi.stubGlobal('fetch', fetchExample);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  contexts.length = 0;
  add.mockClear();
  apply.mockClear();
  fetchExample.mockClear();
  worklet.mockReset().mockImplementation(async () => mockWorklet());
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('runs the same finite reference through either the dry path or the real effect adapter', async () => {
  const instance = mockWorklet();
  worklet.mockResolvedValueOnce(instance);
  renderAdd();
  await openAdd();
  expect(fetchExample).not.toHaveBeenCalled();
  await click(dry());
  expect(contexts[0]!.source.start).toHaveBeenCalledOnce();
  expect(stopDry().dataset['audioPreview']).toBe('playing');
  await click(listen('presetDrawerListen', delay()));
  const call = worklet.mock.calls[0]![0];
  expect(call.processing.effects[0]?.kind).toBe('delay');
  expect(await call.source.read(1, 5)).toEqual([new Float32Array([-0.2, 0.4, 0, 0])]);
  call.source.dispose();
  expect(contexts[0]!.close).toHaveBeenCalledOnce();
  expect(instance.prime).toHaveBeenCalledWith(0);
  expect(instance.start).toHaveBeenCalledWith(2.04);
  expect(add).not.toHaveBeenCalled();
  await click(listen('presetDrawerStopListening', delay()));
  expect(call.signal.aborted).toBe(true);
  expect(contexts[1]!.close).toHaveBeenCalledOnce();
  expect(listen('presetDrawerListen', delay())).toBeDefined();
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
  fetchExample.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await click(listen('presetDrawerListen', delay()));
  expect(host.querySelector('[role="status"]')?.textContent).toBe(
    translate('gallery.videoReview.presetDrawerAudioUnavailable')
  );
  await click(listen('presetDrawerListen', delay()));
  const options = worklet.mock.calls.at(-1)![0];
  expect(listen('presetDrawerStopListening', delay())).toBeDefined();
  act(() => options.onEnded());
  expect(contexts.at(-1)!.close).toHaveBeenCalledOnce();
  expect(listen('presetDrawerListen', delay())).toBeDefined();
});

it('auditions the authored built-in processing before applying it to the clip', async () => {
  function Fixture() {
    const presets = useAudioPresets('example', undefined);
    return (
      <ReviewAudioPresetControls {...presets} hasValue={false} disabled={false} onApply={apply} />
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
  await click(button(translate('gallery.videoReview.presetDrawerBack')));
  expect(apply).toHaveBeenCalledOnce();
  expect(contexts[0]!.close).toHaveBeenCalledOnce();
});
