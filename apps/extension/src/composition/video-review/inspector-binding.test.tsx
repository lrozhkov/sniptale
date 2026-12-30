// @vitest-environment jsdom

import { createGraphicSelection } from './annotation-effects-editor';
import type { GraphicLayoutSelection } from './graphic-selection';
import { useZoomPreviewSource } from './use-zoom-preview-source';
import { createReviewTransportController } from './transport';
import type { ReviewTextDocumentPanel } from './text-panel';
import type { ReviewTextFragment } from '../../features/video/review/text-types';
import {
  act,
  Suspense,
  useState,
  useMemo,
  useEffect,
  type ComponentProps,
  type ReactNode,
} from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import {
  createReviewPrivacy,
  createReviewRectangle,
} from '../../features/video/review/annotation-effects/shape';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import type { ReviewActionHistory } from './action-history';
import {
  REVIEW_ACTION_AUDIO_DEFAULT,
  type ReviewActionAudioTarget,
} from '../../features/video/review/advanced/action-audio';
import type { ReviewSourceSpeechBinding } from './speech-panel';
import {
  createReviewInspectorEditCommands,
  type ReviewSelectedProperties,
} from './selected-properties';
import {
  ReviewInspectorBinding as InspectorSurface,
  ReviewDeferredSelection,
  backupReview,
} from './inspector-binding';
import type { CursorFocusPath } from '../../features/video/project/cursor-focus-path/types';
import { translate } from '../../platform/i18n';

const historyProbe = vi.hoisted(() => ({ receive: vi.fn() }));
const textProbe = vi.hoisted(() => ({ enabled: false, receive: vi.fn() }));
vi.mock('./text-panel', () => ({
  ReviewTextDocumentPanel: (props: ComponentProps<typeof ReviewTextDocumentPanel>) => {
    textProbe.receive(props);
    return null;
  },
}));
const sceneProbe = vi.hoisted(() => ({ enabled: false, captionsLocked: false }));
const backupExport = vi.hoisted(() => vi.fn());
const prepareLibraryBackup = vi.hoisted(() => vi.fn(async () => false));
vi.mock('../../workflows/sync-transfer/retained-library', () => ({ prepareLibraryBackup }));
vi.mock('../../workflows/media-hub-backup', async (original) => ({
  ...(await original<typeof import('../../workflows/media-hub-backup')>()),
  exportMediaHubBackup: backupExport,
}));
vi.mock('./advanced-panels', () => ({
  ReviewSceneProperties: (props: { cursorPath: ReactNode; captionsLocked?: boolean }) => {
    sceneProbe.captionsLocked = props.captionsLocked ?? false;
    return <div>{props.cursorPath}</div>;
  },
  ReviewAdvancedPanels: () => null,
}));
vi.mock('./inspector', () => ({
  ReviewInspector: (props: {
    onBack(): void;
    onClose(): void;
    onProject?(): void;
    message: string | null;
    scene: ReactNode;
    speech: ReactNode;
    actionHistory: ReactNode;
    children: ReactNode;
    textDocument: ReactNode;
  }) => (
    <div>
      <button onClick={props.onBack}>Back</button>
      <button onClick={props.onClose}>Close</button>
      <button onClick={props.onProject}>Inspector back</button>
      <p role="status">{props.message}</p>
      {sceneProbe.enabled ? props.scene : null}
      {props.speech}
      {props.actionHistory}
      {textProbe.enabled ? props.textDocument : null}
      {props.children}
    </div>
  ),
}));
vi.mock('./action-history', async () => {
  const { memo } = await import('react');
  return {
    ReviewActionHistory: memo((props: ComponentProps<typeof ReviewActionHistory>) => {
      historyProbe.receive(props);
      return (
        <button
          disabled={props.busy || !props.markers.length}
          onClick={() => props.onSelect(props.markers[0]!)}
        >
          Choose recorded event
        </button>
      );
    }),
  };
});
vi.mock('./speech-panel', () => ({
  ReviewSourceSpeechBinding: (props: ComponentProps<typeof ReviewSourceSpeechBinding>) => (
    <>
      <button onClick={() => void props.flush()}>Flush source buffers</button>
      <button
        onClick={() =>
          (() => {
            props.media.pause();
            props.media.seek(3, false);
          })()
        }
      >
        Seek source phrase
      </button>
    </>
  ),
}));
const headerProbe = vi.hoisted(() => vi.fn());
const selectedProbe = vi.hoisted(() => vi.fn());
const retainedProbe = vi.hoisted(() => ({ enabled: false, mounted: vi.fn(), disposed: vi.fn() }));
function RetainedSelectedResources(props: ComponentProps<typeof ReviewSelectedProperties>) {
  useZoomPreviewSource(props.resource.file);
  useEffect(() => {
    retainedProbe.mounted();
    return () => retainedProbe.disposed();
  }, []);
  const id = 'id' in props.selection ? props.selection.id : props.selection.kind;
  return (
    <>
      <input aria-label="Current selected item" value={id} readOnly />
      <button onClick={() => props.zoom.change(id, { start: 1 })}>Change current item</button>
    </>
  );
}

vi.mock('./selected-properties', () => ({
  createReviewInspectorEditCommands: (read: () => FixtureState['editing']) => ({
    canApply: (...args: Parameters<FixtureState['editing']['canApply']>) =>
      read().canApply(...args),
    apply: (
      ...args: Parameters<ReturnType<typeof import('./use-edits').useReviewEdits>['apply']>
    ) => read().apply(...args),
  }),
  reviewSelectionLabel: (props: { annotation?: unknown }) => {
    headerProbe(props.annotation);
    return 'Voiceover';
  },
  reviewSelectionIcon: () => undefined,
  ReviewSelectedProperties: (props: ComponentProps<typeof ReviewSelectedProperties>) => {
    selectedProbe(props);
    return (
      <>
        {retainedProbe.enabled ? <RetainedSelectedResources {...props} /> : null}
        <button onClick={() => void props.flushAdvanced?.()}>Flush clip buffers</button>
        <button onClick={() => props.onSelectText?.('related')}>Open related text</button>
        <button onClick={() => props.onSelectText?.('missing')}>Open missing text</button>
        <button onClick={() => props.onPreviewFrame?.(2)}>Preview source frame</button>
        <button onClick={() => props.onPreviewResultFrame?.(3.5)}>Preview result frame</button>
        <button
          onClick={() =>
            props.onFocus(createQuickEditZoomRegion({ id: 'history-focus', at: 1, duration: 2 }))
          }
        >
          Focus recorded interval
        </button>
      </>
    );
  },
  ReviewSelectedTextProperties: () => null,
}));

type FixtureState = ReturnType<typeof import('./use-editor-state').useReviewEditorState>;
type FixtureProps = Omit<
  ComponentProps<typeof InspectorSurface>,
  'model' | 'editors' | 'commands' | 'media' | 'output' | 'exportActions'
> & { state: FixtureState };

