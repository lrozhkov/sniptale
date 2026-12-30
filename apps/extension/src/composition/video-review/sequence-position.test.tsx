// @vitest-environment jsdom
import { hideAllToasts } from '@sniptale/ui/product-feedback/toast-service';
import { act, type ComponentProps, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { compositionOf, compositionTrack } from '../../features/video/review/montage/composition';
import { editSequence } from '../../features/video/review/montage/commands';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { ReviewInspectorPresentation } from './inspector-sections';
import { compositionKeyTime, ReviewSequencePositionButton, trackName } from './sequence-position';
import { ReviewSequencePositionLane } from './sequence-position';
import { ReviewToolbar } from './timeline-chrome';
import { ReviewSelectionActionsSurface } from './selection-actions';
import { TrackVisibility } from './advanced-panels';
import { ReviewSequencePositionInspector } from './sequence-position-inspector';
import { SequenceControlsContext, useReviewSequenceControls } from './sequence-controls';
import type { LoadedReview } from './use-session';
import { translate } from '../../platform/i18n';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (await import('../../platform/i18n/catalog-fixture.test-support'))
    .translateCatalogFixture,
}));

async function mount(
  portrait = false,
  bind?: NonNullable<LoadedReview['sequenceMedia']>['bind'],
  toolbar = false,
  split: boolean | 'trimmed' = false,
  presenter = false,
  extra?: {
    allSections?: boolean;
    compositionLocked?: boolean;
    inspector?: ComponentProps<typeof ReviewSequencePositionInspector>;
  }
) {
  let sequence = sequenceFixture(20);
  if (split)
    sequence = editSequence(
      sequence,
      { kind: 'split', trackId: 'screen', clipId: 'a1', time: 6 },
      () => crypto.randomUUID()
    );
  if (split === 'trimmed') {
    for (const range of [
      { start: 0, end: 2 },
      { start: 12, end: 20 },
    ])
      sequence = editSequence(
        sequence,
        { kind: 'cut', trackId: 'screen', range, mode: 'background' },
        () => crypto.randomUUID()
      );
  }
  for (const id of ['C', 'D']) {
    sequence = editSequence(
      sequence,
      {
        kind: 'insert',
        trackId: id,
        time: 0,
        camera: id === 'C',
        mute: true,
        newTrack: true,
        ripple: false,
        source: {
          ...sequence.sources[0]!,
          ...(portrait && id === 'D' ? { width: 1080, height: 1920 } : {}),
          id,
          assetId: 'bytes-' + id,
          mediaId: 'media-' + id,
        },
      },
      () => crypto.randomUUID()
    );
  }
  // These shared-layout scenarios exercise the legacy window in the composition.
  if (!presenter)
    sequence = {
      ...sequence,
      tracks: sequence.tracks.map(({ webcam, ...track }) =>
        webcam ? { ...track, position: webcam.position, decoration: webcam.decoration } : track
      ),
    };
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const session = createVideoReviewSession({
    workspace: {
      aggregateId: 'recording:quick-project:demo',
      sourceAssetId: sequence.sources[0]!.assetId,
      source: sequence.sources[0]!,
      formatVersion: 5,
      revision: 1,
      cursor: 0,
      history: [],
      project: {
        name: 'Timeline',
        lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      },
      baseline: {
        sequence,
        annotations: [],
        edits: [],
        canvasComments: [],
        advancedContent: reviewAdvancedContentBaseline(advanced),
      },
      advanced,
      createdAt: 1,
      updatedAt: 1,
    },
    draft: null,
  });
  session.setAutosaveEnabled(false);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let time = 5;
  let range: { start: number; end: number } | null =
    split === 'trimmed' ? null : { start: 5, end: 7 };
  const commands = createReviewCommandFixture(() => ({
    time,
    session,
    duration: 20,
    document: session.getSnapshot().document,
  }));
  function Timeline() {
    const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
    const controls = useReviewSequenceControls({
      resource: {
        session,
        ...(bind ? { sequenceMedia: { bind, dispose: vi.fn(), prepareInsert: vi.fn() } } : {}),
      },
      commands,
      duration: 20,
      time,
      sequence: state.document.sequence,
      active: true,
      editing: false,
      blocked: !!state.pending,
      compositionLocked: extra?.compositionLocked ?? false,
      selectedObject: false,
      selectTrack: () => {
        if (split) range = null;
      },
      seek: (value) => {
        time = value;
      },
      range,
    })!;
    const track = compositionTrack(compositionOf(controls.sequence), controls.track!);
    return (
      <SequenceControlsContext.Provider value={controls}>
        {toolbar && (
          <ReviewSelectionActionsSurface selection={{ kind: 'none' }} visible disabled={false}>
            <ReviewToolbar
              duration={20}
              time={time}
              playing={false}
              onPlay={vi.fn()}
              zoom={1}
              onZoom={vi.fn()}
              onNavigate={vi.fn()}
              navigation={{ start: 0, end: 20 }}
            />
          </ReviewSelectionActionsSurface>
        )}
        <ReviewSequencePositionButton controls={controls} blocked={false} />
        {['screen', 'C', 'D'].map((trackId) => (
          <button
            type="button"
            key={trackId}
            data-layer={trackId}
            onClick={() => controls.select({ trackId, positionId: null })}
          />
        ))}
        {controls.focus.positionId !== undefined && (
          <ReviewSequencePositionLane controls={controls} track={track} />
        )}
        {['screen', 'C', 'D'].map((id) => (
          <button
            type="button"
            key={id}
            data-base={id}
            onClick={() =>
              controls.select({
                trackId: id,
                positionId: track.positions.findLast((entry) => entry.time <= time)?.id ?? null,
              })
            }
          />
        ))}
        {extra?.allSections ? (
          <ReviewInspectorPresentation value="all">
            <ReviewSequencePositionInspector {...(extra.inspector ?? {})} />
          </ReviewInspectorPresentation>
        ) : (
          <ReviewSequencePositionInspector {...(extra?.inspector ?? {})} />
        )}
        <button
          type="button"
          data-missing=""
          onClick={() => controls.select({ trackId: 'C', positionId: 'missing' })}
        />
        {controls.focus.positionId === undefined && (
          <TrackVisibility controls={controls} track={track} />
        )}
        <button data-track-time="" onClick={() => controls.select({ trackId: track.id })} />
      </SequenceControlsContext.Provider>
    );
  }
  const render = async (target: number) => {
    time = target;
    await act(async () => root.render(<Timeline />));
  };
  await render(5);
  const raw = () => session.getSnapshot().document.sequence!;
  const tracks = () => raw().tracks.map((track) => compositionTrack(compositionOf(raw()), track));
  const history = () => session.getSnapshot().snapshot.workspace.history;
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  const button = (key: string) => click('[data-ui="gallery.videoReview.' + key + '"]');
  const named = async (label: string, selector = 'button') => {
    const target = [...host.querySelectorAll<HTMLButtonElement>(selector)].find(
      (item) =>
        item.getAttribute('aria-label') === label && !item.closest('details:not([open]), [hidden]')
    );
    expect(target).toBeDefined();
    await act(async () => target!.click());
  };
  const disclosure = async (label: string) => {
    const target = [...host.querySelectorAll<HTMLElement>('summary')].find(
      (item) =>
        (
          item.querySelector('.sniptale-disclosure-label')?.textContent ?? item.textContent
        )?.trim() === label
    );
    expect(target).toBeDefined();
    await act(async () => target!.click());
  };
  const stepLabel = (label: string, direction: 'increase' | 'decrease') =>
    translate(
      direction === 'increase' ? 'shared.ui.numericIncrease' : 'shared.ui.numericDecrease'
    ).replace('{field}', label);
  const stepField = async (label: string, direction: 'increase' | 'decrease') => {
    const target = [
      ...host.querySelectorAll<HTMLInputElement>('input[type="text"][aria-label]'),
    ].find(
      (item) =>
        item.getAttribute('aria-label') === label && !item.closest('details:not([open]), [hidden]')
    );
    expect(target).toBeDefined();
    await act(async () => {
      target!.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key: direction === 'increase' ? 'ArrowUp' : 'ArrowDown',
        })
      );
    });
  };
  const choose = async (label: string, value: string) => {
    await named(label, 'button[aria-haspopup="listbox"]');
    const option = [...document.querySelectorAll<HTMLButtonElement>('[role=option]')].find(
      (item) => item.textContent === value
    );
    expect(option).toBeDefined();
    await act(async () => option!.click());
  };
  const layout = (value: string) => named(value);
  const dispose = async () => {
    await act(async () => root.unmount());
    host.remove();
    await session.dispose();
  };
  return {
    host,
    session,
    raw,
    tracks,
    history,
    click,
    named,
    disclosure,
    stepLabel,
    stepField,
    choose,
    layout,
    button,
    render,
    time: () => time,
    dispose,
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
});
afterEach(() => vi.unstubAllGlobals());

it('creates and selects a point from the toolbar without opening a tool first', async () => {
  const test = await mount();
  try {
    await test.button('sequencePosition');
    expect(test.tracks()[0]!.positions).toMatchObject([
      { time: 5, transition: { type: 'ease-in-out', duration: 0.6 } },
    ]);
    expect(
      test.host
        .querySelector('[data-ui="gallery.videoReview.webcamPosition"]')
        ?.getAttribute('aria-pressed')
    ).toBe('true');
    await test.button('sequencePosition');
    expect(test.history()).toHaveLength(1);
    expect(
      test.host.querySelectorAll('[data-ui="gallery.videoReview.sequencePositionLane"] button')
    ).toHaveLength(1);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.tracks()[0]!.positions).toHaveLength(0);
  } finally {
    await test.dispose();
  }
});

