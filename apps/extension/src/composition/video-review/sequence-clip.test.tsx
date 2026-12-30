// @vitest-environment jsdom
import { runWithPersistentDataErasureBarrier } from '../persistence/infrastructure/mutation-barrier';
import { type ComponentProps, type ReactNode } from 'react';
import { InspectorTimingBindingField } from './inspector-timing-binding-field';
import { conflictInfo } from './sequence-conflict';
import { clipCommands } from './sequence-clip';
import { ClipOwnerField } from './clip-owner-field';
import { LinkedScope } from './sequence-operation';
import {
  SequenceDragPreview,
  SpeedImpact,
  LinkedConflictHint,
  clipPreviewEvents,
} from './sequence-drag-preview';
import { RippleSyncButton, syncMessage } from './sequence-sync';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { divideClip, planClipPlacement } from '../../features/video/review/montage/clips';
import { speedLayout } from '../../features/video/review/montage/speed-layout';
import { resolveGroup } from './use-sequence-selection';
import { planClipGroup } from '../../features/video/review/montage/clip-group';
import { readPlacement, savePlacement } from './placement-preferences';
import { act, Profiler, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { createReviewDisplayMap } from '../../features/video/review/timeline';
import { clipEnd, sequenceDuration } from '../../features/video/review/montage/clock';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { ReviewToolbar } from './timeline-chrome';
import { ReviewInspectorActionMenu } from './inspector-action-menu';
import {
  ReviewInspectorActionTrayContext,
  ReviewInspectorPresentation,
} from './inspector-sections';
import { ReviewIntervalHintContext } from './interval-timing';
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
import { SpeedRamp } from '../../features/video/review/speed-ramp';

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
  const inspector = vi.fn();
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
          <Profiler id="inspector" onRender={inspector}>
            <ReviewSequenceClipInspector />
          </Profiler>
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
    inspector,
    commands,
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
    expect(test.clips()[0]?.sourceEnd).toBe(12 - 1 / 30);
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
          if (type === 'pointermove')
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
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
      expect(stretched.rate).toBeCloseTo(12 / (12 - 1 / 30), 8);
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
  vi.useFakeTimers();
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
    await act(async () => {
      vi.advanceTimersByTime(120);
    });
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
    vi.useRealTimers();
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
    const group = test.host.querySelector('[data-ui="gallery.videoReview.sequenceGroup"]')!;
    const [scope, framing] = group.querySelector('.review-inspector-columns')!.children;
    expect(scope?.querySelector('button[role="slider"]')).toBeNull();
    expect(scope?.textContent).toContain(translate('gallery.videoReview.groupCutScope'));
    expect(scope?.textContent).toContain('−0:08.000');
    expect(framing?.querySelector('[data-ui="gallery.videoReview.clipFraming"]')).toBeTruthy();
    const seq = test.session.getSnapshot().document.sequence!;
    const focus = test.controls().focus;
    expect(sequenceInspectorItem(seq, focus, 'advanced')).toMatchObject({
      family: 'sequence-group',
      label: translate('gallery.videoReview.sequenceGroupCount').replace('{count}', '2'),
    });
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

function expectCompactClipControls(panel: Element) {
  expect(panel.querySelector('[data-ui="gallery.videoReview.clipSummary"]')).toBeNull();
  expect(panel.querySelector('[data-ui="gallery.videoReview.interval"]')).toBeNull();
  expect(panel.querySelector('.sniptale-panel-section')).toBeNull();
  for (const key of ['gallery.videoReview.sequenceMove', 'gallery.videoReview.rangeEnd'] as const) {
    expect(panel.querySelector(`[role=slider][aria-label="${translate(key)}"]`)).toBeNull();
  }
  expect(timingField(panel, 'gallery.videoReview.presentationDuration')).toBeNull();
  expect(timingField(panel, 'gallery.videoReview.rampDuration')).toBeNull();
}

function timingField(panel: Element, key: Parameters<typeof translate>[0]) {
  return panel.querySelector<HTMLInputElement>(`input[aria-label="${translate(key)}"]`)!;
}

async function openPlacement(panel: Element) {
  const section = timingField(panel, 'gallery.videoReview.sequenceMove').closest('details')!;
  expect(section.open).toBe(false);
  await act(async () => section.querySelector('summary')!.click());
  expect(section.open).toBe(true);
  return section;
}

it('keeps exact timing folded next to bindings and separates sound and visual settings', async () => {
  const view = await mount();
  try {
    await view.click('[data-review-video-clip]');
    const panel = view.host.querySelector('[data-ui="gallery.videoReview.sequenceProperties"]')!;
    expectCompactClipControls(panel);
    expect(panel.querySelectorAll('[role=tab]')).toHaveLength(5);
    expect(panel.querySelector('[data-section=timing]')).not.toBeNull();
    expect(panel.querySelector('details[open]')).toBeNull();
    expect(panel.querySelectorAll('details[data-level=group] > summary')).toHaveLength(2);
    expect(panel.textContent).toContain(translate('gallery.videoReview.clipLinks'));
    expect(panel.querySelector('details details')).toBeNull();
    expect(panel.querySelector('[data-ui="gallery.videoReview.sequenceClipSound"]')).toBeNull();
    const placement = await openPlacement(panel);
    expect(placement.querySelector('summary')?.textContent).toContain(
      translate('gallery.videoReview.clipTimingExact')
    );
    expect(placement.querySelectorAll('input')).toHaveLength(4);
    const tabs = panel.querySelectorAll<HTMLButtonElement>('[role=tab]');
    await act(async () => tabs[1]!.click());
    expect(panel.querySelector('[data-ui="gallery.videoReview.sequenceClipSound"]')).not.toBeNull();
    expect(panel.querySelectorAll('details[data-level=group][open]')).toHaveLength(2);
    expect(panel.querySelectorAll('details')).toHaveLength(3);
    expect(panel.querySelector('details details')).toBeNull();
    expect(panel.querySelector('[data-section=timing]')).toBeNull();
    await act(async () => tabs[2]!.click());
    expect(panel.querySelector('[data-section=clip-framing]')).not.toBeNull();
    expect(
      panel.querySelector('[data-ui="gallery.videoReview.framingEdges"] details[open]')
    ).toBeNull();
    expect(panel.querySelector('details details')).toBeNull();
    await act(async () => tabs[3]!.click());
    expect(panel.querySelector('[data-section=clip-fades]')).not.toBeNull();
    await act(async () => tabs[4]!.click());
    expect(panel.querySelector('[data-section=layer-style]')).not.toBeNull();
    expect(panel.querySelector('details details')).toBeNull();
    expect(view.history()).toHaveLength(0);
  } finally {
    await view.dispose();
  }
});

it('keeps timing and sound together across from visual settings with or without audio', async () => {
  const view = await linkedTimeline();
  try {
    for (const state of ['available', 'missing', 'detached']) {
      const hasAudio = state !== 'missing';
      const sequence = {
        ...view.scene,
        sources: view.scene.sources.map((source) => ({ ...source, hasAudio })),
      };
      const clip = state === 'detached' ? { ...view.clip, audio: { detached: true } } : view.clip;
      const title = document.createElement('h2');
      await view.render(
        <ReviewIntervalHintContext value={{ title: { current: title }, active: null }}>
          <ReviewInspectorPresentation value="all">
            <ReviewSequenceClipInspector />
          </ReviewInspectorPresentation>
        </ReviewIntervalHintContext>,
        { ...view.controls, sequence, clip }
      );
      const columns = view.host.querySelectorAll(
        '[data-presentation="all"] > .review-inspector-section-column'
      );
      const sections = (column: Element) =>
        [...column.querySelectorAll<HTMLElement>('[data-section]')].map(
          (node) => node.dataset['section']
        );
      expect(sections(columns[0]!)).toEqual(
        state === 'available' ? ['timing', 'audio'] : ['timing']
      );
      const move = timingField(columns[0]!, 'gallery.videoReview.sequenceMove');
      expect(move.closest('details')?.open).toBe(false);
      expect(title.title).toContain(translate('gallery.videoReview.fragmentFile'));
      expect(title.getAttribute('aria-description')).toBe(title.title);
      expect(view.host.textContent).not.toContain(
        translate('gallery.videoReview.fragmentFile') + ' 1'
      );
      if (state !== 'available') {
        expect(title.title).toContain(
          translate(
            hasAudio
              ? 'gallery.videoReview.sequenceSoundDetached'
              : 'gallery.videoReview.sequenceNoAudio'
          )
        );
      }
      expect(sections(columns[1]!)).toEqual(['clip-framing', 'clip-fades', 'layer-style']);
    }
  } finally {
    await view.dispose();
  }
});

it('follows the interval, base position and restored cuts without keeping stale clip actions', () => {
  const seq = sequenceFixture();
  const layer: Controls['focus'] = {
    setMoveNotice: vi.fn(),
    sync: [],
    toggleSync: vi.fn(),
    placementRows: { current: new Map() },
    placement: 'free',
    setPlacement: vi.fn(),
    speedSpacing: 'free',
    setSpeedSpacing: vi.fn(),
    frameRate: 30,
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

it('opens framing first for a still and keeps its duration unchanged on precise move', async () => {
  const view = await mount(true);
  try {
    await view.click('[data-review-video-clip]');
    const panel = view.host.querySelector('[data-ui="gallery.videoReview.sequenceProperties"]')!;
    expectCompactClipControls(panel);
    expect(panel.querySelector('[role=tabpanel]')?.getAttribute('data-section')).toBe(
      'clip-framing'
    );
    expect(panel.querySelector('[data-ui="gallery.videoReview.clipFraming"]')).not.toBeNull();
    expect(panel.querySelector('[role=tab][aria-controls$="-timing"]')).toBeNull();
    expect(panel.querySelector('[role=tab][aria-controls$="-audio"]')).toBeNull();
    expect(panel.querySelector('[data-review-ramp]')).toBeNull();
    const placement = await openPlacement(panel);
    expect(placement.querySelector('summary')?.textContent).toContain(
      translate('videoEditor.sidebar.inspectorExactPlacement')
    );
    expect(placement.querySelectorAll('input')).toHaveLength(1);
    await editNumber(timingField(placement, 'gallery.videoReview.sequenceMove'), 1.125);
    expect(view.clips()[0]?.start).toBe(1.125);
    expect(view.clips()[0]?.holds[0]?.duration).toBe(12);
  } finally {
    await view.dispose();
  }
});

it('keeps the last sample before admission, isolates the inspector and allows retry after refusal', async () => {
  const test = await mount();
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    const lane = test.host.querySelector<HTMLElement>('[data-lane]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));
    const node = test.button('[data-review-video-clip]');
    node.setPointerCapture = vi.fn();
    const left = () => node.parentElement!.style.left;
    const point = (type: string, clientX: number) =>
      act(async () => {
        const event = new MouseEvent(type, { bubbles: true, clientX, button: 0 });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        node.dispatchEvent(event);
      });
    let refuse: (() => void) | undefined;
    vi.spyOn(test.commands, 'admit').mockImplementationOnce((_ctx, _action, denied) => {
      refuse = denied;
    });
    for (const start of [0, 500]) {
      clock.mockReturnValue(start);
      await point('pointerdown', 100);
      test.inspector.mockClear();
      clock.mockReturnValue(start + 200);
      await point('pointermove', 300);
      await point('pointermove', 350);
      expect(test.inspector).not.toHaveBeenCalled();
      await point('pointerup', 400);
      if (!start) {
        expect(left()).toBe('25%');
        expect(test.history()).toHaveLength(0);
        expect(refuse).toBeDefined();
        await act(async () => refuse!());
        expect(left()).toBe('0%');
      }
    }
    expect(test.history()).toHaveLength(1);
    expect(test.clips()[0]!.start).toBe(3);
    expect(left()).toBe('20%');
  } finally {
    clock.mockRestore();
    await test.dispose();
  }
});

it('retains the last accepted placement independently of speed spacing', async () => {
  try {
    await Promise.all([
      savePlacement('clipPlacement', 'shift'),
      savePlacement('speedSpacing', 'overwrite'),
    ]);
    expect(readPlacement('clipPlacement')).toBe('shift');
    expect(readPlacement('speedSpacing')).toBe('overwrite');
    await savePlacement('clipPlacement', 'free');
    expect(readPlacement('clipPlacement')).toBe('free');
    expect(readPlacement('speedSpacing')).toBe('overwrite');
  } finally {
    window.localStorage.clear();
  }
});

async function linkedTimeline() {
  const test = await mount();
  const controls = test.controls();
  const sequence = sequenceFixture();
  const track = divideClip(sequence.tracks[0]!, 'a1', 6, () => 'a2');
  const [clip, other] = track.clips;
  const content = createQuickEditAdvancedState();
  const take = {
    id: 'voice',
    binding: 'timeline' as const,
    assetId: 'audio',
    timelineStart: 2,
    sourceOffset: 0,
    duration: 3,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  content.audio.voiceover = [take];
  content.audio.music = [
    { ...take, id: 'song' },
    { ...take, id: 'bed', timelineStart: 8 },
  ];
  content.text = {
    version: 1,
    fragments: [
      {
        id: 'speech',
        start: 2,
        end: 5,
        timeDomain: 'result',
        alignment: 'word',
        revision: 0,
        timingRevision: 0,
        showInVideo: true,
        text: 'Hi',
        originalText: 'Hi',
      },
    ],
  };
  const shape = createReviewRectangle(1, 3, 0);
  content.annotationEffects = {
    enabled: true,
    instances: [],
    shapeClips: [shape],
    textClips: [
      createReviewAnnotationTextClip('title', 'Title', 2, 5, 1),
      { ...createReviewAnnotationTextClip('canvas', 'Canvas', 4, 7, 2), graphicTrack: null },
    ],
  };
  content.zoom = {
    ...content.zoom,
    regions: [createQuickEditZoomRegion({ id: 'zoom', at: 2, duration: 3 })],
  };
  content.interactionTimeline = {
    presses: [
      { id: 'click', family: 'mouse', label: 'Click', button: 0, x: 0.5, y: 0.5, start: 3, end: 4 },
    ],
    overrides: [],
  };
  clip!.bindings = (
    [
      { kind: 'label', itemId: 'title' },
      { kind: 'shape', itemId: shape.id },
      { kind: 'focus', itemId: 'zoom' },
      { kind: 'press', itemId: 'click' },
    ] as const
  ).map((item) => ({ ...item, id: 'link-' + item.itemId, time: 'material', position: 'layer' }));
  clip!.followers = [
    { kind: 'caption', itemId: 'speech', at: 2 },
    { kind: 'voiceover', itemId: 'voice', at: 2 },
  ];
  track.styles = [
    { id: 'style', start: 1, end: 10, appearance: { background: { enabled: false } } },
  ];
  const second = {
    ...sequence.tracks[0]!,
    id: 'second',
    clips: [{ ...sequence.tracks[0]!.clips[0]!, id: 'other', occurrenceId: 'extra' }],
  };
  const scene = { ...sequence, tracks: [track, second] };
  const snapshot = test.session.getSnapshot();
  const spy = vi.spyOn(test.session, 'getSnapshot').mockReturnValue({
    ...snapshot,
    document: {
      ...snapshot.document,
      sequence: scene,
      advancedContent: reviewAdvancedContentBaseline(content),
    },
  });
  const apply = vi.fn(),
    toggleSync = vi.fn();
  const local = {
    ...controls,
    apply,
    sequence: scene,
    track,
    clip: clip!,
    focus: { ...controls.focus, sync: ['voiceover', 'music', 'text', 'video:second'], toggleSync },
  };
  const plane = document.createElement('div');
  document.body.append(plane);
  for (const owner of ['screen', 'second', ''])
    for (const lane of owner
      ? ['source', 'originalAudio', 'style', 'zoom', 'annotationEffects', 'mouse']
      : ['text', 'music', 'voiceover']) {
      const row = document.createElement('div');
      row.dataset['reviewOwner'] = owner;
      row.dataset['reviewTrack'] = lane;
      const node = document.createElement('div');
      node.dataset['reviewTrackContent'] = '';
      row.append(node);
      plane.append(row);
      const part = document.createElement('span');
      node.append(part);
      if (lane === 'music') part.dataset['audioId'] = 'song';
      if (lane === 'text') part.dataset['textId'] = 'speech';
      if (lane === 'mouse') {
        part.dataset['eventClip'] = 'a1';
        part.dataset['reviewSnapStart'] = '1';
        part.dataset['reviewSnapEnd'] = '2';
      }
      if (lane === 'annotationEffects') {
        part.dataset['annotationEffectId'] = 'title';
        part.dataset['reviewHint'] = 'Title';
        part.dataset['reviewRemovalKey'] = 'label:title';
      }
      vi.spyOn(part, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 18));
    }
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (child: ReactNode, c: Controls = local) =>
    act(async () =>
      root.render(
        <SequenceControlsContext.Provider value={c}>{child}</SequenceControlsContext.Provider>
      )
    );
  return {
    controls: local,
    apply,
    toggleSync,
    track,
    clip: clip!,
    other: other!,
    scene,
    plane,
    host,
    render,
    async dispose() {
      spy.mockRestore();
      await act(async () => root.unmount());
      host.remove();
      plane.remove();
      await test.dispose();
    },
  };
}
it('projects the precise affected pieces for linked, trim, overwrite, conflict and synchronized shifts', async () => {
  const v = await linkedTimeline();
  const { controls, track, plane, clip, scene } = v;
  const marks = (state: string) => [
    ...plane.querySelectorAll<HTMLElement>('[data-review-drag-mark="' + state + '"]'),
  ];
  const draw = (options: Partial<ComponentProps<typeof SequenceDragPreview>>) =>
    v.render(
      <SequenceDragPreview
        controls={controls}
        plane={plane}
        track={track}
        destination={track}
        clip={clip}
        group={undefined}
        copying={false}
        delta={2}
        conflict={false}
        plan={undefined}
        groupPlan={undefined}
        {...options}
      />
    );
  try {
    await draw({ intent: 'linked' });
    expect(marks('linked').length).toBeGreaterThan(3);
    await draw({});
    expect(marks('landing').some((n) => n.textContent === 'Title')).toBe(true);
    await draw({ solo: true });
    expect(marks('detached').length).toBeGreaterThan(1);
    for (const intent of ['remove', 'ripple'] as const) {
      await draw({ intent, interval: [{ start: 1, end: 3 }] });
      expect(marks('removed').length).toBeGreaterThan(0);
      expect(marks('detached').length).toBeGreaterThan(0);
    }
    await draw({ intent: 'ripple', interval: [{ start: 0, end: 1 }] });
    expect(marks('landing').length).toBeGreaterThan(0);
    for (const mode of ['shift', 'overwrite'] as const) {
      const plan = planClipPlacement(track, 1, 3, mode);
      await draw({ intent: 'insert', plan });
      expect(marks(mode === 'shift' ? 'landing' : 'removed').length).toBeGreaterThan(1);
      const speed = speedLayout(track, new Set([clip.id]), 0.75, false, mode);
      await draw({ speed, showClip: true });
      expect(marks('landing').length).toBeGreaterThan(0);
      await v.render(<SpeedImpact layout={speed} />);
      expect(v.host.textContent).toBeTruthy();
    }
    const group = resolveGroup(scene, { ids: ['a1', 'a2'], anchor: 'a1' })!;
    const groupPlan = planClipGroup(
      scene,
      {
        kind: 'duplicate',
        trackId: track.id,
        toTrackId: track.id,
        clipId: clip.id,
        ripple: true,
        time: 2,
      },
      group.ids
    );
    await draw({ intent: 'duplicate', group, groupPlan, copying: true });
    expect(marks('landing').length).toBeGreaterThan(1);
    const blockedLinks = (['text', 'music', 'voiceover'] as const).map((lane) => ({
      trackId: 'screen',
      lane,
      itemId: 'speech',
      start: 2,
      end: 5,
      delta: -3,
    }));
    await draw({ conflict: true, blockedLinks, group, offerDelta: 2 });
    expect(marks('boundary')).toHaveLength(3);
    expect(marks('outside')).toHaveLength(3);
    plane.querySelector('[data-review-track=text]')?.remove();
    await draw({ intent: 'linked', conflict: true, blockedLinks });
    expect(plane.querySelector('[data-review-hidden-issue=conflict]')).not.toBeNull();
    for (const reason of ['locked', 'start'] as const) {
      await v.render(<LinkedConflictHint items={blockedLinks} reason={reason} />);
      expect(v.host.textContent).toBeTruthy();
    }
  } finally {
    await v.dispose();
  }
});
it('shows linked owners, dispatches individual and group changes and exposes synchronized rows', async () => {
  const v = await linkedTimeline();
  const { controls, track, clip, host, render } = v;
  try {
    await render(
      <>
        <LinkedScope clips={track.clips} />
        <ClipOwnerField itemId="speech" kind="caption" />
        <RippleSyncButton lane="text" />
      </>
    );
    const summary = host.querySelector('details > summary')!;
    expect(summary.textContent).toContain(translate('gallery.videoReview.clipLinks'));
    expect(summary.querySelectorAll(':scope > svg')).toHaveLength(1);
    expect(summary.querySelector('span svg')).not.toBeNull();
    const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('li button[aria-pressed]')];
    expect(buttons().length).toBeGreaterThan(4);
    const row = buttons().find((x) => x.textContent?.includes('Hi'))!;
    expect(row.getAttribute('aria-pressed')).toBe('true');
    await act(async () => row.click());
    expect(v.apply).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'clip-timing',
        follow: false,
        items: [{ kind: 'caption', itemId: 'speech' }],
      })
    );
    const all = host.querySelector<HTMLButtonElement>(
      'button[aria-label="' + translate('gallery.videoReview.timingLinkAll') + '"]'
    )!;
    await act(async () => all.click());
    expect(v.apply).toHaveBeenLastCalledWith(expect.objectContaining({ follow: true }));
    await act(async () =>
      host.querySelectorAll('button')[host.querySelectorAll('button').length - 1]!.click()
    );
    expect(v.toggleSync).toHaveBeenCalledWith('text');
    for (const lane of ['text', 'voiceover', 'music', 'screen'])
      expect(syncMessage(controls, lane)).toBeTruthy();
    await render(
      <>
        <LinkedScope clips={[clip]} />
        <ClipOwnerField kind="music" itemId="song" />
      </>,
      { ...controls, timingFailed: true }
    );
    expect(host.querySelector('[role=alert]')).not.toBeNull();
    await render(<LinkedScope clips={track.clips} range={{ start: 0, end: 4 }} />);
    expect(host.querySelector('summary')).not.toBeNull();
    await render(
      <LinkedScope clips={track.clips} ripple={{ trackId: track.id, from: 1 }} compact />
    );
    expect(host.textContent).toBeTruthy();
  } finally {
    await v.dispose();
  }
});
it('switches from selection preview to menu preview and removes it when leaving the command', async () => {
  const test = await mount();
  try {
    await test.click('[data-review-video-clip]');
    const controls = test.controls(),
      track = controls.sequence.tracks[0]!,
      clip = track.clips[0]!;
    const trigger = test.button('[data-review-video-clip]');
    const row = document.createElement('div');
    row.dataset['reviewTrack'] = 'source';
    row.dataset['reviewOwner'] = 'screen';
    const content = document.createElement('div');
    content.dataset['reviewTrackContent'] = '';
    row.append(content);
    test.host.querySelector('[data-lane]')!.append(row);
    for (const action of ['duplicate', 'remove', 'ripple'] as const) {
      const events = clipPreviewEvents(controls, track, clip, action);
      await act(async () => events.onFocus({ currentTarget: trigger }));
      expect(
        test.host.querySelector('[data-review-drag-projection="' + action + '"]')
      ).not.toBeNull();
      await act(async () => {
        trigger.dispatchEvent(new Event('pointerleave'));
      });
      expect(test.host.querySelector('[data-review-drag-projection="' + action + '"]')).toBeNull();
    }
  } finally {
    await test.dispose();
  }
});
it('offers only viable resolutions for a group and reports blocked arrow moves', async () => {
  const v = await linkedTimeline();
  try {
    const { track, clip, scene, controls, host, render } = v;
    const selection = resolveGroup(scene, { ids: ['a1', 'a2'], anchor: 'a1' })!;
    const group = { selection, trackId: track.id, toTrackId: track.id, clipId: clip.id, time: 2 };
    const occupied = planClipPlacement(track, 4, 4, 'free', clip.id);
    expect(conflictInfo(controls, occupied, { group }).overwrite).toBe(true);
    expect(conflictInfo(controls, occupied, { group, copy: true }).overwrite).toBe(false);
    expect(conflictInfo(controls, occupied, { trim: true }).shift).toBeUndefined();
    expect(conflictInfo(controls, planClipPlacement(track, 16, 2, 'free')).detail).toBeTruthy();
    const notify = vi.fn();
    clipCommands({
      track,
      clip,
      controls: { ...controls, focus: { ...controls.focus, setMoveNotice: notify } },
    }).move(4);
    expect(notify).toHaveBeenCalledOnce();
    expect(v.apply).not.toHaveBeenCalled();
    const change = vi.fn();
    await render(<InspectorTimingBindingField onChange={change} />);
    await act(async () => host.querySelectorAll('button')[0]!.click());
    expect(change).toHaveBeenCalledWith('timeline');
    await render(<InspectorTimingBindingField kind="caption" itemId="speech" onChange={change} />);
    const choose = async (index: number) => {
      await act(async () =>
        host.querySelector<HTMLButtonElement>('button[aria-haspopup]')!.click()
      );
      const options = [...document.querySelectorAll<HTMLButtonElement>('[role=option]')];
      await act(async () => options[index]!.click());
    };
    await choose(0);
    expect(v.apply).toHaveBeenCalledWith(expect.objectContaining({ follow: false }));
    await choose(2);
    expect(v.apply).toHaveBeenCalledWith(
      expect.objectContaining({ follow: true, destination: 'a2' })
    );
    track.locked = true;
    expect(conflictInfo(controls, occupied).detail).toBe(
      translate('gallery.videoReview.trackEditBlocked')
    );
  } finally {
    await v.dispose();
  }
});

