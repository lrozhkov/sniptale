// @vitest-environment jsdom
import * as webcamSource from '../../workflows/video-review/webcam-source';
import * as previewStorage from '../persistence/quick-preview-preferences/storage';
import * as audioOutput from '../../workflows/video-review/audio-master';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import { VideoReview, useReviewPreviewInputs } from './index';
import {
  createEditorFixture,
  committedEditorFixtureProjection,
} from './editor-fixture.test-support';
import type {
  commitVideoWorkspaceWithProjection,
  saveVideoWorkspaceSnapshotWithProjection,
} from '../persistence/review-workspaces/store';
import { parseVideoWorkspace } from '../persistence/review-workspaces/parser';
import { reviewSessionPersistence } from '../../workflows/video-review/session-durable-access';
import { setLocalePreference, translate } from '../../platform/i18n';
import {
  loadCompositionCatalogFixture,
  prepareCompositionTranslations,
} from '../catalog-fixture.test-support';

vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadCompositionCatalogFixture>[0]) =>
    loadCompositionCatalogFixture(locale),
}));

vi.mock('../../platform/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../platform/i18n')>();
  return {
    ...actual,
    translate: (
      key: Parameters<typeof actual.translate>[0],
      locale?: Parameters<typeof actual.translate>[1]
    ) => (integration.useRealTranslations ? actual.translate(key, locale) : key),
  };
});

const averageSpeedField =
  'aside [data-review-ramp] input[aria-label="gallery.videoReview.rampAverage"]';

const integration = vi.hoisted(() => ({
  load: vi.fn(),
  audioAttached: vi.fn<() => void>(),
  index: vi.fn(),
  draft: vi.fn(),
  commit: vi.fn(),
  history: vi.fn(),
  read: vi.fn(),
  advanced: vi.fn(),
  snapshot: vi.fn(),
  download: vi.fn(),
  export: vi.fn(),
  measure: vi.fn(),
  editorRender: vi.fn(),
  inspectorRender: vi.fn(),
  laneRender: vi.fn(),
  previewRender: vi.fn(),
  timelineRender: vi.fn(),
  useRealTranslations: false,
  useSilentMediaFixture: false,
  presentationOpen: undefined as
    | ((
        input: Parameters<
          typeof import('../../workflows/video-review/presentation-main').createReviewPresentationMain
        >[0]
      ) => Promise<unknown>)
    | undefined,
  reportPreviewRaster: undefined as
    | ((size: { width: number; height: number } | null) => void)
    | undefined,
  registerSpeechFlush: undefined as
    | ((owner: { hasPending(): boolean; flush(): Promise<void | false> }) => () => void)
    | undefined,
}));
vi.mock('./use-review-audio-runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./use-review-audio-runtime')>();
  return {
    ...actual,
    useReviewEditorAudioRuntime: (
      props: Parameters<typeof actual.useReviewEditorAudioRuntime>[0]
    ) => {
      const runtime = actual.useReviewEditorAudioRuntime(
        integration.useSilentMediaFixture ? { ...props, silent: true } : props
      );
      return integration.useSilentMediaFixture ? { ...runtime, startPlayback: () => {} } : runtime;
    },
  };
});
vi.mock('./use-editor-state', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./use-editor-state')>();
  return {
    ...actual,
    useReviewEditorState: (...args: Parameters<typeof actual.useReviewEditorState>) => {
      integration.editorRender();
      const state = actual.useReviewEditorState(...args);
      integration.registerSpeechFlush = state.registerSpeechFlush;
      return state;
    },
  };
});
vi.mock('./inspector-binding', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./inspector-binding')>();
  return {
    ...actual,
    ReviewInspectorBinding: (props: Parameters<typeof actual.ReviewInspectorBinding>[0]) => {
      integration.inspectorRender();
      return actual.ReviewInspectorBinding(props);
    },
  };
});
vi.mock('./track-row', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./track-row')>();
  return {
    ...actual,
    ReviewTrackRow: (props: Parameters<typeof actual.ReviewTrackRow>[0]) => {
      if (props.track) integration.laneRender(props.track);
      return actual.ReviewTrackRow(props);
    },
  };
});
vi.mock('./preview-binding', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./preview-binding')>();
  return {
    ...actual,
    ReviewPreviewBinding: (props: Parameters<typeof actual.ReviewPreviewBinding>[0]) => {
      integration.previewRender();
      integration.reportPreviewRaster = props.onPreviewRaster;
      return actual.ReviewPreviewBinding(props);
    },
  };
});
vi.mock('../../workflows/video-review/presentation-main', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../workflows/video-review/presentation-main')>();
  return {
    ...actual,
    createReviewPresentationMain: (
      input: Parameters<typeof actual.createReviewPresentationMain>[0]
    ) =>
      integration.presentationOpen
        ? integration.presentationOpen(input)
        : actual.createReviewPresentationMain(input),
  };
});
vi.mock('./timeline-binding', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./timeline-binding')>();
  return {
    ...actual,
    ReviewTimelineBinding: (props: Parameters<typeof actual.ReviewTimelineBinding>[0]) => {
      integration.timelineRender();
      return actual.ReviewTimelineBinding(props);
    },
  };
});
vi.mock('../../workflows/video-review/export-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/export-lifecycle')>()),
  exportReviewedVideo: integration.export,
  measureReviewMix: integration.measure,
}));
vi.mock('../../workflows/video-review/media-index', () => ({
  inspectReviewMedia: integration.index,
  supportedReviewVideoCodecs: vi.fn(async (format: string) =>
    format === 'mp4' ? ['avc'] : ['vp9', 'vp8']
  ),
}));
vi.mock('../../workflows/video-review/source', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/source')>()),
  loadVideoReviewSource: integration.load,
  loadVideoReviewSequenceOpening: integration.load,
}));
vi.mock('../persistence/review-workspaces/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../persistence/review-workspaces/store')>()),
  saveVideoWorkspaceDraft: integration.draft,
  saveVideoWorkspaceAdvanced: integration.advanced,
  saveVideoWorkspaceSnapshot: integration.snapshot,
  saveVideoWorkspaceSnapshotWithProjection: async (
    args: Parameters<typeof saveVideoWorkspaceSnapshotWithProjection>[0]
  ) => committedEditorFixtureProjection(await integration.snapshot(args)),
  commitVideoWorkspace: integration.commit,
  commitVideoWorkspaceWithProjection: async (
    args: Parameters<typeof commitVideoWorkspaceWithProjection>[0]
  ) => committedEditorFixtureProjection(await integration.commit(args)),
  moveVideoWorkspaceHistory: integration.history,
  readVideoWorkspace: integration.read,
}));
vi.mock('../../workflows/video-review/audio-import', () => ({
  importReviewAudio: vi.fn(
    async (args: {
      attach(assetId: string, duration: number): Promise<void>;
      assertCurrentTarget(): void;
      signal: AbortSignal;
    }) => {
      args.signal.throwIfAborted();
      args.assertCurrentTarget();
      await args.attach('project-asset:drop', 2);
      integration.audioAttached();
    }
  ),
  importedAudioClip: (assetId: string, duration: number, atTime: number) => ({
    id: `audio-${assetId}`,
    assetId,
    timelineStart: atTime,
    sourceOffset: 0,
    duration,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  }),
}));
vi.mock('../../platform/media-utils/blob-download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/media-utils/blob-download')>()),
  downloadGalleryBlob: integration.download,
}));
vi.mock('../../features/video/project/cursor-motion/paint', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/video/project/cursor-motion/paint')>()),
  appleCursorDataUrl: () => 'data:image/png;base64,cursor',
}));

async function dragRange(
  host: HTMLElement,
  options: { lane?: 'zoomLane'; start?: number; end?: number } = {}
) {
  const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter'));
  vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(-gutter, 0, gutter + 400, 80)
  );
  Object.assign(plane, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  for (const [type, x] of [
    ['pointerdown', options.start ?? 100],
    ['pointermove', options.end ?? 200],
    ['pointerup', options.end ?? 200],
  ] as const)
    await act(async () =>
      (type === 'pointerdown'
        ? host.querySelector(`[data-ui="gallery.videoReview.${options.lane ?? 'sourceLane'}"]`)!
        : plane
      ).dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, button: 0 }))
    );
}

it('opens project audio from the meter and returns to the selected track without editing the lesson', async () => {
  const fixture = createEditorFixture(integration, { inspectorWidth: 360 });
  const master = audioOutput.createReviewMaster();
  const readings = new Set<() => void>();
  let reading = master.getSnapshot();
  vi.spyOn(audioOutput, 'createReviewMaster').mockReturnValue({
    ...master,
    getSnapshot: () => reading,
    subscribe(update) {
      readings.add(update);
      return () => readings.delete(update);
    },
  });
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 4],
    rotation: 0,
    container: 'webm',
    videoCodec: 'vp8',
    audioCodec: 'opus',
    processedAudioCodec: 'opus',
  });
  integration.measure.mockResolvedValue({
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
    mainStart: 0,
    mainDuration: 4,
  });
  const find = (key: string) =>
    fixture.host.querySelector<HTMLButtonElement>(`[data-ui="gallery.videoReview.${key}"]`);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();
    const header = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-header-track="text"] [data-review-track-select]'
    )!;
    await act(async () => header.click());
    const heading = () => fixture.host.querySelector('aside header h2')?.textContent;
    const previousHeading = heading();
    expect(previousHeading).toContain('gallery.videoReview.textTrack');
    const before = fixture.snapshot.workspace;
    const video = fixture.host.querySelector('video')!;
    const time = video.currentTime;
    expect(find('projectSound')).toBeNull();
    await act(async () => find('mixMeter')!.click());
    expect(find('projectSound')?.textContent).toContain('gallery.videoReview.mixNotMeasured');
    const automatic = find('projectSound')?.querySelector('[role="radiogroup"]');
    expect(automatic?.querySelectorAll('[role="radio"]')[1]?.getAttribute('aria-checked')).toBe(
      'false'
    );
    expect(fixture.button('mixMeasure').disabled).toBe(false);
    await fixture.click('mixMeasure');
    expect(find('projectSound')?.textContent).toContain('gallery.videoReview.mixQuiet');
    const counters = [
      integration.editorRender,
      integration.inspectorRender,
      integration.laneRender,
      integration.timelineRender,
    ];
    for (const counter of counters) counter.mockClear();
    for (const value of [0.2, 1.1, 0.3]) {
      const peak = { channel: 0, time: 1.5, value };
      reading = {
        ...reading,
        levels: [value],
        holds: [value],
        ...(value > 1 ? { peak, overload: peak } : {}),
      };
      act(() => readings.forEach((update) => update()));
    }
    expect(find('mixMeter')?.dataset['overload']).toBe('true');
    expect(find('projectSound')?.textContent).toContain('gallery.videoReview.mixOverload');
    for (const counter of counters) expect(counter).not.toHaveBeenCalled();
    await act(async () => {
      find('projectSound')!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        })
      );
    });
    expect(heading()).toBe(previousHeading);
    expect(document.activeElement).toBe(find('mixMeter'));
    expect(video.currentTime).toBe(time);
    expect(fixture.snapshot.workspace.history).toEqual(before.history);
    await act(async () => find('mixMeter')!.click());
    expect(find('projectSound')?.textContent).toContain('gallery.videoReview.mixQuiet');
    expect(integration.measure).toHaveBeenCalledTimes(1);
  } finally {
    integration.measure.mockReset();
    await fixture.cleanup();
  }
});

it.each(['ordinary playback', 'a freeze boundary'] as const)(
  'advances the real Gallery playhead across %s without rendering the editor, inspector or lanes per tick',
  async (scenario) => {
    // This fixture drives native video ticks, including the source clock during a freeze.
    const storage = previewStorage.createQuickPreviewPreferencesStorage({
      get: async () => ({
        [previewStorage.QUICK_PREVIEW_PREFERENCES_STORAGE_KEY]: { frameRate: 'current' },
      }),
      set: async () => undefined,
    });
    vi.spyOn(previewStorage, 'createQuickPreviewPreferencesStorage').mockReturnValueOnce(storage);
    const withFreeze = scenario === 'a freeze boundary';
    const fixture = createEditorFixture(
      integration,
      withFreeze
        ? {
            history: [
              {
                id: 'add-hold',
                at: 1,
                target: 'edit',
                before: null,
                after: {
                  id: 'held-frame',
                  kind: 'freeze',
                  start: 1,
                  end: 1,
                  requestedStart: 1,
                  requestedEnd: 1,
                  duration: 0.5,
                  frameTime: 0.98,
                  frameDuration: 0.04,
                },
              },
            ],
          }
        : undefined
    );
    integration.index.mockResolvedValue({
      duration: 4,
      boundaries: [0, 4],
      videoCodec: 'vp8',
      audioCodec: null,
      container: 'webm',
      rotation: 0,
    });
    // Advance the loading fallback and the media clock together, independent of host load.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // JSDOM cannot draw an HTMLVideoElement. Supply only the decoded pixels at capture.
    const owner = await import('./preview-presentation-frame');
    const capture = owner.captureReviewPreviewFrame;
    const raster = document.createElement('canvas');
    raster.width = 320;
    raster.height = 180;
    raster.getContext('2d')!.fillRect(0, 0, raster.width, raster.height);
    const frame = vi.spyOn(owner, 'captureReviewPreviewFrame').mockImplementation((args) =>
      capture({
        ...args,
        video: Object.assign(raster, {
          videoWidth: args.video.videoWidth,
          videoHeight: args.video.videoHeight,
          readyState: args.video.readyState,
          seeking: args.video.seeking,
        }) as unknown as HTMLVideoElement,
      })
    );
    integration.useSilentMediaFixture = true;
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    let frameId = 0;
    const frames = new Map<number, FrameRequestCallback>();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    const tick = async (video: HTMLVideoElement, time: number, mediaTime = time) => {
      await act(async () => {
        const elapsed = time * 1000 - now;
        now = time * 1000;
        await vi.advanceTimersByTimeAsync(elapsed);
        video.currentTime = mediaTime;
        video.dispatchEvent(new Event('timeupdate'));
        const callbacks = [...frames.values()];
        frames.clear();
        for (const callback of callbacks) callback(now);
      });
    };
    const counters = [
      integration.editorRender,
      integration.inspectorRender,
      integration.laneRender,
    ];
    const playhead = () =>
      fixture.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.rulerPlayhead"]')!;
    for (const counter of counters) counter.mockClear();
    try {
      await act(async () =>
        fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
      );
      await fixture.click('advancedEditing');
      await fixture.flush();
      const video = fixture.host.querySelector<HTMLVideoElement>(
        '[data-ui="gallery.videoReview.stage"] video'
      )!;
      Object.defineProperties(video, {
        duration: { value: 4 },
        readyState: { value: 4 },
        videoWidth: { value: 320 },
        videoHeight: { value: 180 },
      });
      await act(async () => {
        video.dispatchEvent(new Event('loadedmetadata'));
        video.dispatchEvent(new Event('canplay'));
      });

      expect(fixture.button('play').disabled).toBe(false);
      await fixture.click('play');
      expect(video.play).toHaveBeenCalled();
      // Let the first captured picture publish on the next animation frame before counting.
      if (withFreeze) await tick(video, 0.2);
      await tick(video, 0.25);
      expect(video.paused).toBe(false);
      for (const counter of counters) {
        expect(counter).toHaveBeenCalled();
        counter.mockClear();
      }
      const offset = () =>
        Number.parseFloat(playhead().style.transform.slice('translateX('.length));
      let previous = offset();
      const positions: [number, number][] = withFreeze
        ? [
            [0.5, 0.5],
            [0.75, 0.75],
            [1, 1],
            [1.25, 0.98],
            [1.45, 0.98],
            [1.65, 0.98],
            [1.8, 1.15],
          ]
        : [
            [0.5, 0.5],
            [0.75, 0.75],
            [1, 1],
            [1.25, 1.25],
            [1.5, 1.5],
          ];
      for (const [time, mediaTime] of positions) {
        await tick(video, time, mediaTime);
        const current = offset();
        expect(current).toBeGreaterThan(previous);
        previous = current;
      }
      expect(integration.editorRender).not.toHaveBeenCalled();
      expect(integration.inspectorRender).not.toHaveBeenCalled();
      expect(integration.laneRender).not.toHaveBeenCalled();
      expect(
        fixture.host.querySelector('[data-ui="gallery.videoReview.previewWaiting"]')
      ).toBeNull();
      if (withFreeze) expect(frame.mock.calls.length).toBeGreaterThan(1);
      expect(
        fixture.host.querySelector('[data-ui="gallery.videoReview.previewFailure"]')
      ).toBeNull();
      await fixture.click('pause');
      expect(video.paused).toBe(true);
      const paused = offset();
      await fixture.click('timelineStart');
      expect(video.currentTime).toBe(0);
      expect(offset()).toBeLessThan(paused);
    } finally {
      await fixture.cleanup();
      vi.useRealTimers();
      integration.useSilentMediaFixture = false;
    }
  }
);

it('preserves playhead on inspector list and multi-select while seeking on repeated timeline clicks', async () => {
  const scrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'speed-operation',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'selected-speed',
          kind: 'speed',
          start: 1,
          end: 3,
          requestedStart: 1,
          requestedEnd: 3,
          rate: 2,
          audio: 'speed',
        },
      },
    ],
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    const video = fixture.host.querySelector('video')!;
    const seek = async (time: number) => {
      const ruler = fixture.host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.ruler"]'
      )!;
      vi.spyOn(ruler, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 28));
      Object.assign(ruler, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      const clientX = (time / Number(ruler.getAttribute('aria-valuemax'))) * 400;
      for (const type of ['pointerdown', 'pointerup']) {
        await act(async () =>
          ruler.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX }))
        );
      }
      expect(video.currentTime).toBe(time);
    };
    // Inspector list selection preserves the current playhead whether inside (1.4) or outside (0.5, 3).
    for (const time of [1.4, 0.5, 3]) {
      await seek(time);
      await act(async () =>
        fixture.host
          .querySelector<HTMLButtonElement>(
            '[data-review-header-track="source"] [data-review-track-select]'
          )!
          .click()
      );
      await act(async () =>
        [...fixture.host.querySelectorAll<HTMLButtonElement>('.review-track-items-open')]
          .at(-1)!
          .click()
      );
      expect(video.currentTime).toBe(time);
      expect(fixture.host.querySelector(averageSpeedField)).not.toBeNull();
    }

    // Repeated primary clicks inside the same selected interval seek to each clicked pointer position.
    const timePlane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    const gutter = parseFloat(timePlane.style.getPropertyValue('--review-track-gutter')) || 0;
    const duration = Number(timePlane.getAttribute('aria-valuemax'));
    const laneWidth = 400;
    vi.spyOn(timePlane, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, gutter + laneWidth, 240)
    );
    const speedBlock = fixture.host.querySelector<HTMLElement>(
      '[data-review-removal-key="edit:selected-speed"]'
    )!;
    const speedButton = speedBlock.querySelector<HTMLButtonElement>('button')!;
    for (const target of [timePlane, speedBlock]) {
      const captured = new Set<number>();
      Object.assign(target, {
        setPointerCapture: vi.fn((id: number) => captured.add(id)),
        hasPointerCapture: vi.fn((id: number) => captured.has(id)),
        releasePointerCapture: vi.fn((id: number) => captured.delete(id)),
      });
    }
    const clickSpeedAt = async (targetTime: number, init: MouseEventInit = {}) => {
      const clientX = gutter + (targetTime / duration) * laneWidth;
      for (const type of ['pointerdown', 'pointerup', 'click'] as const) {
        const event = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: type === 'pointerdown' ? 1 : 0,
          clientX,
          ...init,
        });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        await act(async () => speedButton.dispatchEvent(event));
      }
    };
    await clickSpeedAt(1.5);
    expect(video.currentTime).toBeCloseTo(1.5, 4);
    await clickSpeedAt(2.5);
    expect(video.currentTime).toBeCloseTo(2.5, 4);

    // Ctrl+click multi-selection preserves playhead.
    await clickSpeedAt(1.25, { ctrlKey: true });
    expect(video.currentTime).toBeCloseTo(2.5, 4);

    await seek(2);
    await act(async () =>
      fixture.host
        .querySelector<HTMLButtonElement>('[data-selection-slot="interval"] button')!
        .click()
    );
    expect(video.currentTime).toBe(1);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.playbackRangeOverlay"]')
    ).not.toBeNull();
  } finally {
    await fixture.cleanup();
    Element.prototype.scrollIntoView = scrollIntoView;
  }
});

