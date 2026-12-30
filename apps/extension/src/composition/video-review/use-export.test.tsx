// @vitest-environment jsdom
import { ReviewInspectorPresentation } from './inspector-sections';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import { trackClock } from '../../features/video/review/montage/clock';
import { includedDocument } from '../../features/video/review/montage/scene-edit';
import { createSequence } from '../../features/video/review/montage/clips';
import { editSequence } from '../../features/video/review/montage/commands';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import {
  createReviewSequenceMedia,
  type ReviewSequenceOriginal,
} from '../../workflows/video-review/sequence-media';
import { VideoReviewLoadError } from '../../workflows/video-review/source';
import { ReviewSequenceContext } from './use-sequence';
import * as telemetryProjection from '../../features/video/review/telemetry';
import { translate } from '../../platform/i18n';
import { QuickEditExportUnavailable } from '../../workflows/video-review/export-lifecycle';
import { reviewPeakSignal } from '../../workflows/video-review/mix-cache';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { ReviewRenderOptions } from './render-options';
import { ReviewMaterialExportPanel, useMaterialExportOptions } from './material-export';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { VideoResolutionPreset } from '@sniptale/runtime-contracts/video/types/types';
import type { LoadedReview } from './use-session';
import type { ExportStatus, VideoClient } from './export-contract';
import { enhancementFailureDetail, prepareReviewExporter, useReviewExport } from './use-export';
import {
  installDiagnosticLogObserver,
  type DiagnosticLogEvent,
} from '@sniptale/platform/observability/logger';
const mocks = vi.hoisted(() => ({
  index: vi.fn(),
  export: vi.fn(),
  exportMaterial: vi.fn(),
  download: vi.fn(),
}));
vi.mock('../../workflows/video-review/media-index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/media-index')>()),
  inspectReviewMedia: mocks.index,
  supportedReviewVideoCodecs: vi.fn(async (format: string) =>
    format === 'mp4' ? ['avc'] : ['vp9', 'vp8']
  ),
}));
vi.mock('../../workflows/video-review/export-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/export-lifecycle')>()),
  exportReviewedVideo: mocks.export,
}));
vi.mock('../../workflows/video-review/material-export', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/material-export')>()),
  exportReviewedMaterial: mocks.exportMaterial,
}));
vi.mock('../../platform/media-utils/blob-download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/media-utils/blob-download')>()),
  downloadGalleryBlob: mocks.download,
}));
function setup(
  apply?: (advanced: ReturnType<typeof createQuickEditAdvancedState>) => void,
  showOptions = false,
  index: { duration: number; boundaries: number[]; frameRate?: number } = {
    duration: 6,
    boundaries: [0, 2, 4, 6],
  }
) {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const source = {
    duration: index.duration,
    width: 160,
    height: 90,
    mimeType: 'video/webm',
    size: 5,
  };
  const snapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'original',
      formatVersion: 1 as const,
      source,
      revision: 1,
      cursor: 0,
      history: [],
      advanced: createQuickEditAdvancedState(),
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  apply?.(snapshot.workspace.advanced);
  const resource: LoadedReview = {
    source,
    snapshot,
    file: new File(['video'], 'clip.webm'),
    filename: 'clip.webm',
    telemetry: null,
    url: 'blob:original',
    session: createVideoReviewSession(snapshot),
  };
  mocks.index.mockResolvedValue({
    ...index,
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
    processedVideoCodec: 'vp9',
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  let hook!: ReturnType<typeof useReviewExport>;
  function Harness() {
    hook = useReviewExport(resource);
    return showOptions ? <ReviewRenderOptions exporter={hook} busy={false} /> : null;
  }
  return {
    host,
    root,
    Harness,
    resource,
    get hook() {
      return hook;
    },
    async cleanup() {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}
it('keeps the actual UI default source profile and restores it after an explicit quality choice', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  }, true);
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    expect(fixture.hook.renderSettings).toEqual({ frameRate: 0 });
    expect(fixture.hook.sourceVideoAvailable).toBe(true);
    expect(fixture.hook.plan()).toMatchObject({ kind: 'ready', video: 'copy' });
    const quality = fixture.host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.exportQuality')}"]`
    )!;
    expect(quality.textContent).toContain(translate('gallery.videoReview.exportSourceVideo'));
    await act(async () => fixture.hook.setRenderSettings({ frameRate: 0, quality: 'HIGH' }));
    expect(fixture.hook.plan()).toMatchObject({ kind: 'ready', video: 'render' });
    expect(fixture.hook.sourceVideoAvailable).toBe(true);
    await act(async () => quality.click());
    const source = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
      (button) => button.textContent === translate('gallery.videoReview.exportSourceVideo')
    )!;
    expect(source.disabled).toBe(false);
    await act(async () => source.click());
    expect(fixture.hook.renderSettings).toEqual({ frameRate: 0 });
    expect(fixture.hook.plan()).toMatchObject({ kind: 'ready', video: 'copy' });
  } finally {
    await fixture.cleanup();
  }
});

it('serializes the export button, honors cancellation, and leaves no false success', async () => {
  const fixture = setup();
  let reject!: (error: Error) => void;
  mocks.export.mockImplementation(
    () =>
      new Promise((_, failure) => {
        reject = failure;
      })
  );
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    let pending!: Promise<void>;
    await act(async () => {
      pending = fixture.hook.start();
      await Promise.resolve();
    });
    await act(async () => fixture.hook.start());
    expect(mocks.export).toHaveBeenCalledOnce();
    act(() => fixture.hook.cancel());
    expect(mocks.export.mock.calls[0]![0].signal.aborted).toBe(true);
    await act(async () => {
      reject(new DOMException('aborted', 'AbortError'));
      await pending;
    });
    expect(fixture.hook.failed).toBe(false);
    expect(fixture.hook.result).toBeNull();
    expect(fixture.hook.completion).toBeNull();
    expect(fixture.hook.phase).toBe('idle');
  } finally {
    await fixture.cleanup();
  }
});
it('does not cancel publication and reuses the completed copy for repeated download', async () => {
  const fixture = setup();
  let resolve!: (value: unknown) => void;
  mocks.export.mockImplementation(
    () =>
      new Promise((success) => {
        resolve = success;
      })
  );
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    let pending!: Promise<void>;
    await act(async () => {
      pending = fixture.hook.start();
      await Promise.resolve();
    });
    act(() => mocks.export.mock.calls[0]![0].onPublishing());
    act(() => fixture.hook.cancel());
    expect(mocks.export.mock.calls[0]![0].signal.aborted).toBe(false);
    const file = new File(['copy'], 'copy.webm');
    await act(async () => {
      resolve({ file, receipt: { filename: 'copy.webm' } });
      await pending;
    });
    fixture.hook.download();
    fixture.hook.download();
    expect(mocks.download).toHaveBeenCalledTimes(2);
    expect(mocks.export).toHaveBeenCalledOnce();
  } finally {
    await fixture.cleanup();
  }
});

it('downloads a selection without replacing the full-result report receipt', async () => {
  const fixture = setup();
  const full = {
    file: new File(['full'], 'full.webm'),
    receipt: { filename: 'full.webm', mediaId: 'recording:copy' },
  };
  const fragment = {
    file: new File(['part'], 'part.webm'),
    receipt: { filename: 'part.webm', mediaId: null },
    release: vi.fn(),
  };
  mocks.export.mockResolvedValueOnce(full).mockResolvedValueOnce(fragment);
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    const cache = fixture.hook.mixCache;
    await act(async () => fixture.hook.start());
    expect(mocks.export.mock.calls.at(-1)?.[0].mixCache).toBe(cache);
    const selection = { kind: 'range' as const, start: 2, end: 4 };
    await act(async () => fixture.hook.downloadSelection(selection));
    expect(mocks.export).toHaveBeenLastCalledWith(
      expect.objectContaining({ destination: 'download', selection, mixCache: cache })
    );
    expect(mocks.download).toHaveBeenCalledWith(
      fragment.file,
      'part.webm',
      fragment.release,
      expect.any(Function),
      expect.any(Function)
    );
    expect(fixture.hook.result).toBe(full);
    expect(fixture.hook.completion).toEqual({ destination: 'download', mediaId: null });
    expect(fixture.hook.phase).toBe('idle');
    act(() => mocks.download.mock.lastCall![4]('interrupted'));
    expect(fixture.hook.completion).toBeNull();
    expect(fixture.hook.failed).toBe(true);
    expect(fixture.hook.result).toBe(full);
  } finally {
    await fixture.cleanup();
  }
});

it('downloads the rendered result when only visual effects are applied', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
    advanced.ui.tracks.zoom = true;
    advanced.zoom.enabled = true;
    advanced.zoom.regions = [createQuickEditZoomRegion({ id: 'visual', at: 0, endMax: 4 })];
  });
  mocks.export.mockResolvedValue({
    file: new File(['copy'], 'copy.webm'),
    receipt: { filename: 'copy.webm' },
  });
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    await act(async () => fixture.hook.download());
    expect(mocks.export).toHaveBeenCalledOnce();
    expect(mocks.export.mock.calls[0]![0].destination).toBe('download');
    expect(mocks.download).toHaveBeenCalledWith(
      expect.anything(),
      'copy.webm',
      undefined,
      expect.any(Function),
      expect.any(Function)
    );
    const result = fixture.hook.result;
    expect(result?.receipt.filename).toBe('copy.webm');
    act(() => mocks.download.mock.lastCall![4]('interrupted'));
    expect(fixture.hook.failed).toBe(true);
    expect(fixture.hook.completion).toBeNull();
    expect(fixture.hook.result).toBe(result);
  } finally {
    await fixture.cleanup();
  }
});