it('changes the frame from another video at the same instant without creating a competing key', async () => {
  const test = await mount();
  try {
    await test.click('[data-layer=C]');
    await test.button('sequencePosition');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    expect(test.tracks()[1]!.positions).toMatchObject([
      { time: 5, layout: { kind: 'pair', partnerId: 'screen' } },
    ]);
    await test.click('[data-base=D]');
    await test.layout(translate('gallery.videoReview.sequenceLayoutGrid'));
    expect(test.host.querySelector('[role=alert]')).toBeNull();
    expect(test.raw().composition?.points).toHaveLength(1);
    expect(test.raw().tracks.every((entry) => !entry.positions.length)).toBe(true);
    expect(test.tracks()[1]!.positions[0]!.layout).toEqual({
      kind: 'grid',
      partnerIds: ['screen', 'D'],
    });
    expect(
      [...test.host.querySelectorAll('[data-review-cell]')].map((cell) =>
        cell.getAttribute('data-review-cell')
      )
    ).toEqual(['C', 'screen', 'D']);
    expect(test.history()).toHaveLength(3);
  } finally {
    await test.dispose();
  }
});

it('navigates and reuses each point, moves one marker and undoes removal in the same lane', async () => {
  const test = await mount();
  try {
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.sequencePosition"]')!
        .click()
    );
    expect(
      test.host.querySelector('[data-ui="gallery.videoReview.sequencePositionInspector"]')
    ).not.toBeNull();
    const removePoint = () =>
      test.host.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.sequencePositionRemove"]'
      );
    await test.click('[data-layer=C]');
    expect(removePoint()?.disabled).toBe(true);
    for (const [time, action] of [
      [5, translate('gallery.videoReview.sequenceLayoutPair')],
      [10, translate('gallery.videoReview.webcamPlacement_full')],
      [15, translate('gallery.videoReview.sequenceLayoutWindow')],
    ] as const) {
      await test.render(time);
      await test.button('sequencePosition');
      await test.layout(action);
    }
    const keys = () => test.tracks()[1]!.positions;
    expect(keys().map((entry) => [entry.time, entry.layout.kind])).toEqual([
      [5, 'pair'],
      [10, 'full'],
      [15, 'window'],
    ]);
    await test.button('sequencePosition');
    expect(keys()).toHaveLength(3);
    await test.named(translate('gallery.videoReview.sequencePreviousPosition'));
    expect(test.time()).toBe(10);
    await test.named(translate('gallery.videoReview.sequenceNextPosition'));
    expect(test.time()).toBe(15);
    const markers = () => [
      ...test.host.querySelectorAll<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.webcamPosition"]'
      ),
    ];
    expect(markers()).toHaveLength(3);
    await act(async () => {
      markers()[1]!.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight', shiftKey: true })
      );
    });
    expect(keys().map((entry) => entry.time)).toEqual([5, 11, 15]);
    expect(removePoint()?.disabled).toBe(false);
    await test.button('sequencePositionRemove');
    expect(markers()).toHaveLength(2);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(markers()).toHaveLength(3);
    expect(markers()[1]?.getAttribute('aria-pressed')).toBe('true');
    await test.click('[data-layer=C]');
    await test.layout(translate('gallery.videoReview.webcamPlacement_full'));
    expect(test.tracks()[1]?.position.layout.kind).toBe('full');
    expect(keys().map((entry) => entry.time)).toEqual([5, 11, 15]);
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.sequencePosition"]')!
        .click()
    );
    expect(markers()).toHaveLength(3);
  } finally {
    await test.dispose();
  }
});

it('fits the first window to a portrait clip on a landscape project and keeps its area across layouts', async () => {
  const test = await mount(true);
  try {
    await test.click('[data-base=D]');
    await test.layout(translate('gallery.videoReview.sequenceLayoutWindow'));
    const rect = test.tracks()[2]!.position.placement;
    expect((rect.width * 1920) / (rect.height * 1080)).toBeCloseTo(1080 / 1920);
    expect(rect.width + rect.x).toBeCloseTo(0.97);
    expect(rect.height + rect.y).toBeCloseTo(0.97);
    await test.layout(translate('gallery.videoReview.webcamPlacement_full'));
    await test.layout(translate('gallery.videoReview.sequenceLayoutWindow'));
    expect(test.tracks()[2]!.position.placement).toEqual(rect);
  } finally {
    await test.dispose();
  }
});

it('changes panel sides and ratios, swaps grid participants and restores the hidden picture', async () => {
  const test = await mount();
  try {
    await test.click('[data-layer=C]');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    await test.named(translate('gallery.videoReview.sequenceRows'));
    expect(test.tracks()[1]!.position.split).toBe('bottom');
    await test.named(translate('gallery.videoReview.sequenceColumns'));
    await test.button('sequenceSwap');
    const shareLabel = translate('gallery.videoReview.sequencePanelShare').replace(
      '{name}',
      translate('gallery.videoReview.sequenceTrack').replace('{number}', '2')
    );
    expect(
      test.host
        .querySelector('button[aria-label="1/4"]')
        ?.closest('[role="group"]')
        ?.getAttribute('aria-label')
    ).toBe(shareLabel);
    await test.named('1/4');
    await test.choose(
      translate('gallery.videoReview.sequenceTrack').replace('{number}', '1'),
      translate('gallery.videoReview.webcamScreenBehavior_shift')
    );
    expect(test.tracks()[1]?.position).toMatchObject({
      layout: { kind: 'pair', partnerId: 'screen' },
      split: 'left',
      splitFraming: { ratio: '1/4' },
      screenBehavior: 'shift',
    });
    await test.layout(translate('gallery.videoReview.sequenceLayoutGrid'));
    expect(test.tracks()[1]?.position.layout).toEqual({
      kind: 'grid',
      partnerIds: ['screen', 'D'],
    });
    await test.choose(
      translate('gallery.videoReview.sequenceCell'),
      translate('gallery.videoReview.sequenceTrack').replace('{number}', '1')
    );
    await test.layout(translate('gallery.videoReview.sequenceLayoutColumn'));
    expect(test.tracks()[1]?.position.layout).toEqual({
      kind: 'column',
      ownerIndex: 1,
      partnerIds: ['screen', 'D'],
    });
    await test.click('[role="tab"][aria-controls$="-sequence-video"]');
    expect(test.host.textContent).not.toContain(translate('gallery.videoReview.webcamHideRange'));
    expect(test.host.textContent).not.toContain(
      translate('gallery.videoReview.sequenceShiftTrack')
    );
    await test.click('[data-track-time]');
    await test.named(translate('gallery.videoReview.webcamHideRange'));
    expect(test.tracks()[1]?.hidden).toEqual([{ start: 5, end: 7 }]);
    const count = test.history().length;
    await test.named(translate('gallery.videoReview.webcamHideRange'));
    expect(test.history()).toHaveLength(count);
    expect(test.host.querySelector('[role=alert]')?.textContent).toBe(
      translate('gallery.videoReview.sequenceHiddenOverlap')
    );
    await test.named(translate('gallery.videoReview.sequenceShowVideo'));
    expect(test.tracks()[1]?.hidden).toEqual([]);
  } finally {
    await test.dispose();
  }
});

