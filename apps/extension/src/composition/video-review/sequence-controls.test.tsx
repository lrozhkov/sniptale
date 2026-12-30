// @vitest-environment jsdom
import { ReviewTimelinePointerCaptureContext } from './use-review-selection';
import { act, forwardRef, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { ReviewPresentationContext, type ReviewPresentationSource } from './review-resources';
import { ReviewSelectionActionsSurface } from './selection-actions';
import { ReviewToolbar } from './timeline-chrome';
import { ReviewTimelineToolbar } from './review-toolbar';
import { styleItems } from './sequence-styles';
import { ReviewSourceLane } from './timeline-selection';
import type { LucideProps } from 'lucide-react';
import { VideoRowsContext } from './sequence-rows';
import { useReviewTrackOrder } from './track-order';
import { ReviewTrackControlsProvider, ReviewTrackRow } from './track-row';
import { ReviewPresetDrawerHost, ReviewPresetDrawerProvider } from './preset-drawer';
import { ReviewButton } from './controls';
import { translate } from '../../platform/i18n';
import {
  ReviewSequenceInsertButton,
  SequenceControlsContext,
  useReviewSequenceControls,
} from './sequence-controls';
import {
  clearInternalDrag,
  dispatchTimelineDrop,
  setPendingStartBatchFiles,
  startInternalDrag,
} from './batch-import';
import type { SequenceEditing } from './use-sequence-editing';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (await import('../../platform/i18n/catalog-fixture.test-support'))
    .translateCatalogFixture,
}));

const material = {
  ...sequenceFixture(4).sources[0]!,
  id: 'B',
  mediaId: 'media-B',
  assetId: 'bytes-B',
};

function fixture(
  duration = 12,
  strip?: { trackId: string; compact: boolean },
  mode: 'advanced' | 'basic' = 'advanced',
  sequence = sequenceFixture(duration),
  libraryOverrides?: Partial<ReviewPresentationSource>
) {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = mode;
  if (strip?.trackId === 'nested') advanced.ui.tracks.zoom = true;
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
  const prepareInsert = vi.fn(async () => material);
  const resource = { session, sequenceMedia: { bind: vi.fn(), dispose: vi.fn(), prepareInsert } };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const current = () => session.getSnapshot().document.sequence!;
  let time = 3;
  let configuring = false;
  let currentMode: 'advanced' | 'basic' = mode;
  const detailRenders = vi.fn();
  const Icon = forwardRef<SVGSVGElement, LucideProps>((props, ref) => {
    detailRenders();
    return <svg ref={ref} {...props} />;
  });
  const details = {
    order: ['zoom' as const],
    rows: {
      zoom: (
        <ReviewTrackRow track="zoom" icon={Icon} label="Focus">
          <span />
        </ReviewTrackRow>
      ),
    },
  };
  const consume = vi.fn<() => number | undefined>();
  const seek = vi.fn((value: number) => {
    time = value;
  });
  const commands = createReviewCommandFixture(() => ({
    time,
    session,
    duration: sequenceDuration(current()),
    document: session.getSnapshot().document,
  }));
  function Timeline() {
    const order = useReviewTrackOrder(true, true);
    const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
    const duration = sequenceDuration(current());
    const currentAdvanced =
      currentMode === advanced.ui.mode
        ? advanced
        : { ...advanced, ui: { ...advanced.ui, mode: currentMode } };
    const controls = useReviewSequenceControls({
      waveform: strip && { trackId: strip.trackId, wave: { duration, peaks: [0, 1] } },
      resource,
      commands,
      duration,
      time,
      sequence: state.document.sequence,
      cuts: strip?.trackId === 'nested' ? ({ mode: currentMode } as SequenceEditing) : undefined,
      configuring,
      soundRow: <span data-ui="gallery.videoReview.testSoundLane" />,
      active: true,
      editing: false,
      blocked: !!state.pending,
      selectedObject: false,
      selectTrack: vi.fn(),
      seek,
    });
    return (
      <SequenceControlsContext.Provider value={controls}>
        <ReviewSelectionActionsSurface selection={{ kind: 'none' }} visible disabled={false}>
          <ReviewToolbar
            duration={duration}
            time={time}
            playing={false}
            onPlay={vi.fn()}
            zoom={1}
            onZoom={vi.fn()}
            onNavigate={vi.fn()}
            navigation={{ start: 0, end: duration }}
          />
        </ReviewSelectionActionsSurface>
        <ReviewTimelineToolbar
          selectedTrack="source"
          advanced={currentAdvanced}
          busy={!!state.pending}
          composerBusy={false}
          selection={{ kind: 'point', time }}
          edits={[]}
          sourceStyleTool={{ available: true, onAdd: vi.fn() }}
          trackTools={<ReviewButton trackTool label="Hold" />}
          setMode={(next) => {
            currentMode = next;
            void render();
          }}
          setTrackVisibility={vi.fn()}
          telemetryAvailable={false}
          editing={{
            mode: null,
            rate: 2,
            audio: 'speed',
            exporter: { index: null, phase: 'idle' },
            setCutting: vi.fn(),
            toggle: vi.fn(),
            canApply: vi.fn(() => true),
            changeRate: vi.fn(),
            changeAudio: vi.fn(),
          }}
        />
        <ReviewTrackControlsProvider
          value={{
            ui:
              currentMode === state.snapshot.workspace.advanced.ui.mode
                ? state.snapshot.workspace.advanced.ui
                : { ...state.snapshot.workspace.advanced.ui, mode: currentMode },
            order,
            configuring,
            setLocked: (track, locked) => {
              void session.setTrackControl(track, { locked });
            },
            selectedTrack: 'source',
            selectTrack: vi.fn(),
            busy: false,
            unavailable: {},
            setEnabled: vi.fn(),
          }}
        >
          <ReviewTimelinePointerCaptureContext.Provider
            value={{ consume, capture: vi.fn(), move: vi.fn(), release: vi.fn(), clear: vi.fn() }}
          >
            <VideoRowsContext.Provider value={strip?.trackId === 'nested' ? details : null}>
              <ReviewSourceLane
                sourceCompact={!!strip?.compact}
                sourceStyles={controls?.track ? styleItems(controls.track) : []}
                time={time}
                duration={duration}
                annotations={[]}
                onSeek={seek}
                onSelect={vi.fn()}
                onComment={vi.fn()}
              />
            </VideoRowsContext.Provider>
          </ReviewTimelinePointerCaptureContext.Provider>
        </ReviewTrackControlsProvider>
      </SequenceControlsContext.Provider>
    );
  }
  const library: ReviewPresentationSource = {
    list: async () => [
      [
        {
          id: material.mediaId,
          kind: 'video',
          filename: 'B.webm',
          mimeType: 'video/webm',
          size: 100,
          duration: material.duration,
          createdAt: 0,
          updatedAt: 0,
          tags: [],
        },
      ],
      [],
    ],
    thumbnail: async () => null,
    ...libraryOverrides,
  };
  async function render(at = time, empty = false) {
    time = at;
    await act(async () =>
      root.render(
        <ReviewPresentationContext.Provider value={library}>
          {empty ? (
            <ReviewSequenceInsertButton resource={resource} />
          ) : (
            <ReviewPresetDrawerProvider>
              <Timeline />
              <aside>
                <ReviewPresetDrawerHost scope="test">
                  <span>Inspector</span>
                </ReviewPresetDrawerHost>
              </aside>
            </ReviewPresetDrawerProvider>
          )}
        </ReviewPresentationContext.Provider>
      )
    );
  }
  const button = (name: string) =>
    host.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.' + name + '"]')!;
  const clips = () => [...host.querySelectorAll<HTMLButtonElement>('[data-review-video-clip]')];
  const headers = () => [
    ...host.querySelectorAll<HTMLButtonElement>(
      '[data-review-header-owner]:not([data-review-header-detail]) [data-review-track-select]'
    ),
  ];
  const select = () =>
    act(async () => document.querySelector<HTMLButtonElement>('button[title="B"]')!.click());
  const confirm = () =>
    act(async () =>
      document
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.sequenceConfirm"]')!
        .click()
    );
  async function dispose() {
    await act(async () => root.unmount());
    host.remove();
    await session.dispose();
  }
  return {
    host,
    render,
    consume,
    detailRenders,
    configure() {
      configuring = true;
      return render();
    },
    setMode(next: 'advanced' | 'basic') {
      currentMode = next;
      return render();
    },
    button,
    select,
    confirm,
    clips,
    headers,
    current,
    session,
    dispose,
    prepareInsert,
    seek,
  };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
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
});
afterEach(() => {
  clearInternalDrag();
  vi.unstubAllGlobals();
});

it.each([false, true])(
  'draws a passive strip only for the selected audio owner, compact %s',
  async (compact) => {
    const strip = { trackId: 'other', compact };
    const test = fixture(12, strip);
    try {
      await test.render();
      const wave = () => test.host.querySelector('[data-review-video-waveform]');
      expect(wave()).toBeNull();
      strip.trackId = test.current().tracks[0]!.id;
      await test.render();
      const node = wave()!;
      expect(node.getAttribute('aria-hidden')).toBe('true');
      expect(node.classList.contains('pointer-events-none')).toBe(true);
      expect(node.querySelector('path')?.getAttribute('d')).toContain('6.00V94.00');
      expect(
        node
          .closest('[data-ui="gallery.videoReview.sourceLane"]')
          ?.classList.contains(compact ? 'h-8' : 'h-12')
      ).toBe(true);
      await act(async () => test.clips()[0]!.click());
      expect(test.clips()[0]!.getAttribute('aria-pressed')).toBe('true');
      strip.trackId = 'other';
      await test.render();
      expect(wave()).toBeNull();
    } finally {
      await test.dispose();
    }
  }
);

