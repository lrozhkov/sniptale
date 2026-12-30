// @vitest-environment jsdom
import { ReviewFeedbackHost } from './feedback';
import * as duplication from '../../workflows/video-review/duplicate-project';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { ReviewHostContext } from './review-host';
import { readFileSync } from 'node:fs';
import { act, useEffect, type ComponentProps, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseVideoWorkspace } from '../persistence/review-workspaces/parser';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createQuickEditSourceStyle } from '../../features/video/review/advanced/source-style';
import type {
  QuickEditBackgroundSettings,
  QuickEditWindowHeader,
} from '../../features/video/review/advanced/types';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import type { LoadedReview } from './use-session';
import type { useReviewEditorState } from './use-editor-state';
import type { ReviewHistoryControls } from './timeline-chrome';
import type { ReviewTimelineBinding } from './timeline-binding';
import { useReviewPreviewInputs, VideoReview } from './index';
import { translate } from '../../platform/i18n';
import { inspectReviewMedia } from '../../workflows/video-review/media-index';
import type { usePresentationPreview } from './use-presentation-preview';
import * as audioEngine from '../../workflows/video-review/audio-playback-engine';

const observed: {
  preview: Parameters<typeof usePresentationPreview>[0];
  previewPause: (() => void) | null;
  previewScene:
    | ComponentProps<typeof import('./preview-binding').ReviewPreviewBinding>['scene']
    | null;
  loaded: LoadedReview | null;
  state: ReturnType<typeof useReviewEditorState> | null;
  history: ComponentProps<typeof ReviewHistoryControls> | null;
  actualInspector: boolean;
  trackMenu: boolean;
  renders: { root: number; preview: number; timeline: number };
} = vi.hoisted(() => ({
  preview: null,
  previewPause: null,
  previewScene: null,
  loaded: null,
  state: null,
  history: null,
  actualInspector: false,
  trackMenu: false,
  renders: { root: 0, preview: 0, timeline: 0 },
}));
vi.mock('./use-session', async (original) => ({
  ...(await original<typeof import('./use-session')>()),
  useLoadedReview: () => ({ resource: observed.loaded, failed: null, retry: vi.fn() }),
}));
vi.mock('./use-editor-state', async (original) => {
  const actual = await original<typeof import('./use-editor-state')>();
  return {
    ...actual,
    useReviewEditorState(resource: LoadedReview) {
      observed.renders.root++;
      const state = actual.useReviewEditorState(resource);
      observed.state = state;
      return state;
    },
  };
});
vi.mock('../../workflows/video-review/media-index', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/media-index')>()),
  inspectReviewMedia: vi.fn(async () => {
    throw new Error('Synthetic media fixture');
  }),
}));
vi.mock('./use-presentation-preview', async (original) => {
  const actual = await original<typeof import('./use-presentation-preview')>();
  return {
    ...actual,
    usePresentationPreview(...args: Parameters<typeof usePresentationPreview>) {
      observed.preview = args[0];
      observed.previewPause = args[2];
      return actual.usePresentationPreview(...args);
    },
  };
});
vi.mock('./review-dialog', async (original) => ({
  ...(await original<typeof import('./review-dialog')>()),
  ReviewDialog: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('./preview-binding', () => ({
  ReviewPreviewBinding: ({
    onPreviewRaster,
    onOpenPreviewSettings,
    previewOverlay,
    scene,
  }: ComponentProps<typeof import('./preview-binding').ReviewPreviewBinding>) => {
    observed.renders.preview++;
    observed.previewScene = scene;
    useEffect(() => {
      onPreviewRaster?.({ width: 640, height: 360 });
    }, [onPreviewRaster]);
    return (
      <>
        {previewOverlay}
        <ReviewFeedbackHost />
        <button
          data-ui="gallery.videoReview.previewSettings"
          onClick={(event) => onOpenPreviewSettings?.(event.currentTarget)}
        />
      </>
    );
  },
}));
vi.mock('./inspector-binding', async (original) => {
  const actual = await original<typeof import('./inspector-binding')>();
  return {
    ...actual,
    ReviewInspectorBinding: (props: ComponentProps<typeof actual.ReviewInspectorBinding>) =>
      observed.actualInspector ? <actual.ReviewInspectorBinding {...props} /> : null,
  };
});
vi.mock('./timeline', async (original) => {
  const actual = await original<typeof import('./timeline')>();
  return {
    ...actual,
    ReviewTimeline: (props: ComponentProps<typeof actual.ReviewTimeline>) => props.trackControls,
  };
});
vi.mock('./timeline-binding', async (original) => {
  const actual = await original<typeof import('./timeline-binding')>();
  return {
    ...actual,
    ReviewTimelineBinding: (props: ComponentProps<typeof ReviewTimelineBinding>) => {
      observed.renders.timeline++;
      if (observed.trackMenu) return <actual.ReviewTimelineBinding {...props} />;
      return (
        <>
          {props.navigationControls}
          {props.historyControls}
          {props.utilityControls}
        </>
      );
    },
  };
});
vi.mock('./timeline-chrome', async (original) => ({
  ...(await original<typeof import('./timeline-chrome')>()),
  ReviewHistoryControls: (props: ComponentProps<typeof ReviewHistoryControls>) => {
    observed.history = props;
    return null;
  },
}));
vi.mock('./panel-layout', () => ({
  useReviewPanelLayout: () => ({
    container: { current: null },
    timeline: { current: null },
    inspectorWidth: 380,
    timelineHeight: 200,
    inspector: {},
    timelineResize: {},
  }),
  ReviewPanelResizeHandle: () => null,
}));
vi.mock('./audio-waveform', () => ({ useReviewWaveforms: () => new Map() }));

let root: Root;
let host: HTMLDivElement;
let loaded: LoadedReview;
let failRead = false;
const save = vi.fn();
function setup(withReview = false, sequence?: ReturnType<typeof sequenceFixture>) {
  const text = readFileSync(
    'apps/extension/src/features/video/project/effect-bundle/fixtures/retained/callout.sniptale-animation.json',
    'utf8'
  );
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  if (withReview) advanced.ui.review = { jobs: [], clock: 0 };
  advanced.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'first',
        snapshotId: `effect:${'a'.repeat(64)}`,
        start: 1,
        end: 3,
        attachment: 'content',
        enabled: true,
        transform: { x: 0.1, y: 0.1, width: 0.4, height: 0.2, rotation: 0 },
        controls: { title: 'Persisted title' },
        anchors: { tip: { x: 0.5, y: 0.5 } },
        order: 0,
      },
    ],
  };
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:r',
      sourceAssetId: 'source',
      ...(sequence
        ? {
            formatVersion: 5 as const,
            project: {
              name: 'Timeline',
              lifecycle: { storageClass: 'library' as const, savedAt: 1, updatedAt: 1 },
            },
            baseline: {
              sequence,
              annotations: [],
              edits: [],
              canvasComments: [],
              advancedContent: reviewAdvancedContentBaseline(advanced),
            },
          }
        : { formatVersion: 1 as const }),
      revision: 1,
      cursor: 0,
      history: [],
      source: { duration: 4, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      advanced,
      effectSnapshots: [
        {
          id: `effect:${'a'.repeat(64)}`,
          sha256: 'a'.repeat(64),
          source: text,
          schemaVersion: 'sniptale.animation.v1',
          kind: 'standalone',
          documentId: 'sniptale-callout',
          retainedByteLength: new TextEncoder().encode(text).byteLength,
          assets: [],
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const read = vi.fn(async () => {
    if (failRead) throw new Error('Synthetic reload failure');
    return structuredClone(snapshot);
  });
  save.mockImplementation(async () => {
    throw new Error('Synthetic Save failure');
  });
  const session = createVideoReviewSession(snapshot, {
    readVideoWorkspace: read,
    moveVideoWorkspaceHistory: read,
    saveVideoWorkspaceAdvanced: read,
    saveVideoWorkspaceDraft: read,
    commitVideoWorkspace: read,
    saveVideoWorkspaceSnapshot: save,
  });
  session.setAutosaveEnabled(false);
  loaded = {
    source: snapshot.workspace.source,
    snapshot,
    session,
    file: new File(['video'], 'video.webm'),
    filename: 'video.webm',
    url: 'blob:r',
    telemetry: null,
  };
  observed.loaded = loaded;
  return read;
}
function state() {
  if (!observed.state) throw new Error('Missing actual editor state');
  return observed.state;
}
async function failedSaveAndNewField() {
  await act(async () => {
    state().annotationEffects.change('first', { start: 0.5 });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  expect(loaded.session.getSnapshot().dirty).toBe(true);
  await act(async () => {
    await expect(loaded.session.saveBuffered()).rejects.toThrow();
  });
  expect(observed.history?.autosave?.error).toBe('storage');
  act(() => {
    expect(state().annotationEffects.beginGesture('first')).toBe(true);
    state().annotationEffects.previewGesture({ controls: { title: 'Recoverable typed title' } });
  });
  expect(state().annotationEffects.previewLane?.instances[0]?.controls['title']).toBe(
    'Recoverable typed title'
  );
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
  failRead = false;
  observed.actualInspector = false;
  observed.trackMenu = false;
  observed.renders = { root: 0, preview: 0, timeline: 0 };
  save.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

it('binds only the mounted session and releases its agent on exit', async () => {
  setup();
  const release = vi.fn();
  const bindAgent = vi.fn(() => release);
  await act(async () =>
    root.render(
      <ReviewHostContext value={{ managed: true, bindAgent }}>
        <VideoReview aggregateId="recording:r" onBack={vi.fn()} />
      </ReviewHostContext>
    )
  );
  expect(bindAgent).toHaveBeenCalledExactlyOnceWith(
    loaded.session,
    expect.any(Function),
    expect.any(Function),
    expect.anything()
  );
  await act(async () => root.render(null));
  expect(release).toHaveBeenCalledOnce();
});

it('leaves the host address alone without a route binding', async () => {
  setup();
  const replace = vi.spyOn(window.history, 'replaceState');
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  await act(async () => root.render(null));
  expect(replace).not.toHaveBeenCalled();
});

it('distinguishes the original from a published project in the host route', async () => {
  setup();
  const route = { publish: vi.fn(), clear: vi.fn() };
  const original = { mediaId: 'recording:source', generation: null, createdAt: 1 };
  observed.loaded = { ...loaded, original };
  const render = () =>
    act(async () =>
      root.render(
        <VideoReview
          aggregateId="recording:r"
          sourceMediaId={original.mediaId}
          route={route}
          onBack={vi.fn()}
        />
      )
    );
  await render();
  expect(route.publish).toHaveBeenLastCalledWith(original.mediaId, 'media');
  observed.loaded = { ...loaded };
  await render();
  expect(route.publish).toHaveBeenLastCalledWith('recording:r', 'workspace');
  await act(async () => root.render(null));
  expect(route.clear).toHaveBeenLastCalledWith('recording:r');
});

async function dismissSettings(host: HTMLElement) {
  await act(async () => {
    host
      .querySelector('[data-ui="gallery.videoReview.previewInspector"]')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
  });
}

async function addLaneFromMenu() {
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsMore"]')!
      .click()
  );
  const items = document.querySelectorAll<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.trackControlsMenu"] [role="menuitem"]'
  );
  const add = [...items].find(
    (item) => item.textContent === translate('gallery.videoReview.sequenceAddTrack')
  );
  expect(add).toBeTruthy();
  await act(async () => add!.click());
}

it('selects a newly created video lane and returns to it from project settings', async () => {
  setup(false, sequenceFixture(4));
  observed.actualInspector = true;
  observed.trackMenu = true;
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  const click = (key: string) =>
    act(async () =>
      host.querySelector<HTMLButtonElement>(`[data-ui="gallery.videoReview.${key}"]`)!.click()
    );
  const tab = (id: string) =>
    host.querySelector<HTMLButtonElement>(
      `[data-ui="gallery.videoReview.trackWorkspace"] [role="tab"][aria-controls$="-${id}"]`
    );
  await act(async () => state().setMode('basic'));
  await act(async () => state().setMode('advanced'));
  await addLaneFromMenu();
  const sequence = loaded.session.getSnapshot().document.sequence!;
  expect(sequence.tracks).toHaveLength(2);
  const second = sequence.tracks[1]!;
  expect(state().sequenceSelection.trackId).toBe(second.id);
  expect(host.querySelector('[data-ui="gallery.videoReview.sequenceRemoveTrack"]')).toBeNull();
  expect(
    host.querySelector(`[aria-label="${translate('gallery.videoReview.sequenceTrackName')}"]`)
  ).toBeNull();
  expect(tab('track-timing')?.getAttribute('aria-label')).toBe(
    translate('gallery.videoReview.trackTab')
  );
  await act(async () => tab('track-timing')!.click());
  expect(tab('track-timing')?.getAttribute('aria-selected')).toBe('true');
  const nameInput = host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('gallery.videoReview.sequenceTrackName')}"]`
  )!;
  expect(nameInput).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      nameInput,
      'Draft lane'
    );
    nameInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => tab('list')!.click());
  await act(async () => tab('track-timing')!.click());
  expect(
    host.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('gallery.videoReview.sequenceTrackName')}"]`
    )?.value
  ).toBe('Draft lane');
  expect(host.querySelector('[data-ui="gallery.videoReview.projectSettings"]')).toBeNull();
  await click('previewSettings');
  expect(host.querySelector('[data-ui="gallery.videoReview.projectWorkspace"]')).not.toBeNull();
  await dismissSettings(host);
  expect(state().sequenceSelection.trackId).toBe(second.id);
  expect(tab('track-timing')?.getAttribute('aria-selected')).toBe('true');
  await click('sequenceRemoveTrack');
  await act(async () =>
    document
      .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.sequenceDeleteTrack"]')!
      .click()
  );
  expect(state().sequenceSelection.trackId).toBe('screen');
  expect(loaded.session.getSnapshot().document.sequence?.tracks).toEqual(
    sequence.tracks.slice(0, 1)
  );
});

