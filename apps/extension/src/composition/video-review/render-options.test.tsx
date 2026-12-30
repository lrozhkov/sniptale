// @vitest-environment jsdom

import { createReviewMixCache } from '../../workflows/video-review/mix-cache';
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
import { ReviewRenderOptions } from './render-options';
import { ReviewInspectorPresentation } from './inspector-sections';
import { translate } from '../../platform/i18n';

type Exporter = Parameters<typeof ReviewRenderOptions>[0]['exporter'];

function createExporter(): Exporter {
  return {
    mixCache: createReviewMixCache(),
    hasBookends: false,
    sourceVideoAvailable: false,
    presentationDuration: null,
    index: {
      duration: 12,
      boundaries: [0, 12],
      container: 'mp4',
      videoCodec: 'avc',
      audioCodec: null,
      rotation: 0,
      processedVideoCodec: 'avc',
      outputCodecs: { mp4: ['avc', 'hevc'], webm: ['vp9', 'av1'] },
    },
    indexing: false,
    timeEstimate: null,
    checkingCodecs: false,
    phase: 'idle',
    previewActive: false,
    progress: 0,
    failed: false,
    failureDetail: null,
    blocked: [],
    cameraConflicts: [],
    result: null,
    completion: null,
    dismissCompletion: vi.fn(),
    plan: () => ({ kind: 'ready', video: 'render', audio: 'copy', reasons: [] }),
    renderSettings: { frameRate: 0, quality: 'HIGH' },
    setRenderSettings: vi.fn(),
    sizeEstimate: {
      kind: 'ready',
      estimate: { bytes: 1000000, lowerBytes: 750000, upperBytes: 1350000, sampledSeconds: 2 },
    },
    setSizeEstimateVisible: vi.fn(),
    start: vi.fn(async () => {}),
    exportMaterial: vi.fn(async () => {}),
    materialSummary: {
      resultDuration: 12,
      mainResultDuration: 12,
      hasAudioSources: false,
      hasMainAudioSources: false,
      resolveFrameDimensions: () => ({ width: 1280, height: 720, supported: true }),
      resolveAnimationDimensions: () => ({ width: 1280, height: 720, supported: true }),
      resolvePlayheadResultTime: (source, result) => result ?? source,
    },
    retryAssetAvailability: vi.fn(),
    downloadSelection: vi.fn(async () => {}),
    renderSelectionPreview: vi.fn(async () => ({
      file: new File(['preview'], 'preview.webm'),
      receipt: {
        videoPackets: 0,
        audioPackets: 0,
        resultDuration: 0,
        audioRanges: [],
        revision: 1,
        mediaId: null,
        filename: 'preview.webm',
        createdAt: 1,
      },
    })),
    cancel: vi.fn(),
    download: vi.fn(async () => {}),
  };
}

