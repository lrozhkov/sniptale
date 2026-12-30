// @vitest-environment jsdom

import { REVIEW_SPEED_RATES } from '../../features/video/review/speed';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, beforeAll } from 'vitest';
import {
  loadCompositionCatalogFixture,
  prepareCompositionTranslations,
} from '../catalog-fixture.test-support';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadCompositionCatalogFixture>[0]) =>
    loadCompositionCatalogFixture(locale),
}));

beforeAll(() => prepareCompositionTranslations('gallery', 'en'));
import {
  ReviewEditActions,
  ReviewTimelineTools,
  ReviewFragmentAction,
  ReviewSpeedOptions,
  ReviewFreezeDuration,
  ReviewInspectorActions,
  trialDescription,
} from './edit-actions';
import { translate } from '../../platform/i18n';

it('offers a fragment only for a retained range and blocks it during pending edits', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onDownload = vi.fn();
  const index = {
    duration: 6,
    boundaries: [0, 2, 4, 6],
    videoCodec: 'vp8' as const,
    audioCodec: null,
    container: 'webm' as const,
    rotation: 0 as const,
  };
  const selection = { kind: 'range' as const, start: 2, end: 4 };
  const props = { index, selection, edits: [], busy: false, onDownload };
  try {
    act(() =>
      root.render(<ReviewFragmentAction {...props} selection={{ kind: 'point', time: 2 }} />)
    );
    expect(host.querySelector('button')).toBeNull();
    act(() => root.render(<ReviewFragmentAction {...props} showLabel />));
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe(
      translate('gallery.videoReview.exportSelection')
    );
    expect(host.textContent).toBe(
      `${translate('gallery.videoReview.exportSelection')}0:02.000 – 0:04.000`
    );
    act(() => host.querySelector('button')!.click());
    expect(onDownload).toHaveBeenCalledWith(selection, host.querySelector('button'), {
      start: 2,
      end: 4,
    });
    act(() => root.render(<ReviewFragmentAction {...props} mode="preview" iconOnly />));
    expect(host.querySelector('button')?.getAttribute('aria-label')).toBe(
      translate('gallery.videoReview.quickPreviewSelection')
    );
    act(() => root.render(<ReviewFragmentAction {...props} busy />));
    expect(host.querySelector('button')?.disabled).toBe(true);
    act(() =>
      root.render(
        <ReviewFragmentAction
          {...props}
          edits={[{ id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 }]}
        />
      )
    );
    expect(host.querySelector('button')?.disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
it('prevents invalid cuts and keeps cancellation reachable only before publication', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const cancel = vi.fn();
  const props = {
    indexing: false,
    timeEstimate: null,
    checkingCodecs: false,
    available: true,
    cutting: true,
    cut: null,
    selected: null,
    hasEdits: true,
    busy: false,
    phase: 'exporting' as const,
    progress: 25,
    failed: false,
    hasResult: false,
    onToggle: vi.fn(),
    onCut: vi.fn(),
    onRemove: vi.fn(),
    onExport: vi.fn(),
    onCancel: cancel,
    onDownload: vi.fn(),
  };
  const button = (key: Parameters<typeof translate>[0]) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${translate(key)}"]`);
  try {
    act(() => root.render(<ReviewEditActions {...props} />));
    expect(
      host.querySelector('[data-ui="gallery.videoReview.exportActions"]')?.className
    ).not.toContain('border-t');
    act(() => root.render(<ReviewEditActions {...props} settings={<div>Settings</div>} />));
    expect(
      host.querySelector('[data-ui="gallery.videoReview.exportActions"]')?.className
    ).toContain('border-t');
    const progress = host.querySelector('[role="progressbar"]');
    expect(progress).not.toBeNull();
    expect(progress?.getAttribute('aria-valuenow')).toBe('25');
    expect(button('gallery.videoReview.applyCut')).toBeNull();
    expect(button('gallery.videoReview.downloadVideo')?.disabled).toBe(true);
    act(() => button('gallery.videoReview.cancelExport')!.click());
    expect(cancel).toHaveBeenCalledOnce();
    act(() => root.render(<ReviewEditActions {...props} phase="publishing" />));
    expect(button('gallery.videoReview.cancelExport')).toBeNull();
    expect(button('gallery.videoReview.exportVideo')?.disabled).toBe(true);
    const open = vi.fn();
    act(() =>
      root.render(
        <ReviewEditActions
          {...props}
          phase="idle"
          completion={{ destination: 'gallery', mediaId: 'recording:copy' }}
          settings={<div>Settings</div>}
          timeEstimate={{ remainingMs: 5000 }}
          onOpenResult={open}
        />
      )
    );
    expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('100');
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      `${translate('gallery.videoReview.exporting')} 100%${translate('gallery.videoReview.exportFinished')}`
    );
    expect(
      host.querySelector('[data-ui="gallery.videoReview.exportProgress"]')?.className
    ).toContain('border-b');
    expect(host.textContent).toContain(translate('gallery.videoReview.exportAdded'));
    const notice = host.querySelectorAll('[role="status"]')[1]!;
    expect(
      host.querySelector('[role="progressbar"]')!.compareDocumentPosition(notice) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(button('gallery.videoReview.cancelExport')).toBeNull();
    expect(host.querySelector('[data-ui="video.exportTimeEstimate"]')).toBeNull();
    act(() => button('gallery.videoReview.openExportInLibrary')!.click());
    expect(open).toHaveBeenCalledWith('recording:copy');
    act(() =>
      root.render(
        <ReviewEditActions
          {...props}
          phase="idle"
          completion={{ destination: 'download', mediaId: null }}
        />
      )
    );
    expect(
      host.querySelector('[data-ui="gallery.videoReview.exportProgress"]')?.className
    ).not.toContain('border-b');
    expect(host.textContent).toContain(translate('gallery.videoReview.exportCompleted'));
    expect(button('gallery.videoReview.openExportInLibrary')).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('sets speed creation defaults without a toolbar delete action', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const props = {
    mode: 'speed' as const,
    available: true,
    busy: false,
    rate: 2,
    audio: 'speed' as const,
    onPointer: vi.fn(),
    onToggle: vi.fn(),
    onRate: vi.fn(),
    onAudio: vi.fn(),
  };
  const button = (key: Parameters<typeof translate>[0]) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${translate(key)}"]`)!;
  try {
    act(() => root.render(<ReviewTimelineTools {...props} />));
    const pointer = button('gallery.videoReview.pointerTool');
    expect(pointer.getAttribute('aria-keyshortcuts')).toBe('V');
    expect(pointer.getAttribute('aria-label')).not.toContain('(V)');
    act(() => pointer.click());
    expect(props.onPointer).toHaveBeenCalledOnce();
    act(() => button('gallery.videoReview.cutMode').click());
    expect(props.onToggle).toHaveBeenLastCalledWith('cut');
    act(() => button('gallery.videoReview.speedMode').click());
    expect(props.onToggle).toHaveBeenLastCalledWith('speed');
    const [rate, audio] = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[aria-haspopup="listbox"]')
    );
    const visibleRates = REVIEW_SPEED_RATES.filter((rate) => rate >= 0.5 && rate <= 8);
    for (const [index] of visibleRates.entries()) {
      act(() => rate!.click());
      act(() => document.querySelectorAll<HTMLButtonElement>('[role="option"]')[index]!.click());
    }
    expect(props.onRate.mock.calls.map(([rate]) => rate)).toEqual(visibleRates);
    act(() => audio!.click());
    act(() => document.querySelectorAll<HTMLButtonElement>('[role="option"]')[1]!.click());
    expect(props.onAudio).toHaveBeenCalledWith('mute');
    expect(button('gallery.videoReview.removeEdit')).toBeNull();
    act(() => root.render(<ReviewTimelineTools {...props} busy />));
    expect(rate!.disabled).toBe(true);
    expect(audio!.disabled).toBe(true);
    act(() => button('gallery.videoReview.cutMode').click());
    expect(props.onToggle).toHaveBeenCalledTimes(2);
    act(() => root.render(<ReviewTimelineTools {...props} mode={null} available={false} />));
    expect(host.querySelector('select')).toBeNull();
    expect(button('gallery.videoReview.speedMode').disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('offers independent initial downloads and shows actionable processing failure', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const props = {
    available: false,
    busy: false,
    phase: 'idle' as const,
    progress: 0,
    failed: false,
    hasResult: false,
    hasEdits: false,
    onExport: vi.fn(),
    onCancel: vi.fn(),
    onDownload: vi.fn(),
  };
  const download = () =>
    host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.downloadVideo')}"]`
    )!;
  try {
    act(() => root.render(<ReviewEditActions {...props} />));
    expect(download().disabled).toBe(false);
    act(() =>
      root.render(
        <ReviewEditActions {...props} available advancedBlockers={['privacy-disabled']} />
      )
    );
    expect(host.textContent).toContain(translate('gallery.videoReview.privacyDisabled'));
    expect(download().disabled).toBe(true);
    expect(
      host.querySelector<HTMLButtonElement>(
        `[aria-label="${translate('gallery.videoReview.exportVideo')}"]`
      )?.disabled
    ).toBe(true);
    act(() => root.render(<ReviewEditActions {...props} advancedBlockers={['watermark']} />));
    expect(host.textContent).toContain(translate('gallery.videoReview.watermark'));
    act(() => root.render(<ReviewEditActions {...props} advancedBlockers={['presentation']} />));
    expect(host.textContent).toContain(translate('gallery.videoReview.presentation'));
    expect(host.textContent).not.toContain('gallery.videoReview.presentation');
    act(() =>
      root.render(
        <ReviewEditActions
          {...props}
          advancedBlockers={['camera-follow']}
          cameraConflicts={[
            { regionId: 'zoom', interval: { start: 1.5, end: 4 }, time: 2, reason: 'dynamics' },
          ]}
        />
      )
    );
    expect(host.textContent).toContain(translate('gallery.videoReview.cameraConflictDynamics'));
    expect(host.textContent).not.toContain(translate('gallery.videoReview.cameraFollowConflict'));
    act(() =>
      root.render(
        <ReviewEditActions
          {...props}
          advancedBlockers={['transition-frames']}
          transitionConflict={{ resultTime: 173.918, sourceStart: 217.5, sourceEnd: 232.87 }}
        />
      )
    );
    expect(host.textContent).toContain('2:53.918');
    expect(host.textContent).toContain('3:37.500');
    expect(host.textContent).toContain('3:52.870');
    act(() =>
      root.render(
        <ReviewEditActions
          {...props}
          advancedBlockers={['camera-follow']}
          cameraConflicts={[
            { regionId: 'zoom', interval: { start: 1.5, end: 4 }, time: 2, reason: 'dynamics' },
          ]}
        />
      )
    );
    expect(
      host.querySelector('[data-ui="gallery.videoReview.exportBlockers"]')?.textContent
    ).toContain('0:02');
    act(() =>
      root.render(
        <ReviewEditActions
          {...props}
          available
          hasEdits
          advancedBlockers={['action-audio-resource']}
        />
      )
    );
    expect(
      host.querySelector<HTMLButtonElement>(
        `[aria-label="${translate('gallery.videoReview.exportVideo')}"]`
      )?.disabled
    ).toBe(false);
    expect(download().disabled).toBe(false);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      translate('gallery.videoReview.actionAudioResource')
    );
    act(() =>
      root.render(
        <ReviewEditActions {...props} available hasEdits advancedBlockers={['font-unavailable']} />
      )
    );
    expect(download().disabled).toBe(false);
    expect(host.querySelector('[role="status"]')?.textContent).toContain(
      translate('fonts.unavailable')
    );
    act(() =>
      root.render(
        <ReviewEditActions
          {...props}
          advancedBlockers={['action-audio-resource', 'asset-missing']}
        />
      )
    );
    expect(download().disabled).toBe(true);
    act(() => root.render(<ReviewEditActions {...props} />));
    act(() => download().click());
    expect(props.onDownload).toHaveBeenCalledOnce();
    act(() => root.render(<ReviewEditActions {...props} hasEdits audioUnavailable failed />));
    expect(download().disabled).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      translate('gallery.videoReview.exportFailed')
    );
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      translate('gallery.videoReview.speedAudioUnavailable')
    );
    const failureDetail = translate('videoEditor.exportDialog.detailEnhancementDeviceLost');
    act(() => root.render(<ReviewEditActions {...props} failed failureDetail={failureDetail} />));
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(failureDetail);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('shows expanded export settings before both destination actions', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onDownload = vi.fn();
  const button = (key: Parameters<typeof translate>[0]) =>
    host.querySelector<HTMLButtonElement>(`button[aria-label="${translate(key)}"]`)!;
  try {
    act(() =>
      root.render(
        <ReviewEditActions
          available
          hasEdits={false}
          busy={false}
          phase="idle"
          progress={0}
          failed={false}
          hasResult={false}
          settings={
            <label>
              Export quality
              <input />
            </label>
          }
          onExport={vi.fn()}
          onCancel={vi.fn()}
          onDownload={onDownload}
        />
      )
    );
    const settings = host.querySelector('input')!;
    expect(settings).not.toBeNull();
    expect(
      host.querySelector(`[aria-label="${translate('gallery.videoReview.exportSettings')}"]`)
    ).toBeNull();
    for (const destination of [
      'gallery.videoReview.exportVideo',
      'gallery.videoReview.downloadVideo',
    ] as const)
      expect(
        settings.compareDocumentPosition(button(destination)) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    act(() => button('gallery.videoReview.downloadVideo').click());
    expect(onDownload).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps labelled inspector speed and audio choices editable and respects the busy state', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onRate = vi.fn();
  const onAudio = vi.fn();
  const props = { layout: 'inspector' as const, rate: 2, audio: 'speed' as const, onRate, onAudio };
  try {
    await act(async () => root.render(<ReviewSpeedOptions {...props} busy={false} />));
    const rate = () =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${translate('gallery.videoReview.speedRate')}"]`
      )!;
    const audioGroup = host.querySelector(
      `[role="group"][aria-label="${translate('gallery.videoReview.speedAudio')}"]`
    )!;
    const choices = () => [
      ...document.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
    ];
    expect(rate().textContent).toBe('2×');
    await act(async () => rate().click());
    const rateChoices = choices();
    expect(rateChoices.map((button) => button.textContent)).toEqual([
      '0.5×',
      '0.75×',
      '1.25×',
      '1.5×',
      '2×',
      '4×',
      '8×',
    ]);
    await act(async () => rateChoices[0]!.click());
    expect(onRate).toHaveBeenCalledWith(0.5);
    await act(async () => audioGroup.querySelectorAll<HTMLButtonElement>('button')[1]!.click());
    expect(onAudio).toHaveBeenCalledWith('mute');
    await act(async () => root.render(<ReviewSpeedOptions {...props} busy />));
    expect(
      [...host.querySelectorAll<HTMLButtonElement>('button')].every((button) => button.disabled)
    ).toBe(true);
    await act(async () => root.render(<ReviewSpeedOptions {...props} rate={16} busy={false} />));
    expect(rate().textContent).toBe('16×');
    await act(async () => rate().click());
    const custom = choices().find((button) => button.textContent === '16×')!;
    expect(custom.getAttribute('aria-selected')).toBe('true');
    await act(async () => custom.click());
    expect(onRate).toHaveBeenLastCalledWith(16);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('distinguishes target sizes one inspector step apart', () => {
  const profile = { version: 1, preset: 'size', settings: { frameRate: 0 } } as const;
  const first = { ...profile, targetBytes: 1024 ** 2 };
  const second = { ...profile, targetBytes: Math.round(1.01 * 1024 ** 2) };
  expect(trialDescription([first, second])).toBe('A → B · Target, MiB (1 → 1.01)');
});

it('plans and downloads the retained fragment inside the mounted export controls', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const selection = { kind: 'range' as const, start: 2, end: 4 };
  const plan = vi.fn(() => ({
    kind: 'ready' as const,
    video: 'copy' as const,
    audio: 'copy' as const,
    reasons: [],
  }));
  const downloadSelection = vi.fn();
  const exporter = {
    index: {
      duration: 6,
      boundaries: [0, 2, 4, 6],
      videoCodec: 'vp8',
      audioCodec: null,
      container: 'webm',
      rotation: 0,
    },
    phase: 'idle',
    progress: 0,
    timeEstimate: null,
    failed: false,
    failureDetail: null,
    blocked: null,
    cameraConflicts: [],
    result: null,
    completion: null,
    checkingCodecs: false,
    plan,
    dismissCompletion: vi.fn(),
    downloadSelection,
    exportMaterial: vi.fn(),
    cancel: vi.fn(),
    download: vi.fn(),
  } as unknown as Parameters<typeof ReviewInspectorActions>[0]['exporter'];
  const compare = vi.fn();
  const render = (advanced = false) =>
    root.render(
      <ReviewInspectorActions
        exporter={exporter}
        onCompare={compare}
        advanced={advanced}
        hasEdits
        busy={false}
        composerBusy={false}
        toolKey="retained-range"
        fragment={{ selection, edits: [] }}
        onExport={vi.fn()}
        onOpenResult={vi.fn()}
      />
    );
  try {
    await act(async () => render());
    expect(plan).toHaveBeenCalledWith(selection);
    expect(host.querySelector('[data-ui="common.renderServer"]')).toBeNull();
    const fragment = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) =>
        button.getAttribute('aria-label') === translate('gallery.videoReview.exportSelection')
    )!;
    expect(fragment.disabled).toBe(false);
    await act(async () => fragment.click());
    expect(downloadSelection).toHaveBeenCalledWith(selection, fragment, { start: 2, end: 4 });
    exporter.previewActive = true;
    await act(async () => render());
    expect(fragment.disabled).toBe(true);
    exporter.previewActive = false;
    exporter.phase = 'exporting';
    await act(async () => render());
    expect(fragment.disabled).toBe(true);
    const action = (name: 'pin' | 'unpin' | 'compare') =>
      host.querySelector<HTMLButtonElement>(
        `button[aria-label="${translate(`gallery.videoReview.renderProfile.${name}`)}"]`
      );
    expect(action('pin')).toBeNull();
    exporter.phase = 'idle';
    const pinned = { frameRate: 24, quality: 'MEDIUM', codec: 'vp8' } as const;
    exporter.renderSettings = pinned;
    exporter.profile = {
      preset: 'balanced',
      setPreset: vi.fn(),
      modified: true,
      reset: vi.fn(),
      targetBytes: 100000,
      setTargetBytes: vi.fn(),
      library: undefined,
      effective: exporter.renderSettings,
      budgetTooSmall: false,
    };
    await act(async () => render(true));
    action('pin')!.focus();
    act(() => action('pin')!.click());
    expect(document.activeElement).toBe(action('unpin'));
    const switchMode = (mode: 'Audio' | 'Video') => {
      const buttons = host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.exportMode"] button'
      );
      const label = translate(`gallery.videoReview.exportMode${mode}`);
      const button = [...buttons].find((item) => item.textContent === label)!;
      button.focus();
      act(() => button.click());
      expect(document.activeElement).toBe(button);
    };
    switchMode('Audio');
    expect(action('compare')).toBeNull();
    switchMode('Video');
    expect(action('compare')!.disabled).toBe(true);
    for (const [change, detail] of [
      [{ format: 'webm' }, 'Format (Auto → WebM)'],
      [{ codec: 'vp9' }, 'Codec (VP8 → VP9)'],
      [{ quality: 'HIGH' }, 'Quality (Medium → High)'],
      [{ resolution: '720P' }, 'Resolution (Scene size → 720p)'],
      [{ detailEnhancement: 'bicubic-sharpen' }, 'Sharpness (Off → Sharpen)'],
      [{ frameRate: 0 }, '24 fps → Source'],
    ] as const) {
      exporter.renderSettings = { ...pinned, ...change };
      await act(async () => render(true));
      const summary = host.querySelector('[data-ui="gallery.videoReview.compareSettings"] span');
      expect(summary?.textContent).toBe(`A → B · ${detail}`);
      expect(action('compare')!.disabled).toBe(false);
    }
    exporter.renderSettings = {
      ...pinned,
      resolution: 'SOURCE',
      detailEnhancement: 'off',
      frameRateMode: 'constant',
    };
    await act(async () => render(true));
    expect(action('compare')!.disabled).toBe(true);
    exporter.renderSettings = { frameRate: 30 };
    await act(async () => render(true));
    act(() => action('compare')!.click());
    expect(compare).toHaveBeenCalledWith(selection, action('compare'), { start: 2, end: 4 }, [
      {
        version: 1,
        preset: 'balanced',
        settings: { frameRate: 24, quality: 'MEDIUM', codec: 'vp8' },
      },
      { version: 1, preset: 'balanced', settings: { frameRate: 30 } },
    ]);
    exporter.checkingCodecs = true;
    await act(async () => render(true));
    expect(action('compare')!.disabled).toBe(true);
    expect(action('unpin')!.disabled).toBe(false);
    exporter.checkingCodecs = false;
    await act(async () => render(true));
    action('unpin')!.focus();
    act(() => action('unpin')!.click());
    expect(document.activeElement).toBe(action('pin'));
    expect(action('pin')!.disabled).toBe(false);
    expect(downloadSelection).toHaveBeenCalledOnce();
    expect(exporter.exportMaterial).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('downloads a retained export after completion is dismissed without starting another render', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const download = vi.fn();
  const start = vi.fn();
  try {
    act(() =>
      root.render(
        <ReviewEditActions
          available
          hasEdits
          busy={false}
          phase="idle"
          progress={100}
          failed={false}
          hasResult
          completion={null}
          onCancel={vi.fn()}
          onDownload={start}
          onExport={start}
          retained={{ filename: 'original.webm', download }}
        />
      )
    );
    const link = host.querySelector<HTMLButtonElement>('button[aria-label="original.webm"]');
    expect(link).not.toBeNull();
    act(() => link!.click());
    expect(download).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('keeps clip timing drafts isolated when switching inspector controls', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const exact = vi.fn(),
    draft = vi.fn(),
    hold = vi.fn();
  const step = (direction: 'increase' | 'decrease') => {
    const button = host.querySelector<HTMLButtonElement>(`[aria-label="Rate ${direction}"]`)!;
    act(() => {
      button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    act(() => {
      window.dispatchEvent(new MouseEvent('pointerup'));
    });
  };
  try {
    await act(async () =>
      root.render(
        <ReviewSpeedOptions
          rate={1}
          layout="inspector"
          audio="speed"
          busy={false}
          rateLabel="Rate"
          onRate={vi.fn()}
          onDraft={draft}
          onExactRate={exact}
          onAudio={vi.fn()}
          onNormal={vi.fn()}
        />
      )
    );
    step('increase');
    expect(exact.mock.calls[0]?.[0]).toBeGreaterThan(1);
    expect(draft).toHaveBeenLastCalledWith(null);
    step('decrease');
    expect(exact.mock.calls[1]?.[0]).toBeLessThan(1);
    await act(async () =>
      root.render(<ReviewFreezeDuration duration={3} disabled={false} onChange={hold} />)
    );
    expect(host.querySelector('input')?.value).toBe('3');
    await act(async () =>
      root.render(<ReviewFreezeDuration duration={4} disabled={false} onChange={hold} />)
    );
    expect(host.querySelector('input')?.value).toBe('4');
    expect(hold).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
