// @vitest-environment jsdom
import { resolveQuickEditEffectiveFeatures } from '../../features/video/review/advanced/effective';
import { VideoReviewLoadError } from '../../workflows/video-review/source';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewTimeline } from './timeline';
import { FakeEngine } from './review-audio-runtime.test-support';
import * as audioPlayback from '../../workflows/video-review/audio-playback-engine';
import { parseReviewOperation } from '../../features/video/review/validation';
import type { ReviewAnchor } from '../../features/video/review/types';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import type { saveVideoWorkspaceSnapshotWithProjection } from '../persistence/review-workspaces/store';
vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

// These integration fixtures contain synthetic bytes, not a decodable media stream.
vi.mock('./use-zoom-preview-source', async (original) => ({
  ...(await original<typeof import('./use-zoom-preview-source')>()),
  useZoomPreviewSource: () => null,
}));

const integration = vi.hoisted(() => ({
  load: vi.fn(),
  camera: vi.fn(async () => null),
  index: vi.fn(),
  draft: vi.fn(),
  commit: vi.fn(),
  history: vi.fn(),
  read: vi.fn(),
  advanced: vi.fn(),
  snapshot: vi.fn(),
  download: vi.fn(),
  export: vi.fn(),
}));
vi.mock('../../workflows/video-review/export-lifecycle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflows/video-review/export-lifecycle')>()),
  exportReviewedVideo: integration.export,
}));
vi.mock('../../workflows/video-review/media-index', () => ({
  inspectReviewMedia: integration.index,
  supportedReviewVideoCodecs: vi.fn(async (format: string) =>
    format === 'mp4' ? ['avc'] : ['vp9', 'vp8']
  ),
}));
// The fixture has one recording. Avoid an unrelated camera lookup in the absent media library.
vi.mock('../../workflows/video-review/webcam-source', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/webcam-source')>()),
  findReviewWebcam: integration.camera,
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
    args: Parameters<
      typeof import('../persistence/review-workspaces/store').commitVideoWorkspaceWithProjection
    >[0]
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
    }
  ),
  importedAudioClip: (
    assetId: string,
    duration: number,
    atTime: number,
    timelineDuration: number
  ) => ({
    id: `audio-${assetId}`,
    assetId,
    timelineStart: Math.max(0, Math.min(atTime, Math.max(0, timelineDuration - 0.2))),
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
import { VideoReview } from './index';
import {
  createEditorFixture,
  committedEditorFixtureProjection,
} from './editor-fixture.test-support';

function advancedContentAt(snapshot: VideoWorkspaceSnapshot) {
  return committedEditorFixtureProjection(snapshot).document.advancedContent;
}

it('plays the recording, discards a draft and releases the modal resources', async () => {
  const fixture = createEditorFixture(integration);
  const { host, root, back, click, fill, show, close, createUrl, revokeUrl } = fixture;
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    expect(show).toHaveBeenCalled();
    expect(createUrl).toHaveBeenCalledOnce();
    await act(async () => fixture.key(new KeyboardEvent('keydown', { key: 'ArrowRight' })));
    expect(host.querySelector('video')!.currentTime).toBe(1 / 30);
    await click('play');
    await act(async () => host.querySelector('video')!.dispatchEvent(new Event('pause')));
    await dragTimePlane(host, 100, 300);
    await click('addComment');
    await fill('Discarded point note');
    await click('discard');
    expect(host.querySelector('textarea')).toBeNull();
    await click('common.actions.close');
    expect(back).toHaveBeenCalledOnce();
  } finally {
    await fixture.cleanup();
  }
  expect(close).toHaveBeenCalled();
  expect(revokeUrl).toHaveBeenCalledWith('blob:review');
});

it('integrates recoverable notes, drawing and history in the modal', async () => {
  const fixture = createEditorFixture(integration);
  const { host, root, back, click, fill } = fixture;
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    await click('addComment');
    await fill('First note');
    expect(
      host.querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.save"]')?.disabled
    ).toBe(false);
    expect(host.querySelector('input[type="number"]')).toBeNull();
    const stage = host.querySelector<HTMLDivElement>('[data-ui="gallery.videoReview.stage"]')!;
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 360));
    Object.assign(stage, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const pointer = (type: string, x: number, y: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      stage.dispatchEvent(event);
    };
    await act(async () => {
      pointer('pointerdown', 160, 90);
      pointer('pointermove', 480, 270);
      pointer('pointerup', 480, 270);
    });
    expect(stage.releasePointerCapture).toHaveBeenCalledWith(1);
    await act(async () => {
      pointer('pointerdown', 10, 10);
      pointer('pointercancel', 20, 20);
    });
    await act(async () => {
      host.querySelector('textarea')!.focus();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(back).not.toHaveBeenCalled();
    await click('removeRegion');
    await act(async () => {
      pointer('pointerdown', 80, 60);
      pointer('pointermove', 320, 180);
      pointer('pointerup', 320, 180);
    });
    await click('save');
    expect(fixture.snapshot.workspace.history).toHaveLength(1);
    expect(fixture.snapshot.workspace.history[0]).toMatchObject({
      target: 'annotation',
      after: {
        text: 'First note',
        region: { x: 80 / 640, y: 60 / 360, width: 240 / 640, height: 180 / 360 - 60 / 360 },
      },
    });
    await click('editComment');
    await fill('Edited note');
    await click('save');
    await click('undo');
    expect(host.textContent).toContain('First note');
    await click('redo');
    expect(host.textContent).toContain('Edited note');
  } finally {
    await fixture.cleanup();
  }
});

it('reports accepted notes, recovers report failure and restores a deleted note', async () => {
  const fixture = createEditorFixture(integration, {
    history: [
      {
        id: 'note-operation',
        at: 1,
        target: 'annotation',
        before: null,
        after: { id: 'note', text: 'Edited note', anchor: { kind: 'point', time: 0.1 } },
      },
    ],
  });
  const { host, root, back, click, clipboard } = fixture;
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    await click('comments');
    expect(host.textContent).toContain('Edited note');
    await click('copyReport');
    expect(clipboard).toHaveBeenCalledWith(expect.stringContaining('Edited note'));
    await click('downloadReport');
    expect(integration.download).toHaveBeenCalled();
    clipboard.mockRejectedValueOnce(new Error('denied'));
    await click('copyReport');
    expect(host.textContent).toContain('gallery.videoReview.reportFailed');
    await act(async () =>
      Array.from(host.querySelectorAll<HTMLButtonElement>('ol li button'))
        .find((button) => button.textContent?.includes('Edited note'))!
        .click()
    );
    await click('deleteSelected');
    expect(host.textContent).not.toContain('Edited note');
    await click('undo');
    expect(host.textContent).toContain('Edited note');
    await click('common.actions.close');
    expect(back).toHaveBeenCalledOnce();
  } finally {
    await fixture.cleanup();
  }
});

