// @vitest-environment jsdom
import { ReviewTimelineResizeGuide } from './timeline-resize-guide';
import { ReviewTimelineMagnets } from './timeline-magnets';
import { act, Suspense, startTransition, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import { ReviewAudioTrack } from './audio-track';
import {
  clearInternalDrag,
  getInternalDrag,
  startInternalDrag,
  subscribeTimelineDrop,
  type TimelineDropRequest,
} from './batch-import';
import { useReviewAudio } from './use-review-audio';
import { reviewAudioSnapTimes } from './timeline-binding';
import { inspectVideoWorkspace } from '../persistence/review-workspaces/parser';
import {
  createQuickEditAdvancedContent,
  createQuickEditAdvancedState,
} from '../../features/video/review/advanced/defaults';
import { loadQuickEditAdvancedContentState } from '../../features/video/review/advanced/validation';
import { parseReviewAudioClip } from '../../features/video/review/audio-clip-validation';
import {
  CANONICAL_REVIEW_EDIT_FLAGS,
  replayReviewHistory,
} from '../../features/video/review/document';
import { createTrackProjection } from './track-projection';
import * as trackProjection from './track-projection';
import * as timelineHints from './timeline-hints';
import * as voiceoverTiming from '../../features/video/review/voiceover-timing';
import {
  anchorReviewVoiceover,
  projectReviewVoiceover,
} from '../../features/video/review/voiceover-edits';
import { parseVoiceoverAnchors } from '../../features/video/review/voiceover-validation';
import { trimQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';
import type {
  QuickEditAudioClip,
  QuickEditAudioState,
  QuickEditOriginalAudio,
} from '../../features/video/review/advanced/types';
import type { ReviewEdit, ReviewOperation, ReviewSource } from '../../features/video/review/types';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

let root: Root;
let host: HTMLDivElement;
let now = 1000;

const onMoveClip = vi.fn((_lane: 'voiceover' | 'music', _id: string, _start: number) => undefined);
const onTrimClip = vi.fn(
  (_lane: 'voiceover' | 'music', _id: string, _edge: string, _time: number) => undefined
);
const onOriginal = vi.fn((_patch: Partial<QuickEditOriginalAudio>) => undefined);
const onImportFile = vi.fn(
  (_file: File, _lane: 'voiceover' | 'music', _timelineTime?: number) => undefined
);
const onSelect = vi.fn((_id: string | null) => undefined);

const clip = (id: string, timelineStart: number, duration: number): QuickEditAudioClip => ({
  ...createQuickEditAudioClip({ id, assetId: 'asset:1', timelineStart, duration, endMax: 10 }),
});

beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  for (const mock of [onMoveClip, onTrimClip, onOriginal, onImportFile, onSelect]) mock.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const renderTrack = (
  audio?: {
    voiceoverSegments?: ReturnType<typeof buildReviewTimeMap>;
    original: QuickEditOriginalAudio;
    voiceover: QuickEditAudioClip[];
    music: QuickEditAudioClip[];
  },
  busy = false,
  snapTimes: readonly number[] = [],
  hasOriginalAudio = true,
  assets?: Parameters<typeof ReviewAudioTrack>[0]['assets'],
  projection?: Parameters<typeof ReviewAudioTrack>[0]['projection'],
  waveforms?: Parameters<typeof ReviewAudioTrack>[0]['waveforms'],
  beforeAction?: Parameters<typeof ReviewAudioTrack>[0]['beforeAction'],
  outputVisibility?: Pick<
    Parameters<typeof ReviewAudioTrack>[0],
    'voiceoverOutputVisible' | 'musicOutputVisible'
  >
) => {
  act(() => {
    root.render(
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
      >
        <ReviewAudioTrack
          beforeAction={beforeAction}
          projection={projection}
          waveforms={waveforms}
          assets={assets}
          hasOriginalAudio={hasOriginalAudio}
          audio={audio ?? { original: { muted: false, volume: 1 }, voiceover: [], music: [] }}
          voiceoverOutputVisible={outputVisibility?.voiceoverOutputVisible}
          musicOutputVisible={outputVisibility?.musicOutputVisible}
          snapTimes={snapTimes}
          duration={10}
          selectedId={null}
          busy={busy}
          onSelect={onSelect}
          onMoveClip={onMoveClip}
          onTrimClip={onTrimClip}
          onOriginal={onOriginal}
          onImportFile={onImportFile}
        />
      </ReviewTimelineResizeGuide>
    );
  });
  for (const block of host.querySelectorAll('[data-audio-id]'))
    Object.assign(block, { hasPointerCapture: () => false, releasePointerCapture: vi.fn() });
  return [...host.querySelectorAll('[data-ui="gallery.videoReview.audioLane"]')];
};

it('shows the three semantic lanes and toggles the original mute', async () => {
  const lanes = renderTrack();
  expect(lanes).toHaveLength(3);
  expect(lanes[0]!.closest('.grid')?.textContent).toContain('gallery.videoReview.audioOriginal');
  expect(lanes[1]!.closest('.grid')?.textContent).toContain('gallery.videoReview.audioVoiceover');
  expect(lanes[2]!.closest('.grid')?.textContent).toContain('gallery.videoReview.musicTrackName');
  const mute = lanes[0]!
    .closest('.grid')!
    .querySelector<HTMLButtonElement>('[aria-label="gallery.videoReview.muteSourceAudio"]')!;
  expect(mute.getAttribute('aria-pressed')).toBe('true');
  await act(async () => mute.click());
  expect(onOriginal).toHaveBeenCalledWith({ muted: true });
});

it('stacks overlapping voiceovers without moving neighbors and retains rows during a drag', async () => {
  const lanes = renderTrack({
    original: { muted: false, volume: 1 },
    voiceover: [clip('first', 1, 3), clip('second', 2, 3), clip('third', 2, 1), clip('next', 5, 2)],
    music: [],
  });
  const lane = lanes[1]!;
  const blocks = [...lane.querySelectorAll<HTMLDivElement>('[role="button"]')];
  expect(blocks.map((block) => block.style.top)).toEqual(['2px', '38px', '74px', '2px']);
  expect((lane as HTMLElement).style.height).toBe('108px');
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 104));
  const moving = blocks[1]!;
  Object.assign(moving, { setPointerCapture: vi.fn() });
  await act(async () =>
    moving.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200 }))
  );
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await act(async () =>
    moving.dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 300, altKey: true })
    )
  );
  expect(moving.style.top).toBe('38px');
  expect(blocks[0]!.style.left).toBe('10%');
  await act(async () =>
    moving.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 300, altKey: true }))
  );
  expect(onMoveClip).toHaveBeenCalledWith('voiceover', 'second', 3);
  expect(onMoveClip).toHaveBeenCalledOnce();
});

it('paints and moves a source-anchored audio clip on the independent Freeze clock', async () => {
  const hold = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 3.98,
    frameDuration: 0.04,
    shiftAudio: false,
  };
  const projection = createTrackProjection(10, [hold]);
  const lanes = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [anchorReviewVoiceover(clip('independent', 7, 1), buildReviewTimeMap(10, []))],
      voiceoverSegments: buildReviewTimeMap(10, [hold]),
      music: [],
    },
    false,
    [],
    true,
    undefined,
    projection
  );
  const lane = lanes[1]!;
  const block = lane.querySelector<HTMLElement>('[data-audio-id="independent"]')!;
  expect(parseFloat(block.style.left)).toBeCloseTo((7 / 12) * 100);
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 40));
  Object.assign(block, { setPointerCapture: vi.fn() });
  for (const [type, clientX] of [
    ['pointerdown', 700],
    ['pointermove', 800],
    ['pointerup', 800],
  ] as const) {
    if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    await act(async () =>
      block.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, altKey: true }))
    );
  }
  expect(onMoveClip).toHaveBeenCalledExactlyOnceWith('voiceover', 'independent', 8);
  for (const [edge, from, to] of [
    ['start', 700, 725],
    ['end', 800, 775],
  ] as const) {
    const grip = block.querySelector(`[data-audio-edge="${edge}"]`)!;
    await act(async () =>
      grip.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, clientX: from, altKey: true })
      )
    );
    for (const type of ['pointermove', 'pointerup'])
      await act(async () =>
        block.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: to, altKey: true }))
      );
  }
  expect(onTrimClip.mock.calls).toEqual([
    ['voiceover', 'independent', 'start', 7.25, undefined],
    ['voiceover', 'independent', 'end', 7.75, undefined],
  ]);
});

it('selects a stacked voiceover from the keyboard without moving or trimming it', async () => {
  const lanes = renderTrack({
    original: { muted: false, volume: 1 },
    voiceover: [clip('a', 1, 3), clip('b', 2, 2)],
    music: [],
  });
  const block = lanes[1]!.querySelectorAll<HTMLElement>('[role="button"]')[1]!;
  await act(async () =>
    block.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  );
  expect(onSelect).toHaveBeenCalledWith('b');
  expect(onMoveClip).not.toHaveBeenCalled();
  expect(onTrimClip).not.toHaveBeenCalled();
});

it('retains one music gesture owner when the visible pieces disappear during movement', async () => {
  const projection = createTrackProjection(10, [
    { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
  ]);
  const lanes = renderTrack(
    { original: { muted: false, volume: 1 }, voiceover: [], music: [clip('music', 1, 3)] },
    false,
    [],
    true,
    undefined,
    projection
  );
  const lane = lanes[2]!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  const block = lane.querySelector<HTMLDivElement>('[role="button"]')!;
  Object.assign(block, { setPointerCapture: vi.fn() });
  await act(async () =>
    block
      .querySelectorAll('[data-music-offset]')[1]!
      .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 500 }))
  );
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await act(async () =>
    block.dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 700, altKey: true })
    )
  );
  expect(lane.querySelector('[role="button"]')).toBe(block);
  expect(block.querySelectorAll('[data-music-offset]')).toHaveLength(1);
  await act(async () =>
    block.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 700, altKey: true }))
  );
  expect(onMoveClip).toHaveBeenCalledWith('music', 'music', 3);
});

it('splits the displayed music at cuts while keeping continuous sample offsets', () => {
  const projection = createTrackProjection(10, [
    { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
  ]);
  const lanes = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [],
      music: [clip('music', 1, 4)],
    },
    false,
    [],
    true,
    undefined,
    projection
  );
  const blocks = [...lanes[2]!.querySelectorAll<HTMLDivElement>('[data-music-offset]')];
  expect(lanes[2]!.querySelectorAll('[role="button"]')).toHaveLength(1);
  expect(blocks).toHaveLength(2);
  expect(Number.parseFloat(blocks[0]!.style.left)).toBeCloseTo(0);
  expect(Number.parseFloat(blocks[0]!.style.width)).toBeCloseTo(100 / 6);
  expect(Number.parseFloat(blocks[1]!.style.left)).toBeCloseTo(50);
  expect(Number.parseFloat(blocks[1]!.style.width)).toBeCloseTo(50);
  expect(blocks.map((block) => block.dataset['musicOffset'])).toEqual(['0', '1']);
  expect(blocks[0]!.querySelector('[data-audio-edge="end"]')).toBeNull();
  expect(blocks[1]!.querySelector('[data-audio-edge="start"]')).toBeNull();
});

function dispatchDrag(
  lane: Element,
  type: 'dragenter' | 'dragleave' | 'dragover' | 'drop',
  files: File[],
  clientX = 0
) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX });
  Object.defineProperty(event, 'dataTransfer', {
    value: { files, types: files.length ? ['Files'] : [] },
  });
  lane.dispatchEvent(event);
}