it('shows basic settings directly and reveals encoding without a second tab bar', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const exporter = createExporter();
  const render = (value: 'sections' | 'all') =>
    act(async () =>
      root.render(
        <ReviewInspectorPresentation value={value}>
          <ReviewRenderOptions exporter={exporter} busy={false} />
        </ReviewInspectorPresentation>
      )
    );
  const field = (label: string) => host.querySelector(`[aria-label="${label}"]`);
  try {
    for (const mode of ['sections', 'all'] as const) {
      await render(mode);
      expect(host.querySelector('[role="tablist"]')).toBeNull();
      const details = host.querySelector<HTMLDetailsElement>(
        '[data-ui="gallery.videoReview.profileDetails"] details'
      )!;
      expect(details.open).toBe(false);
      expect(field(translate('gallery.videoReview.exportQuality'))?.closest('details')).toBeNull();
      expect(field(translate('gallery.videoReview.exportCodec'))?.closest('details')).toBe(details);
      await act(async () => details.querySelector('summary')!.click());
      expect(details.open).toBe(true);
      expect(field(translate('gallery.videoReview.exportQuality'))).not.toBeNull();
      await act(async () => details.querySelector('summary')!.click());
    }
    expect(exporter.setRenderSettings).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('applies export frame rate and quality options without adding section dividers', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const exporter = createExporter();
  try {
    await act(async () =>
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewRenderOptions exporter={exporter} busy={false} />
        </ReviewInspectorPresentation>
      )
    );
    expect(exporter.setSizeEstimateVisible).toHaveBeenCalledWith(true);
    expect(host.querySelector('[data-ui="video.exportSizeEstimate"]')?.textContent).toContain('≈');
    await act(async () =>
      host
        .querySelector<HTMLElement>('[data-ui="gallery.videoReview.profileDetails"] summary')!
        .click()
    );
    const [format, resolution, rate, quality, codec] = host.querySelectorAll<HTMLButtonElement>(
      '[aria-haspopup="listbox"]'
    );
    const choose = async (control: HTMLButtonElement, index: number) => {
      await act(async () => control.click());
      await act(async () =>
        document.querySelectorAll<HTMLButtonElement>('[role="option"]')[index]!.click()
      );
    };
    await choose(format!, 1);
    expect(exporter.setRenderSettings).toHaveBeenLastCalledWith({
      frameRate: 0,
      quality: 'HIGH',
      format: 'webm',
      codec: 'vp9',
    });
    await choose(codec!, 1);
    expect(exporter.setRenderSettings).toHaveBeenLastCalledWith({
      frameRate: 0,
      quality: 'HIGH',
      codec: 'hevc',
    });
    await choose(resolution!, 1);
    expect(exporter.setRenderSettings).toHaveBeenLastCalledWith({
      frameRate: 0,
      quality: 'HIGH',
      resolution: expect.any(String),
    });
    await act(async () => rate!.click());
    const rates = document.querySelectorAll<HTMLButtonElement>('[role="option"]');
    expect(rates).toHaveLength(4);
    await act(async () => rates[1]!.click());
    expect(exporter.setRenderSettings).toHaveBeenLastCalledWith({
      frameRate: 24,
      quality: 'HIGH',
      frameRateMode: 'constant',
    });
    await act(async () => rate!.click());
    await act(async () =>
      document.querySelectorAll<HTMLButtonElement>('[role="option"]')[3]!.click()
    );
    expect(exporter.setRenderSettings).toHaveBeenLastCalledWith({
      frameRate: 60,
      quality: 'HIGH',
      frameRateMode: 'constant',
    });
    await act(async () => quality!.click());
    await act(async () =>
      document.querySelectorAll<HTMLButtonElement>('[role="option"]')[1]!.click()
    );
    expect(exporter.setRenderSettings).toHaveBeenLastCalledWith({
      frameRate: 0,
      quality: 'LOW',
    });
    const enhancement = host.querySelector<HTMLButtonElement>(
      '[data-ui="video.exportDetailEnhancement"] button[aria-haspopup="listbox"]'
    )!;
    await act(async () => enhancement.click());
    const sharpen = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
      (option) =>
        option.textContent === translate('videoEditor.exportDialog.detailEnhancementBicubic')
    )!;
    await act(async () => sharpen.click());
    expect(exporter.setRenderSettings).toHaveBeenLastCalledWith({
      frameRate: 0,
      quality: 'HIGH',
      detailEnhancement: 'bicubic-sharpen',
    });
    const webm = {
      ...exporter,
      sourceVideoAvailable: true,
      renderSettings: { frameRate: 0, format: 'webm', codec: 'vp9' } as const,
    };
    await act(async () =>
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewRenderOptions exporter={webm} busy={false} />
        </ReviewInspectorPresentation>
      )
    );
    await choose(codec!, 1);
    expect(exporter.setRenderSettings).toHaveBeenLastCalledWith({
      frameRate: 0,
      format: 'webm',
      codec: 'av1',
    });
    await choose(format!, 0);
    expect(exporter.setRenderSettings).toHaveBeenLastCalledWith({ frameRate: 0, format: 'mp4' });
    const missingEncoder = {
      ...webm,
      index: { ...webm.index!, outputCodecs: { mp4: [], webm: ['vp9' as const] } },
      renderSettings: { ...webm.renderSettings, quality: 'LOW' as const },
    };
    await act(async () =>
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewRenderOptions exporter={missingEncoder} busy={false} />
        </ReviewInspectorPresentation>
      )
    );
    await choose(format!, 0);
    expect(exporter.setRenderSettings).toHaveBeenLastCalledWith({
      frameRate: 0,
      quality: 'LOW',
      format: 'mp4',
    });
    const copyOnly = {
      ...webm,
      index: {
        ...exporter.index!,
        container: 'webm' as const,
        videoCodec: 'av1' as const,
        outputCodecs: { mp4: [], webm: ['vp9' as const] },
      },
    };
    await act(async () =>
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewRenderOptions exporter={copyOnly} busy={false} />
        </ReviewInspectorPresentation>
      )
    );
    await choose(codec!, 0);
    expect(exporter.setRenderSettings).toHaveBeenLastCalledWith({ frameRate: 0, format: 'webm' });
    await act(async () =>
      root.render(
        <ReviewInspectorPresentation value="all">
          <ReviewRenderOptions exporter={exporter} busy />
        </ReviewInspectorPresentation>
      )
    );
    expect(rate!.disabled).toBe(true);
    expect(enhancement.disabled).toBe(true);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('offers local presets outside connected sessions and disables changes during export', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const exporter = createExporter();
  const profile: NonNullable<Exporter['profile']> = {
    library: { capture: vi.fn(), apply: vi.fn() },
    preset: 'size',
    setPreset: vi.fn(),
    targetBytes: 120000,
    setTargetBytes: vi.fn(),
    reset: vi.fn(),
    modified: true,
    budgetTooSmall: false,
    effective: { frameRate: 0, videoBitrate: 50000, format: 'mp4' },
  };
  const button = (label: string) =>
    host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  const library = translate('gallery.videoReview.renderProfile.library');
  const reset = translate('gallery.videoReview.renderProfile.reset');
  try {
    await act(async () =>
      root.render(<ReviewRenderOptions exporter={{ ...exporter, profile }} busy={false} />)
    );
    expect(button(library)?.disabled).toBe(false);
    expect(host.textContent).toContain(translate('gallery.videoReview.renderProfile.approximate'));
    await act(async () => button(reset)!.click());
    expect(profile.reset).toHaveBeenCalledOnce();
    const defaults = { ...profile, modified: false };
    await act(async () =>
      root.render(
        <ReviewRenderOptions exporter={{ ...exporter, profile: defaults }} busy={false} />
      )
    );
    expect(button(reset)).toBeNull();
    expect(button(library)?.disabled).toBe(false);
    expect(host.textContent).not.toContain(translate('gallery.videoReview.renderProfile.modified'));
    await act(async () =>
      root.render(<ReviewRenderOptions exporter={{ ...exporter, profile }} busy />)
    );
    expect(button(library)?.disabled).toBe(true);
    expect(button(reset)?.disabled).toBe(true);
    const connected = { ...profile, library: undefined, budgetTooSmall: true };
    await act(async () =>
      root.render(
        <ReviewRenderOptions exporter={{ ...exporter, profile: connected }} busy={false} />
      )
    );
    expect(button(library)).toBeNull();
    expect(button(reset)?.disabled).toBe(false);
    expect(host.textContent).toContain(translate('gallery.videoReview.renderProfile.budget'));
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