it('reserves numeric shortcuts for creation, splitting only the selected clip', async () => {
  const test = fixture();
  try {
    await test.render(0);
    expect(test.button('sequenceSplit')).toBeNull();
    expect(test.button('sequenceMoreTools')).toBeNull();
    expect(test.button('sequenceInsert').getAttribute('aria-keyshortcuts')).toBe('1');
    expect(test.button('sourceStyleAdd').getAttribute('aria-keyshortcuts')).toBe('3');
    expect(test.button('sequencePosition').getAttribute('aria-keyshortcuts')).toBe('4');
    expect(test.button('sequenceSpeedButton')).toBeNull();
    await act(async () => test.clips()[0]!.click());
    expect(test.button('sequenceInsert').getAttribute('aria-keyshortcuts')).toBe('1');
    expect(test.button('sequenceClipAudio')).toBeTruthy();
    expect(test.button('sequencePosition')).toBeNull();
    const split = test.button('sequenceSplit');
    expect(split.disabled).toBe(true);
    expect(split.hasAttribute('aria-keyshortcuts')).toBe(false);
    expect(split.textContent).toBe('');
    expect(split.getAttribute('aria-label')).toBe(translate('gallery.videoReview.sequenceSplit'));
    expect(split.title).toBeTruthy();
    await test.render(4.0000002357);
    expect(split.disabled).toBe(false);
    await act(async () => split.click());
    expect(test.current().tracks[0]?.clips.map((clip) => clip.start)).toEqual([0, 4]);
    expect(test.clips()[1]?.getAttribute('aria-pressed')).toBe('true');
    expect(test.button('sequenceSplit').disabled).toBe(true);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.clips()).toHaveLength(1);
    expect(test.button('sequenceSplit')).toBeNull();
    await act(async () => {
      await test.session.history('redo');
    });
    expect(test.clips()).toHaveLength(2);
    expect(test.clips()[1]?.getAttribute('aria-pressed')).toBe('true');
  } finally {
    await test.dispose();
  }
});

it('retains the inspector query on Back and returns keyboard focus without modifying the project', async () => {
  const test = fixture();
  try {
    await test.render();
    const insert = test.button('sequenceInsert');
    await act(async () => {
      insert.focus();
      insert.click();
    });
    const search = test.host.querySelector<HTMLInputElement>('aside input[type="search"]')!;
    expect(document.activeElement).toBe(search);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'B.');
      search.dispatchEvent(new Event('input', { bubbles: true }));
      search.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    });
    expect(document.activeElement?.getAttribute('title')).toBe('B');
    await test.select();
    const escape = () =>
      act(async () => {
        document.activeElement?.dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, key: 'Escape', cancelable: true })
        );
      });
    await escape();
    expect(document.activeElement).toBe(search);
    expect(search.value).toBe('B.');
    await escape();
    expect(document.activeElement).toBe(insert);
    expect(test.host.querySelector('aside input[type=search]')).toBeNull();
    expect(test.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await test.dispose();
  }
});

it.each([
  [1 / 30, 0],
  [12 - 1 / 30, 12],
])('avoids a one-frame remnant when inserting at %s', async (time, boundary) => {
  const test = fixture();
  try {
    await test.render(time);
    await act(async () => test.button('sequenceInsert').click());
    await test.select();
    await test.confirm();
    const clips = test.current().tracks[0]!.clips;
    expect(clips).toHaveLength(2);
    expect(clips.find((clip) => clip.sourceId === 'B')?.start).toBe(boundary);
    expect(clips.find((clip) => clip.sourceId === 'A')).toMatchObject({
      sourceStart: 0,
      sourceEnd: 12,
    });
  } finally {
    await test.dispose();
  }
});

it.each([
  { edge: 'start', proposed: 0.97, expected: 1, altKey: false },
  { edge: 'end', proposed: 3.03, expected: 3, altKey: false },
  { edge: 'end', proposed: 3.03, expected: 3.03, altKey: true },
  { edge: 'end', proposed: 3.12, expected: 3.12, altKey: false },
])(
  'trims $edge at $proposed to $expected against a project seam',
  async ({ edge, proposed, expected, altKey }) => {
    const test = fixture();
    try {
      await test.render(9);
      await act(async () => test.button('sequenceInsert').click());
      await test.select();
      const grip = document.querySelector<HTMLInputElement>(
        '.review-source-range [data-edge="' + edge + '"]'
      )!;
      vi.spyOn(grip.parentElement!, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(0, 0, 400, 32)
      );
      await act(async () => {
        grip.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, altKey }));
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          grip,
          String(proposed)
        );
        grip.dispatchEvent(new Event('input', { bubbles: true }));
        grip.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, altKey }));
      });
      expect(grip.valueAsNumber).toBeCloseTo(expected, 6);
      await test.confirm();
      const inserted = test.current().tracks[0]!.clips.find((clip) => clip.sourceId === 'B')!;
      expect(inserted.start).toBe(9);
      expect(edge === 'start' ? inserted.sourceStart : inserted.sourceEnd).toBeCloseTo(expected, 6);
    } finally {
      await test.dispose();
    }
  }
);

it('inserts B into A through the video drawer and addresses the selected track independently', async () => {
  const test = fixture();
  try {
    await test.render(2.99999975496835);
    await act(async () => test.clips()[0]!.click());
    expect(test.clips()[0]?.getAttribute('aria-pressed')).toBe('true');
    await act(async () => test.button('sequenceInsert').click());
    expect(test.host.querySelector('aside button[title="B"]')).not.toBeNull();
    expect(document.querySelector('dialog')).toBeNull();
    await test.select();
    expect(test.host.querySelector('aside .sniptale-modal')).toBeNull();
    expect(test.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    expect(document.body.textContent).toContain('0:03.000');
    expect(document.body.textContent).toContain('0:04.000');
    expect(document.body.textContent).toContain('0:16.000');
    await test.confirm();
    const first = test.current().tracks[0]!.clips;
    expect(first.map((clip) => [clip.sourceId, clip.start])).toEqual([
      ['A', 0],
      ['B', 3],
      ['A', 7],
    ]);
    expect(test.seek).toHaveBeenLastCalledWith(3);
    expect(test.clips()[1]?.getAttribute('aria-pressed')).toBe('true');
    await test.render(2);
    expect(test.button('sequenceInsertTrack')).toBeNull();
    await act(async () => test.headers()[0]!.click());
    await act(async () => test.button('sequenceInsert').click());
    await test.select();
    const label = translate('gallery.videoReview.sequenceDestination');
    await act(async () =>
      test.host.querySelector<HTMLButtonElement>(`aside [aria-label="${label}"]`)!.click()
    );
    const add = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
      (button) => button.textContent?.includes(translate('gallery.videoReview.sequenceNewTrack'))
    );
    expect(add).toBeDefined();
    await act(async () => add!.click());
    await test.confirm();
    expect(test.current().tracks[1]?.audio.muted).toBe(true);
    expect(test.current().tracks[0]?.clips).toEqual(first);
    expect(test.current().tracks[1]?.clips).toMatchObject([{ sourceId: 'B', start: 2 }]);
    expect(test.headers().map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
    ]);
    await test.render(3);
    await act(async () => test.button('sequenceSplit').click());
    expect(test.current().tracks[1]?.clips.map((clip) => clip.start)).toEqual([2, 3]);
    await act(async () => test.headers()[1]!.click());
    expect(test.headers().map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
    ]);
    await act(async () => test.clips()[4]!.click());
    expect(test.seek).toHaveBeenLastCalledWith(7);
    expect(test.clips()[4]?.getAttribute('aria-pressed')).toBe('true');
  } finally {
    await test.dispose();
  }
});

it('refuses a stale picker after a concurrent split with the same project duration', async () => {
  const test = fixture();
  try {
    await test.render();
    await act(async () => test.button('sequenceInsert').click());
    await act(async () => {
      await test.session.commitSequence({
        kind: 'split',
        trackId: 'screen',
        clipId: 'a1',
        time: 6,
      });
    });
    await test.select();
    expect(test.prepareInsert).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(test.current().tracks[0]?.clips).toHaveLength(2);
  } finally {
    await test.dispose();
  }
});