it('deletes the unified selection: cut stays when audio is selected, undo restores it', async () => {
  const fixture = createEditorFixture(integration, { inspectorWidth: 0 });
  const { host, root, click, back } = fixture;
  const musicFile = new File(['audio'], 'track.mp3', { type: 'audio/mpeg' });
  const dragEvent = (type: string) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 250 });
    Object.defineProperty(event, 'dataTransfer', {
      value: { files: [musicFile], types: ['Files'] },
    });
    return event;
  };
  const cutCount = () =>
    fixture.snapshot.workspace.history.filter(
      (op) => op.target === 'edit' && op.after !== null && op.after.kind === 'cut'
    ).length;
  const musicCount = () => {
    const { history, cursor } = fixture.snapshot.workspace;
    const op = history
      .slice(0, cursor)
      .filter((item) => item.target === 'advancedContent')
      .at(-1) as { after: { audio: { music: unknown[] } } } | undefined;
    return op?.after.audio.music.length ?? 0;
  };
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    await click('advancedEditing');
    await click('cutMode');
    await dragRange(host);
    expect(cutCount()).toBe(1);
    const music = host.querySelector('[data-audio-lane="music"]')!;
    const attached = new Promise<void>((resolve) =>
      integration.audioAttached.mockImplementationOnce(resolve)
    );
    await act(async () => {
      music.dispatchEvent(dragEvent('dragenter'));
      music.dispatchEvent(dragEvent('drop'));
      await attached;
      expect(musicCount()).toBe(1);
    });
    expect(musicCount()).toBe(1);
    const clip = host.querySelector<HTMLElement>('[aria-label^="gallery.videoReview.audioMusic"]')!;
    Object.assign(clip, { setPointerCapture: vi.fn() });
    await act(async () =>
      clip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 0, button: 0 }))
    );
    await act(async () => fixture.key(new KeyboardEvent('keydown', { key: 'Delete' })));
    await act(async () => {
      await vi.waitFor(() => expect([musicCount(), cutCount()]).toEqual([0, 1]), {
        timeout: 2_500,
      });
    });
    await click('undo');
    expect([musicCount(), cutCount()]).toEqual([1, 1]);
    await click('redo');
    expect([musicCount(), cutCount()]).toEqual([0, 1]);
  } finally {
    await fixture.cleanup();
  }
});

it('selects captured actions without creating notes and clears the selection on empty timeline', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await vi.waitFor(() => expect(fixture.snapshot.workspace.history).toHaveLength(1));
    await act(async () =>
      fixture.host
        .querySelector<HTMLButtonElement>(
          '[data-review-header-track="mouse"] [data-review-track-select]'
        )!
        .click()
    );
    const action = Array.from(
      fixture.host.querySelectorAll<HTMLButtonElement>('.review-history-row button')
    ).find((button) => button.textContent?.includes('gallery.videoReview.eventScroll'))!;
    expect(action).not.toBeNull();
    await act(async () => action.click());
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.actionProperties"]')
    ).not.toBeNull();
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.actionProperties"]')
    ).not.toBeNull();
    expect(fixture.snapshot.draft).toBeNull();
    expect(integration.draft).not.toHaveBeenCalled();
    await act(async () => fixture.key(new KeyboardEvent('keydown', { key: 'Delete' })));
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.actionProperties"]')
    ).not.toBeNull();
    expect(fixture.snapshot.workspace.history).toHaveLength(1);
    const plane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    Object.assign(plane, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
    await act(async () =>
      fixture.host
        .querySelector('[data-ui="gallery.videoReview.sourceLane"]')!
        .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300, button: 0 }))
    );
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.actionProperties"]')
    ).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

it('preserves a selected speed range when toolbar preferences and tools change', async () => {
  const fixture = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.selectRulerRange(1, 2);
    await fixture.click('speedMode');
    const speedOptions = fixture.host.querySelector<HTMLInputElement>(averageSpeedField)!;
    expect(speedOptions).not.toBeNull();
    const selectedRate = speedOptions.value;
    expect(selectedRate).toBe('2');
    const historyLength = fixture.snapshot.workspace.history.length;
    expect(
      fixture.host.querySelector(
        '[data-ui="gallery.videoReview.editingTools"] [aria-label="gallery.videoReview.removeEdit"]'
      )
    ).toBeNull();
    expect(fixture.button('speedMode').getAttribute('aria-pressed')).toBe('false');
    const speed = fixture.snapshot.workspace.history.at(-1);
    const magnet = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.annotationMagnetToggle"]'
    )!;
    const liveSeek = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.liveSeekToggle"]'
    )!;
    await act(async () => magnet.click());
    await act(async () => liveSeek.click());
    expect(fixture.snapshot.workspace.history).toHaveLength(historyLength);
    expect(speedOptions.isConnected).toBe(true);
    expect(speedOptions.value).toBe(selectedRate);
    await fixture.addFocus(2, 3);
    expect(fixture.snapshot.workspace.history).toHaveLength(historyLength + 1);
    expect(fixture.snapshot.workspace.history[historyLength - 1]).toEqual(speed);
    expect(speedOptions.isConnected).toBe(false);
    expect(fixture.button('zoomRegionLabel').getAttribute('aria-pressed')).toBe('false');
  } finally {
    await fixture.cleanup();
  }
});

it('resizes a selected speed range on the timeline through the same reversible history', async () => {
  const fixture = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.selectRulerRange(1, 2);
    await fixture.click('speedMode');
    const speedOptions = fixture.host.querySelector<HTMLInputElement>(averageSpeedField)!;
    expect(speedOptions).not.toBeNull();
    const selectedRate = speedOptions.value;
    expect(selectedRate).toBe('2');
    const historyLength = fixture.snapshot.workspace.history.length;
    const block = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.editBlock"]'
    )!;
    const endHandle = block.querySelector<HTMLElement>('[data-edge="end"]')!;
    const duration = Number(
      fixture.host
        .querySelector('[data-ui="gallery.videoReview.ruler"]')!
        .getAttribute('aria-valuemax')
    );
    vi.spyOn(block.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 400, 48)
    );
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    for (const [type, time] of [
      ['pointerdown', 2],
      ['pointermove', 2.5],
      ['pointerup', 2.5],
    ] as const) {
      const event = new MouseEvent(type, {
        bubbles: true,
        clientX: (time / duration) * 400,
        button: 0,
        altKey: true,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      await act(async () => (type === 'pointerdown' ? endHandle : block).dispatchEvent(event));
    }
    expect(fixture.snapshot.workspace.history).toHaveLength(historyLength + 1);
    const operation = fixture.snapshot.workspace.history.at(-1);
    expect(operation).toMatchObject({
      target: 'edit',
      before: { kind: 'speed', start: 1, end: 2, rate: 2 },
      after: { kind: 'speed', start: 1, end: 2.5, rate: 2 },
    });
    expect(fixture.button('cutMode').getAttribute('aria-pressed')).toBe('false');
    const remove = fixture.host.querySelector<HTMLButtonElement>(
      'aside button[aria-label="gallery.videoReview.deleteSelected"]'
    )!;
    expect(remove.className).toContain('!w-full');
    expect(remove.closest('[data-section="actions"]')).not.toBeNull();
    await act(async () => remove.click());
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'edit',
      after: null,
    });
    expect(fixture.host.querySelector(averageSpeedField)).toBeNull();
    expect(fixture.host.querySelectorAll('[data-ui="gallery.videoReview.editBlock"]')).toHaveLength(
      0
    );
    await fixture.click('undo');
    expect(fixture.host.querySelectorAll('[data-ui="gallery.videoReview.editBlock"]')).toHaveLength(
      1
    );
    expect(committedEditorFixtureProjection(fixture.snapshot).document.edits).toEqual([
      expect.objectContaining({ kind: 'speed', start: 1, end: 2.5, rate: 2 }),
    ]);
    await fixture.click('undo');
    expect(committedEditorFixtureProjection(fixture.snapshot).document.edits).toEqual([
      expect.objectContaining({ kind: 'speed', start: 1, end: 2, rate: 2 }),
    ]);
    await fixture.click('redo');
    expect(committedEditorFixtureProjection(fixture.snapshot).document.edits).toEqual([
      expect.objectContaining({ kind: 'speed', start: 1, end: 2.5, rate: 2 }),
    ]);
    await fixture.click('redo');
    expect(fixture.host.querySelectorAll('[data-ui="gallery.videoReview.editBlock"]')).toHaveLength(
      0
    );
  } finally {
    await fixture.cleanup();
  }
});

it('deletes a selected cut from the inspector and restores it through history', async () => {
  const fixture = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.selectRulerRange(1, 2);
    await fixture.click('cutMode');
    expect(fixture.host.querySelectorAll('[data-ui="gallery.videoReview.editBlock"]')).toHaveLength(
      1
    );
    const remove = fixture.host.querySelector<HTMLButtonElement>(
      'aside button[aria-label="gallery.videoReview.deleteSelected"]'
    )!;
    expect(remove.textContent).toContain('gallery.videoReview.deleteSelected');
    await act(async () => remove.click());
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'edit',
      before: { kind: 'cut' },
      after: null,
    });
    expect(fixture.host.querySelectorAll('[data-ui="gallery.videoReview.editBlock"]')).toHaveLength(
      0
    );
    expect(
      fixture.host.querySelector('aside [aria-label="gallery.videoReview.deleteSelected"]')
    ).toBeNull();
    await fixture.click('undo');
    expect(fixture.host.querySelectorAll('[data-ui="gallery.videoReview.editBlock"]')).toHaveLength(
      1
    );
    await fixture.click('redo');
    expect(fixture.host.querySelectorAll('[data-ui="gallery.videoReview.editBlock"]')).toHaveLength(
      0
    );
  } finally {
    await fixture.cleanup();
  }
});

it('keeps a newly saved note selected and visible after leaving another inspector section', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.click('comments');
    await fixture.click('addComment');
    const field = fixture.host.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        field,
        'Keep this note visible'
      );
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await fixture.click('save');
    expect(fixture.host.querySelector('.review-inspector-list')?.textContent).toContain(
      'Keep this note visible'
    );
    await fixture.click('editComment');
    expect(fixture.host.querySelector('.review-inspector-list li textarea')?.textContent).toBe(
      'Keep this note visible'
    );
    expect(
      fixture.host.querySelectorAll('[data-ui="gallery.videoReview.commentComposer"]')
    ).toHaveLength(1);
    await fixture.click('discard');
    expect(fixture.host.querySelector('textarea')).toBeNull();
    expect(fixture.host.querySelector('.review-inspector-list')?.textContent).toContain(
      'Keep this note visible'
    );
    expect(fixture.host.querySelector('aside [aria-label="gallery.videoReview.undo"]')).toBeNull();
    expect(
      fixture.host.querySelector(
        '[data-ui="gallery.videoReview.toolbar"] [aria-label="gallery.videoReview.undo"]'
      )
    ).not.toBeNull();
    expect(
      fixture.host.querySelector('.review-inspector-list li')?.getAttribute('data-selected')
    ).toBe('true');
  } finally {
    await fixture.cleanup();
  }
});

it('closes the preview only after saving the note and preserves it when saving fails', async () => {
  const fixture = createEditorFixture(integration);
  const onClose = vi.fn();
  try {
    await act(async () =>
      fixture.root.render(
        <VideoReview aggregateId="recording:r" onBack={fixture.back} onClose={onClose} />
      )
    );
    await fixture.click('addComment');
    await fixture.fill('Keep this note');
    const publish = fixture.publication.getMockImplementation()!;
    let refusedNote = false;
    fixture.publication.mockImplementation(async (request) => {
      const last = parseVideoWorkspace(request.workspace)?.history.at(-1);
      if (!refusedNote && last?.target === 'annotation' && last.after?.text === 'Keep this note') {
        refusedNote = true;
        throw new Error('Write failed');
      }
      return publish(request);
    });
    const close = fixture.host.querySelector<HTMLButtonElement>(
      'header [aria-label="common.actions.close"]'
    )!;
    expect(close).not.toBeNull();
    expect(fixture.host.querySelector('header [aria-label="gallery.videoReview.back"]')).toBeNull();
    await act(async () => close.click());
    expect(refusedNote).toBe(true);
    expect(fixture.back).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(fixture.host.querySelector('textarea')?.value).toBe('Keep this note');
    await act(async () => close.click());
    expect(onClose).toHaveBeenCalledOnce();
    expect(fixture.back).not.toHaveBeenCalled();
    expect(fixture.persistedSnapshot.draft).toBeNull();
    const history = fixture.persistedSnapshot.workspace.history;
    expect(history.filter((entry) => entry.target === 'annotation')).toHaveLength(1);
    expect(history.at(-1)).toMatchObject({
      target: 'annotation',
      after: { text: 'Keep this note' },
    });
  } finally {
    await fixture.cleanup();
  }
});

it('creates edits from recorded actions, selects their properties and recalculates eligibility', async () => {
  const fixture = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    const selectAction = async () => {
      await act(async () =>
        fixture.host
          .querySelector<HTMLButtonElement>(
            '[data-review-header-track="mouse"] [data-review-track-select]'
          )!
          .click()
      );
      const action = Array.from(
        fixture.host.querySelectorAll<HTMLButtonElement>('.review-history-row button')
      ).find((button) => button.textContent?.includes('gallery.videoReview.eventScroll'))!;
      await act(async () => action.click());
    };
    await selectAction();
    await fixture.click('actionFocus');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.zoomInspector"]')
    ).not.toBeNull();
    await selectAction();
    expect(fixture.button('actionFocus').disabled).toBe(true);
    expect(fixture.button('actionSpeed').disabled).toBe(false);
    await fixture.click('actionSpeed');
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'edit',
      after: { kind: 'speed', start: 2, end: 3 },
    });
    expect(fixture.host.querySelector(averageSpeedField)).not.toBeNull();
    await selectAction();
    expect(fixture.button('actionSpeed').disabled).toBe(true);
    expect(fixture.button('actionCut').disabled).toBe(false);
    await fixture.click('undo');
    await selectAction();
    await fixture.click('actionCut');
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'edit',
      after: { kind: 'cut', start: 2, end: 3 },
    });
    await selectAction();
    const properties = fixture.host.querySelector(
      '[data-ui="gallery.videoReview.actionProperties"]'
    )!;
    const commands = fixture.host.querySelector(
      '[data-ui="gallery.videoReview.inspectorActionMenu"]'
    )!;
    expect(properties.querySelector('[role="status"]')?.textContent).toContain(
      'gallery.videoReview.actionRemoved'
    );
    expect(commands.textContent).not.toContain('gallery.videoReview.actionRemoved');
    for (const key of ['actionCut', 'actionSpeed', 'actionFocus', 'createCopy'])
      expect(commands.querySelector(`[aria-label="gallery.videoReview.${key}"]`)).toBeNull();
    expect(properties.querySelector('[aria-label="common.actions.delete"]')).toBeNull();
    expect(
      properties.querySelector('[data-ui="gallery.videoReview.interactionProperties"]')
    ).not.toBeNull();
    expect(fixture.snapshot.draft).toBeNull();
  } finally {
    await fixture.cleanup();
  }
}, 30000);

it('focuses the shortcut task card without replacing the selected inspector', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.addFocus();
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.zoomInspector"]')
    ).not.toBeNull();
    expect(
      fixture.host.querySelector(
        '[data-ui="gallery.videoReview.timelineToolbar"] [aria-label="gallery.videoReview.pointerTool"]'
      )
    ).toBeNull();
    expect(
      fixture.host.querySelector(
        '[data-ui="gallery.videoReview.primaryTools"] [aria-label="gallery.videoReview.addComment"]'
      )
    ).toBeNull();
    await act(async () => fixture.key(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM' })));
    const field = fixture.host.querySelector('textarea');
    expect(field).not.toBeNull();
    expect(document.activeElement).toBe(field);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.zoomInspector"]')
    ).not.toBeNull();
    expect(field?.closest('[data-ui="gallery.videoReview.taskEditor"]')).not.toBeNull();
    expect(fixture.host.querySelectorAll('textarea')).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
}, 30000);

vi.mock('../../workflows/sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: vi.fn(async () => undefined),
}));

it.each([
  {
    name: 'inside the hold',
    timelineStart: 2.25,
    duration: 0.5,
    freezePlacement: [
      { start: 0.25, end: 0.75, offset: 0, rate: 1, freezeId: 'hold', sourceTime: 2 },
    ],
  },
  {
    name: 'across footage and the hold',
    timelineStart: 1.5,
    duration: 3,
    freezePlacement: [
      { start: 1.5, end: 2, offset: 0, rate: 1 },
      { start: 0, end: 2, offset: 0.5, rate: 1, freezeId: 'hold', sourceTime: 2 },
      { start: 2, end: 2.5, offset: 2.5, rate: 1 },
    ],
  },
])(
  'keeps a covered Freeze selection $name and clears it on a later seek',
  async ({ timelineStart, duration, freezePlacement }) => {
    const { createQuickEditAdvancedContent } =
      await import('../../features/video/review/advanced/defaults');
    const { buildReviewTimeMap } = await import('../../features/video/review/timeline');
    const before = createQuickEditAdvancedContent();
    const after = createQuickEditAdvancedContent();
    const freeze = {
      id: 'hold',
      kind: 'freeze' as const,
      start: 2,
      end: 2,
      requestedStart: 2,
      requestedEnd: 2,
      duration: 2,
      frameTime: 2,
      frameDuration: 0.1,
    };
    const cut = {
      id: 'cut',
      kind: 'cut' as const,
      start: 1,
      end: 3,
      requestedStart: 1,
      requestedEnd: 3,
    };
    after.audio.voiceoverSegments = buildReviewTimeMap(4, [freeze, cut]);
    after.audio.music = [
      {
        id: 'held',
        assetId: 'asset:held',
        timeDomain: 'result',
        timelineStart,
        duration,
        sourceOffset: 0,
        volume: 1,
        muted: false,
        fadeIn: 0,
        fadeOut: 0,
        freezePlacement,
      },
    ];
    const fixture = createEditorFixture(integration, {
      history: [
        { id: 'add-hold', at: 1, target: 'edit', before: null, after: freeze },
        { id: 'add-cut', at: 2, target: 'edit', before: null, after: cut },
        { id: 'add-audio', at: 3, target: 'advancedContent', before, after },
      ],
    });
    try {
      vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
      await act(async () =>
        fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
      );
      await fixture.click('advancedEditing');
      await fixture.flush();
      const pane = fixture.host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.timePlane"]'
      )!;
      const selectionOverlay = () =>
        fixture.host.querySelector<HTMLElement>(
          '[data-ui="gallery.videoReview.playbackRangeOverlay"]'
        );
      await act(async () =>
        fixture.host
          .querySelector<HTMLButtonElement>(
            '[data-review-header-track="music"] [data-review-track-select]'
          )!
          .click()
      );
      const clip = fixture.host.querySelector<HTMLElement>('[data-audio-id="held"]')!;
      clip.scrollIntoView = vi.fn();
      const openingTime = pane.getAttribute('aria-valuenow');
      expect(openingTime).toBe('0');
      await act(async () =>
        fixture.host
          .querySelector<HTMLButtonElement>('[data-track-item="held"] .review-track-items-open')!
          .click()
      );
      expect(pane.getAttribute('aria-valuenow')).toBe(openingTime);
      expect(selectionOverlay()).toBeNull();
      await fixture.click('selectionInterval');
      expect(pane.getAttribute('aria-valuenow')).toBe(String(timelineStart));
      expect(Number.parseFloat(selectionOverlay()!.style.width)).toBeGreaterThan(0);
      expect(selectionOverlay()!.querySelector('[data-playback-range-edge]')).toBeNull();

      const ruler = fixture.host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.ruler"]'
      )!;
      vi.spyOn(ruler, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 20));
      Object.assign(ruler, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => false,
        releasePointerCapture: vi.fn(),
      });
      for (const type of ['pointerdown', 'pointerup'])
        await act(async () =>
          ruler.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: 50 }))
        );
      expect(pane.getAttribute('aria-valuenow')).not.toBe(String(timelineStart));
      expect(selectionOverlay()).toBeNull();
    } finally {
      await fixture.cleanup();
    }
  }
);

it('copies, mutes and deletes a multi-selection through the existing command history', async () => {
  const { createQuickEditAdvancedContent } =
    await import('../../features/video/review/advanced/defaults');
  const { createQuickEditAudioClip } = await import('../../features/video/review/advanced/audio');
  const content = createQuickEditAdvancedContent();
  content.audio.music = ['a', 'b'].map((id, index) =>
    createQuickEditAudioClip({
      id,
      assetId: `asset:${id}`,
      timelineStart: index * 1.5,
      duration: 1,
      endMax: 4,
    })
  );
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'seed',
        at: 0,
        target: 'advancedContent',
        before: createQuickEditAdvancedContent(),
        after: content,
      },
    ],
  });
  const music = () =>
    fixture.host.querySelectorAll<HTMLElement>('[data-review-removal-key^="audio:"]');
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    expect(music()).toHaveLength(2);
    const [a, b] = [...music()];
    for (const item of [a!, b!])
      Object.assign(item, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => false,
        getClientRects: () => [new DOMRect(0, 0, 100, 30)],
      });
    for (const item of [a!, b!])
      await act(async () =>
        item.dispatchEvent(
          new MouseEvent('pointerdown', { bubbles: true, button: 0, ctrlKey: true })
        )
      );
    const batch = fixture.host.querySelector(
      '[data-ui="gallery.videoReview.timelineBatchInspector"]'
    );
    expect(
      batch?.querySelector('button[aria-label="gallery.videoReview.timelineSelectionClear"]')
    ).not.toBeNull();
    await fixture.click('timelineSelectionClone');
    expect(music()).toHaveLength(4);
    await fixture.click('timelineSelectionMute');
    const afterMute = fixture.snapshot.workspace.history.at(-1)!;
    expect(afterMute.target).toBe('advancedContent');
    if (afterMute.target === 'advancedContent')
      expect(
        afterMute.after.audio.music.filter((clip) => clip.muted).map((clip) => clip.id)
      ).toEqual(['a', 'b']);
    // Removing the final member clears the current object selection as well as the group.
    for (const item of [b!, a!])
      await act(async () =>
        item.dispatchEvent(
          new MouseEvent('pointerdown', { bubbles: true, button: 0, ctrlKey: true })
        )
      );
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.timelineBatchInspector"]')
    ).toBeNull();
    for (const item of [a!, b!])
      await act(async () =>
        item.dispatchEvent(
          new MouseEvent('pointerdown', { bubbles: true, button: 0, ctrlKey: true })
        )
      );
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.timelineBatchInspector"]')
    ).not.toBeNull();
    await fixture.click('timelineSelectionDelete');
    expect(music()).toHaveLength(2);
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.timelineBatchInspector"]')
    ).toBeNull();
    await fixture.click('undo');
    expect(music()).toHaveLength(4);
  } finally {
    await fixture.cleanup();
  }
});