it.each(['move', 'roll', 'stretch', 'group'] as const)(
  'updates %s from modifiers without losing the last pointer sample',
  async (kind) => {
    const test = await mount();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    try {
      for (const time of [8, 4])
        await act(async () => {
          await test.session.commitSequence({
            kind: 'split',
            trackId: 'screen',
            clipId: 'a1',
            time,
          });
        });
      const lane = test.host.querySelector<HTMLElement>('[data-lane]')!;
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));
      const group = kind === 'group';
      if (group) {
        const ids = test
          .clips()
          .slice(0, 2)
          .map((c) => c.id);
        await act(async () =>
          test.controls().focus.select('screen', 'a1', undefined, undefined, { ids, anchor: 'a1' })
        );
      }
      const resize = kind === 'roll' || kind === 'stretch';
      const node = test.button(resize ? '[data-edge=end]' : '[data-review-video-clip]');
      node.setPointerCapture = vi.fn();
      const point = (type: string, clientX: number) =>
        act(async () => {
          const event = new MouseEvent(type, {
            bubbles: true,
            clientX,
            button: 0,
            shiftKey: kind === 'stretch',
            ctrlKey: kind === 'roll',
          });
          Object.defineProperty(event, 'pointerId', { value: 1 });
          node.dispatchEvent(event);
          if (type === 'pointermove')
            await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        });
      const key = (value: string, code = '', ctrlKey = false) =>
        act(async () => {
          window.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: value,
              code,
              bubbles: true,
              ctrlKey,
              shiftKey: kind === 'stretch',
            })
          );
        });
      await point('pointerdown', resize ? 400 : 100);
      clock.mockReturnValue(250);
      await point('pointermove', resize ? 350 : 250);
      await point('pointermove', resize ? 300 : 300);
      const left = () => test.button('[data-review-video-clip]').parentElement!;
      if (kind === 'roll') {
        await key('Control');
        await key('Control', '', true);
        expect(left().style.width).toBe('25%');
        await point('pointerup', 300);
        expect(test.clips()[1]?.start).toBe(3);
      } else if (kind === 'stretch') {
        for (const value of ['2', '3', '1']) await key(value, 'Digit' + value);
        await point('pointerup', 300);
        expect(test.clips()[0]?.rate).toBeCloseTo(4 / 3);
      } else {
        expect(left().dataset['reviewDropConflict']).toBe('true');
        await key('Control', '', true);
        await key('Control');
        await key('2');
        expect(left().dataset['reviewDropConflict']).toBeUndefined();
        await key('3');
        await key('1');
        await key('d', 'KeyD');
        await key('3');
        await key('d', 'KeyD');
        if (group) {
          expect(test.host.querySelectorAll('[data-review-moving]')).toHaveLength(2);
          await point('pointermove', 1300);
          await point('pointerup', 1300);
          expect(test.clips().map((c) => c.start)).toEqual([8, 12, 16]);
        } else {
          await key('Enter');
          expect(test.clips().find((c) => c.id === 'a1')?.start).toBe(12);
        }
      }
    } finally {
      clock.mockRestore();
      window.localStorage.clear();
      await test.dispose();
    }
  }
);