it('opens insertion from the clip with the current target', async () => {
  const test = fixture();
  try {
    await test.render(3);
    await act(async () => {
      test.clips()[0]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    });
    const insert = [...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].find(
      (item) => item.textContent?.includes(translate('gallery.videoReview.sequenceInsert'))
    );
    expect(insert).toBeDefined();
    await act(async () => insert!.click());
    await test.select();
    expect(test.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
    await test.confirm();
    expect(test.current().tracks[0]!.clips.map((clip) => [clip.sourceId, clip.start])).toEqual([
      ['A', 0],
      ['B', 3],
      ['A', 7],
    ]);
    expect(test.clips()[1]?.getAttribute('aria-pressed')).toBe('true');
  } finally {
    await test.dispose();
  }
});

it('inserts at zero without the editor transport in a workspace with no file', async () => {
  const test = fixture();
  try {
    await test.session.commitSequence({
      kind: 'remove',
      trackId: 'screen',
      clipId: 'a1',
      ripple: true,
    });
    await test.render(0, true);
    await act(async () => test.button('sequenceInsert').click());
    await test.select();
    await test.confirm();
    expect(test.current().tracks[0]?.clips).toMatchObject([{ start: 0, sourceId: 'B' }]);
  } finally {
    await test.dispose();
  }
});

it('preserves locked empty rows by inserting on a new track', async () => {
  const test = fixture();
  try {
    await test.session.commitSequence({
      kind: 'remove',
      trackId: 'screen',
      clipId: 'a1',
      ripple: true,
    });
    await test.session.commitSequence({ kind: 'lock', trackId: 'screen', locked: true });
    await test.render(0, true);
    await act(async () => test.button('sequenceInsert').click());
    await test.select();
    await test.confirm();
    expect(test.current().tracks).toMatchObject([
      { id: 'screen', locked: true, clips: [] },
      { locked: false, clips: [{ start: 0, sourceId: 'B' }] },
    ]);
  } finally {
    await test.dispose();
  }
});

it('rechecks the chosen duration on confirm and preserves the selection for retry', async () => {
  const test = fixture();
  try {
    await test.render(1);
    await act(async () => test.button('sequenceInsert').click());
    await test.select();
    test.prepareInsert.mockResolvedValueOnce({ ...material, duration: 7 });
    await test.confirm();
    expect(test.current().tracks[0]?.clips).toHaveLength(1);
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    await test.confirm();
    expect(test.current().tracks[0]?.clips.map((item) => item.start)).toEqual([0, 1, 5]);
  } finally {
    await test.dispose();
  }
});

it('retains the exact fractional clip endpoint when inserting within half a video PTS tick', async () => {
  const end = 12.0000002357;
  const test = fixture(end);
  try {
    await test.render(12);
    await act(async () => test.clips()[0]!.click());
    expect(test.button('sequenceSplit').disabled).toBe(true);
    await act(async () => test.headers()[0]!.click());
    await act(async () => test.button('sequenceInsert').click());
    await test.select();
    await test.confirm();
    expect(test.current().tracks[0]?.clips.map((item) => item.start)).toEqual([0, end]);
  } finally {
    await test.dispose();
  }
});

it('seeks at the click point only for unmodified pointer selection', async () => {
  const test = fixture();
  try {
    await test.render(1);
    const item = test.clips()[0]!;
    for (const time of [2.4, 6.1]) {
      test.consume.mockReturnValueOnce(time);
      await act(async () => {
        item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      });
      expect(test.seek).toHaveBeenLastCalledWith(time);
    }
    await act(async () => item.click());
    await act(async () => {
      item.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, ctrlKey: true }));
    });
    expect(test.seek).toHaveBeenCalledTimes(2);
    expect(test.consume).toHaveBeenCalledTimes(2);
    expect(test.session.getSnapshot().snapshot.workspace.history).toHaveLength(0);
  } finally {
    await test.dispose();
  }
});

it('moves one clip between video rows at its original time, rejects overlap and restores it on undo', async () => {
  const test = fixture();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    test.host.dataset['ui'] = 'gallery.videoReview.timePlane';
    await test.render();
    await act(async () => {
      await test.session.commitSequence({
        kind: 'insert',
        time: 12,
        newTrack: true,
        trackId: 'other',
        source: material,
        ripple: false,
      });
    });
    const before = test.current();
    const moved = before.tracks[1]!.clips[0]!;
    const node = test.host.querySelector<HTMLButtonElement>(
      '[data-review-video-clip="' + moved.id + '"]'
    )!;
    const lanes = test.host.querySelectorAll<HTMLElement>('[data-review-clip-row]');
    expect(lanes).toHaveLength(2);
    for (const [index, lane] of Array.from(lanes).entries()) {
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 84, 1600, 48));
    }
    node.setPointerCapture = vi.fn();
    const point = (type: string, clientX: number, clientY: number, shiftKey = false, from = node) =>
      act(async () => {
        const event = new MouseEvent(type, {
          bubbles: true,
          clientX,
          clientY,
          shiftKey,
          button: 0,
        });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        from.dispatchEvent(event);
        if (type === 'pointermove')
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      });
    await point('pointerdown', 1300, 24);
    clock.mockReturnValue(200);
    await point('pointermove', 900, 108);
    expect(node.parentElement?.dataset['reviewDropConflict']).toBe('true');
    expect(test.host.querySelector('output')?.parentElement).toBe(test.host);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true }));
    });
    expect(node.parentElement?.hasAttribute('data-review-drop-conflict')).toBe(false);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift' }));
    });
    expect(node.parentElement?.dataset['reviewDropConflict']).toBe('true');
    await point('pointerup', 900, 108);
    expect(test.current()).toEqual(before);
    await point('pointerdown', 1300, 24);
    clock.mockReturnValue(400);
    await point('pointermove', 1294, 108);
    expect(node.parentElement?.style.transform).toBe('translateY(84px)');
    expect(node.parentElement?.hasAttribute('data-review-drop-conflict')).toBe(false);
    await point('pointerup', 1294, 108);
    expect(test.current().tracks[1]?.clips).toHaveLength(0);
    expect(test.current().tracks[0]?.clips).toEqual([...before.tracks[0]!.clips, moved]);
    const accepted = test.clips().find((item) => item.dataset['reviewVideoClip'] === moved.id)!;
    expect(accepted.getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.current()).toEqual(before);
    const original = test.clips().find((item) => item.dataset['reviewVideoClip'] === moved.id)!;
    await act(async () => {
      original.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, altKey: true, key: 'ArrowDown' })
      );
    });
    expect(test.current().tracks[0]?.clips.at(-1)).toEqual(moved);
    await act(async () => {
      await test.session.history('undo');
    });
    const restored = test.clips().find((item) => item.dataset['reviewVideoClip'] === moved.id)!;
    restored.setPointerCapture = vi.fn();
    await point('pointerdown', 1300, 24, true, restored);
    clock.mockReturnValue(600);
    await point('pointermove', 900, 108, true, restored);
    // Shift inserts at the dragged coordinate even inside an occupied clip.
    expect(restored.parentElement?.style.left).toBe('50%');
    expect(restored.parentElement?.dataset['reviewInserting']).toBe('true');
    await point('pointermove', 400, 108, true, restored);
    expect(restored.parentElement?.style.left).toBe('18.75%');
    expect(restored.parentElement?.dataset['reviewInserting']).toBe('true');
    await point('pointermove', 100, 108, true, restored);
    expect(restored.parentElement?.dataset['reviewInserting']).toBe('true');
    expect(restored.parentElement?.style.left).toBe('0%');
    await point('pointerup', 100, 108, true, restored);
    expect(test.current().tracks[0]?.clips).toEqual([
      { ...moved, start: 0 },
      { ...before.tracks[0]!.clips[0]!, start: 4 },
    ]);
    expect(test.current().tracks[1]?.clips).toHaveLength(0);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.current()).toEqual(before);

    // A restorable cut still occupies a span in the destination, unlike an open gap.
    await act(async () => {
      await test.session.commitSequence({
        kind: 'cut',
        trackId: before.tracks[0]!.id,
        range: { start: 6, end: 10 },
        mode: 'background',
      });
    });
    const withCut = test.current();
    expect(withCut.tracks[0]!.clips[1]?.cut?.mode).toBe('background');
    const blocked = test.host.querySelector<HTMLButtonElement>(
      '[data-review-video-clip="' + moved.id + '"]'
    )!;
    blocked.setPointerCapture = vi.fn();
    await point('pointerdown', 1300, 24, true, blocked);
    clock.mockReturnValue(800);
    await point('pointermove', 900, 108, true, blocked);
    expect(test.host.querySelector('output')).not.toBeNull();
    expect(blocked.parentElement!.hasAttribute('data-review-inserting')).toBe(false);
    await point('pointerup', 900, 108, true, blocked);
    expect(test.current()).toEqual(withCut);
  } finally {
    clock.mockRestore();
    await test.dispose();
  }
});