it.each(['keyboard', 'mouse'] as const)(
  'adds, copies and deletes an authored %s press with separate Undo steps',
  async (family) => {
    vi.useFakeTimers();
    const fixture = createEditorFixture(integration);
    const inspector = () =>
      fixture.host.querySelector('[data-ui="gallery.videoReview.inspector"]')!;
    const action = (label: string) =>
      inspector().querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
    const plates = () =>
      [
        ...fixture.host.querySelectorAll<HTMLElement>(
          `[data-review-track="${family}"] [data-review-action-key]`
        ),
      ].filter((plate) => plate.dataset['reviewActionKey'] !== 'telemetry:action:mouse-press');
    try {
      await act(async () =>
        fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
      );
      await fixture.click('advancedEditing');
      await act(async () =>
        fixture.host
          .querySelector<HTMLButtonElement>(
            `[data-review-header-track="${family}"] [data-review-track-select]`
          )!
          .click()
      );
      await fixture.click(family === 'keyboard' ? 'addKeyPress' : 'addMousePress');
      if (family === 'keyboard') {
        expect(plates()).toHaveLength(0);
        const keyInput = inspector().querySelector<HTMLInputElement>(
          '[aria-label="gallery.videoReview.chooseChordKey"]'
        )!;
        expect(keyInput).not.toBeNull();
        expect(keyInput.value).toBe('');
        expect(document.activeElement).toBe(keyInput);
        await act(async () => keyInput.click());
        await act(async () =>
          document.querySelector<HTMLButtonElement>('[role="option"] button')!.click()
        );
      }
      expect(plates()).toHaveLength(1);
      expect(
        inspector().querySelector('[data-ui="gallery.videoReview.interactionProperties"]')
      ).not.toBeNull();
      const first = plates()[0]!.dataset['reviewActionKey'];
      await act(async () => action('gallery.videoReview.createCopy').click());
      expect(plates()).toHaveLength(2);
      expect(new Set(plates().map((plate) => plate.dataset['reviewActionKey'])).size).toBe(2);
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      await fixture.click('undo');
      expect(plates()).toHaveLength(1);
      expect(plates()[0]!.dataset['reviewActionKey']).toBe(first);
      await fixture.click('redo');
      expect(plates()).toHaveLength(2);
      const copied = plates().find((plate) => plate.dataset['reviewActionKey'] !== first)!;
      await act(async () => copied.click());
      await act(async () => action('common.actions.delete').click());
      expect(plates()).toHaveLength(1);
      expect(plates()[0]!.dataset['reviewActionKey']).toBe(first);
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      await fixture.click('undo');
      expect(plates()).toHaveLength(2);
      const content = committedEditorFixtureProjection(fixture.snapshot).document.advancedContent;
      expect(content.interactionTimeline?.presses).toHaveLength(2);
      expect(content.interactionTimeline?.presses.every((press) => press.family === family)).toBe(
        true
      );
    } finally {
      await fixture.cleanup();
      vi.useRealTimers();
    }
  }
);

it('opens a focused key draft after a timeline group selection', async () => {
  const { createQuickEditAdvancedContent } =
    await import('../../features/video/review/advanced/defaults');
  const seeded = createQuickEditAdvancedContent();
  seeded.interactionTimeline = {
    presses: ['A', 'B'].map((key, index) => ({
      timeDomain: 'result',
      id: `authored-press:${key}`,
      family: 'keyboard',
      start: index + 0.5,
      end: index + 0.7,
      label: key,
      keys: [key],
      button: 0,
      x: 0.5,
      y: 0.5,
    })),
    overrides: [],
  };
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'seed-two-keys',
        at: 0,
        target: 'advancedContent',
        before: createQuickEditAdvancedContent(),
        after: seeded,
      },
    ],
  });
  const batch = '[data-ui="gallery.videoReview.timelineBatchInspector"]';
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    const markers = fixture.host.querySelectorAll<HTMLElement>(
      '[data-review-track="keyboard"] [data-review-action-key]'
    );
    expect(markers).toHaveLength(2);
    for (const marker of markers)
      Object.assign(marker, { getClientRects: () => [new DOMRect(0, 0, 100, 30)] });
    for (const marker of markers)
      await act(async () =>
        marker.dispatchEvent(
          new MouseEvent('pointerdown', { bubbles: true, button: 0, ctrlKey: true })
        )
      );
    expect(fixture.host.querySelector(batch)).not.toBeNull();

    // Telemetry groups cannot be removed. Delete must not fall back to the active marker.
    const plane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    await act(async () => {
      plane.focus();
      plane.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    });
    expect(fixture.host.querySelector(batch)).not.toBeNull();
    expect(
      fixture.liveSession.getSnapshot().document.advancedContent.interactionTimeline?.overrides
    ).toEqual([]);
    expect(
      fixture.host.querySelectorAll('[data-review-track="keyboard"] [data-review-action-key]')
    ).toHaveLength(2);

    const add = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.toolbar"] button[aria-label="gallery.videoReview.addKeyPress"]'
    );
    expect(add).not.toBeNull();
    await act(async () => add!.click());

    expect(fixture.host.querySelector(batch)).toBeNull();
    const keyInput = fixture.host.querySelector<HTMLInputElement>(
      '[aria-label="gallery.videoReview.chooseChordKey"]'
    );
    expect(keyInput?.value).toBe('');
    expect(document.activeElement).toBe(keyInput);
  } finally {
    await fixture.cleanup();
  }
}, 30000);

it('assigns keys from both lanes and keeps the old keys and empty draft history intact', async () => {
  vi.useFakeTimers();
  const { createQuickEditAdvancedContent } =
    await import('../../features/video/review/advanced/defaults');
  const seeded = createQuickEditAdvancedContent();
  seeded.interactionTimeline = {
    presses: [
      {
        timeDomain: 'result',
        id: 'authored-press:saved-1',
        family: 'keyboard',
        start: 1,
        end: 1.2,
        label: 'Ctrl+S',
        keys: ['Ctrl', 'S'],
        button: 0,
        x: 0.5,
        y: 0.5,
      },
    ],
    overrides: [],
  };
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'seed-saved-key',
        at: 0,
        target: 'advancedContent',
        before: createQuickEditAdvancedContent(),
        after: seeded,
      },
    ],
  });
  const inspector = () => fixture.host.querySelector('[data-ui="gallery.videoReview.inspector"]')!;
  const keyPlates = () => [
    ...fixture.host.querySelectorAll<HTMLElement>(
      '[data-review-track="keyboard"] [data-review-action-key]'
    ),
  ];
  const selectTrack = async (track: 'keyboard' | 'cursorMotion') =>
    act(async () =>
      fixture.host
        .querySelector<HTMLButtonElement>(
          `[data-review-header-track="${track}"] [data-review-track-select]`
        )!
        .click()
    );
  const addKeyButton = () =>
    fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.toolbar"] button[aria-label="gallery.videoReview.addKeyPress"]'
    );
  const keyInput = () =>
    inspector().querySelector<HTMLInputElement>(
      '[aria-label="gallery.videoReview.chooseChordKey"]'
    );
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    expect(keyPlates()).toHaveLength(1);
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    const baselineHistory = fixture.snapshot.workspace.history.length;

    // Existing saved authored key press stays selectable and editable.
    await act(async () => keyPlates()[0]!.click());
    expect(keyInput()?.value).toBe('Ctrl');
    expect(
      inspector().querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.createCopy"]')!
        .disabled
    ).toBe(false);

    // Entry 1: Keyboard lane button is a regular ReviewButton (no toolbar catalog select).
    await selectTrack('keyboard');
    expect(addKeyButton()).not.toBeNull();
    expect(addKeyButton()?.hasAttribute('aria-haspopup')).toBe(false);
    await act(async () => addKeyButton()!.click());
    expect(keyPlates()).toHaveLength(1);
    expect(fixture.snapshot.workspace.history).toHaveLength(baselineHistory);
    expect(keyInput()?.value).toBe('');
    expect(document.activeElement).toBe(keyInput());
    expect(
      inspector().querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.createCopy"]')!
        .disabled
    ).toBe(true);
    expect(
      inspector().querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.keyReset"]')!
        .disabled
    ).toBe(true);
    expect(
      inspector().querySelector<HTMLFieldSetElement>(
        '[data-ui="shared.ui.keyboard-feedback.display"]'
      )!.disabled
    ).toBe(true);
    await fixture.section('action-audio');
    expect(
      inspector().querySelector<HTMLFieldSetElement>(
        '[data-ui="gallery.videoReview.actionAudioFields"]'
      )!.disabled
    ).toBe(true);
    expect(
      inspector().querySelector<HTMLButtonElement>('[aria-label="common.actions.delete"]')!.disabled
    ).toBe(false);

    // Repeated add returns from a secondary panel to the empty field without writing history.
    await act(async () => addKeyButton()!.click());
    expect(keyPlates()).toHaveLength(1);
    expect(fixture.snapshot.workspace.history).toHaveLength(baselineHistory);
    expect(keyInput()?.value).toBe('');
    expect(document.activeElement).toBe(keyInput());

    // Escape cancels the pending draft with no durable write.
    await act(async () =>
      keyInput()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(keyInput()).toBeNull();
    expect(keyPlates()).toHaveLength(1);
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(fixture.snapshot.workspace.history).toHaveLength(baselineHistory);

    // Entry 2: Cursor lane opens the same pending draft and commits press + animation in one Undo step.
    await selectTrack('cursorMotion');
    await fixture.selectRulerRange(2.4, 2.8);
    expect(addKeyButton()).not.toBeNull();
    await act(async () => addKeyButton()!.click());
    expect(keyPlates()).toHaveLength(1);
    expect(keyInput()?.value).toBe('');
    expect(document.activeElement).toBe(keyInput());
    await act(async () => keyInput()!.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (item) => item.textContent?.trim() === 'K'
    )!;
    await act(async () => option.querySelector<HTMLButtonElement>('button')!.click());
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(keyPlates()).toHaveLength(2);
    expect(
      inspector().querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.createCopy"]')!
        .disabled
    ).toBe(false);
    expect(
      inspector().querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.keyReset"]')!
        .disabled
    ).toBe(false);
    expect(
      inspector().querySelector<HTMLFieldSetElement>(
        '[data-ui="shared.ui.keyboard-feedback.display"]'
      )!.disabled
    ).toBe(false);
    expect(fixture.snapshot.workspace.history).toHaveLength(baselineHistory + 1);
    const committedContent = committedEditorFixtureProjection(fixture.snapshot).document
      .advancedContent;
    const addedPress = committedContent.interactionTimeline?.presses.find(
      (press) => press.id !== 'authored-press:saved-1'
    );
    expect(addedPress).toMatchObject({ family: 'keyboard', label: 'K', keys: ['K'] });
    expect(committedContent.keyAnimations).toContainEqual(
      expect.objectContaining({ id: addedPress!.id, enabled: true })
    );

    // One Undo removes both the committed press and its key animation.
    await fixture.click('undo');
    expect(keyPlates()).toHaveLength(1);
    const undoneContent = committedEditorFixtureProjection(fixture.snapshot).document
      .advancedContent;
    expect(undoneContent.interactionTimeline?.presses).toHaveLength(1);
    expect(undoneContent.keyAnimations ?? []).toHaveLength(0);
  } finally {
    await fixture.cleanup();
    vi.useRealTimers();
  }
});

it('dismisses the effect draft and aborts audition when switching between two music clips', async () => {
  const { createQuickEditAdvancedContent } =
    await import('../../features/video/review/advanced/defaults');
  const { createQuickEditAudioClip } = await import('../../features/video/review/advanced/audio');
  const content = createQuickEditAdvancedContent();
  content.audio.music = ['a', 'b'].map((id, index) =>
    createQuickEditAudioClip({
      id,
      assetId: `asset:${id}`,
      timelineStart: index * 1.5,
      duration: 1,
      endMax: 4,
    })
  );
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'seed',
        at: 0,
        target: 'advancedContent',
        before: createQuickEditAdvancedContent(),
        after: content,
      },
    ],
  });
  const record = (id: string) =>
    fixture.host.querySelector<HTMLElement>(`[data-audio-id="${id}"]`)!;
  const select = (id: string) =>
    act(async () =>
      record(id).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    );
  const button = (label: string) =>
    fixture.host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const drawer = () => fixture.host.querySelector('[data-ui="gallery.videoReview.presetDrawer"]');
  let audition: AbortSignal | null | undefined;
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await select('a');
    await fixture.section('audio-effects');
    await act(async () => button('audioProcessing.addEffect').click());
    const result = drawer()!.querySelector<HTMLButtonElement>('[data-preset-value="delay"]')!;
    await act(async () => result.click());
    vi.stubGlobal(
      'AudioContext',
      class {
        async resume() {}
        async close() {}
      }
    );
    const assets = await import('../../workflows/video-review/asset-bytes');
    vi.spyOn(assets, 'resolveReviewAssetBytes').mockResolvedValue(new Blob());
    const decoder = await import('../../workflows/video-review/audio-clip-source');
    vi.spyOn(decoder, 'openReviewAudioClipSource').mockImplementation((_blob, signal) => {
      audition = signal;
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      );
    });
    const listen = result.parentElement!.querySelector<HTMLButtonElement>('.review-preset-listen')!;
    await act(async () => listen.click());
    expect(audition).toBeDefined();
    expect(audition?.aborted).toBe(false);
    const processing = () =>
      fixture.liveSession
        .getSnapshot()
        .document.advancedContent.audio.music.map(({ id, audioProcessing }) => ({
          id,
          audioProcessing,
        }));
    const before = processing();
    const historyMoves = integration.history.mock.calls.length;
    await act(async () => {
      result.focus();
      result.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
      );
      result.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          code: 'KeyZ',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    });
    expect(record('a').getAttribute('aria-pressed')).toBe('true');
    expect(processing()).toEqual(before);
    expect(integration.history.mock.calls).toHaveLength(historyMoves);
    await select('b');
    expect(record('b').getAttribute('aria-pressed')).toBe('true');
    expect(drawer()).toBeNull();
    expect(audition?.aborted).toBe(true);
    expect(processing()).toEqual(before);
    expect(integration.history.mock.calls).toHaveLength(historyMoves);
  } finally {
    await fixture.cleanup();
  }
});

it('dispatches active-lane tools and single or batch Ctrl commands from the timeline', async () => {
  const { createQuickEditAdvancedContent } =
    await import('../../features/video/review/advanced/defaults');
  const { createQuickEditAudioClip } = await import('../../features/video/review/advanced/audio');
  const content = createQuickEditAdvancedContent();
  content.audio.music = ['a', 'b'].map((id, index) =>
    createQuickEditAudioClip({
      id,
      assetId: `asset:${id}`,
      timelineStart: index * 1.1,
      duration: 0.8,
      endMax: 4,
    })
  );
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'seed-music',
        at: 0,
        target: 'advancedContent',
        before: createQuickEditAdvancedContent(),
        after: content,
      },
    ],
  });
  const scrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  const send = (target: Element, key: string, options: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...options,
    });
    target.dispatchEvent(event);
    return event;
  };
  const clipCount = () =>
    fixture.liveSession.getSnapshot().document.advancedContent.audio.music.length;
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    const plane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    const inspector = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.inspector"]'
    )!;
    const tools = Array.from(
      fixture.host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.editingTools"] button[data-review-track-tool]'
      )
    );
    expect(tools.map((button) => button.getAttribute('aria-keyshortcuts'))).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
    ]);

    // Switch to keyboard lane: digit 1 activates Add Key only when focus is inside the timeline.
    await act(async () => {
      fixture.host
        .querySelector<HTMLButtonElement>(
          '[data-review-header-track="keyboard"] [data-review-track-select]'
        )!
        .click();
    });
    const keyboardTools = Array.from(
      fixture.host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.editingTools"] button[data-review-track-tool]'
      )
    );
    expect(keyboardTools[0]?.getAttribute('aria-label')).toBe('gallery.videoReview.addKeyPress');
    expect(keyboardTools[0]?.getAttribute('aria-keyshortcuts')).toBe('1');
    const keyInput = () =>
      fixture.host.querySelector<HTMLInputElement>(
        '[aria-label="gallery.videoReview.chooseChordKey"]'
      );
    await act(async () => {
      inspector.tabIndex = -1;
      inspector.focus();
      expect(send(inspector, '1', { code: 'Digit1' }).defaultPrevented).toBe(false);
    });
    expect(keyInput()).toBeNull();
    await act(async () => {
      plane.focus();
      expect(send(plane, '1', { code: 'Digit1' }).defaultPrevented).toBe(true);
    });
    expect(keyInput()?.value).toBe('');
    expect(document.activeElement).toBe(keyInput());

    // Pending keyboard draft blocks new Ctrl/Cmd and digit shortcuts even if focus returns to timeline.
    await act(async () => {
      plane.focus();
      expect(send(plane, '1', { code: 'Digit1' }).defaultPrevented).toBe(false);
      expect(send(plane, 'd', { code: 'KeyD', ctrlKey: true }).defaultPrevented).toBe(false);
      expect(send(plane, 'i', { code: 'KeyI', ctrlKey: true }).defaultPrevented).toBe(false);
      expect(send(plane, 'Backspace', { ctrlKey: true }).defaultPrevented).toBe(false);
    });
    // Escape cancels the pending draft cleanly.
    await act(async () => {
      keyInput()!.focus();
      keyInput()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(keyInput()).toBeNull();

    // Ctrl+D and Ctrl+Backspace are not consumed when no selection action is active.
    await act(async () => {
      plane.focus();
      expect(send(plane, 'd', { code: 'KeyD', ctrlKey: true }).defaultPrevented).toBe(false);
      expect(send(plane, 'Backspace', { ctrlKey: true }).defaultPrevented).toBe(false);
    });

    // Single selection: Ctrl+D duplicates and Ctrl+I selects interval.
    const clipA = () => fixture.host.querySelector<HTMLElement>('[data-audio-id="a"]')!;
    await act(async () => {
      clipA().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(clipCount()).toBe(2);
    await act(async () => {
      plane.focus();
      expect(send(plane, 'i', { code: 'KeyI', ctrlKey: true }).defaultPrevented).toBe(true);
    });
    await act(async () => {
      expect(send(plane, 'd', { code: 'KeyD', ctrlKey: true }).defaultPrevented).toBe(true);
    });
    expect(clipCount()).toBe(3);

    // Multi-selection: Ctrl+Backspace removes the selected group through the batch delete owner.
    const clipB = () => fixture.host.querySelector<HTMLElement>('[data-audio-id="b"]')!;
    const batch = '[data-ui="gallery.videoReview.timelineBatchInspector"]';
    for (const clip of [clipA(), clipB()])
      Object.assign(clip, { getClientRects: () => [new DOMRect(0, 0, 100, 30)] });
    await act(async () => {
      clipA().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await act(async () => {
      clipB().dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, button: 0, ctrlKey: true })
      );
    });
    expect(fixture.host.querySelector(batch)).not.toBeNull();
    await act(async () => {
      expect(send(clipB(), 'Backspace', { ctrlKey: true }).defaultPrevented).toBe(true);
    });
    await act(async () => {});
    expect(clipCount()).toBe(1);
    expect(fixture.host.querySelector(batch)).toBeNull();
  } finally {
    Element.prototype.scrollIntoView = scrollIntoView;
    await fixture.cleanup();
  }
});

