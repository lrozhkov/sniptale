// @vitest-environment jsdom
import { act, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { createSequenceAudioPlan } from '../../features/video/review/montage/audio';
import { translate } from '../../platform/i18n';
import { SpeedRampProvider, SpeedRampSlot } from './speed-ramp';
import { formatPreciseTime } from '../library-preview/time-format';
import { sequenceDuration, clipEnd } from '../../features/video/review/montage/clock';
import { editSequence } from '../../features/video/review/montage/commands';
import { planRecordingGroup } from '../../features/video/review/montage/history';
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
  microphone?: { offset: number; locked: boolean; cameraOffset?: number };
}) {
  const sequence = options.microphone
    ? planRecordingGroup(
        {
          ...A,
          sources: [
            { ...A.sources[0]!, recording: { id: 'screen', role: 'display', groupId: 'g' } },
          ],
        },
        [
          {
            source: {
              ...B,
              duration: 12,
              width: 0,
              height: 0,
              mimeType: 'audio/webm',
              recording: { id: 'mic', role: 'microphone', groupId: 'g' },
            },
            offset: options.microphone.offset,
          },
          ...(options.microphone.cameraOffset === undefined
            ? []
            : [
                {
                  source: {
                    ...B,
                    id: 'C',
                    mediaId: 'media-C',
                    assetId: 'bytes-C',
                    duration: 12,
                    hasAudio: false,
                    recording: { id: 'camera', role: 'camera' as const, groupId: 'g' },
                  },
                  offset: options.microphone.cameraOffset,
                },
              ]),
        ],
        () => crypto.randomUUID()
      ).after
    : editSequence(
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
  if (options.microphone?.locked) advanced.ui.lockedTracks = { voiceover: true };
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
        {clip && (
          <SpeedRampProvider>
            <SpeedRampSlot id={clip.id} />
            <ReviewSequenceClipTiming clip={clip} editing={editing} />
          </SpeedRampProvider>
        )}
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

it('groups repeated freeze frames by result time and edits and removes only the chosen row', async () => {
  const view = fixture({ time: 1 });
  const title = translate('gallery.videoReview.freezeFrames');
  const group = () =>
    [...view.host.querySelectorAll('details')].find((item) =>
      item.querySelector('summary')?.textContent?.includes(title)
    );
  await act(async () => view.focus().select('screen', 'a1'));
  expect(group()).toBeUndefined();
  for (let i = 0; i < 2; i++) {
    await act(async () => {
      await view.editing().addFreeze();
    });
  }
  const holds = () => view.current().tracks[0]!.clips[0]!.holds;
  const [first, second] = holds();
  expect(first!.at).toBe(second!.at);
  const list = group()!;
  const summary = list.querySelector('summary')!;
  expect(list.open).toBe(false);
  expect(summary.textContent).toContain('2');
  await act(async () => {
    summary.click();
    list.dispatchEvent(new Event('toggle'));
  });
  const rows = () => [...list.querySelectorAll('li')];
  expect(rows()).toHaveLength(2);
  expect(rows().map((row) => row.querySelector('span')?.textContent)).toEqual([
    formatPreciseTime(1),
    formatPreciseTime(3),
  ]);
  const label = translate('gallery.videoReview.presentationDuration') + ' · ';
  await speedField(list)(label + formatPreciseTime(1), '0.375');
  expect(holds()).toMatchObject([{ id: first!.id, duration: 0.375 }, second]);
  const remove = rows()[1]!.querySelector<HTMLButtonElement>(
    'button[aria-label="' +
      translate('gallery.videoReview.deleteSelected') +
      ' · ' +
      formatPreciseTime(1.375) +
      '"]'
  )!;
  expect(remove.textContent).toBe('');
  await act(async () => remove.click());
  expect(holds()).toEqual([{ ...first, duration: 0.375 }]);
  expect(rows()).toHaveLength(1);
  expect(list.open).toBe(true);
  expect(view.invalid).not.toHaveBeenCalled();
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
  const label = translate('gallery.videoReview.deleteSelected') + ' · ';
  const remove = view.host.querySelector<HTMLButtonElement>('button[aria-label^="' + label + '"]')!;
  expect(remove.getAttribute('aria-label')).toMatch(/\d+:\d\d\.\d{3}$/);
  await act(async () => remove.click());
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
    const field = view.host.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('gallery.videoReview.rampAverage')}"]`
    )!;
    const step = async (deltaY: number) =>
      act(async () => {
        field.dispatchEvent(
          new WheelEvent('wheel', { deltaY, altKey: true, cancelable: true, bubbles: true })
        );
      });
    await act(async () => field.focus());
    const gate = Promise.withResolvers<void>();
    view.flush.mockReturnValueOnce(gate.promise);
    await step(-10);
    try {
      await new Promise(requestAnimationFrame);
      expect(document.activeElement === field).toBe(true);
      expect(field.readOnly).toBe(true);
      await step(10);
      expect(field.value).toBe('1.25');
      expect(view.flush).toHaveBeenCalledOnce();
    } finally {
      await act(async () => {
        gate.resolve();
      });
    }
    expect(field.isConnected).toBe(true);
    expect(document.activeElement === field).toBe(true);
    expect(field.readOnly).toBe(false);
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
    const audio = [...view.host.querySelectorAll('button')].find(
      (item) => item.textContent === translate('gallery.videoReview.muteSound')
    );
    expect(audio?.disabled).toBe(true);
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
  expect(scope.closest('.review-inspector-columns')?.children[1]).toBe(speed);
  expect(speed.getAttribute('aria-label')).toBe(
    translate('gallery.videoReview.sequenceSpeedRange')
  );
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

it('explains how to unlock an interval and restores speed controls after unlocking', async () => {
  const view = fixture({ time: 5, selection: { kind: 'range', start: 3, end: 9 } });
  const lock = (locked: boolean) =>
    act(async () => {
      await view.session.commitSequence({ kind: 'lock', trackId: 'screen', locked });
    });
  const speed = () => view.host.querySelector('[data-ui="gallery.videoReview.sequenceSpeed"]');
  await lock(true);
  expect(speed()).toBeNull();
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe(
    translate('gallery.videoReview.trackEditBlocked')
  );
  await lock(false);
  expect(view.host.textContent).not.toContain(translate('gallery.videoReview.trackEditBlocked'));
  expect(speed()).not.toBeNull();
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

async function selectedSpeedClip() {
  const view = fixture({ time: 1 });
  const clips = () => view.current().tracks[0]!.clips;
  const clickLabel = (label: string) =>
    act(async () => {
      const button = [...view.host.querySelectorAll('button')].find(
        (item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label
      );
      expect(button, label).toBeDefined();
      button!.click();
    });
  await act(async () => view.focus().select('screen', 'a1'));
  await clickLabel(translate('gallery.videoReview.rampRipple'));
  expect(view.editing().sequence!.spacing).toBe('ripple');
  await act(async () => {
    expect(await view.editing().sequence!.changeSpeed(clips()[0]!, 2)).toBe(true);
  });
  expect(clips()[1]!.start).toBe(2);
  return { ...view, clips, clickLabel };
}

function pointer(target: EventTarget, type: string, clientX = 100) {
  return act(async () => {
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 7,
        pointerType: 'mouse',
        button: 0,
        bubbles: true,
        cancelable: true,
        clientX,
      })
    );
  });
}

it('keeps the lock and curve for a constant clip when changing how neighbours move', async () => {
  const view = await selectedSpeedClip();
  try {
    const before = view.clips();
    await view.clickLabel(translate('gallery.videoReview.rampSpeed'));
    await view.clickLabel(translate('gallery.videoReview.rampLinear'));
    await view.clickLabel(translate('gallery.videoReview.speedAllowShift'));
    expect(view.editing().sequence!.spacing).toBe('shift');
    expect(view.clips()).toBe(before);
    const center = translate('gallery.videoReview.rampCenter');
    expect(view.host.querySelector(`input[aria-label="${center}"]`)).not.toBeNull();
    await speedField(view.host)(translate('gallery.videoReview.rampIn'), '0.2');
    expect(view.clips()[0]).toMatchObject({
      rate: 2,
      ramp: { mode: 'speed', curve: 'linear', inSeconds: 0.2 },
    });
    expect(view.clips()[1]!.start).toBeGreaterThan(2);
    await act(async () => view.focus().select('screen', view.clips()[1]!.id));
    const average = translate('gallery.videoReview.rampAverage');
    expect(view.host.querySelector(`input[aria-label="${average}"]`)).not.toBeNull();
  } finally {
    window.localStorage.clear();
  }
});

it('discards an overwrite request and a live ramp preview when spacing changes', async () => {
  const view = await selectedSpeedClip();
  try {
    const before = view.clips();
    const cancel = translate('common.actions.cancel');
    const confirmation = () => view.host.querySelector(`button[aria-label="${cancel}"]`);
    await act(async () => view.focus().setSpeedSpacing('overwrite'));
    await view.clickLabel(translate('gallery.videoReview.rampNormal'));
    expect(confirmation()).not.toBeNull();
    await act(async () => view.focus().setSpeedSpacing('free'));
    expect(confirmation()).toBeNull();
    await act(async () => view.focus().setSpeedSpacing('overwrite'));
    expect(confirmation()).toBeNull();
    const entry = () => view.host.querySelector<HTMLButtonElement>('[data-ramp-edge="inSeconds"]')!;
    const handle = entry();
    vi.spyOn(handle.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(100, 0, 400, 16)
    );
    Object.defineProperty(handle, 'setPointerCapture', { value: vi.fn() });
    await pointer(handle, 'pointerdown');
    await pointer(handle, 'pointermove', 160);
    expect(entry().getAttribute('aria-valuenow')).toBe('0.3');
    await act(async () => view.focus().setSpeedSpacing('shift'));
    expect(entry().getAttribute('aria-valuenow')).toBe('0');
    await pointer(handle, 'pointerup', 160);
    expect(confirmation()).toBeNull();
    expect(view.clips()).toBe(before);
  } finally {
    window.localStorage.clear();
  }
});

it('commits rate gestures once from a live inspector preview and ignores a return to the origin', async () => {
  const view = await selectedSpeedClip();
  const cursor = () => view.session.getSnapshot().snapshot.workspace.cursor;
  const before = cursor();
  const average = translate('gallery.videoReview.rampAverage');
  const step = (key: 'shared.ui.numericIncrease' | 'shared.ui.numericDecrease') =>
    view.host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate(key).replace('{field}', average)}"]`
    )!;
  const center = () =>
    view.host.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('gallery.videoReview.rampCenter')}"]`
    )!;
  await pointer(step('shared.ui.numericIncrease'), 'pointerdown');
  expect(view.host.querySelector('[data-ramp-duration]')!.getAttribute('data-ramp-duration')).toBe(
    '1'
  );
  expect(view.clips()[0]!.rate).toBe(2);
  await pointer(window, 'pointerup');
  expect(view.clips()[0]!.rate).toBe(4);
  expect(cursor()).toBe(before + 1);
  await pointer(step('shared.ui.numericDecrease'), 'pointerdown');
  await pointer(window, 'pointerup');
  expect(view.clips()[0]!.rate).toBe(2);
  expect(cursor()).toBe(before + 2);

  await view.clickLabel(translate('gallery.videoReview.rampSpeed'));
  Object.defineProperty(center().parentElement!, 'setPointerCapture', { value: vi.fn() });
  await pointer(center(), 'pointerdown');
  await pointer(window, 'pointermove', 110);
  expect(center().value).toBe('4');
  await pointer(window, 'pointermove', 100);
  await pointer(window, 'pointerup', 100);
  expect(cursor()).toBe(before + 2);
  await pointer(center(), 'pointerdown');
  await pointer(window, 'pointermove', 110);
  expect(view.clips()[0]!.rate).toBe(2);
  await pointer(window, 'pointerup', 110);
  expect(view.clips()[0]!.rate).toBe(4);
  expect(center()?.value).toBe('4');
  expect(cursor()).toBe(before + 3);
  await act(async () => {
    await view.session.history('undo');
  });
  expect(view.clips()[0]!.rate).toBe(2);
});