it('preserves both clip nodes, thumbnails and grip positions across a change of video focus', async () => {
  const test = fixture();
  try {
    await test.render();
    await act(async () => {
      await test.session.commitSequence({
        kind: 'insert',
        time: 0,
        newTrack: true,
        trackId: 'other',
        source: material,
        ripple: false,
      });
    });
    const originals = test.clips();
    expect(originals).toHaveLength(2);
    const classBefore = originals[0]!.className;
    const canvases = originals.map((b) => b.querySelector('canvas'));
    await act(async () => originals[0]!.click());
    expect(test.clips()[0] === originals[0]).toBe(true);
    expect(test.clips()[1] === originals[1]).toBe(true);
    expect(test.clips()[0]!.className).toEqual(classBefore);
    expect(originals[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(originals[1]!.parentElement!.querySelectorAll('[data-edge]')).toHaveLength(2);
    await act(async () => originals[1]!.click());
    for (const [index, button] of test.clips().entries()) {
      expect(button === originals[index]).toBe(true);
      expect(button.querySelector('canvas') === canvases[index]).toBe(true);
    }
  } finally {
    await test.dispose();
  }
});

it('keeps linked sound under the video owner and folds its controls without editing', async () => {
  const test = fixture();
  try {
    await test.render();
    const snapshot = test.current();
    const fold = test.button('sequenceExpand');
    expect(fold).toBeTruthy();
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(test.button('testSoundLane')).toBeNull();
    await act(async () => fold.click());
    expect(fold.getAttribute('aria-expanded')).toBe('true');
    expect(test.button('testSoundLane')).toBeTruthy();
    await act(async () => fold.click());
    expect(test.button('testSoundLane')).toBeNull();
    expect(test.current()).toBe(snapshot);
    await act(async () => test.button('sequenceMute').click());
    expect(test.current().tracks[0]!.audio.muted).toBe(true);
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    await act(async () => test.button('sequenceMute').click());
    expect(test.current().tracks[0]!.audio.muted).toBe(false);
  } finally {
    await test.dispose();
  }
});

it('separates style hit targets from joins on the active video track', async () => {
  const test = fixture();
  try {
    await test.render();
    await act(async () => {
      await test.session.commitSequence({
        kind: 'split',
        trackId: 'screen',
        clipId: 'a1',
        time: 4,
      });
      await test.session.commitSequence({
        kind: 'style',
        trackId: 'screen',
        replace: false,
        style: { id: 's', start: 3, end: 5, appearance: {} },
      });
    });
    const style = test.button('sourceStyleBlock');
    const clip = test.clips()[0]!;
    expect(style).toBeTruthy();
    expect(style.closest('[data-review-detail="style"]')).toBeTruthy();
    const lane = style.closest<HTMLElement>('[data-review-style-lane]')!;
    expect(lane?.style.height).toBe('36px');
    expect(lane.className).toContain('sniptale-color-surface-hover');
    expect(style.className).toContain('inset-y-0.5');
    expect(clip.closest('[data-review-clip-row]')).toBeTruthy();
    expect(clip.closest('[data-review-clip-row]')!.contains(style)).toBe(false);
    const snapshot = test.current();
    await act(async () => test.button('sequenceExpand').click());
    expect(test.button('sourceStyleBlock')).toBeNull();
    expect(test.current()).toBe(snapshot);
    await act(async () => test.button('sequenceExpand').click());
    expect(test.button('sourceStyleBlock')).toBeTruthy();
  } finally {
    await test.dispose();
  }
});

it('confirms shared layouts and removes the separate camera track in one operation', async () => {
  const test = fixture();
  try {
    await test.render(0);
    expect(test.button('sequenceTrackActions')).toBeNull();
    await act(async () => test.button('sequenceInsert').click());
    await test.select();
    const label = translate('gallery.videoReview.sequenceDestination');
    await act(async () =>
      test.host.querySelector<HTMLButtonElement>('aside [aria-label="' + label + '"]')!.click()
    );
    const option = [...document.querySelectorAll<HTMLButtonElement>('[role=option]')].find((item) =>
      item.textContent?.includes(translate('gallery.videoReview.sequenceNewTrack'))
    );
    await act(async () => option!.click());
    const cameraLabel = translate('gallery.videoReview.presenterRole');
    const toggle = [...test.host.querySelectorAll('aside *')].find(
      (el) => el.textContent === cameraLabel
    );
    const buttons = toggle!.parentElement!.querySelectorAll<HTMLButtonElement>('button');
    await act(async () => buttons[buttons.length - 1]!.click());
    expect(document.body.textContent).toContain(translate('gallery.videoReview.presenterRole'));
    await test.confirm();
    const [main, camera] = test.current().tracks;
    expect(camera).toMatchObject({
      webcam: {
        enabled: true,
        decoration: { mirrored: false },
        position: { layout: { kind: 'window' } },
      },
      audio: { muted: true },
    });
    await act(async () => {
      await test.session.commitSequence({
        kind: 'webcam-layout',
        trackId: camera!.id,
        value: { ...camera!.webcam!, enabled: false },
      });
      await test.session.commitSequence({
        kind: 'position',
        trackId: camera!.id,
        value: { ...camera!.position, layout: { kind: 'pair', partnerId: main!.id } },
      });
    });
    await test.configure();
    const remove = test.host.querySelectorAll<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.sequenceRemoveTrack"]'
    );
    expect(remove).toHaveLength(2);
    await act(async () => remove[1]!.click());
    const modal = document.querySelector('dialog[open][role=alertdialog]');
    expect(
      modal?.querySelector('[data-ui="gallery.videoReview.sequenceDeleteTrack"]')
    ).toBeTruthy();
    await act(async () => {
      modal!.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(document.querySelector('dialog[open][role=alertdialog]')).toBeNull();
    expect(test.current().tracks).toHaveLength(2);
    await act(async () => remove[1]!.click());
    expect(document.body.textContent).toContain(
      translate('gallery.videoReview.sequenceRemovePartners').replace(
        '{tracks}',
        translate('gallery.videoReview.sequenceTrack').replace('{number}', '2')
      )
    );
    expect(test.current().tracks).toHaveLength(2);
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.sequenceDeleteTrack"]')!
        .click()
    );
    expect(test.current().tracks).toHaveLength(1);
    expect(test.current().tracks[0]?.position.layout.kind).toBe('window');
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.current().tracks[1]?.position.layout).toEqual({
      kind: 'pair',
      partnerId: main!.id,
    });
  } finally {
    await test.dispose();
  }
});

it('does not render nested focus labels on mute, base position or clip selection', async () => {
  const test = fixture(12, { trackId: 'nested', compact: false });
  try {
    await test.render();
    await act(async () => {
      await test.session.commitSequence({
        kind: 'insert',
        time: 0,
        newTrack: true,
        trackId: 'other',
        source: material,
        ripple: false,
      });
    });
    for (const toggle of test.host.querySelectorAll<HTMLButtonElement>(
      '[data-review-disclosure][aria-expanded=false]'
    )) {
      await act(async () => toggle.click());
    }
    expect(test.host.querySelectorAll('[data-review-header-detail=zoom]')).toHaveLength(2);
    expect(test.detailRenders).toHaveBeenCalled();
    test.detailRenders.mockClear();
    await act(async () => test.button('sequenceMute').click());
    expect.soft(test.detailRenders).not.toHaveBeenCalled();
    test.detailRenders.mockClear();
    const track = test.current().tracks[1]!;
    await act(async () => {
      await test.session.commitSequence({
        kind: 'position',
        trackId: track.id,
        value: {
          ...track.position,
          layout: { kind: 'pair', partnerId: test.current().tracks[0]!.id },
        },
      });
    });
    expect.soft(test.detailRenders).not.toHaveBeenCalled();
    test.detailRenders.mockClear();
    await act(async () => test.clips()[0]!.click());
    expect(test.detailRenders).not.toHaveBeenCalled();
  } finally {
    await test.dispose();
  }
});

it('restores a hidden video after the other track is removed', async () => {
  const test = fixture();
  try {
    await test.render();
    expect(test.button('sequenceVisibility')).toBeNull();
    await act(async () => {
      await test.session.commitSequence({
        kind: 'insert',
        time: 0,
        newTrack: true,
        trackId: 'other',
        source: material,
        ripple: false,
      });
    });
    await act(async () => test.button('sequenceVisibility').click());
    const hidden = test.current().tracks.find((track) => !track.visible)!;
    const visible = test.current().tracks.find((track) => track.visible)!;
    await act(async () => {
      await test.session.commitSequence({ kind: 'delete-track', trackId: visible.id });
    });
    expect(test.current().tracks).toMatchObject([{ id: hidden.id, visible: false }]);
    expect(test.button('sequenceVisibility')?.getAttribute('aria-pressed')).toBe('true');
    await act(async () => test.button('sequenceVisibility').click());
    expect(test.current().tracks).toMatchObject([{ id: hidden.id, visible: true }]);
    expect(test.button('sequenceVisibility')).toBeNull();
  } finally {
    await test.dispose();
  }
});

it('offers insertion on the remaining empty video row in basic mode', async () => {
  const sequence = sequenceFixture();
  const mic = {
    ...sequence.sources[0]!,
    id: 'mic',
    assetId: 'bytes-mic',
    mediaId: 'recording:mic',
    width: 0,
    height: 0,
    mimeType: 'audio/webm',
    recording: { id: 'mic', groupId: 'capture', role: 'microphone' as const },
  };
  const test = fixture(12, undefined, 'basic', {
    ...sequence,
    sources: [...sequence.sources, mic],
    sounds: [
      {
        id: 'speech',
        lane: 'voiceover',
        sourceId: 'mic',
        start: 0,
        sourceStart: 0,
        sourceEnd: 4,
        rate: 1,
        offset: 0,
        holds: [],
        audio: { muted: false, volume: 1 },
        gains: [],
      },
    ],
  });
  try {
    await test.render(0);
    expect(test.button('sequenceInsert')).toBeNull();
    await act(async () => {
      await test.session.commitSequence({
        kind: 'remove',
        trackId: 'screen',
        clipId: 'a1',
        ripple: true,
      });
    });
    expect(test.current().tracks).toMatchObject([{ id: 'screen', clips: [] }]);
    expect(test.button('sequenceInsert')).toBeTruthy();
    await act(async () => test.button('sequenceInsert').click());
    await test.select();
    await test.confirm();
    expect(test.current().tracks).toHaveLength(1);
    expect(test.current().tracks[0]?.clips).toHaveLength(1);
    expect(test.button('sequenceInsert')).toBeNull();
  } finally {
    await test.dispose();
  }
});

it.each(['music', 'voiceover'] as const)(
  'keeps Basic insertion after only detached %s remains',
  async (lane) => {
    const test = fixture(12, undefined, 'basic');
    try {
      await test.render(0);
      await act(async () => {
        await test.session.commitSequence({
          kind: 'detach',
          trackId: 'screen',
          clipId: 'a1',
          lane,
        });
        await test.session.commitSequence(
          lane === 'music'
            ? { kind: 'remove', trackId: 'screen', clipId: 'a1', ripple: true }
            : { kind: 'delete-track', trackId: 'screen' }
        );
      });
      const detached = test.current().sounds;
      expect(detached).toMatchObject([{ lane, sourceId: 'A' }]);
      expect(test.current().tracks.flatMap((track) => track.clips)).toEqual([]);
      expect(test.button('sequenceInsert')).toBeTruthy();
      await act(async () => test.button('sequenceInsert').click());
      await test.select();
      await test.confirm();
      expect(test.current().tracks).toHaveLength(1);
      expect(test.current().tracks[0]?.clips).toHaveLength(1);
      expect(test.current().sounds).toEqual(detached);
      expect(test.button('sequenceInsert')).toBeNull();
    } finally {
      await test.dispose();
    }
  }
);

it('configures style and composition independently from the video track', async () => {
  const test = fixture();
  try {
    await test.configure();
    const before = test.current();
    for (const [lane, selector] of [
      ['style', '[data-review-header-detail="style"]'],
      ['composition', '[data-review-header-track="composition"]'],
    ] as const) {
      const header = test.host.querySelector<HTMLElement>(selector)!;
      expect(header.querySelector('.review-track-reorder')).toBeTruthy();
      expect(header.querySelector('[data-review-row-visibility]')).toBeTruthy();
      const pin = header.querySelector<HTMLButtonElement>('.review-track-pin')!;
      expect(pin.getAttribute('aria-pressed')).toBe('false');
      await act(async () => pin.click());
      expect(pin.getAttribute('aria-pressed')).toBe('true');
      await act(async () =>
        header.querySelector<HTMLButtonElement>('[data-review-track-locked]')!.click()
      );
      expect(test.session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks?.[lane]).toBe(
        true
      );
    }
    expect(
      test.session.getSnapshot().snapshot.workspace.advanced.ui.lockedTracks?.source
    ).toBeFalsy();
    const track = before.tracks[0]!;
    await expect(
      test.session.commitSequence({
        kind: 'style',
        trackId: track.id,
        replace: false,
        style: { id: 's', start: 3, end: 5, appearance: {} },
      })
    ).rejects.toThrow('track-locked:style');
    await expect(
      test.session.commitSequence({
        kind: 'composition',
        value: { initial: { items: [], padding: 0.1 }, points: [] },
      })
    ).rejects.toThrow('track-locked:composition');
    expect(test.current()).toEqual(before);
  } finally {
    await test.dispose();
  }
});

it('keeps composition below the video rows when source is pinned by default', async () => {
  const test = fixture();
  try {
    await test.render();
    const rows = () => [
      ...test.host.querySelectorAll<HTMLElement>(
        '[data-review-track="source"][data-review-owner]:not([data-review-detail]), [data-review-track="composition"]'
      ),
    ];
    const layout = test.host.querySelector<HTMLElement>('[data-review-track="composition"]')!;
    expect(rows().map((row) => row.dataset['reviewTrack'])).toEqual(['source', 'composition']);
    expect(rows()[0]!.hasAttribute('data-review-track-pinned')).toBe(true);
    expect(layout.hasAttribute('data-review-track-pinned')).toBe(false);
    await act(async () => {
      await test.session.commitSequence({
        kind: 'insert',
        time: 0,
        newTrack: true,
        trackId: 'other',
        source: material,
        ripple: false,
      });
    });
    expect(rows().map((row) => row.dataset['reviewTrack'])).toEqual([
      'source',
      'source',
      'composition',
    ]);
    expect(rows().every((row) => !row.hasAttribute('data-review-track-pinned'))).toBe(true);
    await act(async () => test.headers()[1]!.click());
    expect(rows().at(-1)).toBe(layout);
    expect(test.host.querySelectorAll('[data-review-header-track="composition"]')).toHaveLength(1);
  } finally {
    await test.dispose();
  }
});

it('selects an empty style lane separately and toggles only its appearance with undo', async () => {
  const test = fixture();
  try {
    await test.render();
    await act(async () => test.button('sequenceExpand').click());
    const row = () => test.host.querySelector('[data-review-detail="style"]');
    expect(row()).toBeTruthy();
    await act(async () =>
      test.host
        .querySelector<HTMLButtonElement>(
          '[data-review-header-detail="style"] [data-review-track-select]'
        )!
        .click()
    );
    expect(row()?.getAttribute('data-review-track-selected')).toBe('true');
    expect(test.headers()[0]?.getAttribute('aria-pressed')).not.toBe('true');
    const before = test.current().tracks[0]!;
    await act(async () => test.button('sequenceStyleVisibility').click());
    expect(test.current().tracks[0]).toEqual({ ...before, styleHidden: true });
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.current().tracks[0]).toEqual(before);
    await test.configure();
    await act(async () => test.button('sequenceStyleVisibility').click());
    expect(test.current().tracks[0]).toEqual({ ...before, styleHidden: true });
    await act(async () => test.button('sequenceStyleVisibility').click());
    const toggle = () =>
      test.host.querySelector<HTMLButtonElement>(
        '[data-review-header-detail="style"] [role="switch"]'
      )!;
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    await act(async () => toggle().click());
    expect(test.current().tracks[0]).toEqual({ ...before, styleHidden: true });
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    await act(async () => toggle().click());
    expect(test.current().tracks[0]).toEqual(before);
  } finally {
    await test.dispose();
  }
});