it('rejects placement writes during erasure without replaying them after the barrier', async () => {
  try {
    await savePlacement('clipPlacement', 'shift');
    await runWithPersistentDataErasureBarrier(async () => {
      window.localStorage.clear();
      await savePlacement('clipPlacement', 'overwrite');
      expect(readPlacement('clipPlacement')).toBe('free');
    });
    await savePlacement('speedSpacing', 'shift');
    expect(readPlacement('clipPlacement')).toBe('free');
    expect(readPlacement('speedSpacing')).toBe('shift');
    await savePlacement('clipPlacement', 'overwrite');
    expect(readPlacement('clipPlacement')).toBe('overwrite');
  } finally {
    window.localStorage.clear();
  }
});

it('edits exact placement, trim and sync with typing, fast steps and stepper cancellation', async () => {
  const view = await mount();
  try {
    await view.click('[data-review-video-clip]');
    const panel = view.host.querySelector('[data-ui="gallery.videoReview.sequenceProperties"]')!;
    const placement = await openPlacement(panel);
    const field = (key: Parameters<typeof translate>[0]) => timingField(placement, key);
    const key = (target: HTMLElement, value: string) =>
      act(async () => {
        target.dispatchEvent(
          new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true })
        );
      });

    const moveInput = field('gallery.videoReview.sequenceMove');
    await editNumber(moveInput, 1);
    const moveInc = panel.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('shared.ui.numericIncrease').replace(
        '{field}',
        translate('gallery.videoReview.sequenceMove')
      )}"]`
    )!;
    await key(moveInput, 'ArrowRight');
    await key(moveInc, 'PageUp');
    expect(view.clips()[0]!.start).toBe(1);
    await key(moveInput, 'PageUp');
    expect(view.clips()[0]!.start).toBe(2);
    await key(moveInput, 'PageDown');
    expect(view.clips()[0]!.start).toBe(1);

    await act(async () => {
      const down = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 });
      Object.defineProperty(down, 'pointerId', { value: 1 });
      moveInc.dispatchEvent(down);
    });
    expect(moveInput.value).toBe('1.01');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(moveInput.value).toBe('1');
    expect(view.clips()[0]!.start).toBe(1);

    await editNumber(field('gallery.videoReview.sequenceTrimStart'), 0.125);
    await editNumber(field('gallery.videoReview.sequenceTrimEnd'), 11.625);
    await editNumber(field('gallery.videoReview.sequenceSync'), -0.375);
    expect(view.clips()[0]).toMatchObject({
      sourceStart: 0.125,
      sourceEnd: 11.625,
      syncOffset: -0.375,
    });
    await key(field('gallery.videoReview.sequenceTrimStart'), 'PageUp');
    expect(view.clips()[0]!.sourceStart).toBe(1.125);
    await key(field('gallery.videoReview.sequenceTrimEnd'), 'PageDown');
    expect(view.clips()[0]!.sourceEnd).toBe(10.625);
    await key(field('gallery.videoReview.sequenceSync'), 'PageUp');
    expect(view.clips()[0]!.syncOffset).toBe(0.625);
    await act(async () => placement.querySelector('summary')!.click());
    expect(placement.open).toBe(false);
    await openPlacement(panel);
    expect(field('gallery.videoReview.sequenceSync').value).toBe('0.625');

    const beforeLock = view.clips()[0]!.start;
    await act(async () => {
      await view.session.commitSequence({ kind: 'lock', trackId: 'screen', locked: true });
    });
    await key(field('gallery.videoReview.sequenceMove'), 'PageUp');
    expect(view.clips()[0]!.start).toBe(beforeLock);
  } finally {
    await view.dispose();
  }
});