it('imports a dropped audio file at the drop point on the music lane', async () => {
  const lanes = renderTrack();
  const music = lanes[2]!;
  vi.spyOn(music, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  const file = new File([new Uint8Array(2)], 'song.mp3', { type: 'audio/mpeg' });
  await act(async () => dispatchDrag(music, 'dragenter', [file], 0));
  expect(music.getAttribute('data-drop-active')).toBe('true');
  await act(async () => dispatchDrag(music, 'drop', [file], 250));
  expect(onImportFile).toHaveBeenCalledOnce();
  expect(onImportFile.mock.calls[0]![0]).toBe(file);
  expect(onImportFile.mock.calls[0]![1]).toBe('music');
  expect(onImportFile.mock.calls[0]![2]).toBeCloseTo(2.5, 5);
  expect(music.getAttribute('data-drop-active')).toBeNull();
});

it('consumes an inspector drop once and falls back to one audio file without a batch listener', async () => {
  const music = renderTrack()[2]!;
  vi.spyOn(music, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  const audio = new File(['a'], 'bed.wav', { type: 'audio/wav' });
  const image = new File(['i'], 'still.png', { type: 'image/png' });
  const item = {
    kind: 'library' as const,
    mediaId: 'project-asset:bed',
    mediaKind: 'audio' as const,
    filename: audio.name,
    duration: 2,
  };
  const received = vi.fn();
  const unsubscribe = subscribeTimelineDrop(received);
  try {
    startInternalDrag({ kind: 'inspector-media', items: [item], label: item.filename });
    await act(async () => dispatchDrag(music, 'dragover', [], 250));
    expect(music.querySelector('[data-review-batch-footprint]')).toBeTruthy();
    await act(async () => dispatchDrag(music, 'drop', [audio], 250));
    expect(getInternalDrag()).toBeNull();
    expect(received).toHaveBeenCalledExactlyOnceWith({
      kind: 'inspector',
      audioLane: 'music',
      items: [item],
      time: 2.5,
    });
    expect(onImportFile).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
    clearInternalDrag();
  }
  await act(async () => dispatchDrag(music, 'drop', [image, audio], 500));
  expect(onImportFile).toHaveBeenCalledExactlyOnceWith(audio, 'music', 5);
});

it('drops both audio lanes at the exact Result point inside an independently playing Freeze', async () => {
  const projection = createTrackProjection(10, [
    {
      id: 'hold',
      kind: 'freeze',
      start: 4,
      end: 4,
      requestedStart: 4,
      requestedEnd: 4,
      duration: 2,
      frameTime: 3.98,
      frameDuration: 0.04,
      shiftAudio: false,
    },
  ]);
  const lanes = renderTrack(undefined, false, [], true, undefined, projection);
  const file = new File([new Uint8Array(2)], 'clip.wav', { type: 'audio/wav' });
  for (const lane of lanes.slice(1)) {
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 32));
    await act(async () => dispatchDrag(lane, 'drop', [file], 450));
  }
  expect(onImportFile.mock.calls).toEqual([
    [file, 'voiceover', 4.5],
    [file, 'music', 4.5],
  ]);
});

it('clears the drop affordance on leave and ignores drops without files', async () => {
  const lanes = renderTrack();
  const music = lanes[2]!;
  const voiceover = lanes[1]!;
  const file = new File([new Uint8Array(2)], 'song.mp3', { type: 'audio/mpeg' });
  await act(async () => dispatchDrag(music, 'dragenter', [file]));
  expect(music.getAttribute('data-drop-active')).toBe('true');
  await act(async () => dispatchDrag(music, 'dragleave', [file]));
  expect(music.getAttribute('data-drop-active')).toBeNull();
  await act(async () => dispatchDrag(music, 'drop', [], 400));
  expect(onImportFile).not.toHaveBeenCalled();
  await act(async () => dispatchDrag(voiceover, 'drop', [file], 400));
  expect(onImportFile).toHaveBeenCalledOnce();
  expect(onImportFile.mock.calls[0]![1]).toBe('voiceover');
});

it('rejects file drops while the editor is busy', async () => {
  const lanes = renderTrack(undefined, true);
  const music = lanes[2]!;
  const file = new File([new Uint8Array(2)], 'song.mp3', { type: 'audio/mpeg' });
  await act(async () => dispatchDrag(music, 'dragenter', [file]));
  expect(music.getAttribute('data-drop-active')).toBeNull();
  await act(async () => dispatchDrag(music, 'drop', [file], 250));
  expect(onImportFile).not.toHaveBeenCalled();
});

it('drags clip blocks with move and trim edges and commits clamped values', async () => {
  const clipA = clip('a1', 2, 2);
  const lanes = renderTrack({
    original: { muted: false, volume: 1 },
    voiceover: [clipA],
    music: [],
  });
  const lane = lanes[1]!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  const block = lane.querySelector<HTMLDivElement>('[role="button"]')!;
  Object.assign(block, { setPointerCapture: vi.fn() });
  expect(block.style.left).toBe('20%');
  expect(Number.parseFloat(block.style.width)).toBeCloseTo(20);
  const send = (kind: string, x: number) =>
    act(async () =>
      block.dispatchEvent(
        new MouseEvent(kind, { bubbles: true, clientX: x, clientY: 0, button: 0 })
      )
    );
  await send('pointerdown', 0);
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await send('pointermove', 100);
  await send('pointerup', 100);
  expect(onSelect).not.toHaveBeenCalled();
  expect(onMoveClip).toHaveBeenCalledWith('voiceover', 'a1', 3);
  await send('pointerdown', 0);
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await send('pointermove', -300);
  await send('pointerup', -300);
  expect(onMoveClip).toHaveBeenCalledWith('voiceover', 'a1', 0);
});

it('trims the right edge through its drag handle', async () => {
  const lanes = renderTrack({
    original: { muted: false, volume: 1 },
    voiceover: [clip('a1', 2, 4)],
    music: [],
  });
  const lane = lanes[1]!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 8));
  const edge = lane.querySelector<HTMLSpanElement>('[data-audio-edge="end"]')!;
  const block = lane.querySelector<HTMLDivElement>('[role="button"]')!;
  Object.assign(block, { setPointerCapture: vi.fn() });
  const send = (kind: string, target: Element, x: number) =>
    act(async () =>
      target.dispatchEvent(
        new MouseEvent(kind, { bubbles: true, clientX: x, clientY: 0, button: 0 })
      )
    );
  await send('pointerdown', edge, 0);
  await send('pointermove', edge, 100);
  expect(host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe('calc(60% - 0.5px)');
  await send('pointerup', block, 100);
  expect(host.querySelector('[data-resizing]')).toBeNull();
  expect(onTrimClip).toHaveBeenCalledWith('voiceover', 'a1', 'end', 6, undefined);
});

it('keeps the preview duration while moving near the timeline end (A3)', async () => {
  const lanes = renderTrack({
    original: { muted: false, volume: 1 },
    voiceover: [clip('a1', 0, 2)],
    music: [],
  });
  const lane = lanes[1]!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  const block = lane.querySelector<HTMLDivElement>('[role="button"]')!;
  Object.assign(block, { setPointerCapture: vi.fn() });
  const send = (kind: string, x: number) =>
    act(async () =>
      block.dispatchEvent(
        new MouseEvent(kind, { bubbles: true, clientX: x, clientY: 0, button: 0 })
      )
    );
  await send('pointerdown', 0);
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await send('pointermove', 1950);
  expect(Number.parseFloat(block.style.width)).toBeCloseTo(20);
  expect(block.style.left).toBe('80%');
  await send('pointerup', 1950);
  expect(onMoveClip).toHaveBeenCalledWith('voiceover', 'a1', 8);
});

it('keeps music playback duration while its source-axis width changes at a speed segment', async () => {
  const speed = {
    id: 'speed',
    kind: 'speed' as const,
    start: 2,
    end: 6,
    requestedStart: 2,
    requestedEnd: 6,
    rate: 2 as const,
    audio: 'speed' as const,
  };
  const projection = createTrackProjection(10, [speed]);
  const audio = {
    original: { muted: false, volume: 1 },
    voiceover: [],
    music: [clip('music', 0, 2)],
  };
  const lanes = renderTrack(audio, false, [], true, undefined, projection);
  const lane = lanes[2]!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  const block = lane.querySelector<HTMLElement>('[role="button"]')!;
  Object.assign(block, { setPointerCapture: vi.fn() });
  expect(Number.parseFloat(block.style.width)).toBeCloseTo(20);
  const send = (kind: string, x: number) =>
    act(async () =>
      block.dispatchEvent(
        new MouseEvent(kind, { bubbles: true, clientX: x, button: 0, altKey: true })
      )
    );
  await send('pointerdown', 0);
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await send('pointermove', 300);
  expect(Number.parseFloat(block.style.left)).toBeCloseTo(30);
  expect(Number.parseFloat(block.style.width)).toBeCloseTo(35);
  await send('pointerup', 300);
  expect(onMoveClip).toHaveBeenCalledWith('music', 'music', 2.5);
  renderTrack({ ...audio, music: [clip('music', 2.5, 2)] }, false, [], true, undefined, projection);
  expect(
    Number.parseFloat(lane.querySelector<HTMLElement>('[role="button"]')!.style.width)
  ).toBeCloseTo(35);
});

it('discards a drag preview on pointer cancellation without committing it', async () => {
  const lanes = renderTrack({
    original: { muted: false, volume: 1 },
    voiceover: [clip('a1', 2, 2)],
    music: [],
  });
  const lane = lanes[1]!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  const block = lane.querySelector<HTMLDivElement>('[role="button"]')!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => false),
  });
  const send = (kind: string, x: number) =>
    act(async () =>
      block.dispatchEvent(new MouseEvent(kind, { bubbles: true, clientX: x, button: 0 }))
    );
  await send('pointerdown', 0);
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await send('pointermove', 100);
  expect(block.style.left).toBe('30%');
  await send('pointercancel', 100);
  expect(block.style.left).toBe('20%');
  expect(onMoveClip).not.toHaveBeenCalled();
  expect(onTrimClip).not.toHaveBeenCalled();
});

it('snaps audio placement to projected edit edges and allows Alt to bypass', async () => {
  const lanes = renderTrack(
    { original: { muted: false, volume: 1 }, voiceover: [clip('a1', 2, 2)], music: [] },
    false,
    [3]
  );
  const lane = lanes[1]!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  const block = lane.querySelector<HTMLDivElement>('[role="button"]')!;
  Object.assign(block, { setPointerCapture: vi.fn() });
  const send = (kind: string, x: number, altKey = false) =>
    act(async () => {
      block.dispatchEvent(new MouseEvent(kind, { bubbles: true, clientX: x, button: 0, altKey }));
    });
  await send('pointerdown', 0);
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await send('pointermove', 95);
  expect(Number.parseFloat(block.style.width)).toBeCloseTo(20);
  await send('pointerup', 95);
  expect(onMoveClip).toHaveBeenLastCalledWith('voiceover', 'a1', 3);
  await send('pointerdown', 0);
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await send('pointermove', 95, true);
  expect(Number.parseFloat(block.style.width)).toBeCloseTo(20);
  await send('pointerup', 95, true);
  expect(onMoveClip).toHaveBeenLastCalledWith('voiceover', 'a1', 2.95);
});

it('omits original audio controls when the indexed source has no audio stream', () => {
  expect(renderTrack(undefined, false, [], false)).toHaveLength(2);
  expect(host.textContent).not.toContain('gallery.videoReview.audioOriginal');
});

it('shows filenames and visible handles, and clamps the preview to the original audio duration', async () => {
  const lanes = renderTrack(
    { original: { muted: false, volume: 1 }, voiceover: [clip('a1', 2, 2)], music: [] },
    false,
    [],
    true,
    new Map([['asset:1', { filename: 'voice.wav', duration: 3 }]])
  );
  const lane = lanes[1]!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 48));
  const block = lane.querySelector<HTMLDivElement>('[role="button"]')!;
  expect(block.title).toBe('voice.wav');
  expect(block.textContent?.trim()).toBe('voice');
  expect(block.querySelectorAll('[data-audio-edge].review-timeline-resize-handle')).toHaveLength(2);
  Object.assign(block, { setPointerCapture: vi.fn() });
  const edge = block.querySelector('[data-audio-edge="end"]')!;
  await act(async () =>
    edge.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 400 }))
  );
  await act(async () =>
    block.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 900 }))
  );
  expect(block.style.width).toBe('30%');
  await act(async () =>
    block.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 900 }))
  );
  expect(onTrimClip).toHaveBeenCalledWith('voiceover', 'a1', 'end', 5, 3);
});