it('opens recorded action properties and exits through the modal menu', async () => {
  const fixture = createEditorFixture(integration);
  const { host, root, back, click } = fixture;
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    await click('telemetry');
    const capturedAction = Array.from(
      host.querySelectorAll<HTMLButtonElement>('.review-history-row button')
    ).find((button) => button.textContent?.includes('gallery.videoReview.eventScroll'))!;
    expect(capturedAction).not.toBeNull();
    await act(async () => capturedAction.click());
    expect(host.querySelector('textarea')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.actionProperties"]')).not.toBeNull();
    await click('telemetry');
    await click('common.actions.close');
    expect(back).toHaveBeenCalledOnce();
  } finally {
    await fixture.cleanup();
  }
});

it('keeps unsaved text in the editor when Back cannot persist recovery, then retries', async () => {
  const fixture = createEditorFixture(integration);
  const { root, host, back, click, fill } = fixture;
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    await click('addComment');
    await fill('Keep this text');
    const persist = integration.snapshot.getMockImplementation()!;
    let blocked = true;
    integration.snapshot.mockImplementation(async (...args: unknown[]) => {
      if (blocked) throw new Error('Quota');
      return persist(...args);
    });
    await click('common.actions.close');
    expect(back).not.toHaveBeenCalled();
    expect(host.querySelector('textarea')?.value).toBe('Keep this text');
    expect(host.textContent).toContain('gallery.videoReview.saveFailed');
    await click('dismissFeedback');
    expect(host.querySelector('[data-review-issue]')).toBeNull();
    await click('showIssues');
    expect(host.textContent).toContain('gallery.videoReview.saveFailed');
    expect(host.querySelector('textarea')?.value).toBe('Keep this text');
    blocked = false;
    await click('common.actions.close');
    expect(back).toHaveBeenCalledOnce();
    expect(fixture.persistedSnapshot.draft).toBeNull();
    await act(async () =>
      vi.waitFor(() =>
        expect(fixture.persistedSnapshot.workspace.history.at(-1)?.target).toBe('annotation')
      )
    );
    expect(host.textContent).toContain('Keep this text');
  } finally {
    await fixture.cleanup();
  }
});

