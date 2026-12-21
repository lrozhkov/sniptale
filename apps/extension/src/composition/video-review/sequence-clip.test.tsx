// @vitest-environment jsdom
import { act, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { createReviewDisplayMap } from '../../features/video/review/timeline';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { ReviewToolbar } from './timeline-chrome';
import { ReviewTimelineMagnets } from './timeline-magnets';
import { ReviewSelectionActionsSurface } from './selection-actions';
import { ReviewTimelineResizeGuide } from './timeline-resize-guide';
import { ReviewSequenceClipInspector, sequenceInspectorItem } from './sequence-clip-inspector';
import {
  ReviewSequenceClips,
  SequenceControlsContext,
  useReviewSequenceControls,
  type Controls,
} from './sequence-controls';
import { translate } from '../../platform/i18n';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (await import('../../platform/i18n/catalog-fixture.test-support'))
    .translateCatalogFixture,
}));

async function mount(still = false) {
  const sequence = sequenceFixture();
  if (still) {
    sequence.sources[0]!.hasAudio = false;
    const clip = sequence.tracks[0]!.clips[0]!;
    clip.still = true;
    clip.sourceEnd = 0;
    clip.holds = [
      {
        id: 'hold',
        at: 0,
        frameTime: 0,
        frameDuration: 1 / 30,
        duration: 12,
        shiftCamera: false,
        shiftAudio: false,
      },
    ];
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
  const current = () => session.getSnapshot().document.sequence!;
  const commands = createReviewCommandFixture(() => ({
    time: 3,
    session,
    duration: sequenceDuration(current()),
    document: session.getSnapshot().document,
  }));
  const interval = vi.fn();
  const boundary = vi.fn();
  let controls: Controls;
  function Timeline() {
    const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
    const duration = sequenceDuration(current());
    controls = useReviewSequenceControls({
      resource: { session },
      commands,
      duration,
      selectInterval: interval,
      time: 3,
      sequence: state.document.sequence,
      active: true,
      editing: false,
      blocked: !!state.pending,
      selectedObject: false,
      selectTrack: vi.fn(),
      seek: vi.fn(),
    })!;
    return (
      <SequenceControlsContext.Provider value={controls}>
        <ReviewSelectionActionsSurface selection={{ kind: 'none' }} visible disabled={false}>
          <ReviewToolbar
            duration={duration}
            time={3}
            playing={false}
            onPlay={vi.fn()}
            zoom={1}
            onZoom={vi.fn()}
            onNavigate={vi.fn()}
            navigation={{ start: 0, end: duration }}
          />
          <ReviewTimelineMagnets display={createReviewDisplayMap(duration, [])}>
            <div data-lane data-ui="gallery.videoReview.timePlane">
              <ReviewTimelineResizeGuide
                duration={duration}
                viewport={{ current: null }}
                gutter={0}
                width={1200}
                onBoundaryTime={boundary}
              >
                <ReviewSequenceClips />
              </ReviewTimelineResizeGuide>
            </div>
          </ReviewTimelineMagnets>
          <ReviewSequenceClipInspector />
        </ReviewSelectionActionsSurface>
      </SequenceControlsContext.Provider>
    );
  }
  await act(async () => root.render(<Timeline />));
  const history = () => session.getSnapshot().snapshot.workspace.history;
  const clips = () => current().tracks[0]!.clips;
  const selected = () =>
    host.querySelector<HTMLButtonElement>('[data-review-video-clip][aria-pressed=true]');
  const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
  const click = (selector: string) => act(async () => button(selector).click());
  const dispose = async () => {
    await act(async () => root.unmount());
    host.remove();
    await session.dispose();
  };
  return {
    host,
    session,
    clips,
    history,
    interval,
    boundary,
    click,
    button,
    selected,
    dispose,
    controls: () => controls,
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

it('keeps a refused trim reversible and records a single retry', async () => {
  const test = await mount();
  try {
    await test.click('[data-review-video-clip]');
    await act(async () =>
      test.controls().apply({
        kind: 'trim',
        trackId: 'screen',
        clipId: 'a1',
        edge: 'end',
        sourceTime: 13,
      })
    );
    expect(test.host.querySelector('[role=alert]')).not.toBeNull();
    expect(test.selected()?.dataset['reviewVideoClip']).toBe('a1');
    expect(test.history()).toHaveLength(0);
    await act(async () => {
      test
        .button('[data-edge=end]')
        .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
    });
    expect(test.host.querySelector('[role=alert]')).toBeNull();
    expect(test.clips()[0]?.sourceEnd).toBe(11.99);
    expect(test.history()).toHaveLength(1);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.clips()[0]?.sourceEnd).toBe(12);
    expect(test.selected()?.dataset['reviewVideoClip']).toBe('a1');
  } finally {
    await test.dispose();
  }
});

it('addresses the selected occurrence in the menu and toolbar and restores it on undo', async () => {
  const test = await mount();
  try {
    await act(async () => {
      test
        .button('[data-review-video-clip]')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true }));
    });
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')].find((item) =>
      item.textContent?.includes(translate('gallery.videoReview.sequenceDuplicate'))
    );
    expect(item).toBeDefined();
    await act(async () => item!.click());
    expect(test.clips().map((clip) => clip.start)).toEqual([0, 12]);
    const second = test.clips()[1]!;
    expect(second.occurrenceId).not.toBe('first');
    expect(test.selected()?.dataset['reviewVideoClip']).toBe(second.id);
    await test.click('[data-selection-action=delete]');
    expect(test.clips()).toHaveLength(1);
    expect(test.selected()).toBeNull();
    expect(test.button('[data-selection-action=delete]')).toBeNull();
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.selected()?.dataset['reviewVideoClip']).toBe(second.id);
    await act(async () => {
      await test.session.history('redo');
    });
    expect(test.selected()).toBeNull();
    await test.click('[data-review-video-clip]');
    await test.click('[data-selection-action=duplicate]');
    expect(test.clips().map((clip) => clip.start)).toEqual([0, 12]);
    expect(test.history()).toHaveLength(3);
  } finally {
    await test.dispose();
  }
});