it.each([true, false])(
  'uses the audio writer for a peak-only download when its signal is current (%s)',
  async (current) => {
    const fixture = setup((advanced) => {
      advanced.ui.mode = 'advanced';
      const document = {
        advancedContent: advanced,
        edits: [],
        annotations: [],
        canvasComments: [],
      };
      advanced.audio.peakReduction = {
        signal: current ? reviewPeakSignal(document, advanced.ui) : 'f'.repeat(64),
        count: 1,
        dips: [{ start: 48_000, end: 48_480, db: 6 }],
      };
    });
    mocks.index.mockResolvedValue({
      duration: 6,
      boundaries: [0, 2, 4, 6],
      videoCodec: 'vp8',
      audioCodec: 'opus',
      container: 'webm',
      rotation: 0,
      processedAudioCodec: current ? 'opus' : null,
    });
    const file = new File(['processed'], 'processed.webm');
    mocks.export.mockResolvedValue({ file, receipt: { filename: file.name } });
    try {
      await act(async () => fixture.root.render(<fixture.Harness />));
      expect(fixture.hook.plan()).toMatchObject({
        kind: 'ready',
        video: 'copy',
        audio: current ? 'process' : 'copy',
      });
      expect(fixture.hook.plan({ kind: 'range', start: 2, end: 4 })).toMatchObject({
        video: 'copy',
        audio: 'copy',
      });
      await act(async () => fixture.hook.download());
      expect(mocks.export).toHaveBeenCalledTimes(current ? 1 : 0);
      expect(mocks.download.mock.calls[0]?.[0]).toBe(current ? file : fixture.resource.file);
    } finally {
      await fixture.cleanup();
    }
  }
);

it('passes the selected render options through the real export hook', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
    advanced.background = {
      enabled: true,
      type: 'solid',
      color: '#112233ff',
      layout: { padding: 8, cornerRadius: 4 },
    };
  }, true);
  try {
    await act(async () =>
      fixture.root.render(
        <ReviewInspectorPresentation value="all">
          <fixture.Harness />
        </ReviewInspectorPresentation>
      )
    );
    await act(async () =>
      fixture.host
        .querySelector<HTMLElement>('[data-ui="gallery.videoReview.profileDetails"] summary')!
        .click()
    );
    const selects = fixture.host.querySelectorAll<HTMLButtonElement>('[aria-haspopup="listbox"]');
    expect(selects).toHaveLength(7);
    expect(selects[0]?.getAttribute('aria-label')).toBe(
      translate('gallery.videoReview.renderProfile.label')
    );
    for (const [label, option] of [
      [translate('gallery.videoReview.exportCodec'), 'VP9'],
      [translate('gallery.videoReview.exportFrameRate'), '24'],
      [
        translate('gallery.videoReview.exportQuality'),
        translate('videoEditor.exportDialog.qualityMedium'),
      ],
    ]) {
      const trigger = Array.from(selects).find(
        (node) => node.getAttribute('aria-label') === label
      )!;
      await act(async () => trigger.click());
      const choice = Array.from(
        document.querySelectorAll<HTMLButtonElement>('[role="option"]')
      ).find((node) => node.textContent?.trim() === option)!;
      await act(async () => choice.click());
    }
    await act(async () => fixture.hook.start());
    expect(mocks.export.mock.calls[0]![0].renderSettings).toEqual({
      codec: 'vp9',
      frameRate: 24,
      frameRateMode: 'constant',
      quality: 'MEDIUM',
    });
  } finally {
    await fixture.cleanup();
  }
});
it('flushes pending edits before the download entry point', async () => {
  const fixture = setup();
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    const order: string[] = [];
    mocks.download.mockImplementation(() => {
      order.push('download');
    });
    const exporter = prepareReviewExporter(
      fixture.hook,
      async (action) => {
        await action();
      },
      async () => {
        order.push('flush');
      },
      () => {
        order.push('pause');
      }
    );
    await act(async () => exporter.download());
    expect(order).toEqual(['pause', 'flush', 'download']);
  } finally {
    await fixture.cleanup();
  }
});

it('allows recovery from unavailable export settings after the profile changes', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  });
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    await act(async () =>
      fixture.hook.setRenderSettings({
        quality: 'HIGH',
        frameRate: 30,
        format: 'webm',
        codec: 'avc',
      })
    );
    await act(async () => fixture.hook.start());
    expect(fixture.hook.blocked).toEqual(['video-encoder']);
    await act(async () =>
      fixture.hook.setRenderSettings({
        quality: 'HIGH',
        frameRate: 30,
        format: 'webm',
        codec: 'vp9',
      })
    );
    expect(fixture.hook.blocked).toBeNull();
    expect(fixture.hook.plan()).toMatchObject({ kind: 'ready', video: 'render' });
  } finally {
    await fixture.cleanup();
  }
});

it('retains the exact late transition location and clears it after a settings change', async () => {
  const fixture = setup();
  const location = { resultTime: 173.918, sourceStart: 217.5, sourceEnd: 232.87 };
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    mocks.export.mockRejectedValueOnce(
      new QuickEditExportUnavailable(['transition-frames'], [], [], location)
    );
    await act(async () => fixture.hook.start());
    expect(fixture.hook.blocked).toEqual(['transition-frames']);
    expect(fixture.hook.transitionConflict).toEqual(location);
    await act(async () => fixture.hook.setRenderSettings({ frameRate: 30, quality: 'HIGH' }));
    expect(fixture.hook.transitionConflict).toBeUndefined();
  } finally {
    await fixture.cleanup();
  }
});

