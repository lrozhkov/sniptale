// @vitest-environment jsdom
import { act, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { reviewTrackEnabled } from '../../features/video/review/advanced/track-controls';
import { reviewAdvancedContentBaseline } from '../../features/video/review/document';
import { createSequenceAudioPlan } from '../../features/video/review/montage/audio';
import { sequenceDuration } from '../../features/video/review/montage/clock';
import { editSequence } from '../../features/video/review/montage/commands';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { createVideoReviewSession } from '../../workflows/video-review/session';
import { createReviewCommandFixture } from './editor-fixture.test-support';
import { SequenceControlsContext, useReviewSequenceControls } from './sequence-controls';
import {
  laneFadeItems,
  SequenceClipSound,
  SequenceSoundBlock,
  SequenceSoundInspector,
  SequenceSoundSelection,
} from './sequence-audio';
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

async function fixture(silent = true, time = 3, mute = false) {
  const a = sequenceFixture();
  const b = { ...a.sources[0]!, id: 'B', mediaId: 'media-B', assetId: 'bytes-B', duration: 4 };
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
  let choose!: (trackId: string) => void;

  function Probe() {
    const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
    const sequence = state.document.sequence!;
    const duration = sequenceDuration(sequence);
    const controls = useReviewSequenceControls({
      resource: { session },
      commands,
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
            {sequence.sounds.map((sound) => (
              <SequenceSoundBlock key={sound.id} sound={sound} row={0} muted={false} />
            ))}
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
  await act(async () => root.render(<Probe />));
  return {
    session,
    host,
    current,
    failed,
    toggle,
    setAudio,
    select,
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
  expect(test.audio().originalFeedback).toBe('overlap');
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
  await test.click('[role=radio][aria-label="' + translate('shared.ui.stateChoice.off') + '"]');
  expect(clip().audio?.muted).toBe(true);
  expect(test.current().tracks[0]).toEqual(original);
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
  await test.click('[role=radio][aria-label="' + translate('shared.ui.stateChoice.off') + '"]');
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
  expect(test.current().tracks[1]!.clips[0]).toEqual(clip);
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
  await test.click('[aria-label="' + translate('gallery.videoReview.sequenceGainReset') + '"]');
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