it('can add a video lane after removing the last one while detached audio remains', async () => {
  setup(false, sequenceFixture(4));
  await loaded.session.commitSequence({
    kind: 'detach',
    trackId: 'screen',
    clipId: 'a1',
    lane: 'voiceover',
  });
  observed.actualInspector = true;
  observed.trackMenu = true;
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  const click = (key: string) =>
    act(async () =>
      (key === 'sequenceDeleteTrack' ? document : host)
        .querySelector<HTMLButtonElement>(`[data-ui="gallery.videoReview.${key}"]`)!
        .click()
    );
  const trackTab = () =>
    host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.trackWorkspace"] [role="tab"][aria-controls$="-track-timing"]'
    );
  const current = () => loaded.session.getSnapshot().document.sequence!;
  const sounds = current().sounds;
  expect(sounds).toHaveLength(1);
  await act(async () => trackTab()!.click());
  await click('sequenceRemoveTrack');
  await click('sequenceDeleteTrack');
  expect(current().tracks).toHaveLength(0);
  expect(host.querySelector('[data-ui="gallery.videoReview.sequenceRemoveTrack"]')).toBeNull();
  expect(trackTab()).toBeNull();
  await addLaneFromMenu();
  expect(current().tracks).toHaveLength(1);
  expect(current().sounds).toEqual(sounds);
});

