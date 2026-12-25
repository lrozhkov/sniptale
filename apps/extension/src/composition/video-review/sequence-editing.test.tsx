// @vitest-environment jsdom
import { act, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { createSequenceAudioPlan } from '../../features/video/review/montage/audio';
import { translate } from '../../platform/i18n';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { editSequence } from '../../features/video/review/montage/commands';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { ReviewAnchor } from '../../features/video/review/types';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { useReviewEditingTools, type ReviewEditingInput } from './use-review-editing';
import { useSequenceSelection } from './use-sequence-selection';
import {
  ReviewSequenceIntervalActions,
  ReviewSequenceClipTiming,
  ReviewSequenceEditMarkers,
  ReviewSequenceIntervalProperties,
} from './sequence-editing';

const { read, decode } = vi.hoisted(() => ({ read: vi.fn(), decode: vi.fn() }));
vi.mock('./use-sequence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./use-sequence')>()),
  useSequenceExecution: () => ({ media: { read } }),
}));
vi.mock('../../workflows/video-review/freeze-frame', () => ({ readReviewFreezeFrame: decode }));
vi.mock('./zoom-editor', () => ({ useReviewZoomEditor: () => ({}) }));
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: async (locale: 'en' | 'ru') =>
    (await import('../catalog-fixture.test-support')).loadCompositionCatalogFixture(locale),
}));

const A = sequenceFixture();
const B = { ...A.sources[0]!, id: 'B', mediaId: 'media-B', assetId: 'bytes-B', duration: 4 };
const bytes = new File(['video B'], 'B.webm', { type: 'video/webm' });
let release: (() => Promise<void>) | undefined;