it('preserves the independent camera retry when a playback failure is dismissed', async () => {
  vi.spyOn(audioPlayback, 'createReviewAudioEngine').mockReturnValue(new FakeEngine());
  const fixture = createEditorFixture(integration);
  const { root, host, back, click } = fixture;
  let blocked = true;
  integration.camera.mockImplementation(async () => {
    if (blocked) throw Error('Camera unavailable');
    return null;
  });
  const issue = () => host.querySelector('[data-review-issue]');
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    expect(issue()?.textContent).toContain('gallery.videoReview.webcamFailed');
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(Error('Unsupported'));
    await click('play');
    expect(host.querySelectorAll('[data-review-issue]')).toHaveLength(1);
    await click('nextIssue');
    expect(issue()?.textContent).toContain('gallery.videoReview.playbackFailed');
    await click('dismissFeedback');
    expect(issue()?.textContent).toContain('gallery.videoReview.webcamFailed');
    blocked = false;
    integration.camera.mockClear();
    await click('retry');
    expect(integration.camera).toHaveBeenCalledOnce();
    expect(issue()).toBeNull();
    expect(back).not.toHaveBeenCalled();
  } finally {
    integration.camera.mockImplementation(async () => null);
    await fixture.cleanup();
  }
});

it('offers source-load retry and surfaces playback failure without exiting', async () => {
  // jsdom has no AudioContext. Let master preparation finish before rejecting native playback.
  vi.spyOn(audioPlayback, 'createReviewAudioEngine').mockReturnValue(new FakeEngine());
  const fixture = createEditorFixture(integration);
  const { root, host, back, click } = fixture;
  integration.load.mockRejectedValueOnce(new VideoReviewLoadError('workspace', 'invalid'));
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    expect(host.textContent).toContain('gallery.videoReview.workspaceLoadFailed');
    await click('retry');
    expect(host.querySelector('video')).not.toBeNull();
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    play.mockClear().mockRejectedValueOnce(new Error('Unsupported'));
    await click('play');
    expect(play).toHaveBeenCalled();
    expect(host.textContent).toContain('gallery.videoReview.playbackFailed');
    expect(host.textContent!.split('gallery.videoReview.playbackFailed')).toHaveLength(2);
    expect(
      host
        .querySelector('[data-ui="gallery.videoReview.feedback"]')
        ?.closest('[data-ui="gallery.videoReview.previewFrame"]')
    ).not.toBeNull();
    await act(async () => host.querySelector('video')!.dispatchEvent(new Event('error')));
    expect(back).not.toHaveBeenCalled();
    const event = new Event('cancel', { cancelable: true });
    await act(async () => host.querySelector('dialog')!.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
  } finally {
    await fixture.cleanup();
  }
});

async function dragTimePlane(host: HTMLElement, start: number, end?: number) {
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
  const pointer = (type: string, x: number) => {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    (type === 'pointerdown'
      ? host.querySelector('[data-ui="gallery.videoReview.sourceLane"]')!
      : plane
    ).dispatchEvent(event);
  };
  await act(async () => pointer('pointerdown', start));
  if (end !== undefined) await act(async () => pointer('pointermove', end));
  await act(async () => pointer('pointerup', end ?? start));
}