it('retains camera conflict location and permits retry after settings change', async () => {
  const fixture = setup();
  const conflicts = [
    { regionId: 'zoom', interval: { start: 1.5, end: 4 }, time: 2, reason: 'dynamics' as const },
  ];
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    mocks.export.mockRejectedValueOnce(
      new QuickEditExportUnavailable(['camera-follow'], [], conflicts)
    );
    await act(async () => fixture.hook.start());
    expect(fixture.hook.cameraConflicts).toEqual(conflicts);
    expect(fixture.hook.blocked).toEqual(['camera-follow']);
    await act(async () => fixture.hook.setRenderSettings({ frameRate: 30, quality: 'HIGH' }));
    expect(fixture.hook.cameraConflicts).toEqual([]);
    mocks.export.mockResolvedValueOnce({
      file: new File(['copy'], 'copy.webm'),
      receipt: { filename: 'copy.webm', mediaId: 'copy' },
    });
    await act(async () => fixture.hook.start());
    expect(fixture.hook.completion).not.toBeNull();
    expect(fixture.hook.blocked).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

it.each([false, true])(
  'clears recovered asset failure while preserving other blockers (%s)',
  async (encoderFailure) => {
    const fixture = setup();
    try {
      await act(async () => fixture.root.render(<fixture.Harness />));
      mocks.export.mockRejectedValueOnce(
        new QuickEditExportUnavailable(
          encoderFailure ? ['asset-missing', 'video-encoder'] : ['asset-missing']
        )
      );
      await act(async () => fixture.hook.start());
      expect(fixture.hook.blocked).toContain('asset-missing');
      await act(async () => fixture.hook.retryAssetAvailability());
      expect(fixture.hook.blocked).toEqual(encoderFailure ? ['video-encoder'] : null);
    } finally {
      await fixture.cleanup();
    }
  }
);

it('keeps export failure visible when pending edits were flushed after the last render', async () => {
  const fixture = setup();
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    const start = fixture.hook.start;
    const state = fixture.resource.session.getSnapshot();
    const snapshot = {
      ...state.snapshot,
      workspace: { ...state.snapshot.workspace, revision: state.snapshot.workspace.revision + 1 },
    };
    vi.spyOn(fixture.resource.session, 'getSnapshot').mockReturnValue({ ...state, snapshot });
    mocks.export.mockRejectedValueOnce(new QuickEditExportUnavailable(['asset-missing']));
    await act(async () => start());
    expect(fixture.hook.blocked).toEqual(['asset-missing']);
  } finally {
    await fixture.cleanup();
  }
});

it.each(['gallery', 'fragment'] as const)(
  'pauses before awaiting pending content for %s export',
  async (entry) => {
    const fixture = setup();
    const order: string[] = [];
    let release!: () => void;
    const flushing = new Promise<void>((resolve) => {
      release = resolve;
    });
    mocks.export.mockImplementation(async () => {
      order.push('export');
      return { file: new File(['copy'], 'copy.webm'), receipt: { filename: 'copy.webm' } };
    });
    try {
      await act(async () => fixture.root.render(<fixture.Harness />));
      const exporter = prepareReviewExporter(
        fixture.hook,
        async (action) => action(),
        async () => {
          order.push('flush');
          await flushing;
        },
        () => {
          order.push('pause');
        }
      );
      let operation!: Promise<void>;
      await act(async () => {
        operation =
          entry === 'gallery'
            ? exporter.start()
            : exporter.downloadSelection({ kind: 'range', start: 2, end: 4 });
        await Promise.resolve();
      });
      expect(order).toEqual(['pause', 'flush']);
      expect(mocks.export).not.toHaveBeenCalled();
      await act(async () => {
        release();
        await operation;
      });
      expect(order).toEqual(['pause', 'flush', 'export']);
      expect(fixture.hook.phase).toBe('idle');
    } finally {
      release();
      await fixture.cleanup();
    }
  }
);

it('binds time estimates to the current attempt and clears them on cancel and publication', async () => {
  const fixture = setup();
  let reject!: (error: Error) => void;
  mocks.export.mockImplementation(
    () =>
      new Promise((_, failure) => {
        reject = failure;
      })
  );
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    let pending!: Promise<void>;
    await act(async () => {
      pending = fixture.hook.start();
      await Promise.resolve();
    });
    const first = mocks.export.mock.calls[0]![0];
    act(() => first.onTimeEstimate({ remainingMs: 12_000 }));
    expect(fixture.hook.timeEstimate).toEqual({ remainingMs: 12_000 });
    act(() => fixture.hook.cancel());
    act(() => first.onTimeEstimate({ remainingMs: 99_000 }));
    expect(fixture.hook.timeEstimate).toBeNull();
    await act(async () => {
      reject(new DOMException('aborted', 'AbortError'));
      await pending;
    });
    await act(async () => {
      pending = fixture.hook.start();
      await Promise.resolve();
    });
    expect(fixture.hook.timeEstimate).toBeNull();
    act(() => first.onTimeEstimate({ remainingMs: 99_000 }));
    expect(fixture.hook.timeEstimate).toBeNull();
    const second = mocks.export.mock.calls[1]![0];
    act(() => second.onTimeEstimate({ remainingMs: 5000 }));
    act(() => second.onPublishing());
    act(() => second.onTimeEstimate({ remainingMs: 9000 }));
    expect(fixture.hook.timeEstimate).toBeNull();
    await act(async () => {
      reject(new Error('publication failed'));
      await pending;
    });
    expect(fixture.hook.phase).toBe('idle');
    expect(fixture.hook.timeEstimate).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

it.each(['direct', 'wrapped', 'cycle', 'nonmatching'] as const)(
  'retains completion metadata and recovers %s enhancement failures',
  async (kind) => {
    const { ExportEnhancementError } =
      await import('../../features/video/composition/export-enhancement/enhancer');
    const fixture = setup((advanced) => {
      advanced.ui.mode = 'advanced';
    });
    const value = {
      file: new File(['copy'], 'copy.webm'),
      receipt: { filename: 'copy.webm', mediaId: 'recording:copy' },
    };
    mocks.export.mockResolvedValue(value);
    try {
      await act(async () => fixture.root.render(<fixture.Harness />));
      await act(async () => fixture.hook.start());
      expect(fixture.hook.completion).toEqual({
        destination: 'gallery',
        mediaId: 'recording:copy',
      });
      expect(fixture.hook.progress).toBe(100);
      expect(fixture.hook.timeEstimate).toBeNull();
      act(() => fixture.hook.dismissCompletion());
      expect(fixture.hook.completion).toBeNull();
      expect(fixture.hook.result).toBe(value);
      await act(async () => fixture.hook.start());
      let finish!: (value: unknown) => void;
      mocks.export.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      let pending!: Promise<void>;
      await act(async () => {
        pending = fixture.hook.start();
      });
      expect(fixture.hook.completion).toBeNull();
      act(() => mocks.export.mock.calls.at(-1)![0].onProgress(1));
      expect(fixture.hook.completion).toBeNull();
      act(() => fixture.hook.dismissCompletion());
      await act(async () => {
        finish(value);
        await pending;
      });
      expect(fixture.hook.completion).toBeNull();
      await act(async () =>
        fixture.hook.setRenderSettings({
          frameRate: 0,
          quality: 'HIGH',
          detailEnhancement: 'clark-x2',
        })
      );
      const { classifyReviewExportFailure } =
        await import('../../workflows/video-review/export-diagnostics');
      const selectedError = new ExportEnhancementError('clark-x2', 'device-lost');
      const cycle = new Error('Unrelated failure');
      cycle.cause = cycle;
      const error =
        kind === 'direct'
          ? selectedError
          : kind === 'wrapped'
            ? classifyReviewExportFailure(undefined, 'compose', selectedError)
            : kind === 'cycle'
              ? cycle
              : new Error('Unrelated wrapper', { cause: { cause: selectedError } });
      mocks.export.mockRejectedValueOnce(error);
      await act(async () => fixture.hook.start());
      expect(fixture.hook.completion).toBeNull();
      expect(fixture.hook.failed).toBe(true);
      expect(fixture.hook.failureDetail).toBe(
        kind === 'direct' || kind === 'wrapped'
          ? translate('videoEditor.exportDialog.detailEnhancementDeviceLost')
          : null
      );
      expect(fixture.hook.renderSettings.detailEnhancement).toBe('clark-x2');
      await act(async () =>
        fixture.hook.setRenderSettings({ frameRate: 0, quality: 'HIGH', detailEnhancement: 'off' })
      );
      mocks.export.mockResolvedValueOnce(value);
      await act(async () => fixture.hook.start());
      expect(fixture.hook.failed).toBe(false);
      expect(fixture.hook.failureDetail).toBeNull();
      expect(mocks.export.mock.lastCall![0].renderSettings.detailEnhancement).toBe('off');
    } finally {
      await fixture.cleanup();
    }
  }
);

it('reports direct downloads and ignores cleanup errors from an older completed download', async () => {
  const fixture = setup();
  const value = {
    file: new File(['copy'], 'copy.webm'),
    receipt: { filename: 'copy.webm', mediaId: null },
    release: vi.fn(),
  };
  mocks.export.mockResolvedValue(value);
  mocks.download.mockImplementation(() => undefined);
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    await act(async () => fixture.hook.start('download'));
    const [, , release, oldCleanupError, oldState] = mocks.download.mock.lastCall!;
    expect(release).toBe(value.release);
    expect(fixture.hook.completion).toEqual({ destination: 'download', mediaId: null });
    await act(async () => fixture.hook.download());
    expect(fixture.hook.completion).toEqual({ destination: 'download', mediaId: null });
    expect(fixture.hook.progress).toBe(100);
    act(() => oldState('interrupted'));
    act(() => oldCleanupError(new Error('old cleanup')));
    expect(fixture.hook.failed).toBe(false);
    expect(fixture.hook.completion).not.toBeNull();

    const source = mocks.download.mock.lastCall!;
    expect(source[0]).toBe(fixture.resource.file);
    act(() => source[4]('interrupted'));
    expect(fixture.hook.completion).toBeNull();
    expect(fixture.hook.failed).toBe(true);
    expect(fixture.hook.failureDetail).toBe(
      translate('gallery.videoReview.quickPreviewDownloadFailed')
    );
    expect(fixture.hook.result).toBe(value);

    await act(async () => fixture.hook.download());
    act(() => mocks.download.mock.lastCall![4]('complete'));
    expect(fixture.hook.failed).toBe(false);
    expect(fixture.hook.failureDetail).toBeNull();
    expect(fixture.hook.completion).toEqual({ destination: 'download', mediaId: null });
    expect(mocks.export).toHaveBeenCalledOnce();
  } finally {
    await fixture.cleanup();
  }
});

it('keeps the render receipt if the browser refuses the download immediately', async () => {
  const fixture = setup();
  const file = new File(['rendered'], 'copy.webm');
  const output = { file, receipt: { filename: file.name, mediaId: null } };
  mocks.export.mockResolvedValueOnce(output);
  mocks.download.mockImplementationOnce((_file, _name, _release, _cleanup, onState) => {
    onState('interrupted');
    throw new Error('Download refused');
  });
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    await act(async () => fixture.hook.start('download'));
    expect(fixture.hook.result).toBe(output);
    expect(fixture.hook.completion).toBeNull();
    expect(fixture.hook.failed).toBe(true);
    expect(fixture.hook.failureDetail).toBe(
      translate('gallery.videoReview.quickPreviewDownloadFailed')
    );
  } finally {
    await fixture.cleanup();
  }
});

it('leaves release with the browser when a download outlives the editor', async () => {
  const fixture = setup();
  const file = new File(['rendered'], 'copy.webm');
  const release = vi.fn();
  mocks.export.mockResolvedValueOnce({ file, receipt: { filename: file.name }, release });
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    await act(async () => fixture.hook.start('download'));
  } finally {
    await fixture.cleanup();
  }
  const [, , releaseFile, , onState] = mocks.download.mock.lastCall!;
  onState('interrupted');
  expect(release).not.toHaveBeenCalled();
  await releaseFile();
  expect(release).toHaveBeenCalledOnce();
});

it('retains an unexpected diagnosis after unmount while keeping typed cancellation quiet', async () => {
  const fixture = setup();
  const previousExport = mocks.export.getMockImplementation();
  const events: DiagnosticLogEvent[] = [];
  const stop = installDiagnosticLogObserver((event) => events.push(event));
  let reject!: (error: Error) => void;
  mocks.export.mockImplementation(
    () =>
      new Promise((_, failure) => {
        reject = failure;
      })
  );
  let disposed = false;
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    let pending!: Promise<void>;
    await act(async () => {
      pending = fixture.hook.start();
    });
    act(() => fixture.hook.cancel());
    await act(async () => {
      reject(new DOMException('aborted', 'AbortError'));
      await pending;
    });
    expect(events).toEqual([]);
    await act(async () => {
      pending = fixture.hook.start();
    });
    await fixture.cleanup();
    disposed = true;
    vi.stubGlobal('__SNIPTALE_RELEASE_BUILD__', true);
    reject(new Error('private-file.webm https://private.example user text'));
    await pending;
    expect(events).toHaveLength(1);
    expect(events[0]?.message).toBe(
      'export outcome=failed route=undetermined destination=gallery stage=prepare code=prepare-failed'
    );
  } finally {
    stop();
    mocks.export.mockImplementation(previousExport ?? (() => undefined));
    if (!disposed) await fixture.cleanup();
    vi.unstubAllGlobals();
  }
});

it('handles a direct source download refusal through its own diagnostic and UI outcome', async () => {
  const fixture = setup();
  const events: DiagnosticLogEvent[] = [];
  const stop = installDiagnosticLogObserver((event) => events.push(event));
  vi.stubGlobal('__SNIPTALE_RELEASE_BUILD__', true);
  mocks.download.mockImplementationOnce(() => {
    throw new Error('private source filename');
  });
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    await act(async () => fixture.hook.download());
    expect(fixture.hook.failed).toBe(true);
    expect(fixture.hook.completion).toBeNull();
    expect(mocks.export).not.toHaveBeenCalled();
    expect(events[0]?.message).toBe(
      'export outcome=failed route=copy destination=download stage=prepare code=prepare-failed'
    );
  } finally {
    stop();
    await fixture.cleanup();
  }
});

it('exports fragments without exposing a bookend preference', async () => {
  const fixture = setup();
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    const before = structuredClone(fixture.resource.session.getSnapshot().snapshot);
    await act(async () => fixture.hook.downloadSelection({ kind: 'range', start: 0, end: 2 }));
    expect(mocks.export.mock.lastCall?.[0]).not.toHaveProperty('includeBookends');
    await act(async () => fixture.hook.start('download'));
    expect(mocks.export.mock.lastCall?.[0]).not.toHaveProperty('includeBookends');
    expect(fixture.resource.session.getSnapshot().snapshot).toEqual(before);
  } finally {
    await fixture.cleanup();
  }
});

