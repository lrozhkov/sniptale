// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { GraphicsLayers } from './graphics-layers';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewTrackItemsInspector as TrackItemsSurface } from './track-items-inspector';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { PendingFocusOwners } from './sequence-rows';
import { SequenceControlsContext, type Controls } from './sequence-controls';
import type { QuickEditTrack } from '../../features/video/review/advanced/types';
type FixtureState = ReturnType<typeof import('./use-editor-state').useReviewEditorState>;
function ReviewTrackItemsInspector(
  props: Omit<
    ComponentProps<typeof TrackItemsSurface>,
    'document' | 'advanced' | 'selection' | 'snapshots' | 'busy' | 'commands'
  > & { state: FixtureState }
) {
  const { state } = props;
  return (
    <TrackItemsSurface
      {...props}
      document={state.snapshot.document}
      advanced={state.advanced}
      selection={state.activeSelection}
      snapshots={state.snapshot.snapshot.workspace.effectSnapshots}
      busy={
        state.busy ||
        state.editing.exporter.phase !== 'idle' ||
        state.annotationEffects.pending ||
        !!state.annotationEffects.gestureId
      }
      commands={{
        session: state.session,
        open: (selection, done) =>
          state.beforeAction(() => {
            state.video.current?.pause();
            state.setActiveSelection(selection);
            done();
          }),
        canStart: state.canStart,
        run: state.run,
        flushAnnotations: state.annotationEffects.flush,
        drainAdvanced: state.drainAdvanced,
        flushAdvanced: state.flushAdvanced,
      }}
    />
  );
}

const renderProbe = vi.hoisted(() => ({ inactiveLabels: 0 }));
vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => {
    if (key === 'gallery.videoReview.trackItemInactive') renderProbe.inactiveLabels++;
    return key;
  },
}));