it(
  'expands the single video track with nested lanes on basic to advanced transition ' +
    'and allows manual collapse',
  async () => {
    const test = fixture(12, { trackId: 'nested', compact: false }, 'basic');
    try {
      await test.render();
      expect(test.button('sequenceExpand')).toBeNull();
      expect(test.host.querySelector('[data-review-header-detail="zoom"]')).toBeNull();
      expect(test.host.querySelector('[data-review-detail="style"]')).toBeNull();
      expect(test.button('testSoundLane')).toBeNull();

      await test.setMode('advanced');

      const fold = test.button('sequenceExpand');
      expect(fold).toBeTruthy();
      expect(fold.getAttribute('aria-expanded')).toBe('true');
      expect(test.host.querySelector('[data-review-header-detail="zoom"]')).toBeTruthy();
      expect(test.host.querySelector('[data-review-detail="style"]')).toBeTruthy();
      expect(test.button('testSoundLane')).toBeTruthy();

      await act(async () => fold.click());
      expect(fold.getAttribute('aria-expanded')).toBe('false');
      expect(test.host.querySelector('[data-review-header-detail="zoom"]')).toBeNull();
      expect(test.host.querySelector('[data-review-detail="style"]')).toBeNull();
      expect(test.button('testSoundLane')).toBeNull();

      await test.render();
      expect(test.button('sequenceExpand').getAttribute('aria-expanded')).toBe('false');
      expect(test.host.querySelector('[data-review-header-detail="zoom"]')).toBeNull();
      expect(test.host.querySelector('[data-review-detail="style"]')).toBeNull();
      expect(test.button('testSoundLane')).toBeNull();

      await test.setMode('basic');
      expect(test.button('sequenceExpand')).toBeNull();
      await test.setMode('advanced');
      expect(test.button('sequenceExpand').getAttribute('aria-expanded')).toBe('false');
      expect(test.host.querySelector('[data-review-header-detail="zoom"]')).toBeNull();
      expect(test.host.querySelector('[data-review-detail="style"]')).toBeNull();
      expect(test.button('testSoundLane')).toBeNull();
    } finally {
      await test.dispose();
    }
  }
);

it('keeps multi-track video rows collapsed on basic to advanced transition', async () => {
  const base = sequenceFixture(12);
  const multiTrack = {
    ...base,
    sources: [...base.sources, material],
    tracks: [
      ...base.tracks,
      {
        ...base.tracks[0]!,
        id: 'other',
        clips: [{ ...base.tracks[0]!.clips[0]!, id: 'b1', sourceId: material.id, sourceEnd: 4 }],
      },
    ],
  };
  const test = fixture(12, { trackId: 'nested', compact: false }, 'basic', multiTrack);
  try {
    await test.render();
    expect(test.host.querySelectorAll('[data-review-disclosure]')).toHaveLength(0);

    await test.setMode('advanced');

    const folds = [...test.host.querySelectorAll<HTMLButtonElement>('[data-review-disclosure]')];
    expect(folds).toHaveLength(2);
    expect(folds.map((fold) => fold.getAttribute('aria-expanded'))).toEqual(['false', 'false']);
    expect(test.host.querySelector('[data-review-header-detail="zoom"]')).toBeNull();
  } finally {
    await test.dispose();
  }
});