it('opens Quick Preview from the toolbar without downloading, isolates keys, and restores focus', async () => {
  const fixture = createEditorFixture(integration);
  const origShowModal = HTMLDialogElement.prototype.showModal;
  const origClose = HTMLDialogElement.prototype.close;
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:quick-preview-int');
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  const previewFile = new File(['rendered'], 'clip_fragment-1.000-2.000.webm', {
    type: 'video/webm',
  });
  integration.export.mockResolvedValue({
    file: previewFile,
    receipt: {
      videoPackets: 10,
      audioPackets: 0,
      resultDuration: 1,
      audioRanges: [],
      revision: 1,
      mediaId: null,
      filename: 'clip_fragment-1.000-2.000.webm',
      createdAt: 1,
    },
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.selectRulerRange(1, 2);

    const trigger = fixture.host.querySelector<HTMLButtonElement>(
      '[data-selection-slot="fragment"] button'
    )!;
    expect(trigger.getAttribute('aria-label')).toBe('gallery.videoReview.quickPreviewSelection');
    expect(trigger.disabled).toBe(false);

    await act(async () => trigger.click());
    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-ui="gallery.videoReview.quickPreviewVideo"]')
      ).not.toBeNull()
    );

    expect(integration.export).toHaveBeenCalledOnce();
    expect(integration.export).toHaveBeenCalledWith(
      expect.objectContaining({
        destination: 'preview',
        selection: expect.objectContaining({ kind: 'range', start: 1, end: 2 }),
      })
    );
    expect(integration.download).not.toHaveBeenCalled();

    const modal = document.querySelector<HTMLDialogElement>(
      '[data-ui="gallery.videoReview.quickPreview"]'
    )!;
    expect(modal).not.toBeNull();
    expect(
      modal.querySelector('[data-ui="gallery.videoReview.quickPreviewVideo"]')?.getAttribute('src')
    ).toBe('blob:quick-preview-int');

    // Compare after the admitted content flush so the assertion isolates the keyboard action.
    const historyBeforeShortcut = structuredClone(fixture.snapshot.workspace.history);
    const cursorBeforeShortcut = fixture.snapshot.workspace.cursor;
    await act(async () => {
      modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    });
    expect(fixture.snapshot.workspace.history).toEqual(historyBeforeShortcut);
    expect(fixture.snapshot.workspace.cursor).toBe(cursorBeforeShortcut);

    // Explicit Download uses the exact displayed rendered File.
    const downloadBtn = modal.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.quickPreviewDownload"]'
    )!;
    await act(async () => downloadBtn.click());
    expect(integration.download).toHaveBeenCalledExactlyOnceWith(
      previewFile,
      'clip_fragment-1.000-2.000.webm',
      undefined,
      undefined,
      expect.any(Function)
    );

    // Escape leaves Quick Preview open; explicit X closes it, releases the URL, and restores focus.
    await act(async () => {
      modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-ui="gallery.videoReview.quickPreview"]')).toBe(modal);
    expect(revokeUrl).not.toHaveBeenCalled();
    expect(fixture.back).not.toHaveBeenCalled();

    const closeBtn = modal.querySelector<HTMLButtonElement>(
      'button[title="common.actions.close"]'
    )!;
    expect(closeBtn).not.toBeNull();
    await act(async () => closeBtn.click());
    expect(document.querySelector('[data-ui="gallery.videoReview.quickPreview"]')).toBeNull();
    expect(revokeUrl).toHaveBeenCalledExactlyOnceWith('blob:quick-preview-int');
    expect(fixture.back).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  } finally {
    createUrl.mockRestore();
    revokeUrl.mockRestore();
    HTMLDialogElement.prototype.showModal = origShowModal;
    HTMLDialogElement.prototype.close = origClose;
    await fixture.cleanup();
  }
});

it('preserves a hidden cut transition when Delete is pressed in Simple mode', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'op-cut-join',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'cut-join',
          kind: 'cut',
          start: 1,
          end: 2,
          requestedStart: 1,
          requestedEnd: 2,
          transition: { type: 'dissolve', before: 0.25, after: 0.25 },
        },
      },
    ],
  });
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  const lookup = vi
    .spyOn(webcamSource, 'findReviewWebcam')
    .mockRejectedValueOnce(Error('Camera lookup failed'))
    .mockResolvedValue(null);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    expect(fixture.host.querySelector('[data-review-issue="webcam"]')?.textContent).toContain(
      'gallery.videoReview.webcamFailed'
    );
    await fixture.click('retry');
    expect(lookup).toHaveBeenCalledTimes(2);
    expect(fixture.host.querySelector('[data-review-issue="webcam"]')).toBeNull();
    const cut = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-removal-key="edit:cut-join"] button'
    )!;
    expect(cut).not.toBeNull();
    const retained = fixture.snapshot.workspace.history;
    await act(async () => cut.click());
    expect(fixture.host.querySelector('[data-ui="gallery.videoReview.cutTransition"]')).toBeNull();
    await act(async () => fixture.key(new KeyboardEvent('keydown', { key: 'Delete' })));
    expect(fixture.snapshot.workspace.history).toEqual(retained);
    expect(
      fixture.host.querySelector('.sniptale-toast-warning[role="status"]')?.textContent
    ).toContain('gallery.videoReview.simpleConflictHiddenCutTransition');
  } finally {
    lookup.mockRestore();
    await fixture.cleanup();
  }
});

it('refuses Simple keyboard and Source track removal when deleting speed clips result audio', async () => {
  const speedEdit = {
    id: 'speed-half',
    kind: 'speed' as const,
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
    rate: 0.5 as const,
    audio: 'speed' as const,
  };
  const { createQuickEditAdvancedContent } =
    await import('../../features/video/review/advanced/defaults');
  const content = createQuickEditAdvancedContent();
  content.audio.music = [
    {
      id: 'music-result',
      assetId: 'asset:music',
      timelineStart: 4,
      sourceOffset: 0,
      duration: 2,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      timeDomain: 'result',
    },
  ];
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'op-speed-half',
        at: 1,
        target: 'edit',
        before: null,
        after: speedEdit,
      },
      {
        id: 'op-music',
        at: 2,
        target: 'advancedContent',
        before: createQuickEditAdvancedContent(),
        after: content,
      },
    ],
  });
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  const lookup = vi.spyOn(webcamSource, 'findReviewWebcam').mockResolvedValue(null);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    expect(fixture.host.querySelector('[data-review-issue="webcam"]')).toBeNull();
    const speedBlock = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-removal-key="edit:speed-half"] button'
    )!;
    expect(speedBlock).not.toBeNull();
    const retainedHistory = structuredClone(fixture.snapshot.workspace.history);
    const retainedCursor = fixture.snapshot.workspace.cursor;

    // 1. Direct keyboard Delete refuses before any history write and keeps duration intact.
    await act(async () => speedBlock.click());
    await act(async () => fixture.key(new KeyboardEvent('keydown', { key: 'Delete' })));
    await act(async () => {});
    expect(fixture.snapshot.workspace.history).toEqual(retainedHistory);
    expect(fixture.snapshot.workspace.cursor).toBe(retainedCursor);
    expect(
      fixture.liveSession.getSnapshot().document.advancedContent.audio.music[0]?.duration
    ).toBe(2);
    expect(
      fixture.host.querySelector('.sniptale-toast-warning[role="status"]')?.textContent
    ).toContain('gallery.videoReview.simpleConflictHiddenAdvancedItem');

    // 2. Source track checked Delete refuses before any history write and preserves checked state.
    await act(async () => {
      fixture.host
        .querySelector<HTMLButtonElement>(
          '[data-review-header-track="source"] [data-review-track-select]'
        )!
        .click();
    });
    const speedRow = fixture.host.querySelector<HTMLLIElement>('[data-track-item="speed-half"]')!;
    expect(speedRow).not.toBeNull();
    await act(async () =>
      speedRow.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
    );
    expect(speedRow.getAttribute('data-selected')).toBe('true');
    await act(async () => {
      fixture.host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.trackItemsDeleteSelected"]'
        )!
        .click();
    });
    await act(async () => {});
    expect(fixture.snapshot.workspace.history).toEqual(retainedHistory);
    expect(fixture.snapshot.workspace.cursor).toBe(retainedCursor);
    expect(
      fixture.liveSession.getSnapshot().document.advancedContent.audio.music[0]?.duration
    ).toBe(2);
    expect(speedRow.getAttribute('data-selected')).toBe('true');
  } finally {
    lookup.mockRestore();
    await fixture.cleanup();
  }
});

async function settleAdvancedModeAndCaptureBaseline(
  fixture: ReturnType<typeof createEditorFixture>
) {
  await fixture.click('advancedEditing');
  await fixture.flush();
  expect(fixture.snapshot.workspace.advanced.ui.mode).toBe('advanced');
  expect(fixture.snapshot.workspace.advanced.ui.advancedTracksInitialized).toBe(true);
  expect(fixture.liveSession.getSnapshot().document.advancedContent.zoom.enabled).toBe(true);
  expect(fixture.liveSession.getSnapshot().dirty).toBe(false);
  expect(fixture.liveSession.getSnapshot().pending).toBe(0);
  const revision = fixture.snapshot.workspace.revision;
  expect(fixture.persistedSnapshot.workspace.revision).toBe(revision);
  const commitCalls = integration.commit.mock.calls.length;
  const advancedCalls = integration.advanced.mock.calls.length;
  const draftCalls = integration.draft.mock.calls.length;
  const publicationCalls = fixture.publication.mock.calls.length;
  return {
    revision,
    async expectNoDurableWrites() {
      await fixture.flush();
      expect(fixture.snapshot.workspace.revision).toBe(revision);
      expect(fixture.persistedSnapshot.workspace.revision).toBe(revision);
      expect(fixture.snapshot.draft).toBeNull();
      expect(fixture.persistedSnapshot.draft).toBeNull();
      expect(fixture.liveSession.getSnapshot().dirty).toBe(false);
      expect(fixture.liveSession.getSnapshot().pending).toBe(0);
      expect(integration.commit).toHaveBeenCalledTimes(commitCalls);
      expect(integration.advanced).toHaveBeenCalledTimes(advancedCalls);
      expect(integration.draft).toHaveBeenCalledTimes(draftCalls);
      expect(fixture.publication).toHaveBeenCalledTimes(publicationCalls);
    },
  };
}

it('captures one-shot timeline pointer intent without leaking across cancel, drag, or keyboard', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'speed-op',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'speed-1',
          kind: 'speed',
          start: 1,
          end: 3,
          requestedStart: 1,
          requestedEnd: 3,
          rate: 2,
          audio: 'speed',
        },
      },
    ],
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    const baseline = await settleAdvancedModeAndCaptureBaseline(fixture);
    const video = fixture.host.querySelector<HTMLVideoElement>('video')!;
    const plane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(-gutter, 0, gutter + 400, 120)
    );
    Object.assign(plane, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const speedBlock = fixture.host.querySelector<HTMLElement>(
      '[data-review-removal-key="edit:speed-1"]'
    )!;
    const speedButton = speedBlock.querySelector<HTMLButtonElement>('button')!;
    Object.assign(speedBlock, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const seekRuler = async (time: number) => {
      const ruler = fixture.host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.ruler"]'
      )!;
      vi.spyOn(ruler, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 28));
      Object.assign(ruler, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      const clientX = (time / Number(ruler.getAttribute('aria-valuemax'))) * 400;
      for (const type of ['pointerdown', 'pointerup']) {
        await act(async () =>
          ruler.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX }))
        );
      }
      expect(video.currentTime).toBeCloseTo(time, 2);
    };
    const pointerEvent = (
      type: string,
      clientX: number,
      pointerId = 1,
      init: MouseEventInit = {}
    ) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
        clientX,
        ...init,
      });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      return event;
    };

    // 1. Timeline click outside speed [1, 3] at clientX=250 (t=2.5 on 4s) seeks to 2.5 without durable edits.
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', 250));
      speedButton.dispatchEvent(pointerEvent('pointerup', 250));
      speedButton.click();
    });
    expect(video.currentTime).toBeCloseTo(2.5, 2);
    expect(fixture.snapshot.workspace.revision).toBe(baseline.revision);
    expect(fixture.snapshot.draft).toBeNull();

    // 2. Repeated primary timeline click inside [1, 3] seeks to 1.5s; a subsequent modifier click
    // preserves that 1.5s baseline and discards pointer intent without leaking its 2.8s coordinate.
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', 150));
      speedButton.dispatchEvent(pointerEvent('pointerup', 150));
      speedButton.click();
    });
    expect(video.currentTime).toBeCloseTo(1.5, 2);
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', 280, 1, { ctrlKey: true }));
      speedButton.dispatchEvent(pointerEvent('pointerup', 280, 1, { ctrlKey: true }));
      speedButton.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: 280,
          ctrlKey: true,
        })
      );
    });
    expect(video.currentTime).toBeCloseTo(1.5, 2);

    // Modifier click after seeking to 0 must preserve 0 and discard pointer intent (no stale 2.8s leak).
    await seekRuler(0);
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', 280, 1, { ctrlKey: true }));
      speedButton.dispatchEvent(pointerEvent('pointerup', 280, 1, { ctrlKey: true }));
    });
    expect(video.currentTime).toBeCloseTo(0, 2);
    await act(async () => {
      speedButton.click();
    });
    expect(video.currentTime).toBeCloseTo(1, 2);

    // 3. Drag (> 3px) avoids editor rerenders and clears pointer intent before keyboard activation.
    await seekRuler(0);
    integration.editorRender.mockClear();
    await act(async () => {
      plane.dispatchEvent(pointerEvent('pointerdown', 280, 2));
      plane.dispatchEvent(pointerEvent('pointermove', 290, 2));
      plane.dispatchEvent(pointerEvent('pointercancel', 290, 2));
    });
    expect(integration.editorRender).not.toHaveBeenCalled();

    // Keyboard Enter/click after cancelled drag must NOT see stale x=280 (2.8s); falls back to default start (1.0s).
    await act(async () => {
      speedButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      speedButton.click();
    });
    expect(video.currentTime).toBeCloseTo(1, 2);
    await baseline.expectNoDurableWrites();
  } finally {
    await fixture.cleanup();
  }
});

it('routes empty webcam lane clicks through shared timeline plane seek without mutating state', async () => {
  const { createQuickEditWebcam } = await import('../../features/video/review/advanced/webcam');
  const { createQuickEditAdvancedContent } =
    await import('../../features/video/review/advanced/defaults');
  const content = createQuickEditAdvancedContent();
  content.webcam = createQuickEditWebcam(
    'project-asset:camera-asset',
    { width: 640, height: 480 },
    { width: 1280, height: 720 }
  );
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'webcam-op',
        at: 1,
        target: 'advancedContent',
        before: createQuickEditAdvancedContent(),
        after: content,
      },
    ],
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    const baseline = await settleAdvancedModeAndCaptureBaseline(fixture);
    const video = fixture.host.querySelector<HTMLVideoElement>('video')!;
    const plane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    const webcamTrack = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.webcamTrack"]'
    )!;
    expect(webcamTrack).not.toBeNull();
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(-gutter, 0, gutter + 400, 120)
    );
    Object.assign(plane, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const pointerEvent = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
      Object.defineProperty(event, 'pointerId', { value: 7 });
      return event;
    };
    await act(async () => {
      webcamTrack.dispatchEvent(pointerEvent('pointerdown', 300));
      plane.dispatchEvent(pointerEvent('pointerup', 300));
    });
    expect(video.currentTime).toBeCloseTo(3, 2);
    await baseline.expectNoDurableWrites();
  } finally {
    await fixture.cleanup();
  }
});

it('retains timeline pointer across async speech guard for Speed and Freeze without leaking on decline', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'speed-speech-op',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'speed-speech',
          kind: 'speed',
          start: 1,
          end: 3,
          requestedStart: 1,
          requestedEnd: 3,
          rate: 2,
          audio: 'speed',
        },
      },
      {
        id: 'freeze-speech-op',
        at: 2,
        target: 'edit',
        before: null,
        after: {
          id: 'freeze-speech',
          kind: 'freeze',
          start: 3.5,
          end: 3.5,
          duration: 2,
          frameTime: 3.5,
          frameDuration: 0.04,
          requestedStart: 3.5,
          requestedEnd: 3.5,
        },
      },
    ],
  });
  let unregisterSpeech: (() => void) | undefined;
  let resolveSpeech: ((admitted: void | false) => void) | undefined;
  let speechPending = false;
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    expect(integration.registerSpeechFlush).toBeTypeOf('function');
    unregisterSpeech = integration.registerSpeechFlush!({
      hasPending: () => speechPending,
      flush: () =>
        new Promise<void | false>((resolve) => {
          resolveSpeech = resolve;
        }),
    });

    const video = fixture.host.querySelector<HTMLVideoElement>('video')!;
    const ruler = fixture.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.ruler"]')!;
    const plane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(-gutter, 0, gutter + 400, 120)
    );
    const speedBlock = fixture.host.querySelector<HTMLElement>(
      '[data-review-removal-key="edit:speed-speech"]'
    )!;
    const speedButton = speedBlock.querySelector<HTMLButtonElement>('button')!;
    const freezeBlock = fixture.host.querySelector<HTMLElement>(
      '[data-review-removal-key="edit:freeze-speech"]'
    )!;
    const freezeButton = freezeBlock.querySelector<HTMLButtonElement>('button')!;
    for (const target of [plane, speedBlock, freezeBlock]) {
      Object.assign(target, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
    }
    const totalDuration = Number(ruler.getAttribute('aria-valuemax'));
    const pointerEvent = (type: string, clientX: number, pointerId = 1) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      return event;
    };
    const seekRuler = async (time: number) => {
      vi.spyOn(ruler, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 28));
      Object.assign(ruler, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      const clientX = (time / totalDuration) * 400;
      for (const type of ['pointerdown', 'pointerup']) {
        await act(async () =>
          ruler.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX }))
        );
      }
      expect(Number(ruler.getAttribute('aria-valuenow'))).toBeCloseTo(time, 2);
    };

    // 1. Confirmed speech guard continuation on Speed bar (display [1, 3] -> source [1, 3]) at 2.5s.
    const speedX = (2.5 / totalDuration) * 400;
    speechPending = true;
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', speedX, 1));
      speedButton.dispatchEvent(pointerEvent('pointerup', speedX, 1));
      speedButton.click();
      plane.dispatchEvent(pointerEvent('pointermove', speedX + 12, 1));
    });
    expect(video.currentTime).toBeCloseTo(0, 2);
    await act(async () => {
      speechPending = false;
      resolveSpeech?.(undefined);
    });
    expect(video.currentTime).toBeCloseTo(2.5, 2);

    // 2. Declined speech guard continuation on Speed bar does not seek and never leaks to later keyboard selection.
    await seekRuler(0);
    speechPending = true;
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', speedX, 2));
      speedButton.dispatchEvent(pointerEvent('pointerup', speedX, 2));
      speedButton.click();
    });
    await act(async () => {
      speechPending = false;
      resolveSpeech?.(false);
    });
    expect(video.currentTime).toBeCloseTo(0, 2);
    await act(async () => {
      speedButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      speedButton.click();
    });
    expect(video.currentTime).toBeCloseTo(1, 2);

    // 3. Confirmed speech guard continuation on Freeze bar (display [3.5, 5.5]) at 4.7s seeks to 4.7s.
    await seekRuler(0);
    const freezeX = (4.7 / totalDuration) * 400;
    speechPending = true;
    await act(async () => {
      freezeButton.dispatchEvent(pointerEvent('pointerdown', freezeX, 3));
      freezeButton.dispatchEvent(pointerEvent('pointerup', freezeX, 3));
      freezeButton.click();
      plane.dispatchEvent(pointerEvent('pointermove', freezeX + 12, 3));
    });
    expect(Number(ruler.getAttribute('aria-valuenow'))).toBeCloseTo(0, 2);
    await act(async () => {
      speechPending = false;
      resolveSpeech?.(undefined);
    });
    expect(Number(ruler.getAttribute('aria-valuenow'))).toBeCloseTo(4.7, 2);

    // 4. Declined speech guard continuation on Freeze bar does not seek and never leaks to later keyboard selection.
    await seekRuler(0);
    speechPending = true;
    await act(async () => {
      freezeButton.dispatchEvent(pointerEvent('pointerdown', freezeX, 4));
      freezeButton.dispatchEvent(pointerEvent('pointerup', freezeX, 4));
      freezeButton.click();
    });
    await act(async () => {
      speechPending = false;
      resolveSpeech?.(false);
    });
    expect(Number(ruler.getAttribute('aria-valuenow'))).toBeCloseTo(0, 2);
    await act(async () => {
      freezeButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      freezeButton.click();
    });
    expect(Number(ruler.getAttribute('aria-valuenow'))).toBeCloseTo(3.5, 2);

    // 5. Held pointer while speech guard settles: no selection while held, release at 2.5s seeks to 2.5s (not 1s).
    await seekRuler(0);
    expect(fixture.host.querySelector(averageSpeedField)).toBeNull();
    speechPending = true;
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', speedX, 5));
    });
    await act(async () => {
      speechPending = false;
      resolveSpeech?.(undefined);
    });
    expect(video.currentTime).toBeCloseTo(0, 2);
    expect(fixture.host.querySelector(averageSpeedField)).toBeNull();
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerup', speedX, 5));
      speedButton.click();
    });
    expect(video.currentTime).toBeCloseTo(2.5, 2);
    expect(fixture.host.querySelector(averageSpeedField)).not.toBeNull();

    // 6. Drag/cancel after guard settles while held drops intent; later keyboard activation seeks to 1s.
    await seekRuler(0);
    speechPending = true;
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', speedX, 6));
    });
    await act(async () => {
      speechPending = false;
      resolveSpeech?.(undefined);
    });
    await act(async () => {
      plane.dispatchEvent(pointerEvent('pointermove', speedX + 12, 6));
      speedButton.dispatchEvent(pointerEvent('pointercancel', speedX + 12, 6));
    });
    await act(async () => {
      speedButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      speedButton.click();
    });
    expect(video.currentTime).toBeCloseTo(1, 2);

    // 7. Newer press under waiting gate supersedes the earlier held gesture without leaking stale 2.5s.
    await seekRuler(0);
    const newerX = (0.5 / totalDuration) * 400;
    speechPending = true;
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', speedX, 7));
      plane.dispatchEvent(pointerEvent('pointerdown', newerX, 8));
    });
    await act(async () => {
      speechPending = false;
      resolveSpeech?.(undefined);
    });
    await act(async () => {
      plane.dispatchEvent(pointerEvent('pointerup', newerX, 8));
    });
    expect(video.currentTime).toBeCloseTo(0.5, 2);
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerup', speedX, 7));
      speedButton.click();
    });
    expect(video.currentTime).toBeCloseTo(1, 2);
  } finally {
    resolveSpeech?.(false);
    unregisterSpeech?.();
    integration.registerSpeechFlush = undefined;
    await fixture.cleanup();
  }
});

