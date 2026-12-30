// @vitest-environment jsdom
import { act, useState, useSyncExternalStore } from 'react';
import { ReviewFeedbackProvider, ReviewFeedbackHost } from './feedback';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewTrackEnabled } from '../../features/video/review/advanced/track-controls';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { createSequenceAudioPlan } from '../../features/video/review/montage/audio';
import { clipEnd, sequenceDuration } from '../../features/video/review/montage/clock';
import { editSequence } from '../../features/video/review/montage/commands';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { buildReviewTimeMap, createReviewDisplayMap } from '../../features/video/review/timeline';
import { importedAudioClip } from '../../workflows/video-review/audio-import';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { SequenceControlsContext, useReviewSequenceControls } from './sequence-controls';
import {
  LaneFadeFields,
  laneFadeItems,
  SequenceClipSound,
  SequenceSoundBlock,
  SequenceSoundInspector,
  SequenceSoundSelection,
} from './sequence-audio';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import { ReviewTimelineMagnets } from './timeline-magnets';
import { useReviewAdvanced } from './use-advanced';
import { ReviewOriginalAudioInspector } from './original-audio-inspector';
import { useReviewAudio } from './use-review-audio';
import { ReviewSequenceContext } from './use-sequence';
import { translate } from '../../platform/i18n';
import { useSequenceAudio } from './use-sequence-audio';

vi.mock('../persistence/media-library', () => ({ listMediaLibrary: async () => [] }));
vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (await import('../../platform/i18n/catalog-fixture.test-support'))
    .translateCatalogFixture,
}));

let release: (() => Promise<void>) | undefined;

async function fixture(
  silent = true,
  time = 3,
  mute = false,
  options: {
    sourceDuration?: number;
    clipHasAudio?: boolean;
    display?: ReturnType<typeof createReviewDisplayMap>;
    magnetTargets?: ReadonlyArray<{ id: string; start: number; end: number }>;
  } = {}
) {
  const a = sequenceFixture();
  const b = {
    ...a.sources[0]!,
    id: 'B',
    mediaId: 'media-B',
    assetId: 'bytes-B',
    duration: options.sourceDuration ?? 4,
    ...(options.clipHasAudio === false ? { hasAudio: false } : {}),
  };
  const sequence = editSequence(
    { ...a, sources: [{ ...a.sources[0]!, hasAudio: !silent }] },
    {
      kind: 'insert',
      trackId: 'extra',
      source: b,
      time: 2,
      newTrack: true,
      ripple: false,
      mute,
    },
    () => crypto.randomUUID()
  );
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
      project: { name: 'Audio', lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 } },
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
  await session.setTrackControl('music', { enabled: false });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const current = () => session.getSnapshot().document.sequence!;
  const commands = createReviewCommandFixture(() => ({
    time,
    session,
    advanced,
    duration: sequenceDuration(current()),
    document: session.getSnapshot().document,
  }));
  const toggle = vi.fn();
  const failed = vi.fn();
  const setAudio = vi.fn();
  const select = vi.fn();
  let actions!: ReturnType<typeof useReviewAudio>;
  let inspector!: NonNullable<ReturnType<typeof useReviewSequenceControls>>;
  let choose!: (trackId: string) => void;

  function Probe() {
    const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
    const sequence = state.document.sequence!;
    const duration = sequenceDuration(sequence);
    const controls = useReviewSequenceControls({
      resource: { session },
      commands,
      ...(options.display ? { display: options.display } : {}),
      duration,
      time,
      sequence,
      active: true,
      editing: false,
      blocked: !!state.pending,
      selectedObject: false,
      selectTrack: vi.fn(),
      seek: vi.fn(),
    })!;
    inspector = controls;
    choose = controls.focus.select;
    const editor = useReviewAdvanced(session);
    const { advancedState, sequenceAudio } = useSequenceAudio(
      session,
      editor,
      sequence,
      controls.focus.trackId,
      vi.fn(),
      failed
    );
    actions = useReviewAudio({
      sequenceAudio,
      setAudio,
      timelineDuration: duration,
      audio: advancedState.advanced.audio,
      selectedOriginalId: sequence.tracks[1]!.gains[0]?.id ?? null,
      onOriginalSelection: select,
    });
    const [id, open] = useState<string>();
    const second = sequence.tracks[1]!;
    return (
      <ReviewSequenceContext.Provider
        value={prepareSequenceExecution(sequence, b, { read: vi.fn() })}
      >
        <SequenceControlsContext.Provider value={controls}>
          <SequenceSoundSelection.Provider
            value={{ id, audition: { target: undefined, toggle }, open: (sound) => open(sound.id) }}
          >
            <SequenceClipSound controls={controls} track={second} clip={second.clips[0]!} />
            <ReviewOriginalAudioInspector audio={actions} duration={duration} speedMuted={false} />
            <ReviewTimelineMagnets display={options.display} enabled={true}>
              <div data-ui="gallery.videoReview.timePlane">
                {options.magnetTargets?.map((target) => (
                  <div
                    key={target.id}
                    data-review-removal-key={`other:${target.id}`}
                    data-review-snap-domain="display"
                    data-review-snap-start={target.start}
                    data-review-snap-end={target.end}
                  />
                ))}
                <div data-ui="gallery.videoReview.audioLane">
                  {sequence.sounds.map((sound) => (
                    <SequenceSoundBlock key={sound.id} sound={sound} row={0} muted={false} />
                  ))}
                </div>
              </div>
            </ReviewTimelineMagnets>
            <SequenceSoundInspector lane="music" />
          </SequenceSoundSelection.Provider>
        </SequenceControlsContext.Provider>
      </ReviewSequenceContext.Provider>
    );
  }
  release = async () => {
    await act(async () => root.unmount());
    host.remove();
    await session.dispose();
  };
  await act(async () =>
    root.render(
      <ReviewFeedbackProvider>
        <Probe />
        <ReviewFeedbackHost />
      </ReviewFeedbackProvider>
    )
  );
  return {
    session,
    host,
    current,
    failed,
    toggle,
    setAudio,
    select,
    controls: () => inspector,
    audio: () => actions,
    pick: (id: string) => act(async () => choose(id)),
    click: (selector: string) =>
      act(async () => host.querySelector<HTMLButtonElement>(selector)!.click()),
  };
}

beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true));
afterEach(async () => {
  await release?.();
  release = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('explains why an enabled clip on a muted track is silent', async () => {
  const test = await fixture(false, 3, true);
  expect(test.host.querySelector('[role=status]')?.textContent).toContain('Track audio is off');
  await test.pick(test.current().tracks[1]!.id);
  await act(async () => test.audio().setOriginal({ muted: false }));
  expect(test.host.querySelector('[role=status]')).toBeNull();
});

it('addresses the audible B, stores each manual level once and refuses overlapping gains', async () => {
  const test = await fixture();
  const original = test.session.getSnapshot().document.advancedContent.audio.original;
  const second = () => test.current().tracks[1]!;
  expect(test.audio().sequenceAudio?.track.id).toBe(second().id);
  await act(async () => test.audio().setOriginal({ volume: 0.8 }));
  expect(second().audio.volume).toBe(0.8);
  expect(test.current().tracks[0]!.audio.volume).toBe(1);
  await act(async () => {
    expect(test.audio().addOriginal({ kind: 'range', start: 3, end: 5 })).toBe(true);
  });
  const id = second().gains[0]!.id;
  expect(test.select).toHaveBeenLastCalledWith(id, undefined, { kind: 'preserve' });
  expect(test.audio().originalRanges).toMatchObject([{ id, start: 3, end: 5, volume: 0.5 }]);
  await act(async () => {
    expect(test.audio().addOriginal({ kind: 'range', start: 4, end: 6 })).toBe(false);
  });
  expect(test.host.querySelector('.sniptale-toast-warning')?.textContent).toBe(
    translate('gallery.videoReview.originalAudioOverlap')
  );
  await act(async () => test.audio().patchOriginal(id, { volume: 0 }));
  expect(createSequenceAudioPlan(test.current())(4)).toEqual([]);
  await act(async () => test.audio().removeOriginal(id));
  expect(second().gains).toEqual([]);
  expect(test.session.getSnapshot().document.advancedContent.audio.original).toEqual(original);
  expect(test.setAudio).not.toHaveBeenCalled();
  expect(test.failed).not.toHaveBeenCalled();
});

it('rejects a stale inspector after changing the target video', async () => {
  const test = await fixture(false);
  const previous = test.audio();
  const other = test.current().tracks[1]!;
  await test.pick(other.id);
  expect(test.audio().sequenceAudio?.track.id).toBe(other.id);
  await act(async () => previous.setOriginal({ volume: 0.5 }));
  expect(test.failed).toHaveBeenCalledOnce();
  expect(test.current().tracks.map((row) => row.audio.volume)).toEqual([1, 1]);
  await act(async () => test.audio().setOriginal({ volume: 0.5 }));
  expect(test.current().tracks.map((row) => row.audio.volume)).toEqual([1, 0.5]);
});

it('defaults to the middle when the playhead rounds to the very start of the detached clip', async () => {
  const test = await fixture(true, 2.000000392);
  await test.click('[data-review-detach="music"]');
  await test.click('[data-ui="gallery.videoReview.sequenceSoundSplit"]');
  expect(test.current().sounds.map((sound) => sound.start)).toEqual([2, 4]);
});

it('keeps detached audio and explains how to enable its lane when automatic activation fails', async () => {
  const test = await fixture();
  vi.spyOn(test.session, 'setTrackControl').mockRejectedValueOnce(new Error('stale'));
  await test.click('[data-review-detach="music"]');
  expect(test.current().sounds).toMatchObject([{ sourceId: 'B', lane: 'music' }]);
  expect(test.host.querySelector('[data-review-detach="music"]')).toBeNull();
  const warning = test.host.querySelector('[data-ui="gallery.videoReview.feedback"]');
  expect(warning?.textContent).toContain(translate('gallery.videoReview.sequenceSoundDetached'));
  expect(warning?.textContent).toContain(translate('gallery.videoReview.enableTrack'));
  expect(warning?.textContent).toContain(translate('gallery.videoReview.audioMusic'));
});

it('detaches once into music, splits at the playhead and restores the original with Undo', async () => {
  const test = await fixture();
  const before = test.current();
  const transfer = '[data-review-detach="music"]';
  await test.click(transfer);
  expect(test.current().sounds).toMatchObject([{ sourceId: 'B', lane: 'music', start: 2 }]);
  expect(
    reviewTrackEnabled(test.session.getSnapshot().snapshot.workspace.advanced.ui, 'music')
  ).toBe(true);
  expect(test.host.querySelector(transfer)).toBeNull();
  expect(createSequenceAudioPlan(test.current())(4)).toHaveLength(1);
  await test.click('[data-ui="gallery.videoReview.sequenceSoundSplit"]');
  expect(test.current().sounds.map((sound) => sound.start)).toEqual([2, 3]);
  await act(async () => {
    await test.session.history('undo');
  });
  expect(test.current().sounds).toHaveLength(1);
  await act(async () => {
    await test.session.history('undo');
  });
  expect(test.current()).toEqual(before);
  expect(test.host.querySelector(transfer)).toBeTruthy();
});

async function number(test: Awaited<ReturnType<typeof fixture>>, label: string, value: number) {
  const input = Array.from(test.host.querySelectorAll<HTMLInputElement>('input[aria-label]')).find(
    (el) => el.getAttribute('aria-label') === label
  );
  expect(input, label).toBeDefined();
  await act(async () => input!.focus());
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      String(value)
    );
    input!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
}

it('previews the clip, restores inherited volume and limits the delay to this video', async () => {
  const test = await fixture(false);
  const clip = () => test.current().tracks[1]!.clips[0]!;
  await test.click('[data-review-listen=track]');
  expect(test.toggle).toHaveBeenCalledWith({ mode: 'track', id: 'extra', start: 2, end: 6 });
  const original = test.current().tracks[0];
  await number(test, translate('gallery.videoReview.sequenceSoundOffset'), 0.2);
  await number(test, translate('gallery.videoReview.sequenceSoundLevel'), 80);
  expect(clip().audio).toMatchObject({ offset: 0.2, volume: 0.8 });
  await test.click('[aria-label="' + translate('gallery.videoReview.sequenceSoundInherit') + '"]');
  expect(clip().audio?.volume).toBeUndefined();
  expect(clip().audio?.offset).toBe(0.2);
  await test.click(
    `[data-ui="gallery.videoReview.sequenceClipSound"] button[aria-label="${translate('gallery.preview.player.mute')}"]`
  );
  expect(clip().audio?.muted).toBe(true);
  expect(test.current().tracks[0]).toEqual(original);
});

it('restores the last audible level only for the detached sound set to zero', async () => {
  const test = await fixture();
  await test.click('[data-review-detach=music]');
  const level = translate('gallery.videoReview.sequenceSoundLevel');
  const unmute = translate('gallery.preview.player.unmute');
  const restore = () =>
    test.click(`[data-ui="gallery.videoReview.independentSound"] button[aria-label="${unmute}"]`);
  await number(test, level, 65);
  await number(test, level, 0);
  expect(createSequenceAudioPlan(test.current())(4)).toHaveLength(0);
  await restore();
  expect(createSequenceAudioPlan(test.current())(4)).toMatchObject([{ volume: 0.65 }]);

  await number(test, level, 0);
  await test.click('[data-ui="gallery.videoReview.sequenceSoundSplit"]');
  const second = test.current().sounds[1]!;
  await test.click(`[data-review-sound="${second.id}"]`);
  await restore();
  expect(test.current().sounds.map((sound) => sound.audio)).toMatchObject([
    { volume: 0, muted: true },
    { volume: 1, muted: false },
  ]);
});

it('edits independent sound boundaries, selects a split part and removes just that part', async () => {
  const test = await fixture();
  await test.click('[data-review-detach=music]');
  const sound = () => test.current().sounds[0]!;
  const clip = test.current().tracks[1]!.clips[0]!;
  await test.click('[data-review-listen=sound]');
  expect(test.toggle).toHaveBeenCalledWith({ mode: 'sound', id: sound().id, start: 2, end: 6 });
  await number(test, translate('gallery.videoReview.sequenceSoundLevel'), 65);
  expect(sound().audio.volume).toBe(0.65);
  await test.click(
    `[data-ui="gallery.videoReview.independentSound"] button[aria-label="${translate('gallery.preview.player.mute')}"]`
  );
  expect(sound().audio.muted).toBe(true);
  await number(test, translate('gallery.videoReview.sequenceMove'), 3);
  await number(test, translate('gallery.videoReview.sequenceSoundTrimStart'), 3.5);
  await number(test, translate('gallery.videoReview.sequenceSoundTrimEnd'), 6.5);
  expect(sound()).toMatchObject({ start: 3.5, sourceStart: 0.5, sourceEnd: 3.5 });
  await number(test, translate('gallery.videoReview.sequenceSoundSplit'), 4);
  await test.click('[data-ui="gallery.videoReview.sequenceSoundSplit"]');
  expect(test.current().sounds.map((s) => s.start)).toEqual([3.5, 4]);
  const last = test.current().sounds[1]!;
  await test.click('[data-review-sound="' + last.id + '"]');
  await test.click('[aria-label="' + translate('gallery.videoReview.sequenceSoundRemove') + '"]');
  expect(test.current().sounds.map((s) => s.start)).toEqual([3.5]);
  expect(test.host.querySelector('[data-ui="gallery.videoReview.independentSound"]')).toBeNull();
  expect(test.current().tracks[1]!.clips[0]).toEqual(clip);
});

it('keeps neighbouring manual gain intervals out of the editable range', async () => {
  const test = await fixture();
  for (const [start, end] of [
    [4, 6],
    [1, 3],
  ] as const) {
    await act(async () => {
      test.audio().addOriginal({ kind: 'range', start, end });
    });
  }
  await number(test, translate('gallery.videoReview.rangeEnd'), 5);
  const end = test.host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('gallery.videoReview.rangeEnd')}"]`
  )!;
  expect(Number(end.value)).toBe(4);
  expect(test.current().tracks[1]!.gains.map((g) => g.end)).toEqual([4, 6]);
});
it('edits both boundaries of a manual gain and resets the level on that track', async () => {
  const test = await fixture();
  await act(async () => {
    test.audio().addOriginal({ kind: 'range', start: 3, end: 5 });
  });
  await number(test, translate('gallery.videoReview.rangeStart'), 3.25);
  await number(test, translate('gallery.videoReview.rangeEnd'), 4.75);
  const gains = () => test.current().tracks[1]!.gains;
  expect(gains()).toMatchObject([{ start: 3.25, end: 4.75, volume: 0.5 }]);
  await test.click('[data-review-listen=before]');
  expect(test.toggle).toHaveBeenCalledWith(
    expect.objectContaining({ mode: 'before', start: 3.25, end: 4.75 })
  );
  const reset = '[aria-label="' + translate('gallery.videoReview.sequenceGainReset') + '"]';
  const resetButton = test.host.querySelector(reset);
  expect(resetButton).not.toBeNull();
  const header = resetButton!.closest('.sniptale-disclosure-header')!;
  expect(header.querySelector('.review-mixer-mute')).not.toBeNull();
  const summary = header.querySelector('summary')!;
  await act(async () => summary.click());
  expect(summary.closest('details')?.open).toBe(false);
  await test.click(reset);
  expect(summary.closest('details')?.open).toBe(false);
  expect(gains()[0]!.volume).toBe(1);
  expect(test.current().tracks[0]!.gains).toEqual([]);
});