it('awaits async commit for inactive track styles across rejection, mismatch and acceptance', async () => {
  const base = sequenceFixture(12);
  const multiTrack = {
    ...base,
    tracks: [
      ...base.tracks,
      {
        ...base.tracks[0]!,
        id: 'other',
        clips: [{ ...base.tracks[0]!.clips[0]!, id: 'b1', occurrenceId: 'second' }],
      },
    ],
  };
  const test = fixture(12, { trackId: 'nested', compact: false }, 'advanced', multiTrack);
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    await test.render(0);
    await act(async () => {
      await test.session.commitSequence({
        kind: 'style',
        trackId: 'other',
        replace: false,
        style: { id: 'other-style', start: 3, end: 6, appearance: {} },
      });
    });

    await act(async () => {
      for (const fold of test.host.querySelectorAll<HTMLButtonElement>(
        '[data-review-disclosure][aria-expanded=false]'
      ))
        fold.click();
    });
    const block = test.host.querySelector<HTMLDivElement>(
      '[data-review-removal-key="source-style:other-style"]'
    )!;
    expect(block).toBeTruthy();
    expect(block.style.left).toBe('25%');
    vi.spyOn(block.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 1200, 36)
    );
    block.setPointerCapture = vi.fn();
    block.hasPointerCapture = vi.fn(() => false);
    block.releasePointerCapture = vi.fn();

    let now = 0;
    const drag = async (fromX: number, toX: number, pointerId: number) => {
      const dispatch = (type: string, clientX: number) => {
        const event = new MouseEvent(type, {
          bubbles: true,
          clientX,
          altKey: true,
          button: 0,
        });
        Object.defineProperty(event, 'pointerId', { value: pointerId });
        block.dispatchEvent(event);
      };
      await act(async () => {
        clock.mockReturnValue(now);
        dispatch('pointerdown', fromX);
        now += 200;
        clock.mockReturnValue(now);
        dispatch('pointermove', toX);
        dispatch('pointerup', toX);
      });
    };

    const originalCommit = test.session.commitSequence.bind(test.session);
    let pending:
      | {
          resolve(value: Awaited<ReturnType<typeof originalCommit>>): void;
          reject(error: unknown): void;
          run: () => ReturnType<typeof originalCommit>;
          command: Parameters<typeof originalCommit>[0];
          admission: Parameters<typeof originalCommit>[1];
        }
      | undefined;
    const commitSpy = vi.spyOn(test.session, 'commitSequence').mockImplementation(
      (command, admission) =>
        new Promise((resolve, reject) => {
          pending = {
            resolve,
            reject,
            run: () => originalCommit(command, admission),
            command,
            admission,
          };
        })
    );

    // 1. Rejection holds preview until settled, then releases preview and committing lock.
    await drag(400, 700, 1);
    expect(commitSpy).toHaveBeenCalledTimes(1);
    expect(block.style.left).toBe('50%');
    await drag(700, 500, 2);
    expect(commitSpy).toHaveBeenCalledTimes(1);
    expect(block.style.left).toBe('50%');

    await act(async () => {
      pending!.reject(new Error('storage'));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(block.style.left).toBe('25%');

    // 2. Accepted commit whose range mismatches requested placement still settles without selecting.
    await drag(400, 700, 3);
    expect(commitSpy).toHaveBeenCalledTimes(2);
    expect(block.style.left).toBe('50%');
    await act(async () => {
      const current = pending!;
      const command = current.command;
      if (command.kind !== 'style') throw new Error('expected style command');
      const result = await originalCommit(
        { ...command, style: { ...command.style, start: 4.5, end: 7.5 } },
        current.admission
      );
      current.resolve(result);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(block.style.left).toBe('37.5%');
    expect(
      test.host
        .querySelector('[data-review-detail="style"]')
        ?.getAttribute('data-review-track-selected')
    ).not.toBe('true');

    // 3. Matching acceptance holds preview until commit resolves, then selects the style lane.
    await drag(550, 700, 4);
    expect(commitSpy).toHaveBeenCalledTimes(3);
    expect(block.style.left).toBe('50%');
    await drag(700, 550, 5);
    expect(commitSpy).toHaveBeenCalledTimes(3);
    expect(block.style.left).toBe('50%');
    await act(async () => {
      const result = await pending!.run();
      pending!.resolve(result);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(test.current().tracks[1]?.styles[0]).toMatchObject({
      id: 'other-style',
      start: 6,
      end: 9,
    });
    expect(
      test.host
        .querySelector('[data-review-detail="style"]')
        ?.getAttribute('data-review-track-selected')
    ).toBe('true');
  } finally {
    clock.mockRestore();
    await test.dispose();
  }
});

it('commits a multi-material batch through commitSequence insert-batch with admission checks', async () => {
  const test = fixture(12);
  try {
    const commitSpy = vi
      .spyOn(test.session, 'commitSequence')
      .mockResolvedValue(undefined as never);
    vi.spyOn(test.session, 'previewSequenceInsert').mockImplementation(async (mediaId: string) => ({
      id: `src-${mediaId}`,
      duration: 4,
      width: 1280,
      height: 720,
      hasAudio: true,
      version: 'v-batch-1',
    }));

    await test.render();
    await act(async () => {
      dispatchTimelineDrop({
        kind: 'inspector',
        trackId: test.current().tracks[0]!.id,
        time: 2,
        audioLane: 'music',
        items: [
          {
            kind: 'library',
            mediaId: 'recording:v1',
            mediaKind: 'video',
            filename: 'v1.mp4',
            duration: 4,
          },
          {
            kind: 'library',
            mediaId: 'project-asset:bgm',
            mediaKind: 'audio',
            filename: 'bgm.wav',
            duration: 6,
          },
        ],
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    const confirm = document.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.batchConfirm"]'
    );
    expect(confirm).toBeTruthy();
    expect(confirm?.disabled).toBe(false);

    await act(async () => {
      confirm!.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(commitSpy).toHaveBeenCalledTimes(1);
    const [command, admission] = commitSpy.mock.calls[0]!;
    expect(command).toMatchObject({
      kind: 'insert-batch',
      items: [
        expect.objectContaining({
          kind: 'insert',
          mediaId: 'recording:v1',
          time: 2,
        }),
      ],
      audio: [
        {
          mediaId: 'project-asset:bgm',
          lane: 'music',
          time: 2,
          duration: 6,
        },
      ],
    });
    expect(admission).toMatchObject({
      version: 'v-batch-1',
      available: expect.any(Function),
      signal: expect.any(AbortSignal),
    });
  } finally {
    await test.dispose();
  }
});

async function waitUntil(condition: () => boolean, limit = 40) {
  for (let i = 0; i < limit; i += 1) {
    if (condition()) return;
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

function dispatchTrackDrag(
  target: Element,
  type: string,
  options: { clientX?: number; altKey?: boolean; files?: File[]; types?: string[] } = {}
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: options.clientX ?? 0,
    altKey: options.altKey ?? false,
  });
  const files = options.files ?? [];
  const types = options.types ?? (files.length > 0 ? ['Files'] : []);
  const dataTransfer = { files, types, dropEffect: '' };
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  target.dispatchEvent(event);
  return { event, dataTransfer };
}

it('handles video track drag/drop hover, cancel, blocked payloads, and file drops', async () => {
  const importVideo = vi.fn(async () => 'recording:file-1');
  const test = fixture(12, undefined, 'advanced', sequenceFixture(12), { importVideo });
  try {
    vi.spyOn(test.session, 'previewSequenceInsert').mockImplementation(async (mediaId: string) => ({
      id: `src-${mediaId}`,
      duration: 4,
      width: 1280,
      height: 720,
      hasAudio: true,
      version: 'v-drop',
    }));
    await test.render(0);

    const scope = test.host.querySelector<HTMLDivElement>('[data-review-drop-scope]')!;
    vi.spyOn(scope, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));
    const overlay = () =>
      test.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.batchDropOverlay"]');

    // Unrelated drag without internal payload or files is ignored.
    await act(async () => {
      dispatchTrackDrag(scope, 'dragenter', { clientX: 300 });
    });
    expect(overlay()).toBeNull();

    // The browser may advertise files without revealing names until drop.
    await act(async () => {
      dispatchTrackDrag(scope, 'dragenter', { types: ['Files'] });
      dispatchTrackDrag(scope, 'dragenter', { types: ['Files'] });
      dispatchTrackDrag(scope, 'dragleave');
    });
    expect(overlay()?.textContent).toContain(translate('gallery.videoReview.batchDropFilesTitle'));
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(overlay()).toBeNull();
    expect(importVideo).not.toHaveBeenCalled();

    // Internal visual drag shows footprint overlay and dismisses on Escape and dragend.
    startInternalDrag({
      kind: 'inspector-media',
      items: [
        {
          kind: 'library',
          mediaId: 'recording:v1',
          mediaKind: 'video',
          filename: 'clip.mp4',
          duration: 3,
        },
      ],
      label: 'clip.mp4',
    });
    await act(async () => {
      dispatchTrackDrag(scope, 'dragenter', { clientX: 300 });
      const over = dispatchTrackDrag(scope, 'dragover', { clientX: 300, altKey: true });
      expect(over.dataTransfer.dropEffect).toBe('copy');
    });
    expect(overlay()?.querySelector('[data-review-batch-footprint]')).toBeTruthy();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(overlay()).toBeNull();

    await act(async () => {
      dispatchTrackDrag(scope, 'dragenter', { clientX: 600 });
    });
    expect(overlay()).toBeTruthy();
    await act(async () => {
      window.dispatchEvent(new Event('dragend'));
    });
    expect(overlay()).toBeNull();

    // Internal audio-only drag onto a video track is blocked and clears internal drag on drop.
    startInternalDrag({
      kind: 'inspector-media',
      items: [
        {
          kind: 'library',
          mediaId: 'project-asset:a1',
          mediaKind: 'audio',
          filename: 'bgm.mp3',
          duration: 5,
        },
      ],
      label: 'bgm.mp3',
    });
    await act(async () => {
      dispatchTrackDrag(scope, 'dragenter', { clientX: 400 });
      const over = dispatchTrackDrag(scope, 'dragover', { clientX: 400 });
      expect(over.dataTransfer.dropEffect).toBe('none');
    });
    expect(overlay()?.dataset['dropBlocked']).toBe('true');
    expect(overlay()?.textContent).toContain(
      translate('gallery.videoReview.batchDropAudioOnVideoBlocked')
    );
    await act(async () => {
      dispatchTrackDrag(scope, 'drop', { clientX: 400 });
    });
    expect(overlay()).toBeNull();
    expect(document.querySelector('[data-ui="gallery.videoReview.batchConfirm"]')).toBeNull();

    // Locked track blocks external file drops.
    const fileA = new File(['v1'], 'one.mp4', { type: 'video/mp4' });
    const fileB = new File(['v2'], 'two.mp4', { type: 'video/mp4' });
    await act(async () => {
      await test.session.commitSequence({ kind: 'lock', trackId: 'screen', locked: true });
    });
    await act(async () => {
      dispatchTrackDrag(scope, 'dragenter', { clientX: 200, files: [fileA] });
      const over = dispatchTrackDrag(scope, 'dragover', { clientX: 200, files: [fileA] });
      expect(over.dataTransfer.dropEffect).toBe('none');
    });
    expect(overlay()?.dataset['dropBlocked']).toBe('true');
    expect(overlay()?.textContent).toContain(translate('gallery.videoReview.trackEditBlocked'));
    await act(async () => {
      dispatchTrackDrag(scope, 'drop', { clientX: 200, files: [fileA] });
    });
    expect(document.querySelector('[data-ui="gallery.videoReview.batchConfirm"]')).toBeNull();

    await act(async () => {
      await test.session.commitSequence({ kind: 'lock', trackId: 'screen', locked: false });
    });

    // Single file hover shows filename and clears on dragleave.
    await act(async () => {
      dispatchTrackDrag(scope, 'dragenter', { clientX: 200, files: [fileA] });
    });
    expect(overlay()?.textContent).toContain('one.mp4');
    await act(async () => {
      dispatchTrackDrag(scope, 'dragleave', { clientX: 200, files: [fileA] });
    });
    expect(overlay()).toBeNull();

    // Multi-file drop shows count label and opens the batch panel, which can be cancelled.
    await act(async () => {
      dispatchTrackDrag(scope, 'dragenter', { clientX: 400, files: [fileA, fileB] });
    });
    expect(overlay()?.textContent).toContain(
      translate('gallery.videoReview.batchSelectedCount').replace('{count}', '2')
    );
    await act(async () => {
      dispatchTrackDrag(scope, 'drop', { clientX: 400, files: [fileA, fileB] });
    });
    await waitUntil(
      () => document.querySelectorAll('[data-ui="gallery.videoReview.batchList"] li').length === 2
    );

    const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent === translate('common.actions.cancel')
    )!;
    await act(async () => cancel.click());
    expect(document.querySelector('[data-ui="gallery.videoReview.batchConfirm"]')).toBeNull();
  } finally {
    await test.dispose();
  }
});

it('resolves a connected single drop before preview and commits the admitted id', async () => {
  const test = fixture(12, undefined, 'advanced');
  try {
    const commit = vi.spyOn(test.session, 'commitSequence').mockResolvedValue(undefined as never);
    const preview = vi.spyOn(test.session, 'previewSequenceInsert').mockResolvedValue({
      id: 'src',
      duration: 2,
      width: 1280,
      height: 720,
      hasAudio: true,
      version: 'v1',
    });
    await test.render(0);
    const gate = Promise.withResolvers<{ id: string }>();
    const read = vi.fn(() => gate.promise);
    vi.stubGlobal('sniptaleConnectedGallery', { read });
    const scope = test.host.querySelector<HTMLDivElement>('[data-review-drop-scope]')!;
    vi.spyOn(scope, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));
    startInternalDrag({
      kind: 'inspector-media',
      items: [
        {
          kind: 'library',
          mediaKind: 'video',
          mediaId: 'opaque',
          filename: 'clip.mp4',
          duration: 2,
          choice: { id: 'opaque', folderItem: { kind: 'media', id: 'recording:prepared' } },
        },
      ],
      label: 'clip.mp4',
    });
    await act(async () => {
      dispatchTrackDrag(scope, 'drop', { clientX: 1200, altKey: true });
    });
    expect(read).toHaveBeenCalledWith({ kind: 'prepare-library-item', id: 'opaque' });
    expect(preview).not.toHaveBeenCalled();
    await act(async () => {
      gate.resolve({ id: 'recording:prepared' });
    });
    expect(preview).toHaveBeenCalledWith('recording:prepared', expect.anything());
    expect(commit).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'insert', mediaId: 'recording:prepared' }),
      expect.objectContaining({ version: 'v1' })
    );
  } finally {
    await test.dispose();
  }
});

it('fast-paths single free video drop and falls back to batch on conflict or preview failure', async () => {
  const base = sequenceFixture(12);
  const offsetSequence = {
    ...base,
    tracks: [
      {
        ...base.tracks[0]!,
        clips: [{ ...base.tracks[0]!.clips[0]!, start: 2, sourceEnd: 10 }],
      },
    ],
  };
  const test = fixture(12, undefined, 'advanced', offsetSequence);
  try {
    const commitSpy = vi
      .spyOn(test.session, 'commitSequence')
      .mockResolvedValue(undefined as never);
    const previewSpy = vi.spyOn(test.session, 'previewSequenceInsert');

    await test.render(0);
    const scope = test.host.querySelector<HTMLDivElement>('[data-review-drop-scope]')!;
    vi.spyOn(scope, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));

    // 1. Free drop at t=12 commits directly without opening the batch panel.
    previewSpy.mockResolvedValueOnce({
      id: 'src-fast',
      duration: 4,
      width: 1280,
      height: 720,
      hasAudio: true,
      version: 'v-fast',
    });
    startInternalDrag({
      kind: 'inspector-media',
      items: [
        {
          kind: 'library',
          mediaId: 'recording:fast',
          mediaKind: 'video',
          filename: 'fast.mp4',
          duration: 4,
        },
      ],
      label: 'fast.mp4',
    });
    await act(async () => {
      dispatchTrackDrag(scope, 'drop', { clientX: 1200, altKey: true });
    });
    await waitUntil(() => commitSpy.mock.calls.length === 1);
    expect(commitSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'insert',
        mediaId: 'recording:fast',
        ripple: false,
      }),
      expect.objectContaining({ version: 'v-fast' })
    );
    expect(test.seek).toHaveBeenCalledWith(12);
    expect(document.querySelector('[data-ui="gallery.videoReview.batchConfirm"]')).toBeNull();

    // 2. Estimated free gap [0..1.5] conflicts once actual duration (5s) is verified -> batch fallback.
    previewSpy
      .mockResolvedValueOnce({
        id: 'src-long',
        duration: 5,
        width: 1280,
        height: 720,
        hasAudio: true,
        version: 'v-long',
      })
      .mockResolvedValueOnce({
        id: 'src-long',
        duration: 5,
        width: 1280,
        height: 720,
        hasAudio: true,
        version: 'v-long',
      });
    startInternalDrag({
      kind: 'inspector-media',
      items: [
        {
          kind: 'library',
          mediaId: 'recording:long',
          mediaKind: 'video',
          filename: 'long.mp4',
          duration: 1.5,
        },
      ],
      label: 'long.mp4',
    });
    await act(async () => {
      dispatchTrackDrag(scope, 'drop', { clientX: 0, altKey: true });
    });
    await waitUntil(
      () => document.querySelector('[data-ui="gallery.videoReview.batchConfirm"]') !== null
    );
    expect(commitSpy).toHaveBeenCalledTimes(1);

    // Close batch panel before testing rejection fallback.
    const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent === translate('common.actions.cancel')
    )!;
    await act(async () => cancel.click());

    // 3. Preview error during fast-path falls back to batch panel.
    previewSpy.mockRejectedValueOnce(new Error('transient')).mockResolvedValueOnce({
      id: 'src-retry',
      duration: 1.5,
      width: 1280,
      height: 720,
      hasAudio: true,
      version: 'v-retry',
    });
    startInternalDrag({
      kind: 'inspector-media',
      items: [
        {
          kind: 'library',
          mediaId: 'recording:retry',
          mediaKind: 'video',
          filename: 'retry.mp4',
          duration: 1.5,
        },
      ],
      label: 'retry.mp4',
    });
    await act(async () => {
      dispatchTrackDrag(scope, 'drop', { clientX: 0, altKey: true });
    });
    await waitUntil(
      () => document.querySelector('[data-ui="gallery.videoReview.batchConfirm"]') !== null
    );
  } finally {
    await test.dispose();
  }
});