it('marks removed source spans consistently across original, voiceover and music lanes', () => {
  const lanes = renderTrack(
    undefined,
    false,
    [],
    true,
    undefined,
    createTrackProjection(10, [
      { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    ])
  );
  for (const lane of lanes) {
    const mask = lane.querySelector<HTMLElement>('[aria-hidden="true"].opacity-80');
    expect(mask).not.toBeNull();
    expect(mask!.style.left).toBe('20%');
    expect(mask!.style.width).toBe('20%');
  }
});

it('shows an anchored recording until playback ends and snaps its audible end while moving', async () => {
  const recording = anchorReviewVoiceover(clip('a1', 2, 2), buildReviewTimeMap(10, []));
  const edits = [
    {
      id: 'speed',
      kind: 'speed' as const,
      start: 2,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
      rate: 2 as const,
      audio: 'speed' as const,
    },
  ];
  const lanes = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [recording],
      music: [],
      voiceoverSegments: buildReviewTimeMap(10, edits),
    },
    false,
    [createTrackProjection(10, edits).output(6.375)],
    true,
    undefined,
    createTrackProjection(10, edits)
  );
  const block = lanes[1]!.querySelector<HTMLElement>('[role="button"]')!;
  expect(block.style.left).toBe('20%');
  expect(parseFloat(block.style.width)).toBeCloseTo(40);
  vi.spyOn(lanes[1]!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  Object.assign(block, { setPointerCapture: vi.fn() });
  await act(async () =>
    block.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200 }))
  );
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await act(async () =>
    block.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 280 }))
  );
  expect(parseFloat(block.style.left)).toBeCloseTo(27.5);
  expect(parseFloat(block.style.width)).toBeCloseTo(36.25);
  expect(recording.duration).toBe(2);
  await act(async () =>
    block.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 280 }))
  );
  expect(onMoveClip).toHaveBeenCalledWith('voiceover', 'a1', 2.75);
});

it('displays the native-tempo source footprint under Speed', () => {
  const recording = anchorReviewVoiceover(clip('a1', 2, 2), buildReviewTimeMap(10, []));
  const edits = [
    {
      id: 'speed',
      kind: 'speed' as const,
      start: 2,
      end: 6,
      requestedStart: 2,
      requestedEnd: 6,
      rate: 2 as const,
      audio: 'speed' as const,
    },
  ];
  const lanes = renderTrack(
    {
      original: { muted: false, volume: 1 },
      music: [],
      voiceover: [recording],
      voiceoverSegments: buildReviewTimeMap(10, edits),
    },
    false,
    [],
    true,
    undefined,
    createTrackProjection(10, edits)
  );
  const block = lanes[1]!.querySelector<HTMLElement>('[role="button"]')!;
  expect(block.style.left).toBe('20%');
  expect(parseFloat(block.style.width)).toBeCloseTo(40);
});

it('moves anchored waveform samples with the clip before release and restores on Escape', async () => {
  const map = buildReviewTimeMap(10, []);
  const recording = anchorReviewVoiceover(clip('a1', 2, 2), map);
  const lanes = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [recording],
      music: [],
      voiceoverSegments: map,
    },
    false,
    [],
    true,
    undefined,
    createTrackProjection(10, []),
    new Map([
      [
        'asset:1',
        {
          duration: 4,
          peaks: [0.1, 0.9, 0.2, 0.8, 0.3, 0.7, 0.4, 0.6],
        },
      ],
    ])
  );
  const lane = lanes[1]!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  const block = lane.querySelector<HTMLElement>('[role="button"]')!;
  Object.assign(block, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
  const peaks = () => block.querySelector('path')!.getAttribute('d');
  const before = peaks();
  expect(before).not.toBe('');
  await act(async () =>
    block.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200 }))
  );
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await act(async () =>
    block.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 300 }))
  );
  expect(block.style.left).toBe('30%');
  expect(peaks()).toBe(before);
  expect(onMoveClip).not.toHaveBeenCalled();
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  expect(block.style.left).toBe('20%');
  expect(peaks()).toBe(before);
});

it('retains an audio clip move when pointerup precedes note admission', async () => {
  let admit!: () => void;
  const lanes = renderTrack(
    { original: { muted: false, volume: 1 }, voiceover: [], music: [clip('music', 2, 2)] },
    false,
    [],
    true,
    undefined,
    undefined,
    undefined,
    (action) => {
      admit = action;
    }
  );
  const lane = lanes[2]!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  const block = lane.querySelector<HTMLElement>('[role="button"]')!;
  Object.assign(block, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  });
  for (const [type, x] of [
    ['pointerdown', 200],
    ['pointermove', 400],
    ['pointerup', 400],
  ] as const) {
    if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    await act(async () =>
      block.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, button: 0 }))
    );
  }
  expect(onSelect).not.toHaveBeenCalled();
  expect(onMoveClip).not.toHaveBeenCalled();
  await act(async () => admit());
  expect(onSelect).not.toHaveBeenCalled();
  expect(onMoveClip).toHaveBeenCalledExactlyOnceWith('music', 'music', 4);
});

it('derives added-audio row mute from lane output visibility independently of per-clip mute', () => {
  const mutedClip = { ...clip('v1', 0, 2), muted: true };
  const unmutedClip = clip('v2', 3, 2);
  const audio = { original: { muted: false, volume: 1 }, voiceover: [mutedClip], music: [] };
  const lanes = renderTrack(audio);
  const voiceover = lanes[1]!.closest('[data-review-track-muted]');
  const music = lanes[2]!.closest('[data-review-track-muted]');
  expect(voiceover?.getAttribute('data-review-track-muted')).toBe('false');
  expect(music?.getAttribute('data-review-track-muted')).toBe('false');
  expect(
    lanes[1]!.querySelector<SVGSVGElement>(
      '[data-audio-id="v1"] [data-ui="gallery.videoReview.waveform"]'
    )?.style.opacity
  ).toBe('0.2');

  renderTrack(
    { ...audio, voiceover: [mutedClip, unmutedClip] },
    false,
    [],
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    { voiceoverOutputVisible: false, musicOutputVisible: true }
  );
  expect(voiceover?.getAttribute('data-review-track-muted')).toBe('true');
  expect(music?.getAttribute('data-review-track-muted')).toBe('false');
  expect(
    lanes[1]!.querySelector<SVGSVGElement>(
      '[data-audio-id="v1"] [data-ui="gallery.videoReview.waveform"]'
    )?.style.opacity
  ).toBe('0.2');
  expect(
    lanes[1]!.querySelector<SVGSVGElement>(
      '[data-audio-id="v2"] [data-ui="gallery.videoReview.waveform"]'
    )?.style.opacity
  ).not.toBe('0.2');

  renderTrack(
    { ...audio, voiceover: [mutedClip, unmutedClip] },
    false,
    [],
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    { voiceoverOutputVisible: true, musicOutputVisible: false }
  );
  expect(voiceover?.getAttribute('data-review-track-muted')).toBe('false');
  expect(music?.getAttribute('data-review-track-muted')).toBe('true');
});

it.each(['voiceover', 'music'] as const)(
  'keeps %s magnets limited to currently visible focus edges',
  async (laneKey) => {
    const advanced = createQuickEditAdvancedState();
    advanced.ui.mode = 'advanced';
    advanced.zoom.enabled = true;
    advanced.ui.tracks.zoom = true;
    advanced.zoom.regions = [
      {
        id: 'focus',
        start: 3,
        end: 5,
        transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
        enter: { type: 'none', duration: 0 },
        exit: { type: 'none', duration: 0 },
      },
    ];
    for (const visible of [true, false]) {
      advanced.ui.tracks.zoom = visible;
      const snapTimes = reviewAudioSnapTimes({
        advanced,
        outputTime: 9,
        edits: [],
        toOutputTime: (time) => time,
      });
      const lanes = renderTrack(
        {
          original: { muted: false, volume: 1 },
          voiceover: laneKey === 'voiceover' ? [clip('moving', 1, 1)] : [],
          music: laneKey === 'music' ? [clip('moving', 1, 1)] : [],
        },
        false,
        snapTimes
      );
      const lane = lanes[laneKey === 'voiceover' ? 1 : 2]!;
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
      const block = lane.querySelector<HTMLDivElement>('[role="button"]')!;
      Object.assign(block, { setPointerCapture: vi.fn() });
      for (const [type, clientX] of [
        ['pointerdown', 0],
        ['pointermove', 195],
        ['pointerup', 195],
      ] as const) {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        await act(async () =>
          block.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, button: 0 }))
        );
      }
      expect(onMoveClip).toHaveBeenLastCalledWith(laneKey, 'moving', visible ? 3 : 2.95);
    }
  }
);

it.each(['voiceover', 'music'] as const)(
  'excludes %s own and dormant clip boundaries from magnets',
  async (laneKey) => {
    for (const delta of [6, 234]) {
      const clips = [clip('moving', 1, 1), { ...clip('dormant', 3, 1), dormant: true }];
      const lanes = renderTrack({
        original: { muted: false, volume: 1 },
        voiceover: laneKey === 'voiceover' ? clips : [],
        music: laneKey === 'music' ? clips : [],
      });
      const lane = lanes[laneKey === 'voiceover' ? 1 : 2]!;
      vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 32));
      const block = lane.querySelector<HTMLDivElement>('[data-audio-id="moving"]')!;
      Object.assign(block, { setPointerCapture: vi.fn() });
      for (const [type, clientX] of [
        ['pointerdown', 0],
        ['pointermove', delta],
        ['pointerup', delta],
      ] as const) {
        if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
        await act(async () =>
          block.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, button: 0 }))
        );
      }
      expect(onMoveClip).toHaveBeenLastCalledWith(laneKey, 'moving', 1 + delta / 120);
    }
  }
);

it('projects loop magnets to the audio axis and excludes a removed source boundary', () => {
  const advanced = createQuickEditAdvancedState();
  const snap = reviewAudioSnapTimes({
    advanced,
    outputTime: null,
    edits: [],
    playbackRange: { start: 3, end: 8 },
    toOutputTime: (time) => (time === 3 ? null : time / 2),
  });
  expect(snap).toEqual([4]);
});