function imageBookend(edge: 'intro' | 'outro') {
  const presentation = createNeutralPresentationSettings();
  presentation[edge] = {
    mode: 'image',
    image: {
      assetId: 'project-asset:' + edge,
      width: 20,
      height: 10,
      duration: 3,
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  return presentation;
}

it('maps PNG to the same source frame after scene exclusions and an intro', async () => {
  const fixture = setup(
    (advanced) => {
      advanced.ui.mode = 'advanced';
      advanced.presentation = imageBookend('intro');
    },
    false,
    { duration: 6, boundaries: [0, 2, 4, 6], frameRate: 60 }
  );
  const { resource } = fixture;
  const source = { ...resource.source, id: 'A', assetId: 'original', hasAudio: false };
  const sequence = createSequence(source, {
    clipId: 'clip',
    trackId: 'video',
    occurrenceId: 'first',
  });
  sequence.tracks[0]!.clips[0]!.rate = 2;
  sequence.structure = {
    scenes: [
      { id: 'a', title: 'A', start: 0.25, end: 0.5, chapter: false, excluded: true },
      { id: 'b', title: 'B', start: 1, end: 1.25, chapter: false, excluded: true },
      { id: 'c', title: 'C', start: 2.5, end: 3, chapter: false, excluded: true },
    ],
    markers: [],
  };
  const state = resource.session.getSnapshot();
  const document = { ...state.document, sequence };
  vi.spyOn(resource.session, 'getSnapshot').mockReturnValue({ ...state, document });
  const input = prepareSequenceExecution(sequence, source, { read: vi.fn() });
  Object.assign(resource, { sequenceSource: source });
  try {
    await act(async () =>
      fixture.root.render(
        <ReviewSequenceContext.Provider value={input}>
          <fixture.Harness />
        </ReviewSequenceContext.Provider>
      )
    );
    const resolve = fixture.hook.materialSummary.resolvePlayheadResultTime;
    const time = resolve(3.5, 1.75);
    const output = includedDocument(document).sequence!;
    const sample = trackClock(output.tracks[0]!.clips);
    expect(sample(time! - 3)?.address.sourceTime).toBe(3.5);
    expect(time).toBe(4.25);
    expect(resolve(0.5, 0.25)).toBeNull();
    expect(resolve(1, 0.5)).toBe(3.25);
    expect(resolve(2.25, 1.125)).toBeNull();
    expect(resolve(2.5, 1.25)).toBe(3.75);
    expect(resolve(5, 2.5)).toBeNull();
    expect(resolve(6, 3)).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

it('keeps the last 60 fps PNG frame before an outro with a 24 fps video profile', async () => {
  const fixture = setup(
    (advanced) => {
      advanced.ui.mode = 'advanced';
      advanced.presentation = imageBookend('outro');
    },
    false,
    { duration: 1.1, boundaries: [0, 1.1], frameRate: 60 }
  );
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    await act(async () => fixture.hook.setRenderSettings({ frameRate: 24 }));
    expect(fixture.hook.presentationDuration?.segments[0]?.endUs).toBe(1_083_333);
    const resolve = fixture.hook.materialSummary.resolvePlayheadResultTime;
    expect(resolve(1.083333, 1.083333)).toBe(1.083333);
    expect(resolve(1.1, 1.1)).toBe(1.099999);
  } finally {
    await fixture.cleanup();
  }
});

function restoredFrameIndex(): NonNullable<ReviewSequenceOriginal['index']> {
  return {
    duration: 1.1,
    boundaries: [0, 1.1],
    frameRate: 60,
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
    processedVideoCodec: 'vp9',
  };
}

function setupFrameSourceChange(owner?: LoadedReview['sequenceMedia']) {
  const fixture = setup(
    (advanced) => {
      advanced.ui.mode = 'advanced';
      advanced.presentation = imageBookend('outro');
    },
    false,
    { duration: 1, boundaries: [0, 1], frameRate: 24 }
  );
  const { resource, host } = fixture;
  const first = {
    ...resource.source,
    id: 'A',
    assetId: 'original',
    mediaId: 'video:a',
    hasAudio: false,
  };
  const second = { ...first, id: 'B', assetId: 'second', mediaId: 'video:b', duration: 1.1 };
  const sequence = editSequence(
    createSequence(first, { clipId: 'clip', trackId: 'video', occurrenceId: 'first' }),
    { kind: 'insert', trackId: 'video', source: second, time: 1, ripple: true, newTrack: false },
    () => crypto.randomUUID()
  );
  const excluded = {
    ...sequence,
    structure: {
      scenes: [{ id: 'skip', title: 'A', start: 0, end: 1, chapter: false, excluded: true }],
      markers: [],
    },
  };
  const secondIndex = restoredFrameIndex();
  const release = vi.fn();
  const index = vi.fn().mockResolvedValue(secondIndex);
  const read = vi.fn().mockResolvedValue({ index });
  const state = resource.session.getSnapshot();
  const snapshot = vi.spyOn(resource.session, 'getSnapshot');
  const playback = owner?.bind(sequence, new AbortController().signal);
  Object.assign(resource, {
    sequenceSource: first,
    sequenceMedia: owner ?? { bind: () => ({ read, release }) },
  });
  const submit = vi.fn();
  function Panel({ kind }: { kind: 'frame' | 'animation' }) {
    const exporter = useReviewExport(resource);
    const options = useMaterialExportOptions(exporter, false);
    return (
      <ReviewMaterialExportPanel
        kind={kind}
        exporter={exporter}
        options={options}
        active={false}
        busy={false}
        playheadTime={2.083333}
        onExportMaterial={submit}
      />
    );
  }
  const render = async (kind: 'frame' | 'animation', skip = true) => {
    const current = skip ? excluded : sequence;
    snapshot.mockReturnValue({ ...state, document: { ...state.document, sequence: current } });
    const input = prepareSequenceExecution(current, first, playback ?? { read });
    await act(async () =>
      fixture.root.render(
        <ReviewSequenceContext.Provider value={input}>
          <Panel kind={kind} />
        </ReviewSequenceContext.Provider>
      )
    );
  };
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((item) => item.getAttribute('aria-label') === label)!;
  return {
    ...fixture,
    read,
    release,
    index,
    secondIndex,
    submit,
    render,
    save: () => button(translate('gallery.videoReview.exportFrameDownload')),
    retry: () => button(translate('gallery.videoReview.retry')),
  };
}

it('reads only the first included PNG source when its bookend rate differs', async () => {
  const fixture = setupFrameSourceChange();
  try {
    await fixture.render('animation');
    await fixture.render('frame', false);
    expect(fixture.read).not.toHaveBeenCalled();
    await fixture.render('frame');
    act(() => fixture.save().click());
    expect(fixture.submit).toHaveBeenCalledExactlyOnceWith({
      kind: 'frame',
      time: 1.083333,
      resolution: VideoResolutionPreset.SOURCE,
    });
    expect(fixture.read).toHaveBeenCalledExactlyOnceWith('B', expect.any(AbortSignal));
    expect(fixture.index).toHaveBeenCalledOnce();
    expect(fixture.release).toHaveBeenCalledOnce();
  } finally {
    await fixture.cleanup();
  }
});

it('retries PNG after the first included source is restored without reloading playback', async () => {
  const resolve = vi.fn(
    async (source: ReviewSequenceOriginal['source']): Promise<ReviewSequenceOriginal> => ({
      source,
      file: new File(['video'], 'restored.webm', { type: source.mimeType }),
      url: 'blob:restored',
      index: restoredFrameIndex(),
    })
  );
  resolve.mockRejectedValueOnce(new VideoReviewLoadError('source', 'missing-media'));
  const owner = createReviewSequenceMedia({ signal: new AbortController().signal, resolve });
  const fixture = setupFrameSourceChange(owner);
  try {
    await fixture.render('frame');
    expect(fixture.save().disabled).toBe(true);
    expect(resolve).toHaveBeenCalledOnce();
    await act(async () => fixture.retry().click());
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(fixture.save().disabled).toBe(false);
    act(() => fixture.save().click());
    expect(fixture.submit).toHaveBeenCalledExactlyOnceWith({
      kind: 'frame',
      time: 1.083333,
      resolution: VideoResolutionPreset.SOURCE,
    });
  } finally {
    await fixture.cleanup();
    await owner.dispose();
  }
});

it('cancels a stale PNG index and permits retry after a failed read', async () => {
  const fixture = setupFrameSourceChange();
  let resolve!: (value: unknown) => void;
  fixture.index
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    )
    .mockRejectedValueOnce(new Error('unavailable'));
  try {
    await fixture.render('frame');
    expect(fixture.save().disabled).toBe(true);
    const signal = fixture.index.mock.calls[0]![0];
    await fixture.render('frame', false);
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(fixture.secondIndex));
    expect(fixture.release).toHaveBeenCalledOnce();
    expect(fixture.save().disabled).toBe(false);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.framePosition"]')?.textContent
    ).toBe('0:02.083');
    await fixture.render('frame');
    expect(fixture.save().disabled).toBe(true);
    expect(fixture.host.querySelector('[role="status"]')?.textContent).toContain(
      translate('gallery.videoReview.exportFrameTimingFailed')
    );
    expect(fixture.retry().querySelector('svg.lucide-refresh-cw')).not.toBeNull();
    act(() => fixture.save().click());
    expect(fixture.submit).not.toHaveBeenCalled();
    await act(async () => fixture.retry().click());
    expect(fixture.save().disabled).toBe(false);
    act(() => fixture.save().click());
    expect(fixture.submit).toHaveBeenCalledExactlyOnceWith({
      kind: 'frame',
      time: 1.083333,
      resolution: VideoResolutionPreset.SOURCE,
    });
  } finally {
    await fixture.cleanup();
  }
});

it('shows full sequence duration without a fragment bookend option', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
    advanced.presentation = imageBookend('intro');
  }, true);
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    expect(fixture.hook.hasBookends).toBe(true);
    expect(fixture.hook.materialSummary.resolvePlayheadResultTime(1, 1)).toBe(4);
    expect(fixture.hook.presentationDuration?.totalDurationUs).toBe(9_000_000);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.exportDuration"]')?.textContent
    ).toContain('9.0');
    expect(fixture.hook.presentationDuration?.totalDurationUs).toBe(9_000_000);
    const encoding = fixture.host.querySelector<HTMLDetailsElement>(
      '[data-ui="gallery.videoReview.profileDetails"] details'
    )!;
    const primary = fixture.host.querySelectorAll(
      '[aria-haspopup="listbox"]:not(details [aria-haspopup="listbox"])'
    );
    expect(primary).toHaveLength(5);
    expect(encoding.open).toBe(false);
    await act(async () => encoding.querySelector('summary')!.click());
    expect(encoding.open).toBe(true);
    expect(encoding.querySelectorAll('[aria-haspopup="listbox"]')).toHaveLength(2);
    expect(fixture.host.querySelectorAll('[aria-haspopup="listbox"]')).toHaveLength(7);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.exportDuration"]')?.textContent
    ).toContain('9.0');
  } finally {
    await fixture.cleanup();
  }
});