it('keeps the released ramp handle in place until the command succeeds or fails', async () => {
  const view = await selectedSpeedClip();
  const enter = () => view.host.querySelector<HTMLButtonElement>('[data-ramp-edge="inSeconds"]')!;
  const position = () => [enter().getAttribute('aria-valuenow'), enter().style.left];
  const control = enter();
  const original = position();
  const before = view.clips();
  vi.spyOn(enter().parentElement!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 0, 400, 16)
  );
  Object.defineProperty(enter(), 'setPointerCapture', { value: vi.fn() });
  for (const fail of [true, false]) {
    const gate = Promise.withResolvers<void>();
    view.flush.mockReturnValueOnce(gate.promise);
    await pointer(enter(), 'pointerdown');
    await pointer(enter(), 'pointermove', 160);
    const preview = position();
    expect(preview).not.toEqual(original);
    await pointer(enter(), 'pointerup', 160);
    try {
      expect(view.clips()).toBe(before);
      expect(position()).toEqual(preview);
    } finally {
      await act(async () => {
        if (fail) gate.reject(new Error('track-locked'));
        else gate.resolve();
      });
    }
    if (fail) {
      expect(position()).toEqual(original);
      expect(view.clips()).toBe(before);
      expect(view.host.textContent).toContain(translate('gallery.videoReview.trackEditBlocked'));
    } else {
      expect(position()).toEqual(preview);
      expect(view.clips()[0]!.ramp?.inSeconds).toBe(0.3);
      expect(enter() === control).toBe(true);
    }
  }
  await pointer(enter(), 'pointerdown', 160);
  await pointer(enter(), 'pointermove', 200);
  expect(enter().getAttribute('aria-valuenow')).toBe('0.5');
  await act(async () => {
    await view.session.history('undo');
  });
  expect(view.clips()).toEqual(before);
  expect(position()).toEqual(original);
});