function fixture(options: {
  mode?: 'basic' | 'advanced';
  time: number;
  selection?: ReviewAnchor;
  parallel?: boolean;
}) {
  const sequence = editSequence(
    A,
    {
      kind: 'insert',
      trackId: options.parallel ? 'other' : 'screen',
      newTrack: !!options.parallel,
      time: 4,
      ripple: !options.parallel,
      source: B,
    },
    () => crypto.randomUUID()
  );
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = options.mode ?? 'advanced';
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
  const current = () => session.getSnapshot().document.sequence!;
  const selection = options.selection ?? { kind: 'point', time: options.time };
  const commands = createReviewCommandFixture(() => ({
    time: options.time,
    session,
    advanced,
    duration: sequenceDuration(current()),
    document: session.getSnapshot().document,
    timelineSelection: selection,
  }));
  const invalid = vi.fn();
  const flush = vi.fn(async () => {});
  let cuts!: ReturnType<typeof useReviewEditingTools>['cuts'];
  let focus!: ReturnType<typeof useSequenceSelection>;
  function Probe() {
    const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
    focus = useSequenceSelection(state.document.sequence);
    const duration = sequenceDuration(current());
    cuts = useReviewEditingTools({
      sequence: state.document.sequence,
      sequenceSelection: focus,
      session,
      commands,
      timelineSelection: selection,
      sourceTime: options.time,
      sourceDuration: duration,
      timelineDuration: duration,
      activeSelection: { kind: 'none' },
      advancedState: { advanced, readCurrent: () => advanced, flush },
      zoom: advanced.zoom,
      edits: [],
      exporter: { phase: 'idle' },
      busy: false,
      onInvalid: invalid,
      seekResult: vi.fn(),
      setActiveSelection: vi.fn(),
      setTimelineSelection: vi.fn(),
      canStart: () => true,
      run: (action: () => Promise<unknown>) => action(),
    } as unknown as ReviewEditingInput).cuts;
    const editing = cuts.sequence!;
    const clip = editing.track?.clips.find((item) => item.id === focus.clipId);
    return (
      <>
        {selection.kind === 'range' && (
          <>
            <ReviewSequenceIntervalActions editing={editing} range={selection} />
            <ReviewSequenceIntervalProperties editing={editing} range={selection} />
          </>
        )}
        {editing.sequence.tracks.map((track) => (
          <ReviewSequenceEditMarkers key={track.id} track={track} editing={editing} />
        ))}
        {clip && <ReviewSequenceClipTiming clip={clip} editing={editing} />}
      </>
    );
  }
  release = async () => {
    await act(async () => root.unmount());
    host.remove();
    await session.dispose();
  };
  act(() => root.render(<Probe />));
  return {
    session,
    host,
    current,
    invalid,
    flush,
    editing: () => cuts,
    focus: () => focus,
    click: (button: string) =>
      act(async () =>
        host
          .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.' + button + '"]')!
          .click()
      ),
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
  read.mockImplementation(async (id: string) => ({
    source: id === 'B' ? B : A.sources[0]!,
    file: bytes,
    index: async () => ({ boundaries: id === 'B' ? [0, 1, 3, 4] : [0, 2, 4, 6, 8, 12] }),
  }));
  decode.mockResolvedValue({ frameTime: 0.99, frameDuration: 0.04 });
});
afterEach(async () => {
  await release?.();
  release = undefined;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(['basic', 'advanced'] as const)(
  'leaves a point intact in %s mode until a range is selected',
  async (mode) => {
    const view = fixture({ time: 5, mode });
    const editing = view.editing().sequence!;
    await act(async () => {
      for (const kind of ['cut', 'background', 'speed'] as const) {
        expect(editing.canApply(kind, { kind: 'point', time: 5 })).toBe(false);
        expect(await editing.toggle(kind)).toBe(false);
        expect(view.invalid).toHaveBeenLastCalledWith('selection-required');
      }
      expect(await editing.changeRangeSpeed({ start: 0, end: 2 }, ['screen'], 2, 'speed')).toBe(
        false
      );
    });
    expect(view.host.querySelector('[data-ui="gallery.videoReview.sequenceCut"]')).toBeNull();
    expect(view.flush).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(view.session.getSnapshot().snapshot.workspace.cursor).toBe(0);
    expect(sequenceDuration(view.current())).toBe(16);
    if (mode === 'advanced') {
      await act(async () => {
        await editing.changeSpeed(editing.track!.clips[1]!, 2);
      });
      expect(view.current().tracks[0]!.clips.map((clip) => clip.rate)).toEqual([1, 2, 1]);
    }
  }
);

it('keeps interval actions icon-only with an accessible name and a tooltip', () => {
  const view = fixture({ time: 7, selection: { kind: 'range', start: 5, end: 7 } });
  for (const key of ['sequenceCut', 'sequenceBackground']) {
    const button = view.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.' + key + '"]'
    )!;
    expect(button.querySelector('svg')).toBeTruthy();
    expect(button.textContent).toBe('');
    expect(button.getAttribute('aria-label')).toBeTruthy();
    expect(button.title).toBeTruthy();
  }
});

it('removes the selected tail of B, closes the seam and undoes the entire command', async () => {
  const view = fixture({ time: 7.5, selection: { kind: 'range', start: 7, end: 8 } });
  const before = view.current();
  await act(async () => {
    await view.editing().toggle('cut');
  });
  const after = view.current();
  expect(sequenceDuration(after)).toBe(15);
  expect(view.session.getSnapshot().document.edits).toEqual([]);
  expect(after.tracks[0]!.clips).toMatchObject([
    { sourceId: 'A', start: 0, sourceEnd: 4 },
    { sourceId: 'B', start: 4, sourceStart: 0, sourceEnd: 3 },
    { sourceId: 'A', start: 7, sourceStart: 4 },
  ]);
  expect(view.focus().clipId).toBeUndefined();
  expect(view.host.querySelector('[data-review-sequence-cut]')).toBeNull();
  await act(async () => {
    await view.session.history('undo');
  });
  expect(view.current()).toEqual(before);
  await act(async () => {
    await view.session.history('redo');
  });
  expect(view.current()).toEqual(after);
  expect(view.invalid).not.toHaveBeenCalled();
});

it.each(['sequenceCut', 'sequenceBackground'])(
  'applies %s to the tail and head around a vacant interval in one undo step',
  async (action) => {
    const view = fixture({ time: 3, selection: { kind: 'range', start: 3, end: 9 } });
    const middle = view.current().tracks[0]!.clips[1]!;
    await act(async () => {
      await view.session.commitSequence({
        kind: 'remove',
        trackId: 'screen',
        clipId: middle.id,
        ripple: false,
      });
    });
    const before = view.current();
    await view.click(action);
    expect(view.current().tracks[0]!.clips).toMatchObject([
      { start: 0, sourceEnd: 3 },
      { start: action === 'sequenceCut' ? 3 : 9, sourceStart: 5 },
    ]);
    await act(async () => {
      await view.session.history('undo');
    });
    expect(view.current()).toEqual(before);
  }
);

it('closes only the selected part of a gap on the selected track and undoes it once', async () => {
  const view = fixture({ time: 5, selection: { kind: 'range', start: 5, end: 7 } });
  const middle = view.current().tracks[0]!.clips[1]!;
  await act(async () => {
    await view.session.commitSequence({
      kind: 'remove',
      trackId: 'screen',
      clipId: middle.id,
      ripple: false,
    });
  });
  const before = view.current();
  expect(
    view.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.sequenceBackground"]'
    )!.disabled
  ).toBe(true);
  await view.click('sequenceCut');
  expect(view.current().tracks[0]!.clips).toEqual([
    before.tracks[0]!.clips[0],
    { ...before.tracks[0]!.clips[1], start: 6 },
  ]);
  await act(async () => {
    await view.session.history('undo');
  });
  expect(view.current()).toEqual(before);
});