it('reuses advisory export inputs during playback and refreshes changed inputs', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  });
  fixture.resource.telemetry = {
    recordingId: 'recording',
    createdAt: 0,
    updatedAt: 0,
    captureMode: null,
    viewport: null,
    cursorTrack: null,
    actionEvents: [],
    signals: [],
  };
  const projection = vi.spyOn(telemetryProjection, 'projectReviewTelemetry');
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    const index = fixture.hook.index;
    projection.mockClear();
    await act(async () => fixture.root.render(<fixture.Harness />));
    expect(fixture.hook.index).toBe(index);
    expect(projection).not.toHaveBeenCalled();
    await act(async () => fixture.hook.setRenderSettings({ frameRate: 0, quality: 'HIGH' }));
    expect(projection).toHaveBeenCalled();
    projection.mockClear();
    fixture.resource.telemetry = {
      recordingId: 'recording',
      createdAt: 0,
      updatedAt: 0,
      captureMode: null,
      viewport: null,
      cursorTrack: null,
      actionEvents: [],
      signals: [],
    };
    await act(async () => fixture.root.render(<fixture.Harness />));
    expect(projection).toHaveBeenCalled();
    projection.mockClear();
    const state = fixture.resource.session.getSnapshot();
    vi.spyOn(fixture.resource.session, 'getSnapshot').mockReturnValue({
      ...state,
      document: {
        ...state.document,
        edits: [{ id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 }],
      },
    });
    await act(async () => fixture.root.render(<fixture.Harness />));
    expect(projection).toHaveBeenCalled();
    projection.mockClear();
    fixture.hook.plan();
    expect(projection).toHaveBeenCalled();
  } finally {
    projection.mockRestore();
    await fixture.cleanup();
  }
});

it('renders a selection preview in single-flight isolation without touching Export state', async () => {
  const fixture = setup();
  let resolveRender!: (value: unknown) => void;
  mocks.export.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveRender = resolve;
      })
  );
  const progress = vi.fn();
  const estimate = vi.fn();
  const selection = { kind: 'range' as const, start: 0, end: 2 };
  const previewController = new AbortController();
  const rendered = {
    file: new File(['preview'], 'clip_fragment-0.000-2.000.webm', { type: 'video/webm' }),
    receipt: { filename: 'clip_fragment-0.000-2.000.webm', mediaId: null },
  };
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    let pending!: ReturnType<typeof fixture.hook.renderSelectionPreview>;
    await act(async () => {
      pending = fixture.hook.renderSelectionPreview(selection, {
        signal: previewController.signal,
        onProgress: progress,
        onTimeEstimate: estimate,
      });
      await Promise.resolve();
    });
    expect(fixture.hook.previewActive).toBe(true);
    expect(fixture.hook.phase).toBe('idle');
    await act(async () => fixture.hook.start());
    expect(mocks.export).toHaveBeenCalledOnce();
    expect(mocks.export).toHaveBeenCalledWith(
      expect.objectContaining({ destination: 'preview', selection })
    );
    act(() => {
      mocks.export.mock.calls[0]![0].onProgress(0.45);
      mocks.export.mock.calls[0]![0].onTimeEstimate({ remainingMs: 2500 });
    });
    expect(progress).toHaveBeenCalledWith(45);
    expect(estimate).toHaveBeenCalledWith({ remainingMs: 2500 });
    let output!: Awaited<typeof pending>;
    await act(async () => {
      resolveRender(rendered);
      output = await pending;
    });
    expect(output).toEqual(rendered);
    expect(fixture.hook.previewActive).toBe(false);
    expect(fixture.hook.phase).toBe('idle');
    expect(fixture.hook.completion).toBeNull();
    expect(fixture.hook.result).toBeNull();
    expect(fixture.hook.failed).toBe(false);
    expect(mocks.download).not.toHaveBeenCalled();
  } finally {
    await fixture.cleanup();
  }
});

it('flushes before preview render and honors abort during flush without calling export', async () => {
  const fixture = setup();
  const order: string[] = [];
  let releaseFlush!: () => void;
  const flushing = new Promise<void>((resolve) => {
    releaseFlush = resolve;
  });
  const selection = { kind: 'range' as const, start: 0, end: 2 };
  const previewController = new AbortController();
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    const exporter = prepareReviewExporter(
      fixture.hook,
      async (action) => action(),
      async () => {
        order.push('flush');
        await flushing;
      },
      () => {
        order.push('pause');
      }
    );
    let pending!: ReturnType<typeof exporter.renderSelectionPreview>;
    await act(async () => {
      pending = exporter.renderSelectionPreview(selection, { signal: previewController.signal });
      await Promise.resolve();
    });
    expect(order).toEqual(['pause', 'flush']);
    expect(mocks.export).not.toHaveBeenCalled();
    previewController.abort(new DOMException('Cancelled during flush', 'AbortError'));
    releaseFlush();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.export).not.toHaveBeenCalled();
    expect(fixture.hook.failed).toBe(false);
    expect(fixture.hook.blocked).toBeNull();
  } finally {
    releaseFlush();
    await fixture.cleanup();
  }
});

it('propagates preview blockers and failures without mutating Export panel state', async () => {
  const fixture = setup();
  const selection = { kind: 'range' as const, start: 0, end: 2 };
  mocks.export.mockRejectedValueOnce(new QuickEditExportUnavailable(['asset-missing']));
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    await expect(
      fixture.hook.renderSelectionPreview(selection, { signal: new AbortController().signal })
    ).rejects.toMatchObject({ name: 'QuickEditExportUnavailable', reasons: ['asset-missing'] });
    expect(fixture.hook.blocked).toBeNull();
    expect(fixture.hook.failed).toBe(false);
    expect(fixture.hook.previewActive).toBe(false);
  } finally {
    await fixture.cleanup();
  }
});

it(
  'filters hidden mouse or keyboard output visibility in review export planning' +
    ' while preserving normal and legacy switches',
  async () => {
    const telemetry = {
      recordingId: 'recording',
      createdAt: 1,
      updatedAt: 1,
      captureMode: null,
      viewport: null,
      cursorTrack: null,
      signals: [],
      actionEvents: [
        {
          id: 'click-1',
          kind: 'CLICK' as const,
          time: 1,
          duration: 0.2,
          point: { x: 0.5, y: 0.5 },
          recordingPoint: { x: 0.5, y: 0.5 },
          label: 'Submit',
          data: { button: 0, clickCount: 1 },
          preset: 'CLICK_RIPPLE' as const,
        },
        {
          id: 'key-1',
          kind: 'KEY' as const,
          time: 1.5,
          duration: 0.2,
          point: null,
          label: 'Cmd+K',
          data: { combo: 'Meta+K' },
          preset: 'NONE' as const,
        },
      ],
    };
    const runPlan = async (
      configure: (advanced: ReturnType<typeof createQuickEditAdvancedState>) => void
    ) => {
      const fixture = setup((advanced) => {
        advanced.ui.mode = 'advanced';
        advanced.ui.tracks = { ...advanced.ui.tracks, actions: true, keyboard: true, mouse: true };
        configure(advanced);
      });
      fixture.resource.telemetry = telemetry;
      mocks.index.mockResolvedValue({
        duration: 6,
        boundaries: [0, 2, 4, 6],
        videoCodec: 'vp8',
        audioCodec: null,
        container: 'webm',
        rotation: 0,
        processedVideoCodec: 'vp9',
        processedAudioCodec: 'opus',
        outputAudioCodecs: { webm: 'opus', mp4: null },
      });
      const spy = vi.spyOn(telemetryProjection, 'projectReviewTelemetry');
      try {
        await act(async () => fixture.root.render(<fixture.Harness />));
        return { plan: fixture.hook.plan(), enabledArg: spy.mock.lastCall?.[4] };
      } finally {
        spy.mockRestore();
        await fixture.cleanup();
      }
    };

    const normalMouse = await runPlan((advanced) => {
      advanced.actionAudio = [
        {
          ref: { kind: 'action', id: 'click-1' },
          enabled: true,
          presetId: 'mouse-classic-v1',
          volume: 0.5,
          offset: 0,
        },
      ];
    });
    expect(normalMouse.enabledArg).toEqual({ keyboard: true, mouse: true });
    expect(normalMouse.plan).toMatchObject({
      kind: 'ready',
      video: 'copy',
      audio: 'process',
      reasons: ['action-audio'],
    });

    const hiddenMouse = await runPlan((advanced) => {
      advanced.ui.outputVisibility = { mouse: false };
      advanced.actionAudio = [
        {
          ref: { kind: 'action', id: 'click-1' },
          enabled: true,
          presetId: 'mouse-classic-v1',
          volume: 0.5,
          offset: 0,
        },
      ];
    });
    expect(hiddenMouse.enabledArg).toEqual({ keyboard: true, mouse: false });
    expect(hiddenMouse.plan).toEqual({ kind: 'ready', video: 'copy', audio: 'copy', reasons: [] });

    const hiddenKeyboard = await runPlan((advanced) => {
      advanced.ui.outputVisibility = { keyboard: false };
      advanced.actionAudio = [
        {
          ref: { kind: 'action', id: 'key-1' },
          enabled: true,
          presetId: 'keyboard-v1',
          volume: 0.5,
          offset: 0,
        },
      ];
    });
    expect(hiddenKeyboard.enabledArg).toEqual({ keyboard: false, mouse: true });
    expect(hiddenKeyboard.plan).toEqual({
      kind: 'ready',
      video: 'copy',
      audio: 'copy',
      reasons: [],
    });

    const legacyActionsDisabled = await runPlan((advanced) => {
      advanced.actionsEnabled = false;
      advanced.actionAudio = [
        {
          ref: { kind: 'action', id: 'click-1' },
          enabled: true,
          presetId: 'mouse-classic-v1',
          volume: 0.5,
          offset: 0,
        },
      ];
    });
    expect(legacyActionsDisabled.enabledArg).toEqual({ keyboard: false, mouse: false });
    expect(legacyActionsDisabled.plan).toEqual({
      kind: 'ready',
      video: 'copy',
      audio: 'copy',
      reasons: [],
    });
  }
);