it('selects a range with an explicit source tool and clears it outside', async () => {
  const fixture = createEditorFixture(integration);
  const { root, host } = fixture;
  let selected: ReviewAnchor = { kind: 'point', time: 0 };
  const seek = vi.fn();
  function Harness() {
    const [selection, select] = useState(selected);
    selected = selection;
    return (
      <ReviewTimeline
        duration={4}
        time={0}
        playing={false}
        selection={selection}
        sourceRangeTool
        annotations={[
          { id: 'a', text: 'First', anchor: { kind: 'range', start: 1, end: 3 } },
          { id: 'b', text: 'Second', anchor: { kind: 'range', start: 1, end: 3 } },
        ]}
        markers={[]}
        onSeek={seek}
        onSelect={select}
        onPlay={vi.fn()}
        onMarker={vi.fn()}
        onComment={vi.fn()}
      />
    );
  }
  try {
    await act(async () => root.render(<Harness />));
    await dragTimePlane(host, 100, 200);
    expect(selected).toEqual({ kind: 'range', start: 1, end: 2 });
    expect(host.querySelector('[data-ui="gallery.videoReview.sourceDrawPreview"]')).toBeNull();
    await dragTimePlane(host, 150);
    expect(selected).toEqual({ kind: 'range', start: 1, end: 2 });
    await dragTimePlane(host, 350);
    expect(selected).toEqual({ kind: 'point', time: 3.5 });
    expect(seek).toHaveBeenLastCalledWith(3.5);
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    for (const [kind, x] of [
      ['pointerdown', 100],
      ['pointermove', 200],
    ] as const)
      await act(async () =>
        (kind === 'pointerdown'
          ? host.querySelector('[data-ui="gallery.videoReview.sourceLane"]')!
          : plane
        ).dispatchEvent(new MouseEvent(kind, { bubbles: true, clientX: x }))
      );
    expect(selected).toEqual({ kind: 'point', time: 1 });
    const preview = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.sourceDrawPreview"]'
    );
    expect([preview?.style.left, preview?.style.width]).toEqual(['25%', '25%']);
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(host.querySelector('[data-ui="gallery.videoReview.sourceDrawPreview"]')).toBeNull();
    for (const kind of ['pointermove', 'pointerup'])
      await act(async () =>
        plane.dispatchEvent(new MouseEvent(kind, { bubbles: true, clientX: 300 }))
      );
    expect(selected).toEqual({ kind: 'point', time: 3.5 });
    expect(host.querySelector('[data-ui="gallery.videoReview.sourceDrawPreview"]')).toBeNull();
    expect(host.querySelector('[title="First · Second"]')?.textContent).toContain('2');
    expect(host.querySelector('input[type="number"]')).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

it('commits safe cuts, skips excluded playback and preserves exact comment navigation', async () => {
  vi.spyOn(audioPlayback, 'createReviewAudioEngine').mockReturnValue(new FakeEngine());
  const fixture = createEditorFixture(integration);
  const { root, host, back, click } = fixture;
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
    const video = host.querySelector('video')!;
    let paused = true;
    Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
    video.addEventListener('play', () => {
      paused = false;
    });
    video.addEventListener('pause', () => {
      paused = true;
    });
    await dragTimePlane(host, 140);
    expect(video.currentTime).toBe(1.4);
    await click('addComment');
    await fixture.fill('Restored selection');
    await click('save');
    expect(fixture.snapshot.workspace.history.at(-1)?.after).toMatchObject({
      anchor: { kind: 'point', time: 1.4 },
    });
    await click('undo');
    await fixture.selectRulerRange(0, 1);
    await click('cutMode');
    expect(fixture.snapshot.workspace.history.at(-1)?.after).toMatchObject({
      kind: 'cut',
      start: 0,
      end: 1,
    });
    const playbackClock = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      await click('play');
      expect(video.currentTime).toBe(1);
      expect(video.paused).toBe(false);
      await act(async () => {
        video.currentTime = 0.5;
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      });
      expect(video.currentTime).toBe(1);
      await act(async () => video.dispatchEvent(new Event('pause')));
    } finally {
      playbackClock.mockRestore();
    }
    await click('undo');
    await click('redo');
    const cut = host.querySelector<HTMLButtonElement>(
      '[aria-label^="gallery.videoReview.cutLabel · 0.0 – 1.0"]'
    )!;
    await act(async () => cut.click());
    expect(video.currentTime).toBe(0);
    await click('deleteSelected');
    expect(fixture.snapshot.workspace.history.at(-1)?.after).toBeNull();
    await click('undo');
    await dragTimePlane(host, 150);
    await click('addComment');
    await fixture.fill('Exact annotation');
    await click('save');
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[title="Exact annotation"]')!.click()
    );
    expect(fixture.button('cutMode').getAttribute('aria-pressed')).toBe('false');
  } finally {
    await fixture.cleanup();
  }
});