it('ends abandoned uncaptured timeline pointer on outside release without stale leak', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'note-range-a-op',
        at: 1,
        target: 'annotation',
        before: null,
        after: {
          id: 'note-range-a',
          anchor: { kind: 'range', start: 2.4, end: 3.8 },
          text: 'Range note A',
        },
      },
      {
        id: 'note-range-b-op',
        at: 2,
        target: 'annotation',
        before: null,
        after: {
          id: 'note-range-b',
          anchor: { kind: 'range', start: 0.5, end: 1.5 },
          text: 'Range note B',
        },
      },
      {
        id: 'speed-outside-op',
        at: 3,
        target: 'edit',
        before: null,
        after: {
          id: 'speed-outside',
          kind: 'speed',
          start: 1,
          end: 3,
          requestedStart: 1,
          requestedEnd: 3,
          rate: 2,
          audio: 'speed',
        },
      },
    ],
  });
  let unregisterSpeech: (() => void) | undefined;
  let resolveSpeech: ((admitted: void | false) => void) | undefined;
  let speechPending = false;
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    expect(integration.registerSpeechFlush).toBeTypeOf('function');
    unregisterSpeech = integration.registerSpeechFlush!({
      hasPending: () => speechPending,
      flush: () =>
        new Promise<void | false>((resolve) => {
          resolveSpeech = resolve;
        }),
    });

    const video = fixture.host.querySelector<HTMLVideoElement>('video')!;
    const ruler = fixture.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.ruler"]')!;
    const plane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(-gutter, 0, gutter + 400, 120)
    );
    const noteAButton = fixture.host.querySelector<HTMLButtonElement>(
      'button[aria-label*="Range note A"]'
    )!;
    const noteBButton = fixture.host.querySelector<HTMLButtonElement>(
      'button[aria-label*="Range note B"]'
    )!;
    const speedBlock = fixture.host.querySelector<HTMLElement>(
      '[data-review-removal-key="edit:speed-outside"]'
    )!;
    const speedButton = speedBlock.querySelector<HTMLButtonElement>('button')!;
    expect(noteAButton).not.toBeNull();
    expect(noteBButton).not.toBeNull();
    Object.assign(speedBlock, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const totalDuration = Number(ruler.getAttribute('aria-valuemax'));
    const pointerEvent = (type: string, clientX: number, pointerId: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      return event;
    };
    const seekRuler = async (time: number) => {
      vi.spyOn(ruler, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 28));
      Object.assign(ruler, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      const clientX = (time / totalDuration) * 400;
      for (const type of ['pointerdown', 'pointerup']) {
        await act(async () =>
          ruler.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX }))
        );
      }
      expect(Number(ruler.getAttribute('aria-valuenow'))).toBeCloseTo(time, 2);
    };

    const noteAX = (3.4 / totalDuration) * 400;
    const speedX = (2.5 / totalDuration) * 400;

    // 1. Press off-center on range note A, leave vertically to preview, release outside plane;
    //    activating range note B without keydown must seek to default start (0.5s), not clamped 1.5s.
    await seekRuler(0);
    await act(async () => {
      noteAButton.dispatchEvent(pointerEvent('pointerdown', noteAX, 11));
      video.dispatchEvent(pointerEvent('pointermove', noteAX, 11));
      video.dispatchEvent(pointerEvent('pointerup', noteAX, 11));
    });
    await act(async () => {
      noteBButton.click();
    });
    expect(video.currentTime).toBeCloseTo(0.5, 2);

    // 2. Unrelated pointer releasing outside plane does not cancel an active timeline pointer.
    await seekRuler(0);
    await act(async () => {
      noteAButton.dispatchEvent(pointerEvent('pointerdown', noteAX, 12));
      video.dispatchEvent(pointerEvent('pointerup', noteAX, 99));
      noteAButton.dispatchEvent(pointerEvent('pointerup', noteAX, 12));
      noteAButton.click();
    });
    expect(video.currentTime).toBeCloseTo(3.4, 2);

    // 3. Outside pointercancel clears matching abandoned intent so non-pointer activation uses default start.
    await seekRuler(0);
    await act(async () => {
      noteAButton.dispatchEvent(pointerEvent('pointerdown', noteAX, 13));
      video.dispatchEvent(pointerEvent('pointercancel', noteAX, 13));
    });
    await act(async () => {
      noteBButton.click();
    });
    expect(video.currentTime).toBeCloseTo(0.5, 2);

    // 4. Accepted command-bound intent survives an outside pointerup while awaiting speech guard.
    await seekRuler(0);
    speechPending = true;
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', speedX, 14));
      speedButton.dispatchEvent(pointerEvent('pointerup', speedX, 14));
      speedButton.click();
      video.dispatchEvent(pointerEvent('pointerup', speedX, 14));
    });
    await act(async () => {
      speechPending = false;
      resolveSpeech?.(undefined);
    });
    expect(video.currentTime).toBeCloseTo(2.5, 2);

    // 5. Held-pointer settlement followed by outside release clears reinserted unclaimed intent.
    await seekRuler(0);
    speechPending = true;
    await act(async () => {
      speedButton.dispatchEvent(pointerEvent('pointerdown', speedX, 15));
    });
    await act(async () => {
      speechPending = false;
      resolveSpeech?.(undefined);
    });
    await act(async () => {
      video.dispatchEvent(pointerEvent('pointerup', speedX, 15));
    });
    await act(async () => {
      noteBButton.click();
    });
    expect(video.currentTime).toBeCloseTo(0.5, 2);
  } finally {
    resolveSpeech?.(false);
    unregisterSpeech?.();
    integration.registerSpeechFlush = undefined;
    await fixture.cleanup();
  }
});

it('selects Focus and CursorMotion keyframes and boundaries on first click under capture retargeting', async () => {
  const { createQuickEditAdvancedContent } =
    await import('../../features/video/review/advanced/defaults');
  const content = createQuickEditAdvancedContent();
  content.zoom = {
    enabled: true,
    regions: [
      {
        id: 'zoom-1',
        start: 1,
        end: 3,
        timeDomain: 'result',
        transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
        enter: { type: 'ease-in-out', duration: 0.3 },
        exit: { type: 'ease-in-out', duration: 0.3 },
        keys: [
          {
            id: 'fk-start',
            at: 0,
            family: 'zoom',
            transform: { scale: 1.4, centerX: 0.5, centerY: 0.5 },
          },
          {
            id: 'fk-mid',
            at: 0.5,
            family: 'zoom',
            transform: { scale: 1.8, centerX: 0.5, centerY: 0.5 },
          },
          {
            id: 'fk-end',
            at: 1,
            family: 'zoom',
            transform: { scale: 2.2, centerX: 0.5, centerY: 0.5 },
          },
        ],
      },
    ],
  };
  content.cursorMotions = [
    {
      id: 'cm-1',
      start: 1,
      end: 3,
      timeDomain: 'result',
      enabled: true,
      shape: 'arrow',
      size: 48,
      color: '#000000',
      outline: '#ffffff',
      shadow: true,
      easing: 'smooth',
      points: [
        { id: 'cp-start', at: 0, x: 0.2, y: 0.2 },
        { id: 'cp-mid', at: 0.5, x: 0.5, y: 0.5 },
        { id: 'cp-end', at: 1, x: 0.8, y: 0.8 },
      ],
    },
  ];
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'keyframe-selection-op',
        at: 1,
        target: 'advancedContent',
        before: createQuickEditAdvancedContent(),
        after: content,
      },
    ],
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    const baseline = await settleAdvancedModeAndCaptureBaseline(fixture);
    const video = fixture.host.querySelector<HTMLVideoElement>('video')!;
    const plane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    const zoomLane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.zoomLane"]'
    )!;
    const cursorTrack = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.cursorMotionTrack"]'
    )!;
    const zoomBlock = fixture.host.querySelector<HTMLElement>(
      '[data-review-removal-key="focus:zoom-1"]'
    )!;
    const cursorPill = fixture.host.querySelector<HTMLElement>(
      '[data-review-removal-key="cursor-motion:cm-1"]'
    )!;
    expect(zoomBlock).not.toBeNull();
    expect(cursorPill).not.toBeNull();

    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(-gutter, 0, gutter + 400, 160)
    );
    vi.spyOn(zoomLane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 36));
    vi.spyOn(cursorTrack, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 36));

    const attachCapture = (node: HTMLElement) => {
      const captured = new Set<number>();
      Object.assign(node, {
        setPointerCapture: vi.fn((id: number) => captured.add(id)),
        hasPointerCapture: vi.fn((id: number) => captured.has(id)),
        releasePointerCapture: vi.fn((id: number) => captured.delete(id)),
      });
    };
    attachCapture(plane);
    attachCapture(zoomBlock);
    attachCapture(cursorPill);

    const pointerEvent = (type: string, clientX: number, pointerId: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      return event;
    };

    const fkStart = zoomBlock.querySelector<HTMLButtonElement>('[data-focus-key="fk-start"]')!;
    const fkMid = zoomBlock.querySelector<HTMLButtonElement>('[data-focus-key="fk-mid"]')!;
    const fkEnd = zoomBlock.querySelector<HTMLButtonElement>('[data-focus-key="fk-end"]')!;
    const cpStart = cursorPill.querySelector<HTMLButtonElement>('[data-motion-point="cp-start"]')!;
    const cpMid = cursorPill.querySelector<HTMLButtonElement>('[data-motion-point="cp-mid"]')!;
    const cpEnd = cursorPill.querySelector<HTMLButtonElement>('[data-motion-point="cp-end"]')!;

    // 1. First click on Focus interior keyframe of an unselected pill with capture retargeting
    // (pointerup + click on pill).
    expect(zoomBlock.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      fkMid.dispatchEvent(pointerEvent('pointerdown', 200, 1));
      zoomBlock.dispatchEvent(pointerEvent('pointerup', 200, 1));
      zoomBlock.dispatchEvent(pointerEvent('click', 200, 1));
    });
    expect(zoomBlock.getAttribute('aria-pressed')).toBe('true');
    expect(fkMid.getAttribute('aria-pressed')).toBe('true');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')
    ).not.toBeNull();
    expect(video.currentTime).toBeCloseTo(2, 2);

    // 2. Capture-retargeted click on Focus pill must not leave stale suppression for subsequent marker activation.
    await act(async () => {
      fkEnd.click();
    });
    expect(fkEnd.getAttribute('aria-pressed')).toBe('true');
    expect(fkEnd.dataset['focusBoundarySelected']).toBe('true');
    expect(video.currentTime).toBeCloseTo(3, 2);

    // 3. First click on CursorMotion interior keyframe of an unselected pill with capture retargeting.
    expect(cursorPill.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      cpMid.dispatchEvent(pointerEvent('pointerdown', 200, 2));
      cursorPill.dispatchEvent(pointerEvent('pointerup', 200, 2));
      cursorPill.dispatchEvent(pointerEvent('click', 200, 2));
    });
    expect(cursorPill.getAttribute('aria-pressed')).toBe('true');
    expect(cpMid.getAttribute('aria-pressed')).toBe('true');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.cursorMotionPointEditor"]')
    ).not.toBeNull();
    expect(video.currentTime).toBeCloseTo(2, 2);

    // 4. First click on Focus boundary keyframe of an unselected pill selects the boundary key directly.
    expect(zoomBlock.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      fkStart.dispatchEvent(pointerEvent('pointerdown', 100, 3));
      fkStart.dispatchEvent(pointerEvent('pointerup', 100, 3));
      fkStart.dispatchEvent(pointerEvent('click', 100, 3));
    });
    expect(zoomBlock.getAttribute('aria-pressed')).toBe('true');
    expect(fkStart.getAttribute('aria-pressed')).toBe('true');
    expect(fkStart.dataset['focusBoundarySelected']).toBe('true');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.pointDrawer"]')
    ).not.toBeNull();
    expect(video.currentTime).toBeCloseTo(1, 2);

    // 5. First click on CursorMotion boundary keyframes of an unselected pill selects the boundary point directly.
    expect(cursorPill.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      cpStart.dispatchEvent(pointerEvent('pointerdown', 100, 4));
      cpStart.dispatchEvent(pointerEvent('pointerup', 100, 4));
      cpStart.dispatchEvent(pointerEvent('click', 100, 4));
    });
    expect(cursorPill.getAttribute('aria-pressed')).toBe('true');
    expect(cpStart.getAttribute('aria-pressed')).toBe('true');
    expect(cpStart.dataset['focusBoundarySelected']).toBe('true');
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.cursorMotionPointEditor"]')
    ).not.toBeNull();
    expect(video.currentTime).toBeCloseTo(1, 2);

    await act(async () => {
      cpEnd.dispatchEvent(pointerEvent('pointerdown', 300, 5));
      cpEnd.dispatchEvent(pointerEvent('pointerup', 300, 5));
      cpEnd.dispatchEvent(pointerEvent('click', 300, 5));
    });
    expect(cpEnd.getAttribute('aria-pressed')).toBe('true');
    expect(cpEnd.dataset['focusBoundarySelected']).toBe('true');
    expect(video.currentTime).toBeCloseTo(3, 2);

    await baseline.expectNoDurableWrites();
  } finally {
    await fixture.cleanup();
  }
});

it('drags cut transition handles with transient sync, Escape cancel, and one-entry undo/redo', async () => {
  const cutEdit = {
    id: 'cut-transition-edit',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
    transition: { type: 'dissolve' as const, before: 0.25, after: 0.25 },
  };
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'add-cut-with-transition',
        at: 1,
        target: 'edit',
        before: null,
        after: cutEdit,
      },
    ],
  });
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();

    const lane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.sourceLane"]'
    )!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 48));

    // Unselected cut does not render transition handles.
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.cutTransitionHandle"]')
    ).toBeNull();

    // Select the cut block via keyboard click to reveal both orange handles and inspector fields.
    const cutButton = lane.querySelector<HTMLButtonElement>(
      '[data-review-removal-key="edit:cut-transition-edit"] > button'
    )!;
    await act(async () => {
      cutButton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    });
    const beforeHandle = lane.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
    )!;
    const afterHandle = lane.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="after"]'
    )!;
    expect(beforeHandle).not.toBeNull();
    expect(afterHandle).not.toBeNull();

    const attachCapture = (node: HTMLElement) => {
      Object.assign(node, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
    };
    attachCapture(beforeHandle);
    attachCapture(afterHandle);

    const totalInput = () =>
      fixture.host.querySelector<HTMLInputElement>(
        '[data-ui="gallery.videoReview.cutTransition"] input[aria-label="gallery.videoReview.zoomTransitionDuration"]'
      )!;
    expect(Number.parseFloat(totalInput().value)).toBeCloseTo(0.5);

    const historyBefore = fixture.snapshot.workspace.history.length;
    const pointer = (type: string, clientX: number, pointerId: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      return event;
    };

    // Drag before handle left from 0.75s (75px) to 0.25s (25px):
    // transient total becomes 1.0s, and Escape reverts with 0 history entries.
    await act(async () => {
      beforeHandle.dispatchEvent(pointer('pointerdown', 75, 1));
      beforeHandle.dispatchEvent(pointer('pointermove', 25, 1));
    });
    expect(Number(beforeHandle.getAttribute('aria-valuenow'))).toBeCloseTo(0.75);
    expect(Number.parseFloat(totalInput().value)).toBeCloseTo(1.0);
    expect(fixture.snapshot.workspace.history).toHaveLength(historyBefore);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(Number(beforeHandle.getAttribute('aria-valuenow'))).toBeCloseTo(0.25);
    expect(Number.parseFloat(totalInput().value)).toBeCloseTo(0.5);
    expect(fixture.snapshot.workspace.history).toHaveLength(historyBefore);

    // Drag before handle left and release -> 1 reversible history entry, inspector and handle stay synced.
    await act(async () => {
      beforeHandle.dispatchEvent(pointer('pointerdown', 75, 2));
      beforeHandle.dispatchEvent(pointer('pointermove', 25, 2));
      beforeHandle.dispatchEvent(pointer('pointerup', 25, 2));
    });
    expect(fixture.snapshot.workspace.history).toHaveLength(historyBefore + 1);
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'edit',
      before: { id: 'cut-transition-edit', transition: { before: 0.25, after: 0.25 } },
      after: {
        id: 'cut-transition-edit',
        transition: { before: expect.closeTo(0.75), after: 0.25 },
      },
    });
    expect(Number.parseFloat(totalInput().value)).toBeCloseTo(1.0);

    // Drag after handle right from 2.25s (225px) to 3.0s (300px) -> independent after update, 1 history entry.
    await act(async () => {
      afterHandle.dispatchEvent(pointer('pointerdown', 225, 3));
      afterHandle.dispatchEvent(pointer('pointermove', 300, 3));
      afterHandle.dispatchEvent(pointer('pointerup', 300, 3));
    });
    expect(fixture.snapshot.workspace.history).toHaveLength(historyBefore + 2);
    expect(committedEditorFixtureProjection(fixture.snapshot).document.edits).toEqual([
      expect.objectContaining({
        id: 'cut-transition-edit',
        transition: expect.objectContaining({
          before: expect.closeTo(0.75),
          after: expect.closeTo(1.0),
        }),
      }),
    ]);
    expect(Number.parseFloat(totalInput().value)).toBeCloseTo(1.75);

    // Undo and redo synchronize document, timeline handles, and inspector.
    await fixture.click('undo');
    expect(Number(afterHandle.getAttribute('aria-valuenow'))).toBeCloseTo(0.25);
    expect(Number(beforeHandle.getAttribute('aria-valuenow'))).toBeCloseTo(0.75);
    expect(Number.parseFloat(totalInput().value)).toBeCloseTo(1.0);

    await fixture.click('undo');
    expect(Number(beforeHandle.getAttribute('aria-valuenow'))).toBeCloseTo(0.25);
    expect(Number.parseFloat(totalInput().value)).toBeCloseTo(0.5);

    await fixture.click('redo');
    expect(Number(beforeHandle.getAttribute('aria-valuenow'))).toBeCloseTo(0.75);
    expect(Number.parseFloat(totalInput().value)).toBeCloseTo(1.0);
  } finally {
    await fixture.cleanup();
  }
});