it('keeps a custom animation range on the original timeline after excluding an early scene', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  });
  const { resource } = fixture;
  const source = {
    ...resource.source,
    duration: 10,
    id: 'A',
    assetId: 'original',
    hasAudio: false,
  };
  const sequence = createSequence(source, {
    clipId: 'clip',
    trackId: 'video',
    occurrenceId: 'first',
  });
  sequence.structure = {
    scenes: [{ id: 'skip', title: 'Skip', start: 0, end: 4, chapter: false, excluded: true }],
    markers: [],
  };
  const state = resource.session.getSnapshot();
  vi.spyOn(resource.session, 'getSnapshot').mockReturnValue({
    ...state,
    document: { ...state.document, sequence },
  });
  const input = prepareSequenceExecution(sequence, source, { read: vi.fn() });
  Object.assign(resource, { sequenceSource: source, source });
  mocks.index.mockResolvedValue({
    duration: 10,
    boundaries: [0, 2, 4, 6, 8, 10],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
    processedVideoCodec: 'vp9',
  });
  const file = new File(['material'], 'end.gif');
  mocks.exportMaterial.mockResolvedValueOnce({
    file,
    receipt: { filename: file.name, mediaId: null },
  });
  try {
    await act(async () =>
      fixture.root.render(
        <ReviewSequenceContext.Provider value={input}>
          <fixture.Harness />
        </ReviewSequenceContext.Provider>
      )
    );
    const summary = fixture.hook.materialSummary;
    expect(summary.resultDuration).toBe(6);
    expect(summary.mainResultDuration).toBe(10);
    const material = {
      kind: 'animation',
      format: 'gif',
      fps: 15,
      resolution: VideoResolutionPreset.P480,
      resultRange: { start: 7, end: 9 },
    } as const;
    await act(async () => fixture.hook.exportMaterial(material));
    expect(mocks.exportMaterial).toHaveBeenCalledWith(expect.objectContaining({ material }));
  } finally {
    await fixture.cleanup();
  }
});

it('downloads a remuxed keyframe cut instead of exposing frames removed from a sequence', async () => {
  const fixture = setup();
  const { resource } = fixture;
  const source = { ...resource.source, id: 'A', assetId: 'original', hasAudio: false };
  const initial = createSequence(source, {
    clipId: 'clip',
    trackId: 'video',
    occurrenceId: 'first',
  });
  const sequence = editSequence(
    initial,
    { kind: 'cut', trackId: 'video', mode: 'ripple', range: { start: 0, end: 2 } },
    () => crypto.randomUUID()
  );
  const state = resource.session.getSnapshot();
  const snapshot = { ...state, document: { ...state.document, sequence } };
  vi.spyOn(resource.session, 'getSnapshot').mockReturnValue(snapshot);
  const input = prepareSequenceExecution(sequence, source, { read: vi.fn() });
  Object.assign(resource, { sequenceSource: source, source: { ...resource.source, duration: 4 } });
  const file = new File(['cut'], 'cut.webm');
  mocks.export.mockResolvedValue({ file, receipt: { filename: 'cut.webm' } });
  try {
    await act(async () =>
      fixture.root.render(
        <ReviewSequenceContext.Provider value={input}>
          <fixture.Harness />
        </ReviewSequenceContext.Provider>
      )
    );
    expect(fixture.hook.plan()).toMatchObject({ kind: 'ready', video: 'copy' });
    await act(async () => fixture.hook.download());
    expect(mocks.export).toHaveBeenCalledOnce();
    expect(mocks.download.mock.calls[0]?.[0]).toBe(file);
  } finally {
    await fixture.cleanup();
  }
});

it('consults the session for the first save even when the mounted revision matches', async () => {
  const fixture = setup();
  const opening = { mediaId: 'recording:r', createdAt: 1, generation: null };
  fixture.resource.original = opening;
  const pending = vi.spyOn(fixture.resource.session, 'hasPendingOriginal').mockReturnValue(true);
  const output = {
    file: new File(['copy'], 'clip.webm'),
    receipt: { filename: 'clip.webm', mediaId: 'recording:copy' },
  };
  mocks.export.mockResolvedValueOnce(output).mockResolvedValueOnce(output);
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    await act(async () => fixture.hook.start());
    expect(mocks.export.mock.calls.at(-1)?.[0].pendingOriginal).toEqual(opening);
    pending.mockReturnValue(false);
    await act(async () => fixture.hook.start());
    expect(mocks.export.mock.calls.at(-1)?.[0].pendingOriginal).toBeUndefined();
  } finally {
    pending.mockRestore();
    await fixture.cleanup();
  }
});

it('flushes before local material export and surfaces typed errors', async () => {
  const { ReviewMaterialExportError } =
    await import('../../workflows/video-review/material-export');
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  });
  const png = new File(['png'], 'clip-frame-1-000.png', { type: 'image/png' });
  mocks.exportMaterial
    .mockResolvedValueOnce({
      file: png,
      receipt: { filename: png.name, mediaId: null },
      dimensions: { width: 160, height: 90 },
    })
    .mockRejectedValueOnce(new ReviewMaterialExportError('no-audio', 'No audio'));
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    const pause = vi.fn();
    const flush = vi.fn(async () => {});
    const prepared = prepareReviewExporter(fixture.hook, async (action) => action(), flush, pause);
    await act(async () => prepared.exportMaterial({ kind: 'frame', time: 1 }));
    expect(pause).toHaveBeenCalledOnce();
    expect(flush).toHaveBeenCalledOnce();
    expect(mocks.exportMaterial).toHaveBeenCalledWith(
      expect.objectContaining({
        material: { kind: 'frame', time: 1 },
      })
    );
    expect(mocks.download).toHaveBeenCalledWith(
      png,
      png.name,
      undefined,
      expect.any(Function),
      expect.any(Function)
    );
    expect(fixture.hook.completion).toEqual({ destination: 'download', mediaId: null });

    await act(async () => fixture.hook.exportMaterial({ kind: 'audio', scope: 'full' }));
    expect(fixture.hook.failed).toBe(true);
    expect(fixture.hook.failureDetail).toBe(translate('gallery.videoReview.exportAudioNoSources'));
  } finally {
    await fixture.cleanup();
  }
});

it.each([
  { kind: 'frame', time: 1 },
  { kind: 'audio', scope: 'full' },
  {
    kind: 'animation',
    format: 'gif',
    fps: 15,
    resolution: VideoResolutionPreset.P480,
    resultRange: { start: 0, end: 2 },
  },
] as const)('reports an interrupted $kind download and allows retry', async (material) => {
  const fixture = setup();
  const file = new File(['material'], 'clip');
  const output = { file, receipt: { filename: file.name, mediaId: null } };
  mocks.exportMaterial.mockResolvedValueOnce(output).mockResolvedValueOnce(output);
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    await act(async () => fixture.hook.exportMaterial(material));
    act(() => mocks.download.mock.lastCall![4]('interrupted'));
    expect(fixture.hook.phase).toBe('idle');
    expect(fixture.hook.completion).toBeNull();
    expect(fixture.hook.failed).toBe(true);
    expect(fixture.hook.failureDetail).toBe(
      translate('gallery.videoReview.quickPreviewDownloadFailed')
    );

    await act(async () => fixture.hook.exportMaterial(material));
    expect(mocks.download).toHaveBeenCalledTimes(2);
    act(() => mocks.download.mock.lastCall![4]('unconfirmed'));
    expect(fixture.hook.failed).toBe(false);
    expect(fixture.hook.failureDetail).toBeNull();
    expect(fixture.hook.completion).toEqual({ destination: 'download', mediaId: null });
  } finally {
    await fixture.cleanup();
  }
});

it('resolves material dimensions before and after indexing and clamps playhead result time', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  });
  let resolveIndex!: (value: unknown) => void;
  mocks.index.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveIndex = resolve;
      })
  );
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    expect(
      fixture.hook.materialSummary.resolveFrameDimensions(VideoResolutionPreset.P720)
    ).toBeNull();
    expect(
      fixture.hook.materialSummary.resolveAnimationDimensions(VideoResolutionPreset.P480)
    ).toBeNull();

    await act(async () => {
      resolveIndex({
        duration: 6,
        width: 1920,
        height: 1080,
        boundaries: [0, 2, 4, 6],
        videoCodec: 'vp8',
        audioCodec: 'opus',
        container: 'webm',
        rotation: 0,
        processedVideoCodec: 'vp9',
      });
      await Promise.resolve();
    });

    expect(fixture.hook.materialSummary.resolveFrameDimensions(VideoResolutionPreset.P720)).toEqual(
      { width: 1280, height: 720, supported: true }
    );
    expect(
      fixture.hook.materialSummary.resolveAnimationDimensions(VideoResolutionPreset.P480)
    ).toEqual({ width: 852, height: 480, supported: true });
    expect(fixture.hook.materialSummary.resolvePlayheadResultTime(1, 4.5)).toBe(4.5);
    expect(fixture.hook.materialSummary.resolvePlayheadResultTime(1, 99)).toBe(6);
    expect(fixture.hook.materialSummary.resolvePlayheadResultTime(2, null)).toBe(2);
    expect(fixture.hook.materialSummary.resolvePlayheadResultTime(Number.NaN, null)).toBe(0);
  } finally {
    await fixture.cleanup();
  }
});