it('creates a zoom region from the playhead, edits it in the inspector, and persists it', async () => {
  const fixture = createEditorFixture(integration);
  const { root, click } = fixture;
  try {
    await act(async () =>
      root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await click('advancedEditing');
    expect(document.querySelector('[data-ui="gallery.videoReview.zoomLane"]')).not.toBeNull();
    // Advanced mode may commit its enabled-only state before the later Add gesture.
    await act(async () =>
      vi.waitFor(() => {
        expect(advancedContentAt(fixture.snapshot).zoom.enabled).toBe(true);
        expect(advancedContentAt(fixture.snapshot).zoom.regions).toHaveLength(0);
      })
    );
    await fixture.addFocus();
    await act(async () =>
      vi.waitFor(() => expect(advancedContentAt(fixture.snapshot).zoom.regions).toHaveLength(1), {
        timeout: 3000,
      })
    );
    expect(advancedContentAt(fixture.snapshot).zoom.enabled).toBe(true);
    expect(advancedContentAt(fixture.snapshot).zoom.regions[0]).toMatchObject({
      start: 0,
      end: 2,
      transform: { scale: 1.5, centerX: 0.5, centerY: 0.5 },
    });
    const inspector = document.querySelector('[data-ui="gallery.videoReview.zoomInspector"]')!;
    expect(inspector).not.toBeNull();
    const scale = inspector.querySelector<HTMLInputElement>(
      '[aria-label="gallery.videoReview.zoomScale"]'
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(scale, '2');
      scale.dispatchEvent(new Event('input', { bubbles: true }));
      scale.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    });
    await act(async () =>
      vi.waitFor(
        () => expect(advancedContentAt(fixture.snapshot).zoom.regions[0]!.transform.scale).toBe(2),
        { timeout: 3000 }
      )
    );
    // Basic mode suppresses the lane and its effect while preserving the stored region.
    await click('advancedEditing');
    expect(document.querySelector('[data-ui="gallery.videoReview.zoomLane"]')).toBeNull();
    await act(async () =>
      vi.waitFor(() => expect(fixture.snapshot.workspace.advanced.ui.mode).toBe('basic'), {
        timeout: 3000,
      })
    );
    expect(advancedContentAt(fixture.snapshot).zoom.regions[0]!.transform.scale).toBe(2);
    await fixture.flush();
    expect(advancedContentAt(fixture.persistedSnapshot).zoom.regions[0]!.transform.scale).toBe(2);
  } finally {
    await fixture.cleanup();
  }
}, 30000);

it('places new zoom regions in result time after cuts and speed changes (R03)', async () => {
  const history = [
    parseReviewOperation(
      {
        id: 'edit-cut-1',
        at: 1,
        target: 'edit',
        before: null,
        after: { id: 'cut-1', start: 0, end: 1, requestedStart: 0, requestedEnd: 1, kind: 'cut' },
      },
      4
    )!,
    parseReviewOperation(
      {
        id: 'edit-speed-1',
        at: 2,
        target: 'edit',
        before: null,
        after: {
          id: 'speed-1',
          start: 1,
          end: 2,
          requestedStart: 1,
          requestedEnd: 2,
          kind: 'speed',
          rate: 2,
          audio: 'speed',
        },
      },
      4
    )!,
  ].filter((operation) => operation !== null);
  const fixture = createEditorFixture(integration, { history });
  const { root, host, click } = fixture;
  try {
    await act(async () =>
      root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    // Result of cut [0,1) + speed [1,2)x2 + keep [2,4): 2.5 s; source 3 sits at 1.5.
    await dragTimePlane(host, 300);
    await click('advancedEditing');
    await fixture.addFocus();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1100)));
    expect(advancedContentAt(fixture.snapshot).zoom.regions[0]).toMatchObject({
      start: 1.5,
      end: 2.5,
    });
  } finally {
    await fixture.cleanup();
  }
}, 30000);

it('rejects a removed loop interval and admits focus in kept footage (R03)', async () => {
  const history = [
    parseReviewOperation(
      {
        id: 'edit-cut-1',
        at: 1,
        target: 'edit',
        before: null,
        after: { id: 'cut-1', start: 0, end: 1, requestedStart: 0, requestedEnd: 1, kind: 'cut' },
      },
      4
    )!,
  ].filter((operation) => operation !== null);
  const fixture = createEditorFixture(integration, { history });
  const { root, host, click } = fixture;
  try {
    await act(async () =>
      root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await dragTimePlane(host, 50);
    await click('advancedEditing');
    await dragTimePlane(host, 200);
    await fixture.selectRulerRange(0.2, 0.8);
    const notice = host.querySelector('[data-ui="gallery.videoReview.feedback"]')!;
    expect(notice.querySelector('.sniptale-toast-warning[role="status"]')).not.toBeNull();
    expect(notice.textContent).toContain('gallery.videoReview.emptyPlaybackRange');
    expect(fixture.snapshot.workspace.advanced.zoom.regions).toHaveLength(0);
    expect(host.querySelector('[aria-label="gallery.videoReview.zoomAdd"]')).toBeNull();
    expect(notice.querySelector('button')).toBeNull();
    await fixture.addFocus(2, 4);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1100)));
    expect(advancedContentAt(fixture.snapshot).zoom.regions).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});