it('applies fades to a detached sound without changing its source clip', async () => {
  const test = await fixture();
  await test.click('[data-review-detach=music]');
  const original = test.current().tracks;
  for (const edge of ['start', 'end']) {
    const button = test.host.querySelector<HTMLButtonElement>(
      '[data-audio-fades] [data-fade-edge="' + edge + '"]'
    )!;
    await act(async () => {
      button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
  }
  expect(test.current().sounds[0]).toMatchObject({ fadeIn: 0.01, fadeOut: 0.01 });
  expect(test.current().tracks).toEqual(original);
});

it('routes original fades to the audible track and respects its lock', () => {
  const sequence = sequenceFixture();
  const advanced = createQuickEditAdvancedState();
  const apply = vi.fn();
  const controls = {
    sequence,
    apply,
    focus: { trackId: 'screen' },
    resource: { session: { getSnapshot: () => ({ snapshot: { workspace: { advanced } } }) } },
  } as unknown as Parameters<typeof laneFadeItems>[0];
  const items = () => laneFadeItems(controls, 'originalAudio', advanced.audio, [], undefined);
  expect(items()).toMatchObject([{ id: 'a1', disabled: false }]);
  items()[0]!.change('fadeOut', 0.4);
  expect(apply).toHaveBeenCalledWith({
    kind: 'clip-audio',
    trackId: 'screen',
    clipId: 'a1',
    patch: { fadeOut: 0.4 },
  });
  sequence.tracks[0]!.locked = true;
  expect(items()[0]!.disabled).toBe(true);
});

function pointerEvent(
  type: string,
  options: {
    clientX: number;
    clientY?: number;
    altKey?: boolean;
    pointerId?: number;
    button?: number;
  }
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientX: options.clientX,
    clientY: options.clientY ?? 56,
    button: options.button ?? 0,
    altKey: options.altKey ?? false,
  });
  Object.defineProperty(event, 'pointerId', { value: options.pointerId ?? 1 });
  return event;
}

