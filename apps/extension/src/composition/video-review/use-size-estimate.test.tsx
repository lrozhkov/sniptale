// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import type { LoadedReview } from './use-session';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { useReviewSizeEstimate, withReviewProbe } from './use-size-estimate';
const mocks = vi.hoisted(() => ({ estimate: vi.fn() }));
vi.mock('../../workflows/video-review/estimate-size', () => ({
  estimateReviewExportSize: mocks.estimate,
}));

it.each(['overlays', 'zoom', 'audio', 'annotationEffects'] as const)(
  'invalidates %s estimates for local UI edits with autosave disabled',
  async (toggle) => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.estimate
      .mockReset()
      .mockResolvedValue({ bytes: 100, lowerBytes: 75, upperBytes: 135, sampledSeconds: 1 });
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = 'advanced';
    const source = { duration: 6, width: 160, height: 90, mimeType: 'video/webm', size: 5 };
    const snapshot = {
      workspace: {
        aggregateId: 'recording:r',
        sourceAssetId: 'original',
        formatVersion: 1 as const,
        source,
        revision: 1,
        cursor: 0,
        history: [],
        advanced,
        createdAt: 1,
        updatedAt: 1,
      },
      draft: null,
    };
    const resource: LoadedReview = {
      source,
      snapshot,
      file: new File(['video'], 'clip.webm'),
      filename: 'clip.webm',
      telemetry: null,
      url: 'blob:original',
      session: createVideoReviewSession(snapshot),
    };
    resource.session.setAutosaveEnabled(false);
    const originalDocument = resource.session.getSnapshot().document;
    const root = createRoot(document.createElement('div'));
    let state!: ReturnType<typeof useReviewSizeEstimate>;
    let frameRate: 30 | 60 = 30;
    function Harness() {
      state = useReviewSizeEstimate({
        resource,
        context: 'unchanged-revision-1',
        enabled: true,
        index: {
          duration: 6,
          boundaries: [0, 6],
          container: 'webm',
          videoCodec: 'vp9',
          audioCodec: null,
          rotation: 0,
          width: 160,
          height: 90,
          frameRate: 30,
        },
        renderSettings: {
          codec: 'vp9',
          frameRate,
          quality: 'HIGH',
        },
      });
      return null;
    }
    try {
      await act(async () => root.render(<Harness />));
      await act(async () => state.setVisible(true));
      await act(async () => vi.advanceTimersByTimeAsync(1000));
      expect(state.status?.kind).toBe('ready');
      const input = mocks.estimate.mock.lastCall![0];
      expect(input.advanced.focusTimeline).toEqual(input.captionTimeMap);
      expect(input.cursorFacts).toEqual({ facts: null, source });
      expect(input.clickCues).toEqual([]);
      expect(input.keyCues).toEqual([]);
      const bytes = new Blob(['protected private image'], { type: 'image/png' });
      const read = vi
        .spyOn(resource.session, 'readAnnotationResource')
        .mockResolvedValueOnce(bytes);
      expect(await input.readProjectAsset('project-asset:local')).toBe(bytes);
      expect(read).toHaveBeenCalledWith('project-asset:local', expect.any(AbortSignal));
      expect(resource.session.getSnapshot().snapshot.workspace.revision).toBe(1);
      expect(resource.session.getSnapshot().document).toEqual(originalDocument);
      const updated = structuredClone(resource.session.getSnapshot().snapshot.workspace.advanced);
      if (toggle === 'overlays') updated.ui.overlaysVisible = !updated.ui.overlaysVisible;
      else updated.ui.tracks[toggle] = !updated.ui.tracks[toggle];
      await act(async () => {
        if (toggle === 'overlays') await resource.session.saveAdvanced(updated);
        else
          await resource.session.setTrackControl(toggle, {
            enabled: updated.ui.tracks[toggle] !== false,
          });
        root.render(<Harness />);
      });
      expect(resource.session.getSnapshot().snapshot.workspace.revision).toBe(1);
      expect(resource.session.getSnapshot().document.annotations).toEqual(
        originalDocument.annotations
      );
      expect(state.status?.kind).toBe('pending');
      await act(async () => vi.advanceTimersByTimeAsync(1000));
      expect(mocks.estimate).toHaveBeenCalledTimes(2);
      expect(mocks.estimate.mock.lastCall?.[0].advanced.ui).toEqual(
        resource.session.getSnapshot().snapshot.workspace.advanced.ui
      );
      expect(state.status?.kind).toBe('ready');
      frameRate = 60;
      await act(async () => root.render(<Harness />));
      expect(state.status?.kind).toBe('pending');
      await act(async () => vi.advanceTimersByTimeAsync(1000));
      expect(mocks.estimate).toHaveBeenCalledTimes(3);
      expect(mocks.estimate.mock.lastCall?.[0].renderSettings.frameRate).toBe(60);
      expect(state.status?.kind).toBe('ready');
    } finally {
      await act(async () => root.unmount());
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  }
);