it('clears material across two seams without moving the next clip or blocking insertion', async () => {
  const view = fixture({ time: 3, selection: { kind: 'range', start: 2, end: 9 } });
  const before = view.current();
  await view.click('sequenceBackground');
  expect(view.current().tracks[0]!.clips).toMatchObject([
    { sourceId: 'A', start: 0, sourceEnd: 2 },
    { sourceId: 'A', start: 9, sourceStart: 5 },
  ]);
  expect(view.host.querySelector('[data-review-sequence-cut]')).toBeNull();
  expect(sequenceDuration(view.current())).toBe(16);
  const mix = createSequenceAudioPlan(view.current());
  expect(mix(2)).toEqual([]);
  expect(mix(8.99)).toEqual([]);
  expect(mix(9)).toMatchObject([{ sourceId: 'A', sourceTime: 5 }]);
  const inserted = editSequence(
    view.current(),
    {
      kind: 'insert',
      trackId: 'screen',
      time: 3,
      ripple: false,
      newTrack: false,
      source: B,
    },
    () => crypto.randomUUID()
  );
  expect(inserted.tracks[0]!.clips.map((clip) => clip.start)).toEqual([0, 3, 9]);
  await act(async () => {
    await view.session.history('undo');
  });
  expect(view.current()).toEqual(before);
});

it('leaves time at the end even when no remaining clip reaches it', async () => {
  const view = fixture({ time: 12, selection: { kind: 'range', start: 10, end: 16 } });
  await view.click('sequenceBackground');
  expect(sequenceDuration(view.current())).toBe(16);
  expect(view.current().tracks[0]!.clips).toHaveLength(3);
  expect(view.current().tracks[0]!.clips.at(-1)).toMatchObject({ start: 8, sourceEnd: 6 });
  expect(view.invalid).not.toHaveBeenCalled();
});

it('switches the active track, snaps basic boundaries to B and leaves the first file alone', async () => {
  const view = fixture({
    time: 5.2,
    mode: 'basic',
    parallel: true,
    selection: { kind: 'range', start: 5.2, end: 7.2 },
  });
  await act(async () => view.focus().select('other'));
  await act(async () => {
    await view.editing().toggle('cut');
  });
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]![0]).toBe('B');
  expect(view.current().tracks[0]).toEqual(A.tracks[0]);
  expect(view.current().tracks[1]!.clips).toMatchObject([
    { start: 4, sourceStart: 0, sourceEnd: 1 },
    { start: 5, sourceStart: 3, sourceEnd: 4 },
  ]);
  expect(view.host.querySelector('[data-review-sequence-cut]')).toBeNull();
});

