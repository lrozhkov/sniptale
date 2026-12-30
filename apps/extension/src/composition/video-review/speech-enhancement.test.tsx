// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { Pcm } from '../../workflows/video-review/audio-clip-parity.test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import {
  analyzeSpeech,
  type SpeechAnalysis,
  type SpeechScope,
} from '../../workflows/video-review/speech-enhancement';
import {
  measureReviewMix,
  renderReviewMixWindow,
} from '../../workflows/video-review/export-lifecycle';
import { EnhanceSpeech } from './speech-enhancement';
import { SpeechAccessContext, type SpeechAccess } from './use-speech-enhancement';

vi.mock('../../workflows/video-review/speech-enhancement', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/speech-enhancement')>()),
  analyzeSpeech: vi.fn(),
}));
vi.mock('../../workflows/video-review/export-lifecycle', () => ({
  renderReviewMixWindow: vi.fn(),
  measureReviewMix: vi.fn(),
}));
vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

const target = { kind: 'original' as const, id: 'original' };
const phrase = {
  target,
  start: 1,
  end: 2,
  position: 1,
  until: 2,
  peak: 0.2,
  db: -16,
  mixed: true,
  canDenoise: false,
  canClarify: true,
};
const analysis: SpeechAnalysis = {
  measured: [
    {
      target,
      window: { start: 1, end: 4 },
      result: { start: 1, end: 4 },
      phrases: [phrase, { ...phrase, start: 3, end: 4, position: 3, until: 4, db: -24 }],
    },
  ],
  duration: 5,
  selected: true,
  excluded: 0,
  neighbours: [],
};

function sample(level: number, length = 24000) {
  const buffer = new AudioBuffer({ sampleRate: 48000, numberOfChannels: 1, length });
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = level * Math.sin(i / 10);
  return buffer;
}

function fixture(scope: SpeechScope = { kind: 'original' }) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('AudioBuffer', Pcm);
  vi.mocked(analyzeSpeech).mockResolvedValue(analysis);
  vi.mocked(renderReviewMixWindow).mockImplementation(async () => sample(0.2));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const source = { duration: 5, width: 640, height: 360, mimeType: 'video/webm', size: 5 };
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'video',
      sourceAssetId: 'original',
      formatVersion: 1,
      source,
      revision: 1,
      cursor: 0,
      history: [],
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  const change = vi.fn();
  const access: SpeechAccess = {
    resource: {
      source,
      file: new File(['video'], 'review.webm'),
      telemetry: null,
      url: 'local',
      session,
    },
    index: {
      duration: 5,
      boundaries: [0, 5],
      videoCodec: 'vp8',
      audioCodec: 'opus',
      rotation: 0,
      container: 'webm',
    },
    model: {
      document: session.getSnapshot().document,
      advanced,
      selection: { kind: 'point', time: 0 },
      segments: buildReviewTimeMap(5, []),
      playbackRange: { start: 1, end: 4 },
      playing: false,
      resultDuration: 5,
    },
    position: () => ({ resultTime: 3 }),
    pause: vi.fn(),
    flush: async () => undefined,
    disabled: false,
    track: undefined,
    change,
  };
  const button = (key: string) =>
    host.querySelector<HTMLButtonElement>('button[aria-label="gallery.videoReview.' + key + '"]')!;
  const click = (key: string) => act(async () => button(key).click());
  const render = () =>
    act(async () => {
      const clip = access.model.advanced.audio.voiceover.find(
        (item) => scope.kind === 'voiceover' && scope.id === item.id
      );
      root.render(
        <SpeechAccessContext value={access}>
          <EnhanceSpeech scope={scope} disabled={false} {...(clip && { clip })} />
        </SpeechAccessContext>
      );
    });
  function close() {
    act(() => root.unmount());
    host.remove();
  }
  const enableSolo = () => click('sequenceSoundSolo');
  return { host, access, change, button, click, render, close, enableSolo };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(analyzeSpeech).mockReset();
  vi.mocked(renderReviewMixWindow).mockReset();
  vi.mocked(measureReviewMix).mockReset();
});