it('changes still duration on the timeline and restores it on undo', async () => {
  const view = await mount(true);
  try {
    await view.click('[data-review-video-clip]');
    await act(async () => {
      view
        .button('[data-edge=end]')
        .dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })
        );
    });
    expect(clipEnd(view.clips()[0]!)).toBe(12 - 1 / 30);
    expect(view.history()).toHaveLength(1);
    await act(async () => {
      await view.session.history('undo');
    });
    expect(clipEnd(view.clips()[0]!)).toBe(12);
    expectCompactClipControls(
      view.host.querySelector('[data-ui="gallery.videoReview.sequenceProperties"]')!
    );
  } finally {
    await view.dispose();
  }
});

it('renders basic mode summary and group lock or conflict notices in clip inspector', async () => {
  const v = await linkedTimeline();
  try {
    const { controls, track, clip, scene, host, render } = v;
    const cuts = {
      mode: 'basic',
      track,
      sequence: scene,
      spacing: 'free',
      blocked: false,
      pending: false,
      duration: 12,
      changeSpeed: vi.fn(),
      changeSpeedAudio: vi.fn(),
      updateHold: vi.fn(),
    } as unknown as NonNullable<Controls['cuts']>;

    const title = document.createElement('h2');
    await render(
      <ReviewIntervalHintContext value={{ title: { current: title }, active: null }}>
        <ReviewSequenceClipInspector />
      </ReviewIntervalHintContext>,
      { ...controls, cuts }
    );
    expect(title.title).toContain(translate('gallery.videoReview.resultInterval'));
    expectCompactClipControls(host);
    const speed = () => timingField(host, 'gallery.videoReview.rampAverage');
    expect(speed()).not.toBeNull();
    expect(speed().closest('details:not([open])')).toBeNull();
    expect(timingField(host, 'gallery.videoReview.sequenceMove')).toBeNull();

    await render(<ReviewSequenceClipInspector />, {
      ...controls,
      cuts,
      clip: { ...clip, still: true, sourceEnd: 0 },
    });
    expectCompactClipControls(host);
    expect(title.title).toBe('');
    expect(host.textContent).toContain(translate('gallery.preview.duration'));
    expect(speed()).toBeNull();
    expect(timingField(host, 'gallery.videoReview.sequenceMove')).toBeNull();

    await render(<ReviewSequenceClipInspector />, {
      ...controls,
      cuts: { ...cuts, mode: 'advanced' },
    });
    expectCompactClipControls(host);
    expect(speed()).not.toBeNull();
    expect(speed().closest('details:not([open])')).toBeNull();
    expect(timingField(host, 'gallery.videoReview.sequenceMove').closest('details')?.open).toBe(
      false
    );

    const lockedTrack = { ...track, locked: true };
    const lockedScene = { ...scene, tracks: [lockedTrack, scene.tracks[1]!] };
    const group = resolveGroup(lockedScene, { ids: ['a1', 'a2'], anchor: 'a1' })!;
    await render(<ReviewSequenceClipInspector />, {
      ...controls,
      sequence: lockedScene,
      track: lockedTrack,
      focus: { ...controls.focus, group },
      failed: true,
    });
    const groupEl = host.querySelector('[data-ui="gallery.videoReview.sequenceGroup"]')!;
    expect(groupEl.textContent).toContain(translate('gallery.videoReview.trackEditBlocked'));
    expect(groupEl.querySelector('[role=alert]')?.textContent).toBe(
      translate('gallery.videoReview.sequenceClipConflict')
    );
  } finally {
    await v.dispose();
  }
});