it('snaps detached sound move and trim across a speed change and honors Alt', async () => {
  const display = createReviewDisplayMap(8, [
    {
      id: 'speed-1',
      kind: 'speed',
      start: 0,
      end: 4,
      requestedStart: 0,
      requestedEnd: 4,
      rate: 2,
      audio: 'speed',
    },
  ]);
  const test = await fixture(true, 3, false, {
    display,
    magnetTargets: [
      { id: 'move-target', start: 2, end: 2 },
      { id: 'trim-target', start: 6, end: 6 },
    ],
  });
  await test.click('[data-review-detach="music"]');

  const plane = test.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const lane = test.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.audioLane"]')!;
  const moveTarget = test.host.querySelector<HTMLElement>(
    '[data-review-removal-key="other:move-target"]'
  )!;
  const trimTarget = test.host.querySelector<HTMLElement>(
    '[data-review-removal-key="other:trim-target"]'
  )!;
  const soundId = test.current().sounds[0]!.id;
  const block = test.host.querySelector<HTMLDivElement>(
    `[data-review-removal-key="sound:${soundId}"]`
  )!;

  expect(block).toBeTruthy();
  expect(block.dataset['reviewSnapDomain']).toBe('display');
  expect(block.dataset['reviewSnapStart']).toBe('4');
  expect(block.dataset['reviewSnapEnd']).toBe('8');

  vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 120));
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 800, 32));
  vi.spyOn(moveTarget, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 10, 2, 24));
  vi.spyOn(trimTarget, 'getBoundingClientRect').mockReturnValue(new DOMRect(600, 10, 2, 24));
  vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(400, 40, 400, 32));
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });

  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

  // Move sound from display 4 (result 2) near display 2 (result 1).
  await act(async () => {
    block.dispatchEvent(pointerEvent('pointerdown', { clientX: 450 }));
  });
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await act(async () => {
    block.dispatchEvent(pointerEvent('pointermove', { clientX: 254 }));
  });
  await act(async () => vi.advanceTimersByTime(120));

  expect(moveTarget.dataset['reviewMagnetEdge']).toBe('point');
  expect(block.style.left).toBe('25%');

  // Alt temporarily bypasses magnet and clears highlight; releasing Alt re-snaps.
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt' }));
  });
  expect(moveTarget.dataset['reviewMagnetEdge']).toBeUndefined();
  expect(block.style.left).toBe('25.5%');

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt' }));
  });
  expect(moveTarget.dataset['reviewMagnetEdge']).toBe('point');
  expect(block.style.left).toBe('25%');

  await act(async () => {
    block.dispatchEvent(pointerEvent('pointerup', { clientX: 254 }));
  });
  await act(async () => vi.advanceTimersByTime(10));
  expect(test.current().sounds[0]!.start).toBe(1);
  expect(moveTarget.dataset['reviewMagnetEdge']).toBeUndefined();
  expect(block.dataset['reviewSnapStart']).toBe('2');
  expect(block.dataset['reviewSnapEnd']).toBe('7');

  // Trim end from display 7 (result 5) near display 6 (result 4).
  const endHandle = block.querySelector<HTMLElement>('[data-edge="end"]')!;
  await act(async () => {
    endHandle.dispatchEvent(pointerEvent('pointerdown', { clientX: 700 }));
  });
  await act(async () => {
    block.dispatchEvent(pointerEvent('pointermove', { clientX: 604 }));
  });
  await act(async () => vi.advanceTimersByTime(120));
  expect(trimTarget.dataset['reviewMagnetEdge']).toBe('point');

  await act(async () => {
    block.dispatchEvent(pointerEvent('pointerup', { clientX: 604 }));
  });
  await act(async () => vi.advanceTimersByTime(10));
  expect(clipEnd(test.current().sounds[0]!)).toBe(4);
  expect(trimTarget.dataset['reviewMagnetEdge']).toBeUndefined();
});