/** Existing behavioral fixtures keep their domain setup while exercising the declared surface boundary. */
function ReviewInspectorBinding(props: FixtureProps) {
  const state = props.state;
  const resource = useMemo(
    () => ({ ...props.resource, session: state.session }),
    [props.resource, state.session]
  );
  return (
    <InspectorSurface
      {...props}
      resource={resource}
      model={{
        document: state.snapshot.document,
        workspace: {
          project: state.snapshot.snapshot.workspace.project,
          aggregateId: state.snapshot.snapshot.workspace.aggregateId,
          sourceAssetId: state.snapshot.snapshot.workspace.sourceAssetId,
          effectSnapshots: state.snapshot.snapshot.workspace.effectSnapshots,
        },
        advanced: state.advanced,
        scene: {
          zoomRegions: state.features?.zoomRegions,
          canvas: state.features?.canvas,
          background: state.features?.background,
          windowHeader: state.features?.windowHeader,
        },
        activeSelection: state.activeSelection,
        selection: state.selection,
        playbackRange: state.playbackRange,
        selected: state.selected,
        busy: state.busy,
        playing: state.playing,
        cursorFocusPath: state.cursorFocusPath,
        cursorFocusKeys: state.cursorFocusKeys,
        projected: state.projected,
        segments: state.timeline.timeMap.getSegments(),
        resultDuration: state.timeline.resultDuration,
      }}
      editors={{
        annotationEffects: state.annotationEffects ?? {
          pending: false,
          gestureId: null,
          flush: async () => undefined,
        },
        cursorMotion: state.cursorMotion,
        text: state.text,
        zoom: state.zoom,
        webcam: state.webcam,
        watermark: state.watermark,
        presentation: state.presentation,
        backgroundImport: state.backgroundImport,
        interactionEditor: state.interactionEditor,
        composer: state.composer,
        editing: {
          selected: state.editing.selected,
          commands: createReviewInspectorEditCommands(() => state.editing),
        },
      }}
      commands={{
        activation: state.commands ?? {
          capture: () => ({}) as import('./command-context').ReviewCommandContext,
          admit: (context, action) =>
            state.beforeAction(() => {
              state.video.current?.pause();
              action(context);
            }),
          isCurrent: () => true,
        },
        setCursorFocusPath: state.setCursorFocusPath,
        setTrackVisibility: state.setTrackVisibility,
        setKeyAnimations: state.setKeyAnimations,
        setActionAudio: state.setActionAudio,
        setClickAnimations: state.setClickAnimations,
        setBackground: state.setBackground,
        previewBackground: state.previewBackground,
        setCanvas: state.setCanvas,
        setCaptions: state.setCaptions,
        setWindowHeader: state.setWindowHeader,
        setSourceFilters: state.setSourceFilters,
        setCameraFollowDefaults: state.setCameraFollowDefaults,
        setCursorAppearance: state.setCursorAppearance,
        beforeAction: state.beforeAction,
        run: state.run,
        runComposer: state.runComposer,
        canStart: state.canStart,
        performAction: state.performAction,
        setActiveSelection: (selection) => state.setActiveSelection(selection),
        selectCursorFocusKey: state.selectCursorFocusKey,
        setMode: state.setMode,
        setHovered: state.setHovered,
        setBusy: state.setBusy,
        setMessage: state.setMessage,
        selectComment: state.selectComment,
        add: state.add,
        leaveNewNote: state.leaveNewNote,
        drainAdvanced: state.drainAdvanced,
        flushAdvanced: state.flushAdvanced,
        registerSpeechFlush: state.registerSpeechFlush,
        setVoiceoverSilent: state.setVoiceoverSilent,
        actionSoundPreview: state.actionSoundPreview,
      }}
      media={{
        pause: state.pause ?? (() => state.video.current?.pause()),
        seek: state.seek,
        seekResult: state.seekResult ?? vi.fn(),
        play: state.play,
        readPosition: () => ({
          sourceTime: state.time,
          resultTime: state.timeline.sceneOutputTime,
          seekRevision: state.seekRevision,
        }),
        readVideo: () => state.video.current,
        toSourceTime: state.timeline.timeMap.timelineToSource,
      }}
      output={state.editing.exporter}
      exportActions={null}
    />
  );
}

async function checkCaptionLockAdmission(
  root: ReturnType<typeof createRoot>,
  sceneProps: ComponentProps<typeof ReviewInspectorBinding>
) {
  expect(sceneProbe.captionsLocked).toBe(false);
  await act(async () =>
    root.render(
      <ReviewInspectorBinding
        {...sceneProps}
        state={{
          ...sceneProps.state,
          advanced: {
            ...sceneProps.state.advanced,
            ui: { ...sceneProps.state.advanced.ui, lockedTracks: { text: true } },
          },
        }}
      />
    )
  );
  expect(sceneProbe.captionsLocked).toBe(false);
  await act(async () => root.render(<ReviewInspectorBinding {...sceneProps} />));
  expect(sceneProbe.captionsLocked).toBe(false);
}

function inspectorFixture(
  advanced: ReturnType<typeof createQuickEditAdvancedState>,
  order: string[],
  pause: () => void,
  seek: (time: number, playing: boolean) => void,
  select: ComponentProps<typeof ReviewInspectorBinding>['state']['setActiveSelection'],
  beforeAction: (action: () => void) => void
): ComponentProps<typeof ReviewInspectorBinding> {
  const snapshot = {
    snapshot: { workspace: { advanced, sourceAssetId: 'source' } },
    document: {
      annotations: [],
      edits: [],
      advancedContent: reviewAdvancedContentBaseline(advanced),
    },
  };
  return {
    resource: { filename: 'video', file: new Blob(), source: {}, session: {} },
    state: {
      message: 'Backup refused',
      actionSoundPreview: { audition: vi.fn(), stopAudition: vi.fn() },
      advanced,
      webcam: { camera: undefined, pending: false, resourceAttempt: 0 },
      activeSelection: { kind: 'audio', id: 'clip', lane: 'voiceover' },
      selection: { kind: 'none' },
      projected: {
        markers: [{ ref: { kind: 'action', id: 'recorded' }, type: 'CLICK', start: 1, end: 1.2 }],
      },
      snapshot,
      session: { getSnapshot: () => snapshot },
      text: {
        document: { fragments: [{ id: 'related' }] },
        sourceInterval: () => ({ start: 9, end: 10 }),
      },
      timeline: {
        sceneOutputTime: 0,
        timeMap: { getSegments: () => [], timelineToSource: (time: number) => time * 2 },
      },
      composer: {
        flush: async () => {
          order.push('notes');
        },
      },
      flushAdvanced: async () => {
        order.push('advanced');
      },
      video: { current: { pause } },
      seek,
      setActiveSelection: select,
      beforeAction,
      editing: { exporter: { phase: 'idle', index: null } },
      zoom: { addRegion: vi.fn(() => 'focus'), setSelection: vi.fn() },
      canStart: () => true,
      setMode: vi.fn(),
      setTrackVisibility: vi.fn(),
      features: {},
    },
    audio: { assets: new Map() },
    navigation: { setSection: vi.fn() },
  } as unknown as ComponentProps<typeof ReviewInspectorBinding>;
}