it('groups clip menu commands and skips disabled commands during navigation', async () => {
  const view = await linkedTimeline();
  function InspectorMenu() {
    const [target, setTarget] = useState<HTMLDivElement | null>(null);
    return (
      <>
        <ReviewInspectorActionMenu scope="clip" onHost={setTarget} />
        <ReviewInspectorActionTrayContext value={target}>
          <ReviewSequenceClipInspector />
        </ReviewInspectorActionTrayContext>
      </>
    );
  }
  try {
    const { host, controls, scene, render } = view;
    await render(<InspectorMenu />);
    const trigger = host.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    const menu = host.querySelector('[role="menu"]')!;
    const order = () =>
      [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map(
        (item) => item.getAttribute('aria-label') ?? item.getAttribute('role')
      );
    const press = (key: string) =>
      act(() => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    const deletions = [
      translate('gallery.videoReview.sequenceGap'),
      translate('gallery.videoReview.sequenceRipple'),
    ];
    act(() => trigger.click());
    expect(order()).toEqual([
      translate('gallery.videoReview.sequenceSplit'),
      translate('gallery.videoReview.sequenceDuplicate'),
      'separator',
      translate('gallery.videoReview.sequenceMoveEarlier'),
      translate('gallery.videoReview.sequenceMoveLater'),
      'separator',
      translate('gallery.videoReview.sequenceAudioOff'),
      'separator',
      ...deletions,
    ]);
    expect(menu.querySelector('button:disabled')?.getAttribute('aria-label')).toBe(
      translate('gallery.videoReview.sequenceMoveEarlier')
    );
    press('ArrowDown');
    press('ArrowDown');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      translate('gallery.videoReview.sequenceMoveLater')
    );
    press('Escape');
    expect(document.activeElement).toBe(trigger);

    const group = resolveGroup(scene, { ids: ['a1', 'a2'], anchor: 'a1' })!;
    await render(<InspectorMenu />, { ...controls, focus: { ...controls.focus, group } });
    act(() => trigger.click());
    expect(order()).toEqual([
      translate('gallery.videoReview.duplicateAfterGroup'),
      'separator',
      ...deletions,
    ]);
    press('ArrowUp');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(deletions[1]);
    press('Tab');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(view.apply).not.toHaveBeenCalled();
  } finally {
    await view.dispose();
  }
});

it('shows clip and group commands without duplicate toolbar actions or speed labels', async () => {
  const view = await mount();
  try {
    await view.click('[data-review-video-clip]');
    const panel = view.host.querySelector('[data-ui="gallery.videoReview.sequenceProperties"]')!;
    const tray = panel.querySelector('[data-ui="gallery.videoReview.inspectorActionTray"]')!;
    expect(tray).not.toBeNull();
    expect(tray.querySelector('[data-selection-action]')).toBeNull();
    expect(tray.querySelector('[role="separator"]')).toBeNull();
    expect(view.host.querySelectorAll('[data-selection-action=delete]')).toHaveLength(1);
    expect(view.host.querySelectorAll('[data-selection-action=duplicate]')).toHaveLength(1);

    const split = tray.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.sequenceSplit')}"]`
    )!;
    expect(split.textContent).toContain(translate('gallery.videoReview.sequenceSplit'));
    expect(split.disabled).toBe(false);
    await act(async () => split.click());
    expect(view.clips().map((item) => item.start)).toEqual([0, 3]);

    const ids = view.clips().map((item) => item.id);
    await act(async () =>
      view
        .controls()
        .focus.select('screen', ids[0]!, undefined, undefined, { ids, anchor: ids[0]! })
    );
    const groupTray = view.host.querySelector(
      '[data-ui="gallery.videoReview.sequenceGroup"] [data-ui="gallery.videoReview.inspectorActionTray"]'
    )!;
    expect(groupTray).not.toBeNull();
    const dupGroup = groupTray.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.duplicateAfterGroup')}"]`
    )!;
    expect(dupGroup.disabled).toBe(false);

    await act(async () => {
      await view.session.commitSequence({ kind: 'lock', trackId: 'screen', locked: true });
    });
    expect(
      [...groupTray.querySelectorAll<HTMLButtonElement>('button')].every((btn) => btn.disabled)
    ).toBe(true);
  } finally {
    await view.dispose();
  }

  const v = await linkedTimeline();
  try {
    const { controls, track, scene, host, render } = v;
    const cuts = {
      mode: 'advanced',
      track,
      sequence: scene,
      spacing: 'free',
      blocked: false,
      pending: false,
      duration: 12,
      changeSpeed: vi.fn(),
      changeSpeedAudio: vi.fn(),
      updateHold: vi.fn(),
    } as unknown as NonNullable<Controls['cuts']>;
    await render(<ReviewSequenceClipInspector />, { ...controls, cuts });
    expect(
      host.querySelectorAll(`input[aria-label="${translate('gallery.videoReview.rampAverage')}"]`)
    ).toHaveLength(1);
    expect(
      host.querySelector(`input[aria-label="${translate('gallery.videoReview.speedRate')}"]`)
    ).toBeNull();
    expect(
      host.querySelector(`input[aria-label="${translate('gallery.videoReview.speedMode')}"]`)
    ).toBeNull();
  } finally {
    await v.dispose();
  }
});