it('allows trimming detached sounds in (min, 2 * min] while hiding split until > 2 * min', async () => {
  const test = await fixture(true, 2, false, { sourceDuration: 0.002 });
  await test.click('[data-review-detach="music"]');

  const soundId = test.current().sounds[0]!.id;
  const block = test.host.querySelector<HTMLDivElement>(
    `[data-review-removal-key="sound:${soundId}"]`
  )!;
  expect(block.querySelector('[data-edge="start"]')).toBeTruthy();
  expect(block.querySelector('[data-edge="end"]')).toBeTruthy();
  expect(
    test.host.querySelector(
      `input[aria-label="${translate('gallery.videoReview.sequenceSoundTrimStart')}"]`
    )
  ).toBeTruthy();
  expect(
    test.host.querySelector(
      `input[aria-label="${translate('gallery.videoReview.sequenceSoundTrimEnd')}"]`
    )
  ).toBeTruthy();
  expect(test.host.querySelector('[data-ui="gallery.videoReview.sequenceSoundSplit"]')).toBeNull();
  expect(
    test.host.querySelector(
      `input[aria-label="${translate('gallery.videoReview.sequenceSoundSplit')}"]`
    )
  ).toBeNull();

  await number(test, translate('gallery.videoReview.sequenceSoundTrimStart'), 2.001);
  expect(test.current().sounds[0]!.start).toBeCloseTo(2.001, 6);
  expect(clipEnd(test.current().sounds[0]!)).toBeCloseTo(2.002, 6);
  expect(block.querySelector('[data-edge="start"]')).toBeNull();
  expect(block.querySelector('[data-edge="end"]')).toBeNull();
  expect(
    test.host.querySelector(
      `input[aria-label="${translate('gallery.videoReview.sequenceSoundTrimStart')}"]`
    )
  ).toBeNull();
});

it('ignores pointer drags when the detached sound container width is zero', async () => {
  const test = await fixture();
  await test.click('[data-review-detach="music"]');

  const lane = test.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.audioLane"]')!;
  const soundId = test.current().sounds[0]!.id;
  const block = test.host.querySelector<HTMLDivElement>(
    `[data-review-removal-key="sound:${soundId}"]`
  )!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 0, 32));
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });

  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);

  await act(async () => {
    block.dispatchEvent(pointerEvent('pointerdown', { clientX: 50 }));
  });
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await act(async () => {
    block.dispatchEvent(pointerEvent('pointermove', { clientX: 120 }));
    block.dispatchEvent(pointerEvent('pointerup', { clientX: 120 }));
  });

  expect(Number.isFinite(test.current().sounds[0]!.start)).toBe(true);
  expect(test.current().sounds[0]!.start).toBe(2);
  expect(clipEnd(test.current().sounds[0]!)).toBe(6);
  expect(block.style.left).not.toContain('NaN');
});

function mockCapture(node: HTMLElement) {
  let captured: number | null = null;
  const setPointerCapture = vi.fn((id: number) => {
    captured = id;
  });
  const hasPointerCapture = vi.fn((id: number) => captured === id);
  const releasePointerCapture = vi.fn((id: number) => {
    if (captured === id) captured = null;
  });
  Object.assign(node, { setPointerCapture, hasPointerCapture, releasePointerCapture });
  return { setPointerCapture, hasPointerCapture, releasePointerCapture };
}

it.each(['accept', 'reject'])(
  'keeps the released fade handle and envelope in place until %s',
  async (decision) => {
    const test = await fixture(false);
    const gate = Promise.withResolvers<void>();
    const commit = test.session.commitSequence.bind(test.session);
    const apply = vi
      .spyOn(test.session, 'commitSequence')
      .mockImplementationOnce(async (...args) => {
        await gate.promise;
        if (decision === 'reject') throw Error('refused');
        return commit(...args);
      });
    const envelope = test.host.querySelector<HTMLDivElement>(
      '[data-ui="gallery.videoReview.sequenceClipSound"] [data-ui="gallery.videoReview.audioFadeEnvelope"]'
    )!;
    const handle = envelope.querySelector<HTMLButtonElement>('[data-envelope-edge="fadeIn"]')!;
    const capture = mockCapture(handle);
    vi.spyOn(envelope, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 224, 44));
    const point = (type: string, clientX: number) =>
      act(async () => {
        handle.dispatchEvent(pointerEvent(type, { clientX }));
      });
    const position = () => [
      handle.style.left,
      handle.getAttribute('aria-valuenow'),
      envelope.querySelector('polyline')?.getAttribute('points'),
    ];
    const saved = () => test.current().tracks[1]!.clips[0]!.audio?.fadeIn;
    const before = position();
    await point('pointerdown', 0);
    await point('pointermove', 25);
    const preview = position();
    expect(preview[1]).toBe('1');
    await point('pointerup', 25);
    try {
      expect(capture.releasePointerCapture).toHaveBeenCalledOnce();
      expect(apply).toHaveBeenCalledOnce();
      expect(saved()).toBeUndefined();
      expect(position()).toEqual(preview);
    } finally {
      await act(async () => {
        gate.resolve();
        await Promise.allSettled([apply.mock.results[0]!.value]);
      });
    }
    expect(position()).toEqual(decision === 'accept' ? preview : before);
    expect(saved()).toBe(decision === 'accept' ? 1 : undefined);
    if (decision === 'accept') {
      await act(async () => {
        await test.session.history('undo');
      });
      expect(position()).toEqual(before);
    }
  }
);

it('preserves the grab offset and exact fade on a stationary press', async () => {
  const test = await fixture(false);
  await number(test, translate('gallery.videoReview.audioFadeOut'), 0.304);
  const handle = test.host.querySelector<HTMLButtonElement>('[data-envelope-edge="fadeOut"]')!;
  mockCapture(handle);
  vi.spyOn(handle.parentElement!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 224, 44)
  );
  const apply = vi.spyOn(test.session, 'commitSequence');
  const point = (type: string, clientX: number) =>
    act(async () => {
      handle.dispatchEvent(pointerEvent(type, { clientX }));
    });
  await point('pointerdown', 213);
  await point('pointermove', 213);
  await point('pointerup', 213);
  expect(apply).not.toHaveBeenCalled();
  expect(handle.getAttribute('aria-valuenow')).toBe('0.304');
  await point('pointerdown', 213);
  await point('pointermove', 188);
  expect(handle.getAttribute('aria-valuenow')).toBe('1.3');
  await point('pointerup', 188);
  expect(test.current().tracks[1]!.clips[0]!.audio?.fadeOut).toBe(1.3);
});