it('passes the selected rectangle or privacy mode to the inspector heading across mode switches', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const props = inspectorFixture(advanced, [], vi.fn(), vi.fn(), vi.fn(), vi.fn());
  const plain = createReviewRectangle(0, 3, 0);
  const area = createReviewPrivacy(0, 3, 1, 'blur');
  try {
    for (const kind of ['blur', 'cover', 'rectangle'] as const) {
      const current =
        kind === 'rectangle' ? plain : { ...area, privacy: { ...area.privacy!, mode: kind } };
      const lane = {
        enabled: true,
        instances: [],
        shapeClips: [plain, ...(current === plain ? [] : [current])],
      };
      const state: FixtureState = {
        ...props.state,
        activeSelection: { kind: 'annotation-effect', id: current.id },
        annotationEffects: { ...props.state.annotationEffects, lane },
      };
      await act(async () =>
        root.render(
          <ReviewInspectorBinding
            {...props}
            state={state}
            resource={{
              ...props.resource,
              source: { ...props.resource.source, width: 640, height: 360, duration: 4 },
            }}
          />
        )
      );
      expect(headerProbe).toHaveBeenLastCalledWith(
        expect.objectContaining({ shapeKind: kind, isLive: false, isTextClip: false })
      );
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('routes grouping and alignment across source-bound privacy area selections', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const props = inspectorFixture(advanced, [], vi.fn(), vi.fn(), vi.fn(), vi.fn());
  const cover = createReviewPrivacy(0, 3, 0, 'cover');
  const blur = createReviewPrivacy(0, 3, 1, 'blur');
  const lane = { enabled: true, instances: [], shapeClips: [cover, blur] };
  const layout = createGraphicSelection<GraphicLayoutSelection>();
  const run = vi.fn();
  const release = layout.show({
    ids: [cover.id, blur.id],
    units: 2,
    visible: 2,
    canOrder: false,
    canGroup: true,
    group: undefined,
    inside: undefined,
    pose: undefined,
    change: vi.fn(),
    run,
  });
  const state: FixtureState = {
    ...props.state,
    activeSelection: { kind: 'annotation-effect', id: cover.id },
    annotationEffects: {
      ...props.state.annotationEffects,
      lane,
      layout,
      geometry: { read: () => null, subscribe: () => () => {} },
    },
  };
  try {
    await act(async () =>
      root.render(
        <ReviewInspectorBinding
          {...props}
          state={state}
          resource={{
            ...props.resource,
            source: { ...props.resource.source, width: 640, height: 360, duration: 4 },
          }}
        />
      )
    );
    const panel = host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.graphicLayoutInspector"]'
    )!;
    expect(panel).not.toBeNull();
    const group = (repeat: boolean) =>
      panel.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          code: 'KeyG',
          key: 'g',
          repeat,
        })
      );
    group(false);
    group(true);
    expect(run).toHaveBeenCalledExactlyOnceWith('group');
    const placement = panel.querySelector('[data-section="placement"]')!;
    const alignment = placement.querySelector('[data-ui="gallery.videoReview.graphicLayout"]')!;
    const align = (label: string) =>
      alignment.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    expect(alignment.closest('details')?.open).toBe(true);
    expect(placement.querySelector('[role="status"]')?.textContent).toBe(
      translate('gallery.videoReview.graphicSeparatePlanes')
    );
    expect(align(translate('gallery.videoReview.graphicDistributeX'))).toBeNull();
    const left = align(translate('gallery.videoReview.graphicAlignLeft'));
    act(() => left.click());
    expect(run).toHaveBeenLastCalledWith('left', false);
    act(() => align(translate('gallery.videoReview.graphicLayoutFrame')).click());
    act(() => left.click());
    expect(run).toHaveBeenLastCalledWith('left', true);
    for (const action of ['duplicate', 'delete']) {
      const button = panel.querySelector<HTMLButtonElement>(`[data-selection-action="${action}"]`)!;
      act(() => button.click());
      expect(run).toHaveBeenLastCalledWith(action);
    }
    const pair = layout.read()!;
    await act(async () => release());
    expect(panel.isConnected).toBe(false);
    await act(async () => {
      layout.show({ ...pair, ids: [cover.id], units: 1, visible: 1, canGroup: false });
    });
    const placementTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
      (tab) =>
        (tab.getAttribute('aria-label') ?? tab.textContent) ===
        translate('gallery.videoReview.annotationPlacement')
    );
    expect(placementTab).toBeDefined();
    act(() => placementTab!.click());
    const target = translate('gallery.videoReview.graphicLayoutTarget');
    expect(host.querySelector(`[aria-label="${target}"]`)).toBeNull();
    const right = translate('gallery.videoReview.graphicAlignRight');
    act(() => host.querySelector<HTMLButtonElement>(`button[aria-label="${right}"]`)!.click());
    expect(run).toHaveBeenLastCalledWith('right', true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('reuses recorded action projections until the markers or track change', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const props = inspectorFixture(
    createQuickEditAdvancedState(),
    [],
    vi.fn(),
    vi.fn(),
    vi.fn(),
    vi.fn()
  );
  const markers: FixtureState['projected']['markers'] = [
    { ref: { kind: 'action', id: 'mouse' }, eventType: 'CLICK', start: 1, end: 1.2 },
    { ref: { kind: 'action', id: 'key' }, eventType: 'KEY', start: 2, end: 2.2 },
  ];
  const filter = vi.spyOn(markers, 'filter');
  const state = { ...props.state, projected: { ...props.state.projected, markers } };
  const render = (track: 'mouse' | 'keyboard', time: number, source: typeof state = state) =>
    act(async () =>
      root.render(
        <ReviewInspectorBinding {...props} inspectorTrack={track} state={{ ...source, time }} />
      )
    );
  const receivedMarkers = () => historyProbe.receive.mock.lastCall?.[0].markers;
  try {
    await render('mouse', 1);
    expect(receivedMarkers()).toEqual([markers[0]]);
    const initialRenders = historyProbe.receive.mock.calls.length;
    filter.mockClear();
    await render('mouse', 2);
    await render('mouse', 3);
    expect(filter).not.toHaveBeenCalled();
    expect(historyProbe.receive).toHaveBeenCalledTimes(initialRenders);

    await render('keyboard', 3);
    expect(receivedMarkers()).toEqual([markers[1]]);
    await render('keyboard', 4, {
      ...state,
      projected: { ...state.projected, markers: [markers[0]!] },
    });
    expect(receivedMarkers()).toEqual([]);
  } finally {
    filter.mockRestore();
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('joins every editor buffer for either recognition source and guards related-text navigation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const order: string[] = [];
  const pause = vi.fn();
  const seek = vi.fn();
  const seekResult = vi.fn();
  const select = vi.fn();
  let allowed = false;
  const advanced = createQuickEditAdvancedState();
  const baseProps = inspectorFixture(advanced, order, pause, seek, select, (action) => {
    if (allowed) action();
  });
  const props = {
    ...baseProps,
    state: { ...baseProps.state, seekResult },
  };
  const click = (label: string) =>
    act(async () => {
      const button = Array.from(host.querySelectorAll('button')).find(
        (node) => node.textContent === label
      );
      if (!button) throw new Error('Missing fixture action');
      button.click();
    });
  try {
    await act(async () => root.render(<ReviewInspectorBinding {...props} />));
    expect(host.querySelector('[role="status"]')?.textContent).not.toContain('Backup refused');
    await checkHistoryPlaybackIsolation(root, props, host);
    await act(async () => root.render(<ReviewInspectorBinding {...props} />));
    await click('Flush source buffers');
    await click('Flush clip buffers');
    expect(order).toEqual(['notes', 'advanced', 'notes', 'advanced']);
    const { workspace } =
      await import('../persistence/review-workspaces/backup-restore.test-support');
    const expectedReview = { workspace, draft: null };
    const save = vi.fn(async () => {
      order.push('save');
      return expectedReview;
    });
    const failure = vi.fn();
    const backupProps = {
      ...props,
      state: {
        ...props.state,
        setMessage: vi.fn(),
        composer: { ...props.state.composer, endCheckpointEditAfterFlush: () => true },
        session: {
          ...props.state.session,
          saveBuffered: save,
          getCheckpointExitReceipt: () => null,
          getSnapshot: () => ({ ...props.state.snapshot, pending: 0, snapshot: expectedReview }),
        },
        run: async (action: () => Promise<unknown>) => {
          try {
            await action();
          } catch {
            failure();
          }
        },
      },
    };
    await act(async () => root.render(<ReviewInspectorBinding {...backupProps} />));
    let finishPreparation!: (prepared: boolean) => void;
    let enterPreparation!: () => void;
    const preparing = new Promise<void>((resolve) => {
      enterPreparation = resolve;
    });
    prepareLibraryBackup.mockImplementationOnce(() => {
      order.push('batch');
      enterPreparation();
      return new Promise<boolean>((resolve) => {
        finishPreparation = resolve;
      });
    });
    backupExport.mockImplementationOnce(async () => {
      order.push('export');
    });
    const pendingBackup = backupProps.state.run(() => backupReview(backupProps.state));
    await act(async () => {
      await preparing;
      expect(backupExport).not.toHaveBeenCalled();
      finishPreparation(true);
      await pendingBackup;
    });
    expect(order.slice(-5)).toEqual(['notes', 'advanced', 'save', 'batch', 'export']);
    expect(prepareLibraryBackup).toHaveBeenCalledOnce();
    expect(backupExport).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'selected',
        selected: {
          mediaAssetIds: [workspace.aggregateId],
          scenarioProjectIds: [],
          videoProjectIds: [],
        },
      }),
      { expectedReview, requireSelected: true, requirePreparedNative: true }
    );
    save.mockRejectedValueOnce(new Error('Save refused'));
    await act(async () => backupProps.state.run(() => backupReview(backupProps.state)));
    expect(failure).toHaveBeenCalledOnce();
    expect(backupExport).toHaveBeenCalledOnce();
    await act(async () => backupProps.state.run(() => backupReview(backupProps.state)));
    expect(backupExport).toHaveBeenCalledTimes(2);
    const download = vi.fn().mockRejectedValueOnce(Error('closed'));
    await act(async () => backupReview(backupProps.state, download));
    expect(backupProps.state.setMessage).toHaveBeenCalledWith(expect.any(String), 'error');
    expect(download).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'selected' }),
      workspace.revision
    );
    expect(backupExport).toHaveBeenCalledTimes(2);
    pause.mockClear();

    await act(async () => root.render(<ReviewInspectorBinding {...props} />));

    await click('Open related text');
    expect(select).not.toHaveBeenCalled();
    allowed = true;
    await click('Open missing text');
    expect(select).not.toHaveBeenCalled();
    await click('Open related text');
    expect(pause).toHaveBeenCalledOnce();
    expect(seek).not.toHaveBeenCalled();
    expect(select).toHaveBeenCalledWith({ kind: 'text', id: 'related' });
    await click('Seek source phrase');
    expect(seek).toHaveBeenLastCalledWith(3, false);
    await click('Preview source frame');
    expect(seek).toHaveBeenLastCalledWith(2, false);
    await click('Focus recorded interval');
    expect(props.state.zoom.setSelection).toHaveBeenCalledWith('focus');
    expect(props.state.setTrackVisibility).toHaveBeenCalledWith('zoom', true);
    expect(props.state.setMode).toHaveBeenCalledWith('advanced');
    expect(seekResult).toHaveBeenLastCalledWith(2);
    expect(seek).toHaveBeenLastCalledWith(2, false);
    allowed = false;
    const selections = select.mock.calls.length;
    await click('Choose recorded event');
    expect(select).toHaveBeenCalledTimes(selections);
    allowed = true;
    await click('Choose recorded event');
    expect(select).toHaveBeenLastCalledWith({
      kind: 'telemetry',
      ref: { kind: 'action', id: 'recorded' },
    });
    expect(props.navigation.setSection).toHaveBeenCalledWith('selected');
    expect(seekResult).toHaveBeenLastCalledWith(2);

    const path: CursorFocusPath = {
      version: 1,
      smoothing: 0.5,
      sensitivity: 0.5,
      mode: 'fixed',
      gapPolicy: 'hold',
      segments: [
        {
          id: 'segment',
          binding: { kind: 'project' },
          start: 0,
          end: 4,
          keys: [
            { id: 'key', time: 1, x: 0.25, y: 0.25, anchor: 'manual', interpolation: 'smooth' },
          ],
        },
      ],
    };
    const changePath = vi.fn(),
      selectKey = vi.fn();
    const cursorProps: ComponentProps<typeof ReviewInspectorBinding> = {
      ...props,
      resource: { ...props.resource, source: { ...props.resource.source, duration: 4 } },
      state: {
        ...props.state,
        activeSelection: { kind: 'cursor-focus', id: 'key', time: 1 },
        time: 1,
        busy: false,
        playing: false,
        cursorFocusPath: path,
        cursorFocusKeys: [],
        setCursorFocusPath: changePath,
        selectCursorFocusKey: selectKey,
      },
    };
    await act(async () => root.render(<ReviewInspectorBinding {...cursorProps} />));
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          `[aria-label="${translate('videoEditor.sidebar.cursorFocusAdd')}"]`
        )!
        .click()
    );
    expect(changePath).toHaveBeenCalledOnce();
    expect(selectKey).toHaveBeenCalledWith(expect.any(String), 1);
    expect(changePath.mock.lastCall![0].segments[0].keys).toHaveLength(2);
    await act(async () =>
      root.render(
        <ReviewInspectorBinding {...cursorProps} state={{ ...cursorProps.state, playing: true }} />
      )
    );
    expect(
      host.querySelector<HTMLFieldSetElement>('[data-ui="cursorFocusPath.inspector"]')!.disabled
    ).toBe(true);

    await checkTextTemporalActions(root, props);
    sceneProbe.enabled = true;
    const setPolicy = vi.fn();
    const sceneProps = {
      ...cursorProps,
      resource: { ...cursorProps.resource, source: { width: 320, height: 180, duration: 4 } },
      state: {
        ...cursorProps.state,
        watermark: {},
        backgroundImport: {},
        setCameraFollowDefaults: setPolicy,
        features: { background: advanced.background },
      },
    } as unknown as ComponentProps<typeof ReviewInspectorBinding>;
    await act(async () => root.render(<ReviewInspectorBinding {...sceneProps} />));
    await checkCaptionLockAdmission(root, sceneProps);
    const scene = host.querySelector('[data-ui="cursorFocusPath.settings"]')!;
    const fast = Array.from(scene.querySelectorAll('button')).find(
      (node) => node.textContent === translate('videoEditor.sidebar.cameraFast')
    )!;
    await act(async () => fast.click());
    expect(setPolicy).toHaveBeenLastCalledWith(
      expect.objectContaining({ transitionDuration: 0.2 })
    );
    await act(async () =>
      root.render(
        <ReviewInspectorBinding {...sceneProps} state={{ ...sceneProps.state, playing: true }} />
      )
    );
    expect(
      host.querySelector<HTMLFieldSetElement>('[data-ui="cursorFocusPath.settings"]')!.disabled
    ).toBe(true);
  } finally {
    sceneProbe.enabled = false;
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('freezes live source identity and preserves range during physical preview seeks', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const seek = vi.fn();
  const props = inspectorFixture(advanced, [], vi.fn(), seek, vi.fn(), (action) => action());
  try {
    const mainVideo = document.createElement('video');
    mainVideo.currentTime = 99;
    const liveProps: ComponentProps<typeof ReviewInspectorBinding> = {
      ...props,
      resource: {
        ...props.resource,
        url: 'blob:frozen',
        source: { ...props.resource.source, width: 320, height: 180, duration: 12 },
      },
      state: {
        ...props.state,
        playing: true,
        time: 0.5,
        seekRevision: 7,
        video: { current: mainVideo },
        features: { ...props.state.features, zoomRegions: [], background: advanced.background },
        timeline: {
          ...props.state.timeline,
          sceneOutputTime: 2,
          timeMap: {
            ...props.state.timeline.timeMap,
            getSegments: () => [
              {
                kind: 'cut',
                sourceStart: 0,
                sourceEnd: 0.25,
                resultStart: 2,
                resultEnd: 2,
                rate: 1,
              },
              {
                kind: 'keep',
                sourceStart: 0.25,
                sourceEnd: 1,
                resultStart: 2,
                resultEnd: 2.75,
                rate: 1,
              },
            ],
          },
        },
      },
    };
    await act(async () => root.render(<ReviewInspectorBinding {...liveProps} />));
    expect(selectedProbe.mock.lastCall![0].playback.source).toEqual({
      url: 'blob:frozen',
      time: 0.5,
      seekRevision: 7,
      segmentStart: 0.25,
    });
    expect(selectedProbe.mock.lastCall![0].focusTime).toBe(2);
    expect(mainVideo.currentTime).toBe(99);

    const selectedRange = { kind: 'range' as const, start: 0.25, end: 1 };
    await act(async () =>
      root.render(
        <ReviewInspectorBinding
          {...liveProps}
          state={{ ...liveProps.state, selection: selectedRange }}
        />
      )
    );
    expect(selectedProbe.mock.lastCall![0].webcamRange).toBe(selectedRange);
    const pauseMain = vi.spyOn(mainVideo, 'pause').mockImplementation(() => {});
    await act(async () => selectedProbe.mock.lastCall![0].onPreviewFrame(0.75));
    expect(pauseMain).toHaveBeenCalledOnce();
    expect(seek).toHaveBeenLastCalledWith(0.75, false);
    expect(selectedProbe.mock.lastCall![0].webcamRange).toBe(selectedRange);
    expect(selectedRange).toEqual({ kind: 'range', start: 0.25, end: 1 });
    await act(async () =>
      root.render(
        <ReviewInspectorBinding {...liveProps} state={{ ...liveProps.state, time: 12 }} />
      )
    );
    expect(selectedProbe.mock.lastCall![0].playback.source).toEqual({
      url: 'blob:frozen',
      time: 12,
      seekRevision: 7,
      segmentStart: null,
    });
    await act(async () =>
      root.render(
        <ReviewInspectorBinding
          {...liveProps}
          state={{ ...liveProps.state, video: { current: null } }}
        />
      )
    );
    expect(selectedProbe.mock.lastCall![0].playback).toBeUndefined();
    expect(selectedProbe.mock.lastCall![0].mainVideo).toBeUndefined();
    await act(async () => selectedProbe.mock.lastCall![0].onPreviewFrame(0.8));
    expect(pauseMain).toHaveBeenCalledOnce();
    expect(seek).toHaveBeenLastCalledWith(0.8, false);
    const replacementVideo = document.createElement('video');
    const pauseReplacement = vi.spyOn(replacementVideo, 'pause').mockImplementation(() => {});
    const replacementSeek = vi.fn();
    await act(async () =>
      root.render(
        <ReviewInspectorBinding
          {...liveProps}
          resource={{ ...liveProps.resource, url: 'blob:replacement' }}
          state={{
            ...liveProps.state,
            seekRevision: 8,
            seek: replacementSeek,
            video: { current: replacementVideo },
          }}
        />
      )
    );
    expect(selectedProbe.mock.lastCall![0].playback.source).toEqual({
      url: 'blob:replacement',
      time: 0.5,
      seekRevision: 8,
      segmentStart: 0.25,
    });
    await act(async () => selectedProbe.mock.lastCall![0].onPreviewFrame(0.9));
    expect(pauseReplacement).toHaveBeenCalledOnce();
    expect(pauseMain).toHaveBeenCalledOnce();
    expect(replacementSeek).toHaveBeenCalledWith(0.9, false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

/** The binding delegates only a canonical contiguous compatible-clock selection to Cut. */
async function checkTextTemporalActions(
  root: ReturnType<typeof createRoot>,
  props: ComponentProps<typeof ReviewInspectorBinding>
) {
  const fragments: ReviewTextFragment[] = ['a', 'b', 'c', 'd'].map((id, index) => ({
    id,
    text: id,
    originalText: '',
    start: index + 1,
    end: index + 2,
    timeDomain: index === 2 ? 'result' : 'source',
    revision: 0,
    timingRevision: 0,
    alignment: 'manual',
    showInVideo: true,
  }));
  let unavailable = false;
  let allowed = false,
    admitted = true;
  const apply = vi.fn(),
    canApply = vi.fn(() => admitted),
    order: string[] = [];
  const current = {
    ...props,
    state: {
      ...props.state,
      text: {
        ...props.state.text,
        document: { version: 1 as const, fragments },
        sourceInterval: (fragment: ReviewTextFragment) => ({
          start: unavailable && fragment.id === 'a' ? 0 : fragment.start,
          end: unavailable && fragment.id === 'a' ? 0 : fragment.end,
        }),
      },
      editing: { ...props.state.editing, canApply, apply },
      video: {
        ...props.state.video,
        current: { ...props.state.video.current!, pause: () => order.push('pause') },
      },
      seek: () => order.push('seek'),
      play: async () => {
        order.push('play');
      },
      beforeAction: (action: () => void) => {
        if (allowed) action();
      },
    },
  };
  textProbe.enabled = true;
  try {
    await act(async () => root.render(<ReviewInspectorBinding {...current} />));
    const panel: ComponentProps<typeof ReviewTextDocumentPanel> =
      textProbe.receive.mock.lastCall![0];
    expect(panel.canCut?.(['a', 'b'])).toBe(true);
    expect(canApply).toHaveBeenLastCalledWith('cut', { kind: 'range', start: 1, end: 3 });
    expect(panel.canCut?.(['a', 'd'])).toBe(false);
    expect(panel.canCut?.(['b', 'c'])).toBe(false);
    expect(panel.canCut?.(['missing'])).toBe(false);
    panel.onCut?.(['a', 'b']);
    panel.onPlay?.(fragments[0]!);
    expect(apply).not.toHaveBeenCalled();
    expect(order).toEqual([]);
    allowed = true;
    unavailable = true;
    expect(panel.canCut?.(['a', 'b'])).toBe(false);
    panel.onCut?.(['a', 'b']);
    panel.onPlay?.(fragments[0]!);
    expect(order).toEqual([]);
    expect(apply).not.toHaveBeenCalled();
    unavailable = false;
    panel.onCut?.(['a', 'd']);
    expect(apply).not.toHaveBeenCalled();
    admitted = false;
    panel.onCut?.(['a', 'b']);
    expect(apply).not.toHaveBeenCalled();
    admitted = true;
    panel.onCut?.(['a', 'b']);
    expect(apply).toHaveBeenCalledExactlyOnceWith('cut', { kind: 'range', start: 1, end: 3 });
    panel.onPlay?.(fragments[0]!);
    expect(order).toEqual(['pause', 'seek', 'play']);
    expect(fragments.map((fragment) => fragment.text)).toEqual(['a', 'b', 'c', 'd']);
  } finally {
    textProbe.enabled = false;
  }
}

async function checkHistoryPlaybackIsolation(
  root: ReturnType<typeof createRoot>,
  props: ComponentProps<typeof ReviewInspectorBinding>,
  host: HTMLElement
) {
  const initialRenders = historyProbe.receive.mock.calls.length;
  const button = [...host.querySelectorAll('button')].find(
    (node) => node.textContent === 'Choose recorded event'
  )!;
  button.focus();
  for (const time of [2, 3, 4]) {
    await act(async () =>
      root.render(
        <ReviewInspectorBinding
          {...props}
          state={{
            ...props.state,
            time,
            timeline: { ...props.state.timeline, sceneOutputTime: time },
          }}
        />
      )
    );
  }
  expect(historyProbe.receive).toHaveBeenCalledTimes(initialRenders);
  expect(document.activeElement).toBe(button);
  const seek = vi.fn(),
    pause = vi.fn(),
    select = vi.fn(),
    section = vi.fn(),
    onProject = vi.fn();
  const beforeAction = vi.fn((action: () => void) => action());
  const video = document.createElement('video');
  vi.spyOn(video, 'pause').mockImplementation(pause);
  const current: ComponentProps<typeof ReviewInspectorBinding> = {
    ...props,
    onProject,
    navigation: { ...props.navigation, setSection: section },
    state: {
      ...props.state,
      time: 5,
      session: { ...props.state.session },
      beforeAction,
      seek,
      video: { current: video },
      setActiveSelection: select,
    },
  };
  await act(async () => root.render(<ReviewInspectorBinding {...current} />));
  expect(historyProbe.receive).toHaveBeenCalledTimes(initialRenders);
  await checkLatestHistoryCommands(current.state);
  await act(async () => button.click());
  expect(beforeAction).toHaveBeenCalledOnce();
  expect(pause).toHaveBeenCalledOnce();
  expect(seek).not.toHaveBeenCalled();
  expect(select).toHaveBeenCalledWith({
    kind: 'telemetry',
    ref: { kind: 'action', id: 'recorded' },
  });
  expect(section).toHaveBeenCalledWith('selected');
  await act(async () =>
    root.render(
      <ReviewInspectorBinding
        {...current}
        state={{ ...current.state, activeSelection: select.mock.lastCall![0] }}
      />
    )
  );
  expect(selectedProbe.mock.lastCall![0].onOpenHistory).toBeUndefined();
  const inspectorBack = [...host.querySelectorAll('button')].find(
    (node) => node.textContent === 'Inspector back'
  )!;
  await act(async () => inspectorBack.click());
  expect(onProject).toHaveBeenCalledOnce();
  expect(pause).toHaveBeenCalledOnce();
  expect(seek).not.toHaveBeenCalled();
  const blocked = { ...current, state: { ...current.state, beforeAction: vi.fn() } };
  await act(async () => root.render(<ReviewInspectorBinding {...blocked} />));
  await act(async () => button.click());
  expect(seek).not.toHaveBeenCalled();
  await act(async () =>
    root.render(<ReviewInspectorBinding {...blocked} state={{ ...blocked.state, busy: true }} />)
  );
  expect(button.disabled).toBe(true);
  expect(historyProbe.receive.mock.calls.length).toBeGreaterThan(initialRenders);
}

async function checkLatestHistoryCommands(
  state: ComponentProps<typeof ReviewInspectorBinding>['state']
) {
  const presentation = await import('./action-presentation');
  const clicks = vi.spyOn(presentation, 'changeRecordedClicks').mockImplementation(() => undefined);
  const keys = vi.spyOn(presentation, 'changeRecordedKeys').mockImplementation(() => undefined);
  const audio = vi
    .spyOn(presentation, 'changeRecordedActionAudio')
    .mockImplementation(async () => undefined);
  const audition = vi
    .spyOn(presentation, 'auditionRecordedActionAudio')
    .mockImplementation(() => undefined);
  const commands: ComponentProps<typeof ReviewActionHistory> =
    historyProbe.receive.mock.lastCall![0];
  try {
    commands.onChange(['recorded'], null);
    commands.onKeyChange?.(['recorded'], null);
    commands.onAudioChange?.([], null);
    expect(clicks).toHaveBeenCalledWith(
      expect.objectContaining({
        advanced: state.advanced,
        projected: state.projected,
        activeSelection: state.activeSelection,
      }),
      ['recorded'],
      null
    );
    expect(keys).toHaveBeenCalledWith(
      expect.objectContaining({
        advanced: state.advanced,
        setKeyAnimations: state.setKeyAnimations,
      }),
      ['recorded'],
      null
    );
    expect(audio).toHaveBeenCalledWith(
      expect.objectContaining({ advanced: state.advanced, setActionAudio: state.setActionAudio }),
      [],
      null
    );
    const target: ReviewActionAudioTarget = {
      ref: { kind: 'action', id: 'recorded' },
      family: 'mouse',
    };
    commands.onAudition?.(target, REVIEW_ACTION_AUDIO_DEFAULT);
    expect(audition).toHaveBeenCalledWith(
      expect.objectContaining({
        projected: state.projected,
        actionSoundPreview: state.actionSoundPreview,
      }),
      target,
      REVIEW_ACTION_AUDIO_DEFAULT
    );
    commands.onStopAudition?.();
    expect(state.actionSoundPreview.stopAudition).toHaveBeenCalled();
  } finally {
    clicks.mockRestore();
    keys.mockRestore();
    audio.mockRestore();
    audition.mockRestore();
  }
}

it('commits selection before suspended properties and admits only the latest property panel', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const wait = new Promise<void>(() => {});
  let blocked = false;
  let value = '';
  let edit: (next: string) => void = () => {};
  function Properties({ id }: { id: string }) {
    const [text, setText] = useState('');
    edit = setText;
    value = text;
    if (blocked) throw wait;
    return <input aria-label={id} value={text} onChange={() => {}} />;
  }
  const render = (id: string) =>
    root.render(
      <Suspense fallback={<span>Suspended</span>}>
        <output>{id}</output>
        <ReviewDeferredSelection selectionKey={id}>
          <Properties key={id} id={id} />
        </ReviewDeferredSelection>
      </Suspense>
    );
  try {
    await act(async () => render('first'));
    expect(host.querySelector('input')?.getAttribute('aria-label')).toBe('first');
    blocked = true;
    await act(async () => render('second'));
    expect(host.querySelector('output')?.textContent).toBe('second');
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(host.querySelector('input')).toBeNull();
    expect(host.textContent).not.toContain('Suspended');
    blocked = false;
    await act(async () => render('third'));
    expect(host.querySelector('output')?.textContent).toBe('third');
    expect(host.querySelector('input')?.getAttribute('aria-label')).toBe('third');
    await act(async () => edit('immediate edit'));
    expect(value).toBe('immediate edit');
    expect(host.querySelector('input')?.value).toBe('immediate edit');
    expect(host.querySelector('[aria-busy="false"]')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([
  { action: 'Back', failure: false },
  { action: 'Close', failure: false },
  { action: 'Close', failure: true },
] as const)(
  'pauses logical hold time before local $action flush (failure=$failure)',
  async ({ action, failure }) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    const root = createRoot(host);
    const order: string[] = [];
    let now = 0;
    const nativeVideo = document.createElement('video');
    const nativePause = vi.spyOn(nativeVideo, 'pause').mockImplementation(() => {
      order.push('native-pause');
    });
    const controller = createReviewTransportController(
      {
        sourceId: 'blob:inspector-hold',
        duration: 10,
        edits: [
          {
            id: 'hold',
            kind: 'freeze',
            start: 2,
            end: 2,
            requestedStart: 2,
            requestedEnd: 2,
            duration: 4,
            frameTime: 1.98,
            frameDuration: 0.04,
          },
        ],
        original: { volume: 1, muted: false },
      },
      {
        now: () => now,
        schedule: () => () => undefined,
        media: {
          read: () => ({
            sourceId: 'blob:inspector-hold',
            time: nativeVideo.currentTime,
            paused: nativeVideo.paused,
            ended: false,
            seeking: false,
            readyState: 4,
            errorCode: null,
          }),
          pause: nativePause,
          play: vi.fn(async () => undefined),
          seek: (time) => {
            nativeVideo.currentTime = time;
          },
          configure: vi.fn(),
          recoveryMode: vi.fn(),
          reload: vi.fn(),
        },
        audio: { prepare: async () => true, start: vi.fn(), stop: vi.fn() },
      }
    );
    controller.seekResult(3);
    await controller.play();
    expect(nativeVideo.paused).toBe(true);
    expect(controller.getStatusSnapshot().playing).toBe(true);
    expect(controller.readPosition()).toMatchObject({ resultTime: 3, source: { kind: 'freeze' } });
    const logicalPause = vi.fn(() => {
      order.push('transport-pause');
      controller.pause();
    });
    let resume!: () => void;
    let rejectFlush!: (error: Error) => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve, reject) => {
      resume = resolve;
      rejectFlush = reject;
    });
    let pending: Promise<unknown> | undefined;
    const props = inspectorFixture(
      createQuickEditAdvancedState(),
      order,
      nativePause,
      vi.fn(),
      vi.fn(),
      (next) => next()
    );
    const { workspace } =
      await import('../persistence/review-workspaces/backup-restore.test-support');
    const view = {
      ...props.state.snapshot,
      document: {
        ...props.state.snapshot.document,
        edits: [...controller.getTimeMapSnapshot().edits],
      },
      snapshot: { workspace, draft: null },
      dirty: false,
      pending: 0,
      error: null,
    };
    const done = vi.fn(() => {
      order.push('done');
    });
    const run = (job: () => Promise<unknown>) => {
      const result = job().then(
        () => undefined,
        () => {
          order.push('save-failed');
        }
      );
      pending = result;
      return result;
    };
    const leaving = {
      ...props,
      onBack: done,
      onClose: done,
      resource: {
        ...props.resource,
        url: 'blob:inspector-hold',
        source: { ...workspace.source, duration: 10 },
      },
      state: {
        ...props.state,
        pause: logicalPause,
        video: { current: nativeVideo },
        features: {
          ...props.state.features,
          zoomRegions: [],
          background: props.state.advanced.background,
          canvas: props.state.advanced.canvas,
          windowHeader: props.state.advanced.windowHeader,
        },
        time: 2,
        timeline: {
          ...props.state.timeline,
          sceneOutputTime: 3,
          resultDuration: 14,
          timeMap: {
            ...props.state.timeline.timeMap,
            getSegments: () => controller.getTimeMapSnapshot().segments,
          },
        },
        snapshot: view,
        playing: true,
        composer: {
          ...props.state.composer,
          flush: () => {
            order.push('notes');
            entered();
            return held;
          },
          endCheckpointEditAfterFlush: () => {
            order.push('end-edit');
            return true;
          },
        },
        session: {
          ...props.state.session,
          getSnapshot: () => view,
          flush: async () => {
            order.push('session');
          },
          saveBuffered: async () => {
            order.push('save');
            return view.snapshot;
          },
          getCheckpointExitReceipt: () => null,
        },
        run,
      },
    };
    try {
      await act(async () => root.render(<ReviewInspectorBinding {...leaving} />));
      order.length = 0;
      await act(async () => {
        [...host.querySelectorAll('button')]
          .find((button) => button.textContent === action)!
          .click();
        await started;
      });
      expect(logicalPause).toHaveBeenCalledOnce();
      expect(order.indexOf('transport-pause')).toBeLessThan(order.indexOf('notes'));
      expect(controller.getStatusSnapshot().playing).toBe(false);
      const stopped = controller.readPosition().resultTime;
      now += 1000;
      controller.tick();
      expect(controller.readPosition().resultTime).toBe(stopped);
      expect(done).not.toHaveBeenCalled();
      await act(async () => {
        if (failure) rejectFlush(new Error('Buffered save refused'));
        else resume();
        await pending;
      });
      if (failure) {
        expect(done).not.toHaveBeenCalled();
        expect(order).not.toContain('advanced');
        expect(order).not.toContain('end-edit');
        expect(order.at(-1)).toBe('save-failed');
      } else {
        expect(order.filter((entry) => entry !== 'native-pause')).toEqual([
          'transport-pause',
          'notes',
          'advanced',
          'session',
          'end-edit',
          'done',
        ]);
        expect(done).toHaveBeenCalledOnce();
      }
    } finally {
      resume();
      await pending;
      controller.dispose();
      await act(async () => root.unmount());
      nativePause.mockRestore();
      host.remove();
      vi.unstubAllGlobals();
    }
  }
);

it('retains the selected decoder lifetime while same-family fields target the current identity', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const previousCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const previousRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  const createUrl = vi.fn(() => `blob:decoder-${createUrl.mock.calls.length}`);
  const revokeUrl = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeUrl });
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const createElement = vi.spyOn(document, 'createElement');
  const source = { width: 640, height: 360, duration: 10, mimeType: 'video/webm', size: 5 };
  const base = inspectorFixture(
    createQuickEditAdvancedState(),
    [],
    vi.fn(),
    vi.fn(),
    vi.fn(),
    (action) => action()
  );
  const edit = vi.fn();
  const resource = {
    ...base.resource,
    url: 'blob:selection-source',
    file: new File(['source'], 'selection.webm'),
    source,
  };
  const render = (id: string, kind: 'zoom' | 'edit' = 'zoom', input = resource) =>
    root.render(
      <ReviewInspectorBinding
        {...base}
        resource={input}
        state={{
          ...base.state,
          activeSelection: { kind, id },
          zoom: { ...base.state.zoom, selection: id, change: edit },
        }}
      />
    );
  retainedProbe.mounted.mockClear();
  retainedProbe.disposed.mockClear();
  retainedProbe.enabled = true;
  try {
    await act(async () => render('first'));
    const input = host.querySelector<HTMLInputElement>('[aria-label="Current selected item"]')!;
    expect(input.value).toBe('first');
    expect(createUrl).toHaveBeenCalledOnce();
    expect(retainedProbe.mounted).toHaveBeenCalledOnce();
    for (const id of ['second', 'third']) {
      await act(async () => render(id));
      expect(createUrl).toHaveBeenCalledOnce();
      expect(retainedProbe.mounted).toHaveBeenCalledOnce();
      expect(retainedProbe.disposed).not.toHaveBeenCalled();
      expect(host.querySelector('[aria-label="Current selected item"]')).toBe(input);
      expect(input.value).toBe(id);
      await act(async () =>
        [...host.querySelectorAll('button')]
          .find((button) => button.textContent === 'Change current item')!
          .click()
      );
      expect(edit).toHaveBeenLastCalledWith(id, { start: 1 });
    }
    expect(createElement.mock.calls.filter(([name]) => name === 'video')).toHaveLength(1);
    expect(revokeUrl).not.toHaveBeenCalled();
    await act(async () => render('third', 'zoom', { ...resource, url: 'blob:replacement-source' }));
    expect(createUrl).toHaveBeenCalledTimes(2);
    await act(async () => render('cut', 'edit', { ...resource, url: 'blob:replacement-source' }));
    expect(createUrl).toHaveBeenCalledTimes(3);
    expect(retainedProbe.disposed).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    retainedProbe.enabled = false;
    createElement.mockRestore();
    load.mockRestore();
    if (previousCreate) Object.defineProperty(URL, 'createObjectURL', previousCreate);
    else Reflect.deleteProperty(URL, 'createObjectURL');
    if (previousRevoke) Object.defineProperty(URL, 'revokeObjectURL', previousRevoke);
    else Reflect.deleteProperty(URL, 'revokeObjectURL');
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('routes action audio via drainAdvanced and keeps flushAdvanced durable', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const drainAdvanced = vi.fn(async () => undefined);
  const flushAdvanced = vi.fn(async () => undefined);
  const setActionAudio = vi.fn();
  const setMessage = vi.fn();
  const base = inspectorFixture(
    createQuickEditAdvancedState(),
    [],
    vi.fn(),
    vi.fn(),
    vi.fn(),
    (action) => action()
  );
  const props: ComponentProps<typeof ReviewInspectorBinding> = {
    ...base,
    state: {
      ...base.state,
      drainAdvanced,
      flushAdvanced,
      setActionAudio,
      setMessage,
      performAction: async (action: () => Promise<boolean>) => await action(),
    },
  };
  try {
    await act(async () => root.render(<ReviewInspectorBinding {...props} />));
    const historyProps = historyProbe.receive.mock.lastCall![0] as ComponentProps<
      typeof ReviewActionHistory
    >;
    await act(async () => {
      historyProps.onAudioChange?.([{ ref: { kind: 'action', id: 'recorded' }, family: 'mouse' }], {
        presetId: 'mouse-soft-v1',
      });
      await Promise.resolve();
    });
    expect(drainAdvanced).toHaveBeenCalledOnce();
    expect(setActionAudio).toHaveBeenCalledOnce();
    expect(flushAdvanced).not.toHaveBeenCalled();
    expect(setMessage).not.toHaveBeenCalled();

    const flushSource = Array.from(host.querySelectorAll('button')).find(
      (node) => node.textContent === 'Flush source buffers'
    )!;
    await act(async () => flushSource.click());
    expect(flushAdvanced).toHaveBeenCalledOnce();
    expect(drainAdvanced).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('seeks canonical result time for focus preview interactions and recorded-action focus inside Freeze', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const pause = vi.fn();
  const seek = vi.fn();
  const seekResult = vi.fn();
  const timelineToSource = vi.fn((time: number) => (time >= 2 && time <= 5 ? 2 : null));
  const base = inspectorFixture(
    createQuickEditAdvancedState(),
    [],
    pause,
    seek,
    vi.fn(),
    (action) => action()
  );
  const props: ComponentProps<typeof ReviewInspectorBinding> = {
    ...base,
    state: {
      ...base.state,
      seekResult,
      timeline: {
        ...base.state.timeline,
        timeMap: {
          getSegments: () => [],
          timelineToSource,
          sourceToTimeline: (source: number) => source,
          getDuration: () => 0,
        },
      },
    },
  };
  try {
    await act(async () => root.render(<ReviewInspectorBinding {...props} />));
    const selectedProps = selectedProbe.mock.lastCall![0] as ComponentProps<
      typeof ReviewSelectedProperties
    >;

    // Inspector preview interaction uses result-domain seekResult without source-domain seek.
    selectedProps.onPreviewResultFrame?.(3.5);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(seekResult).toHaveBeenCalledExactlyOnceWith(3.5);
    expect(seek).not.toHaveBeenCalled();

    // Source-domain speech/frame jump remains intact.
    selectedProps.onPreviewFrame?.(2);
    expect(pause).toHaveBeenCalledTimes(2);
    expect(seek).toHaveBeenCalledExactlyOnceWith(2, false);

    // focusRecordedAction seeks canonical midpoint in result domain when reachable inside Freeze.
    seek.mockClear();
    seekResult.mockClear();
    selectedProps.onFocus(createQuickEditZoomRegion({ id: 'freeze-focus', at: 2, duration: 3 }));
    expect(timelineToSource).toHaveBeenCalledWith(3.5);
    expect(seekResult).toHaveBeenCalledExactlyOnceWith(3.5);
    expect(seek).not.toHaveBeenCalled();

    // Unreachable midpoint does not seek in either domain.
    seekResult.mockClear();
    selectedProps.onFocus(createQuickEditZoomRegion({ id: 'cut-focus', at: 7, duration: 2 }));
    expect(timelineToSource).toHaveBeenLastCalledWith(8);
    expect(seekResult).not.toHaveBeenCalled();
    expect(seek).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