it('reuses music waveform samples across unchanged owner rerenders but refreshes a changed source', () => {
  let reads = 0;
  const peaks = new Proxy(new Array<number>(1000).fill(0.5), {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  const waveform = { duration: 10, peaks };
  const waves = new Map([['asset:1', waveform]]);
  const projection = createTrackProjection(10, [
    { id: 'cut', kind: 'cut', start: 3, end: 4, requestedStart: 3, requestedEnd: 4 },
  ]);
  const audio = {
    original: { muted: false, volume: 1 },
    voiceover: [],
    music: [clip('music', 0, 8)],
  };
  renderTrack(audio, false, [], true, undefined, projection, waves);
  const initial = reads;
  expect(initial).toBeGreaterThan(0);
  renderTrack(audio, false, [], true, undefined, projection, waves);
  expect(reads).toBe(initial);
  const changed = new Map([['asset:1', { duration: 10, peaks: [0, 1, 0, 1] }]]);
  const before = host
    .querySelector('[data-audio-id="music"] [data-ui="gallery.videoReview.waveform"] path')!
    .getAttribute('d');
  renderTrack(audio, false, [], true, undefined, projection, changed);
  expect(
    host
      .querySelector('[data-audio-id="music"] [data-ui="gallery.videoReview.waveform"] path')!
      .getAttribute('d')
  ).not.toBe(before);
});

it('retains anchored audio geometry through unrelated availability changes and invalidates clip edits', () => {
  const segments = buildReviewTimeMap(10, []);
  const projection = createTrackProjection(10, []);
  const recording = anchorReviewVoiceover(clip('voice', 2, 2), segments);
  const audio = {
    original: { muted: false, volume: 1 },
    voiceover: [recording],
    music: [],
    voiceoverSegments: segments,
  };
  const rows = vi.spyOn(trackProjection, 'reviewAudioClipRows');
  const retime = vi.spyOn(voiceoverTiming, 'retimeReviewVoiceover');
  const snapTimes: number[] = [];
  renderTrack(audio, false, snapTimes, true, undefined, projection);
  rows.mockClear();
  retime.mockClear();
  renderTrack(audio, true, snapTimes, true, undefined, projection);
  expect(rows).not.toHaveBeenCalled();
  expect(retime).not.toHaveBeenCalled();
  renderTrack(
    {
      ...audio,
      voiceover: [...audio.voiceover, anchorReviewVoiceover(clip('next', 4, 2), segments)],
    },
    true,
    snapTimes,
    true,
    undefined,
    projection
  );
  expect(rows).toHaveBeenCalledOnce();
  expect(retime).toHaveBeenCalled();
});

it('keeps added audio presentation asleep for fresh seek callbacks and magnets', () => {
  const audio = {
    original: { muted: false, volume: 1 },
    voiceover: [clip('stable', 1, 2)],
    music: [],
  };
  const hints = vi.spyOn(timelineHints, 'reviewTimelineHint');
  const render = (select: typeof onSelect, magnets: readonly number[]) =>
    act(() =>
      root.render(
        <ReviewAudioTrack
          lane="voiceover"
          audio={{ ...audio }}
          duration={10}
          selectedId={null}
          busy={false}
          snapTimes={magnets}
          onSelect={select}
          onMoveClip={() => {}}
          onTrimClip={() => {}}
          onOriginal={() => {}}
          onImportFile={() => {}}
        />
      )
    );
  render(onSelect, [0]);
  hints.mockClear();
  const latest = vi.fn();
  render(latest, [3]);
  expect(hints).not.toHaveBeenCalled();
  const block = host.querySelector('[data-audio-id="stable"]')!;
  act(() => block.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(latest).toHaveBeenCalledWith('stable');
  expect(onSelect).not.toHaveBeenCalled();
});

it('does not publish added-audio callbacks from a suspended render', async () => {
  const audio = {
    original: { muted: false, volume: 1 },
    voiceover: [clip('stable', 1, 2)],
    music: [],
  };
  const committed = vi.fn();
  const abandoned = vi.fn();
  const pending = new Promise<void>(() => {});
  function Suspend({ active }: { active: boolean }) {
    if (active) throw pending;
    return null;
  }
  const tree = (select: typeof committed, suspended: boolean) => (
    <Suspense fallback="pending">
      <ReviewAudioTrack
        lane="voiceover"
        audio={audio}
        duration={10}
        selectedId={null}
        busy={false}
        onSelect={select}
        onMoveClip={onMoveClip}
        onTrimClip={onTrimClip}
        onOriginal={onOriginal}
        onImportFile={onImportFile}
      />
      <Suspend active={suspended} />
    </Suspense>
  );
  await act(async () => root.render(tree(committed, false)));
  await act(async () => startTransition(() => root.render(tree(abandoned, true))));
  const block = host.querySelector('[data-audio-id="stable"]')!;
  act(() => block.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(committed).toHaveBeenCalledWith('stable');
  expect(abandoned).not.toHaveBeenCalled();
});

it('refreshes added-audio presentation for visual selection, busy, density and projection changes', () => {
  const audio = {
    original: { muted: false, volume: 1 },
    voiceover: [clip('stable', 1, 2)],
    music: [],
  };
  type Props = Parameters<typeof ReviewAudioTrack>[0];
  const base: Props = {
    lane: 'voiceover',
    audio,
    duration: 10,
    selectedId: null,
    busy: false,
    onSelect,
    onMoveClip,
    onTrimClip,
    onOriginal,
    onImportFile,
  };
  const render = (overrides: Partial<Props>) =>
    act(() => root.render(<ReviewAudioTrack {...base} {...overrides} />));
  const hints = vi.spyOn(timelineHints, 'reviewTimelineHint');
  render({});
  for (const overrides of [
    { selectedId: 'stable' },
    { busy: true },
    { compact: true },
    { projection: createTrackProjection(10, []) },
    { audio: { ...audio, voiceover: [clip('stable', 2, 2)] } },
  ]) {
    render({});
    hints.mockClear();
    render(overrides);
    expect(hints).toHaveBeenCalled();
  }
  expect(host.querySelector<HTMLElement>('[data-audio-id="stable"]')!.style.left).toBe('20%');
});

it('reads fresh magnets and move commands when a retained audio gesture starts', () => {
  const audio = {
    original: { muted: false, volume: 1 },
    voiceover: [clip('stable', 1, 2)],
    music: [],
  };
  const first = vi.fn();
  const latest = vi.fn();
  const render = (move: typeof first, snapTimes: readonly number[]) =>
    act(() =>
      root.render(
        <ReviewAudioTrack
          lane="voiceover"
          audio={audio}
          duration={10}
          selectedId={null}
          busy={false}
          snapTimes={snapTimes}
          onSelect={onSelect}
          onMoveClip={move}
          onTrimClip={onTrimClip}
          onOriginal={onOriginal}
          onImportFile={onImportFile}
        />
      )
    );
  render(first, [0]);
  render(latest, [3.05]);
  const block = host.querySelector<HTMLElement>('[data-audio-id="stable"]')!;
  const lane = block.parentElement!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 36));
  Object.assign(block, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
  for (const [type, clientX] of [
    ['pointerdown', 100],
    ['pointermove', 300],
    ['pointerup', 300],
  ] as const) {
    if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    act(() => block.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX })));
  }
  expect(latest).toHaveBeenCalledWith('voiceover', 'stable', 3.05);
  expect(first).not.toHaveBeenCalled();
});

it('renders anchored music under a Cut as one source-axis block with cut-suppression state', () => {
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 2,
    end: 5,
    requestedStart: 2,
    requestedEnd: 5,
  };
  const projection = createTrackProjection(10, [cut]);
  const segments = buildReviewTimeMap(10, [cut]);
  const inside = anchorReviewVoiceover(clip('m-inside', 2.5, 1.2), buildReviewTimeMap(10, []));
  const across = anchorReviewVoiceover(clip('m-across', 4.2, 2.0), buildReviewTimeMap(10, []));
  const after = anchorReviewVoiceover(clip('m-after', 8.0, 1.5), buildReviewTimeMap(10, []));
  const lanes = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [],
      music: [inside, across, after],
      voiceoverSegments: segments,
    },
    false,
    [],
    true,
    undefined,
    projection
  );
  const musicLane = lanes[2]!;
  for (const [id, leftPct, widthPct, snapStart, snapEnd, suppressed] of [
    ['m-inside', 25, 12, '2.5', '3.7', 'true'],
    ['m-across', 42, 20, '4.2', '6.2', 'true'],
    ['m-after', 80, 15, '8', '9.5', 'false'],
  ] as const) {
    const block = musicLane.querySelector<HTMLDivElement>(`[data-audio-id="${id}"]`)!;
    expect(block).not.toBeNull();
    expect(block.getAttribute('data-cut-suppressed')).toBe(suppressed);
    expect(Number.parseFloat(block.style.left)).toBeCloseTo(leftPct, 4);
    expect(Number.parseFloat(block.style.width)).toBeCloseTo(widthPct, 4);
    // Anchored music renders as one unsplit block without data-music-offset slices.
    expect(block.querySelectorAll('[data-music-offset]')).toHaveLength(0);
    const snap = block.querySelector<HTMLDivElement>('[data-review-snap-start]')!;
    expect(snap.getAttribute('data-review-snap-start')).toBe(snapStart);
    expect(snap.getAttribute('data-review-snap-end')).toBe(snapEnd);
  }
});

it('matches continue span for anchored voiceover across Freeze while keeping fill for anchored music', () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 0.04,
  };
  const baseMap = buildReviewTimeMap(12, []);
  const voice = anchorReviewVoiceover(
    createQuickEditAudioClip({
      id: 'v1',
      assetId: 'asset:v',
      timelineStart: 3,
      duration: 4,
      endMax: 12,
    }),
    baseMap
  );
  const music = anchorReviewVoiceover(
    createQuickEditAudioClip({
      id: 'm1',
      assetId: 'asset:m',
      timelineStart: 3,
      duration: 4,
      endMax: 12,
    }),
    baseMap
  );
  const lanes = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [voice],
      music: [music],
      voiceoverSegments: buildReviewTimeMap(12, [freeze]),
    },
    false,
    [],
    true,
    undefined,
    createTrackProjection(12, [freeze])
  );
  const vBlock = lanes[1]!.querySelector<HTMLDivElement>('[data-audio-id="v1"]')!;
  expect(Number.parseFloat(vBlock.style.left)).toBeCloseTo((3 / 14) * 100, 3);
  expect(Number.parseFloat(vBlock.style.width)).toBeCloseTo((4 / 14) * 100, 3);

  const mBlock = lanes[2]!.querySelector<HTMLDivElement>('[data-audio-id="m1"]')!;
  expect(Number.parseFloat(mBlock.style.left)).toBeCloseTo((3 / 14) * 100, 3);
  expect(Number.parseFloat(mBlock.style.width)).toBeCloseTo((6 / 14) * 100, 3);

  // With a Cut and crossing Freeze, anchored voiceover keeps source-visible Cut placement without Freeze stretch.
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 2,
    end: 3.5,
    requestedStart: 2,
    requestedEnd: 3.5,
  };
  const freezeAt5 = {
    ...freeze,
    start: 5,
    end: 5,
    requestedStart: 5,
    requestedEnd: 5,
    frameTime: 5,
  };
  const cutLanes = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [voice],
      music: [],
      voiceoverSegments: buildReviewTimeMap(12, [cut, freezeAt5]),
    },
    false,
    [],
    true,
    undefined,
    createTrackProjection(12, [cut, freezeAt5])
  );
  const cutVoice = cutLanes[1]!.querySelector<HTMLDivElement>('[data-audio-id="v1"]')!;
  expect(cutVoice.getAttribute('data-cut-suppressed')).toBe('true');
  expect(Number.parseFloat(cutVoice.style.left)).toBeCloseTo((3 / 14) * 100, 3);
  expect(Number.parseFloat(cutVoice.style.width)).toBeCloseTo((4 / 14) * 100, 3);
});

it('keeps per-clip projection, cut-splitting, stacking, snapping and file drop in a mixed-clock lane', async () => {
  const cut = {
    id: 'cut',
    kind: 'cut' as const,
    start: 2,
    end: 4,
    requestedStart: 2,
    requestedEnd: 4,
  };
  const projection = createTrackProjection(10, [cut]);
  const segments = buildReviewTimeMap(10, [cut]);
  const anchored = anchorReviewVoiceover(clip('m-anchored', 0, 1.5), buildReviewTimeMap(10, []));
  const legacy = clip('m-legacy', 1, 4);
  const resultClip: QuickEditAudioClip = { ...clip('m-result', 5, 1), timeDomain: 'result' };
  const lanes = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [],
      music: [anchored, legacy, resultClip],
      voiceoverSegments: segments,
    },
    false,
    [5.05],
    true,
    undefined,
    projection
  );
  const musicLane = lanes[2]!;
  // Legacy unanchored clip still splits across the Cut even with an anchored clip in the same lane.
  const legacyBlock = musicLane.querySelector<HTMLDivElement>('[data-audio-id="m-legacy"]')!;
  expect(legacyBlock.querySelectorAll('[data-music-offset]')).toHaveLength(2);
  // Result clip at result [5, 6] projects to source [7, 8] -> does not visually overlap legacy [1..2, 4..7] -> row 0.
  const resultBlock = musicLane.querySelector<HTMLDivElement>('[data-audio-id="m-result"]')!;
  expect(Number.parseFloat(resultBlock.style.left)).toBeCloseTo(70, 3);
  expect(resultBlock.style.top).toBe('2px');

  // Dragging the result clip snaps in result clock to the result magnet 5.05.
  vi.spyOn(musicLane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 72));
  Object.assign(resultBlock, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
  await act(async () =>
    resultBlock.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, clientX: 700, button: 0 })
    )
  );
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await act(async () =>
    resultBlock.dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 706, button: 0 })
    )
  );
  await act(async () =>
    resultBlock.dispatchEvent(
      new MouseEvent('pointerup', { bubbles: true, clientX: 706, button: 0 })
    )
  );
  expect(onMoveClip).toHaveBeenLastCalledWith('music', 'm-result', 5.05);

  // Dropping a file on the mixed-clock music lane at source 6 (600px) maps to result time 4, not source 6.
  const file = new File([new Uint8Array(2)], 'drop.mp3', { type: 'audio/mpeg' });
  await act(async () => dispatchDrag(musicLane, 'drop', [file], 600));
  expect(onImportFile).toHaveBeenCalledOnce();
  expect(onImportFile.mock.calls[0]![1]).toBe('music');
  expect(onImportFile.mock.calls[0]![2]).toBeCloseTo(4, 5);
});