it('plots the audible peak of overlapping fades and restores the curve on Escape', async () => {
  const test = await fixture(false, 3, false, { sourceDuration: 2 });
  await number(test, translate('gallery.videoReview.audioFadeIn'), 2);
  await number(test, translate('gallery.videoReview.audioFadeOut'), 2);
  const envelope = test.host.querySelector<HTMLDivElement>(
    '[data-ui="gallery.videoReview.sequenceClipSound"] [data-ui="gallery.videoReview.audioFadeEnvelope"]'
  )!;
  const curve = () => envelope.querySelector('polyline')?.getAttribute('points');
  expect(curve()).toBe('0,100 50,50 100,100');
  const fadeOut = envelope.querySelector<HTMLButtonElement>('[data-envelope-edge="fadeOut"]')!;
  mockCapture(fadeOut);
  vi.spyOn(envelope, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 224, 44));
  await act(async () => {
    fadeOut.dispatchEvent(pointerEvent('pointerdown', { clientX: 124 }));
    fadeOut.dispatchEvent(pointerEvent('pointermove', { clientX: 224 }));
  });
  expect(curve()).toBe('0,100 100,0');
  await act(async () => {
    fadeOut.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(curve()).toBe('0,100 50,50 100,100');
  expect(test.current().tracks[1]!.clips[0]!.audio).toMatchObject({ fadeIn: 2, fadeOut: 2 });
});

it('drags and cancels fade envelope handles and adjusts clip fades via keyboard and fields', async () => {
  const test = await fixture(false);
  const clip = () => test.current().tracks[1]!.clips[0]!;
  const envelope = test.host.querySelector<HTMLDivElement>(
    '[data-ui="gallery.videoReview.sequenceClipSound"] [data-ui="gallery.videoReview.audioFadeEnvelope"]'
  )!;
  const fadeIn = envelope.querySelector<HTMLButtonElement>('[data-envelope-edge="fadeIn"]')!;
  const fadeOut = envelope.querySelector<HTMLButtonElement>('[data-envelope-edge="fadeOut"]')!;
  expect(fadeIn.getAttribute('aria-label')).toContain(translate('gallery.videoReview.audioFadeIn'));
  expect(fadeOut.getAttribute('aria-label')).toContain(
    translate('gallery.videoReview.audioFadeOut')
  );
  const inCapture = mockCapture(fadeIn);
  const outCapture = mockCapture(fadeOut);

  const rectSpy = vi
    .spyOn(envelope, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 0, 44));
  await act(async () => {
    fadeIn.dispatchEvent(pointerEvent('pointerdown', { clientX: 0 }));
    fadeIn.dispatchEvent(pointerEvent('pointermove', { clientX: 25 }));
    fadeIn.dispatchEvent(pointerEvent('pointerup', { clientX: 25 }));
  });
  expect(clip().audio?.fadeIn).toBeUndefined();

  rectSpy.mockReturnValue(new DOMRect(0, 0, 224, 44));
  await act(async () => {
    fadeIn.dispatchEvent(pointerEvent('pointerdown', { clientX: 0, button: 2 }));
  });
  expect(inCapture.setPointerCapture).toHaveBeenCalledTimes(1);

  await act(async () => {
    fadeIn.dispatchEvent(pointerEvent('pointerdown', { clientX: 0 }));
  });
  await act(async () => {
    fadeIn.dispatchEvent(pointerEvent('pointermove', { clientX: 25 }));
  });
  expect(fadeIn.getAttribute('aria-valuenow')).toBe('1');
  await act(async () => {
    fadeIn.dispatchEvent(pointerEvent('pointerup', { clientX: 25 }));
  });
  expect(clip().audio?.fadeIn).toBe(1);

  // Escape during drag cancels preview and releases capture without committing.
  await act(async () => {
    fadeOut.dispatchEvent(pointerEvent('pointerdown', { clientX: 224 }));
  });
  await act(async () => {
    fadeOut.dispatchEvent(pointerEvent('pointermove', { clientX: 199 }));
  });
  expect(fadeOut.getAttribute('aria-valuenow')).toBe('1');
  await act(async () => {
    fadeOut.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(outCapture.releasePointerCapture).toHaveBeenCalled();
  expect(fadeOut.getAttribute('aria-valuenow')).toBe('0');
  expect(clip().audio?.fadeOut).toBeUndefined();

  // pointercancel and blur cancel an active drag; mismatched pointerId is ignored.
  await act(async () => {
    fadeOut.dispatchEvent(pointerEvent('pointerdown', { clientX: 224, pointerId: 1 }));
    fadeOut.dispatchEvent(pointerEvent('pointermove', { clientX: 199, pointerId: 2 }));
    fadeOut.dispatchEvent(pointerEvent('pointercancel', { clientX: 199, pointerId: 2 }));
    fadeOut.dispatchEvent(pointerEvent('pointercancel', { clientX: 199, pointerId: 1 }));
  });
  expect(clip().audio?.fadeOut).toBeUndefined();

  await act(async () => {
    fadeOut.dispatchEvent(pointerEvent('pointerdown', { clientX: 224, pointerId: 1 }));
    fadeOut.dispatchEvent(pointerEvent('pointermove', { clientX: 199, pointerId: 1 }));
    fadeOut.blur();
  });
  expect(clip().audio?.fadeOut).toBeUndefined();

  // Keyboard navigation across step, shift, page, home, end, and both fade edges.
  const key = (el: HTMLElement, k: string, shiftKey = false) =>
    act(async () => {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true }));
    });
  await key(fadeIn, 'ArrowRight');
  expect(clip().audio?.fadeIn).toBe(1.05);
  await key(fadeIn, 'ArrowLeft', true);
  expect(clip().audio?.fadeIn).toBe(0.8);
  await key(fadeIn, 'ArrowUp');
  expect(clip().audio?.fadeIn).toBe(0.85);
  await key(fadeIn, 'ArrowDown');
  expect(clip().audio?.fadeIn).toBe(0.8);
  await key(fadeIn, 'PageUp');
  expect(clip().audio?.fadeIn).toBe(1.3);
  await key(fadeIn, 'PageDown');
  expect(clip().audio?.fadeIn).toBe(0.8);
  await key(fadeIn, 'Home');
  expect(clip().audio?.fadeIn).toBeUndefined();
  await key(fadeIn, 'End');
  expect(clip().audio?.fadeIn).toBe(4);
  await key(fadeIn, 'a');
  expect(clip().audio?.fadeIn).toBe(4);

  await key(fadeOut, 'ArrowLeft');
  expect(clip().audio?.fadeOut).toBe(0.05);
  await key(fadeOut, 'ArrowRight');
  expect(clip().audio?.fadeOut).toBeUndefined();

  await number(test, translate('gallery.videoReview.audioFadeIn'), 0.4);
  await number(test, translate('gallery.videoReview.audioFadeOut'), 0.3);
  expect(clip().audio).toMatchObject({ fadeIn: 0.4, fadeOut: 0.3 });
  await number(test, translate('gallery.videoReview.audioFadeOut'), 0.304);
  expect(fadeOut.getAttribute('aria-valuetext')).toBe(
    translate('gallery.videoReview.intervalSeconds').replace('{value}', '0.304')
  );
});