it('remembers the style lane filter independently of video timing and keeps one tab list', async () => {
  setup(false, sequenceFixture(4));
  observed.actualInspector = true;
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  const workspace = () => host.querySelector('[data-ui="gallery.videoReview.trackWorkspace"]')!;
  const tab = (id: string) =>
    workspace().querySelector<HTMLButtonElement>(`[role="tab"][aria-controls$="-${id}"]`)!;
  const styleLane = () => state().sequenceSelection.selectStyleLane('screen');
  await act(async () => tab('track-timing').click());
  expect(tab('filter')).toBeNull();
  await act(async () => styleLane());
  expect(tab('track-timing')).toBeNull();
  expect(tab('style')).toBeNull();
  expect(tab('list').getAttribute('aria-selected')).toBe('true');
  const list = workspace().querySelector('[data-track-panel="list"]');
  await act(async () => tab('header').click());
  expect(workspace().querySelectorAll('[role="tablist"]')).toHaveLength(1);
  expect(
    workspace().querySelector('[data-track-panel="header"] [data-style-tab="header"]')
  ).not.toBeNull();
  tab('header').focus();
  await act(async () => {
    tab('header').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(document.activeElement).toBe(tab('filter'));
  expect(tab('filter').getAttribute('aria-selected')).toBe('true');
  const filter = () =>
    workspace().querySelector<HTMLDetailsElement>('[data-style-tab="filter"] > details')!;
  const group = filter();
  expect(group.closest('[data-track-panel]')?.id).toBe(tab('filter').getAttribute('aria-controls'));
  expect(workspace().querySelector('[data-track-panel="list"]')).toBe(list);
  const presentation = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.inspectorPresentation"]'
  )!;
  await act(async () => presentation.click());
  expect(workspace().querySelector('[role="tablist"]')).toBeNull();
  expect(filter()).toBe(group);
  expect(group.parentElement?.closest('.sniptale-disclosure')).toBeNull();
  expect(workspace().querySelectorAll('[data-ui="gallery.videoReview.styleGroup"]')).toHaveLength(
    2
  );
  await act(async () => {
    group.open = false;
    group.dispatchEvent(new Event('toggle'));
  });
  await act(async () => presentation.click());
  expect(tab('filter').getAttribute('aria-selected')).toBe('true');
  expect(filter().open).toBe(false);
  await act(async () => state().sequenceSelection.select('screen'));
  expect(tab('track-timing').getAttribute('aria-selected')).toBe('true');
  await act(async () => styleLane());
  expect(tab('filter').getAttribute('aria-selected')).toBe('true');
  expect(filter().open).toBe(false);
  expect(loaded.session.getSnapshot().dirty).toBe(false);
});

it('keeps first lane settings and local subsection navigation inside the actual inspector owner', async () => {
  setup();
  observed.actualInspector = true;
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  const workspace = () =>
    host.querySelector('[data-ui="gallery.videoReview.projectWorkspace"]') ??
    host.querySelector('[data-ui="gallery.videoReview.trackWorkspace"]')!;
  const tab = (id: string) =>
    workspace().querySelector<HTMLButtonElement>(`[role="tab"][aria-controls$="-${id}"]`)!;
  expect(tab('list').getAttribute('aria-selected')).toBe('true');
  const click = (key: string) =>
    act(async () =>
      host.querySelector<HTMLButtonElement>(`[data-ui="gallery.videoReview.${key}"]`)!.click()
    );
  expect(tab('canvas')).toBeNull();
  await click('previewSettings');
  expect(workspace().querySelector('[role="tab"]')).toBe(tab('preview'));
  expect(tab('preview').getAttribute('aria-selected')).toBe('true');
  expect(tab('style')).toBeNull();
  expect(tab('header')).toBeNull();
  expect(tab('filter')).toBeNull();
  const projectRenders = { ...observed.renders };
  await act(async () => tab('watermark').click());
  await act(async () => tab('canvas').click());
  expect(tab('canvas').getAttribute('aria-selected')).toBe('true');
  expect(
    workspace().querySelector('[role="tabpanel"]:not([hidden])')?.getAttribute('tabindex')
  ).toBeNull();
  expect(observed.renders).toEqual(projectRenders);
  await dismissSettings(host);
  await click('previewSettings');
  expect(tab('preview').getAttribute('aria-selected')).toBe('true');
  await dismissSettings(host);
  const before = { ...observed.renders };
  expect(tab('style')).toBeNull();
  expect(tab('background')).toBeNull();
  for (const id of ['header', 'filter', 'header']) {
    await act(async () => tab(id).click());
    expect(tab(id).getAttribute('aria-selected')).toBe('true');
    expect(workspace().querySelectorAll('[role="tablist"]')).toHaveLength(1);
    expect(
      workspace().querySelector(`[data-track-panel="${id}"] [data-style-tab="${id}"]`)
    ).not.toBeNull();
    expect(observed.renders).toEqual(before);
  }
  await act(async () => tab('list').click());
  expect(tab('list').getAttribute('aria-selected')).toBe('true');
  expect(observed.renders).toEqual(before);
  await act(async () => state().setActiveSelection({ kind: 'annotation-effect', id: 'first' }));
  const presentation = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.inspectorPresentation"]'
  )!;
  expect(presentation).not.toBeNull();
  const selected = { ...observed.renders };
  await act(async () => presentation.click());
  expect(presentation.getAttribute('aria-pressed')).toBe('true');
  expect(observed.renders).toEqual(selected);
  await act(async () => presentation.click());
  expect(presentation.getAttribute('aria-pressed')).toBe('false');
  expect(observed.renders).toEqual(selected);
  expect(host.querySelector('[data-ui="gallery.videoReview.inspectorBack"]')).not.toBeNull();
  const headerIcon = host.querySelector(
    '[data-ui="gallery.videoReview.inspector"] header h2 svg.review-inspector-header-icon'
  );
  expect(headerIcon).not.toBeNull();
  expect(headerIcon?.getAttribute('aria-hidden')).toBe('true');
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  await loaded.session.dispose();
  observed.preview = null;
  observed.previewScene = null;
  observed.loaded = null;
  observed.state = null;
  observed.history = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('cancels the field draft only after the actual confirmed root Reload has restored persisted history', async () => {
  setup();
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  await failedSaveAndNewField();
  await act(async () => {
    await observed.history?.autosave?.onReload();
  });
  expect(loaded.session.getSnapshot().error).toBeNull();
  expect(loaded.session.getSnapshot().dirty).toBe(false);
  expect(state().annotationEffects.gestureId).toBeNull();
  expect(state().annotationEffects.previewLane?.instances[0]?.controls['title']).toBe(
    'Persisted title'
  );
  expect(parseVideoWorkspace(loaded.session.getSnapshot().snapshot.workspace)).not.toBeNull();
  expect(save).toHaveBeenCalledOnce();
});

it('preserves the disposable text and storage recovery state when the actual root Reload read fails', async () => {
  setup();
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  await failedSaveAndNewField();
  failRead = true;
  await act(async () => {
    await observed.history?.autosave?.onReload();
  });
  expect(state().annotationEffects.gestureId).toBe('first');
  expect(state().annotationEffects.previewLane?.instances[0]?.controls['title']).toBe(
    'Recoverable typed title'
  );
  expect(loaded.session.getSnapshot().error).toBe('storage');
  expect(save).toHaveBeenCalledOnce();
  failRead = false;
  await act(async () => {
    await observed.history?.autosave?.onReload();
  });
  expect(state().annotationEffects.gestureId).toBeNull();
  expect(state().annotationEffects.previewLane?.instances[0]?.controls['title']).toBe(
    'Persisted title'
  );
});

it('passes sniptale.animation.v1 snapshots to the Gallery presentation preview', async () => {
  setup();
  vi.mocked(inspectReviewMedia).mockResolvedValue({
    duration: 4,
    boundaries: [0, 4],
    videoCodec: 'vp9',
    audioCodec: null,
    container: 'webm',
    rotation: 0,
    frameRate: 30,
    width: 640,
    height: 360,
  });
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  await act(async () => {
    await vi.waitFor(() => expect(state().editing.exporter.index).not.toBeNull());
  });
  expect(observed.preview).not.toBeNull();
  expect(observed.preview?.effectSnapshots).toBe(
    state().snapshot.snapshot.workspace.effectSnapshots
  );
  expect(observed.preview?.effectSnapshots?.[0]?.documentId).toBe('sniptale-callout');
});

it('keeps two accepted root pointer gestures in separate Undo actions before autosave', async () => {
  const read = setup();
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  const workspace = host.querySelector('[data-ui="gallery.videoReview.workspace"]')!;
  const button = document.createElement('button');
  workspace.append(button);
  const readsBefore = read.mock.calls.length;
  for (const volume of [1.4, 1.5]) {
    act(() => {
      button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      state().audio.setOriginal({ volume });
    });
  }
  expect(state().advanced.audio.original.volume).toBe(1.5);
  expect(loaded.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  expect(read).toHaveBeenCalledTimes(readsBefore);
  expect(save).not.toHaveBeenCalled();
  for (const volume of [1.4, 1]) {
    await act(async () => {
      await state().moveHistory('undo');
    });
    expect(state().advanced.audio.original.volume).toBe(volume);
  }
  for (const volume of [1.4, 1.5]) {
    await act(async () => {
      await state().moveHistory('redo');
    });
    expect(state().advanced.audio.original.volume).toBe(volume);
  }
  expect(loaded.session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
  expect(save).not.toHaveBeenCalled();
});

it.each(['text', 'number', 'search', 'textarea', 'contenteditable'])(
  'keeps a focused %s field group when the pointer only moves its caret',
  async (kind) => {
    setup();
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
    const workspace = host.querySelector('[data-ui="gallery.videoReview.workspace"]')!;
    const field = document.createElement(
      kind === 'textarea' ? 'textarea' : kind === 'contenteditable' ? 'div' : 'input'
    );
    if (field instanceof HTMLInputElement) field.type = kind;
    if (kind === 'contenteditable') {
      field.setAttribute('contenteditable', 'true');
      field.tabIndex = 0;
    }
    workspace.append(field);
    field.focus();
    act(() => state().audio.setOriginal({ volume: 1.4 }));
    act(() => {
      field.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
      state().audio.setOriginal({ volume: 1.5 });
    });
    await act(async () => {
      await state().moveHistory('undo');
    });
    expect(state().advanced.audio.original.volume).toBe(1);
    expect(loaded.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
  }
);

it('does not split a content group for a non-primary root pointer', async () => {
  setup();
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  const workspace = host.querySelector('[data-ui="gallery.videoReview.workspace"]')!;
  act(() => state().audio.setOriginal({ volume: 1.4 }));
  act(() => {
    workspace.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 2 }));
    state().audio.setOriginal({ volume: 1.5 });
  });
  await act(async () => {
    await state().moveHistory('undo');
  });
  expect(state().advanced.audio.original.volume).toBe(1);
  expect(loaded.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
});

it('routes rare commands into one More menu in Basic and Advanced without permanent project actions', async () => {
  setup();
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  for (const mode of ['basic', 'advanced'] as const) {
    await act(async () => state().setMode(mode));
    expect(host.querySelector('[data-ui="gallery.videoReview.newProject"]')).toBeNull();
    expect(host.querySelector('[data-ui="gallery.videoReview.duplicateProject"]')).toBeNull();
    const trigger = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.moreActions"]'
    )!;
    expect(trigger).not.toBeNull();
    await act(async () => trigger.click());
    const menu = document.querySelector('[role="menu"]')!;
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual(
      [
        translate('videoEditor.app.newProjectAction'),
        translate('gallery.videoReview.projectDuplicateAction'),
        translate('gallery.videoReview.save'),
        translate('gallery.app.selectionBackup'),
        translate('gallery.videoReview.editHistoryTitle'),
        translate('gallery.keyboard.title'),
        ...(mode === 'advanced'
          ? [translate('gallery.videoReview.returnBasicMode'), translate('common.actions.close')]
          : []),
      ]
    );
    await act(async () => trigger.click());
    expect(document.querySelector('[role="menu"]')).toBeNull();
  }
});

it('makes the live seek toolbar toggle available after metadata and keeps it outside project history', async () => {
  setup();
  let ready!: (index: Awaited<ReturnType<typeof inspectReviewMedia>>) => void;
  const metadata = new Promise<Awaited<ReturnType<typeof inspectReviewMedia>>>((resolve) => {
    ready = resolve;
  });
  vi.mocked(inspectReviewMedia).mockReturnValue(metadata);
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  const button = () =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.liveSeekToggle"]')!;
  expect(button().disabled).toBe(true);
  await act(async () =>
    ready({
      duration: 4,
      boundaries: [0, 4],
      videoCodec: 'vp9',
      audioCodec: null,
      container: 'webm',
      rotation: 0,
      frameRate: 30,
      width: 640,
      height: 360,
    })
  );
  expect(button().disabled).toBe(false);
  expect(button().getAttribute('aria-pressed')).toBe('true');
  const before = loaded.session.getSnapshot();
  await act(async () => button().click());
  expect(button().getAttribute('aria-pressed')).toBe('false');
  expect(loaded.session.getSnapshot().snapshot).toEqual(before.snapshot);
  expect(loaded.session.getSnapshot().dirty).toBe(before.dirty);
  await act(async () => button().click());
  expect(button().getAttribute('aria-pressed')).toBe('true');
  expect(loaded.session.getSnapshot().snapshot).toEqual(before.snapshot);
});

it('keeps the advanced editor open when its exit checkpoint cannot be saved', async () => {
  setup();
  const onBack = vi.fn();
  const onClose = vi.fn();
  const flush = vi.spyOn(loaded.session, 'flush');
  await act(async () =>
    root.render(<VideoReview aggregateId="recording:r" onBack={onBack} onClose={onClose} />)
  );
  await act(async () => state().setMode('advanced'));
  expect(
    host.querySelector('header [aria-label="' + translate('common.actions.close') + '"]')
  ).toBeNull();
  const trigger = host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.moreActions"]'
  )!;
  await act(async () => trigger.click());
  const close = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
    (node) => node.textContent === translate('common.actions.close')
  )!;
  await act(async () => close.click());
  expect(flush).toHaveBeenCalledOnce();
  const dialog = host.querySelector<HTMLDialogElement>('dialog[role="alertdialog"]');
  expect(dialog?.open).toBe(true);
  expect(save).not.toHaveBeenCalled();
  expect(onBack).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  const confirm = [...dialog!.querySelectorAll('button')].find(
    (node) => node.textContent === translate('gallery.videoReview.saveAndClose')
  )!;
  await act(async () => confirm.click());
  expect(save).toHaveBeenCalledOnce();
  expect(loaded.session.getSnapshot().dirty).toBe(true);
  expect(observed.history?.autosave?.error).toBe('storage');
  expect(onBack).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it.each(['exit', 'join-preview'])(
  'pauses logical freeze playback before %s work',
  async (action) => {
    setup();
    vi.mocked(inspectReviewMedia).mockResolvedValue({
      duration: 4,
      boundaries: [0, 4],
      videoCodec: 'vp9',
      audioCodec: null,
      container: 'webm',
      rotation: 0,
      frameRate: 30,
      width: 640,
      height: 360,
    });
    vi.spyOn(audioEngine, 'createReviewAudioEngine').mockReturnValue({
      now: () => 0,
      resume: async () => {},
      decode: async () => ({ duration: 4 }),
      prepareClip: async (buffer) => buffer,
      scheduleClip: () => ({ stop() {} }),
      setOriginalGain() {},
      setOutputGain() {},
      stopAll() {},
      dispose() {},
    });
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 1)
    );
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
    const video = document.createElement('video');
    video.src = loaded.url;
    Object.defineProperty(video, 'readyState', { value: 4 });
    video.pause = vi.fn();
    state().video.current = video;
    await act(async () =>
      loaded.session.commit({
        id: 'freeze',
        at: 1,
        target: 'edit',
        before: null,
        after: {
          id: 'freeze',
          kind: 'freeze',
          start: 1,
          end: 1,
          requestedStart: 1,
          requestedEnd: 1,
          duration: 2,
          frameTime: 0.98,
          frameDuration: 0.04,
        },
      })
    );
    await act(async () => {
      state().seekResult(1.5);
      await state().play();
    });
    expect(state().readPosition().source?.kind).toBe('freeze');
    expect(state().transport.getStatusSnapshot()).toMatchObject({ mode: 'playing', playing: true });
    if (action === 'join-preview') {
      await act(async () => observed.previewPause!());
      expect(state().transport.getStatusSnapshot().playing).toBe(false);
      return;
    }
    let finish!: () => void;
    vi.spyOn(loaded.session, 'flush').mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.moreActions"]')!.click()
    );
    const close = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(
      (node) => node.textContent === translate('common.actions.close')
    )!;
    await act(async () => close.click());
    const wasPlaying = state().transport.getStatusSnapshot().playing;
    expect(host.querySelector('dialog[open]')).toBeNull();
    await act(async () => finish());
    expect(wasPlaying).toBe(false);
    expect(host.querySelector('dialog[role="alertdialog"][open]')).not.toBeNull();
  }
);