it('requires montage media and releases the view even when sampling fails', async () => {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const source = { duration: 6, width: 160, height: 90, mimeType: 'video/webm', size: 5 };
  const snapshot = {
    workspace: {
      aggregateId: 'recording:m',
      sourceAssetId: 'original',
      formatVersion: 1 as const,
      source,
      revision: 1,
      cursor: 0,
      history: [],
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const index: Parameters<typeof withReviewProbe>[1] = {
    duration: 6,
    boundaries: [0, 6],
    container: 'webm' as const,
    videoCodec: 'vp9',
    audioCodec: null,
    rotation: 0,
    width: 160,
    height: 90,
    frameRate: 30,
  };
  const renderSettings: Parameters<typeof withReviewProbe>[2] = {
    codec: 'vp9' as const,
    frameRate: 30,
    quality: 'HIGH' as const,
    frameRateMode: 'constant' as const,
  };
  const session = createVideoReviewSession(snapshot);
  const signal = new AbortController().signal;

  const resource: LoadedReview = {
    source,
    snapshot,
    file: new File(['video'], 'clip.webm'),
    filename: 'clip.webm',
    telemetry: null,
    url: 'blob:original',
    session,
  };
  const base = session.getSnapshot();
  const state = { ...base, document: { ...base.document, sequence: sequenceFixture(6) } };
  const render = vi.fn(async () => {
    throw new Error('sample failed');
  });
  try {
    await expect(
      withReviewProbe(resource, index, renderSettings, signal, render, state)
    ).rejects.toThrow('Missing sequence media');
    expect(render).not.toHaveBeenCalled();
    const release = vi.fn();
    const bind = vi.fn().mockReturnValue({ release });
    const sequenceMedia = { bind, prepareInsert: vi.fn(), dispose: vi.fn() };
    await expect(
      withReviewProbe({ ...resource, sequenceMedia }, index, renderSettings, signal, render, state)
    ).rejects.toThrow('sample failed');
    expect(bind).toHaveBeenCalledWith(state.document.sequence, signal);
    expect(render).toHaveBeenCalledWith(expect.objectContaining({ montage: expect.any(Object) }));
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    await session.dispose();
  }
});

it('requests a connected size estimate without transferring a derived bitrate', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const root = createRoot(document.createElement('div'));
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const source = { duration: 6, width: 160, height: 90, mimeType: 'video/webm', size: 5 };
  const snapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'original',
      formatVersion: 1 as const,
      source,
      revision: 1,
      cursor: 0,
      history: [],
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const call = vi.fn().mockResolvedValue({
    bytes: 150000,
    lowerBytes: 100000,
    upperBytes: 180000,
    sampledSeconds: 2,
  });
  const resource: LoadedReview = {
    source,
    snapshot,
    file: new File(['video'], 'clip.webm'),
    filename: 'clip.webm',
    url: 'blob:original',
    telemetry: null,
    session: createVideoReviewSession(snapshot),
    video: { version: () => 'v1', call },
  };
  let state!: ReturnType<typeof useReviewSizeEstimate>;
  function Harness() {
    state = useReviewSizeEstimate({
      resource,
      context: 'version',
      enabled: true,
      index: {
        duration: 6,
        boundaries: [0, 6],
        container: 'webm',
        videoCodec: 'vp9',
        audioCodec: null,
        rotation: 0,
      },
      renderSettings: { frameRate: 30, videoBitrate: 150000, codec: 'vp9' },
      request: { settings: { frameRate: 30 }, render: { preset: 'size', targetBytes: 160000 } },
    });
    return null;
  }
  try {
    await act(async () => root.render(<Harness />));
    await act(async () => state.setVisible(true));
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(call).toHaveBeenCalledWith({
      kind: 'video-query',
      input: {
        action: 'estimate',
        settings: { frameRate: 30 },
        render: { preset: 'size', targetBytes: 160000 },
      },
    });
    expect(state.status?.kind).toBe('ready');
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