async function editFramingNumber(host: HTMLElement, field: string, value: number) {
  const input = host.querySelector<HTMLInputElement>(
    `[data-ui="gallery.videoReview.framing${field}"] input`
  )!;
  await editNumber(input, value);
}

async function editNumber(input: HTMLInputElement, value: number) {
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      String(value)
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => input.blur());
}

it('keeps a document header in place, fits it on request and restores the edit after reset', async () => {
  const view = await mount();
  try {
    await view.click('[data-review-video-clip]');
    await view.click('[role="tab"][aria-controls$="-clip-framing"]');
    expect(view.host.querySelector('[data-ui="gallery.videoReview.framingFrame"]')).toBeNull();
    const current = () => view.clips()[0]!.framing;
    const named = (key: Parameters<typeof translate>[0]) =>
      view.click(`button[aria-label="${translate(key)}"]`);
    await editFramingNumber(view.host, 'Scale', 80);
    await named('gallery.videoReview.watermarkAnchor_top');
    const edges = view.host.querySelector<HTMLDetailsElement>(
      '[data-ui="gallery.videoReview.framingEdges"] details'
    )!;
    if (!edges.open) await act(async () => edges.querySelector('summary')!.click());
    await editFramingNumber(view.host, 'Bottom', 936);
    expect(current()?.crop?.height).toBeCloseTo(144 / 1080);
    expect(current()).toMatchObject({
      scale: 0.8,
      anchor: { x: 0.5, y: 0, atX: 0.5, atY: 0 },
    });
    expect(current()?.basis).toBeUndefined();
    const area = current()!.crop;
    await view.click('[data-ui="gallery.videoReview.clipFraming"] button[aria-haspopup="listbox"]');
    const options = document.querySelectorAll<HTMLButtonElement>('[role=option]');
    expect(options[1]?.textContent).toContain(translate('gallery.videoReview.framingFitArea'));
    await act(async () => options[1]!.click());
    expect(current()).toEqual({ fit: 'contain', crop: area, basis: area });
    await editFramingNumber(view.host, 'Bottom', 970);
    expect(current()?.basis).toEqual(area);
    expect(current()?.crop?.height).toBeCloseTo(110 / 1080);
    await act(async () => edges.querySelector('summary')!.click());
    const cropReset = edges
      .closest('.sniptale-disclosure-header')
      ?.querySelector<HTMLButtonElement>('button');
    expect(cropReset?.title).toBe(translate('gallery.videoReview.framingUncrop'));
    await named('gallery.videoReview.framingUncrop');
    expect(edges.open).toBe(false);
    expect(cropReset?.disabled).toBe(true);
    expect(current()).toEqual({ fit: 'contain', basis: area });
    const placementReset = view.host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.framingReset')}"]`
    )!;
    expect(placementReset.closest('[data-ui="gallery.videoReview.framingEdges"]')).toBeNull();
    expect(placementReset.title).toBe(translate('gallery.videoReview.framingReset'));
    expect(placementReset.textContent).toBe('');
    await named('gallery.videoReview.framingReset');
    expect(current()).toBeUndefined();
    await act(async () => {
      await view.session.history('undo');
    });
    expect(current()).toEqual({ fit: 'contain', basis: area });
    expect(view.clips()[0]).toMatchObject({ start: 0, sourceStart: 0, sourceEnd: 12 });
  } finally {
    await view.dispose();
  }
});

