// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReviewMixMeasurement } from '../../features/video/audio/loudness';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { replayReviewHistory } from '../../features/video/review/document';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import {
  createReviewMaster,
  type ReviewMasterSnapshot,
} from '../../workflows/video-review/audio-master';
import { createReviewMixCache } from '../../workflows/video-review/mix-cache';
import { measureReviewMix } from '../../workflows/video-review/export-lifecycle';
import type { MixSource } from './use-project-sound';
import {
  ReviewMixExport,
  ReviewMixMeter,
  ReviewProjectSound,
  ReviewProjectSoundProvider,
} from './project-sound';

vi.mock('../../workflows/video-review/export-lifecycle', () => ({ measureReviewMix: vi.fn() }));
vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

const completed: ReviewMixMeasurement = {
  status: 'measured',
  loudness: -26,
  truePeak: -10.9,
  peakTime: 3.6,
  peakChannel: 0,
  overloadTime: null,
  gainDb: 8,
  limited: false,
  normalizedLoudness: -18,
  normalizedTruePeak: -2.9,
  mainStart: 1,
  mainDuration: 4,
};

function inputs(): MixSource {
  const advanced = createQuickEditAdvancedState();
  const source = { duration: 4, width: 160, height: 90, mimeType: 'video/webm', size: 5 };
  return {
    resource: { source, file: new File(['video'], 'review.webm'), telemetry: null },
    snapshot: {
      document: replayReviewHistory([], 0, source),
      snapshot: {
        workspace: {
          aggregateId: 'recording:r',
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
      },
    },
    cache: createReviewMixCache(),
    index: {
      duration: 4,
      boundaries: [0, 4],
      rotation: 0,
      container: 'webm',
      videoCodec: 'vp8',
      audioCodec: 'opus',
    },
    renderSettings: { frameRate: 0 },
  };
}

function fixture() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const source = inputs();
  const master = createReviewMaster();
  const gain = vi.spyOn(master, 'setGain');
  const reset = vi.spyOn(master, 'reset');
  const seek = vi.fn();
  const onOpen = vi.fn();
  const bookend = vi.fn();
  const enabled = vi.fn();
  const selection = { kind: 'range' as const, start: 1, end: 2 };
  const button = (key: string) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="gallery.videoReview.${key}"]`)!;
  const render = (normalize: boolean, value = source) =>
    act(async () =>
      root.render(
        <ReviewProjectSoundProvider
          source={value}
          master={master}
          enabled={normalize}
          disabled={false}
          pending={false}
          onEnabled={enabled}
          onSeek={seek}
          onOpen={onOpen}
          onBookend={bookend}
        >
          <ReviewMixMeter />
          <ReviewProjectSound />
          <ReviewMixExport disabled={false} selection={selection} />
        </ReviewProjectSoundProvider>
      )
    );
  function close() {
    act(() => root.unmount());
    host.remove();
  }
  return {
    host,
    master,
    source,
    seek,
    enabled,
    reset,
    gain,
    onOpen,
    bookend,
    button,
    render,
    close,
  };
}

function expectScanAction(button: HTMLButtonElement, icon: string) {
  expect(button.textContent).toBe(button.getAttribute('aria-label'));
  const glyph = button.querySelector(`svg.lucide-${icon}[aria-hidden="true"]`);
  expect(glyph?.getAttribute('width')).toBe('16');
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(measureReviewMix).mockReset();
});

it('retains the live peak while the active mode saves and the export index becomes ready', async () => {
  const view = fixture();
  try {
    const source = view.source;
    const previewUi = {
      ...source.snapshot.snapshot.workspace.advanced.ui,
      mode: 'advanced' as const,
    };
    await view.render(false, { ...source, index: null, previewUi });
    view.reset.mockClear();
    await view.render(false, { ...source, previewUi });
    const saved = inputs();
    saved.cache = source.cache;
    saved.snapshot.snapshot.workspace.advanced.ui = previewUi;
    await view.render(false, saved);
    expect(view.reset).not.toHaveBeenCalled();
    const changed = inputs();
    changed.cache = source.cache;
    changed.snapshot.snapshot.workspace.advanced.ui = previewUi;
    changed.snapshot.document.advancedContent.audio.original.volume = 0.4;
    await view.render(false, changed);
    expect(view.reset).toHaveBeenCalledTimes(1);
  } finally {
    view.close();
  }
});

it('measures a lesson, navigates to its peak and applies the same report without touching the selection', async () => {
  const view = fixture();
  try {
    vi.mocked(measureReviewMix).mockImplementation(async (args) => {
      if (args.selection) return { ...completed, gainDb: -4, normalizedLoudness: -20 };
      return completed;
    });
    await view.render(false);
    expect(measureReviewMix).not.toHaveBeenCalled();
    const group = view.host.querySelector('[role="radiogroup"]')!;
    const description = document.getElementById(group.getAttribute('aria-describedby')!);
    expect(description?.textContent).toBe('gallery.videoReview.mixTarget');
    expect(group.closest('[title]')?.getAttribute('title')).toBe('gallery.videoReview.mixTarget');
    await act(async () => view.button('mixProject').click());
    expect(view.onOpen).toHaveBeenCalledWith(view.button('mixProject'));
    expectScanAction(view.button('mixMeasure'), 'audio-waveform');
    await act(async () => view.button('mixMeasure').click());
    expect(view.host.textContent).toContain('gallery.videoReview.mixQuiet');
    expect(view.enabled).not.toHaveBeenCalled();
    expect(view.gain).toHaveBeenLastCalledWith(1);
    view.host.querySelector<HTMLButtonElement>('button[aria-label*="0:03.600"]')!.click();
    expect(view.seek).toHaveBeenCalledWith(2);
    const automatic = view.host.querySelector(
      '[data-ui="shared.ui.compact-inspector.state-choice"]'
    );
    expect(automatic?.textContent).toContain('gallery.videoReview.mixAutomatic');
    await act(async () =>
      automatic!.querySelectorAll<HTMLButtonElement>('[role="radio"]')[1]!.click()
    );
    expect(view.enabled).toHaveBeenCalledExactlyOnceWith(true);
    await view.render(true);
    expect(view.host.textContent).toContain('gallery.videoReview.mixGood');
    expect(view.gain).toHaveBeenLastCalledWith(10 ** 0.4);
    expectScanAction(view.button('mixMeasureFragment'), 'audio-waveform');
    await act(async () => view.button('mixMeasureFragment').click());
    expect(vi.mocked(measureReviewMix).mock.calls.at(-1)?.[0].selection).toEqual({
      kind: 'range',
      start: 1,
      end: 2,
    });
    expect(view.gain).toHaveBeenLastCalledWith(10 ** 0.4);
    await view.render(false);
    expect(view.gain).toHaveBeenLastCalledWith(1);
  } finally {
    view.close();
  }
});

it('seeks to published peaks through excluded scenes while keeping live marks on the editor clock', async () => {
  const view = fixture();
  try {
    const sequence = sequenceFixture();
    sequence.structure = {
      scenes: [{ id: 'excluded', title: 'Gap', start: 3, end: 5, chapter: false, excluded: true }],
      markers: [],
    };
    view.source.snapshot.document.sequence = sequence;
    view.source.snapshot.snapshot.workspace.advanced.ui.mode = 'advanced';
    vi.mocked(measureReviewMix).mockResolvedValue({
      ...completed,
      mainDuration: 10,
      peakTime: 8,
      overloadTime: 5,
    });
    vi.spyOn(view.master, 'getSnapshot').mockReturnValue({
      ...view.master.getSnapshot(),
      peak: { channel: 0, time: 7, value: 0.9 },
    });
    await view.render(false);
    await act(async () => view.button('mixMeasure').click());
    for (const time of ['08', '05', '07']) {
      view.host.querySelector<HTMLButtonElement>(`button[aria-label*="0:${time}.000"]`)!.click();
    }
    expect(view.seek.mock.calls).toEqual([[8.4], [5.4], [6.4]]);
  } finally {
    view.close();
  }
});

it('keeps the peak lead-in after adjacent excluded scenes, including the first sample', async () => {
  const view = fixture();
  try {
    const sequence = sequenceFixture();
    sequence.structure = {
      scenes: [3, 5].map((start) => ({
        id: 'gap-' + start,
        title: 'Gap',
        start,
        end: start + 2,
        chapter: false,
        excluded: true,
      })),
      markers: [],
    };
    view.source.snapshot.document.sequence = sequence;
    view.source.snapshot.snapshot.workspace.advanced.ui.mode = 'advanced';
    vi.mocked(measureReviewMix).mockResolvedValue({
      ...completed,
      mainDuration: 8,
      peakTime: 4.2,
      overloadTime: 4,
    });
    await view.render(false);
    await act(async () => view.button('mixMeasure').click());
    for (const stamp of ['04.000', '04.200']) {
      view.host.querySelector<HTMLButtonElement>(`button[aria-label*="0:${stamp}"]`)!.click();
    }
    expect(view.seek.mock.calls).toEqual([[7], [7]]);
  } finally {
    view.close();
  }
});

it('keeps consecutive samples on opposite sides of a fractional scene join after an intro', async () => {
  const view = fixture();
  try {
    const sequence = sequenceFixture();
    sequence.structure = {
      scenes: [{ id: 'gap', title: 'Gap', start: 3.1, end: 7.1, chapter: false, excluded: true }],
      markers: [],
    };
    view.source.snapshot.document.sequence = sequence;
    view.source.snapshot.snapshot.workspace.advanced.ui.mode = 'advanced';
    vi.mocked(measureReviewMix).mockResolvedValue({
      ...completed,
      mainDuration: 8,
      peakTime: 196800 / 48000,
      overloadTime: 196799 / 48000,
    });
    await view.render(false);
    await act(async () => view.button('mixMeasure').click());
    const jumps = view.host.querySelectorAll<HTMLButtonElement>('button[aria-label*="mixJump"]');
    expect(jumps).toHaveLength(2);
    for (const jump of jumps) jump.click();
    expect(view.seek.mock.calls[0]![0]).toBeCloseTo(196799 / 48000 - 1 - 0.6, 8);
    expect(view.seek.mock.calls[1]).toEqual([7.1]);
  } finally {
    view.close();
  }
});

it('retains the peak markers across silence in both channel and folded meters', async () => {
  const view = fixture();
  try {
    const master = vi.spyOn(view.master, 'getSnapshot');
    const silence = { ...view.master.getSnapshot(), levels: [0, 0], holds: [0, 0] };
    master.mockReturnValue(silence);
    await view.render(false);
    const markers = () =>
      Array.from(view.button('mixProject').querySelectorAll<HTMLElement>('.review-mix-hold'));
    const original = markers();
    expect(original).toHaveLength(3);
    expect(original.every((node) => node.style.visibility === 'hidden')).toBe(true);
    master.mockReturnValue({ ...silence, holds: [0, 1] });
    await view.render(false);
    expect(markers().map((node) => node.style.left)).toEqual(['0%', '100%', '100%']);
    expect(markers().map((node) => node.style.visibility)).toEqual(['hidden', '', '']);
    master.mockReturnValue(silence);
    await view.render(false);
    for (const [index, node] of original.entries()) {
      expect(markers()[index]).toBe(node);
      expect(node.style.visibility).toBe('hidden');
    }
  } finally {
    view.close();
  }
});

it('keeps short live overloads separate from the report and from temporary audition', async () => {
  const view = fixture();
  try {
    await view.render(false);
    const sample: ReviewMasterSnapshot = {
      levels: [0.2, 0.4],
      holds: [0.6, 1.1],
      peak: { channel: 1, time: 2, value: 1.1 },
      overload: { channel: 1, time: 1, value: 1.01 },
      audition: false,
      unavailable: false,
    };
    vi.spyOn(view.master, 'getSnapshot').mockReturnValue(sample);
    await view.render(false);
    expect(view.button('mixProject').dataset['overload']).toBe('true');
    view.host.querySelector<HTMLButtonElement>('button[aria-label*="0:01.000"]')!.click();
    expect(view.seek).toHaveBeenCalledWith(0.4);
    view.reset.mockClear();
    view.button('mixReset').click();
    expect(view.reset).toHaveBeenCalledTimes(1);
    vi.mocked(view.master.getSnapshot).mockReturnValue({ ...sample, audition: true });
    await view.render(false);
    expect(view.button('mixProject').dataset['overload']).toBeUndefined();
    expect(view.button('mixReset').disabled).toBe(true);
    expect(measureReviewMix).not.toHaveBeenCalled();
  } finally {
    view.close();
  }
});

it('drops cancelled and superseded measurements, keeps the changed gain and permits retry', async () => {
  const view = fixture();
  try {
    const first = Promise.withResolvers<ReviewMixMeasurement>();
    const later = Promise.withResolvers<ReviewMixMeasurement>();
    vi.mocked(measureReviewMix)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(later.promise)
      .mockRejectedValueOnce(new Error('unreadable'))
      .mockResolvedValueOnce({ ...completed, gainDb: -4, limited: true, peakTime: 0.5 });
    await view.render(true);
    const initialRequest = vi.mocked(measureReviewMix).mock.calls[0]![0];
    act(() => initialRequest.onProgress?.(0.34));
    expectScanAction(view.button('mixCancel'), 'x');
    await act(async () => view.button('mixCancel').click());
    expect(initialRequest.signal.aborted).toBe(true);
    expect(view.host.textContent).toContain('gallery.videoReview.mixCancelled');
    await act(async () => view.button('mixMeasure').click());
    const changed = inputs();
    changed.cache = view.source.cache;
    changed.snapshot.document.advancedContent.audio.original.volume = 0.5;
    await view.render(true, changed);
    expect(vi.mocked(measureReviewMix).mock.calls[1]![0].signal.aborted).toBe(true);
    expect(view.host.textContent).toContain('gallery.videoReview.mixFailed');
    expectScanAction(view.button('retry'), 'refresh-cw');
    await act(async () => view.button('retry').click());
    await act(async () => {
      first.resolve(completed);
      later.resolve(completed);
    });
    expect(view.gain).toHaveBeenLastCalledWith(10 ** (-4 / 20));
    expect(view.host.textContent).toContain('gallery.videoReview.mixLimited');
    view.host.querySelector<HTMLButtonElement>('button[aria-label*="0:00.500"]')!.click();
    expect(view.bookend).toHaveBeenCalledWith('intro', 'fade');
    expect(view.seek).not.toHaveBeenCalled();
    await view.render(false, view.source);
    expect(view.host.textContent).toContain('gallery.videoReview.mixStale');
    expect(view.gain).toHaveBeenLastCalledWith(1);
    await view.render(false, inputs());
    expect(view.host.textContent).toContain('gallery.videoReview.mixNotMeasured');
  } finally {
    view.close();
  }
});

it.each([
  ['silent', 'mixSilent'],
  ['too-short', 'mixShort'],
  ['no-audio', 'mixEmpty'],
] as const)('leaves %s unamplified and explains the outcome', async (status, key) => {
  const view = fixture();
  try {
    vi.mocked(measureReviewMix).mockResolvedValue({
      ...completed,
      status,
      loudness: null,
      truePeak: null,
      peakTime: null,
      gainDb: 0,
      normalizedTruePeak: null,
      normalizedLoudness: null,
    });
    await view.render(true);
    expect(view.host.textContent).toContain('gallery.videoReview.' + key);
    expect(view.gain).toHaveBeenLastCalledWith(1);
    expect(view.host.textContent).not.toContain('Infinity');
  } finally {
    view.close();
  }
});