it('resizes anchored voiceover end across Freeze with matching paint, guide, and audible end', async () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 0.04,
  };
  const segments = buildReviewTimeMap(12, [freeze]);
  const projection = createTrackProjection(12, [freeze]);
  const voice = anchorReviewVoiceover(
    createQuickEditAudioClip({
      id: 'v1',
      assetId: 'asset:v',
      timelineStart: 3,
      duration: 4,
      endMax: 12,
    }),
    buildReviewTimeMap(12, [])
  );
  const lanes = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [voice],
      music: [],
      voiceoverSegments: segments,
    },
    false,
    [],
    true,
    new Map([['asset:v', { filename: 'v.wav', duration: 8 }]]),
    projection
  );
  const lane = lanes[1]!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1400, 32));
  const block = lane.querySelector<HTMLDivElement>('[data-audio-id="v1"]')!;
  const endHandle = block.querySelector<HTMLSpanElement>('[data-audio-edge="end"]')!;
  Object.assign(block, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });

  // Alt-drag right handle from display t=7 (700px) into Freeze interior t=4.75 (475px).
  await act(async () =>
    endHandle.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, clientX: 700, button: 0 })
    )
  );
  await act(async () =>
    endHandle.dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 475, altKey: true, button: 0 })
    )
  );
  expect(Number.parseFloat(block.style.left)).toBeCloseTo((3 / 14) * 100, 3);
  expect(Number.parseFloat(block.style.width)).toBeCloseTo((1.75 / 14) * 100, 3);
  // Resize guide aligns with the painted right edge (4.75 / 14 * 1000px).
  const guide = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.hoverGuide"]');
  if (guide) {
    expect(Number.parseFloat(guide.style.left)).toBeCloseTo((4.75 / 14) * 1000, 1);
  }
  await act(async () =>
    endHandle.dispatchEvent(
      new MouseEvent('pointerup', { bubbles: true, clientX: 475, altKey: true, button: 0 })
    )
  );
  expect(onTrimClip).toHaveBeenCalledOnce();
  expect(onTrimClip.mock.calls[0]![0]).toBe('voiceover');
  expect(onTrimClip.mock.calls[0]![1]).toBe('v1');
  expect(onTrimClip.mock.calls[0]![2]).toBe('end');
  const committedEnd = onTrimClip.mock.calls[0]![3] as number;
  expect(committedEnd).toBeCloseTo(4.75, 5);
  const trimmed = trimQuickEditAudioClip(voice, 'end', committedEnd, 12, 8, segments);
  const audible = projectReviewVoiceover([trimmed], segments, 'continue');
  expect(audible).toHaveLength(1);
  expect(audible[0]!.timelineStart).toBeCloseTo(3, 5);
  expect(audible[0]!.duration).toBeCloseTo(1.75, 5);
  expect(audible[0]!.timelineStart + audible[0]!.duration).toBeCloseTo(4.75, 5);
});

it('snaps same-anchor voiceover siblings and music move-end to Freeze painted edges', async () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 0.04,
  };
  const baseMap = buildReviewTimeMap(12, []);
  const segments = buildReviewTimeMap(12, [freeze]);
  const projection = createTrackProjection(12, [freeze]);
  const v1 = anchorReviewVoiceover(
    createQuickEditAudioClip({
      id: 'v1',
      assetId: 'asset:v',
      timelineStart: 3,
      duration: 4,
      endMax: 12,
    }),
    baseMap
  );
  const v2 = anchorReviewVoiceover(
    createQuickEditAudioClip({
      id: 'v2',
      assetId: 'asset:v',
      timelineStart: 8,
      duration: 2,
      endMax: 12,
    }),
    baseMap
  );
  const m1 = anchorReviewVoiceover(
    createQuickEditAudioClip({
      id: 'm1',
      assetId: 'asset:m',
      timelineStart: 3,
      duration: 4,
      endMax: 12,
    }),
    baseMap
  );
  // Magnet at result 9.5 (source 7.5, display 9.5) for Music fill move-end snap.
  const lanes = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [v1, v2],
      music: [m1],
      voiceoverSegments: segments,
    },
    false,
    [9.5],
    true,
    undefined,
    projection
  );

  // 1. Drag v2 left so its start edge approaches v1's painted continue end (display 7 / source 5, not raw source 7).
  const vLane = lanes[1]!;
  vi.spyOn(vLane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1400, 32));
  const v2Block = vLane.querySelector<HTMLDivElement>('[data-audio-id="v2"]')!;
  Object.assign(v2Block, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
  await act(async () =>
    v2Block.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, clientX: 1000, button: 0 })
    )
  );
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await act(async () =>
    v2Block.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 704, button: 0 }))
  );
  const snapGuide = vLane.querySelector<HTMLDivElement>(
    '[data-ui="gallery.videoReview.audioSnapGuide"]'
  );
  expect(snapGuide).not.toBeNull();
  expect(Number.parseFloat(snapGuide!.style.left)).toBeCloseTo((7 / 14) * 100, 2);
  await act(async () =>
    v2Block.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 704, button: 0 }))
  );
  expect(onMoveClip).toHaveBeenLastCalledWith('voiceover', 'v2', 5);

  // 2. Drag anchored Music m1 right by +0.45s so its fill right edge (9 -> 9.45) snaps to magnet 9.5 -> start 3.5.
  onMoveClip.mockClear();
  const mLane = lanes[2]!;
  vi.spyOn(mLane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1400, 32));
  const m1Block = mLane.querySelector<HTMLDivElement>('[data-audio-id="m1"]')!;
  Object.assign(m1Block, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
  await act(async () =>
    m1Block.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300, button: 0 }))
  );
  now += REVIEW_TIMELINE_DRAG_HOLD_MS;
  await act(async () =>
    m1Block.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 345, button: 0 }))
  );
  await act(async () =>
    m1Block.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 345, button: 0 }))
  );
  expect(onMoveClip).toHaveBeenCalledOnce();
  expect(onMoveClip.mock.calls[0]![0]).toBe('music');
  expect(onMoveClip.mock.calls[0]![1]).toBe('m1');
  expect(onMoveClip.mock.calls[0]![2]).toBeCloseTo(3.5, 5);
});