it('projects transient cut transition preview edits into preview stage inputs in advanced mode only', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = await import('react-dom/client');
  const { createQuickEditAdvancedState } =
    await import('../../features/video/review/advanced/defaults');
  const { createReviewTimeMap } = await import('../../features/video/review/timeline');
  const cutEdit = {
    id: 'cut-preview',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
    transition: { type: 'dissolve' as const, before: 0.25, after: 0.25 },
  };
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const timeMap = createReviewTimeMap(4, [cutEdit]);
  const container = document.createElement('div');
  const root = createRoot(container);
  let result!: ReturnType<typeof useReviewPreviewInputs>;
  const bytes = new Blob(['asset']);
  const readAnnotationResource = vi.fn(async () => bytes);
  const setActiveSelection = vi.fn();
  const setSelection = vi.fn();
  const onMediaError = vi.fn();
  const retryAssetAvailability = vi.fn();
  const seek = vi.fn();
  const play = vi.fn();
  const resource = {
    file: new File(['video'], 'clip.webm', { type: 'video/webm' }),
    url: 'blob:preview-cut',
    session: {
      readAnnotationResource,
      getSnapshot: () => ({
        snapshot: { workspace: { revision: 1, effectSnapshots: [] } },
        document: { edits: [cutEdit], annotations: [], canvasComments: [] },
      }),
    },
  } as unknown as Parameters<typeof useReviewPreviewInputs>[0];
  const makeState = (mode: 'basic' | 'advanced') =>
    ({
      busy: false,
      playing: false,
      voiceoverSilent: false,
      time: 0.9,
      playheadClock: { read: () => 0.9, subscribe: () => () => {} },
      seekRevision: 0,
      setMessage: vi.fn(),
      beforeAction: (fn: () => void) => fn(),
      play,
      setActiveSelection,
      seek,
      keyCues: [],
      clickCues: [],
      source: { duration: 4, width: 1280, height: 720, mimeType: 'video/webm', size: 100 },
      video: { current: null },
      displayRegion: undefined,
      onTime: () => 0.9,
      setSelection,
      onMediaPlayback: vi.fn(),
      onEnded: vi.fn(),
      onMediaError,
      recovering: false,
      readPosition: () => ({ source: { sourceTime: 0.9, mediaTime: 0.9 }, resultTime: 0.9 }),
      text: { jump: vi.fn() },
      features: {
        cursorAppearance: undefined,
        cursorMotions: undefined,
        recordedCursor: false,
        webcam: undefined,
        canvas: undefined,
        sourceFilters: undefined,
        sourceStyles: undefined,
        windowHeader: undefined,
        zoomRegions: [],
        background: advanced.background,
        zoomApplied: false,
        zoomTrackVisible: false,
        overlaysVisible: true,
        annotationEffects: undefined,
      },
      composer: { annotation: null, change: vi.fn() },
      snapshot: { document: { edits: [cutEdit], canvasComments: [], annotations: [] } },
      webcam: {
        failed: false,
        pending: false,
        retry: vi.fn(),
        crop: vi.fn(),
        place: vi.fn(),
        placement: null,
        resourceAttempt: 0,
        selectVisible: vi.fn(),
        selection: null,
        time: 0.9,
        sourceTime: 0.9,
      },
      timeline: { sceneOutputTime: 0.9, resultDuration: 3, timeMap },
      editing: { exporter: { phase: 'idle' } },
      advanced: { ...advanced, ui: { ...advanced.ui, mode } },
      presentation: { settings: advanced.presentation },
      watermark: {
        settings: advanced.watermark,
        pending: false,
        preview: vi.fn(),
        change: vi.fn(),
        onResourceError: vi.fn(),
        resourceRetryGeneration: 0,
      },
      exporter: { retryAssetAvailability, index: null, renderSettings: {} },
      backgroundImport: { pending: false },
      zoom: {
        selected: null,
        previewRegion: (r: unknown) => r,
        preview: vi.fn(),
        previewChanges: vi.fn(),
        change: vi.fn(),
        setSelection: vi.fn(),
      },
    }) as unknown as Parameters<typeof useReviewPreviewInputs>[1];

  function Probe(props: {
    mode: 'basic' | 'advanced';
    preview: Parameters<typeof useReviewPreviewInputs>[2];
  }) {
    result = useReviewPreviewInputs(resource, makeState(props.mode), props.preview);
    return null;
  }

  try {
    act(() =>
      root.render(
        <Probe
          mode="advanced"
          preview={{
            editId: 'cut-preview',
            transition: { type: 'dissolve', before: 0.8, after: 0.25 },
          }}
        />
      )
    );
    expect(result.scene.edits).toEqual([
      expect.objectContaining({
        id: 'cut-preview',
        transition: { type: 'dissolve', before: 0.8, after: 0.25 },
      }),
    ]);

    const commands = result.commands;
    act(() => root.render(<Probe mode="advanced" preview={null} />));
    expect(result.commands).toBe(commands);
    commands.onTime();
    const updatePoint = setSelection.mock.lastCall![0];
    expect(updatePoint({ kind: 'point', time: 0 })).toEqual({ kind: 'point', time: 0.9 });
    const range = { kind: 'range', start: 0, end: 1 };
    expect(updatePoint(range)).toBe(range);
    commands.onError();
    expect(onMediaError).toHaveBeenCalledOnce();
    commands.onAssetsReady();
    expect(retryAssetAvailability).toHaveBeenCalledOnce();
    commands.select({ kind: 'none' });
    expect(setActiveSelection).toHaveBeenCalledWith({ kind: 'none' });
    commands.beforeAction(() => commands.seek(2, false));
    expect(seek).toHaveBeenCalledWith(2, false);
    commands.play();
    expect(play).toHaveBeenCalledOnce();
    const abort = new AbortController();
    expect(await commands.readAsset('local', abort.signal)).toBe(bytes);
    abort.abort();
    await expect(commands.readAsset('local', abort.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(readAnnotationResource).toHaveBeenCalledOnce();
    expect(result.scene.edits).toEqual([
      expect.objectContaining({
        id: 'cut-preview',
        transition: { type: 'dissolve', before: 0.25, after: 0.25 },
      }),
    ]);

    act(() =>
      root.render(
        <Probe
          mode="basic"
          preview={{
            editId: 'cut-preview',
            transition: { type: 'dissolve', before: 0.8, after: 0.25 },
          }}
        />
      )
    );
    expect(result.scene.edits[0]).not.toHaveProperty('transition');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each(['annotationEffects', 'text'] as const)(
  'toggles mounted %s lane visibility in both directions without rerendering unrelated lanes or the inspector',
  async (track) => {
    const fixture = createEditorFixture(integration);
    try {
      await act(async () =>
        fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
      );
      await fixture.click('advancedEditing');
      await fixture.flush();
      const settings = fixture.host.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.trackSettings"]'
      )!;
      expect(settings).not.toBeNull();
      await act(async () => settings.click());
      const toggle = fixture.host.querySelector<HTMLButtonElement>(
        `[data-review-header-track="${track}"] [role="switch"]`
      )!;
      expect(toggle).not.toBeNull();
      expect(toggle.getAttribute('aria-checked')).toBe('true');

      // Baseline before fix: toggling a lane switch rerenders ReviewEditor, ReviewInspectorBinding,
      // and all mounted unrelated ReviewTrackRow lanes on each direction.
      for (const expected of ['false', 'true'] as const) {
        integration.laneRender.mockClear();
        integration.inspectorRender.mockClear();
        await act(async () => toggle.click());
        expect(toggle.getAttribute('aria-checked')).toBe(expected);
        const unrelatedLanes = integration.laneRender.mock.calls
          .map(([rendered]) => rendered)
          .filter((rendered) => rendered !== track);
        expect(unrelatedLanes).toEqual([]);
        expect(integration.inspectorRender).not.toHaveBeenCalled();
      }
    } finally {
      await fixture.cleanup();
    }
  }
);

it('keeps authored source and focus lanes idle during ordinary point seeks', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'seek-speed',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'speed',
          kind: 'speed',
          start: 1,
          end: 2,
          requestedStart: 1,
          requestedEnd: 2,
          rate: 2,
          audio: 'speed',
        },
      },
    ],
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();
    await fixture.addFocus(0.2, 0.8);
    await fixture.flush();
    await fixture.selectRulerRange(2.4, 2.4);
    await fixture.flush();
    integration.laneRender.mockClear();
    await fixture.selectRulerRange(3, 3);
    expect(fixture.host.querySelector('video')!.currentTime).toBe(3);
    expect(integration.laneRender.mock.calls.map(([lane]) => lane)).not.toContain('source');
    expect(integration.laneRender.mock.calls.map(([lane]) => lane)).not.toContain('zoom');
  } finally {
    await fixture.cleanup();
  }
});

it('keeps timeline lane and inspector comment hover out of unrelated lane and editor rerenders', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'note-hover',
        at: 1,
        target: 'annotation',
        before: null,
        after: {
          id: 'hover-note',
          text: 'Hover target note',
          anchor: { kind: 'point', time: 1 },
        },
      },
    ],
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();

    const plane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"]'
    )!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, gutter + 400, 160));
    const sourceLane = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.sourceLane"]'
    )!;
    const ruler = fixture.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.ruler"]')!;
    const textTrack = fixture.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.textTrack"]'
    )!;
    expect(sourceLane).not.toBeNull();
    expect(ruler).not.toBeNull();
    expect(textTrack).not.toBeNull();

    const pointerMove = (clientX: number, clientY = 20) => {
      const event = new MouseEvent('pointermove', { bubbles: true, clientX, clientY });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };

    // Crossing lanes updates hover guide and local cursor imperatively without rerendering
    // ReviewTimelineSurface, ReviewEditor, ReviewInspectorBinding, or mounted lanes.
    integration.editorRender.mockClear();
    integration.inspectorRender.mockClear();
    integration.laneRender.mockClear();
    for (const [target, x, expectsRangeCursor] of [
      [sourceLane, gutter + 80, false],
      [ruler, gutter + 120, true],
      [textTrack, gutter + 160, false],
      [sourceLane, gutter + 200, false],
    ] as const) {
      await act(async () => target.dispatchEvent(pointerMove(x)));
      expect(
        fixture.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.hoverTime"]')?.style
          .left
      ).toBe(`${x}px`);
      expect(plane.style.cursor).toBe('default');
      if (expectsRangeCursor) expect(ruler.style.cursor).toContain('4 16, cell');
      else expect(ruler.style.cursor).toBe('');
    }
    expect(integration.laneRender).not.toHaveBeenCalled();
    expect(integration.editorRender).not.toHaveBeenCalled();
    expect(integration.inspectorRender).not.toHaveBeenCalled();

    // Baseline before fix: hovering a saved comment in the inspector calls state.setHovered,
    // rerendering ReviewEditor and all mounted ReviewTrackRow lanes.
    await fixture.click('comments');
    const noteRow = fixture.host.querySelector<HTMLLIElement>('.review-inspector-list li')!;
    expect(noteRow).not.toBeNull();
    integration.editorRender.mockClear();
    integration.laneRender.mockClear();
    await act(async () => {
      noteRow.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    await act(async () => {
      noteRow.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    });
    expect(integration.editorRender).not.toHaveBeenCalled();
    expect(integration.laneRender).not.toHaveBeenCalled();
  } finally {
    await fixture.cleanup();
  }
});

it('updates cut transition fields live on handle drag without root or lane commits', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'add-cut-transition',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'cut-transition',
          kind: 'cut',
          start: 1,
          end: 2,
          requestedStart: 1,
          requestedEnd: 2,
          transition: { type: 'dissolve', before: 0.25, after: 0.25 },
        },
      },
    ],
  });
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();

    const cutButton = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-removal-key="edit:cut-transition"] button'
    )!;
    expect(cutButton).not.toBeNull();
    await act(async () => cutButton.click());

    const afterHandle = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="after"]'
    )!;
    const totalInput = fixture.host.querySelector<HTMLInputElement>(
      'aside input[aria-label="gallery.videoReview.zoomTransitionDuration"]'
    )!;
    expect(afterHandle).not.toBeNull();
    expect(totalInput).not.toBeNull();
    expect(Number.parseFloat(totalInput.value)).toBeCloseTo(0.5);

    vi.spyOn(afterHandle.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 400, 48)
    );
    Object.assign(afterHandle, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const dispatchHandle = async (type: 'pointerdown' | 'pointermove' | 'pointerup', x: number) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        clientX: x,
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      await act(async () => afterHandle.dispatchEvent(event));
    };

    await dispatchHandle('pointerdown', 225);
    integration.editorRender.mockClear();
    integration.laneRender.mockClear();

    for (const x of [250, 275, 300]) {
      await dispatchHandle('pointermove', x);
    }

    // Inspector stays live during drag while ReviewEditor and mounted lanes avoid per-move commits.
    expect(Number.parseFloat(totalInput.value)).toBeCloseTo(1.25);
    expect(integration.editorRender).not.toHaveBeenCalled();
    expect(integration.laneRender).not.toHaveBeenCalled();

    await dispatchHandle('pointerup', 300);
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'edit',
      after: {
        id: 'cut-transition',
        kind: 'cut',
        transition: { type: 'dissolve', before: 0.25, after: 1 },
      },
    });
  } finally {
    await fixture.cleanup();
  }
});

it('keeps unrelated lanes and preview idle across track, tab, and item switches', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'add-cut',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'cut-1',
          kind: 'cut',
          start: 0.5,
          end: 1.5,
          requestedStart: 0.5,
          requestedEnd: 1.5,
        },
      },
      {
        id: 'add-speed',
        at: 2,
        target: 'edit',
        before: null,
        after: {
          id: 'speed-1',
          kind: 'speed',
          start: 2,
          end: 3,
          requestedStart: 2,
          requestedEnd: 3,
          rate: 2,
          audio: 'speed',
        },
      },
    ],
  });
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();

    // 1. Track switch (zoom -> text): only outgoing/incoming lanes render; preview stays idle.
    const zoomHeader = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-header-track="zoom"] [data-review-track-select]'
    )!;
    const textHeader = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-header-track="text"] [data-review-track-select]'
    )!;
    const sourceHeader = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-header-track="source"] [data-review-track-select]'
    )!;
    expect(zoomHeader).not.toBeNull();
    expect(textHeader).not.toBeNull();
    expect(sourceHeader).not.toBeNull();

    await act(async () => zoomHeader.click());
    integration.laneRender.mockClear();
    integration.previewRender.mockClear();

    await act(async () => textHeader.click());
    expect(fixture.host.querySelector('aside header h2')?.textContent).toBe(
      'gallery.videoReview.textTrack/gallery.videoReview.trackText'
    );
    const unrelatedOnTrackSwitch = integration.laneRender.mock.calls
      .map(([rendered]) => rendered)
      .filter((rendered) => rendered !== 'zoom' && rendered !== 'text');
    expect(unrelatedOnTrackSwitch).toEqual([]);
    expect(integration.previewRender).not.toHaveBeenCalled();

    // 2. Inspector section navigation (text track -> comments -> back to text track): no lanes or preview rerender.
    integration.laneRender.mockClear();
    integration.previewRender.mockClear();
    await fixture.click('comments');
    expect(fixture.host.querySelector('aside header h2')?.textContent).toBe(
      'gallery.videoReview.comments'
    );
    await act(async () =>
      fixture.host
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.inspectorBack"]')!
        .click()
    );
    expect(fixture.host.querySelector('aside header h2')?.textContent).toBe(
      'gallery.videoReview.textTrack/gallery.videoReview.trackText'
    );
    expect(integration.laneRender).not.toHaveBeenCalled();
    expect(integration.previewRender).not.toHaveBeenCalled();

    // 3. Track workspace tab switching on source (list -> information -> list): no lanes or preview rerender.
    await act(async () => sourceHeader.click());
    const tabs = Array.from(
      fixture.host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.trackWorkspace"] [role="tab"]'
      )
    );
    expect(tabs.length).toBeGreaterThan(1);
    const listTab = tabs[0]!;
    const infoTab = tabs.at(-1)!;
    integration.laneRender.mockClear();
    integration.previewRender.mockClear();
    await act(async () => infoTab.click());
    expect(infoTab.getAttribute('aria-selected')).toBe('true');
    await act(async () => listTab.click());
    expect(listTab.getAttribute('aria-selected')).toBe('true');
    expect(integration.laneRender).not.toHaveBeenCalled();
    expect(integration.previewRender).not.toHaveBeenCalled();

    // 4. Source item switch (cut-1 -> speed-1): inspector updates live; unrelated lanes stay idle.
    const cutButton = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-removal-key="edit:cut-1"] button'
    )!;
    const speedButton = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-removal-key="edit:speed-1"] button'
    )!;
    expect(cutButton).not.toBeNull();
    expect(speedButton).not.toBeNull();

    await act(async () => cutButton.click());
    expect(
      fixture.host.querySelector('aside button[aria-label="gallery.videoReview.deleteSelected"]')
    ).not.toBeNull();
    expect(fixture.host.querySelector(averageSpeedField)).toBeNull();

    integration.laneRender.mockClear();
    await act(async () => speedButton.click());
    expect(fixture.host.querySelector(averageSpeedField)).not.toBeNull();
    const unrelatedOnItemSwitch = integration.laneRender.mock.calls
      .map(([rendered]) => rendered)
      .filter((rendered) => rendered !== 'source');
    expect(unrelatedOnItemSwitch).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

it('keeps ReviewTimelineBinding idle across pure inspector navigation when timeline props are unchanged', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();

    const textHeader = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-header-track="text"] [data-review-track-select]'
    )!;
    const previewSettings = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.previewSettings"]'
    )!;
    expect(textHeader).not.toBeNull();
    expect(previewSettings).not.toBeNull();

    await act(async () => textHeader.click());
    expect(fixture.host.querySelector('aside header h2')?.textContent).toBe(
      'gallery.videoReview.textTrack/gallery.videoReview.trackText'
    );

    // Pure inspector navigation (text -> preview settings -> back to text) leaves all
    // ReviewTimelineBinding semantic props unchanged (including comments and export flags).
    integration.timelineRender.mockClear();
    integration.laneRender.mockClear();
    integration.previewRender.mockClear();

    await act(async () => previewSettings.click());
    expect(fixture.host.querySelector('aside header h2')?.textContent).toBe(
      'gallery.videoReview.settingsHeading/gallery.videoReview.previewSection'
    );
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.previewInspector"]')
    ).not.toBeNull();

    expect(fixture.host.querySelector('[data-ui="gallery.videoReview.inspectorBack"]')).toBeNull();
    expect(fixture.host.querySelector('aside header h2 svg')).not.toBeNull();
    await act(async () => {
      fixture.host
        .querySelector('[data-ui="gallery.videoReview.previewInspector"]')!
        .dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
    });
    expect(fixture.host.querySelector('aside header h2')?.textContent).toBe(
      'gallery.videoReview.textTrack/gallery.videoReview.trackText'
    );
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.previewInspector"]')
    ).toBeNull();

    expect(integration.timelineRender).not.toHaveBeenCalled();
    expect(integration.laneRender).not.toHaveBeenCalled();
    expect(integration.previewRender).not.toHaveBeenCalled();
  } finally {
    await fixture.cleanup();
  }
});

it('keeps timeline commands fresh after bailout and rerenders ReviewTimelineBinding on real prop changes', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();

    const textHeader = fixture.host.querySelector<HTMLButtonElement>(
      '[data-review-header-track="text"] [data-review-track-select]'
    )!;
    const previewSettings = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.previewSettings"]'
    )!;
    const commentsButton = fixture.host.querySelector<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.comments"]'
    )!;
    const magnetToggle = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.annotationMagnetToggle"]'
    )!;
    expect(textHeader).not.toBeNull();
    expect(previewSettings).not.toBeNull();
    expect(commentsButton).not.toBeNull();
    expect(magnetToggle).not.toBeNull();

    await act(async () => textHeader.click());
    expect(fixture.host.querySelector('aside header h2')?.textContent).toBe(
      'gallery.videoReview.textTrack/gallery.videoReview.trackText'
    );

    // Open Preview Settings so ReviewTimelineHost bails out while navigation.shown changes.
    integration.timelineRender.mockClear();
    await act(async () => previewSettings.click());
    expect(fixture.host.querySelector('aside header h2')?.textContent).toBe(
      'gallery.videoReview.settingsHeading/gallery.videoReview.previewSection'
    );
    expect(integration.timelineRender).not.toHaveBeenCalled();

    // Clicking text track header while bailed out must use the latest navigation closure
    // (returning from preview to text instead of seeing stale section === 'text').
    await act(async () => textHeader.click());
    expect(fixture.host.querySelector('aside header h2')?.textContent).toBe(
      'gallery.videoReview.textTrack/gallery.videoReview.trackText'
    );
    expect(
      fixture.host.querySelector('[data-ui="gallery.videoReview.previewInspector"]')
    ).toBeNull();

    // Opening Comments changes commentsActive -> ReviewTimelineBinding must commit and update aria-pressed.
    integration.timelineRender.mockClear();
    await act(async () => commentsButton.click());
    expect(integration.timelineRender).toHaveBeenCalled();
    expect(commentsButton.getAttribute('aria-pressed')).toBe('true');

    // Returning to Text clears commentsActive -> ReviewTimelineBinding commits and clears aria-pressed.
    integration.timelineRender.mockClear();
    await act(async () => textHeader.click());
    expect(integration.timelineRender).toHaveBeenCalled();
    expect(commentsButton.getAttribute('aria-pressed')).toBe('false');

    // Toggling annotation magnet changes timeline preference -> ReviewTimelineBinding commits and updates aria-pressed.
    const beforeMagnet = magnetToggle.getAttribute('aria-pressed');
    integration.timelineRender.mockClear();
    await act(async () => magnetToggle.click());
    expect(integration.timelineRender).toHaveBeenCalled();
    expect(magnetToggle.getAttribute('aria-pressed')).toBe(
      beforeMagnet === 'true' ? 'false' : 'true'
    );

    // Supported public VideoReview always wires onProjectCreated, so New Project is present in the action menu.
    const moreActions = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.moreActions"]'
    )!;
    expect(moreActions).not.toBeNull();
    await act(async () => moreActions.click());
    expect(document.querySelector('[data-ui="gallery.videoReview.newProject"]')).not.toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

it('updates preview settings and fullscreen labels on live locale change on a paused editor', async () => {
  const fixture = createEditorFixture(integration);
  integration.useRealTranslations = true;
  try {
    await prepareCompositionTranslations('gallery', 'en');
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.flush();

    const previewSettings = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.previewSettings"]'
    )!;
    const fullscreen = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.fullscreen"]'
    )!;
    const video = fixture.host.querySelector<HTMLVideoElement>(
      '[data-ui="gallery.videoReview.stage"] video'
    )!;
    expect(previewSettings).not.toBeNull();
    expect(fullscreen).not.toBeNull();
    expect(video).not.toBeNull();

    const enPreviewSettings = translate('gallery.videoReview.projectSettings');
    const enFullscreen = translate('videoEditor.stage.enterFullscreen');
    expect(enPreviewSettings).not.toBe('gallery.videoReview.projectSettings');
    expect(enFullscreen).not.toBe('videoEditor.stage.enterFullscreen');
    expect(previewSettings.getAttribute('aria-label')).toBe(enPreviewSettings);
    expect(previewSettings.getAttribute('title')).toBe(enPreviewSettings);
    expect(fullscreen.getAttribute('aria-label')).toBe(enFullscreen);
    expect(fullscreen.getAttribute('title')).toBe(enFullscreen);
    expect(video.paused).toBe(true);
    expect(video.play).not.toHaveBeenCalled();

    const revisionBefore = fixture.snapshot.workspace.revision;
    await act(async () => {
      await setLocalePreference('ru');
    });
    await vi.waitFor(() => expect(document.documentElement.lang).toBe('ru'));

    const ruPreviewSettings = translate('gallery.videoReview.projectSettings');
    const ruFullscreen = translate('videoEditor.stage.enterFullscreen');
    expect(ruPreviewSettings).not.toBe(enPreviewSettings);
    expect(ruPreviewSettings).not.toBe('gallery.videoReview.projectSettings');
    expect(ruFullscreen).not.toBe(enFullscreen);
    expect(ruFullscreen).not.toBe('videoEditor.stage.enterFullscreen');

    expect(previewSettings.getAttribute('aria-label')).toBe(ruPreviewSettings);
    expect(previewSettings.getAttribute('title')).toBe(ruPreviewSettings);
    expect(fullscreen.getAttribute('aria-label')).toBe(ruFullscreen);
    expect(fullscreen.getAttribute('title')).toBe(ruFullscreen);
    expect(video.paused).toBe(true);
    expect(video.play).not.toHaveBeenCalled();
    expect(fixture.snapshot.workspace.revision).toBe(revisionBefore);
  } finally {
    await fixture.cleanup();
    integration.useRealTranslations = false;
    await setLocalePreference('en');
  }
});