it('keeps one point navigator under category tabs and exposes the layout without nested panels', async () => {
  const test = await mount();
  try {
    await test.click('[data-layer=C]');
    await test.button('sequencePosition');
    await test.layout(translate('gallery.videoReview.sequenceLayoutWindow'));
    const inspector = test.host.querySelector(
      '[data-ui="gallery.videoReview.sequencePositionInspector"]'
    )!;
    const navigator = inspector.querySelector(
      '[aria-label="' + translate('gallery.videoReview.sequenceNextPosition') + '"]'
    )!;
    const tabs = inspector.querySelector('[role=tablist]')!;
    const sections = inspector.querySelectorAll<HTMLDetailsElement>(
      'details[data-level="section"]'
    );
    expect(tabs.getAttribute('data-variant')).toBe('track');
    expect(sections).toHaveLength(2);
    expect(sections[0]?.open).toBe(true);
    expect(sections[0]?.querySelector('summary > h3')?.textContent?.trim()).toBe(
      translate('gallery.videoReview.sequenceArrangement')
    );
    expect(sections[1]?.open).toBe(false);
    expect(sections[1]?.querySelector('summary .sniptale-disclosure-label')?.textContent).toBe(
      translate('gallery.videoReview.sequenceSpacing')
    );
    expect(sections[1]?.querySelector('summary .sniptale-disclosure-value')?.textContent).toBe(
      '0%'
    );
    expect(inspector.querySelector('details details')).toBeNull();
    expect(tabs.compareDocumentPosition(navigator) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(inspector.querySelectorAll('[role=tablist]')).toHaveLength(1);
    expect(
      inspector.querySelector('[data-ui="gallery.videoReview.sequenceLayout"]')?.closest('details')
    ).toBe(sections[0]);
    expect(
      inspector.querySelector('[data-ui="gallery.videoReview.sequenceLayout"]')?.textContent
    ).toContain(translate('gallery.videoReview.webcam_width'));
    const count = test.history().length;
    await test.click('[role="tab"][aria-controls$="-sequence-timing"]');
    expect(
      inspector.querySelector(
        '[aria-label="' + translate('gallery.videoReview.sequenceNextPosition') + '"]'
      )
    ).toBe(navigator);
    expect(inspector.textContent).toContain(translate('gallery.videoReview.webcamPositionTime'));
    await test.named(translate('gallery.videoReview.sequencePreviousPosition'));
    expect(inspector.textContent).not.toContain(translate('gallery.videoReview.webcamTransition'));
    expect(test.history()).toHaveLength(count);
  } finally {
    await test.dispose();
  }
});

it('uses the same placement interval in the track and key inspector without editing an invisible base', async () => {
  const test = await mount();
  try {
    await test.click('[data-base=D]');
    const base = test.tracks()[2]!.position;
    await test.button('sequencePosition');
    await test.layout(translate('gallery.videoReview.sequenceLayoutWindow'));
    await test.render(10);
    await test.button('sequencePosition');
    await test.layout(translate('gallery.videoReview.webcamPlacement_full'));
    await test.render(7);
    await test.click('[data-base=D]');
    const interval = () => test.host.querySelector('[data-review-position-period]')?.textContent;
    expect(interval()).toContain('0:05');
    expect(interval()).toContain('0:10');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    expect(test.tracks()[2]!.position).toEqual(base);
    expect(test.tracks()[2]!.positions.map((entry) => entry.layout.kind)).toEqual(['pair', 'full']);
    await test.named(translate('gallery.videoReview.sequencePreviousPosition'));
    await test.named(translate('gallery.videoReview.sequenceNextPosition'));
    expect(test.time()).toBe(5);
    expect(
      test.host.querySelectorAll('[data-ui="gallery.videoReview.sequenceLayout"]')
    ).toHaveLength(1);
    expect(interval()).toContain('0:10');
    await test.named(translate('gallery.videoReview.sequenceNextPosition'));
    expect(test.time()).toBe(10);
    expect(interval()).toContain('0:20');
  } finally {
    await test.dispose();
  }
});

it('opens one shared frame from either participant and exchanges sides without touching its private keys', async () => {
  const test = await mount();
  try {
    await test.click('[data-base=C]');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    const privateTrack = test.raw().tracks[0];
    await test.click('[data-base=screen]');
    const slots = () =>
      Array.from(test.host.querySelectorAll('[data-review-cell]'), (el) =>
        el.getAttribute('data-review-cell')
      );
    expect(slots()).toEqual(['screen', 'C']);
    await test.button('sequenceSwap');
    expect(slots()).toEqual(['C', 'screen']);
    expect(test.raw().tracks[0]).toEqual(privateTrack);
    expect(test.tracks()[1]!.position.split).toBe('left');
    expect(test.history()).toHaveLength(2);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(slots()).toEqual(['screen', 'C']);
    const swap = translate('gallery.videoReview.sequenceSwap');
    for (const cell of test.host.querySelectorAll<HTMLButtonElement>('[data-review-cell]')) {
      const caption = `${cell.textContent} · ${swap}`;
      expect(cell.getAttribute('aria-label')).toBe(caption);
      expect(cell.title).toBe(caption);
    }
    await test.click('[data-review-cell=C]');
    expect(slots()).toEqual(['C', 'screen']);
    await test.layout(translate('gallery.videoReview.webcamPlacement_full'));
    expect(slots()).toEqual([]);
    expect(test.raw().tracks[0]).toEqual(privateTrack);
  } finally {
    await test.dispose();
  }
});

it('adds a shared point from the other participant without storing private keys', async () => {
  const test = await mount();
  try {
    await test.click('[data-base=C]');
    await test.button('sequencePosition');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    await test.click('[data-base=screen]');
    await test.render(7);
    const original = test.raw().tracks[0];
    await test.button('sequencePosition');
    expect(test.raw().tracks[0]).toEqual(original);
    expect(test.tracks()[1]!.positions.map((entry) => [entry.time, entry.layout.kind])).toEqual([
      [5, 'pair'],
      [7, 'pair'],
    ]);
    await test.layout(translate('gallery.videoReview.sequenceLayoutWindow'));
    expect(test.tracks()[0]!.positions[1]!.layout.kind).toBe('window');
    expect(test.raw().tracks[0]).toEqual(original);
    await test.button('sequencePosition');
    expect(test.tracks()[1]!.positions).toHaveLength(2);
  } finally {
    await test.dispose();
  }
});

it('edits the shared key at the cursor without moving focus or rewriting the base', async () => {
  const test = await mount();
  try {
    await test.click('[data-base=C]');
    const base = test.tracks()[1]!.position;
    await test.button('sequencePosition');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    await test.click('[data-base=screen]');
    await test.button('sequenceSwap');
    expect(test.tracks()[1]!.position).toEqual(base);
    expect(test.tracks()[1]!.positions).toMatchObject([{ time: 5, split: 'left' }]);
    expect(
      test.host.querySelector('[data-ui="gallery.videoReview.sequencePositionInspector"]')
    ).not.toBeNull();
    await test.render(4);
    await test.click('[data-base=screen]');
    expect(test.host.querySelectorAll('[data-review-cell]')).toHaveLength(0);
  } finally {
    await test.dispose();
  }
});

it('exchanges the two frame cells in one drag and lets undo restore their order', async () => {
  const test = await mount();
  try {
    await test.click('[data-base=C]');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    const before = test.tracks();
    const transfer = { effectAllowed: '', dropEffect: '' };
    const drag = async (id: string, type: string) =>
      act(async () => {
        const cell = test.host.querySelector('[data-review-cell="' + id + '"]')!;
        const event = new Event(type, { bubbles: true, cancelable: true });
        cell.dispatchEvent(Object.assign(event, { dataTransfer: transfer }));
      });
    await drag('C', 'dragstart');
    await drag('C', 'dragover');
    expect(transfer.dropEffect).toBe('');
    await drag('screen', 'dragover');
    expect(transfer.dropEffect).toBe('move');
    expect(test.history()).toHaveLength(1);
    await drag('screen', 'drop');
    expect(test.tracks()[1]!.position.split).toBe('left');
    expect(test.tracks()[0]).toEqual(before[0]);
    expect(test.history()).toHaveLength(2);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.tracks()).toEqual(before);
  } finally {
    await test.dispose();
  }
});

it('crops the camera with its own media and releases the view on abort', async () => {
  const release = vi.fn();
  const read = vi.fn().mockResolvedValue({ url: 'blob:camera' });
  const bind = vi.fn().mockReturnValue({ read, release });
  const preview = vi
    .spyOn(await import('./webcam-crop-preview'), 'ReviewWebcamCropPreview')
    .mockReturnValue(<div />);
  const test = await mount(false, bind);
  try {
    await test.click('[data-layer=C]');
    await test.click('[role="tab"][aria-controls$="-sequence-video"]');
    const props = preview.mock.calls.at(-1)![0];
    const controller = new AbortController();
    expect(await props.sourceUrl!(controller.signal)).toBe('blob:camera');
    expect(read).toHaveBeenCalledWith('C', controller.signal);
    expect(props.time).toBe(5);
    controller.abort();
    expect(release).toHaveBeenCalledTimes(1);
    await act(async () => props.onChange({ ...props.crop, zoom: 1.5 }));
    expect(test.tracks()[1]!.position.crop?.zoom).toBe(1.5);
    expect(test.tracks()[0]!.position.crop).toBeUndefined();
    await test.named(
      translate('shared.ui.stateChoice.on'),
      '[data-section="sequence-video"] [role="radio"]'
    );
    const item = test.raw().composition?.initial.items.find((entry) => entry.id === 'C');
    expect(item?.decoration?.mirrored).toBe(true);
    expect(preview.mock.calls.at(-1)![0].camera.mirrored).toBe(true);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(preview.mock.calls.at(-1)![0].camera.mirrored).toBe(false);
  } finally {
    preview.mockRestore();
    await test.dispose();
  }
});

it('keeps video selection out of the shared backdrop and shows it only for individual controls', async () => {
  const test = await mount();
  try {
    await test.click('[data-layer=C]');
    await test.click('[role="tab"][aria-controls$="-sequence-background"]');
    const inspector = test.host.querySelector(
      '[data-ui="gallery.videoReview.sequencePositionInspector"]'
    )!;
    expect(
      inspector.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]')
    ).toBeTruthy();
    expect(inspector.textContent).not.toContain(translate('gallery.videoReview.sequenceElement'));
    await test.click('[role="tab"][aria-controls$="-sequence-video"]');
    expect(
      inspector.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]')
    ).toBeNull();
    expect(inspector.textContent).toContain(translate('gallery.videoReview.sequenceElement'));
  } finally {
    await test.dispose();
  }
});

it('seeks to empty space on the shared lane and selects the interval under the pointer', async () => {
  const test = await mount();
  try {
    await test.click('[data-layer=C]');
    await test.button('sequencePosition');
    const lane = test.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.sequencePositionLane"]'
    )!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 400, 32));
    const press = (clientX: number) =>
      act(async () => {
        lane.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX }));
      });
    const count = test.history().length;
    await press(140);
    expect(test.time()).toBeCloseTo(2);
    expect(lane.querySelector('button')!.getAttribute('aria-pressed')).toBe('false');
    await press(360);
    expect(test.time()).toBeCloseTo(13);
    expect(lane.querySelector('button')!.getAttribute('aria-pressed')).toBe('true');
    expect(test.history()).toHaveLength(count);
  } finally {
    await test.dispose();
  }
});