it('projects live track appearance onto inherited styles and discards stale local drafts', async () => {
  setup();
  const baseBg: QuickEditBackgroundSettings = {
    enabled: true,
    type: 'solid',
    color: '#112233ff',
    layout: { padding: 12, cornerRadius: 8 },
  };
  const customBg: QuickEditBackgroundSettings = {
    enabled: true,
    type: 'solid',
    color: '#445566ff',
    layout: { padding: 16, cornerRadius: 4 },
  };
  const liveGlobalPreviewBg: QuickEditBackgroundSettings = {
    enabled: true,
    type: 'solid',
    color: '#778899ff',
    layout: { padding: 20, cornerRadius: 10 },
  };
  const staleLocalDraftBg: QuickEditBackgroundSettings = {
    enabled: true,
    type: 'solid',
    color: '#ff0000ff',
    layout: { padding: 4, cornerRadius: 2 },
  };
  const baseHeader: QuickEditWindowHeader = {
    kind: 'application',
    style: 'macos',
    theme: 'dark',
    title: 'Global Header',
    url: '',
    faviconEnabled: false,
  };
  const baseFilters = {
    version: 1 as const,
    filters: [createSourceImageFilter('blur', 'blur-1')],
  };
  const inheriting = createQuickEditSourceStyle({
    id: 'style-inherit',
    placement: {
      start: 0,
      end: 1.5,
      visualAnchor: anchorReviewVisualSource({ start: 0, end: 1.5 }),
    },
    inherit: { background: true, windowHeader: true, sourceFilters: true },
  })!;
  const customOff = createQuickEditSourceStyle({
    id: 'style-custom-off',
    placement: {
      start: 2,
      end: 3.5,
      visualAnchor: anchorReviewVisualSource({ start: 2, end: 3.5 }),
    },
    appearance: { background: customBg },
  })!;
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  await act(async () => {
    state().setBackground(() => baseBg);
    state().setWindowHeader(baseHeader);
    state().setSourceFilters(baseFilters);
    state().setSourceStyles(() => [inheriting, customOff], true);
  });

  const initialSlices = observed.previewScene?.sourceStyles;
  expect(initialSlices).toHaveLength(2);
  expect(initialSlices?.[0]?.appearance).toEqual({
    background: baseBg,
    windowHeader: baseHeader,
    sourceFilters: baseFilters,
  });
  expect(initialSlices?.[1]?.appearance).toEqual({
    background: customBg,
  });

  // Live global background preview updates inheriting slice only; clearing restores committed base.
  await act(async () => state().previewBackground(liveGlobalPreviewBg));
  const previewedSlices = observed.previewScene?.sourceStyles;
  expect(previewedSlices?.[0]?.appearance.background).toBe(liveGlobalPreviewBg);
  expect(previewedSlices?.[1]?.appearance.background).toEqual(customBg);

  await act(async () => state().previewBackground(null));
  const restoredSlices = observed.previewScene?.sourceStyles;
  expect(restoredSlices?.[0]?.appearance.background).toEqual(baseBg);

  // Unrelated changes preserve stable projected slice identities.
  await act(async () => {
    state().audio.setOriginal({ volume: 1.25 });
    state().setMessage('hint');
  });
  expect(observed.previewScene?.sourceStyles).toBe(restoredSlices);

  // Switching a custom style with an active local background draft to inherit clears draft and reflects live base.
  await act(async () => {
    state().setActiveSelection({ kind: 'source-style', id: 'style-custom-off' });
  });
  await act(async () => {
    state().sourceStyles.previewBackground('style-custom-off', { color: '#abcdef00' });
  });
  expect(
    observed.previewScene?.sourceStyles?.find((slice) => slice.styleId === 'style-custom-off')
      ?.appearance.background
  ).toMatchObject({ color: '#abcdef00' });
  await act(async () => {
    expect(state().sourceStyles.setFamilyInherited('style-custom-off', 'background', true)).toBe(
      true
    );
  });
  expect(state().sourceStyles.backgroundPreview).toBeNull();
  expect(
    observed.previewScene?.sourceStyles?.find((slice) => slice.styleId === 'style-custom-off')
      ?.appearance.background
  ).toEqual(baseBg);

  // Direct projection guard: even a stale local background draft targeting an inheriting style cannot override it.
  const currentState = state();
  let directInputs!: ReturnType<typeof useReviewPreviewInputs>;
  function StaleDraftProbe() {
    directInputs = useReviewPreviewInputs(loaded, {
      ...currentState,
      sourceStyles: {
        backgroundPreview: { styleId: 'style-inherit', value: staleLocalDraftBg },
      },
    });
    return null;
  }
  const probeHost = document.createElement('div');
  const probeRoot = createRoot(probeHost);
  await act(async () => probeRoot.render(<StaleDraftProbe />));
  const inheritSlice = directInputs.scene.sourceStyles?.find(
    (slice) => slice.styleId === 'style-inherit'
  );
  expect(inheritSlice?.appearance.background).toEqual(baseBg);
  expect(inheritSlice?.style.background).toBeUndefined();
  await act(async () => probeRoot.unmount());
});