it('edits the selected clip from the timeline with one undo per locked edge and updates the inspector', async () => {
  const view = await selectedSpeedClip();
  const enter = () => view.host.querySelector<HTMLButtonElement>('[data-ramp-edge="inSeconds"]')!;
  const graph = () => view.host.querySelector<HTMLElement>('[data-ramp-rate]')!.dataset;
  const gesture = () =>
    act(async () => {
      enter().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
      );
    });
  await gesture();
  const locked = view.clips()[0]!;
  expect(locked.ramp).toMatchObject({
    mode: 'duration',
    inSeconds: 0.1,
    outSeconds: 0,
    seconds: 2,
  });
  expect(Number(graph()['rampRate'])).toBe(locked.rate);
  expect(locked.rate).toBeGreaterThan(2);
  expect(view.clips()[1]!.start).toBe(2);
  await view.clickLabel(translate('gallery.videoReview.rampSpeed'));
  await view.clickLabel(translate('gallery.videoReview.rampLinear'));
  const before = view.clips();
  await gesture();
  const after = view.clips();
  expect(after[0]!.ramp).toMatchObject({ mode: 'speed', curve: 'linear', inSeconds: 0.2 });
  expect(after[0]!.rate).toBe(locked.rate);
  expect(after[1]!.start).toBeGreaterThan(2);
  expect(Number(graph()['rampDuration'])).toBeCloseTo(after[1]!.start, 10);
  await act(async () => {
    await view.session.history('undo');
  });
  expect(view.clips()).toEqual(before);
  await act(async () => {
    await view.session.history('redo');
  });
  expect(view.clips()).toEqual(after);
  await view.clickLabel(translate('gallery.videoReview.rampReset'));
  expect(view.clips()[0]!.ramp).toBeUndefined();
  expect(view.clips()[0]!.rate).toBe(locked.rate);
});