it('toggles mute, restores previous volume, edits gain fades and removes an original range', async () => {
  const test = await fixture();
  await act(async () => {
    test.audio().addOriginal({ kind: 'range', start: 3, end: 5 });
  });
  const gains = () => test.current().tracks[1]!.gains;
  await number(test, translate('gallery.videoReview.volume'), 75);
  expect(gains()[0]!.volume).toBe(0.75);

  const volumeInput = test.host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('gallery.videoReview.volume')}"]`
  )!;
  const mixer = volumeInput.closest('.sniptale-disclosure-shell')!;
  const muteButton = () =>
    mixer.querySelector<HTMLButtonElement>('.sniptale-disclosure-actions button[aria-pressed]')!;
  const header = mixer.querySelector('summary')!;
  await act(async () => header.click());
  expect(mixer.querySelector('details')?.open).toBe(false);
  await act(async () => muteButton().click());
  expect(gains()[0]!.volume).toBe(0);
  expect(muteButton().getAttribute('aria-pressed')).toBe('true');

  await act(async () => muteButton().click());
  expect(gains()[0]!.volume).toBe(0.75);
  expect(muteButton().getAttribute('aria-pressed')).toBe('false');
  expect(mixer.querySelector('details')?.open).toBe(false);
  await act(async () => header.click());

  const gainTab = test.host.querySelector<HTMLButtonElement>(
    '[role="tab"][aria-controls$="-gain-fades"]'
  );
  expect(gainTab?.getAttribute('aria-label')).toBe(translate('gallery.videoReview.audioFades'));
  await act(async () => gainTab!.click());
  expect(gainTab!.getAttribute('aria-selected')).toBe('true');
  await number(test, translate('gallery.videoReview.sequenceGainIn'), 0.25);
  const gainIn = test.host.querySelector<HTMLInputElement>(
    `input[aria-label="${translate('gallery.videoReview.sequenceGainIn')}"]`
  )!;
  const fades = gainIn.closest('.sniptale-parameter-stack')!;
  const gainEnvelopeIn = fades.querySelector<HTMLButtonElement>('[data-envelope-edge="fadeIn"]')!;
  const gainEnvelopeOut = fades.querySelector<HTMLButtonElement>('[data-envelope-edge="fadeOut"]')!;
  expect(gainEnvelopeIn.getAttribute('aria-label')).toContain(gainIn.getAttribute('aria-label'));
  expect(gainEnvelopeOut.getAttribute('aria-label')).toContain(
    translate('gallery.videoReview.sequenceGainOut')
  );
  await act(async () => {
    gainEnvelopeOut.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  });
  expect(gains()[0]).toMatchObject({ fadeIn: 0.25, fadeOut: 0.05 });

  await test.click(`[aria-label="${translate('gallery.videoReview.muteAudioRange')}"]`);
  expect(gains()[0]!.volume).toBe(0);
  await test.click(`[aria-label="${translate('gallery.videoReview.removeEdit')}"]`);
  expect(gains()).toEqual([]);
});

