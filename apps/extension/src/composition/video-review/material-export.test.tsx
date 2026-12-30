// @vitest-environment jsdom

import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { VideoResolutionPreset } from '@sniptale/runtime-contracts/video/types/types';
import { ReviewInspectorActions } from './edit-actions';
import { ReviewInspectorPresentation } from './inspector-sections';
import { ReviewMaterialExportPanel, useMaterialExportOptions } from './material-export';
import { ReviewPlaybackPresentationClockContext } from './playback-presentation-clock';
import type { useReviewExport } from './use-export';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

function createMockExporter(
  overrides: Partial<ReturnType<typeof useReviewExport>> = {}
): ReturnType<typeof useReviewExport> {
  const index = {
    duration: 14,
    width: 1920,
    height: 1080,
    boundaries: [0, 7, 14],
    videoCodec: 'vp9' as const,
    audioCodec: 'opus' as const,
    container: 'webm' as const,
    rotation: 0 as const,
    processedVideoCodec: 'vp9' as const,
    processedAudioCodec: 'opus' as const,
  };
  return {
    index,
    hasBookends: false,
    presentationDuration: null,
    indexing: false,
    phase: 'idle',
    previewActive: false,
    progress: 0,
    timeEstimate: null,
    completion: null,
    dismissCompletion: vi.fn(),
    failed: false,
    failureDetail: null,
    blocked: null,
    cameraConflicts: [],
    checkingCodecs: false,
    sizeEstimate: null,
    setSizeEstimateVisible: vi.fn(),
    result: null,
    plan: () => ({ kind: 'ready', video: 'render', audio: 'copy', reasons: [] }),
    sourceVideoAvailable: false,
    renderSettings: { frameRate: 30, quality: 'HIGH' },
    setRenderSettings: vi.fn(),
    start: vi.fn(async () => {}),
    exportMaterial: vi.fn(async () => {}),
    materialSummary: {
      resultDuration: 14,
      mainResultDuration: 14,
      hasAudioSources: true,
      hasMainAudioSources: true,
      resolveFrameDimensions: (resolution) =>
        resolution === VideoResolutionPreset.P720
          ? { width: 1280, height: 720, supported: true }
          : { width: 1920, height: 1080, supported: true },
      resolveAnimationDimensions: (resolution) =>
        resolution === VideoResolutionPreset.P480
          ? { width: 854, height: 480, supported: true }
          : { width: 1280, height: 720, supported: true },
      resolvePlayheadResultTime: (source, result) => Math.max(0, Math.min(14, result ?? source)),
    },
    retryAssetAvailability: vi.fn(),
    downloadSelection: vi.fn(async () => {}),
    renderSelectionPreview: vi.fn(),
    cancel: vi.fn(),
    download: vi.fn(async () => {}),
    ...overrides,
  } as ReturnType<typeof useReviewExport>;
}

function TestMaterialPanel({
  active = true,
  ...props
}: Omit<ComponentProps<typeof ReviewMaterialExportPanel>, 'options' | 'active'> & {
  active?: boolean;
}) {
  const options = useMaterialExportOptions(props.exporter, !!props.fragment);
  return <ReviewMaterialExportPanel {...props} options={options} active={active} />;
}

function exportInspector(exporter: ReturnType<typeof useReviewExport>, value: 'sections' | 'all') {
  return (
    <ReviewInspectorPresentation value={value} section="export">
      <ReviewInspectorActions
        exporter={exporter}
        advanced
        hasEdits={false}
        busy={false}
        composerBusy={false}
        toolKey="export"
        onExport={vi.fn()}
        onOpenResult={undefined}
      />
    </ReviewInspectorPresentation>
  );
}