it('does not rerender ReviewTimelineBinding on a geometry-independent annotation control edit', async () => {
  const fixture = createEditorFixture(integration);
  let releasePublication: (() => void) | undefined;
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();

    const source = readFileSync(
      'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
      'utf8'
    );
    const retainedSnapshot = {
      id: `effect:${'a'.repeat(64)}`,
      sha256: 'a'.repeat(64),
      source,
      schemaVersion: 'sniptale.animation.v1' as const,
      kind: 'standalone' as const,
      documentId: 'sniptale-callout',
      retainedByteLength: new TextEncoder().encode(source).byteLength,
      assets: [],
    };
    await act(async () => {
      await fixture.liveSession.applyAnnotationEffect({
        expectedSourceAssetId: 'file',
        snapshot: retainedSnapshot,
        instance: {
          id: 'callout-1',
          snapshotId: retainedSnapshot.id,
          start: 0.5,
          end: 2.5,
          enabled: true,
          attachment: 'content',
          transform: { x: 0.2, y: 0.2, width: 0.4, height: 0.2, rotation: 0 },
          controls: {},
          anchors: { tip: { x: 0.4, y: 0.4 } },
          order: 0,
        },
        resources: [],
        signal: new AbortController().signal,
      });
    });

    const plate = fixture.host.querySelector<HTMLElement>(
      '[data-annotation-effect-id="callout-1"]'
    );
    expect(plate).not.toBeNull();
    await act(async () => {
      plate!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    const appearanceTab = fixture.host.querySelector<HTMLButtonElement>(
      '[data-inspector-tab-motion="sdk:appearance"] [role="tab"]'
    );
    expect(appearanceTab).not.toBeNull();
    await act(async () => appearanceTab!.click());
    expect(fixture.host.querySelector('[data-section="sdk:appearance"]')).not.toBeNull();

    const autosaveStatus = () =>
      fixture.host
        .querySelector<HTMLButtonElement>('[data-ui="autosave-control"] button')
        ?.getAttribute('aria-label');

    const stepOpacity = async () => {
      const slider = fixture.host.querySelector<HTMLInputElement>(
        '[data-section="sdk:appearance"] input[type="range"][aria-label="Opacity range"]'
      );
      expect(slider).not.toBeNull();
      await act(async () => {
        slider!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      });
      await act(async () => {
        slider!.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }));
      });
    };

    // First edit establishes committed history state before measuring geometry-independent commits.
    await stepOpacity();
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.dirty');
    await act(async () => {
      await fixture.liveSession.drainAutosave(['content']);
    });
    expect(
      fixture.liveSession.getSnapshot().document.advancedContent.annotationEffects?.instances[0]
        ?.controls['opacity']
    ).toBe(99);
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.dirty');
    await fixture.flush();
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.saved');

    integration.timelineRender.mockClear();
    integration.laneRender.mockClear();

    // Second geometry-independent control edit updates save status without rerendering the timeline.
    await stepOpacity();
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.dirty');
    expect(integration.timelineRender).not.toHaveBeenCalled();
    expect(integration.laneRender).not.toHaveBeenCalled();

    await act(async () => {
      await fixture.liveSession.drainAutosave(['content']);
    });
    expect(
      fixture.liveSession.getSnapshot().document.advancedContent.annotationEffects?.instances[0]
        ?.controls['opacity']
    ).toBe(98);
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.dirty');
    expect(integration.timelineRender).not.toHaveBeenCalled();
    expect(integration.laneRender).not.toHaveBeenCalled();

    const basePublication = fixture.publication.getMockImplementation()!;
    let publicationStarted!: () => void;
    const publicationEntered = new Promise<void>((resolve) => {
      publicationStarted = resolve;
    });
    const publicationGate = new Promise<void>((resolve) => {
      releasePublication = resolve;
    });
    fixture.publication.mockImplementationOnce(async (args) => {
      publicationStarted();
      await publicationGate;
      return basePublication(args);
    });

    let flushPromise!: Promise<void>;
    await act(async () => {
      flushPromise = fixture.liveSession.flush();
      await publicationEntered;
    });
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.saving');
    expect(integration.timelineRender).not.toHaveBeenCalled();
    expect(integration.laneRender).not.toHaveBeenCalled();

    await act(async () => {
      releasePublication?.();
      await flushPromise;
    });
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.saved');
    expect(integration.timelineRender).not.toHaveBeenCalled();
    expect(integration.laneRender).not.toHaveBeenCalled();

    // Geometry/timing and visibility edits must still propagate to the timeline subtree.
    const activePlate = fixture.host.querySelector<HTMLElement>(
      '[data-annotation-effect-id="callout-1"]'
    );
    expect(activePlate).not.toBeNull();
    await act(async () => {
      activePlate!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
      );
    });
    await act(async () => {
      await fixture.liveSession.drainAutosave(['content']);
    });
    expect(integration.timelineRender).toHaveBeenCalled();
    expect(
      fixture.host
        .querySelector<HTMLElement>('[data-annotation-effect-id="callout-1"]')
        ?.getAttribute('data-review-snap-start')
    ).toBe('0.6');

    integration.timelineRender.mockClear();
    const actions = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorActionMenuTrigger"]'
    )!;
    await act(async () => actions.click());
    expect(actions.getAttribute('aria-expanded')).toBe('true');
    const hide = fixture.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.inspectorActionMenu"] [aria-label="gallery.videoReview.hideFromVideo"]'
    );
    expect(hide).not.toBeNull();
    await act(async () => hide!.click());
    await act(async () => {
      await fixture.liveSession.drainAutosave(['content']);
    });
    expect(integration.timelineRender).toHaveBeenCalled();
    expect(
      fixture.host
        .querySelector<HTMLElement>('[data-annotation-effect-id="callout-1"]')
        ?.getAttribute('data-enabled')
    ).toBe('false');
  } finally {
    releasePublication?.();
    await fixture.cleanup();
  }
});

it('avoids root, preview, and lane rerenders on pending/saving transitions with accurate feedback', async () => {
  const fixture = createEditorFixture(integration);
  let pendingAdmissionGate: { entered: () => void; held: Promise<void> } | null = null;
  let releaseAdmission: (() => void) | undefined;
  let releasePublication: (() => void) | undefined;
  let drainPromise: Promise<unknown> | undefined;
  let flushPromise: Promise<unknown> | undefined;
  let undoPromise: Promise<unknown> | undefined;

  const baseAcquireCheckpointEdit = reviewSessionPersistence.acquireSyncCheckpointEdit;
  vi.spyOn(reviewSessionPersistence, 'acquireSyncCheckpointEdit').mockImplementation(async () => {
    const gate = pendingAdmissionGate;
    if (gate) {
      pendingAdmissionGate = null;
      gate.entered();
      await gate.held;
    }
    return baseAcquireCheckpointEdit();
  });

  const armCheckpointAdmissionGate = () => {
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    pendingAdmissionGate = { entered, held };
    releaseAdmission = release;
    return { started, release };
  };

  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();

    const source = readFileSync(
      'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
      'utf8'
    );
    const retainedSnapshot = {
      id: `effect:${'b'.repeat(64)}`,
      sha256: 'b'.repeat(64),
      source,
      schemaVersion: 'sniptale.animation.v1' as const,
      kind: 'standalone' as const,
      documentId: 'sniptale-callout',
      retainedByteLength: new TextEncoder().encode(source).byteLength,
      assets: [],
    };
    await act(async () => {
      await fixture.liveSession.applyAnnotationEffect({
        expectedSourceAssetId: 'file',
        snapshot: retainedSnapshot,
        instance: {
          id: 'callout-status-1',
          snapshotId: retainedSnapshot.id,
          start: 0.5,
          end: 2.5,
          enabled: true,
          attachment: 'content',
          transform: { x: 0.2, y: 0.2, width: 0.4, height: 0.2, rotation: 0 },
          controls: {},
          anchors: { tip: { x: 0.4, y: 0.4 } },
          order: 0,
        },
        resources: [],
        signal: new AbortController().signal,
      });
    });

    const plate = fixture.host.querySelector<HTMLElement>(
      '[data-annotation-effect-id="callout-status-1"]'
    );
    expect(plate).not.toBeNull();
    await act(async () => {
      plate!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    const appearanceTab = fixture.host.querySelector<HTMLButtonElement>(
      '[data-inspector-tab-motion="sdk:appearance"] [role="tab"]'
    );
    expect(appearanceTab).not.toBeNull();
    await act(async () => appearanceTab!.click());
    expect(fixture.host.querySelector('[data-section="sdk:appearance"]')).not.toBeNull();

    const autosaveStatus = () =>
      fixture.host
        .querySelector<HTMLButtonElement>('[data-ui="autosave-control"] button')
        ?.getAttribute('aria-label');
    const saveBanner = () => fixture.host.querySelector('[data-review-issue="save"][role="alert"]');
    const retrySave = () =>
      saveBanner()?.querySelector<HTMLButtonElement>(
        'button[aria-label="gallery.videoReview.retry"]'
      ) ?? null;
    const clearSurfaceCounters = () => {
      integration.editorRender.mockClear();
      integration.inspectorRender.mockClear();
      integration.previewRender.mockClear();
      integration.laneRender.mockClear();
      integration.timelineRender.mockClear();
    };
    const stepOpacity = async () => {
      const slider = fixture.host.querySelector<HTMLInputElement>(
        '[data-section="sdk:appearance"] input[type="range"][aria-label="Opacity range"]'
      );
      expect(slider).not.toBeNull();
      await act(async () => {
        slider!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      });
      await act(async () => {
        slider!.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }));
      });
    };

    // Establish committed history baseline and clean idle checkpoint state.
    await stepOpacity();
    await act(async () => {
      await fixture.liveSession.drainAutosave(['content']);
    });
    await fixture.flush();
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.saved');
    expect(saveBanner()).toBeNull();
    expect(retrySave()).toBeNull();

    // 1. Mounted edit release with controlled local pending gate (pending: 0 -> 1, saving: false):
    // keydown starts the field gesture; keyup stages content and immediately drains via publishFields().
    // Arm the checkpoint admission gate before keyup so the real release hits pending: 0 -> 1 deterministically.
    const slider = fixture.host.querySelector<HTMLInputElement>(
      '[data-section="sdk:appearance"] input[type="range"][aria-label="Opacity range"]'
    );
    expect(slider).not.toBeNull();
    await act(async () => {
      slider!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(fixture.liveSession.getSnapshot()).toMatchObject({ pending: 0, dirty: false });

    clearSurfaceCounters();
    const editAdmission = armCheckpointAdmissionGate();
    await act(async () => {
      slider!.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }));
      await editAdmission.started;
    });
    expect(fixture.liveSession.getSnapshot().pending).toBe(1);
    expect(fixture.liveSession.getSnapshot().saving).toBeFalsy();
    expect(fixture.liveSession.getSnapshot().dirty).toBe(true);
    // The mounted keyup commits the field gesture once (editor + preview) without a duplicate
    // pending-only root rerender and without rerendering timeline or lanes; toolbar stays dirty.
    expect(integration.editorRender).toHaveBeenCalledTimes(1);
    expect(integration.previewRender).toHaveBeenCalledTimes(1);
    expect(integration.laneRender).not.toHaveBeenCalled();
    expect(integration.timelineRender).not.toHaveBeenCalled();
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.dirty');
    expect(saveBanner()).toBeNull();
    expect(retrySave()).toBeNull();

    await act(async () => {
      editAdmission.release();
      drainPromise = fixture.liveSession.drainAutosave(['content']);
      await drainPromise;
    });
    expect(
      fixture.liveSession.getSnapshot().document.advancedContent.annotationEffects?.instances[0]
        ?.controls['opacity']
    ).toBe(98);
    expect(fixture.liveSession.getSnapshot().pending).toBe(0);
    expect(fixture.liveSession.getSnapshot().dirty).toBe(true);
    expect(integration.laneRender).not.toHaveBeenCalled();
    expect(integration.timelineRender).not.toHaveBeenCalled();
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.dirty');
    expect(saveBanner()).toBeNull();
    expect(retrySave()).toBeNull();

    // 2. Controlled durable publication gate (saving: false -> true -> false):
    // root, inspector, preview, lanes, and timeline must not rerender; toolbar shows saving only on durable save.
    const basePublication = fixture.publication.getMockImplementation()!;
    let publicationStarted!: () => void;
    const publicationEntered = new Promise<void>((resolve) => {
      publicationStarted = resolve;
    });
    const publicationGate = new Promise<void>((resolve) => {
      releasePublication = resolve;
    });
    fixture.publication.mockImplementationOnce(async (args) => {
      publicationStarted();
      await publicationGate;
      return basePublication(args);
    });

    clearSurfaceCounters();
    await act(async () => {
      flushPromise = fixture.liveSession.flush();
      await publicationEntered;
    });
    expect(fixture.liveSession.getSnapshot().saving).toBe(true);
    expect(fixture.liveSession.getSnapshot().pending).toBe(0);
    expect(integration.editorRender).not.toHaveBeenCalled();
    expect(integration.inspectorRender).not.toHaveBeenCalled();
    expect(integration.previewRender).not.toHaveBeenCalled();
    expect(integration.laneRender).not.toHaveBeenCalled();
    expect(integration.timelineRender).not.toHaveBeenCalled();
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.saving');
    expect(saveBanner()).toBeNull();
    expect(retrySave()).toBeNull();

    await act(async () => {
      releasePublication?.();
      await flushPromise;
    });
    expect(fixture.liveSession.getSnapshot()).toMatchObject({
      pending: 0,
      saving: false,
      dirty: false,
      error: null,
    });
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.saved');
    expect(saveBanner()).toBeNull();
    expect(retrySave()).toBeNull();
    expect(integration.timelineRender).not.toHaveBeenCalled();
    expect(integration.laneRender).not.toHaveBeenCalled();

    // 3. Pure local pending transition from a clean saved state (pending: 0 -> 1, dirty: false):
    // root, inspector, preview, lanes, and timeline stay idle; toolbar stays saved; no failure chrome appears.
    clearSurfaceCounters();
    const undoAdmission = armCheckpointAdmissionGate();
    await act(async () => {
      undoPromise = fixture.liveSession.history('undo');
      await undoAdmission.started;
    });
    expect(fixture.liveSession.getSnapshot()).toMatchObject({ pending: 1, dirty: false });
    expect(fixture.liveSession.getSnapshot().saving).toBeFalsy();
    expect(integration.editorRender).not.toHaveBeenCalled();
    expect(integration.inspectorRender).not.toHaveBeenCalled();
    expect(integration.previewRender).not.toHaveBeenCalled();
    expect(integration.laneRender).not.toHaveBeenCalled();
    expect(integration.timelineRender).not.toHaveBeenCalled();
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.saved');
    expect(saveBanner()).toBeNull();
    expect(retrySave()).toBeNull();

    await act(async () => {
      undoAdmission.release();
      await undoPromise;
    });
    expect(fixture.liveSession.getSnapshot()).toMatchObject({ pending: 0, dirty: true });
    expect(autosaveStatus()).toBe('editor.documentActions.autosaveTitle: common.states.dirty');
    expect(saveBanner()).toBeNull();
    expect(retrySave()).toBeNull();

    // 4. A single recovery action accompanies the persistent autosave indicator.
    fixture.publication.mockRejectedValueOnce(new Error('Quota'));
    await act(async () => {
      await expect(fixture.liveSession.flush()).rejects.toThrow('Quota');
    });
    expect(fixture.liveSession.getSnapshot()).toMatchObject({
      error: 'storage',
      dirty: true,
      pending: 0,
      saving: false,
    });
    expect(autosaveStatus()).toBe(
      'editor.documentActions.autosaveTitle: editor.documentActions.saveErrorTitle'
    );
    expect(saveBanner()?.textContent).toContain('gallery.videoReview.saveFailed');
    expect(retrySave()).not.toBeNull();
    expect(
      fixture.host.querySelector('aside button[aria-label="gallery.videoReview.retry"]')
    ).toBeNull();
    await act(async () => retrySave()!.click());
    await vi.waitFor(() => expect(fixture.liveSession.getSnapshot().error).toBeNull());
    expect(saveBanner()).toBeNull();
  } finally {
    pendingAdmissionGate = null;
    releaseAdmission?.();
    releasePublication?.();
    await drainPromise?.catch(() => undefined);
    await flushPromise?.catch(() => undefined);
    await undoPromise?.catch(() => undefined);
    await fixture.cleanup();
  }
});

async function groupedTimelineFixture() {
  const { createReviewRectangle } =
    await import('../../features/video/review/annotation-effects/shape');
  const { createReviewAnnotationTextClip } =
    await import('../../features/video/review/annotation-effects/text-animation');
  const { createQuickEditAdvancedContent } =
    await import('../../features/video/review/advanced/defaults');
  const first = createReviewRectangle(0, 3, 0);
  const second = createReviewRectangle(1, 3, 1);
  const title = createReviewAnnotationTextClip('title', 'Caption', 0, 2, 2);
  const pair = {
    id: 'pair',
    name: 'Background',
    members: [first.id, second.id],
    x: 0.5,
    y: 0.5,
    width: first.width,
    height: first.height,
    rotation: 0,
    scale: 1,
  };
  const after = createQuickEditAdvancedContent();
  after.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [first, second],
    textClips: [title],
    graphicGroups: [pair],
  };
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'graphic',
        at: 1,
        target: 'advancedContent',
        before: createQuickEditAdvancedContent(),
        after,
      },
    ],
  });
  const pill = (id: string) =>
    fixture.host.querySelector<HTMLElement>(`[data-annotation-effect-id="${id}"]`)!;
  return { fixture, first, second, title, pair, pill };
}

it('updates timeline group labels and membership but skips redraws for movement alone', async () => {
  const { fixture, first, second, title, pair, pill } = await groupedTimelineFixture();
  const edit = async (id: string, group: typeof pair, dx = 0) => {
    const before = fixture.liveSession.getSnapshot().document.advancedContent;
    const lane = before.annotationEffects!;
    const shapeClips = lane.shapeClips!.map((item) => ({ ...item, x: item.x + dx }));
    await act(async () => {
      await fixture.liveSession.commit({
        id,
        at: Date.now(),
        target: 'advancedContent',
        before,
        after: {
          ...before,
          annotationEffects: { ...lane, shapeClips, graphicGroups: [group] },
        },
      });
    });
    await fixture.flush();
  };
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();
    expect(pill(first.id).getAttribute('aria-label')).toContain('Background');
    expect(pill(second.id).getAttribute('aria-label')).toContain('Background');
    expect(pill(title.id).hasAttribute('data-graphic-group')).toBe(false);

    integration.timelineRender.mockClear();
    integration.laneRender.mockClear();
    const moved = { ...pair, x: pair.x + 0.1 };
    await edit('move', moved, 0.1);
    const lane = fixture.liveSession.getSnapshot().document.advancedContent.annotationEffects!;
    expect(lane.shapeClips?.[0]?.x).toBe(first.x + 0.1);
    expect(integration.timelineRender).not.toHaveBeenCalled();
    expect(integration.laneRender).not.toHaveBeenCalled();

    const renamed = { ...moved, name: 'Heading' };
    await edit('rename', renamed);
    expect(integration.timelineRender).toHaveBeenCalled();
    expect(pill(first.id).getAttribute('aria-label')).toContain('Heading');
    expect(pill(second.id).getAttribute('aria-label')).toContain('Heading');

    await edit('regroup', { ...renamed, members: [first.id, title.id] });
    expect(pill(second.id).hasAttribute('data-graphic-group')).toBe(false);
    expect(pill(second.id).getAttribute('aria-label')).not.toContain('Heading');
    expect(pill(title.id).getAttribute('data-graphic-group')).toBe(pair.id);
    expect(pill(title.id).getAttribute('aria-label')).toContain('Caption · Heading');
    expect(pill(first.id).getAttribute('data-review-snap-end')).toBe('3');
    expect(pill(title.id).getAttribute('data-review-snap-end')).toBe('2');
  } finally {
    await fixture.cleanup();
  }
});