it('prepares the same interval for both variants and applies exactly the proposed edit once', async () => {
  const view = fixture();
  try {
    await view.render();
    await view.click('enhanceSpeech');
    expect(analyzeSpeech).toHaveBeenCalledWith(
      expect.objectContaining({ range: { start: 1, end: 4 } })
    );
    expect(view.host.textContent).toContain('enhanceSpeechMixed');
    expect(view.host.querySelector('details')?.open).toBe(true);
    const drawer = view.host.querySelector('[data-ui="gallery.videoReview.speechComparison"]')!;
    const player = drawer.querySelector(
      'section[aria-label="gallery.videoReview.enhanceSpeechCompare"]'
    )!;
    expect(player.textContent).toContain('previewInterval');
    expect(player.contains(view.button('enhanceSpeechBefore'))).toBe(true);
    expect(player.contains(view.button('enhanceSpeechAfter'))).toBe(true);
    expect(player.contains(view.button('sequenceSoundSolo'))).toBe(true);
    expect(view.button('enhanceSpeechAfter').getAttribute('aria-pressed')).toBe('true');
    expect(view.button('sequenceSoundSolo').getAttribute('role')).toBe('switch');
    expect(view.button('enhanceSpeechLevel').closest('details')).not.toBeNull();
    expect(view.button('enhanceSpeechClarity').closest('details')).not.toBeNull();
    expect(drawer.querySelector('footer')?.contains(view.button('enhanceSpeechApply'))).toBe(true);
    const [before, after] = vi.mocked(renderReviewMixWindow).mock.calls;
    expect(before![0].window).toEqual({ start: 1, end: 5, time: 3 });
    expect(after![0].window).toEqual(before![0].window);
    expect(before![0].document?.advancedContent.audio.speechEnhancement).toBeUndefined();
    const proposal = after![0].document?.advancedContent.audio.speechEnhancement;
    expect(proposal?.[0]?.phrases).toHaveLength(2);
    expect(view.change).not.toHaveBeenCalled();
    await view.click('enhanceSpeechApply');
    expect(view.change).toHaveBeenCalledExactlyOnceWith(proposal);
    expect(document.activeElement).toBe(view.button('enhanceSpeech'));
  } finally {
    view.close();
  }
});

it('explains why playback and apply stop when the last enhancement is off and recovers in place', async () => {
  const view = fixture();
  try {
    await view.render();
    await view.click('enhanceSpeech');
    await view.click('enhanceSpeechLevel');
    await view.click('enhanceSpeechClarity');
    expect(view.host.textContent).toContain('enhanceSpeechNoChanges');
    expect(view.button('enhanceSpeechJoin').disabled).toBe(true);
    expect(view.button('enhanceSpeechBefore').disabled).toBe(true);
    expect(view.button('enhanceSpeechAfter').disabled).toBe(true);
    expect(view.button('enhanceSpeechApply').disabled).toBe(true);
    await view.click('enhanceSpeechApply');
    expect(view.change).not.toHaveBeenCalled();
    await view.click('enhanceSpeechClarity');
    expect(view.host.textContent).not.toContain('enhanceSpeechNoChanges');
    expect(view.button('enhanceSpeechApply').disabled).toBe(false);
    expect(view.button('enhanceSpeechBefore').disabled).toBe(false);
    await view.click('enhanceSpeechBefore');
    expect(view.button('enhanceSpeechBefore').getAttribute('aria-pressed')).toBe('true');
    await view.click('enhanceSpeechAfter');
    expect(view.button('enhanceSpeechAfter').getAttribute('aria-pressed')).toBe('true');
    await view.click('enhanceSpeechCancel');
    expect(view.change).not.toHaveBeenCalled();
  } finally {
    view.close();
  }
});