it('ignores the comment shortcut while report copying disables the comment control', async () => {
  const fixture = createEditorFixture(integration);
  let finish!: () => void;
  fixture.clipboard.mockImplementation(
    () =>
      new Promise<undefined>((resolve) => {
        finish = () => resolve(undefined);
      })
  );
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    for (const action of ['comments', 'copyReport']) await fixture.click(action);
    expect(fixture.button('addComment').disabled).toBe(true);
    await act(async () => fixture.key(new KeyboardEvent('keydown', { key: 'm' })));
    expect(fixture.host.querySelector('textarea')).toBeNull();
    await act(async () => finish());
    await act(async () => fixture.key(new KeyboardEvent('keydown', { key: 'm' })));
    expect(fixture.host.querySelector('textarea')).not.toBeNull();
  } finally {
    await act(async () => finish?.());
    await fixture.cleanup();
  }
});

it('toggles the persisted advanced mode and restores it after reopening the editor', async () => {
  const fixture = createEditorFixture(integration);
  const { root, host, button, click } = fixture;
  try {
    await act(async () =>
      root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    expect(button('advancedEditing').getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector('[aria-label="gallery.videoReview.zoomTrack"]')).toBeNull();
    await click('advancedEditing');
    expect(host.querySelector('[aria-label="gallery.videoReview.advancedEditing"]')).toBeNull();
    expect(button('moreActions')).not.toBeNull();
    expect(button('trackSettings').getAttribute('aria-pressed')).toBe('false');
    expect(host.querySelector('[data-review-track="zoom"]')).not.toBeNull();
    await fixture.flush();
    expect(fixture.persistedSnapshot.workspace.advanced.ui).toEqual({
      independentGraphics: true,
      mode: 'advanced',
      annotationMagnetEnabled: true,
      liveSeekEnabled: true,
      advancedTracksInitialized: true,
      tracks: { actions: true, zoom: true, audio: true },
      overlaysVisible: true,
    });
    expect(integration.snapshot).toHaveBeenCalled();
    await click('advancedEditing');
    expect(button('advancedEditing').getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector('[aria-label="gallery.videoReview.zoomTrack"]')).toBeNull();
    await fixture.flush();
    expect(fixture.persistedSnapshot.workspace.advanced.ui.mode).toBe('basic');
    expect(fixture.persistedSnapshot.workspace.advanced.ui.tracks.zoom).toBe(true);
    // Reopening reads the same durable workspace: the saved mode and track return.
    await act(async () => root.unmount());
    const reopenedHost = document.createElement('div');
    document.body.appendChild(reopenedHost);
    const reopenedRoot = createRoot(reopenedHost);
    const reopenedButton = (key: string) =>
      reopenedHost.querySelector<HTMLButtonElement>(`[aria-label="gallery.videoReview.${key}"]`)!;
    try {
      await act(async () =>
        reopenedRoot.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
      );
      expect(reopenedButton('advancedEditing').getAttribute('aria-pressed')).toBe('false');
      await act(async () => reopenedButton('advancedEditing').click());
      expect(reopenedButton('trackSettings').getAttribute('aria-pressed')).toBe('false');
    } finally {
      await act(async () => reopenedRoot.unmount());
      reopenedHost.remove();
    }
  } finally {
    await fixture.cleanup();
  }
});

it('reveals the three audio lanes and persists the original audio gate', async () => {
  vi.useFakeTimers();
  const fixture = createEditorFixture(integration);
  integration.index.mockResolvedValue({
    duration: 4,
    boundaries: [0, 2, 4],
    videoCodec: 'vp8',
    audioCodec: 'opus',
    container: 'webm',
    rotation: 0,
  });
  const { host, root, click, back } = fixture;
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    await click('advancedEditing');
    const lanes = host.querySelectorAll('[data-ui="gallery.videoReview.audioLane"]');
    expect(lanes).toHaveLength(3);
    expect(host.querySelector('[data-ui="gallery.videoReview.audioTrack"]')).not.toBeNull();
    const mute = host.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.videoReview.muteSourceAudio"]'
    )!;
    expect(mute.disabled).toBe(false);
    await act(async () => mute.click());
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(advancedContentAt(fixture.snapshot).audio.original.muted).toBe(true);
    await fixture.flush();
    expect(advancedContentAt(fixture.persistedSnapshot).audio.original.muted).toBe(true);
  } finally {
    try {
      await fixture.cleanup();
    } finally {
      vi.useRealTimers();
    }
  }
});

