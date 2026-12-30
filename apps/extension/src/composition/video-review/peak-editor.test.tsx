// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReviewMixMeasurement } from '../../features/video/audio/loudness';
import { replayReviewHistory } from '../../features/video/review/document';
import { Pcm } from '../../workflows/video-review/audio-clip-parity.test-support';
import { createReviewMaster } from '../../workflows/video-review/audio-master';
import {
  measureReviewMix,
  renderReviewMixWindow,
} from '../../workflows/video-review/export-lifecycle';
import { createReviewExportFixture } from '../../workflows/video-review/export-lifecycle.test-support';
import { createReviewMixCache, reviewMixKey } from '../../workflows/video-review/mix-cache';
import { ReviewProjectSound, ReviewProjectSoundProvider } from './project-sound';
import { startComparison } from './speech-comparison';
import type { MixSource } from './use-project-sound';

vi.mock('../../workflows/video-review/export-lifecycle', () => ({
  measureReviewMix: vi.fn(),
  renderReviewMixWindow: vi.fn(),
}));
vi.mock('./speech-comparison', () => ({ startComparison: vi.fn() }));
vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

const choices = [
  {
    time: 0.5,
    dips: [
      { start: 24000, end: 24240, db: 4 },
      { start: 28800, end: 29040, db: 3 },
    ],
  },
  { time: 2, dips: [{ start: 96000, end: 96240, db: 6 }] },
];
const before: ReviewMixMeasurement = {
  status: 'measured',
  loudness: -26,
  truePeak: -3,
  peakTime: 2,
  peakChannel: 0,
  overloadTime: null,
  gainDb: 1.9,
  limited: true,
  normalizedLoudness: -24.1,
  normalizedTruePeak: -1.1,
  mainStart: 0,
  mainDuration: 4,
  peaks: choices,
};
const after = {
  ...before,
  limited: false,
  normalizedLoudness: -18,
  gainDb: 8,
  truePeak: -9.1,
  peaks: [],
};