it('places clip actions in the right toolbar without overflow and respects a later lock', async () => {
  const test = await mount();
  try {
    const action = (name: string) =>
      test.button(
        '[data-ui="gallery.videoReview.selectionActions"] [data-ui="gallery.videoReview.' +
          name +
          '"]'
      );
    expect(test.button('[data-ui="gallery.videoReview.sequenceClipActions"]')).toBeNull();
    expect(action('sequenceSplit')).toBeNull();
    await test.click('[data-review-video-clip]');
    expect(action('sequenceSplit').disabled).toBe(false);
    expect(action('sequenceSplit').hasAttribute('data-review-track-tool')).toBe(false);
    expect(action('sequenceBackground')).toBeNull();
    expect(action('sequenceRipple').disabled).toBe(false);
    expect(test.button('[data-edge=end]').closest('.review-timeline-item-selected')).not.toBeNull();
    expect(action('sequenceSpeedButton')).toBeNull();
    expect(action('sequenceCut')).toBeNull();
    expect(test.selected()?.dataset['reviewVideoClip']).toBe('a1');
    await act(async () => {
      await test.session.commitSequence({ kind: 'lock', trackId: 'screen', locked: true });
    });
    expect(test.host.querySelector('[data-edge]')).toBeNull();
    expect(test.host.querySelector('[data-selection-action=delete]')).toBeNull();
    expect(test.host.querySelector('[data-selection-action=duplicate]')).toBeNull();
    expect(document.querySelector('[role=menuitem]:enabled')).toBeNull();
    expect(test.history()).toHaveLength(1);
  } finally {
    await test.dispose();
  }
});