it.each([true, false])(
  'keeps the released composition marker in place while the move is pending (accepted: %s)',
  async (accepted) => {
    const test = await mount();
    let elapsed = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await test.button('sequencePosition');
      const commit = test.session.commitSequence.bind(test.session);
      const save = vi
        .spyOn(test.session, 'commitSequence')
        .mockImplementationOnce(async (...args) => {
          await gate;
          if (!accepted) throw new Error('refused');
          return commit(...args);
        });
      const lane = test.host.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.sequencePositionLane"]'
      )!;
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 32));
      const marker = () =>
        lane.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.webcamPosition"]')!;
      Object.assign(marker(), {
        setPointerCapture: vi.fn(),
        hasPointerCapture: () => true,
        releasePointerCapture: vi.fn(),
      });
      const pointer = (type: string, clientX: number) =>
        act(() => {
          const event = new MouseEvent(type, { bubbles: true, clientX, button: 0, altKey: true });
          Object.defineProperty(event, 'pointerId', { value: 1 });
          marker().dispatchEvent(event);
        });
      pointer('pointerdown', 100);
      elapsed = 150;
      pointer('pointermove', 140);
      expect(marker().style.left).toBe('35%');
      pointer('pointerup', 140);
      pointer('lostpointercapture', 140);
      expect(save).toHaveBeenCalledTimes(1);
      expect(test.raw().composition!.points[0]!.time).toBe(5);
      expect(marker().style.left).toBe('35%');
      expect(marker().dataset['reviewSnapStart']).toBe('7');
      await act(async () => {
        release();
      });
      expect(marker().style.left).toBe(accepted ? '35%' : '25%');
      expect(test.history()).toHaveLength(accepted ? 2 : 1);
      if (accepted) {
        await act(async () => {
          await test.session.history('undo');
        });
        expect(marker().style.left).toBe('25%');
      }
    } finally {
      release();
      clock.mockRestore();
      await test.dispose();
    }
  }
);

it('duplicates the entire layout and swaps the selected copy in one undoable move', async () => {
  const test = await mount(false, undefined, true);
  const slot =
    '[data-ui="gallery.videoReview.selectionActions"] [data-selection-slot="duplicate"] button';
  try {
    await test.click('[data-layer=C]');
    expect(test.host.querySelector(slot)).toBeNull();
    await test.button('sequencePosition');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    const original = test.raw().composition!.points[0]!;
    const button = test.host.querySelector(slot);
    expect(button?.getAttribute('aria-label')).toBe(
      translate('gallery.videoReview.sequenceDuplicatePoint')
    );
    expect(
      test.host.querySelectorAll(
        '[aria-label="' + translate('gallery.videoReview.sequenceDuplicatePoint') + '"]'
      )
    ).toHaveLength(1);
    await test.click(slot);
    const copy = test.raw().composition!.points[1]!;
    expect(copy).toEqual({ ...original, time: 6, id: expect.any(String) });
    expect(copy.id).not.toBe(original.id);
    expect(test.time()).toBe(6);
    const selected = () =>
      test.host.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.webcamPosition"][aria-pressed="true"]'
      )!;
    const move = (key: string) =>
      act(async () => {
        selected().dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, key, shiftKey: true })
        );
      });
    await move('ArrowLeft');
    expect(test.raw().composition!.points).toEqual([
      { ...copy, time: 5 },
      { ...original, time: 6 },
    ]);
    expect(test.time()).toBe(5);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.raw().composition!.points).toEqual([original, copy]);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.raw().composition!.points).toEqual([original]);
  } finally {
    await test.dispose();
  }
});

it('keeps dragged diamonds apart, swaps on contact and allows crossing in either direction', () => {
  const left = { id: 'left', time: 2 };
  const right = { id: 'right', time: 5 };
  const points = [left, right];
  const move = (time: number) => compositionKeyTime(points, 10, left, time, 0.02);
  expect(move(4.7)).toBe(4.6);
  expect(move(4.99)).toBe(5);
  expect(move(5.3)).toBe(5.4);
  expect(move(8)).toBe(8);
  expect(compositionKeyTime(points, 10, right, 1, 0.02)).toBe(1);
  expect(compositionKeyTime(points, 5.05, right, 6, 0, true)).toBe(4.9);
  expect(
    compositionKeyTime([{ ...left, time: 0 }], 0.05, { ...left, time: 0 }, 1, 0, true)
  ).toBeUndefined();
});

it('offers independent background timing only for a change in paint', async () => {
  const test = await mount();
  try {
    await test.click('[data-layer=C]');
    await test.button('sequencePosition');
    await test.click('[role="tab"][aria-controls$="-sequence-timing"]');
    const label = translate('gallery.videoReview.sequenceBackgroundTransition');
    expect(test.host.textContent).not.toContain(label);
    const value = test.raw().composition!;
    const background = {
      enabled: true,
      type: 'solid',
      color: '#112233ff',
      layout: { padding: 0, cornerRadius: 0 },
    } as const;
    await act(async () => {
      await test.session.commitSequence({
        kind: 'composition',
        value: { ...value, points: value.points.map((p) => ({ ...p, background })) },
      });
    });
    const videoLabel = translate('gallery.videoReview.sequenceVideoTransition');
    const groups = test.host.querySelectorAll(
      '[data-section="sequence-timing"] .review-inspector-columns > [role="group"]'
    );
    expect([...groups].map((group) => group.getAttribute('aria-label'))).toEqual([
      videoLabel,
      label,
    ]);
    const backgroundDuration =
      'input[aria-label="' + translate('gallery.videoReview.sequenceBackgroundDuration') + '"]';
    expect(groups[1]?.querySelector(backgroundDuration)).not.toBeNull();
    await test.choose(label, translate('gallery.videoReview.webcamInstant'));
    expect(test.host.querySelector(backgroundDuration)).toBeNull();
    expect(test.raw().composition!.points[0]?.backgroundTransition).toEqual({
      type: 'none',
      duration: 0.3,
    });
    expect(test.raw().composition!.points[0]?.transition).toEqual(value.points[0]?.transition);
    const durationSelector =
      '[aria-label="' + translate('gallery.videoReview.webcamTransitionDuration') + '"]';
    expect(groups[0]?.querySelector(durationSelector)).not.toBeNull();
    const initialDuration = test.raw().composition!.points[0]!.transition.duration;
    await test.choose(videoLabel, translate('videoEditor.sidebar.cameraTransitionShrink'));
    expect(test.raw().composition!.points[0]?.transition).toEqual({
      type: 'shrink',
      duration: initialDuration,
    });
    expect(test.host.querySelector(durationSelector)).not.toBeNull();
    await test.choose(videoLabel, translate('gallery.videoReview.webcamInstant'));
    expect(test.raw().composition!.points[0]?.transition).toEqual({
      type: 'none',
      duration: initialDuration,
    });
    expect(test.host.querySelector(durationSelector)).toBeNull();
    await test.choose(videoLabel, translate('gallery.videoReview.webcamSmooth'));
    expect(test.raw().composition!.points[0]?.transition).toEqual({
      type: 'ease-in-out',
      duration: initialDuration,
    });
    expect(test.host.querySelector(durationSelector)).not.toBeNull();
    expect(test.raw().composition!.points[0]?.backgroundTransition).toEqual({
      type: 'none',
      duration: 0.3,
    });
  } finally {
    await test.dispose();
  }
});

it('distinguishes inheriting the composition background from an explicitly disabled fill', async () => {
  const test = await mount();
  try {
    await test.click('[data-layer=C]');
    await test.button('sequencePosition');
    await test.click('[role="tab"][aria-controls$="-sequence-background"]');
    const mode = (label: string) =>
      test.host.querySelector<HTMLButtonElement>(
        `[data-background-inheritance-mode] button[aria-label="${label}"]`
      );
    const inheritButton = () => mode(translate('gallery.videoReview.sequenceDefaultLayout'));
    const customButton = () => mode(translate('gallery.videoReview.styleModeCustom'));
    const inspector = () =>
      test.host.querySelector('[data-ui="gallery.videoReview.backgroundInspector"]');
    const fieldset = () => inspector()?.closest('fieldset');
    expect(inheritButton()?.getAttribute('aria-pressed')).toBe('true');
    expect(customButton()?.getAttribute('aria-pressed')).toBe('false');
    const hint = translate('gallery.videoReview.sequenceBackgroundInherited');
    expect(inheritButton()?.title).toBe(hint);
    expect(inheritButton()?.getAttribute('aria-description')).toBe(hint);
    expect(test.host.textContent).not.toContain(hint);
    expect(inspector()).toBeTruthy();
    expect(fieldset()?.disabled).toBe(true);
    expect(fieldset()?.getAttribute('aria-disabled')).toBe('true');
    expect(fieldset()?.className).toContain('opacity-75');
    const historyCount = test.history().length;
    await act(async () => {
      inspector()!
        .querySelector<HTMLButtonElement>(
          `button[aria-label="${translate('gallery.videoReview.backgroundSolid')}"]`
        )!
        .click();
    });
    expect(test.raw().composition!.points[0]).not.toHaveProperty('background');
    expect(test.history()).toHaveLength(historyCount);
    await act(async () => customButton()!.click());
    expect(inheritButton()?.getAttribute('aria-pressed')).toBe('false');
    expect(customButton()?.getAttribute('aria-pressed')).toBe('true');
    expect(test.raw().composition!.points[0]?.background).toEqual({ enabled: false });
    expect(inheritButton()?.getAttribute('aria-description')).toBeNull();
    expect(inheritButton()?.title).not.toBe(hint);
    expect(test.host.textContent).not.toContain(hint);
    expect(inspector()).toBeTruthy();
    expect(fieldset()?.disabled).toBe(false);
    await act(async () => inheritButton()!.click());
    expect(inheritButton()?.getAttribute('aria-pressed')).toBe('true');
    expect(inheritButton()?.getAttribute('aria-description')).toBe(hint);
    expect(test.raw().composition!.points[0]).not.toHaveProperty('background');
    expect(inspector()).toBeTruthy();
    expect(fieldset()?.disabled).toBe(true);
  } finally {
    await test.dispose();
  }
});