it('navigates source and authored rows, filters, pages and removes through the accepted session', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  const scroll = vi.fn();
  const originalScroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scroll;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.zoom.regions = Array.from({ length: 55 }, (_, i) => ({
    ...createQuickEditZoomRegion({ id: `focus${i}`, at: i, duration: 0.5 }),
    ...(i === 1 ? { dormant: true } : {}),
  }));
  const documentState = {
    advancedContent: advanced,
    edits: [{ id: 'edit', kind: 'speed', start: 1, end: 2, rate: 2 }],
    annotations: [],
    canvasComments: [],
  };
  const commit = vi.fn(async (operation) => {
    if (operation.target === 'advancedContent') documentState.advancedContent = operation.after;
    else documentState.edits = documentState.edits.filter((e) => e.id !== operation.before.id);
  });
  const selected = vi.fn(),
    section = vi.fn(),
    seek = vi.fn(),
    flush = vi.fn();
  const props = {
    track: 'zoom',
    state: {
      advanced,
      activeSelection: { kind: 'zoom', id: 'focus1' },
      snapshot: { document: documentState, snapshot: { workspace: {} } },
      video: { current: { pause: vi.fn() } },
      seek,
      setActiveSelection: selected,
      beforeAction: (action: () => void) => action(),
      canStart: () => true,
      editing: { exporter: { phase: 'idle' } },
      annotationEffects: { pending: false, flush },
      flushAdvanced: flush,
      run: async (action: () => Promise<void>) => action(),
      session: { getSnapshot: () => ({ document: documentState }), commit },
    },
    resource: {
      source: { duration: 60, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
      filename: 'capture.mp4',
    },
    audio: { assets: new Map() },
    navigation: { shown: 'track', setSection: section },
  } as unknown as Parameters<typeof ReviewTrackItemsInspector>[0];
  const render = (track: QuickEditTrack) =>
    act(() => root.render(<ReviewTrackItemsInspector {...props} key={track} track={track} />));
  const click = (key: string) =>
    act(async () =>
      host.querySelector<HTMLButtonElement>(`[aria-label="gallery.videoReview.${key}"]`)!.click()
    );
  const toggle = (index: number) =>
    act(() => host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[index]!.click());
  try {
    render('zoom');
    expect(host.querySelectorAll('[data-track-item]')).toHaveLength(50);
    const renderedLabels = renderProbe.inactiveLabels;
    expect(renderedLabels).toBeGreaterThan(0);
    const currentSelect = vi.fn();
    props.state = { ...props.state, setActiveSelection: currentSelect };
    render('zoom');
    expect(renderProbe.inactiveLabels).toBe(renderedLabels);
    await act(async () =>
      host.querySelector<HTMLButtonElement>('.review-track-items-open')!.click()
    );
    expect(currentSelect).toHaveBeenCalledWith({ kind: 'zoom', id: 'focus0' });
    props.state = { ...props.state, setActiveSelection: selected };
    render('zoom');

    await click('trackItemsMore');
    expect(host.querySelectorAll('[data-track-item]')).toHaveLength(55);
    await act(async () =>
      host.querySelector<HTMLButtonElement>('.review-track-items-open')!.click()
    );
    expect(selected).toHaveBeenCalledWith({ kind: 'zoom', id: 'focus0' });
    expect(seek).not.toHaveBeenCalled();
    expect(section).toHaveBeenCalledWith('selected');
    toggle(1);
    toggle(2);
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(2);
    await click('trackItemsClearSelection');
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(0);
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        search,
        'not-found'
      );
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('[data-track-item]')).toHaveLength(0);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, '');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    toggle(0);
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(50);
    await click('trackItemsDeleteSelected');
    expect(documentState.advancedContent.zoom.regions).toEqual([]);
    expect(flush).toHaveBeenCalledTimes(2);
    const live = { ...createReviewRectangle(1, 2, 0, true), id: 'collision' };
    const { createQuickEditBorder } =
      await import('../../features/video/project/scene/focus-appearance');
    const camera = {
      ...createQuickEditZoomRegion({ id: live.id, at: 0, duration: 0.5 }),
      border: createQuickEditBorder(),
    };
    documentState.advancedContent = {
      ...advanced,
      zoom: { ...advanced.zoom, regions: [camera] },
      annotationEffects: { enabled: true, instances: [], shapeClips: [live] },
    };
    props.state = { ...props.state, advanced: documentState.advancedContent };
    render('annotationEffects');
    expect(host.querySelectorAll('[data-track-item]')).toHaveLength(2);
    toggle(2);
    await click('trackItemsDeleteSelected');
    expect(documentState.advancedContent.zoom.regions).toEqual([camera]);
    expect(documentState.advancedContent.annotationEffects?.shapeClips).toEqual([]);
    render('source');
    expect(host.querySelectorAll('[data-track-item]')).toHaveLength(2);
    const staticSourceRow = host.querySelector<HTMLLIElement>('[data-track-item="source"]')!;
    expect(staticSourceRow.getAttribute('data-static')).toBe('true');
    expect(staticSourceRow.querySelector('button.review-track-items-open')).toBeNull();
    expect(staticSourceRow.querySelector('.review-list-row-chevron')).toBeNull();
    expect(staticSourceRow.textContent).toContain('capture.mp4');
    const sourceOpen = host.querySelector<HTMLButtonElement>('.review-track-items-open')!;
    expect(sourceOpen.querySelector('.review-list-row-chevron')).not.toBeNull();
    await act(async () => sourceOpen.click());
    expect(section).toHaveBeenLastCalledWith('selected');
    toggle(0);
    await click('trackItemsDeleteSelected');
    expect(documentState.edits).toEqual([]);
    Object.assign(documentState, { sequence: sequenceFixture() });
    await act(async () =>
      root.render(<ReviewTrackItemsInspector {...props} key="sequence" track="source" />)
    );
    expect(host.querySelector('[data-track-item="source"]')).toBeNull();
    expect(
      host.querySelector('[data-ui="gallery.videoReview.sourceGroup"]')?.textContent
    ).toContain('0.0 – 12.0');
    expect(host.textContent).not.toContain('capture.mp4');
    const firstFocus = createQuickEditZoomRegion({ id: 'existing', at: 1, duration: 1 });
    const secondary = { ...sequenceFixture().tracks[0]!, id: 'B' };
    Object.assign(documentState, {
      sequence: { ...sequenceFixture(), tracks: [sequenceFixture().tracks[0]!, secondary] },
    });
    props.state = {
      ...props.state,
      advanced: {
        ...advanced,
        zoom: {
          ...advanced.zoom,
          regions: [firstFocus, { ...firstFocus, id: 'new-focus', overlapPolicy: 'suppress' }],
        },
      },
    };
    await act(async () =>
      root.render(
        <PendingFocusOwners.Provider value={new Map([['new-focus', secondary.id]])}>
          <SequenceControlsContext.Provider
            value={{ track: secondary, focus: {} } as unknown as Controls}
          >
            <ReviewTrackItemsInspector {...props} key="pending" track="zoom" />
          </SequenceControlsContext.Provider>
        </PendingFocusOwners.Provider>
      )
    );
    expect(host.querySelectorAll('[data-track-item]')).toHaveLength(1);
    expect(host.querySelector('[data-track-item="new-focus"]')).not.toBeNull();
    expect(host.textContent).not.toContain('gallery.videoReview.trackItemInactive');
    Object.assign(documentState, { sequence: sequenceFixture() });
    const styled = {
      ...sequenceFixture().tracks[0]!,
      styles: [{ id: 'override', start: 2, end: 4, appearance: { windowHeader: null } }],
    };
    await act(async () =>
      root.render(
        <SequenceControlsContext.Provider
          value={{ track: styled, focus: {} } as unknown as Controls}
        >
          <ReviewTrackItemsInspector {...props} key="styles" track="source" styleLane />
        </SequenceControlsContext.Provider>
      )
    );
    expect(host.querySelector('[data-ui="gallery.videoReview.sourceGroup"]')).toBeNull();
    expect(host.querySelectorAll('[data-track-item]')).toHaveLength(1);
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-track-item="override"] button')!.click()
    );
    expect(selected).toHaveBeenLastCalledWith({ kind: 'source-style', id: 'override' });
    const effective = {
      focus: {},
      cuts: { mode: 'basic', sequence: sequenceFixture(9) },
    } as unknown as Controls;
    await act(async () =>
      root.render(
        <SequenceControlsContext.Provider value={effective}>
          <ReviewTrackItemsInspector {...props} key="basic-sequence" track="source" />
        </SequenceControlsContext.Provider>
      )
    );
    expect(
      host.querySelector('[data-ui="gallery.videoReview.sourceGroup"]')?.textContent
    ).toContain('0.0 – 9.0');
    expect(host.textContent).not.toContain('12.0');
    render('music');
    expect(host.textContent).toContain('gallery.videoReview.trackItemsEmpty');
  } finally {
    act(() => root.unmount());
    host.remove();
    Element.prototype.scrollIntoView = originalScroll;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('renders inside chevrons on actionable rows, omits static actions, and forwards accepted openers', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const size = { width: 1280, height: 720 };
  advanced.webcam = createQuickEditWebcam('cam-1', size, size);
  const documentState = {
    advancedContent: advanced,
    edits: [],
    annotations: [],
    canvasComments: [],
  };
  const openFromList = vi.fn();
  const setSection = vi.fn();
  const setActiveSelection = vi.fn();
  let admit = true;
  const baseProps = {
    state: {
      advanced,
      activeSelection: { kind: 'none' },
      snapshot: { document: documentState, snapshot: { workspace: {} } },
      video: { current: { pause: vi.fn() } },
      seek: vi.fn(),
      setActiveSelection,
      beforeAction: (action: () => void) => {
        if (admit) action();
      },
      canStart: () => true,
      editing: { exporter: { phase: 'idle' } },
      annotationEffects: { pending: false, flush: vi.fn() },
      flushAdvanced: vi.fn(),
      run: async (action: () => Promise<void>) => action(),
      session: { getSnapshot: () => ({ document: documentState }), commit: vi.fn() },
    },
    resource: {
      source: { duration: 30, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
      filename: 'demo.mp4',
    },
    audio: { assets: new Map() },
    navigation: { shown: 'track', setSection, openFromList },
  } as unknown as Omit<Parameters<typeof ReviewTrackItemsInspector>[0], 'track'>;
  const render = (track: QuickEditTrack) =>
    act(() => root.render(<ReviewTrackItemsInspector {...baseProps} key={track} track={track} />));
  try {
    render('originalAudio');
    const audioSource = host.querySelector<HTMLLIElement>('[data-track-item="source"]')!;
    expect(audioSource.getAttribute('data-static')).toBe('true');
    expect(audioSource.querySelector('.review-track-items-open')).toBeNull();
    expect(audioSource.querySelector('.review-list-row-chevron')).toBeNull();

    render('webcam');
    const webcamSource = host.querySelector<HTMLLIElement>('[data-track-item="source"]')!;
    expect(webcamSource.getAttribute('data-static')).toBeNull();
    const webcamButton = webcamSource.querySelector<HTMLButtonElement>('.review-track-items-open')!;
    expect(webcamButton).not.toBeNull();
    expect(webcamButton.querySelector('svg.review-list-row-chevron')).not.toBeNull();

    admit = false;
    await act(async () => webcamButton.click());
    expect(setActiveSelection).not.toHaveBeenCalled();
    expect(openFromList).not.toHaveBeenCalled();

    admit = true;
    await act(async () => webcamButton.click());
    expect(setActiveSelection).toHaveBeenCalledWith({ kind: 'webcam' });
    expect(openFromList).toHaveBeenCalledWith(webcamButton, { keyboard: true });
    expect(setSection).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('commits source batch delete as one editBatch, keeps single edit, and clears checkmarks on undo', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.zoom.regions = [
    createQuickEditZoomRegion({ id: 'z1', at: 1, duration: 0.5 }),
    createQuickEditZoomRegion({ id: 'z2', at: 3, duration: 0.5 }),
  ];
  const makeEdits = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `cut-${index}`,
      kind: 'cut' as const,
      start: index * 2,
      end: index * 2 + 1,
      requestedStart: index * 2,
      requestedEnd: index * 2 + 1,
    }));
  const initialEdits = makeEdits(20);
  const documentState = {
    advancedContent: advanced,
    edits: [...initialEdits],
    annotations: [],
    canvasComments: [],
  };
  const committedOps: unknown[] = [];
  const commit = vi.fn(async (operation) => {
    committedOps.push(operation);
    if (operation.target === 'advancedContent') {
      documentState.advancedContent = operation.after;
    } else if (operation.target === 'editBatch') {
      const removed = new Set(
        operation.operations.map((step: { before: { id: string } }) => step.before.id)
      );
      documentState.edits = documentState.edits.filter((item) => !removed.has(item.id));
    } else if (operation.target === 'edit') {
      documentState.edits = documentState.edits.filter((item) => item.id !== operation.before.id);
    }
  });
  const baseProps = {
    state: {
      advanced,
      activeSelection: { kind: 'none' },
      snapshot: { document: documentState, snapshot: { workspace: {} } },
      video: { current: { pause: vi.fn() } },
      seek: vi.fn(),
      setActiveSelection: vi.fn(),
      beforeAction: (action: () => void) => action(),
      canStart: () => true,
      editing: { exporter: { phase: 'idle' } },
      annotationEffects: { pending: false, flush: vi.fn() },
      flushAdvanced: vi.fn(),
      run: async (action: () => Promise<void>) => action(),
      session: { getSnapshot: () => ({ document: documentState }), commit },
    },
    resource: {
      source: { duration: 120, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
      filename: 'capture.mp4',
    },
    audio: { assets: new Map() },
    navigation: { shown: 'track', setSection: vi.fn() },
  } as unknown as Omit<Parameters<typeof ReviewTrackItemsInspector>[0], 'track'>;
  const render = (track: QuickEditTrack) =>
    act(() => root.render(<ReviewTrackItemsInspector {...baseProps} key={track} track={track} />));
  const toggle = (index: number) =>
    act(() => host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[index]!.click());
  const clickDelete = () =>
    act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.trackItemsDeleteSelected"]'
        )!
        .click()
    );
  try {
    // 1. Deleting 3 selected source items commits one editBatch and clears checkmarks on Undo.
    render('source');
    toggle(1);
    toggle(2);
    toggle(3);
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(3);
    await clickDelete();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(committedOps[0]).toMatchObject({ target: 'editBatch' });
    expect((committedOps[0] as { operations: unknown[] }).operations).toHaveLength(3);
    expect(documentState.edits).toHaveLength(17);

    // Simulate Undo restoring all 20 edits: restored rows must NOT regain checkmarks.
    documentState.edits = [...initialEdits];
    render('source');
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(0);

    // 2. Deleting 20 selected source items commits one editBatch of 20.
    commit.mockClear();
    committedOps.length = 0;
    toggle(0); // Select all 20
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(20);
    await clickDelete();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(committedOps[0]).toMatchObject({ target: 'editBatch' });
    expect((committedOps[0] as { operations: unknown[] }).operations).toHaveLength(20);
    expect(documentState.edits).toHaveLength(0);

    // Undo restores all 20 without checkmarks.
    documentState.edits = [...initialEdits];
    render('source');
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(0);

    // 3. Deleting 1 selected source item keeps single target: 'edit'.
    commit.mockClear();
    committedOps.length = 0;
    toggle(1);
    await clickDelete();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(committedOps[0]).toMatchObject({ target: 'edit', after: null });

    // 4. Non-source track (zoom) also clears deleted checkmarks so Undo leaves 0 checked.
    commit.mockClear();
    render('zoom');
    toggle(1);
    toggle(2);
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(2);
    await clickDelete();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(documentState.advancedContent.zoom.regions).toHaveLength(0);
    documentState.advancedContent = advanced;
    render('zoom');
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(0);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('preserves selection on commit failure or refusal and succeeds on retry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  const edits = [
    { id: 'cut-1', kind: 'cut' as const, start: 1, end: 2, requestedStart: 1, requestedEnd: 2 },
    { id: 'cut-2', kind: 'cut' as const, start: 3, end: 4, requestedStart: 3, requestedEnd: 4 },
  ];
  const documentState = {
    advancedContent: advanced,
    edits: [...edits],
    annotations: [],
    canvasComments: [],
  };
  let failCommit = true;
  const commit = vi.fn(async (operation) => {
    if (failCommit) throw new Error('durable conflict');
    if (operation.target === 'editBatch') {
      const removed = new Set(
        operation.operations.map((step: { before: { id: string } }) => step.before.id)
      );
      documentState.edits = documentState.edits.filter((item) => !removed.has(item.id));
    }
  });
  let admitRun = true;
  const baseProps = {
    state: {
      advanced,
      activeSelection: { kind: 'none' },
      snapshot: { document: documentState, snapshot: { workspace: {} } },
      video: { current: { pause: vi.fn() } },
      seek: vi.fn(),
      setActiveSelection: vi.fn(),
      beforeAction: (action: () => void) => action(),
      canStart: () => true,
      editing: { exporter: { phase: 'idle' } },
      annotationEffects: { pending: false, flush: vi.fn() },
      flushAdvanced: vi.fn(),
      run: async (action: () => Promise<void>) => {
        if (!admitRun) return false;
        try {
          await action();
          return true;
        } catch {
          return false;
        }
      },
      session: { getSnapshot: () => ({ document: documentState }), commit },
    },
    resource: {
      source: { duration: 30, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
      filename: 'demo.mp4',
    },
    audio: { assets: new Map() },
    navigation: { shown: 'track', setSection: vi.fn() },
  } as unknown as Omit<Parameters<typeof ReviewTrackItemsInspector>[0], 'track'>;
  const render = () =>
    act(() =>
      root.render(<ReviewTrackItemsInspector {...baseProps} key="source" track="source" />)
    );
  const toggle = (index: number) =>
    act(() => host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[index]!.click());
  const clickDelete = () =>
    act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.trackItemsDeleteSelected"]'
        )!
        .click()
    );
  try {
    render();
    toggle(1);
    toggle(2);
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(2);

    // 1. Refusal by commands.run preserves selection and state.
    admitRun = false;
    await clickDelete();
    expect(commit).not.toHaveBeenCalled();
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(2);
    expect(documentState.edits).toHaveLength(2);

    // 2. Session commit rejection preserves selection and state.
    admitRun = true;
    await clickDelete();
    expect(commit).toHaveBeenCalledTimes(1);
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(2);
    expect(documentState.edits).toHaveLength(2);

    // 3. Retry after error clears succeeds with one editBatch and clears selection.
    failCommit = false;
    await clickDelete();
    expect(commit).toHaveBeenCalledTimes(2);
    expect(documentState.edits).toEqual([]);
    render();
    expect(host.querySelectorAll('[data-selected]')).toHaveLength(0);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('uses drainAdvanced for track item removal without durable flush', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const advanced = createQuickEditAdvancedState();
  advanced.zoom.regions = [createQuickEditZoomRegion({ id: 'z1', at: 1, duration: 0.5 })];
  const documentState = {
    advancedContent: advanced,
    edits: [],
    annotations: [],
    canvasComments: [],
  };
  const drainAdvanced = vi.fn(async () => undefined);
  const flushAdvanced = vi.fn(async () => undefined);
  const commit = vi.fn(async (operation) => {
    if (operation.target === 'advancedContent') documentState.advancedContent = operation.after;
  });
  const props = {
    track: 'zoom',
    state: {
      advanced,
      activeSelection: { kind: 'none' },
      snapshot: { document: documentState, snapshot: { workspace: {} } },
      video: { current: { pause: vi.fn() } },
      seek: vi.fn(),
      setActiveSelection: vi.fn(),
      beforeAction: (action: () => void) => action(),
      canStart: () => true,
      editing: { exporter: { phase: 'idle' } },
      annotationEffects: { pending: false, flush: vi.fn(async () => undefined) },
      drainAdvanced,
      flushAdvanced,
      run: async (action: () => Promise<void>) => action(),
      session: { getSnapshot: () => ({ document: documentState }), commit },
    },
    resource: {
      source: { duration: 30, width: 1280, height: 720, mimeType: 'video/mp4', size: 1 },
      filename: 'demo.mp4',
    },
    audio: { assets: new Map() },
    navigation: { shown: 'track', setSection: vi.fn() },
  } as unknown as Parameters<typeof ReviewTrackItemsInspector>[0];
  try {
    act(() => root.render(<ReviewTrackItemsInspector {...props} />));
    act(() => host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]!.click());
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="gallery.videoReview.trackItemsDeleteSelected"]'
        )!
        .click()
    );
    expect(drainAdvanced).toHaveBeenCalledOnce();
    expect(flushAdvanced).not.toHaveBeenCalled();
    expect(documentState.advancedContent.zoom.regions).toEqual([]);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it('moves checked graphic layers together and keeps content and screen stacks separate', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const reorder = vi.fn();
  const rows = ['back', 'middle', 'content', 'front'].map((id, layerOrder) => ({
    id,
    label: id,
    layerOrder,
    layerPlane: id === 'content' ? ('content' as const) : ('viewport' as const),
    start: 0,
    end: 3,
    detail: '',
    removable: true,
    selection: { kind: 'annotation-effect' as const, id },
  }));
  function render(locked: boolean) {
    act(() =>
      root.render(
        <GraphicsLayers
          rows={rows}
          locked={locked}
          disabled={false}
          onOpen={vi.fn()}
          onReorder={reorder}
        />
      )
    );
  }
  try {
    render(false);
    const layers = [...host.querySelectorAll<HTMLElement>('[data-graphic-layer]')];
    expect(layers.map((node) => node.dataset['graphicLayer'])).toEqual([
      'front',
      'middle',
      'back',
      'content',
    ]);
    for (const index of [0, 1]) act(() => layers[index]!.querySelector('input')!.click());
    const down = layers[0]!.querySelector<HTMLButtonElement>('[aria-label*="graphicsLayerDown"]')!;
    act(() => down.click());
    expect(reorder).toHaveBeenCalledWith(['front', 'middle', 'back'], ['back', 'front', 'middle']);
    const transfer = { setData: vi.fn(), setDragImage: vi.fn() };
    const drag = (target: Element, type: string) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY: 10 });
      Object.defineProperty(event, 'dataTransfer', { value: transfer });
      act(() => {
        target.dispatchEvent(event);
      });
    };
    const grip = layers[0]!.querySelector('[draggable="true"]')!;
    drag(grip, 'dragstart');
    drag(layers[3]!, 'drop');
    expect(reorder).toHaveBeenCalledTimes(1);
    drag(layers[2]!, 'dragover');
    expect(layers[2]!.dataset['insert']).toBe('after');
    drag(layers[2]!, 'drop');
    expect(reorder).toHaveBeenCalledTimes(2);
    expect(reorder).toHaveBeenLastCalledWith(
      ['front', 'middle', 'back'],
      ['back', 'front', 'middle']
    );
    render(true);
    expect(down.disabled).toBe(true);
    expect(host.querySelector('[draggable="true"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