it('previews the original three intersections, commits once, and restores them on undo', async () => {
  const view = fixture({ time: 5, selection: { kind: 'range', start: 3, end: 9 } });
  expect(view.host.querySelector('dialog')).toBeNull();
  const panel = view.host.querySelector('[data-ui="gallery.videoReview.sequenceSpeed"]')!;
  expect(panel.querySelectorAll('[data-review-speed-piece]')).toHaveLength(3);
  await act(async () => panel.querySelector<HTMLButtonElement>('button[aria-haspopup]')!.click());
  const twice = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (b) => b.textContent === '2×'
  );
  await act(async () => twice!.click());
  expect(view.session.getSnapshot().snapshot.workspace.cursor).toBe(0);
  await view.click('sequenceSpeedApply');
  expect(view.host.querySelector('dialog')).toBeNull();
  expect(view.current().tracks[0]!.clips.map((clip) => clip.rate)).toEqual([1, 2, 2, 2, 1]);
  expect(view.session.getSnapshot().snapshot.workspace.cursor).toBe(1);
  await act(async () => {
    await view.session.history('undo');
  });
  expect(view.current().tracks[0]!.clips).toHaveLength(3);
});

it('pauses only the selected video and its own sound, with one control for duration', async () => {
  const view = fixture({ time: 5, parallel: true });
  const original = view.current();
  await act(async () => view.focus().select('other'));
  decode.mockResolvedValueOnce({ frameTime: 1, frameDuration: 0.04 });
  await act(async () => {
    await view.editing().addFreeze();
  });
  const after = view.current();
  expect(after.tracks[0]).toEqual(original.tracks[0]);
  expect(after.tracks[1]!.clips[0]!.holds).toMatchObject([
    { at: 1, duration: 2, shiftCamera: false, shiftAudio: true },
  ]);
  const mix = createSequenceAudioPlan(after);
  expect(mix(6)).toMatchObject([{ sourceId: 'A', sourceTime: 6 }]);
  expect(mix(7.5)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ sourceId: 'A', sourceTime: 7.5 }),
      expect.objectContaining({ sourceId: 'B', sourceTime: 1.5 }),
    ])
  );
  expect(view.host.textContent).not.toMatch(/Shift camera|Shift audio|Сдвиг камеры|Сдвиг звука/);
  await act(async () => {
    await view.session.history('undo');
  });
  expect(view.current()).toEqual(original);
});

it('refuses a missing corrected frame and stores one corrected hold without a second offset', async () => {
  const view = fixture({ time: 5 });
  const clip = view.current().tracks[0]!.clips[1]!;
  const sync = { kind: 'sync', trackId: 'screen', clipId: clip.id } as const;
  await act(async () => {
    await view.session.commitSequence({ ...sync, seconds: 1.5 });
  });
  expect(view.editing().sequence!.canFreeze).toBe(false);
  decode.mockClear();
  await act(async () => {
    await view.editing().addFreeze();
  });
  expect(decode).not.toHaveBeenCalled();
  await act(async () => {
    await view.session.commitSequence({ ...sync, seconds: 0.5 });
  });
  decode.mockResolvedValueOnce({ frameTime: 0.49, frameDuration: 0.04 });
  await act(async () => {
    await view.editing().addFreeze();
  });
  expect(decode).toHaveBeenCalledWith(bytes, 0.5, 4, expect.any(AbortSignal));
  expect(view.current().tracks[0]!.clips[1]!.holds[0]).toMatchObject({ at: 1, frameTime: 0.99 });
});

