// @vitest-environment jsdom
import { inspectVideoWorkspace } from '../persistence/review-workspaces/parser';
import {
  reviewAdvancedContentBaseline,
  createReviewAdvancedContentOperation,
} from '../../features/video/review/document';
import { withReviewTrackEnabled } from '../../features/video/review/advanced/track-controls';
import { createHash } from 'node:crypto';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { VideoWorkspaceSnapshot } from '../persistence/review-workspaces/contracts';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import type { LoadedReview } from './use-session';
import { useReviewEditorState } from './use-editor-state';
import { createSequence } from '../../features/video/review/montage/clips';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { ReviewSequenceContext } from './use-sequence';
import { createReviewAnnotationGeometry } from './annotation-effects-geometry';
import { ReviewTimelineBinding } from './timeline-binding';
import type { ReviewPlaybackRange } from './playback-range';
import type { ReviewTimelinePreviewCallbacks } from './timeline';
import type { ReviewKeyDragDraft, ReviewKeyDropHandle } from './timeline-resize-guide';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import type { ReviewCommandPort } from './command-context';
import {
  ReviewPlaybackPresentationClockContext,
  type ReviewPlaybackPresentationClock,
} from './playback-presentation-clock';
import { translate, getCurrentLocale } from '../../platform/i18n';
import type { EffectBundleCatalogEntry } from '../../features/video/project/effect-bundle/catalog';

vi.mock('../../ui/effect-catalog-preview', () => ({
  EffectCatalogPreview: () => null,
  EffectCatalogPreviewProvider: ({ children }: { children: ReactNode }) => children,
}));

const catalogFixture = await vi.hoisted(async (): Promise<EffectBundleCatalogEntry> => {
  const { createHash } = await import('node:crypto');
  // This suite tests admission and gestures; production Lottie rendering has separate proof.
  const source = JSON.stringify({
    format: 'sniptale-animation',
    version: 1,
    id: 'sniptale-title',
    label: { en: 'Title', ru: 'Заголовок' },
    controls: [{ id: 'title', kind: 'text', defaultValue: 'Fixture title', group: 'content' }],
    resources: [],
    bindings: [{ kind: 'text', slot: 'title', control: 'title' }],
    animation: {
      v: '5.12.2',
      w: 640,
      h: 360,
      fr: 30,
      ip: 0,
      op: 90,
      ddd: 0,
      assets: [],
      layers: [],
      slots: {
        title: { p: { a: 0, k: [{ t: 0, s: { t: 'Fixture title', f: 'Golos', s: 28 } }] } },
      },
    },
  });
  const { parseAnimationTemplateSource } =
    await import('@sniptale/runtime-contracts/animation-template');
  const accepted = parseAnimationTemplateSource(source);
  if (!accepted.ok) throw new Error(JSON.stringify(accepted.diagnostics));
  const hash = createHash('sha256').update(source).digest('hex');
  return {
    packId: 'catalog',
    source: 'builtin',
    enabled: true,
    createdAt: 0,
    updatedAt: 0,
    version: '1',
    retainedByteLength: Buffer.byteLength(source),
    sourceSha256: hash,
    label: { en: 'Catalog title', ru: 'Заголовок каталога' },
    description: { en: '', ru: '' },
    assets: [],
    documents: [
      {
        id: 'sniptale-title',
        kind: 'standalone',
        schemaVersion: 'sniptale.animation.v1',
        sha256: hash,
        source,
        assets: [],
        presentation: { label: { en: 'Catalog title', ru: 'Заголовок каталога' }, duration: 3 },
      },
    ],
  };
});
const catalogState = vi.hoisted(() => ({
  items: [] as Array<{ status: 'ready'; entry: EffectBundleCatalogEntry }>,
  reload: vi.fn(),
}));
catalogState.items = [{ status: 'ready', entry: catalogFixture }];
vi.mock('./use-annotation-effects-catalog', () => ({
  useReviewAnnotationCatalog: () => ({
    items: catalogState.items,
    phase: 'ready',
    reload: catalogState.reload,
  }),
}));

const timelineMockState = vi.hoisted(() => ({
  lastProps: null as Parameters<typeof import('./timeline').ReviewTimeline>[0] | null,
}));

// The timeline scroll chrome is outside this source-replacement proof; the real binding and lane remain mounted.
vi.mock('./timeline', () => ({
  ReviewTimeline: (props: Parameters<typeof import('./timeline').ReviewTimeline>[0]) => {
    timelineMockState.lastProps = props;
    return (
      <>
        {props.trackControls}
        {props.tools}
        {(['keyboard', 'mouse'] as const).map((family) => (
          <button
            key={family}
            data-test-family={family}
            aria-pressed={family === 'keyboard' ? props.keyboardEnabled : props.mouseEnabled}
            onClick={() => props.onToggleFamily?.(family)}
          >
            {family}
          </button>
        ))}
        {props.annotationEffectsTrack}
        {props.zoomTrack}
        {Object.entries(props.audioTracks ?? {}).map(([key, lane]) => (
          <div key={key}>{lane}</div>
        ))}
      </>
    );
  },
}));
vi.mock('../../workflows/video-review/media-index', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/media-index')>()),
  inspectReviewMedia: vi.fn(async () => {
    throw new Error('Synthetic media fixture');
  }),
}));