it('selects one timeline range containing two clips and undoes the assignment', async () => {
  const test = await mount(false, undefined, false, true);
  try {
    await test.click('[data-base=screen]');
    await test.click('[role="tab"][aria-controls$="-sequence-fragment"]');
    const label = translate('gallery.videoReview.fragmentRange');
    const option =
      translate('gallery.videoReview.fragmentMontage')
        .replace('{track}', translate('gallery.videoReview.sequenceTrack').replace('{number}', '1'))
        .replace('{count}', '2') + ' · 0:05.000 – 0:07.000';
    await test.choose(label, option);
    expect(test.raw().composition?.initial.items[0]?.fragment?.montage?.clips).toHaveLength(2);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.raw().composition).toBeUndefined();
  } finally {
    await test.dispose();
  }
});

it('keeps Auto on repeated full frame and can still leave a carousel', async () => {
  const test = await mount();
  try {
    const full = translate('gallery.videoReview.webcamPlacement_full');
    await test.click('[data-base=screen]');
    await test.layout(full);
    await test.choose(
      translate('gallery.videoReview.sequenceFullVideo'),
      translate('gallery.videoReview.sequenceAuto')
    );
    const count = test.history().length;
    await test.layout(full);
    expect(test.raw().composition?.initial).toMatchObject({ automatic: true, soloId: null });
    expect(test.history()).toHaveLength(count);
    await test.layout(translate('gallery.videoReview.carousel'));
    expect(test.raw().composition?.initial.carousel).toBeDefined();
    await test.layout(full);
    expect(test.raw().composition?.initial.carousel).toBeUndefined();
    expect(test.raw().composition?.initial.soloId).toBe('screen');
  } finally {
    await test.dispose();
  }
});

it('protects the locked composition while keeping inspector navigation available', async () => {
  const test = await mount(false, undefined, false, false, false, { compositionLocked: true });
  try {
    await test.click('[data-base=screen]');
    const add = test.host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.sequenceAddPoint')}"]`
    )!;
    expect(add.matches(':disabled')).toBe(true);
    await test.click('[role="tab"][aria-controls$="-sequence-video"]');
    const mirror = test.host.querySelector(
      `input[aria-label="${translate('gallery.videoReview.sequenceBorder')}"]`
    );
    expect(mirror?.matches(':disabled')).toBe(true);
  } finally {
    await test.dispose();
  }
});

it('uses the longer transition when adding a carousel key manually', async () => {
  const test = await mount(true);
  try {
    await test.click('[data-base=screen]');
    await test.layout(translate('gallery.videoReview.carousel'));
    await test.button('sequencePosition');
    expect(test.raw().composition!.points[0]?.transition).toEqual({
      type: 'ease-in-out',
      duration: 1.5,
    });
  } finally {
    await test.dispose();
  }
});

it('generates carousel keys for the chosen presentation and undoes them as a group', async () => {
  const test = await mount(true);
  try {
    await test.click('[data-base=screen]');
    await test.layout(translate('gallery.videoReview.carousel'));
    const depth = () =>
      test.host.querySelector(
        `input[aria-label="${translate('gallery.videoReview.carousel_depth')}"]`
      );
    await test.named(translate('gallery.videoReview.carousel_strip'));
    expect(depth()).toBeNull();
    await test.named(translate('gallery.videoReview.carousel_orbit'));
    expect(depth()).not.toBeNull();
    await test.disclosure(translate('gallery.videoReview.carouselExtra'));
    await test.disclosure(translate('gallery.videoReview.sequenceVideoStyle'));
    expect(
      test.host
        .querySelector(`button[aria-label="${translate('gallery.videoReview.carouselRemove')}"]`)
        ?.closest('details:not([open]),[hidden]')
    ).toBeNull();
    await test.disclosure(translate('gallery.videoReview.carouselSequence'));
    await test.named(translate('gallery.videoReview.carouselGenerate'));
    const points = test.raw().composition!.points;
    expect(points.length).toBeGreaterThan(1);
    expect(points[0]?.time).toBe(3);
    expect(points.every((key) => key.carousel?.mode === 'orbit')).toBe(true);
    for (const point of points)
      expect(point.transition).toEqual({ type: 'ease-in-out', duration: 1.5 });
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.raw().composition?.points).toEqual([]);
    expect(test.raw().composition?.initial.carousel?.mode).toBe('orbit');
  } finally {
    await test.dispose();
  }
});

it.each(['window', 'pair', 'column', 'carousel'] as const)(
  'adds independent fragments to %s without changing timeline sources',
  async (layout) => {
    const test = await mount();
    try {
      await test.click('[data-base=screen]');
      const labels = {
        window: 'sequenceLayoutWindow',
        pair: 'sequenceLayoutPair',
        column: 'sequenceLayoutColumn',
        carousel: 'carousel',
      } as const;
      await test.layout(translate(`gallery.videoReview.${labels[layout]}`));
      const tracks = test.raw().tracks;
      await test.click('[role="tab"][aria-controls$="-sequence-fragment"]');
      await test.choose(
        translate('gallery.videoReview.fragmentMode'),
        translate('gallery.videoReview.fragment_fragment')
      );
      await test.choose(
        translate('gallery.videoReview.fragmentPlayback'),
        translate('gallery.videoReview.fragment_repeat')
      );
      await test.choose(
        translate('gallery.videoReview.fragmentMode'),
        translate('gallery.videoReview.fragment_fragment')
      );
      await test.named(translate('gallery.videoReview.fragmentAdd'));
      const composition = test.raw().composition!;
      const added = composition.slots![0]!;
      expect(composition.initial.items.find((item) => item.id === added)?.fragment?.mode).toBe(
        'repeat'
      );
      expect(test.raw().tracks).toEqual(tracks);
      if (layout === 'carousel') expect(composition.initial.carousel?.ids).toContain(added);
      await test.choose(
        translate('gallery.videoReview.fragmentMode'),
        translate('gallery.videoReview.fragment_still')
      );
      expect(
        test.raw().composition!.initial.items.find((item) => item.id === added)?.fragment?.mode
      ).toBe('still');
      await test.named(translate('gallery.videoReview.fragmentRemove'));
      expect(test.raw().composition?.slots ?? []).not.toContain(added);
      expect(test.raw().tracks).toEqual(tracks);
    } finally {
      await test.dispose();
    }
  }
);

it('identifies the track blocking fragment actions and restores them after unlocking', async () => {
  const test = await mount();
  try {
    await test.click('[data-base=screen]');
    await test.click('[role="tab"][aria-controls$="-sequence-fragment"]');
    const add = translate('gallery.videoReview.fragmentAdd');
    const remove = translate('gallery.videoReview.fragmentRemove');
    await test.named(add);
    const lock = (locked: boolean) =>
      act(async () => {
        await test.session.commitSequence({ kind: 'lock', trackId: 'C', locked });
      });
    const action = (label: string) =>
      test.host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    const message = translate('gallery.videoReview.trackEditBlocked');
    await lock(true);
    expect(action(add).disabled).toBe(true);
    expect(action(remove).disabled).toBe(true);
    const track = translate('gallery.videoReview.sequenceTrack').replace('{number}', '2');
    expect(test.host.textContent).toContain(track + ' · ' + message);
    await lock(false);
    expect(test.host.textContent).not.toContain(message);
    expect(action(add).disabled).toBe(false);
    expect(action(remove).disabled).toBe(false);
  } finally {
    await test.dispose();
  }
});

it('can switch an individual clip to another file and return to timeline playback', async () => {
  const test = await mount(true);
  try {
    await test.click('[data-base=screen]');
    await test.click('[role="tab"][aria-controls$="-sequence-fragment"]');
    await test.choose(
      translate('gallery.videoReview.fragmentRange'),
      translate('gallery.videoReview.sequenceTrack').replace('{number}', '1') +
        ' · 0:05.000 – 0:07.000'
    );
    const current = () =>
      test.raw().composition?.initial.items.find((item) => item.id === 'screen')?.fragment;
    expect(current()).toMatchObject({ start: 5, end: 7 });
    await test.named(translate('gallery.videoReview.fragmentFile'));
    const file = [...document.querySelectorAll<HTMLButtonElement>('[role=option]')].at(-1)!;
    await act(async () => file.click());
    expect(current()).toMatchObject({ sourceId: 'D', start: 0, end: 20 });
    await test.choose(
      translate('gallery.videoReview.fragmentMode'),
      translate('gallery.videoReview.fragment_timeline')
    );
    expect(current()).toBeFalsy();
  } finally {
    await test.dispose();
  }
});