it('resets a selected transition without deleting either clip on the seam', async () => {
  const test = await mount();
  try {
    await act(async () => {
      await test.session.commitSequence({
        kind: 'split',
        trackId: 'screen',
        clipId: 'a1',
        time: 6,
      });
    });
    const [left, right] = test.clips();
    const pair = { trackId: 'screen', leftId: left!.id, rightId: right!.id };
    await act(async () =>
      test.controls().select({ trackId: pair.trackId, clipId: pair.rightId, leftId: pair.leftId })
    );
    const seq = test.session.getSnapshot().document.sequence!;
    const seam = test.controls().focus;
    expect(sequenceInspectorItem(seq, seam, 'advanced')?.family).toBe('sequence-join');
    expect(sequenceInspectorItem(seq, seam, 'basic')).toBeUndefined();
    expect(sequenceInspectorItem(seq, { ...seam, leftId: 'deleted' }, 'advanced')).toBeUndefined();
    expect(test.selected()).toBeNull();
    expect(test.host.querySelector('[data-selection-action=delete]')).toBeNull();
    expect(test.host.querySelector('[data-selection-action=duplicate]')).toBeNull();
    await act(async () => {
      await test.session.commitSequence({
        kind: 'join',
        ...pair,
        settings: { type: 'dissolve', before: 0.4, after: 0.4 },
      });
    });
    expect(test.host.querySelector('[data-selection-action=duplicate]')).toBeNull();
    await test.click('[data-selection-action=delete]');
    expect(test.clips()).toEqual([left, right]);
    expect(test.controls().track?.joins).toHaveLength(0);
    expect(test.host.querySelector('[data-selection-action=delete]')).toBeNull();
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.controls().track?.joins).toHaveLength(1);
    expect(test.selected()).toBeNull();
  } finally {
    await test.dispose();
  }
});

it('routes Delete to the selected position without removing any clip', async () => {
  const test = await mount();
  try {
    await act(async () => {
      await test.session.commitSequence({
        kind: 'position',
        trackId: 'screen',
        value: {
          ...test.controls().track!.position,
          id: 'key',
          time: 3,
          transition: { type: 'none', duration: 0 },
        },
      });
    });
    await act(async () => test.controls().select({ trackId: 'screen', positionId: 'key' }));
    await test.click('[data-selection-action=delete]');
    expect(test.controls().track?.positions).toHaveLength(0);
    expect(test.clips()).toHaveLength(1);
    expect(test.host.querySelector('[data-selection-action=delete]')).toBeNull();
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.host.querySelector('[data-selection-action=delete]')).not.toBeNull();
  } finally {
    await test.dispose();
  }
});

it.each(['remove', 'move', 'shift'] as const)(
  'fits a clip in the gap under the pointer after %s on its own row',
  async (kind) => {
    const test = await mount();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const trackId = 'screen';
      for (const time of [9, 6, 3]) {
        await act(async () => {
          await test.session.commitSequence({ kind: 'split', trackId, clipId: 'a1', time });
        });
      }
      const clipId = test.clips()[1]!.id;
      const last = test.clips()[3]!;
      await act(async () => {
        await test.session.commitSequence(
          kind === 'remove'
            ? { kind, trackId, clipId, ripple: false }
            : {
                kind: 'move',
                trackId,
                clipId,
                toTrackId: trackId,
                time: kind === 'shift' ? 9 : 12,
                ripple: kind === 'shift',
              }
        );
      });
      const lane = test.host.querySelector<HTMLElement>('[data-lane]')!;
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(
        new DOMRect(30, 0, kind === 'remove' ? 1200 : 1500, 48)
      );
      const node = test.button('[data-review-video-clip="' + last.id + '"]');
      node.setPointerCapture = vi.fn();
      const point = (type: string, time: number, altKey = false, shiftKey = false) =>
        act(async () => {
          const event = new MouseEvent(type, {
            bubbles: true,
            clientX: 30 + time * 100,
            altKey,
            shiftKey,
            button: 0,
          });
          Object.defineProperty(event, 'pointerId', { value: 1 });
          node.dispatchEvent(event);
        });
      await point('pointerdown', kind === 'shift' ? 13.5 : 10.5);
      clock.mockReturnValue(200);
      const conflict = () => node.parentElement!.hasAttribute('data-review-drop-conflict');
      await point('pointermove', 2);
      expect(conflict()).toBe(true);
      await point('pointermove', 4, true);
      expect(conflict()).toBe(true);
      for (const time of [4, 5]) {
        await point('pointermove', time);
        expect(conflict()).toBe(false);
        expect(node.parentElement!.style.left).toBe(kind === 'remove' ? '25%' : '20%');
      }
      await point('pointermove', 5, false, true);
      expect(node.parentElement!.hasAttribute('data-review-inserting')).toBe(false);
      await point('pointerup', 5, false, true);
      expect(test.clips()[1]).toEqual({ ...last, start: 3 });
      expect(test.clips().map((item) => item.start)).toEqual(
        kind === 'remove' ? [0, 3, 6] : [0, 3, 6, kind === 'shift' ? 9 : 12]
      );
    } finally {
      clock.mockRestore();
      await test.dispose();
    }
  }
);