function resource(id: string, zoom = false, legacyActionsDisabled = false): LoadedReview {
  const source = catalogFixture.documents[0]!.source;
  if (typeof source !== 'string') throw new Error('Missing retained fixture source.');
  const hash = createHash('sha256').update(source).digest('hex');
  const snapshotId = `effect:${hash}`;
  const instance: ReviewAnnotationEffect = {
    id: 'first',
    snapshotId,
    start: 1,
    end: 3,
    enabled: true,
    attachment: 'content',
    transform: { x: 0.1, y: 0.1, width: 0.4, height: 0.2, rotation: 0 },
    controls: {},
    order: 0,
  };
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  if (legacyActionsDisabled) {
    advanced.ui.tracks.actions = false;
    advanced.actionsEnabled = false;
    delete advanced.ui.tracks.keyboard;
    delete advanced.ui.tracks.mouse;
  }
  advanced.ui.tracks.zoom = zoom;
  advanced.zoom.enabled = zoom;
  advanced.annotationEffects = { enabled: true, instances: [instance] };
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: `recording:${id}`,
      sourceAssetId: id,
      formatVersion: 1,
      source: { duration: 4, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced,
      effectSnapshots: [
        {
          id: snapshotId,
          sha256: hash,
          source,
          schemaVersion: 'sniptale.animation.v1',
          kind: 'standalone',
          documentId: 'sniptale-title',
          retainedByteLength: new TextEncoder().encode(source).byteLength,
          assets: [],
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const read = vi.fn(async () => structuredClone(snapshot));
  const session = createVideoReviewSession(snapshot, {
    readVideoWorkspace: read,
    moveVideoWorkspaceHistory: read,
    saveVideoWorkspaceAdvanced: read,
    saveVideoWorkspaceDraft: read,
    commitVideoWorkspace: read,
    saveVideoWorkspaceSnapshot: read,
  });
  session.setAutosaveEnabled(false);
  return {
    source: snapshot.workspace.source,
    snapshot,
    session,
    file: new File(['video'], 'video.webm'),
    filename: 'video.webm',
    url: `blob:${id}`,
    telemetry: null,
  };
}

function BindingHarness({
  loaded,
  beforeAction,
  onState,
  onAdd,
  onAddText,
  onPlaybackRange,
  onOpenExport,
  failure,
  clock,
  commands,
  noteRangeSelection,
  previewCallbacks,
}: {
  loaded: LoadedReview;
  beforeAction?: (action: () => void) => void;
  onState(state: ReturnType<typeof useReviewEditorState>): void;
  onAdd?: ReturnType<typeof useReviewEditorState>['annotationEffects']['add'];
  onAddText?: ReturnType<typeof useReviewEditorState>['annotationEffects']['addText'];
  onPlaybackRange?: (range: ReviewPlaybackRange | null) => void;
  onOpenExport?: () => void;
  failure?: ReturnType<typeof useReviewEditorState>['annotationEffects']['failure'];
  clock?: ReviewPlaybackPresentationClock;
  commands?: ReviewCommandPort;
  noteRangeSelection?: boolean;
  previewCallbacks?: ReviewTimelinePreviewCallbacks;
}) {
  const state = useReviewEditorState(loaded);
  onState(state);
  return (
    <ReviewPlaybackPresentationClockContext.Provider value={clock ?? null}>
      <ReviewTimelineBinding
        {...previewCallbacks}
        commands={commands ?? state.commands}
        annotationEffects={
          onAdd || onAddText
            ? {
                ...state.annotationEffects,
                ...(onAdd ? { add: onAdd } : {}),
                ...(onAddText ? { addText: onAddText } : {}),
                failure: failure ?? state.annotationEffects.failure,
              }
            : state.annotationEffects
        }
        annotationSourceId={state.snapshot.snapshot.workspace.sourceAssetId}
        annotationToolCancellation={state.annotationToolCancellation}
        effectSnapshots={state.snapshot.snapshot.workspace.effectSnapshots ?? []}
        selectedAnnotationEffectId={
          state.activeSelection.kind === 'annotation-effect' ? state.activeSelection.id : null
        }
        onSelectAnnotationEffect={(id) =>
          state.setActiveSelection({ kind: 'annotation-effect', id })
        }
        beforeAction={beforeAction ?? state.beforeAction}
        editing={state.editing}
        edits={state.snapshot.document.edits}
        annotations={state.snapshot.document.annotations}
        selectedAnnotationId={state.composer.annotation?.id ?? state.selected?.id ?? null}
        hoveredAnnotation={state.hoveredAnnotation}
        noteRangeSelection={noteRangeSelection}
        source={state.source}
        busy={state.busy}
        composerBusy={false}
        selection={state.selection}
        setSelection={state.setSelection}
        advanced={state.advanced}
        resultDuration={state.timeline.resultDuration}
        outputTime={state.timeline.outputTime}
        toOutputTime={state.timeline.toOutputTime}
        onCutPlacement={vi.fn()}
        setTrackLocked={state.setTrackLocked}
        setTrackVisibility={state.setTrackVisibility}
        setTrackOutputVisibility={state.advancedState.setTrackOutputVisibility}
        setMode={state.setMode}
        telemetryAvailable={false}
        time={state.time}
        playing={state.playing}
        markers={[]}
        selectedTelemetryRef={undefined}
        zoom={state.zoom}
        audio={state.audio}
        audioState={state.advanced.audio}
        onImportAudioFile={vi.fn()}
        onPrepareImportAudioFile={vi.fn()}
        onRecordVoiceover={vi.fn()}
        onMarker={vi.fn()}
        onClearSelection={vi.fn()}
        selectedObject={false}
        onComment={vi.fn()}
        onSeek={state.seek}
        onPlay={state.play}
        onPause={state.pause}
        onPlaybackRange={onPlaybackRange}
        onOpenExport={onOpenExport ?? vi.fn()}
      />
    </ReviewPlaybackPresentationClockContext.Provider>
  );
}

it('captures annotation insertion from the live result clock after the toolbar rendered', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const root = createRoot(dialog);
  const add = vi
    .fn<ReturnType<typeof useReviewEditorState>['annotationEffects']['add']>()
    .mockResolvedValue(null);
  let resultTime = 0.25;
  const loaded = resource('live-clock');
  const commands = createReviewCommandFixture(() => ({
    duration: loaded.source.duration,
    time: 2,
    resultTime,
    sourceAssetId: loaded.session.getSnapshot().snapshot.workspace.sourceAssetId,
  }));
  try {
    await act(async () =>
      root.render(
        <BindingHarness loaded={loaded} commands={commands} onState={() => {}} onAdd={add} />
      )
    );
    await act(async () =>
      dialog
        .querySelector<HTMLButtonElement>(
          '[data-review-header-track="annotationEffects"] [data-review-track-select]'
        )!
        .click()
    );
    resultTime = 3.5;
    await act(async () =>
      dialog
        .querySelector<HTMLButtonElement>(
          `[aria-label="${translate('gallery.videoReview.annotationEffectsAdd')}"]`
        )!
        .click()
    );
    const option = [...dialog.querySelectorAll<HTMLButtonElement>('[data-preset-value]')].find(
      (node) => node.textContent === catalogFixture.label[getCurrentLocale()]
    )!;
    resultTime = 7;
    await act(async () => option.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ start: 3.5, timeDomain: 'result' }),
      expect.objectContaining({ position: expect.objectContaining({ resultTime: 3.5 }) })
    );
  } finally {
    await act(async () => root.unmount());
    dialog.remove();
    vi.unstubAllGlobals();
  }
});

it('covers the entire selected interval only for privacy tools and clips new areas to the recording', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const root = createRoot(dialog);
  const loaded = resource('privacy');
  const source = { ...loaded.source, id: 'A', assetId: 'original', hasAudio: false };
  const sequence = createSequence(source, {
    clipId: 'clip',
    trackId: 'video',
    occurrenceId: 'first',
  });
  const execution = prepareSequenceExecution(sequence, source, { read: vi.fn() });
  const geometry = createReviewAnnotationGeometry({
    source,
    output: source,
    background: { enabled: false },
    camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
  })!;
  let editor!: ReturnType<typeof useReviewEditorState>['annotationEffects'];
  const playbackRange = vi.fn();
  const openExport = vi.fn();
  const addText = vi.fn<ReturnType<typeof useReviewEditorState>['annotationEffects']['addText']>();
  let time = 2;
  let selected = true;
  const commands = createReviewCommandFixture(() => ({
    duration: loaded.source.duration,
    time,
    timelineSelection: selected
      ? { kind: 'range', start: 0.5, end: 3.25 }
      : { kind: 'point', time },
  }));
  const insert = async (value: 'blur' | 'cover' | 'rectangle', start: number, end: number) => {
    await act(async () =>
      dialog
        .querySelector<HTMLButtonElement>(
          '[aria-label="' + translate('gallery.videoReview.shapeAdd') + '"]'
        )!
        .click()
    );
    const option = dialog.querySelector<HTMLButtonElement>('[data-preset-value="' + value + '"]')!;
    await act(async () => option.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    const call = addText.mock.lastCall!;
    expect(call.slice(0, 5)).toEqual([
      { kind: 'range', start, end },
      null,
      expect.anything(),
      undefined,
      value,
    ]);
    if (value === 'rectangle') expect(call).toHaveLength(5);
    else expect(call[5]).toEqual(editor.geometry.read() ? { geometry, track: 'video' } : null);
  };
  try {
    await act(async () =>
      root.render(
        <ReviewSequenceContext.Provider value={execution}>
          <BindingHarness
            loaded={loaded}
            commands={commands}
            onState={(state) => {
              editor = state.annotationEffects;
            }}
            onAddText={addText}
            beforeAction={(action) => action()}
            onPlaybackRange={playbackRange}
            onOpenExport={openExport}
          />
        </ReviewSequenceContext.Provider>
      )
    );
    await act(async () =>
      dialog
        .querySelector<HTMLButtonElement>(
          '[data-review-header-track="annotationEffects"] [data-review-track-select]'
        )!
        .click()
    );
    await insert('blur', 0.5, 3.25);
    expect(addText.mock.lastCall![5]).toBeNull();
    act(() => editor.setGeometry(geometry));
    expect(editor.geometry.read()).not.toBeNull();
    await insert('cover', 0.5, 3.25);
    await insert('rectangle', 2, 4);
    // When the playhead is beyond the selection, sample the video's plane at the range start.
    time = 3.8;
    await insert('cover', 0.5, 3.25);
    selected = false;
    time = 0.25;
    await insert('blur', 0.25, 3.25);
    time = 3.5;
    await insert('cover', 3.5, 4);
    expect(addText).toHaveBeenCalledTimes(6);

    const control = (label: string) =>
      dialog.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')!;
    // Adjacent live regions still target the viewport, with no inherited privacy arguments.
    time = 0.25;
    await act(async () => control(translate('gallery.videoReview.fragmentTool')).click());
    const live = addText.mock.lastCall!;
    expect(live).toHaveLength(4);
    expect(live[3]).toBeDefined();

    // Changing the lane presentation must keep the same target and time for the next area.
    await act(async () => control(translate('gallery.videoReview.compactTrackHeight')).click());
    await act(async () => control(translate('gallery.videoReview.collapseTracks')).click());
    await act(async () => control(translate('gallery.videoReview.expandTracks')).click());
    const width = () =>
      dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackListWidth"]')!;
    await act(async () => width().click());
    expect(width().getAttribute('aria-expanded')).toBe('false');
    await act(async () => width().click());
    expect(width().getAttribute('aria-expanded')).toBe('true');
    const header = dialog.querySelector<HTMLButtonElement>(
      '[data-review-header-track="annotationEffects"] [data-review-track-select]'
    )!;
    if (!control(translate('gallery.videoReview.shapeAdd'))) await act(async () => header.click());
    await insert('blur', 0.25, 3.25);
    const range = { kind: 'range' as const, start: 0.25, end: 3.25 };
    await act(async () => {
      const timeline = timelineMockState.lastProps!;
      timeline.onResizeCommitScope?.(true);
      timeline.onTrackRangeCommit?.(range);
      timeline.onResizeCommitScope?.(false);
    });
    expect(playbackRange).toHaveBeenCalledWith(range);
    await act(async () => timelineMockState.lastProps!.onOpenExport?.());
    expect(openExport).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    await loaded.session.dispose();
    dialog.remove();
    vi.unstubAllGlobals();
  }
});