it('offers only the card counts supported by the carousel members', async () => {
  const test = await mount(false, undefined, false, false, false, { allSections: true });
  try {
    await test.click('[data-base=screen]');
    await test.layout(translate('gallery.videoReview.carousel'));
    const label = translate('gallery.videoReview.carouselVisible');
    const group = `[role="group"][aria-label="${label}"]`;
    expect(test.host.querySelector(group)).toBeNull();
    const add = translate('gallery.videoReview.fragmentAdd');
    await test.named(add);
    await test.named(add);
    expect(test.host.querySelector(`${group} button[aria-label="7"]`)).toBeNull();
    await test.click(`${group} button[aria-label="3"]`);
    expect(test.raw().composition!.initial.carousel?.visible).toBe(3);
    await test.named(add);
    await test.named(add);
    await test.click(`${group} button[aria-label="7"]`);
    expect(test.raw().composition!.initial.carousel?.visible).toBe(7);
  } finally {
    await test.dispose();
  }
});

it('edits carousel order, membership and direction independently of the timeline', async () => {
  const test = await mount();
  try {
    await test.click('[data-base=screen]');
    await test.layout(translate('gallery.videoReview.carousel'));
    const carousel = () => test.raw().composition!.initial.carousel!;
    const first = translate('gallery.videoReview.sequenceTrack').replace('{number}', '1');
    await test.named(translate('gallery.videoReview.carouselVertical'));
    await test.choose(
      translate('gallery.videoReview.carouselDirection'),
      translate('gallery.videoReview.carousel_backward')
    );
    await test.named(translate('gallery.videoReview.carouselLoop'));
    expect(carousel()).toMatchObject({ vertical: true, loop: false, direction: 'backward' });
    await test.disclosure(translate('gallery.videoReview.carouselExtra'));
    await test.named(test.stepLabel(translate('gallery.videoReview.carouselPlace'), 'increase'));
    expect(carousel().ids[1]).toBe('screen');
    await test.named(translate('gallery.videoReview.carouselRemove'));
    expect(carousel().ids).not.toContain('screen');
    await test.choose(translate('gallery.videoReview.carouselAdd'), first);
    await test.choose(translate('gallery.videoReview.carouselCenter'), first);
    expect(carousel().centerId).toBe('screen');
    expect(carousel().ids.at(-1)).toBe('screen');
  } finally {
    await test.dispose();
  }
});