it.each(['accept', 'reject'])(
  'holds the pointer geometry through a delayed move until %s',
  async (decision) => {
    const test = await mount();
    const gate = Promise.withResolvers<void>();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      const session = test.session;
      const commit = session.commitSequence.bind(session);
      const apply = vi.spyOn(session, 'commitSequence').mockImplementation(async (...args) => {
        await gate.promise;
        if (decision === 'reject') throw Error('refused');
        return commit(...args);
      });
      const lane = test.host.querySelector<HTMLElement>('[data-lane]')!;
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));
      const node = test.button('[data-review-video-clip]');
      const left = () => node.parentElement!.style.left;
      node.setPointerCapture = vi.fn();
      const point = (type: string, clientX: number) =>
        act(async () => {
          const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
          Object.defineProperty(event, 'pointerId', { value: 1 });
          node.dispatchEvent(event);
        });
      await point('pointerdown', 100);
      clock.mockReturnValue(200);
      await point('pointermove', 400);
      expect(left()).toBe('25%');
      await point('pointerup', 400);
      expect(apply).toHaveBeenCalledOnce();
      expect(left()).toBe('25%');
      await act(async () => {
        gate.resolve();
        await Promise.allSettled([apply.mock.results[0]!.value]);
      });
      expect(test.clips()[0]!.start).toBe(decision === 'accept' ? 3 : 0);
      expect(left()).toBe(decision === 'accept' ? '20%' : '0%');
    } finally {
      clock.mockRestore();
      gate.resolve();
      await test.dispose();
    }
  }
);