it('waits for the inspector edit to finish before opening an attached review', async () => {
  setup(true);
  observed.actualInspector = true;
  const { createReviewAgent } = await import('./review-agent');
  const review = createReviewAgent(loaded.session);
  observed.loaded = { ...loaded, review };
  await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
  const inspector = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.inspector"]')!;
  const field = document.createElement('input');
  inspector.append(field);
  try {
    act(() => field.focus());
    await act(async () => {
      await review.execute(
        { type: 'review.attach', client: 'codex', version: 'v', requestId: crypto.randomUUID() },
        () => 'v'
      );
    });
    expect(document.activeElement).toBe(field);
    expect(host.querySelector('.review-inbox')).toBeNull();
    await act(async () => field.blur());
    expect(host.querySelector<HTMLElement>('.review-inbox')?.hidden).toBe(false);
  } finally {
    field.remove();
    act(() => review.detach());
  }
});

it('opens the project copy with its new name and announces success without an error alert', async () => {
  setup();
  const name = 'Timeline — copy';
  const aggregateId = 'recording:quick-project:copy';
  const duplicate = vi.spyOn(duplication, 'duplicateReviewProject').mockImplementation(async () => {
    const snapshot = structuredClone(loaded.snapshot);
    snapshot.workspace.aggregateId = aggregateId;
    observed.loaded = { ...loaded, snapshot };
    return { snapshot, aggregateId, name, sourceMediaId: 'recording:r' };
  });
  try {
    await act(async () => root.render(<VideoReview aggregateId="recording:r" onBack={vi.fn()} />));
    const click = async (key: string) =>
      act(async () => {
        document
          .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.' + key + '"]')!
          .click();
      });
    await click('moreActions');
    await click('duplicateProject');
    expect(duplicate).toHaveBeenCalledWith(
      expect.objectContaining({ aggregateId: 'recording:r', expectedRevision: 1 })
    );
    expect(host.querySelector('.sniptale-toast-success[role="status"]')?.textContent).toContain(
      name
    );
    expect(host.querySelector('[role="alert"]')?.textContent ?? '').not.toContain(name);
  } finally {
    duplicate.mockRestore();
  }
});