it('edits one mixed edge on selected clips without replacing their other fields and undoes once', async () => {
  const view = await mount();
  try {
    await act(async () => {
      await view.session.commitSequence({
        kind: 'split',
        trackId: 'screen',
        clipId: 'a1',
        time: 6,
      });
    });
    const ids = view.clips().map((clip) => clip.id);
    const first = { scale: 0.8, crop: { x: 0, y: 0.25, width: 0.75, height: 0.5 } };
    const last = { offsetX: 0.1, crop: { x: 0.25, y: 0, width: 0.75, height: 1 } };
    await act(async () => {
      await view.session.commitSequence({
        kind: 'clip-framing',
        changes: [
          { clipId: ids[0]!, value: first },
          { clipId: ids[1]!, value: last },
        ],
      });
    });
    await act(async () =>
      view
        .controls()
        .focus.select('screen', ids[0]!, undefined, undefined, { ids, anchor: ids[0]! })
    );
    expect(view.host.querySelector('[data-ui="gallery.videoReview.framingEdit"]')).toBeNull();
    const edges = view.host.querySelector<HTMLDetailsElement>(
      '[data-ui="gallery.videoReview.framingEdges"] details'
    )!;
    if (!edges.open) await act(async () => edges.querySelector('summary')!.click());
    const crop = edges.closest('[data-ui="gallery.videoReview.framingEdges"]')!;
    expect(crop.querySelector('.review-inspector-section-body')?.textContent).toContain(
      translate('gallery.videoReview.framingMixed')
    );
    const count = view.history().length;
    await editFramingNumber(view.host, 'Top', 135);
    expect(view.clips().map((clip) => clip.framing)).toEqual([
      { ...first, crop: { ...first.crop, y: 0.125, height: 0.625 } },
      { ...last, crop: { ...last.crop, y: 0.125, height: 0.875 } },
    ]);
    expect(view.history()).toHaveLength(count + 1);
    await act(async () => {
      await view.session.history('undo');
    });
    expect(view.clips().map((clip) => clip.framing)).toEqual([first, last]);
  } finally {
    await view.dispose();
  }
});