it.each(['start', 'end'] as const)(
  'stretches the %s edge with Shift, retaining both source boundaries',
  async (edge) => {
    const test = await mount();
    try {
      await test.click('[data-review-video-clip]');
      const lane = test.host.querySelector<HTMLElement>('[data-lane]')!;
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));
      const grip = test.button('[data-edge=' + edge + ']');
      expect(grip.getAttribute('aria-keyshortcuts')).toBe('Shift+ArrowLeft Shift+ArrowRight');
      grip.setPointerCapture = vi.fn();
      const point = (type: string, clientX: number, shiftKey = true) =>
        act(async () => {
          const event = new MouseEvent(type, { bubbles: true, clientX, shiftKey, button: 0 });
          Object.defineProperty(event, 'pointerId', { value: 1 });
          grip.dispatchEvent(event);
        });
      const origin = edge === 'start' ? 0 : 1200;
      const end = edge === 'start' ? 300 : 900;
      const original = test.clips()[0]!;
      await point('pointerdown', origin);
      await point('pointermove', end);
      expect(test.host.querySelector('[data-resizing="true"]')).not.toBeNull();
      expect(test.boundary).toHaveBeenLastCalledWith(
        end / 100,
        expect.objectContaining({ edge, clip: expect.objectContaining({ rate: 4 / 3 }) })
      );
      expect(test.host.querySelector('output')?.textContent).toContain('1.333');
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift' }));
      });
      expect(test.host.querySelector('output')?.textContent).not.toContain('1.333');
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true }));
      });
      expect(test.host.querySelector('output')?.textContent).toContain('1.333');
      expect(test.history()).toHaveLength(0);
      await point('pointerup', end);
      expect(test.host.querySelector('[data-resizing="true"]')).toBeNull();
      expect(test.boundary).toHaveBeenLastCalledWith(null);
      expect(test.clips()).toEqual([{ ...original, start: edge === 'start' ? 3 : 0, rate: 4 / 3 }]);
      expect(test.history()).toHaveLength(1);
      await act(async () => {
        await test.session.history('undo');
      });
      expect(test.clips()).toEqual([original]);
      await act(async () => {
        test.button('[data-edge=' + edge + ']').dispatchEvent(
          new KeyboardEvent('keydown', {
            key: edge === 'start' ? 'ArrowRight' : 'ArrowLeft',
            shiftKey: true,
            bubbles: true,
          })
        );
      });
      const stretched = test.clips()[0]!;
      expect(stretched.rate).toBeCloseTo(12 / 11.99, 8);
      expect(stretched.sourceStart).toBe(original.sourceStart);
      expect(stretched.sourceEnd).toBe(original.sourceEnd);
    } finally {
      await test.dispose();
    }
  }
);

it('cancels a pointer trim on Escape or intervening edits and commits one change on release', async () => {
  const test = await mount();
  try {
    await test.click('[data-review-video-clip]');
    const lane = test.host.querySelector<HTMLElement>('[data-lane]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));
    const release = vi.fn();
    const point = (type: string, clientX: number) =>
      act(async () => {
        const end = test.button('[data-edge=end]');
        end.setPointerCapture = vi.fn();
        end.hasPointerCapture = () => true;
        end.releasePointerCapture = release;
        const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        end.dispatchEvent(event);
      });
    await point('pointerdown', 1200);
    await point('pointermove', 1000);
    expect(test.host.querySelector('output')).not.toBeNull();
    expect(test.history()).toHaveLength(0);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(release).toHaveBeenCalledWith(1);
    expect(test.host.querySelector('output')).toBeNull();
    await point('pointerup', 1000);
    expect(test.history()).toHaveLength(0);
    await point('pointerdown', 1200);
    await point('pointermove', 1000);
    await act(async () => {
      await test.session.commitSequence({
        kind: 'clip-audio',
        trackId: 'screen',
        clipId: 'a1',
        patch: { muted: true },
      });
    });
    await point('pointerup', 1000);
    expect(test.clips()[0]?.sourceEnd).toBe(12);
    expect(test.history()).toHaveLength(1);
    await point('pointerdown', 1200);
    await point('pointermove', 1000);
    await point('pointerup', 900);
    expect(test.clips()[0]?.sourceEnd).toBe(9);
    expect(test.history()).toHaveLength(2);
  } finally {
    await test.dispose();
  }
});

it('moves partially past a snapped project end and extends only on release', async () => {
  const test = await mount();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const lane = test.host.querySelector<HTMLElement>('[data-lane]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));
    const guide = document.createElement('div');
    guide.dataset['reviewSnapStart'] = '12';
    lane.append(guide);
    vi.spyOn(guide, 'getBoundingClientRect').mockReturnValue(new DOMRect(1200, 48, 1, 48));
    const button = test.button('[data-review-video-clip]');
    button.setPointerCapture = vi.fn();
    const point = (type: string, clientX: number) =>
      act(async () => {
        const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        button.dispatchEvent(event);
      });
    await point('pointerdown', 1150);
    clock.mockReturnValue(200);
    await point('pointermove', 1270);
    expect(button.parentElement?.style.left).toBe('10%');
    expect(test.controls().duration).toBe(12);
    expect(test.history()).toHaveLength(0);
    await point('pointerup', 1270);
    expect(test.clips()[0]?.start).toBe(1.2);
    expect(test.controls().duration).toBeCloseTo(13.2);
    expect(test.history()).toHaveLength(1);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(test.controls().duration).toBe(12);
  } finally {
    clock.mockRestore();
    await test.dispose();
  }
});

it('snaps a trim to a visible guide and toggles Alt without requiring pointer movement', async () => {
  const test = await mount();
  try {
    await test.click('[data-review-video-clip]');
    const lane = test.host.querySelector<HTMLElement>('[data-lane]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));
    const guide = document.createElement('div');
    guide.dataset['reviewSnapStart'] = '8';
    lane.append(guide);
    vi.spyOn(guide, 'getBoundingClientRect').mockReturnValue(new DOMRect(800, 48, 30, 48));
    const handle = test.button('[data-edge=end]');
    handle.setPointerCapture = vi.fn();
    const point = (type: string, clientX: number) =>
      act(async () => {
        const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        handle.dispatchEvent(event);
      });
    await point('pointerdown', 1200);
    await point('pointermove', 794);
    expect(guide.dataset['reviewMagnetEdge']).toBe('start');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
    });
    expect(guide.dataset['reviewMagnetEdge']).toBeUndefined();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
    });
    expect(guide.dataset['reviewMagnetEdge']).toBe('start');
    await point('pointerup', 794);
    expect(test.clips()[0]?.sourceEnd).toBe(8);
    expect(test.history()).toHaveLength(1);
    expect(
      test.host.querySelector('[data-review-clip-target]')?.getAttribute('data-review-snap-end')
    ).toBe('8');
  } finally {
    await test.dispose();
  }
});