it('edits the batch, resolves duplicates, retries errors and handles commit failures', async () => {
  const importVideo = vi
    .fn<NonNullable<ReviewPresentationSource['importVideo']>>()
    .mockResolvedValueOnce('recording:f1')
    .mockRejectedValueOnce(new Error('storage quota'))
    .mockResolvedValueOnce('recording:still-1')
    .mockResolvedValueOnce('recording:f1-copy')
    .mockResolvedValueOnce('recording:f2');
  const test = fixture(12, undefined, 'advanced', sequenceFixture(12), { importVideo });
  try {
    vi.spyOn(test.session, 'previewSequenceInsert').mockImplementation(async (mediaId: string) => ({
      id: `src-${mediaId}`,
      duration: 3,
      width: 1280,
      height: 720,
      hasAudio: true,
      version: 'v-batch-2',
    }));
    const commitSpy = vi
      .spyOn(test.session, 'commitSequence')
      .mockRejectedValueOnce(new Error('commit-boom'))
      .mockResolvedValueOnce(undefined as never);

    await test.render(2);

    const file1 = new File(['same-video'], 'clip.mp4', { type: 'video/mp4' });
    const dupSkip = new File(['same-video'], 'clip.mp4', { type: 'video/mp4' });
    const dupExisting = new File(['same-video'], 'clip.mp4', { type: 'video/mp4' });
    const dupCopy = new File(['same-video'], 'clip.mp4', { type: 'video/mp4' });
    const errFile = new File(['retry-video'], 'retry.mp4', { type: 'video/mp4' });
    const badFile = new File(['bad'], 'broken.txt', { type: 'text/plain' });

    await act(async () => {
      dispatchTimelineDrop({
        kind: 'inspector',
        trackId: test.current().tracks[0]!.id,
        time: 2,
        items: [
          { kind: 'file', file: file1 },
          { kind: 'file', file: dupSkip },
          { kind: 'file', file: dupExisting },
          { kind: 'file', file: dupCopy },
          { kind: 'file', file: errFile },
          { kind: 'file', file: badFile },
          { kind: 'library', mediaId: 'img-1', mediaKind: 'image', filename: 'slide.png' },
          {
            kind: 'library',
            mediaId: 'project-asset:bgm',
            mediaKind: 'audio',
            filename: 'bgm.wav',
            duration: 5,
          },
        ],
      });
    });

    const listItems = () =>
      Array.from(
        document.querySelectorAll<HTMLLIElement>('[data-ui="gallery.videoReview.batchList"] li')
      );
    await waitUntil(
      () =>
        listItems().length === 8 &&
        listItems().filter((li) => li.dataset['batchStatus'] === 'duplicate').length === 3 &&
        listItems().filter((li) => li.dataset['batchStatus'] === 'error').length === 2
    );

    // 1. Skip first duplicate
    const skipBtn = Array.from(listItems()[1]!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes(translate('gallery.videoReview.batchSkip'))
    )!;
    await act(async () => skipBtn.click());
    expect(listItems()[1]!.dataset['batchStatus']).toBe('skipped');

    // 2. Reuse existing for second duplicate
    const existingBtn = Array.from(
      listItems()[2]!.querySelectorAll<HTMLButtonElement>('button')
    ).find((b) => b.textContent?.includes(translate('gallery.videoReview.batchUseExisting')))!;
    await act(async () => existingBtn.click());
    await waitUntil(() => listItems()[2]!.dataset['batchStatus'] === 'ready');

    // 3. Add copy for third duplicate
    const copyBtn = Array.from(listItems()[3]!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes(translate('gallery.videoReview.batchAddCopy'))
    )!;
    await act(async () => copyBtn.click());
    await waitUntil(() => listItems()[3]!.dataset['batchStatus'] === 'ready');

    // 4. Retry failed video row
    const retryBtn = Array.from(listItems()[4]!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes(translate('gallery.videoReview.batchRetryRow'))
    )!;
    await act(async () => retryBtn.click());
    await waitUntil(() => listItems()[4]!.dataset['batchStatus'] === 'ready');

    // 5. Reorder, edit still duration, and switch audio lane
    const moveUpButtons = document.querySelectorAll<HTMLButtonElement>(
      `button[aria-label^="${translate('gallery.videoReview.batchMoveUp')}"]`
    );
    await act(async () => moveUpButtons[1]!.click());

    const durationInput = document.querySelector<HTMLInputElement>('aside input[type="number"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        durationInput,
        '4.5'
      );
      durationInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const laneSelect = document.querySelector<HTMLButtonElement>(
      `aside button[aria-label^="${translate('gallery.videoReview.batchAudioTarget')}"]`
    )!;
    await act(async () => laneSelect.click());
    const voiceoverOpt = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="option"]')
    ).find((opt) => opt.textContent?.includes(translate('gallery.videoReview.audioVoiceover')))!;
    await act(async () => voiceoverOpt.click());

    // 6. Switch to Free mode on occupied track -> conflict alert via SequenceControlsContext
    const modeSelect = document.querySelector<HTMLButtonElement>(
      `aside [aria-label="${translate('gallery.videoReview.insertMode')}"]`
    )!;
    await act(async () => modeSelect.click());
    const freeOpt = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="option"]')
    ).find((opt) => opt.textContent?.includes(translate('gallery.videoReview.placeFree')))!;
    await act(async () => freeOpt.click());
    const confirm = () =>
      document.querySelector<HTMLButtonElement>('[data-ui="gallery.videoReview.batchConfirm"]')!;
    expect(confirm().disabled).toBe(true);

    // 7. Switch destination track to New Track -> clears conflict
    const destSelect = document.querySelector<HTMLButtonElement>(
      `aside [aria-label="${translate('gallery.videoReview.sequenceDestination')}"]`
    )!;
    await act(async () => destSelect.click());
    const newTrackOpt = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="option"]')
    ).find((opt) => opt.textContent?.includes(translate('gallery.videoReview.sequenceNewTrack')))!;
    await act(async () => newTrackOpt.click());
    expect(confirm().disabled).toBe(false);

    // 8. Commit failure displays alert and keeps panel open for retry
    await act(async () => confirm().click());
    await waitUntil(() =>
      Boolean(document.body.textContent?.includes(translate('gallery.videoReview.sequenceFailed')))
    );
    expect(commitSpy).toHaveBeenCalledTimes(1);

    // 9. Retry commit succeeds partially and retains the unresolved broken.txt error row
    await act(async () => confirm().click());
    await waitUntil(() => listItems().length === 1);
    expect(commitSpy).toHaveBeenCalledTimes(2);
    expect(listItems()[0]!.dataset['batchStatus']).toBe('error');

    // 10. Removing the final remaining row exits the batch panel cleanly
    const removeLast = listItems()[0]!.querySelector<HTMLButtonElement>(
      `button[aria-label^="${translate('gallery.videoReview.batchRemoveRow')}"]`
    )!;
    await act(async () => removeLast.click());
    expect(document.querySelector('[data-ui="gallery.videoReview.batchConfirm"]')).toBeNull();
  } finally {
    await test.dispose();
  }
});