it('trims detached sound from start via pointer and keyboard, cancels drag and switches sounds', async () => {
  const test = await fixture(true, 3, false, {
    display: createReviewDisplayMap(12, []),
    magnetTargets: [{ id: 'start-target', start: 3, end: 3 }],
  });
  await test.click('[data-review-detach="music"]');

  const plane = test.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
  const lane = test.host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.audioLane"]')!;
  const startTarget = test.host.querySelector<HTMLElement>(
    '[data-review-removal-key="other:start-target"]'
  )!;
  const soundId = test.current().sounds[0]!.id;
  const block = test.host.querySelector<HTMLDivElement>(
    `[data-review-removal-key="sound:${soundId}"]`
  )!;
  const startHandle = () => block.querySelector<HTMLButtonElement>('[data-edge="start"]')!;
  const endHandle = () => block.querySelector<HTMLButtonElement>('[data-edge="end"]')!;

  vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 120));
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 1200, 32));
  vi.spyOn(startTarget, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 10, 2, 24));
  vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 40, 400, 32));
  mockCapture(block);

  // Non-primary button is ignored.
  await act(async () => {
    startHandle().dispatchEvent(pointerEvent('pointerdown', { clientX: 200, button: 2 }));
  });
  expect(block.dataset['dragEdge']).toBeUndefined();

  // Alt bypasses nearby targets and uses the final clientX on release.
  await act(async () => {
    startHandle().dispatchEvent(pointerEvent('pointerdown', { clientX: 200 }));
  });
  await act(async () => {
    block.dispatchEvent(pointerEvent('pointermove', { clientX: 302 }));
  });
  await act(async () => {
    block.dispatchEvent(pointerEvent('pointerup', { clientX: 300, altKey: true }));
  });
  expect(test.current().sounds[0]!.start).toBe(3);

  // Pointer cancel discards pending trim.
  await act(async () => {
    endHandle().dispatchEvent(pointerEvent('pointerdown', { clientX: 600 }));
  });
  await act(async () => {
    block.dispatchEvent(pointerEvent('pointermove', { clientX: 500 }));
  });
  await act(async () => {
    block.dispatchEvent(pointerEvent('pointercancel', { clientX: 500 }));
  });
  expect(clipEnd(test.current().sounds[0]!)).toBe(6);

  // Keyboard trim on start and end handles, ignoring non-arrow keys.
  await act(async () => startHandle().click());
  await act(async () => {
    startHandle().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    startHandle().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true })
    );
  });
  await act(async () => {
    endHandle().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  });
  expect(test.current().sounds[0]!.start).toBeCloseTo(3.1, 6);
  expect(clipEnd(test.current().sounds[0]!)).toBeCloseTo(5.99, 6);

  await number(test, translate('gallery.videoReview.sequenceSoundSplit'), 4.25);
  // Inspector fade envelope and numeric fade field update detached sound fades.
  const inspectorFadeIn = test.host.querySelector<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.independentSound"] [data-envelope-edge="fadeIn"]'
  )!;
  await act(async () => {
    inspectorFadeIn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  });
  await number(test, translate('gallery.videoReview.audioFadeOut'), 0.2);
  expect(test.current().sounds[0]).toMatchObject({ fadeIn: 0.05, fadeOut: 0.2 });

  expect(
    test.host.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('gallery.videoReview.sequenceSoundSplit')}"]`
    )?.value
  ).toBe('4.25');
  // Split and switch active detached sound via the inspector SelectField.
  await test.click('[data-ui="gallery.videoReview.sequenceSoundSplit"]');
  expect(test.current().sounds).toHaveLength(2);
  const secondId = test.current().sounds[1]!.id;
  const musicLabel = translate('gallery.videoReview.audioMusic');
  await test.click(
    `[data-ui="gallery.videoReview.independentSound"] button[aria-label="${musicLabel}"]`
  );
  const options = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="option"]'));
  expect(options).toHaveLength(2);
  await act(async () => options[1]!.click());
  expect(
    test.host.querySelector(`[data-review-sound="${secondId}"]`)?.getAttribute('aria-pressed')
  ).toBe('true');
});

it('selects fades by playback time and edits them in file seconds at 2× tempo', async () => {
  const test = await fixture(false, 3);
  const audio = createQuickEditAdvancedState().audio;
  const first = { ...importedAudioClip('first', 4, 0, 10), tempo: 2 };
  const second = importedAudioClip('second', 2, 2, 10);
  audio.voiceover = [first, second];
  audio.voiceoverSegments = buildReviewTimeMap(10, []);
  const patch = vi.fn();
  const items = laneFadeItems(test.controls(), 'voiceover', audio, [], patch);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <SequenceControlsContext value={test.controls()}>
          <LaneFadeFields items={items} disabled={false} />
        </SequenceControlsContext>
      )
    );
    const trigger = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('videoEditor.sidebar.audioClipLabel')}"]`
    )!;
    expect(trigger.textContent).toContain('2.0–4.0');
    await act(async () => trigger.click());
    const option = document.querySelector<HTMLButtonElement>('[role="option"]')!;
    expect(option.textContent).toContain('0.0–2.0');
    await act(async () => option.click());
    const fade = host.querySelector<HTMLButtonElement>('[data-envelope-edge="fadeIn"]')!;
    expect(fade.getAttribute('aria-valuemax')).toBe('4');
    await act(async () => {
      fade.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(patch).toHaveBeenCalledOnce();
    expect(patch).toHaveBeenCalledWith('voiceover', first.id, { fadeIn: 4 });
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('shows no-audio notice and routes lane fade controls across takes and detached sounds', async () => {
  const test = await fixture(true, 3, false, { clipHasAudio: false });
  expect(test.host.textContent).toContain(translate('gallery.videoReview.sequenceNoAudio'));

  const sequence = sequenceFixture();
  const advanced = createQuickEditAdvancedState();
  const take = importedAudioClip('asset-take', 2, 1, 10);
  advanced.audio.music = [take];
  const apply = vi.fn();
  const patchClip = vi.fn();
  const controls = {
    sequence,
    apply,
    blocked: false,
    time: 4,
    focus: { trackId: 'screen', clipId: undefined },
    resource: { session: { getSnapshot: () => ({ snapshot: { workspace: { advanced } } }) } },
  } as unknown as Parameters<typeof laneFadeItems>[0];
  const sound = {
    id: 'snd-1',
    lane: 'music' as const,
    sourceId: 'A',
    start: 3,
    sourceStart: 0,
    sourceEnd: 3,
    rate: 1,
    holds: [],
    offset: 0,
    audio: { volume: 1, muted: false },
    gains: [],
    fadeIn: 0.1,
    fadeOut: 0.2,
  };

  expect(laneFadeItems(controls, 'text', advanced.audio, [sound], patchClip)).toEqual([]);
  const items = laneFadeItems(controls, 'music', advanced.audio, [sound], patchClip);
  expect(items.map((entry) => entry.id)).toEqual([`take:${take.id}`, 'sound:snd-1']);

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<LaneFadeFields items={items} disabled={false} />));
    const trigger = host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('videoEditor.sidebar.audioClipLabel')}"]`
    )!;
    await act(async () => trigger.click());
    const options = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[role="option"]')
    );
    await act(async () => options[1]!.click());

    const fadeIn = host.querySelector<HTMLButtonElement>('[data-envelope-edge="fadeIn"]')!;
    await act(async () => {
      fadeIn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    expect(apply).toHaveBeenCalledWith({
      kind: 'sound',
      soundId: 'snd-1',
      edit: { kind: 'fade', edge: 'fadeIn', seconds: 0.15 },
    });

    items[0]!.change('fadeOut', 0.3);
    expect(patchClip).toHaveBeenCalledWith('music', take.id, { fadeOut: 0.3 });
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