it('cancels a destructive speed reset before replacing part of the next recording and undoes it once', async () => {
  const view = await selectedSpeedClip();
  try {
    const before = view.clips();
    const reset = () => view.clickLabel(translate('gallery.videoReview.rampNormal'));
    await act(async () => view.focus().setSpeedSpacing('free'));
    await reset();
    expect(view.clips()).toBe(before);
    expect(view.host.textContent).toContain(translate('gallery.videoReview.speedNoRoom'));
    expect(view.host.textContent).not.toContain(
      translate('gallery.videoReview.sequenceStretchConflict')
    );
    await act(async () => view.focus().setSpeedSpacing('overwrite'));
    await reset();
    expect(view.clips()).toBe(before);
    await view.clickLabel(translate('common.actions.cancel'));
    expect(view.clips()).toBe(before);
    await reset();
    const accept = [...view.host.querySelectorAll('button')]
      .filter((item) => item.textContent === translate('gallery.videoReview.placeOverwrite'))
      .at(-1);
    await act(async () => accept!.click());
    expect(view.clips()[0]!.rate).toBe(1);
    expect(view.clips()[1]).toMatchObject({ sourceId: 'B', sourceStart: 2, start: 4 });
    await act(async () => {
      await view.session.history('undo');
    });
    expect(view.clips()).toEqual(before);
  } finally {
    window.localStorage.clear();
  }
});