it('maps material export errors, recovers from blockers on retry, and reports cleanup failure', async () => {
  const { ReviewMaterialExportError } =
    await import('../../workflows/video-review/material-export');
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  });
  const cases = [
    ['empty-range', 'gallery.videoReview.exportRangeEmpty'],
    ['duration-limit', 'gallery.videoReview.exportAnimationTooLong'],
    ['invalid-time', 'gallery.videoReview.exportMaterialInvalidTime'],
    ['canvas-unavailable', 'gallery.videoReview.exportMaterialCanvasUnavailable'],
    ['encoding-failed', 'gallery.videoReview.exportMaterialEncodingFailed'],
  ] as const;

  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    for (const [code, key] of cases) {
      mocks.exportMaterial.mockRejectedValueOnce(new ReviewMaterialExportError(code, code));
      await act(async () => fixture.hook.exportMaterial({ kind: 'frame', time: 1 }));
      expect(fixture.hook.failed).toBe(true);
      expect(fixture.hook.failureDetail).toBe(translate(key));
    }

    // Asset blocker clears on retryAssetAvailability and allows a subsequent retry
    mocks.exportMaterial.mockRejectedValueOnce(new QuickEditExportUnavailable(['asset-missing']));
    await act(async () => fixture.hook.exportMaterial({ kind: 'frame', time: 1 }));
    expect(fixture.hook.blocked).toEqual(['asset-missing']);
    act(() => fixture.hook.retryAssetAvailability());
    expect(fixture.hook.blocked).toBeNull();

    // Deferred retry exercises single-flight guard, progress updates, and download cleanup error
    let resolveMaterial!: (value: unknown) => void;
    mocks.exportMaterial.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMaterial = resolve;
        })
    );
    const png = new File(['png'], 'clip-frame.png', { type: 'image/png' });
    let pending!: Promise<void>;
    await act(async () => {
      pending = fixture.hook.exportMaterial({ kind: 'frame', time: 1 });
      await Promise.resolve();
    });
    const callCount = mocks.exportMaterial.mock.calls.length;
    await act(async () => fixture.hook.exportMaterial({ kind: 'frame', time: 2 }));
    expect(mocks.exportMaterial).toHaveBeenCalledTimes(callCount);
    act(() => mocks.exportMaterial.mock.lastCall![0].onProgress(0.65));
    expect(fixture.hook.progress).toBe(65);
    await act(async () => {
      resolveMaterial({
        file: png,
        receipt: { filename: png.name, mediaId: null },
        dimensions: { width: 160, height: 90 },
      });
      await pending;
    });
    expect(fixture.hook.completion).toEqual({ destination: 'download', mediaId: null });
    const cleanupError = mocks.download.mock.lastCall![3];
    act(() => cleanupError(new Error('cleanup failed')));
    expect(fixture.hook.completion).toBeNull();
    expect(fixture.hook.failed).toBe(true);

    // Cancelling an in-flight material export leaves no failure or completion
    let rejectAbort!: (error: Error) => void;
    mocks.exportMaterial.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectAbort = reject;
        })
    );
    await act(async () => {
      pending = fixture.hook.exportMaterial({ kind: 'frame', time: 1 });
      await Promise.resolve();
    });
    act(() => fixture.hook.cancel());
    expect(mocks.exportMaterial.mock.lastCall![0].signal.aborted).toBe(true);
    await act(async () => {
      rejectAbort(new DOMException('aborted', 'AbortError'));
      await pending;
    });
    expect(fixture.hook.failed).toBe(false);
    expect(fixture.hook.completion).toBeNull();
    expect(fixture.hook.phase).toBe('idle');
  } finally {
    await fixture.cleanup();
  }
});

it('maps enhancement failure detail codes and preview refusal paths', async () => {
  expect(enhancementFailureDetail('unavailable')).toBe(
    translate('videoEditor.exportDialog.detailEnhancementUnavailable')
  );
  expect(enhancementFailureDetail('initialization-failed')).toBe(
    translate('videoEditor.exportDialog.detailEnhancementInitFailed')
  );
  expect(enhancementFailureDetail('busy')).toBe(
    translate('videoEditor.exportDialog.detailEnhancementFailed')
  );

  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  });
  const selection = { kind: 'range' as const, start: 0, end: 2 };
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));

    // Preview while an export is active rejects immediately
    let resolveExport!: (value: unknown) => void;
    mocks.export.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveExport = resolve;
        })
    );
    let activeExport!: Promise<void>;
    await act(async () => {
      activeExport = fixture.hook.start();
      await Promise.resolve();
    });
    await expect(
      fixture.hook.renderSelectionPreview(selection, { signal: new AbortController().signal })
    ).rejects.toThrow('Review renderer is currently unavailable.');
    await act(async () => {
      resolveExport({
        file: new File(['copy'], 'copy.webm'),
        receipt: { filename: 'copy.webm', mediaId: null },
      });
      await activeExport;
    });

    // Preview with an unavailable plan rejects with QuickEditExportUnavailable
    await act(async () =>
      fixture.hook.setRenderSettings({
        quality: 'HIGH',
        frameRate: 30,
        format: 'webm',
        codec: 'avc',
      })
    );
    await expect(
      fixture.hook.renderSelectionPreview(selection, { signal: new AbortController().signal })
    ).rejects.toBeInstanceOf(QuickEditExportUnavailable);

    // Restoring valid settings and aborting after render resolves releases the output
    await act(async () =>
      fixture.hook.setRenderSettings({
        quality: 'HIGH',
        frameRate: 30,
        format: 'webm',
        codec: 'vp9',
      })
    );
    let resolvePreview!: (value: unknown) => void;
    const release = vi.fn();
    mocks.export.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePreview = resolve;
        })
    );
    const previewController = new AbortController();
    let previewPending!: ReturnType<typeof fixture.hook.renderSelectionPreview>;
    await act(async () => {
      previewPending = fixture.hook.renderSelectionPreview(selection, {
        signal: previewController.signal,
      });
      await Promise.resolve();
    });
    previewController.abort(new DOMException('cancelled', 'AbortError'));
    resolvePreview({
      file: new File(['p'], 'p.webm'),
      receipt: { filename: 'p.webm', mediaId: null },
      release,
    });
    await expect(previewPending).rejects.toMatchObject({ name: 'AbortError' });
    expect(release).toHaveBeenCalledOnce();

    // prepareReviewExporter propagates inner errors and unadmitted preview calls
    mocks.export.mockRejectedValueOnce(new Error('preview boom'));
    const prepared = prepareReviewExporter(
      fixture.hook,
      async (action) => action(),
      async () => {},
      () => {}
    );
    await expect(
      prepared.renderSelectionPreview(selection, { signal: new AbortController().signal })
    ).rejects.toThrow('preview boom');

    const denied = prepareReviewExporter(
      fixture.hook,
      async () => undefined,
      async () => {},
      () => {}
    );
    await expect(
      denied.renderSelectionPreview(selection, { signal: new AbortController().signal })
    ).rejects.toThrow('Preview was not admitted.');
  } finally {
    await fixture.cleanup();
  }
});

it('handles unavailable download plan, current cleanup failure, and URL-backed direct download', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  });
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    await act(async () =>
      fixture.hook.setRenderSettings({
        quality: 'HIGH',
        frameRate: 30,
        format: 'webm',
        codec: 'avc',
      })
    );
    await act(async () => fixture.hook.download());
    expect(fixture.hook.blocked).toEqual(['video-encoder']);
    expect(mocks.download).not.toHaveBeenCalled();

    // Current download cleanup error dismisses completion and marks failure
    await act(async () =>
      fixture.hook.setRenderSettings({
        quality: 'HIGH',
        frameRate: 30,
        format: 'webm',
        codec: 'vp9',
      })
    );
    mocks.export.mockResolvedValueOnce({
      file: new File(['copy'], 'copy.webm'),
      receipt: { filename: 'copy.webm', mediaId: null },
    });
    await act(async () => fixture.hook.start('download'));
    expect(fixture.hook.completion).toEqual({ destination: 'download', mediaId: null });
    const cleanupError = mocks.download.mock.lastCall![3];
    act(() => cleanupError(new Error('active cleanup failed')));
    expect(fixture.hook.completion).toBeNull();
    expect(fixture.hook.failed).toBe(true);
  } finally {
    await fixture.cleanup();
  }

  // URL-backed ConnectedOriginal downloads directly through an anchor element
  const urlFixture = setup();
  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  urlFixture.resource.file = {
    url: 'blob:connected-source',
    name: 'clip.webm',
    type: 'video/webm',
    size: 5,
    index: {
      duration: 6,
      boundaries: [0, 2, 4, 6],
      videoCodec: 'vp8',
      audioCodec: null,
      container: 'webm',
      rotation: 0,
      processedVideoCodec: 'vp9',
    },
  };
  try {
    await act(async () => urlFixture.root.render(<urlFixture.Harness />));
    await act(async () => urlFixture.hook.download());
    expect(clickSpy).toHaveBeenCalledOnce();
    expect(urlFixture.hook.completion).toEqual({ destination: 'download', mediaId: null });
  } finally {
    clickSpy.mockRestore();
    await urlFixture.cleanup();
  }
});