function expectLayerOptionsAfter(section: Element, lastAppearanceLabel: string) {
  const last = section.querySelector(`[aria-label="${lastAppearanceLabel}"]`)!;
  const blend = section.querySelector(
    `button[aria-label="${translate('gallery.videoReview.layerBlend')}"]`
  )!;
  const mask = [...section.querySelectorAll('summary')].find(
    (summary) => summary.textContent?.trim() === translate('gallery.videoReview.layer_mask')
  );
  expect(last.compareDocumentPosition(blend)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(blend.compareDocumentPosition(mask!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
}

it('changes grid flow, spacing and per-video decoration without replacing the video', async () => {
  const test = await mount();
  try {
    await test.click('[data-base=screen]');
    await test.layout(translate('gallery.videoReview.sequenceLayoutGrid'));
    await test.choose(
      translate('gallery.videoReview.gridLast'),
      translate('gallery.videoReview.grid_center')
    );
    await test.named(test.stepLabel(translate('gallery.videoReview.gridCount'), 'decrease'));
    expect(test.tracks()[0]!.position).toMatchObject({ lastRow: 'center', gridColumns: 1 });
    await test.named(translate('gallery.videoReview.sequenceRows'));
    expect(test.tracks()[0]!.position.gridFlow).toBe('rows');
    await test.disclosure(translate('gallery.videoReview.sequenceSpacing'));
    expect(
      test.host
        .querySelector(
          `button[aria-label="${translate('gallery.videoReview.sequenceResetSpacing')}"]`
        )
        ?.closest('.sniptale-disclosure-shell')
        ?.getAttribute('data-level')
    ).toBe('section');
    await test.stepField(translate('gallery.videoReview.sequenceOuterPadding'), 'increase');
    await test.stepField(translate('gallery.videoReview.sequenceVideoGap'), 'increase');
    expect(test.raw().composition?.initial.padding).toBeGreaterThan(0);
    await test.named(translate('gallery.videoReview.sequenceResetSpacing'));
    expect(test.raw().composition?.initial.padding).toBeUndefined();
    await test.click('[role="tab"][aria-controls$="-sequence-video"]');
    await test.named(translate('gallery.videoReview.sequenceFit'));
    const resetDecoration = () =>
      test.host.querySelector<HTMLButtonElement>(
        `button[aria-label="${translate('gallery.videoReview.sequenceDecorationReset')}"]`
      );
    expect(resetDecoration()?.disabled).toBe(true);
    await test.stepField(translate('gallery.videoReview.sequenceBorder'), 'increase');
    expect(resetDecoration()?.disabled).toBe(false);
    await test.named(translate('gallery.videoReview.sequenceApplyAll'));
    const items = () => test.raw().composition!.initial.items;
    expect(items().filter((item) => item.border?.width === 1)).toHaveLength(3);
    const reset = resetDecoration()!;
    const header = reset.closest('.sniptale-disclosure-header')!;
    const summary = header.querySelector('summary')!;
    expect(summary.textContent).toBe(translate('gallery.videoReview.sequenceVideoStyle'));
    expect(reset.title).toBe(translate('gallery.videoReview.sequenceDecorationReset'));
    expect(reset.textContent).toBe('');
    expect(reset.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    await test.disclosure(translate('gallery.videoReview.sequenceVideoStyle'));
    expect(summary.closest('details')?.open).toBe(false);
    reset.focus();
    await test.named(translate('gallery.videoReview.sequenceDecorationReset'));
    expect(document.activeElement).toBe(summary);
    expect(summary.closest('details')?.open).toBe(false);
    expect(items().find((item) => item.id === 'screen')?.border).toBeUndefined();
    expect(items().find((item) => item.id === 'C')?.border?.width).toBe(1);
    expect(resetDecoration()?.disabled).toBe(true);
  } finally {
    await test.dispose();
  }
});

it('adds another window from the underlying track without removing picture-in-picture', async () => {
  const test = await mount();
  try {
    await test.click('[data-base=C]');
    await test.layout(translate('gallery.videoReview.sequenceLayoutWindow'));
    await test.click('[data-base=screen]');
    await test.click('[role="tab"][aria-controls$="-sequence-fragment"]');
    await test.named(translate('gallery.videoReview.fragmentAdd'));
    const scene = test.raw().composition!;
    const item = (id: string) => scene.initial.items.find((entry) => entry.id === id);
    expect(item(scene.slots![0]!)?.position?.layout.kind).toBe('window');
    expect(item('C')?.hidden).not.toBe(true);
  } finally {
    await test.dispose();
  }
});

it('bounds unselected montages by the first and last uncut clips', async () => {
  const test = await mount(false, undefined, false, 'trimmed');
  try {
    await test.click('[data-base=screen]');
    await test.click('[role="tab"][aria-controls$="-sequence-fragment"]');
    await test.named(translate('gallery.videoReview.fragmentClip'));
    const first = document.querySelector<HTMLButtonElement>('[role=option]')!;
    await act(async () => first.click());
    expect(test.raw().composition?.initial.items[0]?.fragment).toMatchObject({ start: 2, end: 12 });
  } finally {
    await test.dispose();
  }
});

it('can pick a still beyond the old out point inside a captured clip', async () => {
  const test = await mount(false, undefined, false, true);
  try {
    await test.click('[data-base=screen]');
    await test.click('[role="tab"][aria-controls$="-sequence-fragment"]');
    await test.named(translate('gallery.videoReview.fragmentRange'));
    const first = document.querySelector<HTMLButtonElement>('[role=option]')!;
    await act(async () => first.click());
    await test.choose(
      translate('gallery.videoReview.fragmentMode'),
      translate('gallery.videoReview.fragment_still')
    );
    await test.named(test.stepLabel(translate('gallery.videoReview.fragmentIn'), 'increase'));
    expect(test.raw().composition?.initial.items[0]?.fragment).toMatchObject({
      start: 5.01,
      end: 20,
      mode: 'still',
    });
  } finally {
    await test.dispose();
  }
});

it('retains the only virtual picture-in-picture window when adding another from the base', async () => {
  const test = await mount();
  try {
    const fragment = { sourceId: 'A', start: 2, end: 6, mode: 'hold' as const };
    const position = {
      layout: { kind: 'window' as const },
      placement: { x: 0.6, y: 0.6, width: 0.36, height: 0.36 },
    };
    await act(async () => {
      for (const trackId of ['C', 'D'])
        await test.session.commitSequence({ kind: 'delete-track', trackId });
      await test.session.commitSequence({
        kind: 'composition',
        value: {
          slots: ['slot-1'],
          initial: { soloId: null, items: [{ id: 'slot-1', hidden: false, position, fragment }] },
          points: [],
        },
      });
    });
    const base = test.raw().tracks;
    expect(base.map((track) => track.id)).toEqual(['screen']);
    await test.click('[data-base=screen]');
    await test.click('[role="tab"][aria-controls$="-sequence-fragment"]');
    await test.named(translate('gallery.videoReview.fragmentAdd'));
    const next = test.raw().composition!;
    expect(next.slots).toHaveLength(2);
    expect(next.initial.items.find((item) => item.id === 'slot-1')).toMatchObject({
      hidden: false,
      position,
      fragment,
    });
    expect(next.initial.items.find((item) => item.id === next.slots![1])).toMatchObject({
      hidden: false,
      position: { layout: { kind: 'window' } },
    });
    expect(test.tracks()[0]!.position.layout.kind).toBe('full');
    expect(test.raw().tracks).toEqual(base);
  } finally {
    await test.dispose();
  }
});

it('edits the webcam base and key separately from the screen', async () => {
  const test = await mount(false, undefined, false, false, true);
  const camera = () => test.raw().tracks.find((item) => item.id === 'C')!.webcam!;
  try {
    const before = test.raw().composition;
    await test.click('[data-layer=C]');
    await test.named(translate('gallery.videoReview.presenterSide'));
    expect(camera().position.split).toBe('right');
    await test.button('sequencePosition');
    expect(camera().positions[0]?.time).toBe(5);
    await test.named(translate('gallery.videoReview.webcamPlacement_full'));
    expect(camera().positions[0]?.layout.kind).toBe('full');
    await test.named(translate('gallery.videoReview.presenterHidden'));
    expect(camera().positions[0]?.cameraHidden).toBe(true);
    await test.named(translate('gallery.videoReview.sequenceLayoutWindow'));
    expect(camera().positions[0]?.cameraHidden).toBe(false);
    expect(camera().position.split).toBe('right');
    expect(test.raw().composition).toEqual(before);
  } finally {
    await test.dispose();
  }
});

it('recovers from a missing point, edits timing durations, background fills and combined target', async () => {
  const onBackground = vi.fn();
  const onPreview = vi.fn();
  const test = await mount(false, undefined, false, false, false, {
    allSections: true,
    inspector: { failed: true, onBackground, onPreview },
  });
  try {
    await test.click('[data-layer=C]');
    expect(test.host.querySelector('[role=alert]')?.textContent).toBe(
      translate('gallery.videoReview.backgroundImportFailed')
    );
    await test.named(translate('gallery.videoReview.backgroundSolid'));
    expect(onBackground).toHaveBeenLastCalledWith(
      expect.objectContaining({
        enabled: true,
        type: 'solid',
        layout: { padding: 0, cornerRadius: 0 },
      })
    );

    await test.click('[data-missing]');
    await test.named(translate('gallery.videoReview.sequenceNoPoint'));
    expect(
      test.host.querySelector('[data-ui="gallery.videoReview.sequenceLayout"]')
    ).not.toBeNull();

    await test.button('sequencePosition');
    await test.render(10);
    await test.button('sequencePosition');
    const bgInherit =
      '[data-background-inheritance-mode] button[aria-label="' +
      translate('gallery.videoReview.sequenceDefaultLayout') +
      '"]';
    const bgCustom =
      '[data-background-inheritance-mode] button[aria-label="' +
      translate('gallery.videoReview.styleModeCustom') +
      '"]';
    await test.click(bgCustom);
    await test.named(translate('gallery.videoReview.backgroundSolid'));
    expect(test.raw().composition!.points[1]?.background).toMatchObject({
      enabled: true,
      type: 'solid',
    });

    await test.stepField(translate('gallery.videoReview.webcamPositionTime'), 'increase');
    expect(test.raw().composition!.points[1]?.time).toBeCloseTo(10.01);
    await test.stepField(translate('gallery.videoReview.webcamTransitionDuration'), 'increase');
    expect(test.raw().composition!.points[1]?.transition.duration).toBeCloseTo(0.65);

    const bgTransition = translate('gallery.videoReview.sequenceBackgroundTransition');
    await test.choose(bgTransition, translate('gallery.videoReview.webcamInstant'));
    await test.choose(bgTransition, translate('gallery.videoReview.webcamSmooth'));
    await test.stepField(translate('gallery.videoReview.sequenceBackgroundDuration'), 'increase');
    expect(test.raw().composition!.points[1]?.backgroundTransition).toEqual({
      type: 'ease-in-out',
      duration: 0.35,
    });

    await test.click(bgInherit);
    expect(test.raw().composition!.points[1]).not.toHaveProperty('background');
    expect(test.raw().composition!.points).toHaveLength(2);

    const count = test.history().length;
    await test.layout(translate('gallery.videoReview.carousel'));
    expect(test.history()).toHaveLength(count + 1);
    await test.layout(translate('gallery.videoReview.carousel'));
    expect(test.history()).toHaveLength(count + 1);
  } finally {
    await test.dispose();
    // The paint catalog reports load failures in separate React roots.
    await act(async () => hideAllToasts());
  }
  const hosts = document.querySelectorAll('[data-ui="shared.toast.host"]');
  expect([...hosts].map((host) => host.textContent)).toEqual([]);
  expect(onPreview).toHaveBeenCalledWith(null);
});

it('brings a window to front, isolates it alone, and updates appearance and border color', async () => {
  const test = await mount();
  try {
    await test.click('[data-layer=C]');
    await test.layout(translate('gallery.videoReview.sequenceLayoutWindow'));
    await test.click('[role="tab"][aria-controls$="-sequence-video"]');
    await test.named(translate('gallery.videoReview.sequenceToFront'));
    expect(test.raw().composition?.initial.order?.at(-1)).toBe('C');

    await test.named(translate('gallery.videoReview.sequenceFill'));
    expect(test.raw().composition?.initial.items.find((item) => item.id === 'C')?.fit).toBe(
      'cover'
    );

    await test.named(translate('gallery.videoReview.sequenceShowAlone'));
    expect(test.raw().composition?.initial.soloId).toBe('C');

    await test.choose(
      translate('videoEditor.sidebar.cameraShape'),
      translate('videoEditor.sidebar.cameraShapeSoft')
    );
    expect(
      test.raw().composition?.initial.items.find((item) => item.id === 'C')?.decoration?.appearance
        .shape
    ).toBe('soft');

    await test.stepField(translate('gallery.videoReview.sequenceBorder'), 'increase');
    await test.click('[data-ui="shared.ui.color-selector.value-trigger"]');
    const colorInput = test.host.querySelector<HTMLInputElement>(
      '[data-ui="shared.ui.color-selector.value-editor"] input'
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        colorInput,
        '#112233'
      );
      colorInput.dispatchEvent(new Event('input', { bubbles: true }));
      colorInput.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      );
    });
    expect(test.raw().composition?.initial.items.find((item) => item.id === 'C')?.border).toEqual({
      width: 1,
      color: '#112233',
    });
  } finally {
    await test.dispose();
  }
});

it('keeps camera key selection available when placement is collapsed in the list', async () => {
  const test = await mount(false, undefined, false, false, true, { allSections: true });
  try {
    await test.click('[data-layer=C]');
    await test.button('sequencePosition');
    const position = translate('gallery.videoReview.webcamPosition');
    await test.disclosure(position);
    const time = translate('gallery.videoReview.webcamPositionTime');
    const field = test.host.querySelector(`input[aria-label="${time}"]`);
    expect(field?.closest('details')?.open).toBe(true);
    const count = test.history().length;
    await test.choose(position, translate('gallery.videoReview.webcamBasePosition'));
    await test.disclosure(position);
    const transition = translate('gallery.videoReview.webcamTransition');
    expect(test.host.querySelector(`button[aria-label="${transition}"]`)).toBeNull();
    expect(test.history()).toHaveLength(count);
  } finally {
    await test.dispose();
  }
});

it('edits presenter placement, split options, key timing, crop and appearance', async () => {
  const release = vi.fn();
  const read = vi.fn().mockResolvedValue({ url: 'blob:presenter' });
  const bind = vi.fn().mockReturnValue({ read, release });
  const preview = vi
    .spyOn(await import('./webcam-crop-preview'), 'ReviewWebcamCropPreview')
    .mockReturnValue(<div data-crop-preview="" />);
  const test = await mount(false, bind, false, false, true);
  const camera = () => test.raw().tracks.find((item) => item.id === 'C')!.webcam!;
  try {
    await test.click('[data-layer=C]');
    const placement = test.host.querySelector('[data-section="webcam-placement"]')!;
    expect(placement.querySelector(':scope > details')).toBeNull();
    const position = translate('gallery.videoReview.webcamPosition');
    const selector = `button[aria-label="${position}"][aria-haspopup="listbox"]`;
    expect(test.host.querySelector(selector)).toBeNull();
    const initialWidth = camera().position.placement.width;
    await test.stepField(translate('gallery.videoReview.webcam_width'), 'increase');
    expect(camera().position.placement.width).toBeGreaterThan(initialWidth);

    await test.named(translate('gallery.videoReview.presenterSide'));
    await test.choose(
      translate('gallery.videoReview.webcamSplit'),
      translate('gallery.videoReview.webcamSplit_left')
    );
    await test.named('1/4');
    expect(camera().position.split).toBe('left');
    expect(camera().position.splitFraming?.ratio).toBe('1/4');

    await test.click('[role="tab"][aria-controls$="-webcam-appearance"]');
    expect(test.host.textContent).toContain(
      translate('gallery.videoReview.webcamWindowAppearanceHint')
    );
    await test.click('[role="tab"][aria-controls$="-webcam-placement"]');
    const timing = '[role="tab"][aria-controls$="-webcam-position-timing"]';
    expect(test.host.querySelector(timing)).toBeNull();
    await test.button('sequencePosition');
    const count = test.history().length;
    await test.click(timing);
    expect(test.history()).toHaveLength(count);
    await test.stepField(translate('gallery.videoReview.webcamPositionTime'), 'increase');
    expect(camera().positions[0]?.time).toBeCloseTo(5.01);
    await test.stepField(translate('gallery.videoReview.webcamTransitionDuration'), 'increase');
    expect(camera().positions[0]?.transition.duration).toBeCloseTo(0.65);
    await test.choose(
      translate('gallery.videoReview.webcamTransition'),
      translate('gallery.videoReview.webcamInstant')
    );
    expect(camera().positions[0]?.transition).toEqual({ type: 'none', duration: 0.65 });
    expect(test.host.querySelector(selector)).not.toBeNull();
    const duration = translate('gallery.videoReview.webcamTransitionDuration');
    expect(test.host.querySelector(`input[aria-label="${duration}"]`)).toBeNull();
    await test.choose(
      translate('gallery.videoReview.webcamTransition'),
      translate('videoEditor.sidebar.cameraTransitionShrink')
    );
    expect(camera().positions[0]?.transition).toEqual({ type: 'shrink', duration: 0.65 });
    expect(test.host.querySelector(`input[aria-label="${duration}"]`)).not.toBeNull();

    await test.click('[role="tab"][aria-controls$="-webcam-crop"]');
    expect(test.host.querySelector('[data-crop-preview]')).not.toBeNull();
    expect(test.host.querySelector('[data-crop-preview]')?.parentElement?.className).toContain(
      'sniptale-inspector-columns'
    );

    await test.click('[role="tab"][aria-controls$="-webcam-appearance"]');
    await test.stepField(translate('gallery.videoReview.webcamShadow'), 'increase');
    expect(camera().decoration.shadow?.intensity).toBe(1);
    expectLayerOptionsAfter(
      test.host.querySelector('[data-section="webcam-appearance"]')!,
      translate('gallery.videoReview.webcamShadow')
    );
  } finally {
    preview.mockRestore();
    await test.dispose();
  }

  const plainView = await mount(false, undefined, false, false, true);
  try {
    await plainView.click('[data-layer=C]');
    await plainView.click('[role="tab"][aria-controls$="-webcam-crop"]');
    expect(plainView.host.querySelector('.sniptale-inspector-columns')).toBeNull();
    expect(plainView.host.querySelector('.sniptale-parameter-stack')).not.toBeNull();
  } finally {
    await plainView.dispose();
  }
});

it('omits the range-hide button without a selected range while keeping hidden ranges reversible', async () => {
  const test = await mount(false, undefined, false, 'trimmed');
  try {
    expect(
      test.host.querySelector(`[aria-label="${translate('gallery.videoReview.webcamHideRange')}"]`)
    ).toBeNull();
    await act(async () => {
      await test.session.commitSequence({
        kind: 'hidden',
        trackId: 'screen',
        before: null,
        after: { start: 3, end: 5 },
      });
    });
    expect(
      test.host.querySelector(`[aria-label="${translate('gallery.videoReview.webcamHideRange')}"]`)
    ).toBeNull();
    const jump = [...test.host.querySelectorAll<HTMLButtonElement>('button')].find((item) =>
      item.textContent?.includes('0:03')
    );
    expect(jump).toBeDefined();
    await act(async () => jump!.click());
    expect(test.time()).toBe(3);
    await test.named(translate('gallery.videoReview.sequenceShowVideo'));
    expect(test.tracks()[0]?.hidden).toEqual([]);
  } finally {
    await test.dispose();
  }
});

it('keeps spacing, order and automatic keys independent in the video inspector', async () => {
  const test = await mount(false, undefined, false, false, false, { allSections: true });
  try {
    await test.click('[data-base=screen]');
    await test.layout(translate('gallery.videoReview.carousel'));
    await test.disclosure(translate('gallery.videoReview.sequenceSpacing'));
    await test.disclosure(translate('gallery.videoReview.carouselExtra'));
    const generator = translate('gallery.videoReview.carouselSequence');
    await test.disclosure(generator);
    await test.stepField(translate('gallery.videoReview.carouselInterval'), 'increase');
    await test.disclosure(generator);
    await test.disclosure(generator);
    const interval = test.host.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('gallery.videoReview.carouselInterval')}"]`
    );
    expect(interval?.closest('details:not([open]), [hidden]')).toBeNull();
    expect(Number(interval?.value)).toBe(3.1);
    expect(
      test.host
        .querySelector(
          `input[aria-label="${translate('gallery.videoReview.sequenceOuterPadding')}"]`
        )
        ?.closest('details:not([open]), [hidden]')
    ).toBeNull();
    expect(
      test.host
        .querySelector(`button[aria-label="${translate('gallery.videoReview.carouselRemove')}"]`)
        ?.closest('details:not([open]), [hidden]')
    ).toBeNull();

    const videoSection = test.host.querySelector('[data-section="sequence-video"]')!;
    expectLayerOptionsAfter(videoSection, translate('gallery.videoReview.sequenceDecorationReset'));
    expect(
      [...videoSection.querySelectorAll('summary > h3')].map((heading) =>
        heading.textContent?.trim()
      )
    ).toEqual([
      translate('gallery.videoReview.sequenceVideoFrame'),
      translate('gallery.videoReview.sequenceVideoStyle'),
      translate('gallery.videoReview.layerTrack'),
    ]);
    const blend = videoSection.querySelector(
      `button[aria-label="${translate('gallery.videoReview.layerBlend')}"]`
    );
    const layer = blend?.closest('details');
    expect(layer?.querySelector('h3')?.textContent).toBe(
      translate('gallery.videoReview.layerTrack')
    );
    expect(
      layer?.querySelector(
        '[aria-label="' + translate('gallery.videoReview.sequenceDecorationReset') + '"]'
      )
    ).toBeNull();
    expect(
      videoSection.querySelector(
        `[role="group"][aria-label="${translate('gallery.videoReview.sequenceVideo')}"]`
      )
    ).toBeNull();
    const reset = () =>
      videoSection.querySelector<HTMLButtonElement>(
        `button[aria-label="${translate('gallery.videoReview.sequenceDecorationReset')}"]`
      );
    expect(reset()?.disabled).toBe(true);
    await test.stepField(translate('gallery.videoReview.sequenceBorder'), 'increase');
    expect(reset()?.disabled).toBe(false);
    expect(
      videoSection.querySelector('[data-ui="shared.ui.compact-inspector.color-field"]')?.textContent
    ).toContain(translate('gallery.videoReview.borderColor'));
    const header = reset()?.closest('.sniptale-disclosure-header');
    expect(header?.querySelector('h3')?.textContent).toBe(
      translate('gallery.videoReview.sequenceVideoStyle')
    );
    await test.named(translate('gallery.videoReview.sequenceDecorationReset'));
    expect(header?.querySelector('details')?.open).toBe(true);
    expect(reset()?.disabled).toBe(true);
  } finally {
    await test.dispose();
  }
});

