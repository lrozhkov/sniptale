// @vitest-environment jsdom
import { act, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { editSequence } from '../../features/video/review/montage/commands';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { ReviewSequencePositionButton } from './sequence-position';
import { ReviewSequencePositionLane } from './sequence-position';
import { BaseVideoPosition, ReviewSequencePositionInspector } from './sequence-position-inspector';
import { SequenceControlsContext, useReviewSequenceControls } from './sequence-controls';
import type { LoadedReview } from './use-session';
import { translate } from '../../platform/i18n';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (await import('../../platform/i18n/catalog-fixture.test-support'))
    .translateCatalogFixture,
}));

async function mount(portrait = false, bind?: NonNullable<LoadedReview['sequenceMedia']>['bind']) {
  let sequence = sequenceFixture(20);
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
      selectedObject: false,
      selectTrack: vi.fn(),
      seek: (value) => {
        time = value;
      },
      range: { start: 5, end: 7 },
    })!;
    const track = controls.track!;
    return (
      <SequenceControlsContext.Provider value={controls}>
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
            onClick={() => controls.select({ trackId: id })}
          />
        ))}
        <BaseVideoPosition key={track.id} controls={controls} track={track} />
        <ReviewSequencePositionInspector />
      </SequenceControlsContext.Provider>
    );
  }
  const render = async (target: number) => {
    time = target;
    await act(async () => root.render(<Timeline />));
  };
  await render(5);
  const tracks = () => session.getSnapshot().document.sequence!.tracks;
  const history = () => session.getSnapshot().snapshot.workspace.history;
  const click = (selector: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  const button = (key: string) => click('[data-ui="gallery.videoReview.' + key + '"]');
  const named = async (label: string, selector = 'button') => {
    const target = [...host.querySelectorAll<HTMLButtonElement>(selector)].find(
      (item) => item.getAttribute('aria-label') === label
    );
    expect(target).toBeDefined();
    await act(async () => target!.click());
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
    tracks,
    history,
    click,
    named,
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
    expect(test.tracks()[0]!.positions).toMatchObject([{ time: 5 }]);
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

it('rejects competing layouts and accepts a retry without changing private keys', async () => {
  const test = await mount();
  try {
    await test.click('[data-layer=C]');
    await test.button('sequencePosition');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    const camera = test.tracks()[1]!;
    expect(camera.positions).toMatchObject([
      { time: 5, layout: { kind: 'pair', partnerId: 'screen' } },
    ]);
    await test.click('[data-layer=D]');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    expect(test.host.querySelector('[role=alert]')?.textContent).toContain('0:05.000');
    expect(test.history()).toHaveLength(2);
    expect(test.tracks()[2]?.position.layout.kind).toBe('full');
    await test.layout(translate('gallery.videoReview.sequenceLayoutWindow'));
    expect(test.host.querySelector('[role=alert]')).toBeNull();
    expect(test.history()).toHaveLength(3);
    expect(test.tracks()[1]).toEqual(camera);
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
    await test.click('[data-layer=C]');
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
    await test.named(translate('gallery.videoReview.sequenceAddParticipant'));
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
      partnerIds: ['D', 'screen'],
    });
    await test.click('[role="tab"][aria-controls$="-sequence-timing"]');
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
    expect(tabs.getAttribute('data-variant')).toBe('track');
    expect(inspector.querySelector('h3, summary')).toBeNull();
    expect(tabs.compareDocumentPosition(navigator) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(inspector.querySelectorAll('[role=tablist]')).toHaveLength(1);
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
    await test.click('[data-base=D]');
    await test.render(7);
    const interval = () => test.host.querySelector('[data-review-position-period]')?.textContent;
    expect(interval()).toContain('0:05');
    expect(interval()).toContain('0:10');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    expect(test.tracks()[2]!.position).toEqual(base);
    expect(test.tracks()[2]!.positions.map((entry) => entry.layout.kind)).toEqual(['pair', 'full']);
    await test.click('[data-review-position-period]');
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
    const privateTrack = test.tracks()[0];
    await test.click('[data-base=screen]');
    const slots = () =>
      Array.from(test.host.querySelectorAll('[data-review-cell]'), (el) =>
        el.getAttribute('data-review-cell')
      );
    expect(slots()).toEqual(['screen', 'C']);
    await test.button('sequenceSwap');
    expect(slots()).toEqual(['C', 'screen']);
    expect(test.tracks()[0]).toEqual(privateTrack);
    expect(test.tracks()[1]!.position.split).toBe('left');
    expect(test.history()).toHaveLength(2);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(slots()).toEqual(['screen', 'C']);
    await test.layout(translate('gallery.videoReview.webcamPlacement_full'));
    expect(slots()).toEqual([]);
    expect(test.tracks()[0]).toEqual(privateTrack);
  } finally {
    await test.dispose();
  }
});

it('adds a point from the other participant without hiding its private key', async () => {
  const test = await mount();
  try {
    await test.click('[data-base=C]');
    await test.button('sequencePosition');
    await test.layout(translate('gallery.videoReview.sequenceLayoutPair'));
    await test.click('[data-base=screen]');
    await test.render(7);
    const original = test.tracks()[0];
    await test.button('sequencePosition');
    expect(test.tracks()[0]).toEqual(original);
    expect(test.tracks()[1]!.positions.map((entry) => [entry.time, entry.layout.kind])).toEqual([
      [5, 'pair'],
      [7, 'pair'],
    ]);
    await test.layout(translate('gallery.videoReview.sequenceLayoutWindow'));
    expect(test.tracks()[1]!.positions[1]!.layout.kind).toBe('window');
    expect(test.tracks()[0]).toEqual(original);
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
    ).toBeNull();
    await test.render(4);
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
    await test.click('[role="tab"][aria-controls$="-sequence-crop"]');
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
  } finally {
    preview.mockRestore();
    await test.dispose();
  }
});