it('decodes the correct physical frame, ignores a stale result and permits a retry', async () => {
  const view = fixture({ time: 5 });
  let finish!: (value: { frameTime: number; frameDuration: number }) => void;
  decode.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  let pending!: Promise<void>;
  await act(async () => {
    pending = view.editing().addFreeze();
  });
  expect(decode).toHaveBeenCalledWith(bytes, 1, 4, expect.any(AbortSignal));
  await act(async () => {
    await view.session.commitSequence({ kind: 'split', trackId: 'screen', clipId: 'a1', time: 1 });
  });
  await act(async () => {
    finish({ frameTime: 0.99, frameDuration: 0.04 });
    await pending;
  });
  expect(view.host.querySelector('[data-review-sequence-hold]')).toBeNull();
  await act(async () => {
    await view.editing().addFreeze();
  });
  expect(view.host.querySelectorAll('[data-review-sequence-hold]')).toHaveLength(1);
  const clip = view.current().tracks[0]!.clips.find((item) => item.holds.length)!;
  expect(clip.holds[0]).toMatchObject({ at: 1, frameTime: 0.99 });
  await act(async () => {
    await view.editing().sequence!.updateHold(clip, clip.holds[0]!.id, null);
  });
  expect(sequenceDuration(view.current())).toBe(16);
});

it('opens an external cut marker, closes the gap and restores the hidden source', async () => {
  const test = fixture({ time: 5 });
  const restore = translate('gallery.videoReview.sequenceRestoreCut');
  const click = (label: string) =>
    act(async () => {
      test.host.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!.click();
    });
  await act(async () => {
    await test.session.commitSequence({
      kind: 'cut',
      trackId: 'screen',
      mode: 'background',
      range: { start: 5, end: 7 },
      requested: { start: 5.1, end: 6.9 },
    });
  });
  const cut = () => test.current().tracks[0]!.clips.find((clip) => clip.cut);
  const hidden = cut()!;
  await click(restore);
  expect(test.focus().clipId).toBe(hidden.id);
  expect(test.host.textContent).toContain(translate('gallery.videoReview.sequenceRequested'));
  await click(translate('gallery.videoReview.sequenceRippleCut'));
  expect(cut()?.cut).toMatchObject({ id: hidden.cut!.id, mode: 'ripple' });
  expect(sequenceDuration(test.current())).toBe(14);
  await click(restore);
  expect(cut()).toBeUndefined();
  expect(sequenceDuration(test.current())).toBe(16);
  expect(createSequenceAudioPlan(test.current())(6)).toMatchObject([
    { sourceId: 'B', sourceTime: 2 },
  ]);
  expect(test.invalid).not.toHaveBeenCalled();
});

it('navigates to a hold on the correct track and removes only the still frame', async () => {
  const view = fixture({ time: 5, parallel: true });
  await act(async () => view.focus().select('other'));
  await act(async () => {
    await view.editing().addFreeze();
  });
  await act(async () => view.focus().select('screen'));
  await act(async () =>
    view.host.querySelector<HTMLButtonElement>('[data-review-sequence-hold]')!.click()
  );
  const track = () => view.current().tracks[1]!;
  expect(view.focus().clipId).toBe(track().clips[0]!.id);
  const label = translate('gallery.videoReview.deleteSelected');
  await act(async () =>
    view.host.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!.click()
  );
  expect(track().clips[0]!.holds).toEqual([]);
  expect(track().clips[0]!.sourceEnd).toBe(4);
  expect(view.invalid).not.toHaveBeenCalled();
});
it('previews inspector speed changes and confirms overwrite only after the user accepts', async () => {
  const view = fixture({ time: 1 });
  try {
    await act(async () => {
      view.focus().select('screen', 'a1');
      view.focus().setSpeedSpacing('overwrite');
    });
    const field = view.host.querySelector<HTMLInputElement>('input[type=text]')!;
    const step = async (deltaY: number) =>
      act(async () => {
        field.dispatchEvent(
          new WheelEvent('wheel', { deltaY, altKey: true, cancelable: true, bubbles: true })
        );
      });
    await act(async () => field.focus());
    await step(-10);
    await step(10);
    await step(10);
    expect(Number(field.value)).toBeLessThan(1);
    await act(async () => field.blur());
    expect(view.current().tracks[0]?.clips[0]?.rate).toBe(1);
    const buttons = () =>
      [...view.host.querySelectorAll('button')].filter(
        (x) => x.textContent === translate('gallery.videoReview.placeOverwrite')
      );
    expect(buttons().length).toBeGreaterThan(0);
    await act(async () => buttons().at(-1)!.click());
    expect(view.current().tracks[0]?.clips[0]?.rate).toBeLessThan(1);
    await act(async () => {
      await view.session.history('undo');
    });
    expect(view.current().tracks[0]?.clips[0]?.rate).toBe(1);
  } finally {
    window.localStorage.clear();
  }
});