it('requires explicit crop transfer for a different source and blocks a locked target', async () => {
  const view = await linkedTimeline();
  try {
    const { host, scene, clip, controls, render, apply } = view;
    const crop = { x: 0, y: 0, width: 1, height: 0.25 };
    clip.framing = { crop, basis: crop, scale: 0.5, fit: 'cover' };
    const other = { ...scene.sources[0]!, id: 'B', assetId: 'bytes-B', width: 960, height: 540 };
    const ownCrop = { x: 0.25, y: 0, width: 0.5, height: 1 };
    const destination = {
      ...scene.tracks[1]!.clips[0]!,
      sourceId: 'B',
      framing: { offsetY: 0.2, crop: ownCrop },
    };
    const show = async (locked: boolean) => {
      const track = { ...scene.tracks[1]!, locked, clips: [destination] };
      const sequence = {
        ...scene,
        tracks: [view.track, track],
        sources: [...scene.sources, other],
      };
      const group = resolveGroup(sequence, { ids: [clip.id, destination.id], anchor: clip.id })!;
      await render(<ReviewSequenceClipInspector />, {
        ...controls,
        sequence,
        focus: { ...controls.focus, group },
      });
    };
    const toggle = (key: Parameters<typeof translate>[0]) =>
      host.querySelector<HTMLInputElement>(`input[aria-label="${translate(key)}"]`)!;
    const accept = () =>
      host.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.framingTransferApply"]'
      )!;
    await show(false);
    const transfer = host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.framingTransfer"]'
    )!;
    await act(async () => transfer.click());
    expect(toggle('gallery.videoReview.framingCrop').checked).toBe(false);
    await act(async () => toggle('gallery.videoReview.framingTransform').click());
    await act(async () => transfer.click());
    expect(transfer.getAttribute('aria-expanded')).toBe('false');
    expect(apply).not.toHaveBeenCalled();
    await act(async () => transfer.click());
    expect(toggle('gallery.videoReview.framingTransform').checked).toBe(false);
    await act(async () => accept().click());
    expect(apply.mock.calls[0]?.[0]).toEqual({
      kind: 'clip-framing',
      changes: [
        {
          clipId: destination.id,
          value: { offsetY: 0.2, crop: ownCrop, basis: ownCrop, fit: 'cover' },
        },
      ],
    });
    apply.mockClear();
    await act(async () => toggle('gallery.videoReview.framingFit').click());
    expect(accept().disabled).toBe(true);
    await act(async () => toggle('gallery.videoReview.framingCrop').click());
    expect(host.textContent).toContain('960 × 135');
    clip.framing = { crop: { ...crop, height: 1 / 1080 } };
    await show(false);
    expect(accept().disabled).toBe(true);
    expect(host.querySelector('[role=alert]')).not.toBeNull();
    clip.framing = { crop, basis: crop, scale: 0.5, fit: 'cover' };
    await show(true);
    expect(accept().disabled).toBe(true);
    await act(async () => accept().click());
    expect(apply).not.toHaveBeenCalled();
    await show(false);
    await act(async () => accept().click());
    expect(apply.mock.calls[0]?.[0]).toEqual({
      kind: 'clip-framing',
      changes: [{ clipId: destination.id, value: { offsetY: 0.2, crop } }],
    });
  } finally {
    await view.dispose();
  }
});

it('keeps the complete ramp visible when pulling normal footage past its right edge', async () => {
  vi.stubEnv('MODE', 'test-e2e');
  const test = await mount();
  try {
    const motion = SpeedRamp.create(
      { sourceStart: 2, sourceEnd: 10, inSeconds: 0.4, outSeconds: 0.8, curve: 'smooth' },
      { mode: 'speed', rate: 4 }
    );
    await act(async () => {
      await test.session.commitSequence({
        kind: 'speed',
        trackIds: ['screen'],
        range: { start: 2, end: 10 },
        rate: 4,
        spacing: 'free',
        ramp: motion.store(),
      });
    });
    const middle = test.clips()[1]!;
    const selector = '[data-review-video-clip="' + middle.id + '"]';
    await test.click(selector);
    const lane = test.host.querySelector<HTMLElement>('[data-lane]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 48));
    const strip = () => test.button(selector).parentElement!;
    const point = (type: string, clientX: number) =>
      act(async () => {
        const handle = strip().querySelector<HTMLButtonElement>('[data-edge=end]')!;
        handle.setPointerCapture = vi.fn();
        handle.hasPointerCapture = () => true;
        handle.releasePointerCapture = vi.fn();
        const event = new MouseEvent(type, { bubbles: true, clientX, button: 0, altKey: true });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        handle.dispatchEvent(event);
      });
    await point('pointerdown', 445);
    await point('pointermove', 545);
    expect(parseFloat(strip().style.left)).toBeCloseTo(200 / 12, 4);
    expect(parseFloat(strip().style.width)).toBeCloseTo(345 / 12, 4);
    expect(test.clips()).toHaveLength(3);
    await point('pointerup', 545);
    expect(test.clips().slice(1, 3)).toMatchObject([
      middle,
      { start: 4.45, rate: 1, sourceStart: 10, sourceEnd: 11 },
    ]);
    expect(test.history()).toHaveLength(2);

    // Trim into the curve. A neighbour can now fit in the portion that would be restored.
    const trackId = 'screen';
    await act(async () => {
      await test.session.history('undo');
      await test.session.commitSequence({
        kind: 'trim',
        trackId,
        clipId: middle.id,
        edge: 'end',
        sourceTime: 6,
      });
      const neighbour = test.clips()[2]!.id;
      await test.session.commitSequence({ kind: 'split', trackId, clipId: neighbour, time: 10.5 });
      await test.session.commitSequence({
        kind: 'move',
        trackId,
        toTrackId: trackId,
        clipId: neighbour,
        time: 3.5,
        ripple: false,
      });
    });
    const cropped = test.clips();
    expect(cropped[1]?.ramp?.windowEnd).toBeCloseTo(1.15, 10);
    expect(cropped[2]?.start).toBe(3.5);
    await test.click(selector);
    expect(test.controls().motion.busy()).toBe(false);
    await point('pointerdown', 315);
    await point('pointermove', 545);
    expect(strip().dataset['reviewDragging']).toBe('true');
    expect(strip().dataset['reviewDropConflict']).toBe('true');
    await point('pointerup', 545);
    expect(test.clips()).toBe(cropped);
  } finally {
    await test.dispose();
    vi.unstubAllEnvs();
  }
});