it('keeps the analysis visible without empty controls when no adjustments are available', async () => {
  const view = fixture();
  vi.mocked(analyzeSpeech).mockResolvedValueOnce({
    ...analysis,
    measured: analysis.measured.map((part) => ({
      ...part,
      phrases: [{ ...phrase, canClarify: false }],
    })),
  });
  try {
    await view.render();
    await view.click('enhanceSpeech');
    expect(view.host.textContent).toContain('enhanceSpeechFlat');
    expect(view.host.textContent).toContain('enhanceSpeechMixed');
    expect(view.host.querySelector('details')).toBeNull();
    expect(view.button('enhanceSpeechSample')).toBeNull();
    expect(view.host.textContent).not.toContain('sequenceSoundSolo');
    expect(view.button('enhanceSpeechApply')).toBeNull();
    expect(view.button('enhanceSpeechRetry')).toBeNull();
    await view.click('enhanceSpeechCancel');
    expect(view.change).not.toHaveBeenCalled();
  } finally {
    view.close();
  }
});

it('cancels a delayed analysis with Escape and refuses a late result without changing the selection', async () => {
  const view = fixture();
  let resolve!: (value: SpeechAnalysis) => void;
  vi.mocked(analyzeSpeech).mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  try {
    await view.render();
    await view.click('enhanceSpeech');
    expect(view.host.textContent).toContain('enhanceSpeechBusy');
    const signal = vi.mocked(analyzeSpeech).mock.calls[0]![0].signal;
    await act(async () => {
      view
        .button('enhanceSpeechCancel')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(analysis));
    expect(renderReviewMixWindow).not.toHaveBeenCalled();
    expect(view.access.model.playbackRange).toEqual({ start: 1, end: 4 });
    expect(view.change).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(view.button('enhanceSpeech'));
  } finally {
    view.close();
  }
});

it('invalidates an open proposal when the selection disappears instead of widening it to the whole track', async () => {
  const view = fixture();
  try {
    await view.render();
    await view.click('enhanceSpeech');
    view.access.model = { ...view.access.model, playbackRange: null };
    await view.render();
    expect(view.host.textContent).toContain('enhanceSpeechStale');
    expect(view.button('enhanceSpeechApply')).toBeNull();
    expect(view.change).not.toHaveBeenCalled();
    expect(analyzeSpeech).toHaveBeenCalledTimes(1);
  } finally {
    view.close();
  }
});

function audioOutput() {
  const levels: { value: number }[] = [];
  const start = vi.fn(),
    fade = vi.fn(),
    close = vi.fn(async () => undefined);
  vi.stubGlobal(
    'AudioContext',
    class {
      currentTime = 3;
      destination = {};
      resume = async () => undefined;
      close = close;
      createBufferSource = () => ({ connect: vi.fn(), disconnect: vi.fn(), start });
      createGain = () => {
        const gain = { value: 0, setTargetAtTime: fade };
        levels.push(gain);
        return { connect: vi.fn(), disconnect: vi.fn(), gain };
      };
    }
  );
  return { start, fade, close, levels };
}

it('switches the synchronized excerpt without seeking, and releases it as soon as the editor plays', async () => {
  const view = fixture();
  const { start, fade, close } = audioOutput();
  try {
    await view.render();
    await view.click('enhanceSpeech');
    expect(start).not.toHaveBeenCalled();
    await view.click('enhanceSpeechJoin');
    expect(start).toHaveBeenCalledTimes(2);
    expect(start.mock.calls[0]).toEqual(start.mock.calls[1]);
    await view.click('enhanceSpeechBefore');
    expect(fade).toHaveBeenCalledTimes(2);
    expect(start).toHaveBeenCalledTimes(2);
    view.access.model = { ...view.access.model, playing: true };
    await view.render();
    expect(close).toHaveBeenCalledTimes(1);
    expect(view.change).not.toHaveBeenCalled();
    expect(view.access.model.playbackRange).toEqual({ start: 1, end: 4 });
  } finally {
    view.close();
  }
});

const report: Awaited<ReturnType<typeof measureReviewMix>> = {
  status: 'measured',
  loudness: -18,
  truePeak: 0.5,
  peakTime: 1,
  peakChannel: 0,
  overloadTime: 1,
  gainDb: -1.5,
  limited: true,
  normalizedLoudness: -19.5,
  normalizedTruePeak: -1,
  mainStart: 0,
  mainDuration: 3,
  fragmentOffset: 1,
};

it.each([true, false])(
  'checks the full mix after solo and blocks only a worsening overload, worsens=%s',
  async (worsens) => {
    const view = fixture();
    vi.mocked(measureReviewMix)
      .mockImplementationOnce(async ({ onProgress }) => {
        onProgress?.(1);
        return report;
      })
      .mockImplementationOnce(async ({ onProgress }) => {
        onProgress?.(1);
        return { ...report, truePeak: worsens ? -0.5 : 0.6 };
      });
    try {
      await view.render();
      await view.click('enhanceSpeech');
      await view.enableSolo();
      await view.click('enhanceSpeechApply');
      expect(measureReviewMix).toHaveBeenCalledTimes(2);
      const input = vi.mocked(measureReviewMix).mock.calls[0]![0];
      expect(input.selection?.result).toEqual({ start: 1, end: 4 });
      expect(input.document?.advancedContent.audio.speechEnhancement).toBeDefined();
      if (worsens) {
        expect(view.change).not.toHaveBeenCalled();
        expect(view.host.textContent).toContain('enhanceSpeechPeak');
        expect(view.button('enhanceSpeechApply').disabled).toBe(true);
      } else {
        expect(view.change).toHaveBeenCalledTimes(1);
      }
    } finally {
      view.close();
    }
  }
);

it('replaces an accepted take correction, matches short raw audio and removes only that take', async () => {
  const take = { kind: 'voiceover' as const, id: 'take' };
  const view = fixture(take);
  const output = audioOutput();
  const priorOwner = vi.fn();
  const previous = {
    ...take,
    denoise: true,
    phrases: [{ start: 1, end: 4, gain: 1.2, clarity: true }],
  };
  const other = { ...target, denoise: false, phrases: previous.phrases };
  const clip = {
    ...createQuickEditAudioClip({
      id: take.id,
      assetId: 'voice',
      timelineStart: 1,
      duration: 3,
      endMax: 5,
    }),
    sourceOffset: 1,
    fadeIn: 0.1,
    audioProcessing: { version: 1 as const, bypassed: false, effects: [] },
  };
  const { access } = view;
  access.clipName = 'Lesson.wav';
  access.comparison = { current: priorOwner };
  const state = access.resource.session.getSnapshot();
  const audio = {
    ...state.document.advancedContent.audio,
    voiceover: [clip],
    speechEnhancement: [other, previous],
  };
  const accepted = {
    ...state.document,
    advancedContent: { ...state.document.advancedContent, audio },
  };
  access.resource.session = { getSnapshot: () => ({ ...state, document: accepted }) };
  access.model.document = accepted;
  access.model.advanced = { ...access.model.advanced, audio };
  vi.mocked(analyzeSpeech).mockResolvedValueOnce({
    ...analysis,
    selected: false,
    measured: analysis.measured.map((part) => ({
      ...part,
      target: take,
      phrases: part.phrases.map((item) => ({
        ...item,
        target: take,
        mixed: false,
        canDenoise: true,
      })),
    })),
  });
  // Each sample lasts 200 ms, below the minimum interval for integrated loudness.
  vi.mocked(renderReviewMixWindow)
    .mockResolvedValueOnce(sample(0.1, 9600))
    .mockResolvedValueOnce(sample(0.2, 9600))
    .mockResolvedValueOnce(sample(0.05, 9600));
  try {
    await view.render();
    await view.click('enhanceSpeechEdit');
    expect(priorOwner).toHaveBeenCalledTimes(1);
    const target = view.host.querySelector('.review-preset-chrome')!;
    expect(target.textContent).toContain('Lesson.wav');
    expect(target.textContent).not.toContain('previewInterval');
    expect(view.button('enhanceSpeechRaw').disabled).toBe(false);
    expect(analyzeSpeech).toHaveBeenCalledWith(
      expect.objectContaining({ scope: take, range: undefined })
    );
    const [before, after, raw] = vi.mocked(renderReviewMixWindow).mock.calls;
    expect(before![0].document?.advancedContent.audio).toEqual(audio);
    const proposal = after![0].document!.advancedContent.audio.speechEnhancement!;
    expect(proposal).toHaveLength(2);
    expect(proposal[0]).toEqual(other);
    expect(proposal[1]).toMatchObject({ ...take, denoise: true });
    expect(proposal[1]!.phrases.map((item) => item.gain)).toEqual([
      10 ** (-4 / 20),
      10 ** (4 / 20),
    ]);
    const dry = raw![0].document!.advancedContent.audio;
    expect(dry.speechEnhancement).toEqual([other]);
    expect(dry.voiceover[0]?.audioProcessing).toBeUndefined();
    expect(dry.voiceover[0]?.fadeIn).toBe(0.1);
    await view.click('enhanceSpeechJoin');
    expect(output.start).toHaveBeenCalledTimes(3);
    expect(output.levels[1]!.value).toBeCloseTo(0.25, 5);
    await view.click('enhanceSpeechRaw');
    expect(output.fade).toHaveBeenLastCalledWith(1, 3, 0.008);
    await view.click('enhanceSpeechStop');
    expect(output.close).toHaveBeenCalledTimes(1);
    await view.click('enhanceSpeechNext');
    expect(vi.mocked(renderReviewMixWindow).mock.calls[3]![0].window).toMatchObject({
      start: 0,
      end: 5,
    });
    await view.click('enhanceSpeechCancel');
    expect(access.comparison?.current).toBeNull();
    expect(view.change).not.toHaveBeenCalled();
    await view.click('enhanceSpeechOff');
    expect(view.change).toHaveBeenCalledExactlyOnceWith([other]);
    expect(accepted.advancedContent.audio.speechEnhancement).toEqual([other, previous]);
    expect(accepted.advancedContent.audio.voiceover[0]!.audioProcessing).toEqual(
      clip.audioProcessing
    );
  } finally {
    view.close();
  }
});

it('explains a shared recording window and closes without publishing the ambiguous edit', async () => {
  const view = fixture({ kind: 'track', id: 'screen' });
  vi.mocked(analyzeSpeech).mockResolvedValueOnce({ ...analysis, measured: [], shared: true });
  try {
    await view.render();
    await view.click('enhanceSpeech');
    expect(view.host.textContent).toContain('enhanceSpeechShared');
    expect(view.button('enhanceSpeechApply')).toBeNull();
    expect(view.button('enhanceSpeechRetry')).toBeNull();
    expect(renderReviewMixWindow).not.toHaveBeenCalled();
    await view.click('enhanceSpeechCancel');
    expect(document.activeElement).toBe(view.button('enhanceSpeech'));
    expect(view.change).not.toHaveBeenCalled();
  } finally {
    view.close();
  }
});

it('recovers from missing speech, an unreadable source and a silent comparison without publishing', async () => {
  const view = fixture();
  const result = { start: 1, end: 4 };
  view.access.model.playbackRange = { start: 0, end: 5, result };
  vi.mocked(analyzeSpeech)
    .mockResolvedValueOnce({ ...analysis, measured: [] })
    .mockRejectedValueOnce(new Error('Source no longer available'));
  vi.mocked(renderReviewMixWindow)
    .mockResolvedValueOnce(sample(0, 9600))
    .mockResolvedValueOnce(sample(0, 9600));
  try {
    await view.render();
    await view.click('enhanceSpeech');
    expect(view.host.textContent).toContain('enhanceSpeechEmpty');
    expect(renderReviewMixWindow).not.toHaveBeenCalled();
    await view.click('enhanceSpeechRetry');
    expect(view.host.textContent).toContain('enhanceSpeechError');
    expect(renderReviewMixWindow).not.toHaveBeenCalled();
    await view.click('enhanceSpeechRetry');
    expect(view.host.textContent).toContain('enhanceSpeechError');
    expect(view.button('enhanceSpeechApply')).toBeNull();
    await view.click('enhanceSpeechRetry');
    expect(view.button('enhanceSpeechApply').disabled).toBe(false);
    expect(vi.mocked(analyzeSpeech).mock.calls.map(([input]) => input.range)).toEqual([
      result,
      result,
      result,
      result,
    ]);
    expect(view.change).not.toHaveBeenCalled();
  } finally {
    view.close();
  }
});

it.each([false, true])(
  'rejects new clipping hidden below an unchanged louder peak, solo=%s',
  async (solo) => {
    const view = fixture();
    const prior = sample(0);
    prior.getChannelData(0)[20] = 1.3;
    const proposal = sample(0);
    proposal.getChannelData(0)[20] = 1.3;
    proposal.getChannelData(0)[12000] = 1.1;
    try {
      await view.render();
      if (!solo)
        vi.mocked(renderReviewMixWindow)
          .mockResolvedValueOnce(prior)
          .mockResolvedValueOnce(proposal);
      await view.click('enhanceSpeech');
      if (solo) {
        await view.enableSolo();
        vi.mocked(measureReviewMix).mockResolvedValue(report);
        vi.mocked(renderReviewMixWindow)
          .mockResolvedValueOnce(prior)
          .mockResolvedValueOnce(proposal);
        await view.click('enhanceSpeechApply');
      }
      expect(view.host.textContent).toContain('enhanceSpeechPeak');
      expect(view.button('enhanceSpeechApply').disabled).toBe(true);
      expect(view.change).not.toHaveBeenCalled();
    } finally {
      view.close();
    }
  }
);

it('blocks a clipping excerpt and invalidates the preview if the voiceover lane is locked', async () => {
  const view = fixture({ kind: 'lane' });
  vi.mocked(renderReviewMixWindow)
    .mockResolvedValueOnce(sample(0.2))
    .mockResolvedValueOnce(sample(1.2));
  try {
    await view.render();
    await view.click('enhanceSpeech');
    expect(view.host.textContent).toContain('enhanceSpeechPeak');
    expect(view.button('enhanceSpeechApply').disabled).toBe(true);
    await view.click('enhanceSpeechApply');
    expect(view.change).not.toHaveBeenCalled();
    view.access.model.advanced = {
      ...view.access.model.advanced,
      ui: { ...view.access.model.advanced.ui, lockedTracks: { voiceover: true } },
    };
    await view.render();
    expect(view.host.textContent).toContain('enhanceSpeechStale');
    expect(view.button('enhanceSpeechApply')).toBeNull();
    expect(view.button('enhanceSpeechRetry').disabled).toBe(true);
    expect(view.change).not.toHaveBeenCalled();
  } finally {
    view.close();
  }
});

it('cancels the full interval scan and discards a late passing report', async () => {
  const view = fixture();
  view.access.model.playbackRange = null;
  vi.mocked(analyzeSpeech).mockResolvedValueOnce({
    ...analysis,
    selected: false,
    measured: analysis.measured.map((part) => ({ ...part, result: { start: 0, end: 5 } })),
  });
  let finish!: (value: typeof report) => void;
  vi.mocked(measureReviewMix).mockImplementationOnce(({ onProgress }) => {
    onProgress?.(0.25);
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  try {
    await view.render();
    await view.click('enhanceSpeech');
    await view.click('enhanceSpeechApply');
    expect(view.host.textContent).toContain('mixProgress');
    const [input] = vi.mocked(measureReviewMix).mock.calls[0]!;
    expect(input.selection?.result).toEqual({ start: 0, end: 5 });
    await view.click('enhanceSpeechCancel');
    expect(input.signal.aborted).toBe(true);
    await act(async () => {
      input.onProgress?.(1);
      finish({ ...report, truePeak: -4 });
    });
    expect(view.change).not.toHaveBeenCalled();
    expect(view.button('enhanceSpeech')).not.toBeNull();
  } finally {
    view.close();
  }
});