it('combines Ctrl and Shift selection with one interval, group operation and undo', async () => {
  const test = await mount();
  const buttons = () => [
    ...test.host.querySelectorAll<HTMLButtonElement>('[data-review-video-clip]'),
  ];
  const count = () =>
    buttons().filter((button) => button.getAttribute('aria-pressed') === 'true').length;
  async function pick(index: number, mods: MouseEventInit = {}) {
    await act(async () => {
      buttons()[index]!.dispatchEvent(new MouseEvent('click', { bubbles: true, ...mods }));
    });
  }
  try {
    await act(async () => {
      await test.session.commitSequence({
        kind: 'split',
        trackId: 'screen',
        clipId: 'a1',
        time: 7,
      });
    });
    await act(async () => {
      await test.session.commitSequence({
        kind: 'split',
        trackId: 'screen',
        clipId: 'a1',
        time: 3,
      });
    });
    await pick(0);
    await pick(2, { ctrlKey: true });
    expect(count()).toBe(2);
    expect(test.controls().focus.group?.end).toBe(12);
    const seq = test.session.getSnapshot().document.sequence!;
    const focus = test.controls().focus;
    expect(sequenceInspectorItem(seq, focus, 'advanced')?.family).toBe('sequence-group');
    expect(sequenceInspectorItem(seq, focus, 'basic')?.family).toBe('sequence-clip');
    await pick(0, { shiftKey: true });
    expect(count()).toBe(3);
    await test.click('[data-selection-slot="interval"] button');
    expect(test.interval).toHaveBeenLastCalledWith(0, 12);
    await test.click('[data-selection-slot="duplicate"] button');
    expect(test.clips()).toHaveLength(6);
    expect(count()).toBe(3);
    expect(test.history()).toHaveLength(3);
    expect(test.controls().focus.group).toMatchObject({ start: 12, end: 24 });
    await test.click('[data-selection-slot="delete"] button');
    expect(test.clips()).toHaveLength(3);
    expect(count()).toBe(0);
    expect(test.history()).toHaveLength(4);
    await act(async () => {
      await test.session.history('undo');
    });
    expect(count()).toBe(3);
    await pick(4);
    expect(count()).toBe(1);
    expect(test.controls().focus.group).toBeUndefined();
  } finally {
    await test.dispose();
  }
});