async function fixture(report = before, enabled = true) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('AudioBuffer', Pcm);
  const buffer = new AudioBuffer({ sampleRate: 48000, numberOfChannels: 1, length: 50000 });
  buffer.getChannelData(0).fill(0.1);
  vi.mocked(renderReviewMixWindow).mockResolvedValue(buffer);
  vi.mocked(measureReviewMix).mockResolvedValue(after);
  const stop = vi.fn();
  vi.mocked(startComparison).mockImplementation(() => ({
    start: vi.fn(async () => {}),
    stop,
    select: vi.fn(),
  }));
  const { args, deps } = createReviewExportFixture();
  const { workspace } = args.snapshot;
  const source: MixSource = {
    snapshot: { snapshot: args.snapshot, document: replayReviewHistory([], 0, workspace.source) },
    resource: await deps.loadVideoReviewSource(),
    index: args.index,
    renderSettings: { frameRate: 0 },
    cache: createReviewMixCache(),
  };
  const id = (doc = source.snapshot.document) =>
    reviewMixKey({
      ...source.snapshot,
      document: doc,
      index: args.index,
      renderSettings: source.renderSettings,
    });
  source.cache.set(id(), report);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const change = vi.fn(),
    pause = vi.fn(),
    master = createReviewMaster();
  const render = (input = source, playing = false) =>
    act(async () =>
      root.render(
        <ReviewProjectSoundProvider
          source={input}
          master={master}
          enabled={enabled}
          pending={false}
          disabled={false}
          peaks={{ change, pause, playing, duration: 6 }}
          onEnabled={vi.fn()}
          onOpen={vi.fn()}
          onSeek={vi.fn()}
          onBookend={vi.fn()}
        >
          <ReviewProjectSound />
        </ReviewProjectSoundProvider>
      )
    );
  const button = (key: string) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="gallery.videoReview.${key}"]`)!;
  const check = (key: string, index = 0) =>
    host.querySelectorAll<HTMLInputElement>(`input[aria-label="gallery.videoReview.${key}"]`)[
      index
    ]!;
  const click = (key: string) => act(async () => button(key).click());
  await render();
  return {
    source,
    host,
    render,
    click,
    button,
    check,
    stop,
    change,
    pause,
    id,
    master,
    close: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it('replays the strongest peak with matched speech and publishes only the checked group as one change', async () => {
  const v = await fixture();
  try {
    await v.click('peakReduceMany');
    expect(v.pause).toHaveBeenCalledOnce();
    expect(v.check('peakAll').checked).toBe(true);
    const focused = v.host.querySelector<HTMLButtonElement>('li button[aria-pressed=true]')!;
    expect(focused.getAttribute('aria-description')).toMatch(/-6[.,]0 common\.units\.db/);
    expect(focused.title).toContain('gallery.videoReview.peakFocus');
    expect(vi.mocked(renderReviewMixWindow).mock.calls[0]![0].window).toEqual({
      start: 1,
      end: 3.4,
    });
    await v.click('peakPlay');
    const [pair, side] = vi.mocked(startComparison).mock.calls[0]!;
    expect(side).toBe('after');
    expect(pair.before.volume).toBe(pair.after.volume);
    await act(async () =>
      v.host
        .querySelector<HTMLElement>('[aria-label="gallery.videoReview.enhanceSpeechBefore"]')!
        .click()
    );
    expect(v.stop).toHaveBeenCalledOnce();
    expect(vi.mocked(startComparison).mock.calls[1]![1]).toBe('before');
    const drawer = v.host.querySelector('.review-detail-drawer')!;
    expect(drawer.textContent).toContain('gallery.videoReview.peakResult');
    await act(async () =>
      drawer
        .querySelector<HTMLButtonElement>('[role="radio"][aria-label="shared.ui.stateChoice.on"]')!
        .click()
    );
    await v.click('peakPlay');
    const normalized = vi.mocked(startComparison).mock.calls.at(-1)![0];
    expect(normalized.after.volume / normalized.before.volume).toBeCloseTo(10 ** ((8 - 1.9) / 20));
    await v.click('enhanceSpeechStop');
    await act(async () => v.check('peakChoose', 1).click());
    expect(v.check('peakAll').indeterminate).toBe(true);
    expect(focused.getAttribute('aria-description')).toBe('gallery.videoReview.peakSkipped');
    expect(v.host.textContent).toContain('peakSkipped');
    await v.click('peakFocus');
    expect(v.host.textContent).not.toContain('peakSkipped');
    const trial = vi.mocked(measureReviewMix).mock.calls.at(-1)![0].document!;
    expect(v.change).not.toHaveBeenCalled();
    expect(v.master.getPeakDips()).toBeUndefined();
    expect(v.source.cache.get(v.id(trial))).toBeUndefined();
    await v.click('enhanceSpeechApply');
    expect(v.change).toHaveBeenCalledExactlyOnceWith({
      signal: expect.any(String),
      count: 1,
      dips: choices[0]!.dips,
    });
    expect(v.source.cache.get(v.id(trial))).toBe(after);
    await v.render({ ...v.source, snapshot: { ...v.source.snapshot, document: trial } });
    expect(v.master.getPeakDips()).toEqual(choices[0]!.dips);
    expect(v.button('peakReduceMany')).toBeNull();
    expect(v.host.textContent).toContain('peakApplied');
    await v.click('peakRemove');
    expect(v.change).toHaveBeenLastCalledWith(undefined);
    const changed = structuredClone(trial);
    changed.advancedContent.audio.original.volume = 0.25;
    await v.render({ ...v.source, snapshot: { ...v.source.snapshot, document: changed } });
    expect(v.master.getPeakDips()).toBeUndefined();
    expect(v.host.textContent).toContain('peakStale');
  } finally {
    v.close();
  }
});

it('aborts stale measurements on a new selection, Escape, playback and a replacement session', async () => {
  const v = await fixture();
  const stale = Promise.withResolvers<ReviewMixMeasurement>();
  vi.mocked(measureReviewMix).mockReturnValue(stale.promise);
  const sample = Promise.withResolvers<AudioBuffer>();
  vi.mocked(renderReviewMixWindow).mockReturnValue(sample.promise);
  try {
    await v.click('peakReduceMany');
    await act(async () => v.check('peakAll').click());
    expect(v.button('enhanceSpeechApply').disabled).toBe(true);
    expect(vi.mocked(measureReviewMix).mock.calls[0]![0].signal.aborted).toBe(true);
    await act(async () => v.check('peakAll').click());
    await act(async () => {
      v.button('enhanceSpeechCancel').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
    });
    expect(document.activeElement).toBe(v.button('peakReduceMany'));
    expect(vi.mocked(renderReviewMixWindow).mock.calls[0]![0].signal.aborted).toBe(true);
    await v.click('peakReduceMany');
    await v.render(v.source, true);
    expect(v.button('enhanceSpeechApply')).toBeNull();
    await v.render();
    await v.click('peakReduceMany');
    const current = vi.mocked(measureReviewMix).mock.calls.at(-1)![0];
    await v.render({ ...v.source, cache: createReviewMixCache() });
    expect(current.signal.aborted).toBe(true);
    await act(async () => stale.resolve(after));
    expect(v.button('enhanceSpeechApply')).toBeNull();
    expect(v.change).not.toHaveBeenCalled();
  } finally {
    v.close();
  }
});

it('retries each scan separately and cancels without changing the mix or normalization', async () => {
  const v = await fixture({ ...before, peaks: choices.slice(0, 1) }, false);
  vi.mocked(measureReviewMix).mockRejectedValueOnce(new Error('unavailable'));
  vi.mocked(renderReviewMixWindow).mockRejectedValueOnce(new Error('unavailable'));
  try {
    await v.click('peakReduce');
    expect(v.check('peakAll')).toBeUndefined();
    expect(v.host.textContent).not.toContain('gallery.videoReview.peakResult');
    expect(v.host.textContent).toContain('peakSampleFailed');
    expect(v.button('enhanceSpeechApply').disabled).toBe(true);
    await v.click('enhanceSpeechRetry');
    await v.click('retry');
    expect(v.button('enhanceSpeechApply').disabled).toBe(false);
    expect(v.host.textContent).toContain('mixDbtp');
    vi.mocked(startComparison).mockReturnValueOnce({
      stop: v.stop,
      select: vi.fn(),
      start: vi.fn(async () => {
        throw new Error('device');
      }),
    });
    await v.click('peakPlay');
    expect(v.host.textContent).toContain('peakSampleFailed');
    await v.click('enhanceSpeechCancel');
    expect(v.change).not.toHaveBeenCalled();
  } finally {
    v.close();
  }
});

it('retains the jump and manual path for sustained or excessive peaks and blocks a worse output', async () => {
  for (const [report, message] of [
    [{ ...before, peaks: [] }, 'peakManual'],
    [{ ...before, peakOverflow: true }, 'peakOverflow'],
  ] satisfies [ReviewMixMeasurement, string][]) {
    const v = await fixture(report);
    try {
      expect(v.host.textContent).toContain(message);
      expect(v.button('peakReduceMany')).toBeNull();
    } finally {
      v.close();
    }
  }
  const v = await fixture();
  try {
    vi.mocked(measureReviewMix).mockResolvedValueOnce({ ...after, truePeak: 1.5 });
    await v.click('peakReduceMany');
    expect(v.host.textContent).toContain('enhanceSpeechPeak');
    expect(v.button('enhanceSpeechApply').disabled).toBe(true);
    await v.click('enhanceSpeechCancel');
    vi.mocked(measureReviewMix).mockResolvedValueOnce(before);
    await v.click('peakReduceMany');
    expect(v.host.textContent).toContain('peakLimit');
    await v.click('enhanceSpeechApply');
    expect(v.change).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ count: 2, dips: choices.flatMap((choice) => choice.dips) })
    );
  } finally {
    v.close();
  }
});