describe('ReviewInspectorActions material export modes', () => {
  it('keeps export choices across four tabs and shows one cancellable export', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const listeners = new Set<() => void>();
    let playhead = 3.25;
    const clock = {
      read: () => playhead,
      readResult: () => playhead,
      isPlaying: () => false,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const exporter = createMockExporter();
    const clickMode = (label: string) => {
      const btn = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
        (el) => el.textContent === label
      )!;
      expect(btn).toBeTruthy();
      act(() => btn.click());
    };
    const render = (fragment?: {
      selection: { kind: 'range'; start: number; end: number };
      edits: readonly [];
    }) =>
      root.render(
        <ReviewPlaybackPresentationClockContext.Provider value={clock}>
          <ReviewInspectorActions
            exporter={exporter}
            advanced
            hasEdits={false}
            busy={false}
            composerBusy={false}
            toolKey="export"
            fragment={fragment}
            onExport={vi.fn()}
            onOpenResult={undefined}
          />
        </ReviewPlaybackPresentationClockContext.Provider>
      );

    try {
      await act(async () => render());
      // Default mode is Video
      expect(host.querySelectorAll('[role="tablist"]')).toHaveLength(1);
      expect(host.querySelectorAll('[role="tab"]')).toHaveLength(4);
      expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(
        'gallery.videoReview.exportModeVideo'
      );
      expect(host.querySelector('[data-ui="gallery.videoReview.exportSettings"]')).not.toBeNull();
      expect(host.querySelector('[data-ui="gallery.videoReview.exportActions"]')).not.toBeNull();

      // Switch to Frame mode
      clickMode('gallery.videoReview.exportModeFrame');
      expect(
        host.querySelector('[data-ui="gallery.videoReview.materialExport.frame"]')
      ).not.toBeNull();
      expect(host.querySelector('[data-ui="gallery.videoReview.framePosition"]')?.textContent).toBe(
        '0:03.250'
      );
      expect(
        host.querySelector('[data-ui="gallery.videoReview.frameDimensions"]')?.textContent
      ).toBe('1920 × 1080');

      // Live playhead update
      playhead = 5.5;
      act(() => {
        for (const listener of listeners) listener();
      });
      expect(host.querySelector('[data-ui="gallery.videoReview.framePosition"]')?.textContent).toBe(
        '0:05.500'
      );

      // Click Download frame
      const frameBtn = host.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.exportFrameDownload"]'
      )!;
      act(() => frameBtn.click());
      expect(exporter.exportMaterial).toHaveBeenLastCalledWith({
        kind: 'frame',
        time: 5.5,
        resolution: VideoResolutionPreset.SOURCE,
      });

      exporter.phase = 'exporting';
      exporter.progress = 42;
      await act(async () => render());
      expect(host.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
      expect(
        host.querySelector<HTMLButtonElement>(
          'button[aria-label="gallery.videoReview.exportFrameDownload"]'
        )?.disabled
      ).toBe(true);
      expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('42');
      const cancelBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
        (el) => el.textContent === 'gallery.videoReview.cancelExport'
      )!;
      act(() => cancelBtn.click());
      expect(exporter.cancel).toHaveBeenCalledOnce();

      exporter.phase = 'publishing';
      exporter.progress = 80;
      await act(async () => render());
      expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('100');
      expect(
        [...host.querySelectorAll<HTMLButtonElement>('button')].find(
          (el) => el.textContent === 'gallery.videoReview.cancelExport'
        )
      ).toBeUndefined();

      exporter.phase = 'idle';
      await act(async () => render());

      // Switch to Audio mode (full)
      clickMode('gallery.videoReview.exportModeAudio');
      expect(
        host.querySelector('[data-ui="gallery.videoReview.materialExport.audio"]')
      ).not.toBeNull();
      const audioBtn = host.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.exportAudioDownload"]'
      )!;
      expect(audioBtn.disabled).toBe(false);
      act(() => audioBtn.click());
      expect(exporter.exportMaterial).toHaveBeenLastCalledWith({
        kind: 'audio',
        scope: 'full',
      });

      // Switch to Animation mode with a >10s selection -> blocked with explicit message
      await act(async () => render({ selection: { kind: 'range', start: 0, end: 12 }, edits: [] }));
      clickMode('gallery.videoReview.exportModeAnimation');
      const animBtn = host.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.exportAnimationDownload"]'
      )!;
      expect(animBtn.disabled).toBe(true);
      expect(host.textContent).toContain('gallery.videoReview.exportAnimationTooLong');

      // Valid <=10s selection -> switch format to WebP and fps to 20, then export
      await act(async () => render({ selection: { kind: 'range', start: 1, end: 5 }, edits: [] }));
      expect(animBtn.disabled).toBe(false);
      clickMode('gallery.videoReview.exportWebpFormat');
      expect(animBtn.getAttribute('aria-label')).toBe('gallery.videoReview.exportWebpDownload');
      clickMode('20 fps');
      act(() => animBtn.click());
      expect(exporter.exportMaterial).toHaveBeenLastCalledWith({
        kind: 'animation',
        format: 'webp',
        fps: 20,
        resolution: VideoResolutionPreset.P720,
        selection: { kind: 'range', start: 1, end: 5 },
      });

      // Switch back to Video -> video settings remain intact
      clickMode('gallery.videoReview.exportModeVideo');
      expect(host.querySelector('[data-ui="gallery.videoReview.exportSettings"]')).not.toBeNull();

      clickMode('gallery.videoReview.exportModeAnimation');
      for (const label of ['gallery.videoReview.exportWebpFormat', '20 fps']) {
        const option = host.querySelector(`button[aria-label="${label}"]`);
        expect(option?.getAttribute('aria-pressed')).toBe('true');
      }
      expect(exporter.exportMaterial).toHaveBeenCalledTimes(3);
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it.each(['sections', 'all'] as const)(
    'blocks PNG inside an excluded scene even on a pending clock update and recovers in %s',
    async (view) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      const host = document.createElement('div');
      const root = createRoot(host);
      const listeners = new Set<() => void>();
      let time = 0.5;
      const clock = {
        read: () => 2 * time,
        readResult: () => time,
        isPlaying: () => false,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
      const exporter = createMockExporter();
      exporter.materialSummary.resolvePlayheadResultTime = (source, result) => {
        const current = result ?? source;
        return current < 1 ? current : current < 1.25 ? null : current - 0.25;
      };
      try {
        await act(async () =>
          root.render(
            <ReviewPlaybackPresentationClockContext.Provider value={clock}>
              {exportInspector(exporter, view)}
            </ReviewPlaybackPresentationClockContext.Provider>
          )
        );
        const frame = [...host.querySelectorAll<HTMLElement>('[role="tab"], summary')].find(
          (item) => item.textContent?.includes('gallery.videoReview.exportModeFrame')
        )!;
        await act(async () => {
          frame.click();
          if (view === 'all') frame.closest('details')!.dispatchEvent(new Event('toggle'));
        });
        const panel = host.querySelector('[data-ui="gallery.videoReview.materialExport.frame"]')!;
        const save = panel.querySelector<HTMLButtonElement>(
          'button[aria-label="gallery.videoReview.exportFrameDownload"]'
        )!;
        const position = panel.querySelector('[data-ui="gallery.videoReview.framePosition"]')!;
        expect(save.disabled).toBe(false);
        act(() => {
          time = 1.125;
          for (const listener of listeners) listener();
          save.click();
        });
        expect(exporter.exportMaterial).not.toHaveBeenCalled();
        expect(save.disabled).toBe(true);
        expect(position.textContent).toBe('—');
        expect(panel.querySelector('[role="status"]')?.textContent).toBe(
          'gallery.videoReview.exportFrameExcluded'
        );
        act(() => save.click());
        expect(exporter.exportMaterial).not.toHaveBeenCalled();
        act(() => {
          time = 1.25;
          for (const listener of listeners) listener();
        });
        expect(save.disabled).toBe(false);
        expect(panel.querySelector('[role="status"]')).toBeNull();
        expect(position.textContent).toBe('0:01.000');
        act(() => save.click());
        expect(exporter.exportMaterial).toHaveBeenCalledExactlyOnceWith({
          kind: 'frame',
          time: 1,
          resolution: VideoResolutionPreset.SOURCE,
        });
      } finally {
        await act(async () => root.unmount());
        vi.unstubAllGlobals();
      }
    }
  );

  it('explains PNG blockers and restores focus after choosing a smaller size', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onExportMaterial = vi.fn();
    const { materialSummary } = createMockExporter();
    const renderFrame = (resultDuration: number) => {
      const exporter = createMockExporter({
        materialSummary: {
          ...materialSummary,
          resultDuration,
          resolveFrameDimensions: (resolution) =>
            resolution === VideoResolutionPreset.SOURCE
              ? { width: 7680, height: 4400, supported: false }
              : materialSummary.resolveFrameDimensions(resolution),
        },
      });
      root.render(
        <TestMaterialPanel
          kind="frame"
          exporter={exporter}
          busy={false}
          playheadTime={2}
          onExportMaterial={onExportMaterial}
        />
      );
    };
    try {
      await act(async () => renderFrame(0));
      const save = host.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.exportFrameDownload"]'
      )!;
      expect(save.disabled).toBe(true);
      expect(host.querySelector('[role="status"]')?.textContent).toBe(
        'gallery.videoReview.exportRangeEmpty'
      );
      await act(async () => renderFrame(14));
      expect(save.disabled).toBe(true);
      expect(host.querySelector('[role="status"]')?.textContent).toContain(
        'gallery.videoReview.exportBlockerCanvasSize'
      );
      const resolution = host.querySelector<HTMLButtonElement>(
        'button[aria-label="videoEditor.exportDialog.resolutionLabel"]'
      )!;
      await act(async () => resolution.click());
      const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
        (node) => node.textContent === '720p'
      )!;
      act(() => {
        option.focus();
        option.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
      });
      expect(document.activeElement).toBe(resolution);
      expect(host.querySelector('[role="status"]')).toBeNull();
      expect(
        host.querySelector('[data-ui="gallery.videoReview.frameDimensions"]')?.textContent
      ).toBe('1280 × 720');
      expect(save.disabled).toBe(false);
      expect(onExportMaterial).not.toHaveBeenCalled();
      act(() => save.click());
      expect(onExportMaterial).toHaveBeenCalledExactlyOnceWith({
        kind: 'frame',
        time: 2,
        resolution: VideoResolutionPreset.P720,
      });
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('disables audio export with a clear status message when the project has no audio sources', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const exporter = createMockExporter({
      materialSummary: {
        ...createMockExporter().materialSummary,
        hasAudioSources: false,
      },
    });
    try {
      await act(async () =>
        root.render(
          <ReviewInspectorActions
            exporter={exporter}
            advanced
            hasEdits={false}
            busy={false}
            composerBusy={false}
            toolKey="export"
            onExport={vi.fn()}
            onOpenResult={undefined}
          />
        )
      );
      const audioTab = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
        (el) => el.textContent === 'gallery.videoReview.exportModeAudio'
      )!;
      act(() => audioTab.click());
      const audioBtn = host.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.exportAudioDownload"]'
      )!;
      expect(audioBtn.disabled).toBe(true);
      expect(host.querySelector('[role="status"]')?.textContent).toBe(
        'gallery.videoReview.exportAudioNoSources'
      );
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('paints the frame thumbnail from preview canvas, ready video, and native video and cleans up', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const clearRect = vi.fn();
    const drawImage = vi.fn();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ clearRect, drawImage } as unknown as CanvasRenderingContext2D);

    const dialog = document.createElement('div');
    dialog.setAttribute('data-ui', 'gallery.videoReview.dialog');
    const stage = document.createElement('div');
    stage.setAttribute('data-ui', 'gallery.videoReview.stage');
    const nativeVideo = document.createElement('video');
    Object.defineProperty(nativeVideo, 'videoWidth', { configurable: true, value: 1920 });
    Object.defineProperty(nativeVideo, 'videoHeight', { configurable: true, value: 1080 });
    const manualPreview = document.createElement('div');
    manualPreview.setAttribute('data-ui', 'gallery.videoReview.manualPreview');
    const frontCanvas = document.createElement('canvas');
    frontCanvas.setAttribute('data-preview-front', 'true');
    frontCanvas.width = 1280;
    frontCanvas.height = 720;
    manualPreview.appendChild(frontCanvas);
    stage.append(nativeVideo, manualPreview);
    const host = document.createElement('div');
    dialog.append(stage, host);
    document.body.appendChild(dialog);

    const root = createRoot(host);
    const exporter = createMockExporter();
    let unmounted = false;
    try {
      await act(async () =>
        root.render(
          <TestMaterialPanel
            kind="frame"
            exporter={exporter}
            busy={false}
            playheadTime={4.25}
            onExportMaterial={vi.fn()}
          />
        )
      );

      expect(host.querySelector('[data-ui="gallery.videoReview.framePosition"]')?.textContent).toBe(
        '0:04.250'
      );
      expect(clearRect).toHaveBeenCalledWith(0, 0, 192, 108);
      expect(drawImage).toHaveBeenLastCalledWith(frontCanvas, 0, 0, 192, 108);

      // Ready video inside manualPreview takes precedence when opacity === '1'
      const readyVideo = document.createElement('video');
      readyVideo.style.opacity = '1';
      Object.defineProperty(readyVideo, 'videoWidth', { configurable: true, value: 640 });
      Object.defineProperty(readyVideo, 'videoHeight', { configurable: true, value: 480 });
      await act(async () => {
        manualPreview.appendChild(readyVideo);
        await Promise.resolve();
      });
      expect(drawImage).toHaveBeenLastCalledWith(readyVideo, 24, 0, 144, 108);

      // When manualPreview is hidden, falls back to native video on timeupdate
      manualPreview.style.display = 'none';
      act(() => {
        stage.dispatchEvent(new Event('timeupdate', { bubbles: true }));
      });
      expect(drawImage).toHaveBeenLastCalledWith(nativeVideo, 0, 0, 192, 108);

      // Zero-dimension video clears thumbnail without drawing
      drawImage.mockClear();
      Object.defineProperty(nativeVideo, 'videoWidth', { configurable: true, value: 0 });
      act(() => {
        stage.dispatchEvent(new Event('seeked', { bubbles: true }));
      });
      expect(drawImage).not.toHaveBeenCalled();

      // Unmount removes stage listeners and disconnects observer
      await act(async () => root.unmount());
      unmounted = true;
      clearRect.mockClear();
      stage.dispatchEvent(new Event('seeked', { bubbles: true }));
      expect(clearRect).not.toHaveBeenCalled();
    } finally {
      if (!unmounted) await act(async () => root.unmount());
      getContextSpy.mockRestore();
      dialog.remove();
      vi.unstubAllGlobals();
    }
  });

  it('commits custom animation range edits and clamps when duration shrinks or becomes empty', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onExportMaterial = vi.fn();
    const renderPanel = (mainResultDuration: number) =>
      root.render(
        <TestMaterialPanel
          kind="animation"
          exporter={createMockExporter({
            materialSummary: {
              ...createMockExporter().materialSummary,
              resultDuration: mainResultDuration,
              mainResultDuration,
            },
          })}
          busy={false}
          onExportMaterial={onExportMaterial}
        />
      );
    const editInput = (input: HTMLInputElement, value: string, key = 'Enter') => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      act(() => {
        input.focus();
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      act(() => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    };

    try {
      await act(async () => renderPanel(14));
      const startInput = host.querySelector<HTMLInputElement>(
        'input[aria-label="gallery.videoReview.exportRangeStart"]'
      )!;
      const endInput = host.querySelector<HTMLInputElement>(
        'input[aria-label="gallery.videoReview.exportRangeEnd"]'
      )!;
      expect(startInput).not.toBeNull();
      expect(endInput).not.toBeNull();

      // Committing start >= current end (5) advances end to start + 1
      editInput(startInput, '6');
      expect(document.activeElement).toBe(endInput);
      expect(endInput.value).toBe('7');
      editInput(endInput, '6');
      const animBtn = host.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.exportAnimationDownload"]'
      )!;
      expect(animBtn.disabled).toBe(true);
      expect(host.querySelector('[role="status"]')?.textContent).toBe(
        'gallery.videoReview.presentationTrimInvalid'
      );
      editInput(endInput, '9');
      expect(host.querySelector('[role="status"]')).toBeNull();
      editInput(endInput, '12', 'Escape');
      expect(document.activeElement).toBe(endInput);
      expect(endInput.value).toBe('9');

      for (const label of ['gallery.videoReview.exportWebpFormat', 'GIF']) {
        const format = host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
        act(() => {
          format.focus();
          format.click();
        });
        expect(document.activeElement).toBe(format);
        expect(format.getAttribute('aria-pressed')).toBe('true');
        expect(startInput.value).toBe('6');
        expect(endInput.value).toBe('9');
      }
      expect(onExportMaterial).not.toHaveBeenCalled();
      expect(animBtn.disabled).toBe(false);
      act(() => animBtn.click());
      expect(onExportMaterial).toHaveBeenLastCalledWith({
        kind: 'animation',
        format: 'gif',
        fps: 15,
        resolution: VideoResolutionPreset.P720,
        resultRange: { start: 6, end: 9 },
      });

      await act(async () => renderPanel(8));
      expect(endInput.value).toBe('8');
      expect(startInput.value).toBe('6');
      expect(animBtn.disabled).toBe(false);
      // Shrinking duration below customEnd clamps both bounds
      await act(async () => renderPanel(3));
      expect(animBtn.disabled).toBe(false);
      act(() => animBtn.click());
      expect(onExportMaterial).toHaveBeenLastCalledWith({
        kind: 'animation',
        format: 'gif',
        fps: 15,
        resolution: VideoResolutionPreset.P720,
        resultRange: { start: 2.9, end: 3 },
      });

      // Zero duration resets custom bounds and shows empty-range status
      await act(async () => renderPanel(0));
      expect(animBtn.disabled).toBe(true);
      expect(host.querySelector('[role="status"]')?.textContent).toBe(
        'gallery.videoReview.exportRangeEmpty'
      );
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  });

  it('tracks audio fragment scope, empty selection after cuts, and resets to full without fragment', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const onExportMaterial = vi.fn();
    const exporter = createMockExporter();
    const renderAudio = (fragment?: {
      selection: { kind: 'range'; start: number; end: number };
      edits: readonly {
        id: string;
        kind: 'cut';
        start: number;
        end: number;
        requestedStart: number;
        requestedEnd: number;
      }[];
    }) =>
      root.render(
        <TestMaterialPanel
          kind="audio"
          mix={<span data-ui="test-mix" />}
          exporter={exporter}
          busy={false}
          fragment={fragment}
          onExportMaterial={onExportMaterial}
        />
      );

    try {
      await act(async () =>
        renderAudio({ selection: { kind: 'range', start: 2, end: 6 }, edits: [] })
      );
      expect(host.querySelectorAll('[data-ui="test-mix"]')).toHaveLength(1);
      const audioBtn = host.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.exportAudioDownload"]'
      )!;
      expect(audioBtn.disabled).toBe(false);
      Object.assign(exporter.materialSummary, { hasMainAudioSources: false });
      await act(async () =>
        renderAudio({ selection: { kind: 'range', start: 2, end: 6 }, edits: [] })
      );
      expect(audioBtn.disabled).toBe(true);
      Object.assign(exporter.materialSummary, { hasMainAudioSources: true });
      await act(async () =>
        renderAudio({ selection: { kind: 'range', start: 2, end: 6 }, edits: [] })
      );
      act(() => audioBtn.click());
      expect(onExportMaterial).toHaveBeenLastCalledWith({
        kind: 'audio',
        scope: 'selection',
        selection: { kind: 'range', start: 2, end: 6 },
      });

      // Selection fully removed by cut disables export with empty-range status
      await act(async () =>
        renderAudio({
          selection: { kind: 'range', start: 2, end: 6 },
          edits: [{ id: 'c1', kind: 'cut', start: 2, end: 6, requestedStart: 2, requestedEnd: 6 }],
        })
      );
      expect(audioBtn.disabled).toBe(true);
      expect(host.querySelector('[role="status"]')?.textContent).toBe(
        'gallery.videoReview.exportRangeEmpty'
      );

      // Clearing fragment resets audio scope back to full
      await act(async () => renderAudio(undefined));
      const selection = host.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.exportAudioScopeSelection"]'
      )!;
      expect(selection.disabled).toBe(true);
      expect(selection.title).toBe('gallery.videoReview.exportRangeRequired');
      expect(audioBtn.disabled).toBe(false);
      act(() => audioBtn.click());
      expect(onExportMaterial).toHaveBeenLastCalledWith({
        kind: 'audio',
        scope: 'full',
      });
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('keeps the previous file available outside all tabs after another export fails', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const retained = { filename: 'clip-frame.png', download: vi.fn() };
    const exporter = createMockExporter();
    const render = (value: 'sections' | 'all' = 'sections') =>
      root.render(exportInspector(exporter, value));
    const mode = () => host.querySelector('[data-ui="gallery.videoReview.exportMode"]')!;
    const press = (key: string) => {
      const button = host.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.' + key + '"]'
      )!;
      expect(button.disabled).toBe(false);
      act(() => button.click());
    };
    const file = () => {
      const buttons = host.querySelectorAll<HTMLButtonElement>(
        'button[aria-label="clip-frame.png"]'
      );
      expect(buttons).toHaveLength(1);
      expect(mode().contains(buttons[0]!)).toBe(false);
      expect(buttons[0]!.textContent).toContain('gallery.videoReview.lastSuccessfulExport');
      expect(buttons[0]!.textContent).toContain('clip-frame.png');
      return buttons[0]!;
    };
    try {
      await act(async () => render());
      press('exportModeFrame');
      press('exportFrameDownload');
      exporter.blocked = ['asset-missing'];
      await act(async () => render());
      const blockers = '[data-ui="gallery.videoReview.exportBlockers"]';
      expect(mode().querySelector(blockers)).not.toBeNull();
      await act(async () => render('all'));
      const checkFrameReason = () => {
        expect(host.querySelectorAll(blockers)).toHaveLength(1);
        const reason = host.querySelector(blockers)!;
        expect(reason.textContent).toContain('gallery.videoReview.exportModeFrame');
        expect(mode().contains(reason)).toBe(false);
      };
      checkFrameReason();
      const frame = Array.from(mode().querySelectorAll('summary')).find((item) =>
        item.textContent?.includes('gallery.videoReview.exportModeFrame')
      )!;
      act(() => frame.click());
      checkFrameReason();
      act(() => frame.click());
      checkFrameReason();
      await act(async () => render('sections'));
      press('exportModeVideo');
      expect(mode().querySelector(blockers)).toBeNull();
      press('exportModeAudio');
      expect(mode().querySelector(blockers)).toBeNull();
      press('exportModeFrame');
      expect(mode().querySelector(blockers)).not.toBeNull();
      press('exportFrameDownload');
      exporter.blocked = null;
      exporter.retained = retained;
      exporter.completion = { destination: 'download', mediaId: null };
      await act(async () => render());
      expect(mode().textContent).toContain('gallery.videoReview.exportCompleted');
      press('exportModeAudio');
      expect(mode().textContent).not.toContain('gallery.videoReview.exportCompleted');
      act(() => file().click());
      expect(retained.download).toHaveBeenCalledOnce();
      expect(exporter.exportMaterial).toHaveBeenCalledTimes(2);

      press('exportAudioDownload');
      exporter.completion = null;
      exporter.failed = true;
      exporter.failureDetail = 'gallery.videoReview.exportAudioNoSources';
      await act(async () => render());
      expect(mode().querySelector('[role="alert"]')?.textContent).toBe(exporter.failureDetail);
      press('exportModeFrame');
      expect(host.querySelector('[role="alert"]')).toBeNull();
      press('exportModeVideo');
      expect(host.querySelector('[role="alert"]')).toBeNull();
      press('exportModeAudio');
      expect(mode().querySelector('[role="alert"]')?.textContent).toBe(exporter.failureDetail);
      file();
      await act(async () => render('all'));
      expect(mode().querySelector('[role="tab"]')).toBeNull();
      const alerts = host.querySelectorAll('[role="alert"]');
      expect(alerts).toHaveLength(1);
      expect(alerts[0]?.textContent).toContain(exporter.failureDetail);
      expect(mode().contains(alerts[0]!)).toBe(false);
      act(() => file().click());
      expect(retained.download).toHaveBeenCalledTimes(2);
      expect(exporter.exportMaterial).toHaveBeenCalledTimes(3);

      // Reconnecting may restore a failed job and the previous file together.
      await act(async () => root.render(null));
      await act(async () => render());
      const alert = host.querySelector('[role="alert"]')!;
      expect(alert.textContent).toContain('gallery.videoReview.lastExportAttempt');
      expect(alert.textContent).toContain(exporter.failureDetail);
      expect(mode().contains(alert)).toBe(false);
      press('exportModeAudio');
      expect(mode().querySelector('[role="alert"]')).toBeNull();
      file();
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });

  it('limits failure alerts, blockers and completion to the attempted output', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const onExportMaterial = vi.fn();
    const retainedDownload = vi.fn();
    const renderBlockers = vi.fn((blockers: readonly string[] | null | undefined) =>
      blockers?.length ? <div data-ui="test-blockers">{blockers.join(',')}</div> : null
    );
    const renderPanel = (overrides: Partial<ReturnType<typeof useReviewExport>>, active = true) =>
      root.render(
        <TestMaterialPanel
          kind="frame"
          active={active}
          exporter={createMockExporter(overrides)}
          busy={false}
          playheadTime={2}
          onExportMaterial={onExportMaterial}
          renderBlockers={renderBlockers}
        />
      );

    try {
      const failure: Partial<ReturnType<typeof useReviewExport>> = {
        phase: 'idle',
        failed: true,
        failureDetail: 'gallery.videoReview.exportMaterialEncodingFailed',
        blocked: ['asset-missing'],
      };
      await act(async () => renderPanel(failure, false));
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(host.querySelector('[data-ui="test-blockers"]')).toBeNull();
      await act(async () => renderPanel(failure));
      expect(host.querySelector('[role="alert"]')?.textContent).toBe(
        'gallery.videoReview.exportMaterialEncodingFailed'
      );
      expect(host.querySelector('[data-ui="test-blockers"]')?.textContent).toBe('asset-missing');

      // Fallback failure alert when failureDetail is null, followed by retry
      await act(async () => renderPanel({ phase: 'idle', failed: true, failureDetail: null }));
      expect(host.querySelector('[role="alert"]')?.textContent).toBe(
        'gallery.videoReview.exportFailed'
      );
      const frameBtn = host.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.exportFrameDownload"]'
      )!;
      act(() => frameBtn.click());
      expect(onExportMaterial).toHaveBeenCalledWith({
        kind: 'frame',
        time: 2,
        resolution: VideoResolutionPreset.SOURCE,
      });

      const completed: Partial<ReturnType<typeof useReviewExport>> = {
        phase: 'idle',
        failed: false,
        completion: { destination: 'download', mediaId: null },
        retained: { filename: 'clip-frame.png', download: retainedDownload },
      };
      await act(async () => renderPanel(completed, false));
      expect(host.querySelector('[role="status"]')).toBeNull();
      expect(host.textContent).not.toContain('clip-frame.png');
      await act(async () => renderPanel(completed));
      expect(host.querySelector('[role="status"]')?.textContent).toContain(
        'gallery.videoReview.exportCompleted'
      );
      expect(host.textContent).not.toContain('clip-frame.png');
      expect(retainedDownload).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});