it('delegates start, material export, preview, and mapped error codes to a connected VideoClient', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  });
  let currentStatus: ExportStatus | null = {
    id: 'job-fail',
    version: 'v1',
    request: { destination: 'download', material: { kind: 'frame', time: 1 } },
    phase: 'failed',
    progress: 0,
    estimate: null,
    errorCode: 'encoding-failed',
  };
  const call = vi.fn(async (input: unknown) => {
    const req = input as { kind: string; input?: unknown; id?: string };
    if (req.kind === 'video-status') return currentStatus;
    if (req.kind === 'video-file') return { id: 'grant-1' };
    if (req.kind === 'video-start') {
      const payload = req.input as ExportStatus['request'];
      if (payload.destination === 'preview') {
        return {
          id: 'job-preview',
          version: 'v1',
          request: payload,
          phase: 'ready',
          progress: 100,
          estimate: null,
          receipt: {
            videoPackets: 10,
            audioPackets: 0,
            resultDuration: 2,
            audioRanges: [],
            revision: 1,
            mediaId: null,
            filename: 'preview.webm',
            createdAt: 1,
          },
          dimensions: { width: 160, height: 90 },
        } satisfies ExportStatus;
      }
      return {
        id: 'job-started',
        version: 'v1',
        request: payload,
        phase: 'exporting',
        progress: 0,
        estimate: null,
      } satisfies ExportStatus;
    }
    return null;
  });
  const client: VideoClient = {
    version: () => 'v1',
    call: call as VideoClient['call'],
  };
  fixture.resource.video = client;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(new Blob(['preview-bytes']), { status: 200 }))
  );
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    expect(fixture.hook.failureDetail).toBe(
      translate('gallery.videoReview.exportMaterialEncodingFailed')
    );
    expect(fixture.hook.desktop).toBeUndefined();

    await act(async () => fixture.hook.start());
    expect(call).toHaveBeenCalledWith({
      kind: 'video-start',
      input: expect.objectContaining({ destination: 'gallery' }),
    });

    await act(async () => fixture.hook.exportMaterial({ kind: 'frame', time: 1 }));
    expect(call).toHaveBeenCalledWith({
      kind: 'video-start',
      input: { destination: 'download', material: { kind: 'frame', time: 1 } },
    });

    let previewResult!: Awaited<ReturnType<typeof fixture.hook.renderSelectionPreview>>;
    await act(async () => {
      previewResult = await fixture.hook.renderSelectionPreview(
        { kind: 'range', start: 0, end: 2 },
        { signal: new AbortController().signal }
      );
    });
    expect(previewResult.receipt.filename).toBe('preview.webm');
    expect(previewResult.outputDimensions).toEqual({ width: 160, height: 90 });
    expect(fixture.hook.previewActive).toBe(false);

    // Unknown error code falls through to null failureDetail
    currentStatus = {
      ...currentStatus,
      id: 'job-unknown',
      errorCode: 'unrecognized-code',
    };
    await act(async () => {
      window.dispatchEvent(new Event('sniptale-video-status'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fixture.hook.failureDetail).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

it('pauses and flushes before reading the current Desktop revision and refuses a blocked save', async () => {
  const fixture = setup();
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    const steps: string[] = [];
    const pause = () => {
      steps.push('pause');
    };
    const flush = async () => {
      steps.push('flush');
    };
    const exporter = prepareReviewExporter(fixture.hook, async (run) => run(), flush, pause);
    expect(exporter.desktop).toBeDefined();
    const state = fixture.resource.session.getSnapshot();
    const spy = vi.spyOn(fixture.resource.session, 'getSnapshot');
    spy.mockImplementationOnce(() => {
      steps.push('read');
      return state;
    });
    try {
      expect(await exporter.desktop?.save()).toBe(state.snapshot);
      expect(steps).toEqual(['pause', 'flush', 'read']);
    } finally {
      spy.mockRestore();
    }
    const blocked = prepareReviewExporter(fixture.hook, async () => undefined, flush, pause);
    await expect(blocked.desktop?.save()).rejects.toThrow('stale');
    expect(mocks.export).not.toHaveBeenCalled();
  } finally {
    await fixture.cleanup();
  }
});

it('refuses a small size target before starting and sends only the recovered intent', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  }, true);
  mocks.index.mockResolvedValue({
    duration: 6,
    boundaries: [0, 2, 4, 6],
    videoCodec: 'vp8',
    audioCodec: 'opus',
    container: 'webm',
    rotation: 0,
    outputAudioCodecs: { webm: 'opus', mp4: null },
    outputCodecs: { webm: ['vp9', 'vp8'], mp4: ['avc'] },
  });
  const result = {
    file: new File(['copy'], 'copy.webm'),
    receipt: { filename: 'copy.webm', mediaId: 'copy' },
  };
  mocks.export.mockResolvedValue(result);
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    const select = fixture.host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.renderProfile.label')}"]`
    )!;
    await act(async () => select.click());
    const options = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    expect(options).toHaveLength(6);
    await act(async () => options[5]!.click());
    expect(fixture.hook.profile?.preset).toBe('size');
    await act(async () => fixture.hook.profile!.setTargetBytes(60000));
    expect(fixture.host.textContent).toContain(
      translate('gallery.videoReview.renderProfile.budget')
    );
    expect(fixture.hook.plan().kind).toBe('unavailable');
    expect(fixture.hook.plan({ kind: 'range', start: 2, end: 4 }).kind).toBe('ready');
    await act(async () => fixture.hook.start());
    await act(async () => fixture.hook.download());
    expect(mocks.export).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
    await act(async () => fixture.hook.profile!.setTargetBytes(240000));
    expect(fixture.hook.profile?.effective.videoBitrate).toBeGreaterThan(0);
    expect(fixture.hook.renderSettings).toEqual({ frameRate: 0 });
    await act(async () => fixture.hook.start());
    expect(mocks.export).toHaveBeenCalledTimes(1);
    expect(mocks.export.mock.lastCall![0]).toMatchObject({
      destination: 'gallery',
      render: { preset: 'size', targetBytes: 240000 },
    });
    expect(mocks.export.mock.lastCall![0].renderSettings).toEqual({ frameRate: 0 });
  } finally {
    await fixture.cleanup();
  }
});

const pairSelection = { kind: 'range', start: 2, end: 4 } as const;
const trialProfiles = [
  { version: 1, preset: 'balanced', settings: { frameRate: 0 } },
  { version: 1, preset: 'size', targetBytes: 200000, settings: { frameRate: 30 } },
] as const;
const sample = (name: string, revision = 1) => ({
  file: new File([name], name),
  receipt: { revision, videoReencoded: true, filename: name, mediaId: null },
});

it('pins one snapshot for both encoded samples and never publishes a partial comparison', async () => {
  const fixture = setup((advanced) => {
    advanced.ui.mode = 'advanced';
  });
  const first = Promise.withResolvers<ReturnType<typeof sample>>();
  const second = Promise.withResolvers<ReturnType<typeof sample>>();
  const controller = new AbortController();
  const options = { signal: controller.signal, compare: trialProfiles, onProgress: vi.fn() };
  mocks.export.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    let pending!: ReturnType<typeof fixture.hook.renderSelectionPreview>;
    await act(async () => {
      pending = fixture.hook.renderSelectionPreview(pairSelection, options);
    });
    expect(mocks.export).toHaveBeenCalledOnce();
    const a = mocks.export.mock.calls[0]![0];
    expect(a).toMatchObject({
      destination: 'preview',
      selection: pairSelection,
      render: { preset: 'balanced' },
      renderSettings: { frameRate: 0, quality: 'HIGH' },
    });
    a.onProgress(0.7);
    expect(options.onProgress).toHaveBeenCalledWith(35);
    await act(async () => {
      first.resolve(sample('A.webm'));
    });
    expect(fixture.hook.previewActive).toBe(true);
    expect(mocks.export).toHaveBeenCalledTimes(2);
    const b = mocks.export.mock.calls[1]![0];
    expect(b.snapshot).toBe(a.snapshot);
    expect(b.renderSettings).toEqual({ frameRate: 30 });
    expect(b.render).toEqual({ preset: 'size', targetBytes: 200000 });
    expect(b.selection).toBe(a.selection);
    b.onProgress(0.5);
    expect(options.onProgress).toHaveBeenLastCalledWith(75);
    await act(async () => {
      second.resolve(sample('B.webm'));
      expect(await pending).toMatchObject({
        receipt: { filename: 'A.webm' },
        comparison: { profiles: trialProfiles, second: { receipt: { filename: 'B.webm' } } },
      });
    });
    expect(fixture.hook.result).toBeNull();
    expect(fixture.hook.renderSettings).toEqual({ frameRate: 0 });
    expect(mocks.download).not.toHaveBeenCalled();

    const attempt = () => fixture.hook.renderSelectionPreview(pairSelection, options);
    await act(async () => {
      mocks.export.mockResolvedValueOnce({ ...sample('copied.webm'), receipt: { revision: 1 } });
      await expect(attempt()).rejects.toThrow('unavailable');
      expect(mocks.export).toHaveBeenCalledTimes(3);
      mocks.export
        .mockResolvedValueOnce(sample('a.webm'))
        .mockRejectedValueOnce(new QuickEditExportUnavailable(['privacy-disabled']));
      await expect(attempt()).rejects.toMatchObject({ reasons: ['privacy-disabled'] });
      mocks.export.mockResolvedValueOnce(sample('stale.webm', 2));
      await expect(attempt()).rejects.toThrow('stale');
      mocks.export.mockImplementationOnce(() => {
        controller.abort();
        return sample('obsolete.webm');
      });
      await expect(attempt()).rejects.toMatchObject({ name: 'AbortError' });
    });
    expect(mocks.export).toHaveBeenCalledTimes(7);
    expect(fixture.hook.result).toBeNull();
    expect(fixture.hook.previewActive).toBe(false);
  } finally {
    await fixture.cleanup();
  }
});

it('preserves the approved size choice while wrapping the Gallery save action', async () => {
  const fixture = setup();
  try {
    await act(async () => fixture.root.render(<fixture.Harness />));
    const { desktop } = fixture.hook;
    if (!desktop) throw Error('Expected Gallery');
    const size = {
      target: { aggregateId: 'recording:local', generation: 'g', revision: 3 },
      plan: {
        profileId: 'webcodecs-avc-aac',
        width: 1920,
        height: 1080,
        durationUs: 30000000,
        fps: { numerator: 30, denominator: 1 },
        videoMode: 'render',
        audioMode: 'copy',
        preset: 'size',
        presetVersion: 1,
        targetBytes: 8388608,
      },
      inspect: vi.fn(),
    } as const;
    const wrapped = prepareReviewExporter(
      { ...fixture.hook, desktop: { ...desktop, size } },
      async (run) => run(),
      async () => undefined,
      () => undefined
    );
    expect(wrapped.desktop?.size).toBe(size);
    expect(wrapped.desktop?.save).not.toBe(desktop.save);
    expect(await wrapped.desktop?.save()).toBe(desktop.snapshot);
    expect(size.inspect).not.toHaveBeenCalled();
  } finally {
    await fixture.cleanup();
  }
});
