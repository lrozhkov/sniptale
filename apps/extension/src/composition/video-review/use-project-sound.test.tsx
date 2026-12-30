// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReviewMixMeasurement } from '../../features/video/audio/loudness';
import { replayReviewHistory, reviewDocumentBaseline } from '../../features/video/review/document';
import { createReviewMaster } from '../../workflows/video-review/audio-master';
import { measureReviewMix } from '../../workflows/video-review/export-lifecycle';
import { createReviewExportFixture } from '../../workflows/video-review/export-lifecycle.test-support';
import {
  createReviewMixCache,
  reviewMixKey,
  reviewPeakSignal,
} from '../../workflows/video-review/mix-cache';
import { useMixMeasurement, useProjectSound, type MixSource } from './use-project-sound';

vi.mock('../../workflows/video-review/export-lifecycle', () => ({ measureReviewMix: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(measureReviewMix).mockReset();
});

const report: ReviewMixMeasurement = {
  status: 'measured',
  loudness: -26,
  truePeak: -12,
  peakTime: 0,
  peakChannel: 0,
  overloadTime: null,
  gainDb: 8,
  limited: false,
  normalizedLoudness: -18,
  normalizedTruePeak: -4,
  mainStart: 0,
  mainDuration: 4,
};

async function fixture() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { args, deps } = createReviewExportFixture();
  const { workspace } = args.snapshot;
  const source: MixSource = {
    snapshot: {
      snapshot: args.snapshot,
      document: replayReviewHistory(
        workspace.history,
        workspace.cursor,
        workspace.source,
        reviewDocumentBaseline(workspace)
      ),
    },
    resource: await deps.loadVideoReviewSource(),
    index: { ...args.index, audioCodec: 'opus' },
    renderSettings: { frameRate: 0 },
    cache: createReviewMixCache(),
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  const master = createReviewMaster();
  const gain = vi.spyOn(master, 'setGain');
  const selection = { kind: 'range' as const, start: 4.4, end: 5.6 };
  function Probe({ input, wave }: { input: MixSource; wave: boolean }) {
    const scan = useProjectSound(input, true, master);
    const excerpt = useMixMeasurement(input, false, selection, wave);
    return (
      <button onClick={excerpt.start}>
        {scan.phase}/{excerpt.phase}
      </button>
    );
  }
  return {
    source,
    master,
    gain,
    host,
    render: (input: MixSource, wave = false) =>
      act(async () => root.render(<Probe input={input} wave={wave} />)),
    click: () => act(async () => host.querySelector('button')!.click()),
    close: () => act(() => root.unmount()),
  };
}

it('drops the live envelope during a different preview and restores it on undo', async () => {
  const view = await fixture();
  vi.mocked(measureReviewMix).mockResolvedValue(report);
  try {
    const { source, master } = view;
    const { document, snapshot } = source.snapshot;
    const ui = snapshot.workspace.advanced.ui;
    const dips = [{ start: 4800, end: 5280, db: 5 }];
    document.advancedContent.audio.peakReduction = {
      count: 1,
      signal: reviewPeakSignal(document, ui),
      dips,
    };
    await view.render(source);
    expect(master.getPeakDips()).toEqual(dips);
    await view.render({
      ...source,
      previewUi: { ...ui, mode: ui.mode === 'basic' ? 'advanced' : 'basic' },
    });
    expect(master.getPeakDips()).toBeUndefined();
    await view.render(source);
    expect(master.getPeakDips()).toEqual(dips);
  } finally {
    view.close();
  }
});

it('does not reuse a completed or pending gain after a session is replaced with the same identity', async () => {
  const view = await fixture();
  try {
    const { source } = view;
    const key = reviewMixKey({
      ...source.snapshot,
      index: source.index!,
      renderSettings: source.renderSettings,
    });
    source.cache.set(key, report);
    const old = Promise.withResolvers<ReviewMixMeasurement>();
    const current = Promise.withResolvers<ReviewMixMeasurement>();
    vi.mocked(measureReviewMix)
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    await view.render(source);
    expect(view.gain).toHaveBeenLastCalledWith(10 ** 0.4);
    expect(measureReviewMix).not.toHaveBeenCalled();
    await view.render({ ...source, cache: createReviewMixCache() });
    expect(view.gain).toHaveBeenLastCalledWith(1);
    expect(view.host.textContent).toBe('running/idle');
    await view.render({ ...source, cache: createReviewMixCache() });
    expect(vi.mocked(measureReviewMix).mock.calls[0]![0].signal.aborted).toBe(true);
    await act(async () => old.resolve(report));
    expect(view.gain).toHaveBeenLastCalledWith(1);
    await act(async () => current.resolve({ ...report, gainDb: -6 }));
    expect(view.gain).toHaveBeenLastCalledWith(10 ** (-6 / 20));
    expect(view.host.textContent).toBe('ready/idle');
  } finally {
    view.close();
  }
});

it('invalidates an unfinished video excerpt on WAV selection and disposes its replacement on close', async () => {
  const view = await fixture();
  const { source } = view;
  const pending = Promise.withResolvers<ReviewMixMeasurement>();
  vi.mocked(measureReviewMix).mockResolvedValueOnce(report).mockReturnValue(pending.promise);
  try {
    await view.render({ ...source, index: null });
    expect(view.host.textContent).toBe('unavailable/unavailable');
    await view.click();
    expect(measureReviewMix).not.toHaveBeenCalled();
    await view.render(source);
    await view.click();
    expect(view.host.textContent).toBe('ready/running');
    await view.render(source, true);
    expect(view.host.textContent).toBe('ready/stale');
    expect(vi.mocked(measureReviewMix).mock.calls[1]![0].signal.aborted).toBe(true);
    await view.click();
    expect(vi.mocked(measureReviewMix).mock.calls[2]![0].audioOnly).toBe(true);
    expect(view.gain).toHaveBeenLastCalledWith(10 ** 0.4);
  } finally {
    view.close();
  }
  expect(vi.mocked(measureReviewMix).mock.calls[2]![0].signal.aborted).toBe(true);
  pending.resolve(report);
});