it('snaps a held clip to the painted end before Freeze and respects Alt bypass', async () => {
  const freeze = {
    id: 'hold',
    kind: 'freeze' as const,
    start: 4,
    end: 4,
    requestedStart: 4,
    requestedEnd: 4,
    duration: 2,
    frameTime: 4,
    frameDuration: 0.1,
  };
  const projection = createTrackProjection(12, [freeze]);
  const edgeCommit = vi.fn();
  const audio = {
    original: { muted: false, volume: 1 },
    voiceover: [],
    music: [
      {
        ...clip('held', 6, 1),
        timeDomain: 'result' as const,
        freezePlacement: [{ start: 4, end: 5, offset: 0, rate: 1 }],
      },
    ],
    voiceoverSegments: buildReviewTimeMap(12, [freeze]),
  };
  act(() =>
    root.render(
      <ReviewTimelineMagnets sourceTime={projection.display.displayToSource}>
        <div data-ui="gallery.videoReview.timePlane">
          <div data-magnet data-review-snap-start="2" data-review-snap-end="4" />
          <ReviewAudioTrack
            lane="music"
            hasOriginalAudio={false}
            audio={audio}
            duration={14}
            projection={projection}
            selectedId={null}
            busy={false}
            snapTimes={[]}
            onSelect={onSelect}
            onMoveClip={onMoveClip}
            onTrimClip={onTrimClip}
            onPlaceHeldClip={edgeCommit}
            onOriginal={onOriginal}
            onImportFile={onImportFile}
          />
        </div>
      </ReviewTimelineMagnets>
    )
  );
  const block = host.querySelector<HTMLElement>('[data-audio-id="held"]')!;
  const magnet = host.querySelector<HTMLElement>('[data-magnet]')!;
  Object.defineProperty(magnet, 'getClientRects', { value: () => ({ length: 1 }) });
  vi.spyOn(magnet, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 0, 200, 32));
  Object.assign(block, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });
  vi.spyOn(block.parentElement!, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1400, 32)
  );
  const pointer = (kind: string, clientX: number, altKey = false) => {
    if (kind === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    const event = new MouseEvent(kind, { bubbles: true, clientX, button: 0, altKey });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    act(() => block.dispatchEvent(event));
  };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    pointer('pointerdown', 600);
    pointer('pointermove', 404);
    act(() => vi.advanceTimersByTime(120));
    expect(magnet.dataset['reviewMagnetEdge']).toBe('end');
    expect(Number.parseFloat(block.style.left)).toBeCloseTo((4 / 14) * 100, 4);
    pointer('pointerup', 404);
    expect(edgeCommit).toHaveBeenCalledOnce();

    pointer('pointerdown', 600, true);
    pointer('pointermove', 404, true);
    expect(magnet.dataset['reviewMagnetEdge']).toBeUndefined();
    expect(Number.parseFloat(block.style.left)).toBeCloseTo((4.04 / 14) * 100, 4);
    pointer('pointerup', 404, true);
    expect(edgeCommit).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('trims anchored Voiceover end across authored gap, non-crossing Freeze, and crossing Freeze', async () => {
  const freezeGap = {
    id: 'hold-gap',
    kind: 'freeze' as const,
    start: 3,
    end: 3,
    requestedStart: 3,
    requestedEnd: 3,
    duration: 2,
    frameTime: 3,
    frameDuration: 0.04,
  };
  const freezeCross = {
    id: 'hold-cross',
    kind: 'freeze' as const,
    start: 5,
    end: 5,
    requestedStart: 5,
    requestedEnd: 5,
    duration: 2,
    frameTime: 5,
    frameDuration: 0.04,
  };
  const gappedVoice: QuickEditAudioClip = {
    ...createQuickEditAudioClip({
      id: 'v1',
      assetId: 'asset:v',
      timelineStart: 1,
      duration: 5,
      endMax: 12,
    }),
    sourceAnchor: [
      { start: 1, end: 2, offset: 0, duration: 1 },
      { start: 4, end: 8, offset: 1, duration: 4 },
    ],
  };

  // Case A: Both non-crossing Freeze (source 3) and crossing Freeze (source 5). Display duration = 16.
  const bothEdits = [freezeGap, freezeCross];
  const bothSegments = buildReviewTimeMap(12, bothEdits);
  const bothProjection = createTrackProjection(12, bothEdits);
  const lanesA = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [gappedVoice],
      music: [],
      voiceoverSegments: bothSegments,
    },
    false,
    [],
    true,
    new Map([['asset:v', { filename: 'v.wav', duration: 8 }]]),
    bothProjection
  );
  const laneA = lanesA[1]!;
  vi.spyOn(laneA, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1600, 32));
  const blockA = laneA.querySelector<HTMLDivElement>('[data-audio-id="v1"]')!;
  const endHandleA = blockA.querySelector<HTMLSpanElement>('[data-audio-edge="end"]')!;
  Object.assign(blockA, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });

  // Painted right edge starts at display 10 (1000px); Alt-drag to display 8.5 (850px).
  await act(async () =>
    endHandleA.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, clientX: 1000, button: 0 })
    )
  );
  await act(async () =>
    endHandleA.dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 850, altKey: true, button: 0 })
    )
  );
  expect(Number.parseFloat(blockA.style.left)).toBeCloseTo((1 / 16) * 100, 3);
  expect(Number.parseFloat(blockA.style.width)).toBeCloseTo((7.5 / 16) * 100, 3);
  await act(async () =>
    endHandleA.dispatchEvent(
      new MouseEvent('pointerup', { bubbles: true, clientX: 850, altKey: true, button: 0 })
    )
  );
  expect(onTrimClip).toHaveBeenCalledOnce();
  expect(onTrimClip.mock.calls[0]!.slice(0, 3)).toEqual(['voiceover', 'v1', 'end']);
  const committedA = onTrimClip.mock.calls[0]![3] as number;
  expect(committedA).toBeCloseTo(6.5, 5);
  const trimmedA = trimQuickEditAudioClip(gappedVoice, 'end', committedA, 12, 8, bothSegments);
  expect(trimmedA.duration).toBeCloseTo(3.5, 5);
  const audibleA = projectReviewVoiceover([trimmedA], bothSegments, 'continue');
  const endA = audibleA.at(-1)!;
  expect(endA.timelineStart + endA.duration).toBeCloseTo(8.5, 5);

  // Case B: Non-crossing Freeze (source 3) alone. Display duration = 14.
  onTrimClip.mockClear();
  const oneEdit = [freezeGap];
  const oneSegments = buildReviewTimeMap(12, oneEdit);
  const oneProjection = createTrackProjection(12, oneEdit);
  const lanesB = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [gappedVoice],
      music: [],
      voiceoverSegments: oneSegments,
    },
    false,
    [],
    true,
    new Map([['asset:v', { filename: 'v.wav', duration: 8 }]]),
    oneProjection
  );
  const laneB = lanesB[1]!;
  vi.spyOn(laneB, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1400, 32));
  const blockB = laneB.querySelector<HTMLDivElement>('[data-audio-id="v1"]')!;
  const endHandleB = blockB.querySelector<HTMLSpanElement>('[data-audio-edge="end"]')!;
  Object.assign(blockB, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });

  // Alt-drag right edge from display 10 (1000px) to display 9 (900px).
  await act(async () =>
    endHandleB.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, clientX: 1000, button: 0 })
    )
  );
  await act(async () =>
    endHandleB.dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 900, altKey: true, button: 0 })
    )
  );
  expect(Number.parseFloat(blockB.style.width)).toBeCloseTo((8 / 14) * 100, 3);
  await act(async () =>
    endHandleB.dispatchEvent(
      new MouseEvent('pointerup', { bubbles: true, clientX: 900, altKey: true, button: 0 })
    )
  );
  const committedB = onTrimClip.mock.calls[0]![3] as number;
  expect(committedB).toBeCloseTo(7, 5);
  const trimmedB = trimQuickEditAudioClip(gappedVoice, 'end', committedB, 12, 8, oneSegments);
  expect(trimmedB.duration).toBeCloseTo(4, 5);
  const audibleB = projectReviewVoiceover([trimmedB], oneSegments, 'continue');
  const endB = audibleB.at(-1)!;
  expect(endB.timelineStart + endB.duration).toBeCloseTo(9, 5);

  // Case C: Cut-suppressed gapped clip with non-crossing Freeze (source 3) outside the cuts.
  onTrimClip.mockClear();
  const suppressedEdits = [
    freezeGap,
    { id: 'cut-1', kind: 'cut' as const, start: 1, end: 2, requestedStart: 1, requestedEnd: 2 },
    { id: 'cut-2', kind: 'cut' as const, start: 4, end: 8, requestedStart: 4, requestedEnd: 8 },
  ];
  const suppressedSegments = buildReviewTimeMap(12, suppressedEdits);
  const suppressedProjection = createTrackProjection(12, suppressedEdits);
  const lanesC = renderTrack(
    {
      original: { muted: false, volume: 1 },
      voiceover: [gappedVoice],
      music: [],
      voiceoverSegments: suppressedSegments,
    },
    false,
    [],
    true,
    new Map([['asset:v', { filename: 'v.wav', duration: 8 }]]),
    suppressedProjection
  );
  const laneC = lanesC[1]!;
  vi.spyOn(laneC, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1400, 32));
  const blockC = laneC.querySelector<HTMLDivElement>('[data-audio-id="v1"]')!;
  const endHandleC = blockC.querySelector<HTMLSpanElement>('[data-audio-edge="end"]')!;
  Object.assign(blockC, { setPointerCapture: vi.fn(), hasPointerCapture: () => false });

  // Painted right edge is at display 10 (1000px); Alt-drag to display 9 (900px) -> source 7.
  await act(async () =>
    endHandleC.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, clientX: 1000, button: 0 })
    )
  );
  await act(async () =>
    endHandleC.dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 900, altKey: true, button: 0 })
    )
  );
  await act(async () =>
    endHandleC.dispatchEvent(
      new MouseEvent('pointerup', { bubbles: true, clientX: 900, altKey: true, button: 0 })
    )
  );
  expect(onTrimClip.mock.calls[0]![3] as number).toBeCloseTo(7, 5);
});

it('commits pointer drags across Freeze after Cut adoption with raw admission and hold policies', async () => {
  const source: ReviewSource = {
    duration: 12,
    width: 640,
    height: 360,
    mimeType: 'video/mp4',
    size: 1000,
  };
  const cut: ReviewEdit = {
    id: 'cut-1',
    kind: 'cut',
    start: 8,
    end: 10,
    requestedStart: 8,
    requestedEnd: 10,
  };
  const freeze: ReviewEdit = {
    id: 'freeze-1',
    kind: 'freeze',
    start: 5,
    end: 5,
    requestedStart: 5,
    requestedEnd: 5,
    duration: 2,
    frameTime: 5,
    frameDuration: 0.04,
  };
  const baseline = createQuickEditAdvancedContent();
  const importedVoiceover: QuickEditAudioClip = {
    id: 'voiceover-1',
    assetId: 'project-asset:voiceover',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 4,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result',
  };
  const importedMusic: QuickEditAudioClip = {
    id: 'music-1',
    assetId: 'project-asset:music',
    timelineStart: 0,
    sourceOffset: 0,
    duration: 4,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
    timeDomain: 'result',
  };
  const preMoveHistory: ReviewOperation[] = [
    {
      id: 'op-import',
      at: 1,
      target: 'advancedContent',
      before: baseline,
      after: {
        ...baseline,
        audio: {
          ...baseline.audio,
          voiceover: [importedVoiceover],
          music: [importedMusic],
        },
      },
    },
    {
      id: 'op-add-cut',
      at: 2,
      target: 'edit',
      before: null,
      after: cut,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-remove-cut',
      at: 3,
      target: 'edit',
      before: cut,
      after: null,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
    {
      id: 'op-add-freeze',
      at: 4,
      target: 'edit',
      before: null,
      after: freeze,
      ...CANONICAL_REVIEW_EDIT_FLAGS,
    },
  ];
  const preMoveDoc = replayReviewHistory(preMoveHistory, preMoveHistory.length, source, baseline);
  const projection = createTrackProjection(12, [freeze]);
  let latestAudio: QuickEditAudioState = preMoveDoc.advancedContent.audio;

  function MountedFreezeMoveHarness() {
    const [audio, setAudioState] = useState<QuickEditAudioState>(preMoveDoc.advancedContent.audio);
    const reviewAudio = useReviewAudio({
      audio,
      setAudio: (update) => {
        setAudioState((current) => {
          const next = update(current);
          latestAudio = next;
          return next;
        });
      },
      timelineDuration: projection.duration,
      sourceDuration: 12,
      edits: [freeze],
    });
    return (
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1400}
        duration={projection.duration}
      >
        <ReviewAudioTrack
          projection={projection}
          hasOriginalAudio={true}
          audio={audio}
          snapTimes={[]}
          duration={projection.duration}
          selectedId={reviewAudio.selectedId}
          busy={false}
          onSelect={(id) => reviewAudio.setSelectedId(id)}
          onMoveClip={reviewAudio.moveClip}
          onTrimClip={reviewAudio.trimClip}
          onOriginal={reviewAudio.setOriginal}
          onImportFile={onImportFile}
        />
      </ReviewTimelineResizeGuide>
    );
  }

  await act(async () => {
    root.render(<MountedFreezeMoveHarness />);
  });

  const dragClipTo4s = async (laneIndex: number, clipId: string) => {
    const lane = host.querySelectorAll<HTMLDivElement>('[data-ui="gallery.videoReview.audioLane"]')[
      laneIndex
    ]!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1400, 32));
    const block = lane.querySelector<HTMLDivElement>(`[data-audio-id="${clipId}"]`)!;
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => false,
      releasePointerCapture: vi.fn(),
    });
    await act(async () =>
      block.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100, button: 0 }))
    );
    now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    await act(async () =>
      block.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 500, button: 0 }))
    );
    await act(async () =>
      block.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 500, button: 0 }))
    );
  };

  await dragClipTo4s(1, 'voiceover-1');
  await dragClipTo4s(2, 'music-1');

  const committedContent = {
    ...preMoveDoc.advancedContent,
    audio: latestAudio,
  };
  expect(loadQuickEditAdvancedContentState(committedContent)).not.toBeNull();

  const moveOp: ReviewOperation = {
    id: 'op-move',
    at: 5,
    target: 'advancedContent',
    before: preMoveDoc.advancedContent,
    after: committedContent,
  };
  const fullHistory = [...preMoveHistory, moveOp];
  const inspected = inspectVideoWorkspace({
    aggregateId: 'ws-mounted-move-freeze',
    sourceAssetId: 'asset-video',
    formatVersion: 1,
    source,
    revision: fullHistory.length + 1,
    createdAt: 1,
    updatedAt: fullHistory.length + 1,
    cursor: fullHistory.length,
    history: fullHistory,
    advanced: createQuickEditAdvancedState(),
  });
  expect(inspected.failure).toBeNull();

  const reopened = replayReviewHistory(fullHistory, fullHistory.length, source, baseline);
  const segments = reopened.advancedContent.audio.voiceoverSegments!;
  for (const [lane, id, assetId, holdPolicy, expectedDuration] of [
    ['voiceover', 'voiceover-1', 'project-asset:voiceover', 'continue', 4],
    ['music', 'music-1', 'project-asset:music', 'fill', 6],
  ] as const) {
    const committed = reopened.advancedContent.audio[lane][0]!;
    expect(committed.id).toBe(id);
    expect(committed.assetId).toBe(assetId);
    expect(committed.sourceOffset).toBe(0);
    expect(committed.duration).toBe(4);
    expect(committed.timelineStart).toBeCloseTo(4, 6);
    expect(committed.sourceAnchor).toEqual([
      { start: 4, end: 5, offset: 0, duration: 1 },
      { start: 5, end: 8, offset: 1, duration: 3 },
    ]);
    expect(
      parseVoiceoverAnchors(committed.sourceAnchor, committed.timelineStart, committed.duration)
    ).not.toBeNull();
    expect(parseReviewAudioClip(committed)).not.toBeNull();
    expect(projectReviewVoiceover([committed], segments, holdPolicy)).toMatchObject([
      { timelineStart: 4, sourceOffset: 0, duration: expectedDuration, playbackRate: 1 },
    ]);
  }

  const lanesAfter = host.querySelectorAll<HTMLDivElement>(
    '[data-ui="gallery.videoReview.audioLane"]'
  );
  const voiceBlockAfter = lanesAfter[1]!.querySelector<HTMLDivElement>(
    '[data-audio-id="voiceover-1"]'
  )!;
  const musicBlockAfter = lanesAfter[2]!.querySelector<HTMLDivElement>(
    '[data-audio-id="music-1"]'
  )!;
  expect(Number.parseFloat(voiceBlockAfter.style.left)).toBeCloseTo((4 / 14) * 100, 2);
  expect(Number.parseFloat(voiceBlockAfter.style.width)).toBeCloseTo((4 / 14) * 100, 2);
  expect(Number.parseFloat(musicBlockAfter.style.left)).toBeCloseTo((4 / 14) * 100, 2);
  expect(Number.parseFloat(musicBlockAfter.style.width)).toBeCloseTo((6 / 14) * 100, 2);
});