it('matches the webcam lane label unless the user named the track', () => {
  const track = { id: 'camera', webcam: { enabled: true } };
  const name = (entry: typeof track & { name?: string }) =>
    trackName(
      { sequence: { tracks: [entry] } } as unknown as Parameters<typeof trackName>[0],
      entry.id
    );
  expect(name(track)).toBe(translate('gallery.videoReview.webcam'));
  expect(name({ ...track, name: 'Presenter' })).toBe('Presenter');
  expect(name({ ...track, webcam: { enabled: false } })).toBe(
    translate('gallery.videoReview.sequenceTrack').replace('{number}', '1')
  );
});

it('returns the active clip to automatic composition fit without losing its crop or scale', async () => {
  const view = await mount();
  try {
    const crop = { x: 0.125, y: 0, width: 0.75, height: 1 };
    const value = { fit: 'cover' as const, crop, basis: crop, scale: 0.75 };
    await act(async () => {
      await view.session.commitSequence({
        kind: 'clip-framing',
        changes: [{ clipId: 'a1', value }],
      });
    });
    const scene = view.raw().composition;
    await view.click('[data-base=screen]');
    await view.click('[role="tab"][aria-controls$="-sequence-video"]');
    const notice = translate('gallery.videoReview.framingOverride');
    expect(view.host.textContent).toContain(notice);
    await view.named(translate('gallery.videoReview.framingRestoreAuto'));
    expect(view.host.textContent).not.toContain(notice);
    expect(view.raw().tracks[0]!.clips[0]!.framing).toEqual({ crop, scale: 0.75 });
    expect(view.raw().composition).toEqual(scene);
    await act(async () => {
      await view.session.history('undo');
    });
    expect(view.raw().tracks[0]!.clips[0]!.framing).toEqual(value);
  } finally {
    await view.dispose();
  }
});