it('imports a file dropped on the music lane at the drop point', async () => {
  const fixture = createEditorFixture(integration);
  const { host, root, click, back } = fixture;
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={back} />));
    await click('advancedEditing');
    const music = host.querySelector('[data-audio-lane="music"]')!;
    vi.spyOn(music, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 32));
    const file = new File([new Uint8Array(4)], 'song.mp3', { type: 'audio/mpeg' });
    const dragEvent = (type: string, files: File[]) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 250 });
      Object.defineProperty(event, 'dataTransfer', {
        value: { files, types: files.length ? ['Files'] : [] },
      });
      return event;
    };
    await act(async () => music.dispatchEvent(dragEvent('dragenter', [file])));
    expect(music.getAttribute('data-drop-active')).toBe('true');
    await act(async () => music.dispatchEvent(dragEvent('drop', [file])));
    expect(music.getAttribute('data-drop-active')).toBeNull();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1100)));
    const musicClips = advancedContentAt(fixture.snapshot).audio.music;
    expect(musicClips).toHaveLength(1);
    expect(musicClips[0]!.timelineStart).toBeCloseTo(1.25, 5);
  } finally {
    await fixture.cleanup();
  }
});

it('keeps original audio controls when the export index cannot inspect the source', async () => {
  const fixture = createEditorFixture(integration);
  integration.index.mockRejectedValue(new Error('Unsupported packet audio codec'));
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    expect(fixture.host.querySelectorAll('[data-ui="gallery.videoReview.audioLane"]')).toHaveLength(
      3
    );
    expect(fixture.host.textContent).toContain('gallery.videoReview.audioOriginal');
  } finally {
    await fixture.cleanup();
  }
});

it('connects Scene presentation controls to the real session and suppresses them in Basic', async () => {
  const fixture = createEditorFixture(integration);
  const inspector = () =>
    fixture.host.querySelector('[data-ui="gallery.videoReview.presentationInspector"]');
  const audioFade = () =>
    advancedContentAt(fixture.snapshot).presentation?.introControl?.plain.audioFade;
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    expect(inspector()).toBeNull();
    for (const action of ['advancedEditing', 'scene']) await fixture.click(action);
    await fixture.section('presentation');
    const fade = inspector()!.querySelector<HTMLButtonElement>(
      'button[aria-label="gallery.videoReview.presentationFadeIn"]'
    );
    if (fade) await act(async () => fade.click());
    else {
      await act(async () =>
        inspector()!
          .querySelector<HTMLButtonElement>(
            'button[aria-label="gallery.videoReview.presentationIntro"][aria-haspopup="listbox"]'
          )!
          .click()
      );
      const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (node) => node.textContent === 'gallery.videoReview.presentationFadeIn'
      );
      expect(option).toBeDefined();
      await act(async () => option!.click());
    }
    const fadeAudioRow = [
      ...inspector()!.querySelectorAll<HTMLElement>(
        '[data-ui="shared.ui.compact-inspector.state-choice"]'
      ),
    ].find((node) => node.textContent?.includes('gallery.videoReview.presentationAudioFade'));
    expect(fadeAudioRow).toBeDefined();
    const [fadeAudioOff, fadeAudioOn] =
      fadeAudioRow!.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    expect(fadeAudioOff?.getAttribute('aria-checked')).toBe('true');
    await act(async () => fadeAudioOn!.click());
    await act(async () => vi.waitFor(() => expect(audioFade()).toBe(true), { timeout: 2500 }));
    await fixture.click('advancedEditing');
    expect(inspector()).toBeNull();
    expect(audioFade()).toBe(true);
  } finally {
    await fixture.cleanup();
  }
});