it('shows interval time once and exposes interval actions in the inspector action tray', async () => {
  const view = fixture({ time: 5, selection: { kind: 'range', start: 3, end: 9 } });
  const scope = view.host.querySelector('[data-review-interval-scope]')!;
  const speed = view.host.querySelector('[data-ui="gallery.videoReview.sequenceSpeed"]')!;
  const rangeText = scope.querySelector('header span:last-child')!.textContent!;
  expect(rangeText).toBeTruthy();
  expect(speed.textContent).not.toContain(rangeText);

  const tray = view.host.querySelector('[data-ui="gallery.videoReview.inspectorActionTray"]')!;
  expect(tray).not.toBeNull();
  expect(view.host.querySelectorAll('[data-ui="gallery.videoReview.sequenceCut"]')).toHaveLength(1);
  const cutBtn = tray.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('gallery.videoReview.sequenceRippleCut')}"]`
  )!;
  const clearBtn = tray.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('gallery.videoReview.sequenceBackground')}"]`
  )!;
  expect(cutBtn.textContent).toContain(translate('gallery.videoReview.sequenceRippleCut'));
  expect(clearBtn.textContent).toContain(translate('gallery.videoReview.sequenceBackground'));
  await act(async () => cutBtn.click());
  expect(sequenceDuration(view.current())).toBe(10);
});

it('renders CutProperties interval and actions in the action tray and cancels preview on Escape', async () => {
  const view = fixture({ time: 5 });
  await act(async () => {
    await view.session.commitSequence({
      kind: 'cut',
      trackId: 'screen',
      mode: 'background',
      range: { start: 5, end: 7 },
    });
  });
  const hidden = view.current().tracks[0]!.clips.find((clip) => clip.cut)!;
  await act(async () => view.focus().select('screen', hidden.id));

  expect(view.host.querySelector('[data-ui="gallery.videoReview.interval"]')).not.toBeNull();
  const tray = view.host.querySelector('[data-ui="gallery.videoReview.inspectorActionTray"]')!;
  expect(tray).not.toBeNull();
  expect(
    tray.querySelector(`button[aria-label="${translate('gallery.videoReview.sequenceRippleCut')}"]`)
  ).not.toBeNull();
  expect(
    tray.querySelector(
      `button[aria-label="${translate('gallery.videoReview.sequenceRestoreCut')}"]`
    )
  ).not.toBeNull();

  const startLabel = translate('gallery.videoReview.rangeStart');
  const endLabel = translate('gallery.videoReview.rangeEnd');
  const startInput = view.host.querySelector<HTMLInputElement>(
    `input[aria-label="${startLabel}"]`
  )!;
  const endInput = view.host.querySelector<HTMLInputElement>(`input[aria-label="${endLabel}"]`)!;
  const startInc = view.host.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('shared.ui.numericIncrease').replace('{field}', startLabel)}"]`
  )!;
  expect(startInput.value).toBe('5');
  await act(async () => {
    const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 });
    Object.defineProperty(down, 'pointerId', { value: 1 });
    startInc.dispatchEvent(down);
  });
  expect(startInput.value).toBe('5.01');
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(startInput.value).toBe('5');
  expect(view.session.getSnapshot().snapshot.workspace.history).toHaveLength(1);

  await act(async () => {
    await view.editing().sequence!.recut(hidden, { start: 5, end: 8 }, 'background');
  });
  expect(endInput.value).toBe('8');
});