it('consumes pending start files, selects composition row, and surfaces split and preview failures', async () => {
  const importVideo = vi.fn(async () => 'recording:pending-1');
  const test = fixture(12, undefined, 'advanced', sequenceFixture(12), { importVideo });
  try {
    const previewSpy = vi
      .spyOn(test.session, 'previewSequenceInsert')
      .mockResolvedValueOnce({
        id: 'src-pending',
        duration: 4,
        width: 1280,
        height: 720,
        hasAudio: true,
        version: 'v-pending',
      })
      .mockRejectedValueOnce(new Error('preview-boom'))
      .mockResolvedValueOnce({
        id: 'src-B',
        duration: 4,
        width: 1280,
        height: 720,
        hasAudio: true,
        version: 'v-b',
      });

    setPendingStartBatchFiles([new File(['v'], 'pending.mp4', { type: 'video/mp4' })]);
    await test.render(4);
    await waitUntil(
      () => document.querySelector('[data-ui="gallery.videoReview.batchConfirm"]') !== null
    );
    const cancel = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent === translate('common.actions.cancel')
    )!;
    await act(async () => cancel.click());
    expect(document.querySelector('[data-ui="gallery.videoReview.batchConfirm"]')).toBeNull();

    // Composition row selection
    const compSelect = test.host.querySelector<HTMLButtonElement>(
      '[data-review-header-track="composition"] [data-review-track-select]'
    )!;
    await act(async () => compSelect.click());
    expect(compSelect.getAttribute('aria-pressed')).toBe('true');

    // Split failure renders alert
    await act(async () => test.clips()[0]!.click());
    vi.spyOn(test.session, 'commitSequence').mockRejectedValueOnce(new Error('split-boom'));
    await act(async () => test.button('sequenceSplit').click());
    await waitUntil(() => test.host.querySelector('[role="alert"]') !== null);

    // Single insert preview failure exposes Retry button which recovers on second attempt
    await act(async () => test.button('sequenceInsert').click());
    await test.select();
    const retry = Array.from(document.querySelectorAll<HTMLButtonElement>('aside button')).find(
      (btn) => btn.textContent?.includes(translate('settings.editor.backgrounds.retry'))
    )!;
    expect(retry).toBeTruthy();
    await act(async () => retry.click());
    await waitUntil(
      () => document.querySelector('[data-ui="gallery.videoReview.sequenceConfirm"]') !== null
    );
    expect(previewSpy).toHaveBeenCalledTimes(3);
  } finally {
    await test.dispose();
  }
});