it('inserts annotations immediately, retries refusal and ignores a replaced source', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  const host = document.createElement('div');
  dialog.append(host);
  document.body.append(dialog);
  const root = createRoot(host);
  const loaded = resource('addition-source');
  const replacement = resource('replacement-source');
  const add = vi
    .fn<ReturnType<typeof useReviewEditorState>['annotationEffects']['add']>()
    .mockResolvedValue(null);
  let current: ReturnType<typeof useReviewEditorState> | undefined;
  const trigger = () =>
    host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.annotationEffectsAdd')}"]`
    )!;
  try {
    const render = async (value = loaded) =>
      act(async () =>
        root.render(
          <BindingHarness
            loaded={value}
            onAdd={add}
            onState={(state) => {
              current = state;
            }}
          />
        )
      );
    const choose = async () => {
      await act(async () => trigger().click());
      const choice = [...dialog.querySelectorAll<HTMLButtonElement>('[data-preset-value]')].find(
        (node) => node.textContent === catalogFixture.label[getCurrentLocale()]
      )!;
      expect(choice).not.toBeNull();
      await act(async () => choice.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    };
    await render();
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[data-review-header-track="annotationEffects"] [data-review-track-select]'
        )!
        .click()
    );
    await act(async () => current?.setSelection({ kind: 'range', start: 2, end: 3 }));
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    await choose();
    expect(add).toHaveBeenCalledTimes(1);
    expect(loaded.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    add.mockResolvedValueOnce('new-instance');
    await choose();
    expect(add).toHaveBeenCalledTimes(2);
    expect(
      host.querySelector('[data-ui="gallery.videoReview.annotationEffectsRangePreview"]')
    ).toBeNull();
    let completeOld!: (id: string) => void;
    add.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          completeOld = resolve;
        })
    );
    await choose();
    expect(add).toHaveBeenCalledTimes(3);
    await render(replacement);
    await act(async () => completeOld('old-instance'));
    expect(trigger()).toBeNull();
    expect(loaded.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    expect(replacement.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    await loaded.session.dispose();
    await replacement.session.dispose();
    dialog.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('source replacement cancels deferred pointer-up and preserves both histories', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const first = resource('first-source');
  const second = resource('second-source');
  let admission: (() => void) | undefined;
  let current: ReturnType<typeof useReviewEditorState> | undefined;
  try {
    await act(async () =>
      root.render(
        <BindingHarness
          loaded={first}
          beforeAction={(action) => {
            admission = action;
          }}
          onState={(state) => {
            current = state;
          }}
        />
      )
    );
    const block = host.querySelector<HTMLElement>('[data-annotation-effect-id="first"]')!;
    expect(block).not.toBeNull();
    let captured = false;
    Object.assign(block, {
      setPointerCapture: () => {
        captured = true;
      },
      hasPointerCapture: () => captured,
      releasePointerCapture: () => {
        captured = false;
      },
    });
    Object.assign(block.parentElement!, {
      getBoundingClientRect: () => new DOMRect(0, 0, 400, 32),
    });
    for (const [type, x] of [
      ['pointerdown', 100],
      ['pointermove', 200],
      ['pointerup', 200],
    ] as const) {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      await act(async () => block.dispatchEvent(event));
    }
    expect(admission).toBeDefined();
    await act(async () =>
      root.render(
        <BindingHarness
          loaded={second}
          beforeAction={(action) => {
            admission = action;
          }}
          onState={(state) => {
            current = state;
          }}
        />
      )
    );
    expect(block.isConnected).toBe(false);
    const replacement = host.querySelector('[data-annotation-effect-id="first"]');
    expect(replacement).not.toBeNull();
    expect(replacement).not.toBe(block);
    await act(async () => admission?.());
    expect(current?.activeSelection.kind).toBe('none');
    expect(first.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    expect(second.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    await first.session.dispose();
    await second.session.dispose();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('real note completion held across pointer-up commits the annotation gesture once after admission', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const loaded = resource('source');
  let current: ReturnType<typeof useReviewEditorState> | undefined;
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const originalCommit = loaded.session.commit;
  const noteCommit = vi
    .spyOn(loaded.session, 'commit')
    .mockImplementation(async (operation, consumeDraft) => {
      if (operation.target === 'annotation') await waiting;
      return originalCommit(operation, consumeDraft);
    });
  let clockMs = 0;
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clockMs);
  try {
    await act(async () =>
      root.render(
        <BindingHarness
          loaded={loaded}
          onState={(state) => {
            current = state;
          }}
        />
      )
    );
    await act(async () => current?.add());
    const note = current?.composer.getCurrent().annotation;
    if (!note) throw new Error('Missing new note fixture');
    await act(async () => current?.composer.change({ ...note, text: 'Pending note' }, null));
    const block = host.querySelector<HTMLElement>('[data-annotation-effect-id="first"]')!;
    let captured = false;
    Object.assign(block, {
      setPointerCapture: () => {
        captured = true;
      },
      hasPointerCapture: () => captured,
      releasePointerCapture: () => {
        captured = false;
      },
    });
    Object.assign(block.parentElement!, {
      getBoundingClientRect: () => new DOMRect(0, 0, 400, 32),
    });
    for (const [type, x] of [
      ['pointerdown', 100],
      ['pointermove', 200],
      ['pointerup', 200],
    ] as const) {
      if (type === 'pointermove') clockMs += 120;
      const event = new MouseEvent(type, { bubbles: true, clientX: x, button: 0 });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      await act(async () => block.dispatchEvent(event));
    }
    expect(noteCommit).toHaveBeenCalledTimes(1);
    expect(current?.busy).toBe(true);
    expect(
      loaded.session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]
    ).toMatchObject({ start: 1, end: 3 });
    await act(async () => {
      release();
      await vi.waitFor(() =>
        expect(
          loaded.session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]
        ).toMatchObject({ start: 2, end: 4 })
      );
    });
    const history = loaded.session.getSnapshot().snapshot.workspace.history;
    expect(history.filter((operation) => operation.target === 'annotation')).toHaveLength(1);
    expect(history.filter((operation) => operation.target === 'advancedContent')).toHaveLength(1);
  } finally {
    now.mockRestore();
    release();
    await act(async () => root.unmount());
    await loaded.session.dispose();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('flushes the actual annotation field before the editor Save action or selection continuation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const loaded = resource('field-save');
  const host = document.createElement('div');
  const root = createRoot(host);
  let state: ReturnType<typeof useReviewEditorState> | undefined;
  try {
    await act(async () =>
      root.render(
        <BindingHarness
          loaded={loaded}
          onState={(next) => {
            state = next;
          }}
        />
      )
    );
    let observed: string | number | undefined;
    await act(async () => {
      if (!state) throw new Error('Missing state');
      expect(state.annotationEffects.beginGesture('first')).toBe(true);
      state.annotationEffects.previewGesture({ controls: { title: 'Same-turn field' } });
      await state.run(async () => {
        observed =
          loaded.session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]
            ?.controls['title'];
      });
    });
    expect(observed).toBe('Same-turn field');
    expect(loaded.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);
    await act(async () => {
      if (!state) throw new Error('Missing state');
      state.annotationEffects.beginGesture('first');
      state.annotationEffects.previewGesture({ controls: { title: 'Before selection' } });
      state.setActiveSelection({ kind: 'none' });
    });
    expect(
      loaded.session.getSnapshot().document.advancedContent.annotationEffects?.instances[0]
        ?.controls['title']
    ).toBe('Before selection');
    expect(loaded.session.getSnapshot().snapshot.workspace.history).toHaveLength(2);
  } finally {
    await act(async () => root.unmount());
    await loaded.session.dispose();
    vi.unstubAllGlobals();
  }
});
it('mounted result-time lanes keep zoom changes behind the existing action admission', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div'),
    root = createRoot(host),
    loaded = resource('lane-source', true);
  let current: ReturnType<typeof useReviewEditorState> | undefined,
    allowed = false;
  const render = () =>
    act(async () =>
      root.render(
        <BindingHarness
          loaded={loaded}
          beforeAction={(action) => {
            if (allowed) action();
          }}
          onState={(state) => {
            current = state;
          }}
        />
      )
    );
  const toggle = () =>
    host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.zoomEnabled')}"]`
    )!;
  try {
    await render();
    await act(async () => current!.setTrackVisibility('zoom', true));
    expect(host.querySelector('[data-ui="gallery.videoReview.audioLane"]')).not.toBeNull();
    const original = current!.advanced.zoom.enabled;
    await act(async () => toggle().click());
    expect(current!.advanced.zoom.enabled).toBe(original);
    allowed = true;
    await act(async () => toggle().click());
    expect(current!.advanced.zoom.enabled).toBe(!original);
    expect(current!.advanced.ui.tracks.zoom).toBe(true);
    expect(host.querySelector('[data-review-track="zoom"]')).not.toBeNull();
    expect(
      host.querySelector('[data-review-track="zoom"]')?.getAttribute('data-review-track-muted')
    ).toBe(String(original));
    await act(async () => current!.flushAdvanced());
    await act(async () => loaded.session.history('undo'));
    await act(async () => loaded.session.history('redo'));
    expect(current!.advanced.ui.tracks.zoom).toBe(true);
    expect(host.querySelector('[data-review-track="zoom"]')).not.toBeNull();
    await act(async () => current!.addCursorFocusKey(1));
    expect(current!.activeSelection).toMatchObject({ kind: 'cursor-focus', time: 1 });
    const key = current!.cursorFocusKeys[0]!;
    expect(key).toMatchObject({ time: 1, anchor: 'manual' });
    await act(async () => current!.selectCursorFocusKey(key.id, 1));
    expect(current!.activeSelection).toMatchObject({ kind: 'cursor-focus', id: key.id, time: 1 });
    expect(current!.selection).toEqual({ kind: 'point', time: 1 });
  } finally {
    await act(async () => root.unmount());
    loaded.session.dispose();
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('admits track changes and falls back after disabling or replacing the source', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const loaded = resource('lane-source', true);
  const replacement = resource('lane-replacement');
  let current: ReturnType<typeof useReviewEditorState> | undefined;
  let continuation: (() => void) | undefined;
  let hold = false;
  const beforeAction = (action: () => void) => {
    if (hold) continuation = action;
    else action();
  };
  const render = (value = loaded) =>
    act(async () =>
      root.render(
        <BindingHarness
          loaded={value}
          beforeAction={beforeAction}
          onState={(state) => {
            current = state;
          }}
        />
      )
    );
  const select = (track: string) =>
    host.querySelector<HTMLButtonElement>(
      `[data-review-header-track="${track}"] [data-review-track-select]`
    )!;
  const annotation = () =>
    host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.annotationEffectsAdd')}"]`
    );
  try {
    await render();
    expect(annotation()).toBeNull();
    await act(async () => select('annotationEffects').click());
    await act(async () => annotation()!.click());
    expect(annotation()?.getAttribute('aria-expanded')).toBe('true');
    hold = true;
    await act(async () => select('zoom').click());
    expect(select('annotationEffects').getAttribute('aria-pressed')).toBe('true');
    expect(annotation()?.getAttribute('aria-expanded')).toBe('true');
    await act(async () => continuation?.());
    expect(select('zoom').getAttribute('aria-pressed')).toBe('true');
    expect(annotation()).toBeNull();
    expect(loaded.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    hold = false;
    await act(async () => current?.setTrackVisibility('zoom', false));
    expect(
      host.querySelector(`[aria-label="${translate('gallery.videoReview.cutMode')}"]`)
    ).not.toBeNull();
    await act(async () => select('annotationEffects').click());
    await render(replacement);
    expect(annotation()).toBeNull();
    expect(replacement.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    await loaded.session.dispose();
    await replacement.session.dispose();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each(['keyboard', 'mouse'] as const)(
  're-enabling a retained disabled %s lane restores actionsEnabled and Undo' +
    ' while output toggle stays independent of track inclusion',
  async (family) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    const loaded = resource(`legacy-${family}`, false, true);
    const before = reviewAdvancedContentBaseline(loaded.snapshot.workspace.advanced);
    const after = reviewAdvancedContentBaseline(
      withReviewTrackEnabled(loaded.snapshot.workspace.advanced, family, true)
    );
    const operation = createReviewAdvancedContentOperation({
      id: 'restore-family',
      at: 2,
      before,
      after,
    });
    expect(
      inspectVideoWorkspace({ ...loaded.snapshot.workspace, history: [operation], cursor: 1 })
        .failure
    ).toBeNull();
    const dialog = document.createElement('dialog');
    dialog.open = true;
    dialog.dataset['ui'] = 'gallery.videoReview.dialog';
    document.body.append(dialog);
    const root = createRoot(dialog);
    let current: ReturnType<typeof useReviewEditorState> | undefined;
    const button = () => dialog.querySelector<HTMLButtonElement>(`[data-test-family="${family}"]`)!;
    const plus = () =>
      dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
    const labelKey =
      family === 'keyboard'
        ? 'gallery.videoReview.historyKeyboard'
        : 'gallery.videoReview.historyMouse';
    try {
      await act(async () =>
        root.render(
          <BindingHarness
            loaded={loaded}
            onState={(state) => {
              current = state;
            }}
          />
        )
      );
      expect(button().getAttribute('aria-pressed')).toBe('false');
      await act(async () => plus()!.click());
      const item = Array.from(
        dialog.querySelectorAll<HTMLButtonElement>(
          '[data-ui="gallery.videoReview.trackControlsAddMenu"] [role="menuitem"]'
        )
      ).find((node) => node.textContent === translate(labelKey))!;
      expect(item).toBeDefined();
      await act(async () => {
        item.click();
        await current!.flushAdvanced();
      });
      expect(button().getAttribute('aria-pressed')).toBe('true');
      expect(current!.advanced.actionsEnabled).toBe(true);
      expect(current!.advanced.ui.tracks[family]).toBe(true);
      expect(current!.advanced.ui.tracks[family === 'keyboard' ? 'mouse' : 'keyboard']).toBe(false);

      // Toggling the eye button suppresses output visibility without disabling ui.tracks[family].
      await act(async () => {
        button().click();
        await current!.flushAdvanced();
      });
      expect(button().getAttribute('aria-pressed')).toBe('false');
      expect(current!.advanced.ui.tracks[family]).toBe(true);
      await act(async () => {
        button().click();
        await current!.flushAdvanced();
      });
      expect(button().getAttribute('aria-pressed')).toBe('true');
      expect(current!.advanced.ui.tracks[family]).toBe(true);

      await act(async () => current!.flushAdvanced());
      await act(async () => loaded.session.history('undo'));
      expect(button().getAttribute('aria-pressed')).toBe('false');
      await act(async () => loaded.session.history('redo'));
      expect(button().getAttribute('aria-pressed')).toBe('true');
    } finally {
      await act(async () => root.unmount());
      await loaded.session.dispose();
      dialog.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('keeps newer navigation when an attachment publishes its captured selection', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const loaded = resource('retained-selection');
  const host = document.createElement('div');
  const root = createRoot(host);
  let current: ReturnType<typeof useReviewEditorState> | undefined;
  try {
    await act(async () =>
      root.render(
        <BindingHarness
          loaded={loaded}
          onState={(state) => {
            current = state;
          }}
        />
      )
    );
    if (!current) throw new Error('Missing state');
    const state = current;
    const context = state.commands.capture()!;
    await act(async () => state.seekResult(4));
    expect(state.setActiveSelection({ kind: 'annotation-effect', id: 'first' }, context)).toBe(
      false
    );
    expect(current.activeSelection.kind).toBe('none');
    const snapshot = state.transport.getStatusSnapshot();
    const cached = vi.spyOn(state.transport, 'getStatusSnapshot').mockReturnValue({
      ...snapshot,
      playing: false,
      mode: 'paused',
      position: { ...context.position, resultTime: 5 },
    });
    expect(state.setActiveSelection({ kind: 'annotation-effect', id: 'first' }, context)).toBe(
      false
    );
    expect(current.activeSelection.kind).toBe('none');
    cached.mockRestore();
  } finally {
    await act(async () => root.unmount());
    await loaded.session.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('filters Gallery picker choices and routes imported add, Add text, and catalog reload', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const baseDoc = catalogFixture.documents[0]!;
  const makeDoc = (id: string, label: string, enabled?: boolean) => ({
    ...baseDoc,
    id,
    ...(enabled === undefined ? {} : { enabled }),
    presentation: { label: { en: label, ru: label }, duration: 3 },
  });
  const previous = catalogState.items;
  catalogState.reload.mockClear();
  catalogState.items = [
    {
      status: 'ready',
      entry: {
        ...catalogFixture,
        source: 'builtin',
        documents: [
          makeDoc('sniptale-leader-labels', 'Callout'),
          makeDoc('sniptale-arrow', 'Arrow'),
          makeDoc('sniptale-chapters', 'Chapter'),
          makeDoc('sniptale-title', 'Title'),
          makeDoc('sniptale-lower-third', 'Name and role'),
          makeDoc('sniptale-frame', 'Hidden Frame'),
          makeDoc('sniptale-corners', 'Hidden Corners'),
        ],
      },
    },
    {
      status: 'ready',
      entry: {
        ...catalogFixture,
        packId: 'imported-pack',
        source: 'sniptale-animation',
        documents: [
          makeDoc('custom-imported-badge', 'Imported Badge', true),
          makeDoc('disabled-imported-badge', 'Disabled Imported', false),
        ],
      },
    },
  ];
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const root = createRoot(dialog);
  const loaded = resource('picker-filter');
  const add = vi
    .fn<ReturnType<typeof useReviewEditorState>['annotationEffects']['add']>()
    .mockResolvedValue(null);
  const addText = vi.fn<ReturnType<typeof useReviewEditorState>['annotationEffects']['addText']>();
  const render = () =>
    act(async () =>
      root.render(
        <BindingHarness loaded={loaded} onState={() => {}} onAdd={add} onAddText={addText} />
      )
    );
  try {
    await render();
    await act(async () =>
      dialog
        .querySelector<HTMLButtonElement>(
          '[data-review-header-track="annotationEffects"] [data-review-track-select]'
        )!
        .click()
    );
    await act(async () =>
      dialog
        .querySelector<HTMLButtonElement>(
          `[aria-label="${translate('gallery.videoReview.annotationEffectsAdd')}"]`
        )!
        .click()
    );
    const options = [...dialog.querySelectorAll<HTMLButtonElement>('[data-preset-value]')];
    const labels = options.map((node) => node.textContent);
    expect(labels).toEqual([
      'Callout',
      'Arrow',
      'Chapter',
      'Title',
      'Name and role',
      'Imported Badge',
    ]);
    await act(async () =>
      options
        .find((node) => node.textContent === 'Imported Badge')!
        .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    );
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({
        catalog: expect.objectContaining({
          packId: 'imported-pack',
          source: 'sniptale-animation',
        }),
        documentId: 'custom-imported-badge',
      }),
      expect.anything()
    );
    await act(async () =>
      dialog
        .querySelector<HTMLButtonElement>(
          `[aria-label="${translate('gallery.videoReview.annotationTextAdd')}"]`
        )!
        .click()
    );
    expect(addText).toHaveBeenCalledWith(
      { kind: 'range', start: 0, end: 3 },
      translate('gallery.videoReview.annotationTextStarter'),
      expect.anything()
    );
    catalogState.items = [
      {
        status: 'ready',
        entry: {
          ...catalogFixture,
          source: 'builtin',
          documents: [makeDoc('sniptale-frame', 'Hidden Frame')],
        },
      },
    ];
    await render();
    await act(async () =>
      dialog
        .querySelector<HTMLButtonElement>(
          `[aria-label="${translate('gallery.videoReview.retry')}"]`
        )!
        .click()
    );
    expect(catalogState.reload).toHaveBeenCalledTimes(1);
  } finally {
    catalogState.items = previous;
    catalogState.reload.mockClear();
    await act(async () => root.unmount());
    await loaded.session.dispose();
    dialog.remove();
    vi.unstubAllGlobals();
  }
});

it('gates excluded-track + menu items by availability, preserves order, and re-enables tracks', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const root = createRoot(dialog);
  const loaded = resource('excluded-tracks-gating');
  let current: ReturnType<typeof useReviewEditorState> | undefined;
  const setTrackVisibility = vi.fn();
  const webcamToggle = vi.fn();
  const updateCanvas = vi.fn().mockResolvedValue(true);

  function GatingHarness(options: {
    sequence?: ReturnType<typeof createSequence>;
    hasWebcamAttached: boolean;
    webcamAvailable: boolean;
    hasAudioCodec: boolean;
    hasCursorMotion: boolean;
    hasAnnotationEffects: boolean;
    hasText: boolean;
  }) {
    const state = useReviewEditorState(loaded);
    current = state;
    const { webcam: _unusedWebcam, ...baseAdvanced } = state.advanced;
    const attachedWebcam = createQuickEditWebcam(
      'project-asset:cam',
      { width: 160, height: 90 },
      { width: 640, height: 360 }
    );
    const effectiveAdvanced = {
      ...baseAdvanced,
      ui: {
        ...state.advanced.ui,
        tracks: {
          actions: false,
          audio: false,
          keyboard: false,
          mouse: false,
          webcam: false,
          zoom: false,
          cursorMotion: false,
          originalAudio: false,
          annotationEffects: false,
          text: false,
          voiceover: false,
          music: false,
        },
      },
      ...(options.hasWebcamAttached ? { webcam: attachedWebcam } : {}),
    };
    return (
      <ReviewTimelineBinding
        commands={state.commands}
        annotationSourceId={state.snapshot.snapshot.workspace.sourceAssetId}
        annotationToolCancellation={state.annotationToolCancellation}
        effectSnapshots={[]}
        {...(options.hasCursorMotion ? { cursorMotion: {} as never } : {})}
        sequence={options.sequence}
        {...(options.hasAnnotationEffects
          ? { annotationEffects: { ...state.annotationEffects, updateCanvas } }
          : {})}
        {...(options.hasText
          ? { text: {} as never, onOpenText: vi.fn(), onSelectText: vi.fn() }
          : {})}
        webcam={
          {
            available: options.webcamAvailable,
            camera: options.hasWebcamAttached ? effectiveAdvanced.webcam : null,
            toggle: webcamToggle,
          } as never
        }
        editing={{
          ...state.editing,
          exporter: {
            ...state.editing.exporter,
            index: {
              duration: 4,
              boundaries: [],
              audioCodec: options.hasAudioCodec ? 'opus' : null,
            } as never,
          },
        }}
        edits={state.snapshot.document.edits}
        annotations={state.snapshot.document.annotations}
        selectedAnnotationId={state.composer.annotation?.id ?? state.selected?.id ?? null}
        hoveredAnnotation={state.hoveredAnnotation}
        source={state.source}
        busy={false}
        composerBusy={false}
        selection={state.selection}
        setSelection={state.setSelection}
        advanced={effectiveAdvanced}
        resultDuration={state.timeline.resultDuration}
        outputTime={state.timeline.outputTime}
        toOutputTime={state.timeline.toOutputTime}
        onCutPlacement={vi.fn()}
        setTrackVisibility={setTrackVisibility}
        setMode={state.setMode}
        telemetryAvailable={false}
        time={state.time}
        playing={state.playing}
        markers={[]}
        selectedTelemetryRef={undefined}
        zoom={state.zoom}
        audio={state.audio}
        audioState={state.advanced.audio}
        onImportAudioFile={vi.fn()}
        onPrepareImportAudioFile={vi.fn()}
        onRecordVoiceover={vi.fn()}
        onMarker={vi.fn()}
        onClearSelection={vi.fn()}
        selectedObject={false}
        onComment={vi.fn()}
        onSeek={state.seek}
        onPlay={state.play}
        onPause={state.pause}
        onOpenExport={vi.fn()}
      />
    );
  }

  const plus = () =>
    dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]')!;
  const menuItems = () =>
    Array.from(
      dialog.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.trackControlsAddMenu"] [role="menuitem"]'
      )
    );
  const menuLabels = () => menuItems().map((node) => node.textContent);
  const item = (label: string) => menuItems().find((node) => node.textContent === label)!;

  try {
    // Minimal availability: no attached webcam, no audioCodec, no cursorMotion, no annotationEffects, no text.
    await act(async () =>
      root.render(
        <GatingHarness
          hasWebcamAttached={false}
          webcamAvailable
          hasAudioCodec={false}
          hasCursorMotion={false}
          hasAnnotationEffects={false}
          hasText={false}
        />
      )
    );
    await act(async () => plus().click());
    expect(menuLabels()).toEqual([
      translate('gallery.videoReview.zoomTrack'),
      translate('gallery.videoReview.historyMouse'),
      translate('gallery.videoReview.historyKeyboard'),
      translate('gallery.videoReview.audioVoiceover'),
      translate('gallery.videoReview.musicTrackName'),
    ]);
    // Close before re-render.
    await act(async () => plus().click());

    // Full availability: all excluded available tracks listed in REVIEW_TRACK_ORDER (never source).
    await act(async () =>
      root.render(
        <GatingHarness
          hasWebcamAttached
          webcamAvailable
          hasAudioCodec
          hasCursorMotion
          hasAnnotationEffects
          hasText
        />
      )
    );
    await act(async () => plus().click());
    expect(menuLabels()).toEqual([
      translate('gallery.videoReview.zoomTrack'),
      translate('gallery.videoReview.annotationEffects'),
      translate('gallery.videoReview.webcam'),
      translate('gallery.videoReview.cursorMotionTrack'),
      translate('gallery.videoReview.historyMouse'),
      translate('gallery.videoReview.historyKeyboard'),
      translate('gallery.videoReview.textTrack'),
      translate('gallery.videoReview.audioOriginal'),
      translate('gallery.videoReview.audioVoiceover'),
      translate('gallery.videoReview.musicTrackName'),
    ]);

    // Selecting Webcam calls setTrackVisibility('webcam', true) without invoking webcam.toggle().
    await act(async () => item(translate('gallery.videoReview.webcam')).click());
    expect(setTrackVisibility).toHaveBeenCalledExactlyOnceWith('webcam', true);
    expect(webcamToggle).not.toHaveBeenCalled();
    expect(current).toBeDefined();

    setTrackVisibility.mockClear();
    const sequence = createSequence(
      { ...loaded.source, id: 'A', assetId: 'original', hasAudio: false },
      { clipId: 'clip', trackId: 'video', occurrenceId: 'first' }
    );
    await act(async () =>
      root.render(
        <GatingHarness
          sequence={sequence}
          hasWebcamAttached={false}
          webcamAvailable
          hasAudioCodec={false}
          hasCursorMotion={false}
          hasAnnotationEffects
          hasText={false}
        />
      )
    );
    const graphics = translate('gallery.videoReview.annotationEffects');
    const canvas = graphics + ' · ' + translate('gallery.videoReview.canvas');
    await act(async () => plus().click());
    expect(menuLabels().filter((label) => label?.startsWith(graphics))).toEqual([canvas, graphics]);
    await act(async () => item(canvas).click());
    expect(updateCanvas).toHaveBeenCalledExactlyOnceWith({ enabled: true });
    expect(setTrackVisibility).not.toHaveBeenCalled();
    await act(async () => plus().click());
    await act(async () => item(graphics).click());
    expect(setTrackVisibility).toHaveBeenCalledExactlyOnceWith('annotationEffects', true);
    expect(updateCanvas).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    await loaded.session.dispose();
    dialog.remove();
    vi.unstubAllGlobals();
  }
});

async function createTwoExcludedReview(id: string) {
  const loaded = resource(id, false);
  await loaded.session.setTrackControl('audio', { enabled: true });
  await loaded.session.setTrackControl('annotationEffects', { enabled: false });
  return loaded;
}

function holdTrackControls(loaded: LoadedReview) {
  const gates: Array<() => void> = [];
  const original = loaded.session.setTrackControl;
  vi.spyOn(loaded.session, 'setTrackControl').mockImplementation(async (...args) => {
    await new Promise<void>((resolve) => {
      gates.push(resolve);
    });
    return original(...args);
  });
  return {
    releaseNext: () => {
      const next = gates.shift();
      if (!next) throw new Error('Expected a held track control write.');
      next();
    },
    releaseAll: () => {
      while (gates.length > 0) gates.shift()?.();
    },
  };
}

it('preserves sibling trackSettings focus when a held + visibility write completes 2->1', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const root = createRoot(dialog);
  const loaded = await createTwoExcludedReview('sibling-focus-held');
  const barrier = holdTrackControls(loaded);
  const plus = () =>
    dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const settings = () =>
    dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackSettings"]')!;
  const menuItems = () =>
    Array.from(
      dialog.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.trackControlsAddMenu"] [role="menuitem"]'
      )
    );
  try {
    await act(async () => root.render(<BindingHarness loaded={loaded} onState={() => {}} />));
    expect(plus()).not.toBeNull();
    await act(async () => plus()!.click());
    expect(menuItems()).toHaveLength(2);
    await act(async () => menuItems()[0]!.click());
    expect(document.activeElement).toBe(plus());

    // Simulate Shift+Tab from + to adjacent Track Settings while the visibility write is held.
    settings().focus();
    expect(document.activeElement).toBe(settings());

    await act(async () => {
      barrier.releaseNext();
      await vi.waitFor(() =>
        expect(loaded.session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true)
      );
    });
    expect(plus()).not.toBeNull();
    expect(document.activeElement).toBe(settings());
  } finally {
    barrier.releaseAll();
    await act(async () => root.unmount());
    await loaded.session.dispose();
    dialog.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('hands off focus to trackSettings after queued + visibility writes settle in 2->1->0 order', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const root = createRoot(dialog);
  const loaded = await createTwoExcludedReview('queued-two-to-zero');
  const barrier = holdTrackControls(loaded);
  const plus = () =>
    dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const settings = () =>
    dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackSettings"]')!;
  const menuItems = () =>
    Array.from(
      dialog.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.trackControlsAddMenu"] [role="menuitem"]'
      )
    );
  try {
    await act(async () => root.render(<BindingHarness loaded={loaded} onState={() => {}} />));
    expect(plus()).not.toBeNull();
    await act(async () => plus()!.click());
    expect(menuItems()).toHaveLength(2);
    await act(async () => menuItems()[0]!.click());
    expect(document.activeElement).toBe(plus());

    // Reopen + while the first write is held and queue the second excluded track.
    await act(async () => plus()!.click());
    expect(menuItems()).toHaveLength(2);
    await act(async () => menuItems()[1]!.click());
    expect(document.activeElement).toBe(plus());

    await act(async () => {
      barrier.releaseNext();
      await vi.waitFor(() =>
        expect(loaded.session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true)
      );
    });
    expect(plus()).not.toBeNull();
    expect(document.activeElement).toBe(plus());

    await act(async () => {
      barrier.releaseNext();
      await vi.waitFor(() =>
        expect(
          loaded.session.getSnapshot().snapshot.workspace.advanced.ui.tracks.annotationEffects
        ).toBe(true)
      );
    });
    expect(plus()).toBeNull();
    expect(document.activeElement).toBe(settings());
  } finally {
    barrier.releaseAll();
    await act(async () => root.unmount());
    await loaded.session.dispose();
    dialog.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('keeps surviving excluded track keyboard reachable when held A settles while + menu is reopened', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const root = createRoot(dialog);
  const loaded = await createTwoExcludedReview('held-reopen-open-menu');
  const barrier = holdTrackControls(loaded);
  const plus = () =>
    dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const menu = () =>
    dialog.querySelector<HTMLElement>('[data-ui="gallery.videoReview.trackControlsAddMenu"]');
  const menuItems = () =>
    Array.from(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  const key = (target: HTMLElement, value: string) =>
    act(async () => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true }));
    });
  try {
    await act(async () => root.render(<BindingHarness loaded={loaded} onState={() => {}} />));
    expect(plus()).not.toBeNull();
    await key(plus()!, 'ArrowDown');
    expect(menuItems()).toHaveLength(2);
    await act(async () => menuItems()[0]!.click());
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());

    // Reopen + via keyboard while A's visibility write is held pending; focus is on A.
    await key(plus()!, 'ArrowDown');
    expect(menu()).not.toBeNull();
    expect(menuItems()).toHaveLength(2);
    expect(document.activeElement).toBe(menuItems()[0]);

    // Settle A without choosing B: surviving item B owns focus instead of old settlement focusing +.
    await act(async () => {
      barrier.releaseNext();
      await vi.waitFor(() =>
        expect(loaded.session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true)
      );
    });
    expect(menu()).not.toBeNull();
    expect(menuItems()).toHaveLength(1);
    expect(document.activeElement).toBe(menuItems()[0]);

    // Escape dismisses cleanly to + and ArrowDown reopens reliably onto B.
    await key(menuItems()[0]!, 'Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());
    await key(plus()!, 'ArrowDown');
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(menuItems()[0]);
  } finally {
    barrier.releaseAll();
    await act(async () => root.unmount());
    await loaded.session.dispose();
    dialog.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('keeps focus on body after blank outside dismissal of + menu with held 2->1 and 1->0 writes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const blank = document.createElement('div');
  document.body.append(blank);
  const root = createRoot(dialog);
  const loaded = await createTwoExcludedReview('blank-outside-dismiss-held');
  const barrier = holdTrackControls(loaded);
  const plus = () =>
    dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const menu = () =>
    dialog.querySelector<HTMLElement>('[data-ui="gallery.videoReview.trackControlsAddMenu"]');
  const menuItems = () =>
    Array.from(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  try {
    await act(async () => root.render(<BindingHarness loaded={loaded} onState={() => {}} />));
    expect(plus()).not.toBeNull();

    // 2 -> 1: activate first track, reopen +, click blank non-focusable element outside menu, then settle.
    await act(async () => plus()!.click());
    expect(menuItems()).toHaveLength(2);
    await act(async () => menuItems()[0]!.click());
    expect(document.activeElement).toBe(plus());

    await act(async () => plus()!.click());
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(menuItems()[0]);

    expect(blank.isConnected).toBe(true);
    await act(async () => {
      blank.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(document.body);

    await act(async () => {
      barrier.releaseNext();
      await vi.waitFor(() =>
        expect(loaded.session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true)
      );
    });
    expect(plus()).not.toBeNull();
    expect(document.activeElement).toBe(document.body);

    // 1 -> 0: next activation still works; reopen +, click blank element outside menu, then settle final track.
    await act(async () => plus()!.click());
    expect(menuItems()).toHaveLength(1);
    await act(async () => menuItems()[0]!.click());
    expect(document.activeElement).toBe(plus());

    await act(async () => plus()!.click());
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(menuItems()[0]);

    expect(blank.isConnected).toBe(true);
    await act(async () => {
      blank.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(document.body);

    await act(async () => {
      barrier.releaseNext();
      await vi.waitFor(() =>
        expect(
          loaded.session.getSnapshot().snapshot.workspace.advanced.ui.tracks.annotationEffects
        ).toBe(true)
      );
    });
    expect(plus()).toBeNull();
    expect(document.activeElement).toBe(document.body);
  } finally {
    barrier.releaseAll();
    blank.remove();
    await act(async () => root.unmount());
    await loaded.session.dispose();
    dialog.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('reacquires trackSettings focus on + ArrowDown reopen unless re-dismissed', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const blank = document.createElement('div');
  document.body.append(blank);
  const root = createRoot(dialog);
  const loaded = await createTwoExcludedReview('reenter-intent-held');
  const barrier = holdTrackControls(loaded);
  const plus = () =>
    dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const settings = () =>
    dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackSettings"]')!;
  const menu = () =>
    dialog.querySelector<HTMLElement>('[data-ui="gallery.videoReview.trackControlsAddMenu"]');
  const menuItems = () =>
    Array.from(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  const key = (target: HTMLElement, value: string) =>
    act(async () => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true }));
    });
  try {
    await act(async () => root.render(<BindingHarness loaded={loaded} onState={() => {}} />));
    expect(plus()).not.toBeNull();

    // 2 -> 1: dismiss outside, reopen + via ArrowDown, then dismiss outside again before settlement.
    await act(async () => plus()!.click());
    expect(menuItems()).toHaveLength(2);
    await act(async () => menuItems()[0]!.click());
    expect(document.activeElement).toBe(plus());

    expect(blank.isConnected).toBe(true);
    await act(async () => {
      blank.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      plus()?.blur();
    });
    expect(document.activeElement).toBe(document.body);

    await act(async () => plus()!.focus());
    await key(plus()!, 'ArrowDown');
    expect(menu()).not.toBeNull();
    expect(menuItems()).toHaveLength(2);
    expect(document.activeElement).toBe(menuItems()[0]);

    await act(async () => {
      blank.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(document.body);

    await act(async () => {
      barrier.releaseNext();
      await vi.waitFor(() =>
        expect(loaded.session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true)
      );
    });
    expect(plus()).not.toBeNull();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(document.body);

    // 1 -> 0: dismiss outside, reopen + via ArrowDown onto last item, then settle to Track settings.
    await act(async () => plus()!.click());
    expect(menuItems()).toHaveLength(1);
    await act(async () => menuItems()[0]!.click());
    expect(document.activeElement).toBe(plus());

    expect(blank.isConnected).toBe(true);
    await act(async () => {
      blank.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      plus()?.blur();
    });
    expect(document.activeElement).toBe(document.body);

    await act(async () => plus()!.focus());
    await key(plus()!, 'ArrowDown');
    expect(menu()).not.toBeNull();
    expect(menuItems()).toHaveLength(1);
    expect(document.activeElement).toBe(menuItems()[0]);

    await act(async () => {
      barrier.releaseNext();
      await vi.waitFor(() =>
        expect(
          loaded.session.getSnapshot().snapshot.workspace.advanced.ui.tracks.annotationEffects
        ).toBe(true)
      );
    });
    expect(plus()).toBeNull();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(settings());
  } finally {
    barrier.releaseAll();
    blank.remove();
    await act(async () => root.unmount());
    await loaded.session.dispose();
    dialog.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('hands off to trackSettings after Tab dismiss and return to closed + during held final write', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const root = createRoot(dialog);
  const loaded = resource('tab-reenter-closed-plus-held', false);
  await loaded.session.setTrackControl('audio', { enabled: true });
  const barrier = holdTrackControls(loaded);
  const plus = () =>
    dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
  const settings = () =>
    dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackSettings"]')!;
  const menu = () =>
    dialog.querySelector<HTMLElement>('[data-ui="gallery.videoReview.trackControlsAddMenu"]');
  const menuItems = () =>
    Array.from(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  try {
    await act(async () => root.render(<BindingHarness loaded={loaded} onState={() => {}} />));
    expect(plus()).not.toBeNull();

    // Hold final track re-enable (1 -> 0) and reopen + menu.
    await act(async () => plus()!.click());
    expect(menuItems()).toHaveLength(1);
    await act(async () => menuItems()[0]!.click());
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());

    await act(async () => plus()!.click());
    expect(menu()).not.toBeNull();
    expect(menuItems()).toHaveLength(1);
    expect(document.activeElement).toBe(menuItems()[0]);

    // Dismiss via Shift+Tab, model native traversal to Track settings then back to closed +.
    await act(async () => {
      menuItems()[0]!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
      );
    });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());

    await act(async () => settings().focus());
    expect(document.activeElement).toBe(settings());

    await act(async () => plus()!.focus());
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(plus());

    await act(async () => {
      barrier.releaseNext();
      await vi.waitFor(() =>
        expect(loaded.session.getSnapshot().snapshot.workspace.advanced.ui.tracks.zoom).toBe(true)
      );
    });
    expect(plus()).toBeNull();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(settings());
  } finally {
    barrier.releaseAll();
    await act(async () => root.unmount());
    await loaded.session.dispose();
    dialog.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it(
  'keeps disabled tracks hidden outside settings, re-enableable when locked,' +
    ' and preserves audio per-clip mute flags',
  async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    const dialog = document.createElement('dialog');
    dialog.open = true;
    dialog.dataset['ui'] = 'gallery.videoReview.dialog';
    document.body.append(dialog);
    const root = createRoot(dialog);
    const loaded = resource('unified-track-model', true);
    await loaded.session.setTrackControl('audio', { enabled: true });
    await loaded.session.setTrackControl('zoom', { locked: true });
    let current: ReturnType<typeof useReviewEditorState> | undefined;
    const settings = () =>
      dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackSettings"]')!;
    const plus = () =>
      dialog.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.trackControlsAdd"]');
    try {
      await act(async () =>
        root.render(
          <BindingHarness
            loaded={loaded}
            onState={(state) => {
              current = state;
            }}
          />
        )
      );
      await act(async () => {
        current!.audio.addImported(
          {
            id: 'v-muted',
            assetId: 'asset:1',
            timelineStart: 0,
            sourceOffset: 0,
            duration: 1,
            volume: 1,
            muted: true,
            fadeIn: 0,
            fadeOut: 0,
          },
          'voiceover'
        );
        current!.audio.addImported(
          {
            id: 'v-open',
            assetId: 'asset:2',
            timelineStart: 2,
            sourceOffset: 0,
            duration: 1,
            volume: 1,
            muted: false,
            fadeIn: 0,
            fadeOut: 0,
          },
          'voiceover'
        );
        await current!.flushAdvanced();
      });
      expect(dialog.querySelector('[data-review-track="zoom"]')).not.toBeNull();

      // Enter settings, disable locked zoom track, exit settings: row is hidden and listed in +.
      await act(async () => settings().click());
      const zoomSwitch = () =>
        dialog.querySelector<HTMLButtonElement>(
          '[data-review-header-track="zoom"] [role="switch"]'
        )!;
      expect(zoomSwitch().disabled).toBe(false);
      await act(async () => {
        zoomSwitch().click();
        await current!.flushAdvanced();
      });
      expect(current!.advanced.ui.tracks.zoom).toBe(false);
      await act(async () => settings().click());
      expect(dialog.querySelector('[data-review-track="zoom"]')).toBeNull();
      expect(plus()).not.toBeNull();

      // Voiceover lane mute toggles lane output without mutating per-clip muted flags or ui.tracks.voiceover.
      const voiceMute = dialog.querySelector<HTMLButtonElement>(
        '[data-review-header-track="voiceover"] [data-track-controls] button'
      )!;
      expect(voiceMute.getAttribute('aria-pressed')).toBe('true');
      await act(async () => {
        voiceMute.click();
        await current!.flushAdvanced();
      });
      expect(voiceMute.getAttribute('aria-pressed')).toBe('false');
      expect(current!.advanced.ui.tracks.voiceover).toBe(true);
      expect(current!.advanced.audio.voiceover.map((clip) => clip.muted)).toEqual([true, false]);
    } finally {
      await act(async () => root.unmount());
      await loaded.session.dispose();
      dialog.remove();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  }
);

it('forwards selectedAnnotationId and the stable hoveredAnnotation store to ReviewTimeline', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const root = createRoot(dialog);
  const loaded = resource('task-marker-state');
  let current: ReturnType<typeof useReviewEditorState> | undefined;
  try {
    await act(async () =>
      root.render(
        <BindingHarness
          loaded={loaded}
          onState={(state) => {
            current = state;
          }}
        />
      )
    );
    const initialHovered = timelineMockState.lastProps?.hoveredAnnotation;
    expect(timelineMockState.lastProps?.selectedAnnotationId).toBeNull();
    expect(initialHovered).toBe(current!.hoveredAnnotation);

    const note = { id: 'note-1', text: 'Check frame', anchor: { kind: 'point' as const, time: 1 } };
    await act(async () => {
      current!.setSelected(note);
    });
    expect(timelineMockState.lastProps?.selectedAnnotationId).toBe('note-1');
    expect(timelineMockState.lastProps?.hoveredAnnotation).toBe(initialHovered);
    expect(timelineMockState.lastProps?.noteRangeSelection).toBeUndefined();

    await act(async () =>
      root.render(
        <BindingHarness
          loaded={loaded}
          noteRangeSelection
          onState={(state) => {
            current = state;
          }}
        />
      )
    );
    expect(timelineMockState.lastProps?.noteRangeSelection).toBe(true);
  } finally {
    await act(async () => root.unmount());
    await loaded.session.dispose();
    dialog.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('routes the mounted Graphics eye through canonical output visibility on a locked legacy fixture', async () => {
  const { createReviewRectangle } =
    await import('../../features/video/review/annotation-effects/shape');
  const { usesPreviousGraphicsSwitch } =
    await import('../../features/video/review/advanced/track-controls');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const dialog = document.createElement('dialog');
  dialog.open = true;
  dialog.dataset['ui'] = 'gallery.videoReview.dialog';
  document.body.append(dialog);
  const root = createRoot(dialog);
  const legacy = createQuickEditAdvancedState();
  legacy.ui.mode = 'advanced';
  legacy.ui.tracks = { ...legacy.ui.tracks, zoom: true, annotationEffects: true };
  legacy.ui.lockedTracks = { annotationEffects: true };
  delete legacy.ui.independentGraphics;
  legacy.zoom.enabled = false;
  legacy.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [createReviewRectangle(0, 3, 0, true)],
  };
  const snapshot: VideoWorkspaceSnapshot = {
    workspace: {
      aggregateId: 'recording:legacy-graphics-eye',
      sourceAssetId: 'legacy-graphics-eye',
      formatVersion: 1,
      source: { duration: 4, width: 640, height: 360, mimeType: 'video/webm', size: 5 },
      revision: 1,
      cursor: 0,
      history: [],
      advanced: legacy,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  };
  const read = vi.fn(async () => structuredClone(snapshot));
  const session = createVideoReviewSession(snapshot, {
    readVideoWorkspace: read,
    moveVideoWorkspaceHistory: read,
    saveVideoWorkspaceAdvanced: read,
    saveVideoWorkspaceDraft: read,
    commitVideoWorkspace: read,
    saveVideoWorkspaceSnapshot: read,
  });
  session.setAutosaveEnabled(false);
  const loaded: LoadedReview = {
    source: snapshot.workspace.source,
    snapshot,
    session,
    file: new File(['video'], 'video.webm'),
    filename: 'video.webm',
    url: 'blob:legacy-graphics-eye',
    telemetry: null,
  };
  let current: ReturnType<typeof useReviewEditorState> | undefined;
  const graphicsEye = () =>
    dialog.querySelector<HTMLButtonElement>(
      '[data-review-header-track="annotationEffects"] [data-track-controls] button'
    )!;
  try {
    await act(async () =>
      root.render(
        <BindingHarness
          loaded={loaded}
          onState={(state) => {
            current = state;
          }}
        />
      )
    );

    // Before explicit user switch, legacy compatibility follows View (off).
    expect(usesPreviousGraphicsSwitch(current!.advanced)).toBe(true);
    expect(current!.features.annotationEffectsApplied).toBe(false);
    expect(current!.features.annotationEffects).toBeUndefined();
    expect(graphicsEye().getAttribute('aria-pressed')).toBe('true');

    // Explicit Graphics eye off on a locked row establishes independentGraphics.
    await act(async () => {
      graphicsEye().click();
      await current!.flushAdvanced();
    });
    expect(graphicsEye().getAttribute('aria-pressed')).toBe('false');
    expect(current!.advanced.annotationEffects?.enabled).toBe(false);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.independentGraphics).toBe(true);
    expect(usesPreviousGraphicsSwitch(current!.advanced)).toBe(false);

    // Turning View on thereafter does not reactivate moved graphics.
    await act(async () => {
      await session.setTrackControl('zoom', { outputVisible: true });
    });
    expect(current!.features.zoomApplied).toBe(true);
    expect(current!.features.annotationEffectsApplied).toBe(false);
    expect(current!.features.annotationEffects).toBeUndefined();

    // Explicit Graphics eye on keeps moved graphics active even when View is turned off.
    await act(async () => {
      graphicsEye().click();
      await current!.flushAdvanced();
    });
    expect(graphicsEye().getAttribute('aria-pressed')).toBe('true');
    expect(current!.advanced.annotationEffects?.enabled).toBe(true);
    expect(current!.features.annotationEffectsApplied).toBe(true);
    expect(current!.features.annotationEffects?.shapeClips).toHaveLength(1);

    await act(async () => {
      await session.setTrackControl('zoom', { outputVisible: false });
    });
    expect(current!.features.zoomApplied).toBe(false);
    expect(current!.features.annotationEffectsApplied).toBe(true);
    expect(current!.features.annotationEffects?.shapeClips).toHaveLength(1);

    // Undo reverts the canonical Graphics output command while keeping independentGraphics.
    await act(async () => {
      await session.history('undo');
      await session.history('undo');
    });
    expect(current!.advanced.annotationEffects?.enabled).toBe(false);
    expect(session.getSnapshot().snapshot.workspace.advanced.ui.independentGraphics).toBe(true);
  } finally {
    await act(async () => root.unmount());
    await session.dispose();
    dialog.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('forwards shared preview callbacks and preserves explicit undefined under exactOptionalPropertyTypes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const loaded = resource('preview-callbacks');
  try {
    await act(async () =>
      root.render(
        <BindingHarness
          loaded={loaded}
          previewCallbacks={{
            onHoverIntent: undefined,
            onHoverTime: undefined,
            onResizePreviewTime: undefined,
            onResizePreviewRelease: undefined,
            onKeyDropBegin: undefined,
          }}
          onState={() => {}}
        />
      )
    );
    expect(timelineMockState.lastProps?.onHoverIntent).toBeUndefined();
    expect(timelineMockState.lastProps?.onHoverTime).toBeUndefined();
    expect(timelineMockState.lastProps?.onResizePreviewTime).toBeUndefined();
    expect(timelineMockState.lastProps?.onResizePreviewRelease).toBeUndefined();
    expect(timelineMockState.lastProps?.onKeyDropBegin).toBeUndefined();

    const order: string[] = [];
    const draft: ReviewKeyDragDraft = (advanced) => advanced;
    const handle: ReviewKeyDropHandle = {
      accept: vi.fn((resultTime: number) => order.push(`accept:${resultTime}`)),
      reject: vi.fn(() => order.push('reject')),
    };
    const callbacks: ReviewTimelinePreviewCallbacks = {
      onHoverIntent: vi.fn((starting) => order.push(`intent:${starting}`)),
      onHoverTime: vi.fn((time, resultTime) => order.push(`hover:${time}:${resultTime}`)),
      onResizePreviewTime: vi.fn((time, resultTime, nextDraft) =>
        order.push(`resize:${time}:${resultTime}:${nextDraft === draft}`)
      ),
      onResizePreviewRelease: vi.fn((time, resultTime) =>
        order.push(`release:${time}:${resultTime}`)
      ),
      onKeyDropBegin: vi.fn(() => {
        order.push('keyDropBegin');
        return handle;
      }),
    };

    await act(async () =>
      root.render(
        <BindingHarness loaded={loaded} previewCallbacks={callbacks} onState={() => {}} />
      )
    );
    expect(timelineMockState.lastProps?.onHoverIntent).toBe(callbacks.onHoverIntent);
    expect(timelineMockState.lastProps?.onHoverTime).toBe(callbacks.onHoverTime);
    expect(timelineMockState.lastProps?.onResizePreviewTime).toBe(callbacks.onResizePreviewTime);
    expect(timelineMockState.lastProps?.onResizePreviewRelease).toBe(
      callbacks.onResizePreviewRelease
    );
    expect(timelineMockState.lastProps?.onKeyDropBegin).toBe(callbacks.onKeyDropBegin);

    timelineMockState.lastProps?.onHoverIntent?.(true);
    timelineMockState.lastProps?.onHoverTime?.(1.25, 1.5);
    timelineMockState.lastProps?.onResizePreviewTime?.(2, 2.25, draft);
    const dropHandle = timelineMockState.lastProps?.onKeyDropBegin?.();
    dropHandle?.accept(2.25);
    timelineMockState.lastProps?.onResizePreviewRelease?.(2, 2.25);
    timelineMockState.lastProps?.onHoverIntent?.(false);

    expect(order).toEqual([
      'intent:true',
      'hover:1.25:1.5',
      'resize:2:2.25:true',
      'keyDropBegin',
      'accept:2.25',
      'release:2:2.25',
      'intent:false',
    ]);
  } finally {
    await act(async () => root.unmount());
    await loaded.session.dispose();
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