it('draws the volume dip at file positions after a left trim and restores it without decoding', () => {
  const waves = new Map([['asset:1', { duration: 8, peaks: new Array(8).fill(1) }]]);
  const saved = { ...clip('music', 1, 4), sourceOffset: 2, volume: 1, fadeIn: 0, fadeOut: 0 };
  const audio = { original: { volume: 1, muted: false }, music: [saved], voiceover: [] };
  const plot = () =>
    host
      .querySelector('[data-audio-id="music"] [data-ui="gallery.videoReview.waveform"] path')!
      .getAttribute('d');
  renderTrack(audio, false, [], true, undefined, undefined, waves);
  const prior = plot();
  const gainPoints = [
    { at: 2, gain: 1 },
    { at: 3, gain: 0.25 },
    { at: 5, gain: 0.25 },
    { at: 6, gain: 1 },
  ];
  renderTrack(
    { ...audio, music: [{ ...saved, gainPoints }] },
    false,
    [],
    true,
    undefined,
    undefined,
    waves
  );
  expect(plot()).toContain('39.00V61.00');
  expect(host.querySelector('[data-audio-id="music"] path[data-gain-curve]')).not.toBeNull();
  renderTrack(audio, false, [], true, undefined, undefined, waves);
  expect(plot()).toBe(prior);
  expect(host.querySelector('[data-audio-id="music"] path[data-gain-curve]')).toBeNull();
});

it('draws only markers within the current audio trim', () => {
  const saved = { ...clip('music', 1, 4), sourceOffset: 2, beatMarkers: [1, 3, 5, 6] };
  renderTrack(
    { original: { volume: 1, muted: false }, music: [saved], voiceover: [] },
    false,
    [],
    true
  );
  expect(
    host
      .querySelector('[data-audio-id="music"] [data-ui="audio.beat-ticks"] path')
      ?.getAttribute('d')
  ).toBe('M25.0000 0V35M75.0000 0V35');
});

it.each(['voiceover', 'music'] as const)(
  'keeps %s row, toggle and clip pieces mounted across shared muted off and on transitions',
  async (lane) => {
    const audio: QuickEditAudioState = {
      original: { volume: 1, muted: false },
      voiceover:
        lane === 'voiceover'
          ? [clip('clip-1', 1, 3), { ...clip('clip-muted', 5, 2), muted: true }]
          : [],
      music:
        lane === 'music'
          ? [
              { ...clip('clip-1', 1, 3), role: 'sfx' },
              { ...clip('clip-muted', 5, 2), role: 'sfx', muted: true },
            ]
          : [],
    };
    function Harness() {
      const [outputVisible, setOutputVisible] = useState({ voiceover: true, music: true });
      return (
        <ReviewAudioTrack
          lane={lane}
          audio={audio}
          voiceoverOutputVisible={outputVisible.voiceover}
          musicOutputVisible={outputVisible.music}
          duration={10}
          selectedId={null}
          busy={false}
          onSelect={onSelect}
          onMoveClip={onMoveClip}
          onTrimClip={onTrimClip}
          onOriginal={onOriginal}
          onImportFile={onImportFile}
          onToggleOutput={(target, visible) =>
            setOutputVisible((current) => ({ ...current, [target]: visible }))
          }
        />
      );
    }
    await act(async () => root.render(<Harness />));
    const row = () => host.querySelector(`[data-review-track="${lane}"]`)!;
    const header = () => host.querySelector(`[data-review-header-track="${lane}"]`)!;
    const toggle = () => header().querySelector<HTMLButtonElement>('[data-track-controls] button')!;
    const piece = () => row().querySelector('[data-audio-id="clip-1"] > .review-timeline-item');
    const waveformOpacity = (id: string) =>
      row().querySelector<SVGSVGElement>(
        `[data-audio-id="${id}"] [data-ui="gallery.videoReview.waveform"]`
      )?.style.opacity;
    const initialRow = row();
    const initialHeader = header();
    const initialToggle = toggle();
    const initialPiece = piece();
    expect(row().getAttribute('data-review-track-muted')).toBe('false');
    expect(header().getAttribute('data-review-header-muted')).toBe('false');
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(initialPiece).not.toBeNull();
    expect(waveformOpacity('clip-1')).not.toBe('0.2');
    expect(waveformOpacity('clip-muted')).toBe('0.2');

    await act(async () => toggle().click());
    expect(row()).toBe(initialRow);
    expect(header()).toBe(initialHeader);
    expect(toggle()).toBe(initialToggle);
    expect(piece()).toBe(initialPiece);
    expect(row().getAttribute('data-review-track-muted')).toBe('true');
    expect(header().getAttribute('data-review-header-muted')).toBe('true');
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(waveformOpacity('clip-1')).not.toBe('0.2');
    expect(waveformOpacity('clip-muted')).toBe('0.2');

    await act(async () => toggle().click());
    expect(row()).toBe(initialRow);
    expect(header()).toBe(initialHeader);
    expect(toggle()).toBe(initialToggle);
    expect(piece()).toBe(initialPiece);
    expect(row().getAttribute('data-review-track-muted')).toBe('false');
    expect(header().getAttribute('data-review-header-muted')).toBe('false');
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(waveformOpacity('clip-1')).not.toBe('0.2');
    expect(waveformOpacity('clip-muted')).toBe('0.2');
  }
);

it(
  'keeps audio clip range and selects on quick >6px swipes and held <6px clicks,' +
    ' exposes draggable cursor semantics, and drags after hold + 6px',
  async () => {
    const onSelect = vi.fn();
    const onMoveClip = vi.fn();
    const onTrimClip = vi.fn();
    await act(async () =>
      root.render(
        <ReviewAudioTrack
          lane="voiceover"
          audio={{
            original: { volume: 1, muted: false },
            voiceover: [clip('clip-1', 2, 3)],
            music: [],
          }}
          duration={10}
          selectedId={null}
          busy={false}
          onSelect={onSelect}
          onMoveClip={onMoveClip}
          onTrimClip={onTrimClip}
          onOriginal={vi.fn()}
          onImportFile={vi.fn()}
        />
      )
    );
    const block = host.querySelector<HTMLElement>('[data-audio-id="clip-1"]')!;
    expect(block.dataset['reviewDraggable']).toBe('true');
    vi.spyOn(block.parentElement!, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 1000, 32)
    );
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    });
    const send = async (type: string, clientX: number, altKey = false, elapsedMs = 0) =>
      act(async () => {
        now += elapsedMs;
        const event = new MouseEvent(type, { bubbles: true, clientX, button: 0, altKey });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        block.dispatchEvent(event);
      });

    // Quick >6px swipe before hold expires stays selection.
    await send('pointerdown', 200);
    expect(block.getAttribute('data-review-dragging')).toBeNull();
    await send('pointermove', 160, false, 40);
    expect(block.style.left).toBe('20%');
    expect(block.getAttribute('data-review-dragging')).toBeNull();
    await send('pointerup', 160, false, 10);
    expect(onMoveClip).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('clip-1');

    // Held <6px stays selection.
    onSelect.mockClear();
    await send('pointerdown', 200);
    await send('pointermove', 195, false, REVIEW_TIMELINE_DRAG_HOLD_MS);
    expect(block.style.left).toBe('20%');
    expect(block.getAttribute('data-review-dragging')).toBeNull();
    await send('pointerup', 195);
    expect(onMoveClip).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('clip-1');

    // Held >=6px drags and commits cleanly.
    await send('pointerdown', 200);
    await send('pointermove', 194, true, REVIEW_TIMELINE_DRAG_HOLD_MS);
    expect(block.getAttribute('data-review-dragging')).toBe('true');
    await send('pointerup', 194, true);
    expect(onMoveClip).toHaveBeenCalledTimes(1);
  }
);

it(
  'does not trigger phantom snaps or highlights on the opposite edge during audio resize' +
    ' and clears highlight when clamped',
  async () => {
    const projection = createTrackProjection(10, []);
    await act(async () =>
      root.render(
        <ReviewTimelineMagnets display={projection.display} enabled={true}>
          <div data-ui="gallery.videoReview.timePlane">
            <div
              data-review-removal-key="other:phantom-start"
              data-review-snap-domain="display"
              data-review-snap-start="3"
              data-review-snap-end="3"
            />
            <div
              data-review-removal-key="other:phantom-end"
              data-review-snap-domain="display"
              data-review-snap-start="5"
              data-review-snap-end="5"
            />
            <div
              data-review-removal-key="other:clamped-end"
              data-review-snap-domain="display"
              data-review-snap-start="6"
              data-review-snap-end="6"
            />
            <ReviewAudioTrack
              lane="voiceover"
              projection={projection}
              assets={new Map([['asset:1', { filename: 'voice.wav', duration: 4 }]])}
              audio={{
                original: { volume: 1, muted: false },
                voiceover: [{ ...clip('a1', 2, 2), sourceOffset: 1 }],
                music: [],
              }}
              duration={10}
              selectedId={null}
              busy={false}
              onSelect={onSelect}
              onMoveClip={onMoveClip}
              onTrimClip={onTrimClip}
              onOriginal={onOriginal}
              onImportFile={onImportFile}
            />
          </div>
        </ReviewTimelineMagnets>
      )
    );
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 120));
    const phantomStart = host.querySelector<HTMLElement>(
      '[data-review-removal-key="other:phantom-start"]'
    )!;
    const phantomEnd = host.querySelector<HTMLElement>(
      '[data-review-removal-key="other:phantom-end"]'
    )!;
    const clampedEnd = host.querySelector<HTMLElement>(
      '[data-review-removal-key="other:clamped-end"]'
    )!;
    vi.spyOn(phantomStart, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 10, 2, 24));
    vi.spyOn(phantomEnd, 'getBoundingClientRect').mockReturnValue(new DOMRect(500, 10, 2, 24));
    vi.spyOn(clampedEnd, 'getBoundingClientRect').mockReturnValue(new DOMRect(600, 10, 2, 24));

    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.audioLane"]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 1000, 32));
    const block = lane.querySelector<HTMLDivElement>('[data-audio-id="a1"]')!;
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(200, 40, 200, 32));
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => false,
      releasePointerCapture: vi.fn(),
    });

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // Resize end from 4s -> 4.96s: phantom start+delta would be 2.96s (within 8px of 3s),
      // but only the active end edge is evaluated (and 4.96s snaps to 5s once settled).
      const endHandle = block.querySelector<HTMLElement>('[data-audio-edge="end"]')!;
      await act(async () =>
        endHandle.dispatchEvent(
          new MouseEvent('pointerdown', { bubbles: true, clientX: 400, clientY: 56, button: 0 })
        )
      );
      await act(async () =>
        block.dispatchEvent(
          new MouseEvent('pointermove', { bubbles: true, clientX: 496, clientY: 56, button: 0 })
        )
      );
      await act(async () => vi.advanceTimersByTime(120));
      expect(phantomStart.getAttribute('data-review-magnet-edge')).toBeNull();
      expect(phantomEnd.getAttribute('data-review-magnet-edge')).toBe('point');

      // Drag end to 5.96s (near 6s target), but assetDuration=3 clamps end to 5s -> highlight must clear.
      await act(async () =>
        block.dispatchEvent(
          new MouseEvent('pointermove', { bubbles: true, clientX: 596, clientY: 56, button: 0 })
        )
      );
      await act(async () => vi.advanceTimersByTime(120));
      expect(clampedEnd.getAttribute('data-review-magnet-edge')).toBeNull();
      expect(phantomEnd.getAttribute('data-review-magnet-edge')).toBeNull();
      expect(block.style.width).toBe('30%');
      await act(async () =>
        block.dispatchEvent(
          new MouseEvent('pointerup', { bubbles: true, clientX: 596, clientY: 56, button: 0 })
        )
      );
      expect(onTrimClip).toHaveBeenLastCalledWith('voiceover', 'a1', 'end', 5, 4);

      // Resize start from 2s -> 1s (no target near 1s): phantom end+delta would be 3s
      // (exact hit on phantomStart), so only the active start edge may be evaluated.
      const startHandle = block.querySelector<HTMLElement>('[data-audio-edge="start"]')!;
      await act(async () =>
        startHandle.dispatchEvent(
          new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 56, button: 0 })
        )
      );
      await act(async () =>
        block.dispatchEvent(
          new MouseEvent('pointermove', { bubbles: true, clientX: 100, clientY: 56, button: 0 })
        )
      );
      await act(async () => vi.advanceTimersByTime(120));
      expect(phantomStart.getAttribute('data-review-magnet-edge')).toBeNull();
      expect(phantomEnd.getAttribute('data-review-magnet-edge')).toBeNull();
      await act(async () =>
        block.dispatchEvent(
          new MouseEvent('pointerup', { bubbles: true, clientX: 100, clientY: 56, button: 0 })
        )
      );
      expect(onTrimClip).toHaveBeenLastCalledWith('voiceover', 'a1', 'start', 1, 4);
    } finally {
      vi.useRealTimers();
    }
  }
);