it('keeps event lanes basic-hidden and controls them independently in advanced settings', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    const row = (track: string) =>
      fixture.host.querySelector<HTMLElement>(`[data-review-track="${track}"]`);
    const header = (track: string) =>
      fixture.host.querySelector<HTMLElement>(`[data-review-header-track="${track}"]`);
    for (const track of ['keyboard', 'mouse', 'cursorMotion', 'zoom']) {
      expect(header(track)).toBeNull();
      expect(row(track)).toBeNull();
    }
    expect(fixture.host.querySelector('[data-ui="gallery.videoReview.historyTrack"]')).toBeNull();
    expect(
      fixture.host.querySelector('[aria-label="gallery.videoReview.compactTrackHeight"]')
    ).toBeNull();
    await fixture.click('advancedEditing');
    const eye = (track: string) =>
      fixture.host.querySelector<HTMLButtonElement>(
        `[data-review-header-track="${track}"] [aria-label="gallery.videoReview.historyEffectsEnabled"]`
      )!;
    expect(eye('keyboard').getAttribute('aria-pressed')).toBe('true');
    expect(eye('mouse').getAttribute('aria-pressed')).toBe('true');
    expect(row('mouse')?.getAttribute('data-review-track-muted')).toBe('false');
    expect(row('keyboard')?.getAttribute('data-review-track-muted')).toBe('false');
    await act(async () => eye('mouse').click());
    expect(row('mouse')?.getAttribute('data-review-track-muted')).toBe('true');
    expect(header('mouse')?.getAttribute('data-review-header-muted')).toBe('true');
    expect(eye('mouse').getAttribute('aria-pressed')).toBe('false');
    expect(eye('keyboard').getAttribute('aria-pressed')).toBe('true');
    expect(row('keyboard')?.getAttribute('data-review-track-muted')).toBe('false');
    await act(async () => eye('keyboard').click());
    expect(row('keyboard')?.getAttribute('data-review-track-muted')).toBe('true');
    expect(header('keyboard')?.getAttribute('data-review-header-muted')).toBe('true');
    await fixture.click('trackSettings');
    const master = (track: string) =>
      fixture.host.querySelector<HTMLButtonElement>(
        `[data-review-header-track="${track}"] [role="switch"]`
      )!;
    expect(master('mouse').getAttribute('aria-checked')).toBe('true');
    expect(master('keyboard').getAttribute('aria-checked')).toBe('true');
    const applied = () =>
      resolveQuickEditEffectiveFeatures({
        ...fixture.snapshot.workspace.advanced,
        ...committedEditorFixtureProjection(fixture.snapshot).document.advancedContent,
      }).actionsApplied;
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1100)));
    expect(applied()).toBe(false);
    expect(fixture.snapshot.workspace.advanced.ui.outputVisibility).toEqual({
      keyboard: false,
      mouse: false,
    });
    await act(async () => master('keyboard').click());
    await fixture.click('trackSettings');
    expect(row('keyboard')).toBeNull();
    expect(row('mouse')?.getAttribute('data-review-track-muted')).toBe('true');
    expect(header('mouse')?.getAttribute('data-review-header-muted')).toBe('true');
    await act(async () => eye('mouse').click());
    expect(row('mouse')?.getAttribute('data-review-track-muted')).toBe('false');
    expect(header('mouse')?.getAttribute('data-review-header-muted')).toBe('false');
    expect(eye('mouse').getAttribute('aria-pressed')).toBe('true');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1100)));
    expect(applied()).toBe(true);
    expect(fixture.snapshot.workspace.advanced.ui.tracks.keyboard).toBe(false);
    expect(fixture.snapshot.workspace.advanced.ui.outputVisibility).toEqual({
      keyboard: false,
    });
    await fixture.click('advancedEditing');
    for (const track of ['keyboard', 'mouse']) {
      expect(header(track)).toBeNull();
      expect(row(track)).toBeNull();
    }
  } finally {
    await fixture.cleanup();
  }
});

it('lists every lane with aligned settings, retains unavailable streams off, and preserves Notes', async () => {
  const fixture = createEditorFixture(integration);
  try {
    await act(async () =>
      fixture.root.render(<VideoReview aggregateId="recording:r" onBack={fixture.back} />)
    );
    await fixture.click('advancedEditing');
    await fixture.click('trackSettings');
    const row = (track: string) =>
      fixture.host.querySelector(`[data-review-header-track="${track}"]`);
    for (const track of [
      'source',
      'keyboard',
      'mouse',
      'zoom',
      'text',
      'annotationEffects',
      'originalAudio',
      'voiceover',
      'music',
    ]) {
      expect(row(track), track).not.toBeNull();
    }
    const webcam = row('webcam')!.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(webcam.disabled).toBe(true);
    expect(webcam.getAttribute('aria-checked')).toBe('false');
    expect(row('source')!.querySelector('[role="switch"]')).toBeNull();
    expect(row('source')!.querySelector('[data-review-track-locked="false"]')).not.toBeNull();
    await fixture.click('trackSettings');
    expect(row('webcam')).toBeNull();
    await fixture.click('addComment');
    await fixture.fill('Note after track configuration');
    await fixture.click('save');
    await act(async () =>
      vi.waitFor(() =>
        expect(committedEditorFixtureProjection(fixture.snapshot).document.annotations).toEqual([
          expect.objectContaining({ text: 'Note after track configuration' }),
        ])
      )
    );
  } finally {
    await fixture.cleanup();
  }
});

vi.mock('../../workflows/sync-transfer/editing-admission', () => ({
  ensureNativeEditingRootAvailable: vi.fn(async () => undefined),
}));