it('separates timing, source bounds and sound in one tab row without nested disclosures', async () => {
  const view = await mount();
  try {
    await view.click('[data-review-video-clip]');
    const panel = view.host.querySelector('[data-ui="gallery.videoReview.sequenceProperties"]')!;
    expect(panel.querySelectorAll('[role=tab]')).toHaveLength(3);
    expect(panel.querySelector('[data-section=timing]')).not.toBeNull();
    expect(panel.querySelector('details[open]')).toBeNull();
    expect(panel.querySelectorAll('details')).toHaveLength(0);
    expect(panel.querySelector('[data-ui="gallery.videoReview.sequenceClipSound"]')).toBeNull();
    await act(async () => panel.querySelectorAll<HTMLButtonElement>('[role=tab]')[1]!.click());
    expect(panel.querySelector('[data-section=source]')).not.toBeNull();
    expect(panel.querySelectorAll('details')).toHaveLength(0);
    await act(async () => panel.querySelectorAll<HTMLButtonElement>('[role=tab]')[2]!.click());
    expect(panel.querySelector('[data-ui="gallery.videoReview.sequenceClipSound"]')).not.toBeNull();
    expect(panel.querySelectorAll('details')).toHaveLength(0);
    expect(panel.querySelector('[data-section=timing]')).toBeNull();
    expect(view.history()).toHaveLength(0);
  } finally {
    await view.dispose();
  }
});

it('follows the interval, base position and restored cuts without keeping stale clip actions', () => {
  const seq = sequenceFixture();
  const layer: Controls['focus'] = {
    trackId: 'screen',
    clipId: undefined,
    leftId: undefined,
    positionId: undefined,
    fragmentRange: undefined,
    positionLane: { current: null },
    styleLane: false,
    selectStyleLane: vi.fn(),
    select: vi.fn(),
    clear: vi.fn(),
    group: undefined,
  };
  const focus = { ...layer, clipId: 'a1' };
  const range = { start: 1, end: 3 };
  expect(sequenceInspectorItem(undefined, focus, 'advanced')).toBeUndefined();
  expect(sequenceInspectorItem(seq, layer, 'advanced', range)?.family).toBe('sequence-interval');
  const base = { ...layer, positionId: null };
  expect(sequenceInspectorItem(seq, base, 'advanced', range)?.family).toBe('sequence-position');
  expect(sequenceInspectorItem(seq, base, 'basic', range)).toBeUndefined();
  expect(sequenceInspectorItem(seq, focus, 'advanced', range)?.family).toBe('sequence-clip');
  const clip = seq.tracks[0]!.clips[0]!;
  for (const mode of ['background', 'ripple'] as const) {
    clip.cut = { id: 'cut1', mode };
    const item = sequenceInspectorItem(seq, focus, 'advanced');
    expect(item?.family).toBe('sequence-cut');
    expect(item?.label).toBe(
      translate(
        mode === 'background'
          ? 'gallery.videoReview.sequenceBackground'
          : 'gallery.videoReview.cutLabel'
      )
    );
  }
  expect(sequenceInspectorItem(seq, { ...layer, clipId: 'deleted' }, 'advanced')).toBeUndefined();
});

it('offers a duration control for a still without speed or sound tabs', async () => {
  const view = await mount(true);
  try {
    await view.click('[data-review-video-clip]');
    const panel = view.host.querySelector('[data-ui="gallery.videoReview.sequenceProperties"]')!;
    expect(panel.querySelector('[data-ui="gallery.videoReview.sequenceClipSound"]')).toBeNull();
    const inputs = panel.querySelectorAll<HTMLInputElement>('input');
    expect(inputs.length).toBeGreaterThan(1);
    const duration = inputs[1]!;
    await act(async () => {
      duration.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        duration,
        '8'
      );
      duration.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => duration.blur());
    expect(view.clips()[0]?.holds[0]?.duration).toBe(8);
  } finally {
    await view.dispose();
  }
});