it('ignores targets across a 10s cut and respects global magnet toggle and Alt bypass for audio move', async () => {
  const cut: ReviewEdit = {
    id: 'cut-1',
    kind: 'cut',
    start: 2,
    end: 12,
    requestedStart: 2,
    requestedEnd: 12,
  };
  const projection = createTrackProjection(20, [cut]);
  const renderWithMagnet = async (enabled: boolean) => {
    await act(async () =>
      root.render(
        <ReviewTimelineMagnets display={projection.display} enabled={enabled}>
          <div data-ui="gallery.videoReview.timePlane">
            <div
              data-review-removal-key="other:before-cut"
              data-review-snap-domain="display"
              data-review-snap-start="1.8"
              data-review-snap-end="1.8"
            />
            <div
              data-review-removal-key="other:after-cut"
              data-review-snap-domain="display"
              data-review-snap-start="12"
              data-review-snap-end="14"
            />
            <ReviewAudioTrack
              lane="voiceover"
              projection={projection}
              snapTimes={[1.8]}
              audio={{
                original: { volume: 1, muted: false },
                voiceover: [{ ...clip('v1', 0, 1), timeDomain: 'result' }],
                music: [],
              }}
              duration={20}
              selectedId={null}
              busy={false}
              onSelect={onSelect}
              onMoveClip={onMoveClip}
              onTrimClip={onTrimClip}
              onOriginal={onOriginal}
              onImportFile={onImportFile}
            />
          </div>
        </ReviewTimelineMagnets>
      )
    );
    const plane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.timePlane"]')!;
    vi.spyOn(plane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 2000, 120));
    const beforeCut = host.querySelector<HTMLElement>(
      '[data-review-removal-key="other:before-cut"]'
    )!;
    const afterCut = host.querySelector<HTMLElement>(
      '[data-review-removal-key="other:after-cut"]'
    )!;
    vi.spyOn(beforeCut, 'getBoundingClientRect').mockReturnValue(new DOMRect(180, 10, 2, 24));
    vi.spyOn(afterCut, 'getBoundingClientRect').mockReturnValue(new DOMRect(1200, 10, 200, 24));
    const lane = host.querySelector<HTMLElement>('[data-ui="gallery.videoReview.audioLane"]')!;
    vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 2000, 32));
    const block = lane.querySelector<HTMLDivElement>('[data-audio-id="v1"]')!;
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 100, 32));
    Object.assign(block, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: () => false,
      releasePointerCapture: vi.fn(),
    });
    return { beforeCut, afterCut, block };
  };

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    // Enabled: moving end to display 1.95s (result 1.95s, near cut at result 2.0s / display 12s)
    // must NOT snap to or highlight after-cut at display 12s.
    let ui = await renderWithMagnet(true);
    await act(async () =>
      ui.block.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, clientX: 0, clientY: 56, button: 0 })
      )
    );
    now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    await act(async () =>
      ui.block.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, clientX: 95, clientY: 56, button: 0 })
      )
    );
    await act(async () => vi.advanceTimersByTime(120));
    expect(ui.afterCut.getAttribute('data-review-magnet-edge')).toBeNull();
    expect(ui.beforeCut.getAttribute('data-review-magnet-edge')).toBeNull();

    // Moving end to display 1.76s (within 8px of before-cut at 1.8s) snaps and highlights before-cut once settled.
    await act(async () =>
      ui.block.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, clientX: 76, clientY: 56, button: 0 })
      )
    );
    await act(async () => vi.advanceTimersByTime(120));
    expect(ui.beforeCut.getAttribute('data-review-magnet-edge')).toBe('point');

    // Holding Alt bypasses snap and clears highlight.
    await act(async () =>
      ui.block.dispatchEvent(
        new MouseEvent('pointermove', {
          bubbles: true,
          clientX: 76,
          clientY: 56,
          button: 0,
          altKey: true,
        })
      )
    );
    expect(ui.beforeCut.getAttribute('data-review-magnet-edge')).toBeNull();
    await act(async () =>
      ui.block.dispatchEvent(
        new MouseEvent('pointerup', {
          bubbles: true,
          clientX: 76,
          clientY: 56,
          button: 0,
          altKey: true,
        })
      )
    );
    expect(onMoveClip).toHaveBeenLastCalledWith('voiceover', 'v1', 0.76);

    // Disabled global toggle: suppresses both DOM targets and fallback snapTimes.
    onMoveClip.mockClear();
    ui = await renderWithMagnet(false);
    await act(async () =>
      ui.block.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true, clientX: 0, clientY: 56, button: 0 })
      )
    );
    now += REVIEW_TIMELINE_DRAG_HOLD_MS;
    await act(async () =>
      ui.block.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, clientX: 76, clientY: 56, button: 0 })
      )
    );
    await act(async () => vi.advanceTimersByTime(120));
    expect(ui.beforeCut.getAttribute('data-review-magnet-edge')).toBeNull();
    await act(async () =>
      ui.block.dispatchEvent(
        new MouseEvent('pointerup', { bubbles: true, clientX: 76, clientY: 56, button: 0 })
      )
    );
    expect(onMoveClip).toHaveBeenLastCalledWith('voiceover', 'v1', 0.76);
  } finally {
    vi.useRealTimers();
  }
});

it(
  'toggles voiceover and music lane output visibility independently' +
    ' of per-clip mute flags and empty lanes',
  async () => {
    const onToggleOutput = vi.fn();
    const voiceClips: QuickEditAudioClip[] = [
      { ...clip('v1', 1, 2), muted: true },
      { ...clip('v2', 4, 2), muted: false },
    ];
    const audio: QuickEditAudioState = {
      original: { muted: false, volume: 1 },
      voiceover: voiceClips,
      music: [],
    };
    const renderAudio = (voiceoverOutputVisible: boolean, musicOutputVisible: boolean) =>
      act(() => {
        root.render(
          <ReviewAudioTrack
            audio={audio}
            voiceoverOutputVisible={voiceoverOutputVisible}
            musicOutputVisible={musicOutputVisible}
            onToggleOutput={onToggleOutput}
            duration={10}
            selectedId={null}
            busy={false}
            onSelect={onSelect}
            onMoveClip={onMoveClip}
            onTrimClip={onTrimClip}
            onOriginal={onOriginal}
            onImportFile={onImportFile}
          />
        );
      });

    renderAudio(true, true);
    const voiceRow = host.querySelector('[data-review-track="voiceover"]')!;
    const musicRow = host.querySelector('[data-review-track="music"]')!;
    const voiceMute = voiceRow.querySelector<HTMLButtonElement>('[data-track-controls] button')!;
    const musicMute = musicRow.querySelector<HTMLButtonElement>('[data-track-controls] button')!;

    expect(voiceRow.getAttribute('data-review-track-muted')).toBe('false');
    expect(musicRow.getAttribute('data-review-track-muted')).toBe('false');
    expect(voiceMute.disabled).toBe(false);
    expect(musicMute.disabled).toBe(false);
    expect(voiceMute.getAttribute('aria-pressed')).toBe('true');
    expect(musicMute.getAttribute('aria-pressed')).toBe('true');

    await act(async () => voiceMute.click());
    expect(onToggleOutput).toHaveBeenCalledWith('voiceover', false);
    // Per-clip muted flags remain completely untouched.
    expect(voiceClips.map((item) => item.muted)).toEqual([true, false]);

    await act(async () => musicMute.click());
    expect(onToggleOutput).toHaveBeenCalledWith('music', false);

    renderAudio(false, false);
    expect(voiceRow.getAttribute('data-review-track-muted')).toBe('true');
    expect(musicRow.getAttribute('data-review-track-muted')).toBe('true');
    expect(voiceMute.getAttribute('aria-pressed')).toBe('false');
    expect(musicMute.getAttribute('aria-pressed')).toBe('false');

    await act(async () => voiceMute.click());
    expect(onToggleOutput).toHaveBeenLastCalledWith('voiceover', true);
    expect(voiceClips.map((item) => item.muted)).toEqual([true, false]);
  }
);

it('routes multi-file OS drops to timeline batch drop and blocks visual inspector drags on audio lanes', async () => {
  renderTrack();
  const musicLane = host.querySelector<HTMLDivElement>(
    '[data-ui="gallery.videoReview.audioLane"][data-audio-lane="music"]'
  )!;
  expect(musicLane.hasAttribute('data-review-drop-scope')).toBe(true);
  vi.spyOn(musicLane, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 200,
    bottom: 32,
    width: 200,
    height: 32,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });

  const received: TimelineDropRequest[] = [];
  const unsubscribe = subscribeTimelineDrop((req) => received.push(req));
  try {
    const f1 = new File(['a1'], 'one.wav', { type: 'audio/wav' });
    const f2 = new File(['a2'], 'two.wav', { type: 'audio/wav' });
    const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, 'clientX', { value: 100 });
    Object.defineProperty(dropEvent, 'dataTransfer', {
      value: { files: [f1, f2], types: ['Files'], dropEffect: 'none' },
    });
    await act(async () => {
      musicLane.dispatchEvent(dropEvent);
    });
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ kind: 'files', files: [f1, f2], audioLane: 'music' });
    expect(onImportFile).not.toHaveBeenCalled();

    // Visual inspector drag over audio lane is blocked with a concrete reason
    startInternalDrag({
      kind: 'inspector-media',
      items: [{ kind: 'library', mediaId: 'recording:v1', mediaKind: 'video', filename: 'v1.mp4' }],
      label: 'v1.mp4',
    });
    const dragOver = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(dragOver, 'clientX', { value: 50 });
    Object.defineProperty(dragOver, 'dataTransfer', {
      value: { files: [], types: [], dropEffect: 'copy' },
    });
    await act(async () => {
      musicLane.dispatchEvent(dragOver);
    });
    expect(
      musicLane
        .querySelector('[data-ui="gallery.videoReview.batchDropOverlay"]')
        ?.getAttribute('data-drop-blocked')
    ).toBe('true');

    const blockedDrop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(blockedDrop, 'clientX', { value: 50 });
    Object.defineProperty(blockedDrop, 'dataTransfer', {
      value: { files: [], types: [], dropEffect: 'none' },
    });
    await act(async () => {
      musicLane.dispatchEvent(blockedDrop);
    });
    expect(received).toHaveLength(1);
  } finally {
    clearInternalDrag();
    unsubscribe();
  }
});