it('copies the current title after switching away from a grouped shape in the timeline', async () => {
  const { fixture, first, title, pair, pill } = await groupedTimelineFixture();
  const select = (id: string) =>
    act(async () => {
      pill(id).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();
    await select(first.id);
    expect(pill(first.id).getAttribute('aria-pressed')).toBe('true');
    await select(title.id);
    expect(pill(title.id).getAttribute('aria-pressed')).toBe('true');
    await fixture.click('clipboardCopy');
    await select(first.id);
    await fixture.click('clipboardPaste');
    await fixture.flush();
    const lane = fixture.liveSession.getSnapshot().document.advancedContent.annotationEffects!;
    expect(lane.graphicGroups).toEqual([pair]);
    expect(lane.shapeClips).toHaveLength(2);
    expect(lane.textClips?.map((item) => item.text)).toEqual([title.text, title.text]);
    const copy = lane.textClips![1]!;
    expect(copy.id).not.toBe(title.id);
    expect(pill(copy.id).getAttribute('aria-label')).toContain(title.text);
    expect(pill(copy.id).hasAttribute('data-graphic-group')).toBe(false);
  } finally {
    await fixture.cleanup();
  }
});

it('renames one shape in the mounted lane after changing its kind in the inspector', async () => {
  const { createReviewRectangle } =
    await import('../../features/video/review/annotation-effects/shape');
  const { createQuickEditAdvancedContent } =
    await import('../../features/video/review/advanced/defaults');
  const after = createQuickEditAdvancedContent();
  after.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [createReviewRectangle(0, 3, 0)],
  };
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'graphic',
        at: 1,
        target: 'advancedContent',
        before: createQuickEditAdvancedContent(),
        after,
      },
    ],
  });
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();
    const pill = () => fixture.host.querySelector<HTMLElement>('[data-annotation-effect-id]');
    expect(pill()?.getAttribute('aria-label')).toContain('gallery.videoReview.shapeName');
    await act(async () => {
      pill()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    const ellipse = fixture.host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.shapeEllipse"]'
    );
    expect(ellipse).toBeTruthy();
    await act(async () => ellipse!.click());
    await fixture.flush();
    expect(pill()?.getAttribute('aria-label')).toContain('gallery.videoReview.shapeEllipse');
  } finally {
    await fixture.cleanup();
  }
});

it('opens track settings with no pinned rows, restores the filter and keeps the document intact', async () => {
  const fixture = createEditorFixture(integration);
  const { host } = fixture;
  const click = async (selector: string) => {
    const node = host.querySelector<HTMLButtonElement>(selector);
    expect(node, selector).not.toBeNull();
    expect(node?.disabled, selector).toBe(false);
    await act(async () => node?.click());
  };
  const settings = () => click('[data-ui="gallery.videoReview.trackSettings"]');
  const headers = () =>
    [...host.querySelectorAll('[data-review-header-track]')].map((node) =>
      node.getAttribute('data-review-header-track')
    );
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await vi.waitFor(() => expect(fixture.snapshot.workspace.history).toHaveLength(1));
    const before = structuredClone(fixture.snapshot.workspace);
    expect(headers()).toContain('zoom');
    await settings();
    await click('[data-review-header-track="source"] .review-track-pin');
    await settings();
    await click('[aria-label="' + translate('gallery.videoReview.collapseTracks') + '"]');
    expect(headers()).toEqual([]);
    await settings();
    expect(headers()).toContain('zoom');
    await click(
      '[data-review-header-track="zoom"] [aria-label^="' +
        translate('gallery.videoReview.hideTimelineRow') +
        '"]'
    );
    await settings();
    expect(headers()).toEqual([]);
    await click('[aria-label="' + translate('gallery.videoReview.expandTracks') + '"]');
    expect(headers()).toContain('source');
    expect(headers()).not.toContain('zoom');
    await settings();
    await click(
      '[data-review-header-track="zoom"] [aria-label^="' +
        translate('gallery.videoReview.showTimelineRow') +
        '"]'
    );
    await settings();
    expect(headers()).toContain('zoom');
    expect(fixture.snapshot.workspace).toEqual(before);
  } finally {
    await fixture.cleanup();
  }
});

it('keeps disabled lanes muted with in-place restore and independent layout hiding', async () => {
  const { createQuickEditAdvancedContent } =
    await import('../../features/video/review/advanced/defaults');
  const { createQuickEditAudioClip } = await import('../../features/video/review/advanced/audio');
  const after = createQuickEditAdvancedContent();
  after.audio.music = [
    {
      ...createQuickEditAudioClip({
        id: 'sfx-1',
        assetId: 'asset:sfx',
        timelineStart: 0.5,
        duration: 1.5,
        endMax: 4,
      }),
      role: 'sfx',
    },
  ];
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'seed-music',
        at: 1,
        target: 'advancedContent',
        before: createQuickEditAdvancedContent(),
        after,
      },
    ],
  });
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 4],
    videoCodec: 'vp8',
    audioCodec: 'opus',
    container: 'webm',
    rotation: 0,
  });
  const { host } = fixture;
  const row = (track: string) => host.querySelector<HTMLElement>(`[data-review-track="${track}"]`);
  const header = (track: string) =>
    host.querySelector<HTMLElement>(`[data-review-header-track="${track}"]`);
  const statusToggle = (track: string) => {
    const button =
      header(track)?.querySelector<HTMLButtonElement>(
        '[data-track-controls] button.review-track-status'
      ) ?? header(track)?.querySelector<HTMLButtonElement>('[data-track-controls] button');
    if (!button) throw new Error(`Missing status toggle for ${track}`);
    return button;
  };
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();

    for (const track of ['mouse', 'keyboard', 'originalAudio', 'music'] as const) {
      expect(row(track), track).not.toBeNull();
      expect(row(track)?.getAttribute('data-review-track-muted'), track).toBe('false');
      expect(header(track)?.getAttribute('data-review-header-muted'), track).toBe('false');
      expect(statusToggle(track).disabled, track).toBe(false);
    }

    // Mouse and keyboard remain mounted, muted, and re-enableable in place without touching unrelated lanes.
    for (const family of ['mouse', 'keyboard'] as const) {
      integration.laneRender.mockClear();
      await act(async () => statusToggle(family).click());
      await fixture.flush();
      expect(row(family)).not.toBeNull();
      expect(row(family)?.getAttribute('data-review-track-muted')).toBe('true');
      expect(header(family)?.getAttribute('data-review-header-muted')).toBe('true');
      expect(statusToggle(family).disabled).toBe(false);
      expect(statusToggle(family).getAttribute('aria-pressed')).toBe('false');
      if (family === 'mouse')
        expect(row('mouse')?.querySelector('[data-review-action-key]')).not.toBeNull();
      expect(
        integration.laneRender.mock.calls.filter(([rendered]) => rendered === 'music')
      ).toHaveLength(0);

      integration.laneRender.mockClear();
      await act(async () => statusToggle(family).click());
      await fixture.flush();
      expect(row(family)?.getAttribute('data-review-track-muted')).toBe('false');
      expect(header(family)?.getAttribute('data-review-header-muted')).toBe('false');
      expect(statusToggle(family).getAttribute('aria-pressed')).toBe('true');
      expect(
        integration.laneRender.mock.calls.filter(([rendered]) => rendered === 'music')
      ).toHaveLength(0);
    }

    // Original audio uses shared muted row presentation with no dashed border.
    const originalLane = host.querySelector<HTMLElement>('[data-original-audio-lane]')!;
    expect(originalLane.className).not.toContain('border-dashed');
    await act(async () => statusToggle('originalAudio').click());
    await fixture.flush();
    expect(row('originalAudio')?.getAttribute('data-review-track-muted')).toBe('true');
    expect(originalLane.className).not.toContain('border-dashed');
    await act(async () => statusToggle('originalAudio').click());
    await fixture.flush();
    expect(row('originalAudio')?.getAttribute('data-review-track-muted')).toBe('false');

    // Music/SFX clips stay mounted inside the muted row and restore cleanly.
    await act(async () => statusToggle('music').click());
    await fixture.flush();
    expect(row('music')?.getAttribute('data-review-track-muted')).toBe('true');
    expect(
      row('music')?.querySelector('[data-audio-id="sfx-1"] > .review-timeline-item')
    ).not.toBeNull();
    await act(async () => statusToggle('music').click());
    await fixture.flush();
    expect(row('music')?.getAttribute('data-review-track-muted')).toBe('false');

    // Explicit layout hiding via track settings stays independent from off/on muting.
    const settings = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.trackSettings"]'
    )!;
    await act(async () => settings.click());
    const hideMouse = host.querySelector<HTMLButtonElement>(
      '[data-review-header-track="mouse"] [data-review-row-visibility]'
    )!;
    await act(async () => hideMouse.click());
    await act(async () => settings.click());
    expect(row('mouse')).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function createLiveSeekResizeHarness(options?: Parameters<typeof createEditorFixture>[1]) {
  const makeFrame = () => ({ canvas: document.createElement('canvas'), release: vi.fn() });
  const settle = async () => {
    for (let i = 0; i < 24; i += 1) await Promise.resolve();
  };
  type AdvisoryFrame = ReturnType<typeof makeFrame>;
  const requests: Array<{ time: number; job: ReturnType<typeof createDeferred<AdvisoryFrame>> }> =
    [];
  integration.presentationOpen = vi.fn(async () => ({
    renderAdvisoryAtTime: vi.fn((time: number) => {
      const job = createDeferred<AdvisoryFrame>();
      requests.push({ time, job });
      return job.promise;
    }),
    dispose: vi.fn(),
  }));

  const fixture = options
    ? createEditorFixture(integration, options)
    : createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 1, 2, 3, 4],
    videoCodec: 'vp8',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
  });

  const { host } = fixture;
  const liveSeekFrame = () =>
    host.querySelector<HTMLDivElement>('[data-ui="gallery.videoReview.liveSeekFrame"]')!;
  const liveSeekToggle = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.liveSeekToggle"]')!;
  const latestRequest = () => {
    const latest = requests.at(-1);
    if (!latest) throw new Error('expected pending live-seek advisory request');
    return latest;
  };
  const mountPlane = () => {
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(-gutter, 0, gutter + 400, 100)
    );
    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sourceLane"]')!;
    const tracksContainer = lane.closest<HTMLElement>(
      '[data-ui="gallery.videoReview.timePlane"] > div'
    )!;
    const timelineBusy = () =>
      Boolean(tracksContainer.inert || tracksContainer.hasAttribute('inert'));
    return { lane, timelineBusy };
  };
  const readyRaster = async () => {
    await act(async () => {
      integration.reportPreviewRaster?.({ width: 320, height: 180 });
      await settle();
    });
  };
  const holdCommit = () => {
    const baseCommit = fixture.liveSession.commit.bind(fixture.liveSession);
    const entered = createDeferred<void>();
    const gate = createDeferred<void>();
    const spy = vi.spyOn(fixture.liveSession, 'commit').mockImplementationOnce(async (...args) => {
      entered.resolve();
      await gate.promise;
      return baseCommit(...args);
    });
    return { entered, gate, spy };
  };

  return {
    fixture,
    host,
    requests,
    makeFrame,
    settle,
    liveSeekFrame,
    liveSeekToggle,
    latestRequest,
    mountPlane,
    readyRaster,
    holdCommit,
  };
}

it('keeps the live-seek edge frame across a pending speed-resize commit until hover publishes', async () => {
  const {
    fixture,
    host,
    requests,
    makeFrame,
    settle,
    liveSeekFrame,
    liveSeekToggle,
    latestRequest,
    mountPlane,
    readyRaster,
    holdCommit,
  } = createLiveSeekResizeHarness();
  let releaseCommit: (() => void) | null = null;

  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.selectRulerRange(1, 2);
    await fixture.click('speedMode');
    await fixture.flush();
    await readyRaster();

    const { timelineBusy } = mountPlane();

    const block = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.editBlock"]')!;
    const endHandle = block.querySelector<HTMLElement>('[data-edge="end"]')!;
    const duration = Number(
      host.querySelector('[data-ui="gallery.videoReview.ruler"]')!.getAttribute('aria-valuemax')
    );
    vi.spyOn(block.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 400, 48)
    );
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const pointer = (type: string, time: number, buttons: number) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        clientX: (time / duration) * 400,
        clientY: 20,
        button: 0,
        buttons,
        altKey: true,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      Object.defineProperty(event, 'pointerType', { value: 'mouse' });
      return event;
    };

    const edgeFrame = makeFrame();
    await act(async () => {
      endHandle.dispatchEvent(pointer('pointerdown', 2, 1));
      block.dispatchEvent(pointer('pointermove', 2.5, 1));
      await settle();
      expect(requests.length).toBeGreaterThan(0);
      latestRequest().job.resolve(edgeFrame);
      await settle();
    });
    expect(liveSeekFrame().hidden).toBe(false);
    expect(liveSeekFrame().firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();

    const pendingCommit = holdCommit();
    releaseCommit = () => pendingCommit.gate.resolve();
    const requestsBeforeCommit = requests.length;

    await act(async () => {
      block.dispatchEvent(pointer('pointerup', 2.5, 0));
      await settle();
    });
    expect(pendingCommit.spy).toHaveBeenCalledOnce();
    expect(timelineBusy()).toBe(true);
    expect(liveSeekToggle().disabled).toBe(true);
    expect(liveSeekFrame().hidden).toBe(false);
    expect(liveSeekFrame().firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();
    expect(requests).toHaveLength(requestsBeforeCommit);

    await act(async () => {
      pendingCommit.gate.resolve();
      releaseCommit = null;
      await settle();
    });
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'edit',
      before: { kind: 'speed', start: 1, end: 2, rate: 2 },
      after: { kind: 'speed', start: 1, end: 2.5, rate: 2 },
    });
    expect(timelineBusy()).toBe(false);
    expect(liveSeekToggle().disabled).toBe(false);
    expect(liveSeekFrame().hidden).toBe(false);
    expect(liveSeekFrame().firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();
    expect(requests.length).toBeGreaterThan(requestsBeforeCommit);

    const hoverFrame = makeFrame();
    await act(async () => {
      latestRequest().job.resolve(hoverFrame);
      await settle();
    });
    expect(liveSeekFrame().hidden).toBe(false);
    expect(liveSeekFrame().firstChild).toBe(hoverFrame.canvas);
    expect(edgeFrame.release).toHaveBeenCalledOnce();
    expect(hoverFrame.release).not.toHaveBeenCalled();
  } finally {
    releaseCommit?.();
    integration.presentationOpen = undefined;
    integration.reportPreviewRaster = undefined;
    await fixture.cleanup();
  }
});

it('keeps the live-seek edge frame across a slow cut-transition resize commit', async () => {
  const cutEdit = {
    id: 'cut-transition-edit',
    kind: 'cut' as const,
    start: 1,
    end: 2,
    requestedStart: 1,
    requestedEnd: 2,
    transition: { type: 'dissolve' as const, before: 0.25, after: 0.25 },
  };
  const {
    fixture,
    requests,
    makeFrame,
    settle,
    liveSeekFrame,
    liveSeekToggle,
    latestRequest,
    mountPlane,
    readyRaster,
    holdCommit,
  } = createLiveSeekResizeHarness({
    history: [
      {
        id: 'add-cut-with-transition',
        at: 1,
        target: 'edit',
        before: null,
        after: cutEdit,
      },
    ],
  });
  let releaseCommit: (() => void) | null = null;

  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.flush();
    await readyRaster();

    const { lane, timelineBusy } = mountPlane();
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 48));

    const cutButton = lane.querySelector<HTMLButtonElement>(
      '[data-review-removal-key="edit:cut-transition-edit"] > button'
    )!;
    await act(async () => {
      cutButton.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    });
    const beforeHandle = lane.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.cutTransitionHandle"][data-cut-transition-side="before"]'
    )!;
    Object.assign(beforeHandle, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const pointer = (type: string, clientX: number, buttons: number) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons,
        clientX,
        clientY: 20,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      Object.defineProperty(event, 'pointerType', { value: 'mouse' });
      return event;
    };

    const edgeFrame = makeFrame();
    await act(async () => {
      beforeHandle.dispatchEvent(pointer('pointerdown', 75, 1));
      beforeHandle.dispatchEvent(pointer('pointermove', 25, 1));
      await settle();
      expect(requests.length).toBeGreaterThan(0);
      latestRequest().job.resolve(edgeFrame);
      await settle();
    });
    expect(liveSeekFrame().hidden).toBe(false);
    expect(liveSeekFrame().firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const pendingCommit = holdCommit();
    releaseCommit = () => pendingCommit.gate.resolve();
    const requestsBeforeCommit = requests.length;

    await act(async () => {
      beforeHandle.dispatchEvent(pointer('pointerup', 25, 0));
      await pendingCommit.entered.promise;
      await settle();
    });
    expect(pendingCommit.spy).toHaveBeenCalledOnce();
    expect(timelineBusy()).toBe(false);
    expect(liveSeekToggle().disabled).toBe(false);
    expect(liveSeekFrame().hidden).toBe(false);
    expect(liveSeekFrame().firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();
    expect(requests).toHaveLength(requestsBeforeCommit);

    await act(async () => {
      vi.advanceTimersByTime(200);
      await settle();
    });
    expect(timelineBusy()).toBe(true);
    expect(liveSeekToggle().disabled).toBe(true);
    expect(liveSeekFrame().hidden).toBe(false);
    expect(liveSeekFrame().firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();
    expect(requests).toHaveLength(requestsBeforeCommit);

    await act(async () => {
      pendingCommit.gate.resolve();
      releaseCommit = null;
      await settle();
    });
    expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
      target: 'edit',
      before: { id: 'cut-transition-edit', transition: { before: 0.25, after: 0.25 } },
      after: {
        id: 'cut-transition-edit',
        transition: { before: expect.closeTo(0.75), after: 0.25 },
      },
    });
    expect(timelineBusy()).toBe(false);
    expect(liveSeekToggle().disabled).toBe(false);
    expect(liveSeekFrame().hidden).toBe(false);
    expect(liveSeekFrame().firstChild).toBe(edgeFrame.canvas);
    expect(edgeFrame.release).not.toHaveBeenCalled();
    expect(requests.length).toBeGreaterThan(requestsBeforeCommit);

    const hoverFrame = makeFrame();
    await act(async () => {
      latestRequest().job.resolve(hoverFrame);
      await settle();
    });
    expect(liveSeekFrame().hidden).toBe(false);
    expect(liveSeekFrame().firstChild).toBe(hoverFrame.canvas);
    expect(edgeFrame.release).toHaveBeenCalledOnce();
    expect(hoverFrame.release).not.toHaveBeenCalled();
  } finally {
    releaseCommit?.();
    vi.useRealTimers();
    integration.presentationOpen = undefined;
    integration.reportPreviewRaster = undefined;
    await fixture.cleanup();
  }
});

it(
  'preserves timeline-pointer seek and zero history on quick >6px swipe-clicks' +
    ' and held <6px clicks, and commits once on a held 6px drag',
  async () => {
    let now = 1000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const fixture = createEditorFixture(integration, {
      history: [
        {
          id: 'speed-op',
          at: 1,
          target: 'edit',
          before: null,
          after: {
            id: 'speed-1',
            kind: 'speed',
            start: 1,
            end: 3,
            requestedStart: 1,
            requestedEnd: 3,
            rate: 2,
            audio: 'speed',
          },
        },
      ],
    });
    integration.index.mockResolvedValue({
      duration: 4,
      boundaries: [0, 1, 2, 3, 4],
      videoCodec: 'vp8',
      audioCodec: null,
      container: 'webm',
      rotation: 0,
    });
    try {
      await act(async () =>
        fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
      );
      const baseline = await settleAdvancedModeAndCaptureBaseline(fixture);
      const video = fixture.host.querySelector<HTMLVideoElement>('video')!;
      const plane = fixture.host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.timePlane"]'
      )!;
      const gutter = Number.parseFloat(plane.style.getPropertyValue('--review-track-gutter')) || 0;
      vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(-gutter, 0, gutter + 400, 120)
      );
      const speedBlock = fixture.host.querySelector<HTMLElement>(
        '[data-review-removal-key="edit:speed-1"]'
      )!;
      vi.spyOn(speedBlock.parentElement!, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 400, 48)
      );
      Object.assign(speedBlock, {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      const pointerEvent = (type: string, clientX: number, altKey = false) => {
        const event = new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX,
          altKey,
        });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        return event;
      };
      const initialHistoryLength = fixture.snapshot.workspace.history.length;

      // Quick swipe-click (30px in 40ms) selects and seeks to the click point without moving or committing history.
      await act(async () => {
        speedBlock.dispatchEvent(pointerEvent('pointerdown', 250));
        now += 40;
        speedBlock.dispatchEvent(pointerEvent('pointermove', 220));
        now += 10;
        speedBlock.dispatchEvent(pointerEvent('pointerup', 220));
      });
      await fixture.flush();
      expect(video.currentTime).toBeCloseTo(2.5, 2);
      expect(fixture.snapshot.workspace.history).toHaveLength(initialHistoryLength);
      expect(fixture.snapshot.workspace.revision).toBe(baseline.revision);

      // Held 5px click also preserves selection/seek without moving or committing history.
      await act(async () => {
        speedBlock.dispatchEvent(pointerEvent('pointerdown', 200));
        now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        speedBlock.dispatchEvent(pointerEvent('pointermove', 195));
        speedBlock.dispatchEvent(pointerEvent('pointerup', 195));
      });
      await fixture.flush();
      expect(video.currentTime).toBeCloseTo(2.0, 2);
      expect(fixture.snapshot.workspace.history).toHaveLength(initialHistoryLength);
      expect(fixture.snapshot.workspace.revision).toBe(baseline.revision);

      // Held 6px right-to-left drag moves the edit and creates one Undo entry.
      for (const [type, clientX] of [
        ['pointerdown', 250],
        ['pointermove', 244],
        ['pointerup', 244],
      ] as const) {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        await act(async () => {
          speedBlock.dispatchEvent(pointerEvent(type, clientX, true));
        });
      }
      await fixture.flush();
      expect(fixture.snapshot.workspace.history).toHaveLength(initialHistoryLength + 1);
      expect(fixture.snapshot.workspace.history.at(-1)).toMatchObject({
        target: 'edit',
        after: {
          id: 'speed-1',
          start: expect.closeTo(0.94, 2),
          end: expect.closeTo(2.94, 2),
        },
      });
    } finally {
      clock.mockRestore();
      await fixture.cleanup();
    }
  }
);