it('applies one basic speed command after snapping both ramp edges on the inserted recording', async () => {
  const view = fixture({
    mode: 'basic',
    time: 6,
    selection: { kind: 'range', start: 5.1, end: 6.9 },
  });
  const tracks = () => view.current().tracks[0]!.clips;
  const before = tracks();
  const panel = view.host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.sequenceSpeed"]'
  )!;
  const field = speedField(panel);
  await field(translate('gallery.videoReview.rampAverage'), '2');
  expect(
    panel.querySelector(`input[aria-label="${translate('gallery.videoReview.rampDuration')}"]`)
  ).toBeNull();
  await field(translate('gallery.videoReview.rampIn'), '0.2');
  await field(translate('gallery.videoReview.rampOut'), '0.4');
  expect(tracks()).toBe(before);
  await view.click('sequenceSpeedApply');
  const piece = tracks().find((c) => c.ramp)!;
  expect(piece).toMatchObject({
    sourceId: 'B',
    sourceStart: 1,
    sourceEnd: 3,
    ramp: { mode: 'duration', inSeconds: 0.2, outSeconds: 0.4 },
  });
  // Lock the duration of the selected 1.8 s at 2×, then fit the snapped 2 s source.
  expect(piece.ramp!.seconds).toBeCloseTo(0.9, 10);
  expect(piece.rate).toBeCloseTo(1.7 / 0.6, 10);
  expect(tracks()[0]).toEqual(before[0]);
  expect(view.session.getSnapshot().snapshot.workspace.cursor).toBe(1);
  await act(async () => {
    await view.session.history('undo');
  });
  expect(tracks()).toEqual(before);
});

function speedField(panel: HTMLElement) {
  return async (label: string, value: string) => {
    const input = [...panel.querySelectorAll('input')].find(
      (item) => item.getAttribute('aria-label') === label
    )!;
    expect(input, label).toBeDefined();
    await act(async () => input.focus());
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => input.blur());
  };
}

it('restores interval controls after undo and redo with unchanged output boundaries', async () => {
  const view = fixture({ time: 1, selection: { kind: 'range', start: 0, end: 2 } });
  const clips = () => view.current().tracks[0]!.clips;
  const panel = () =>
    view.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.sequenceSpeed"]')!;
  const rate = () =>
    Number(panel().querySelector<HTMLElement>('[data-ramp-rate]')!.dataset['rampRate']);
  await act(async () => {
    view.focus().setSpeedSpacing('ripple');
  });
  await act(async () => {
    expect(await view.editing().sequence!.changeSpeed(clips()[0]!, 2)).toBe(true);
  });
  expect(rate()).toBe(2);
  await speedField(panel())(translate('gallery.videoReview.rampIn'), '0.2');
  await view.click('sequenceSpeedApply');
  const expected = clips()[0]!.rate;
  expect(expected).toBeGreaterThan(2);
  expect(clips()[1]!.start).toBe(2);
  expect(rate()).toBe(expected);
  await act(async () => {
    await view.session.history('undo');
  });
  expect(clips()[1]!.start).toBe(2);
  expect(clips()[0]!.ramp).toBeUndefined();
  expect(rate()).toBe(2);
  await act(async () => {
    await view.session.history('redo');
  });
  expect(rate()).toBe(expected);
  const apply = panel().querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.sequenceSpeedApply"]'
  )!;
  expect(apply.disabled).toBe(true);
});

it.each([
  { name: 'a locked', offset: 1.75, locked: true },
  { name: 'a late', offset: 2.5, locked: false },
])('previews $name microphone before applying a recording ramp', async ({ offset, locked }) => {
  const view = fixture({
    time: 3,
    selection: { kind: 'range', start: 2, end: 10 },
    microphone: { offset, locked },
  });
  const before = view.current();
  const panel = view.host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.sequenceSpeed"]'
  )!;
  const toggle = [...panel.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find((item) =>
    item.getAttribute('aria-label')?.startsWith(translate('gallery.videoReview.rampMicrophone'))
  )!;
  const apply = panel.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.sequenceSpeedApply"]'
  )!;
  await speedField(panel)(translate('gallery.videoReview.rampAverage'), '4');
  await speedField(panel)(translate('gallery.videoReview.rampIn'), '0.4');
  expect(apply.disabled).toBe(false);
  await act(async () => toggle.click());
  expect(view.current()).toBe(before);
  if (locked) {
    expect(apply.disabled).toBe(true);
    expect(panel.querySelector('[role="status"]')?.textContent).toBe(
      translate('gallery.videoReview.trackEditBlocked')
    );
    await act(async () => toggle.click());
    expect(apply.disabled).toBe(false);
    expect(view.current()).toBe(before);
    return;
  }
  expect(apply.disabled).toBe(false);
  const projection = panel.querySelector('[data-review-speed-mic]')?.textContent;
  expect(projection).toContain(formatPreciseTime(offset));
  await view.click('sequenceSpeedApply');
  const first = view.current().sounds[0]!;
  expect(first.ramp?.coverage).toEqual({ offset: 0.5, length: 8 });
  expect(first.start).toBeGreaterThan(2);
  expect(first.start).toBeLessThan(offset);
  expect(projection).toContain(
    formatPreciseTime(first.start) + ' – ' + formatPreciseTime(clipEnd(first))
  );
  expect(view.session.getSnapshot().snapshot.workspace.cursor).toBe(1);
  await act(async () => {
    await view.session.history('undo');
  });
  expect(view.current()).toEqual(before);
});

it('shows the late camera on the shared curve without replacing it when the clip is selected', async () => {
  const view = fixture({
    time: 3,
    selection: { kind: 'range', start: 2, end: 10 },
    microphone: { offset: 1, locked: false, cameraOffset: 2.3125 },
  });
  const before = view.current();
  const panel = view.host.querySelector<HTMLElement>(
    '[data-ui="gallery.videoReview.sequenceSpeed"]'
  )!;
  const camera = [...panel.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find((item) =>
    item.getAttribute('aria-label')?.startsWith(translate('gallery.videoReview.webcam'))
  )!;
  await speedField(panel)(translate('gallery.videoReview.rampAverage'), '4');
  await speedField(panel)(translate('gallery.videoReview.rampIn'), '0.4');
  await act(async () => camera.click());
  expect(view.current()).toBe(before);
  const preview = panel.textContent!;
  await view.click('sequenceSpeedApply');
  const after = view.current();
  const track = after.tracks[1]!,
    part = track.clips[0]!;
  expect(part.ramp?.coverage).toEqual({ offset: 0.3125, length: 8 });
  expect(preview).toContain(
    formatPreciseTime(part.start) + ' – ' + formatPreciseTime(clipEnd(part))
  );
  expect(after.sounds).toEqual(before.sounds);
  await act(async () => view.focus().select(track.id, part.id));
  expect(view.host.textContent).toContain(translate('gallery.videoReview.rampSlice'));
  expect(view.current()).toBe(after);
});
