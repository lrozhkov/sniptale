// @vitest-environment jsdom
import { ReviewFeedbackProvider, ReviewFeedbackHost } from './feedback';
import { ReviewTimelineResizeGuide } from './timeline-resize-guide';
import { act, useState, Suspense, startTransition } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ReviewOriginalAudioTrack } from './original-audio-track';
import { REVIEW_TIMELINE_DRAG_HOLD_MS } from './timeline-drag';
import * as timelineHints from './timeline-hints';
import { createTrackProjection } from './track-projection';
import { ReviewOriginalAudioInspector } from './original-audio-inspector';
import { useReviewAudio } from './use-review-audio';
import { useReviewPlayback } from './use-playback';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import type { ReviewEdit } from '../../features/video/review/types';
import { translate } from '../../platform/i18n';
import { anchorReviewVoiceover } from '../../features/video/review/voiceover-edits';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { createQuickEditAudioClip } from '../../features/video/review/advanced/audio';

vi.mock('../persistence/media-library', () => ({
  listMediaLibrary: async () => [],
}));

const independentWave = { duration: 10, peaks: new Array<number>(120).fill(0.5) };

function setup(
  originalVolume = 1,
  beforeAction?: Parameters<typeof ReviewOriginalAudioTrack>[0]['beforeAction'],
  linked = false,
  independentFreeze?: ReviewEdit
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onRange = vi.fn();
  const onSelectSpeed = vi.fn();
  const speed: ReviewEdit = {
    id: 'speed',
    kind: 'speed',
    start: 7,
    end: 9,
    requestedStart: 7,
    requestedEnd: 9,
    rate: 2,
    audio: 'mute',
  };
  let currentEdits: ReviewEdit[] = independentFreeze ? [independentFreeze] : [speed];
  let editor!: ReturnType<typeof useReviewAudio>;
  let busy = false;
  function Harness() {
    const projection = independentFreeze ? createTrackProjection(10, currentEdits) : undefined;
    const [audio, setAudio] = useState(() => {
      const initial = createQuickEditAdvancedState().audio;
      if (independentFreeze)
        initial.original.ranges = [{ id: 'independent', start: 7, end: 8, volume: 0.5 }];
      if (linked) {
        initial.voiceoverSegments = buildReviewTimeMap(10, currentEdits);
        initial.voiceover = [
          anchorReviewVoiceover(
            createQuickEditAudioClip({
              id: 'take',
              assetId: 'asset',
              timelineStart: 2,
              duration: 3,
              endMax: 10,
            }),
            initial.voiceoverSegments
          ),
        ];
        initial.original.ranges = [{ id: 'gain', start: 1, end: 8, volume: 0.5 }];
        initial.original.mutes = [
          { id: 'binding', kind: 'take', clipId: 'take' },
          { id: 'detached', kind: 'range', start: 2.5, end: 4, volume: 0.25 },
        ];
      }
      return { ...initial, original: { ...initial.original, volume: originalVolume } };
    });
    const [selectedOriginalId, onOriginalSelection] = useState<string | null>(null);
    editor = useReviewAudio({
      audio,
      setAudio,
      timelineDuration: 10,
      sourceDuration: 10,
      edits: currentEdits,
      audioTimeline: projection?.audioTimeline,
      selectedOriginalId,
      onOriginalSelection,
    });
    const playback = useReviewPlayback({
      duration: 10,
      edits: currentEdits,
      boundaries: () => undefined,
      onSeek: () => {},
      onFailure: () => {},
      original: audio.original,
    });
    return (
      <ReviewTimelineResizeGuide
        hover={null}
        viewport={{ current: null }}
        gutter={0}
        width={1000}
        duration={10}
      >
        <video ref={playback.video} />
        <ReviewOriginalAudioTrack
          beforeAction={beforeAction}
          original={audio.original}
          duration={10}
          editor={editor}
          busy={busy}
          edits={currentEdits}
          projection={projection}
          waveform={independentFreeze ? independentWave : undefined}
          onOriginal={editor.setOriginal}
          onRange={onRange}
          onSelectSpeed={onSelectSpeed}
        />
        <ReviewOriginalAudioInspector audio={editor} duration={10} speedMuted />
      </ReviewTimelineResizeGuide>
    );
  }
  act(() =>
    root.render(
      <ReviewFeedbackProvider>
        <Harness />
        <ReviewFeedbackHost />
      </ReviewFeedbackProvider>
    )
  );
  const lane = host.querySelector<HTMLElement>('[data-original-audio-lane]')!;
  vi.spyOn(lane, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1000, 32));
  lane.setPointerCapture = vi.fn();
  lane.releasePointerCapture = vi.fn();
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const send = (
    type: string,
    x: number,
    target: Element = lane,
    button = 0,
    altKey = false,
    elapsedMs?: number,
    y = 0
  ) =>
    act(() => {
      if (elapsedMs !== undefined) now += elapsedMs;
      else if (type === 'pointermove') now += REVIEW_TIMELINE_DRAG_HOLD_MS;
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button,
        altKey,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      target.dispatchEvent(event);
    });
  return {
    host,
    lane,
    onRange,
    onSelectSpeed,
    send,
    get editor() {
      return editor;
    },
    setBusy(value: boolean) {
      busy = value;
      act(() =>
        root.render(
          <ReviewFeedbackProvider>
            <Harness />
            <ReviewFeedbackHost />
          </ReviewFeedbackProvider>
        )
      );
    },
    setEdits(edits: ReviewEdit[]) {
      currentEdits = edits;
      act(() =>
        root.render(
          <ReviewFeedbackProvider>
            <Harness />
            <ReviewFeedbackHost />
          </ReviewFeedbackProvider>
        )
      );
    },
    close() {
      act(() => root.unmount());
      host.remove();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    },
  };
}

it('drags the percentage vertically, preserving the interval and a cancelled manual level', () => {
  const f = setup(1, undefined, true);
  try {
    const level = f.lane.querySelector<HTMLElement>(
      '[data-audio-id="gain"] [data-label-part="value"]'
    )!;
    const current = () => f.editor.originalRanges.find((item) => item.id === 'gain');
    f.send('pointerdown', 400, level);
    f.send('pointermove', 500, f.lane, 0, false, 0, -25);
    expect(level.textContent).toBe('75%');
    expect(current()).toMatchObject({ start: 1, end: 8, volume: 0.5 });
    f.send('pointercancel', 500);
    expect(level.textContent).toBe('50%');
    f.send('pointerdown', 400, level);
    f.send('pointermove', 200, f.lane, 0, false, 0, -70);
    f.send('pointerup', 100, f.lane, 0, false, 0, -75);
    expect(current()).toMatchObject({ start: 1, end: 8, volume: 1.25 });
    for (const [delta, volume] of [
      [250, 0],
      [-250, 2],
    ] as const) {
      f.send(
        'pointerdown',
        400,
        f.lane.querySelector('[data-audio-id="gain"] [data-audio-muted-level]') ?? level
      );
      f.send('pointermove', 400, f.lane, 0, false, 0, delta);
      f.send('pointerup', 400, f.lane, 0, false, 0, delta);
      expect(current()).toMatchObject({ start: 1, end: 8, volume });
    }
    const automatic = f.lane.querySelector<HTMLElement>(
      '[data-audio-id="mute:binding:0"] [data-audio-muted-level]'
    )!;
    f.send('pointerdown', 400, automatic);
    f.send('pointermove', 400, f.lane, 0, false, 0, -180);
    f.send('pointerup', 400, f.lane, 0, false, 0, -180);
    expect(f.editor.originalRanges.find((item) => item.id === 'mute:binding:0')?.volume).toBe(1);
  } finally {
    f.close();
  }
});

it('draws and moves a source gain range on the independent Freeze clock', () => {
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
  const f = setup(1, undefined, false, hold);
  try {
    const item = f.lane.querySelector<HTMLButtonElement>('button[data-audio-id="independent"]')!;
    expect(Number.parseFloat(item.style.left)).toBeCloseTo((7 / 12) * 100, 3);
    f.send('pointerdown', 625, item, 0, true);
    f.send('pointermove', 625 + 1000 / 12, f.lane, 0, true);
    f.send('pointerup', 625 + 1000 / 12, f.lane, 0, true);
    expect(f.editor.originalRanges[0]?.start).toBeCloseTo(8);
    expect(f.editor.originalRanges[0]?.end).toBeCloseTo(9);

    const waveformColumns = () => {
      const path = f.lane.querySelector('svg[data-ui="gallery.videoReview.waveform"] path');
      return [...(path?.getAttribute('d') ?? '').matchAll(/M([\d.]+)/gu)].map((bar) =>
        Number(bar[1])
      );
    };
    const continuous = waveformColumns();
    expect(continuous.some((x) => x > 35 && x < 49)).toBe(true);
    expect(Math.max(...continuous)).toBeLessThan(84);
    f.setEdits([{ ...hold, shiftAudio: true }]);
    const shifted = waveformColumns();
    expect(shifted.every((x) => x <= 35 || x >= 49)).toBe(true);
    expect(Math.max(...shifted)).toBeGreaterThan(99);
  } finally {
    f.close();
  }
});

it('puts overlapping source gain on separate rows and detaches linked coverage only after a real edit', () => {
  const f = setup(1, undefined, true);
  try {
    const items = f.lane.querySelectorAll<HTMLButtonElement>('button[data-audio-id]');
    expect(items).toHaveLength(3);
    expect(new Set([...items].map((item) => item.style.top)).size).toBe(3);
    expect(f.lane.style.height).toBe('108px');
    const take = f.lane.querySelector<HTMLButtonElement>('button[data-audio-id="mute:binding:0"]')!;
    f.send('pointerdown', 250, take);
    f.send('pointerup', 250);
    expect(f.editor.selectedOriginal?.origin).toBe('take');
    const captured = f.editor;
    act(() => {
      captured.addImported(
        createQuickEditAudioClip({
          id: 'music',
          assetId: 'new-music',
          timelineStart: 0,
          duration: 2,
          endMax: 10,
        }),
        'music'
      );
      captured.patchOriginal('mute:binding:0', { volume: 0.5 });
    });
    expect(f.editor.assets.get('new-music')).toBeDefined();
    expect(f.editor.originalRanges.find((item) => item.id === 'mute:binding:0')?.volume).toBe(0.5);
    // The current functional update retains the independently queued clip.
    act(() => f.editor.setSelectedId('music', 'music'));
    expect(f.editor.selected?.clip.assetId).toBe('new-music');
    f.send('pointerdown', 250, take);
    f.send('pointermove', 350);
    f.send('pointerup', 350);
    expect(f.editor.originalRanges.find((item) => item.id === 'mute:binding:0')).toMatchObject({
      id: 'mute:binding:0',
      origin: 'mute',
      start: 3,
      end: 6,
    });
    expect(f.editor.originalRanges.find((item) => item.id === 'gain')).toMatchObject({
      start: 1,
      end: 8,
      volume: 0.5,
    });
    act(() => f.editor.removeClip('voiceover', 'take'));
    expect(f.editor.originalRanges.some((item) => item.id === 'mute:binding:0')).toBe(true);
  } finally {
    f.close();
  }
});

it('draws in source time, trims both edges, cancels gestures and follows a linked speed mute', () => {
  const f = setup();
  try {
    f.send('pointermove', 50);
    f.send('pointerup', 50);
    f.send('pointerdown', 200, f.lane, 2);
    f.send('pointerup', 400);
    expect(f.onRange).not.toHaveBeenCalled();
    act(() => f.editor.setOriginalTool(true));
    f.send('pointerdown', 200);
    f.send('pointermove', 500);
    f.send('pointerup', 500);
    expect(f.editor.selectedOriginal).toMatchObject({ start: 2, end: 5, volume: 0.5 });
    const range = () =>
      f.host.querySelector<HTMLButtonElement>(
        '[data-ui="gallery.videoReview.originalAudioRange"]'
      )!;
    f.send('pointerdown', 350, range());
    act(() => range().click());
    f.send('pointerdown', 200, range().querySelector('[data-audio-edge="start"]')!);
    f.send('pointermove', 100);
    f.send('pointerup', 100);
    expect(f.editor.selectedOriginal!.start).toBe(1);
    f.send('pointerdown', 500, range().querySelector('[data-audio-edge="end"]')!);
    f.send('pointermove', 600);
    expect(f.host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe(
      'calc(60% - 0.5px)'
    );
    f.send('pointerup', 600);
    expect(f.host.querySelector('[data-resizing]')).toBeNull();
    expect(f.editor.selectedOriginal!.end).toBe(6);
    for (const cancel of ['pointercancel', 'lostpointercapture', 'Escape']) {
      f.send('pointerdown', 100, range().querySelector('[data-audio-edge="start"]')!);
      f.send('pointermove', 0);
      if (cancel === 'Escape')
        act(() =>
          document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'Escape' }))
        );
      else f.send(cancel, 0);
      expect(f.host.querySelector('[data-resizing]')).toBeNull();
      f.send('pointerup', 0);
      expect(f.editor.selectedOriginal!.start).toBe(1);
    }
    const linked = f.host.querySelector<HTMLButtonElement>(
      '[data-ui="gallery.videoReview.speedAudioMute"]'
    )!;
    f.send('pointerdown', 800, linked);
    act(() => linked.click());
    expect(f.onSelectSpeed).toHaveBeenCalledWith(expect.objectContaining({ id: 'speed' }));
    f.setBusy(true);
    f.send('pointerdown', 650);
    f.send('pointerup', 690);
    expect(range().disabled).toBe(true);
  } finally {
    f.close();
  }
});

it('requires the audio tool for drawing, ignores overlapping ranges and edits inspector gain', () => {
  const f = setup();
  try {
    f.send('pointerdown', 200);
    f.send('pointerup', 200);
    expect(f.onRange).not.toHaveBeenCalled();
    f.send('pointerdown', 500);
    f.send('pointermove', 200);
    f.send('pointerup', 200);
    expect(f.onRange).not.toHaveBeenCalled();
    expect(f.editor.selectedOriginal).toBeNull();
    act(() => f.editor.addOriginal({ kind: 'range', start: 2, end: 5 }));
    const id = f.editor.selectedOriginal!.id;
    act(() => {
      f.editor.addOriginal({ kind: 'range', start: 3, end: 4 });
      f.editor.patchOriginal(id, { end: 1 });
    });
    expect(f.editor.selectedOriginal).toMatchObject({ start: 2, end: 5 });
    expect(f.host.querySelector('.sniptale-toast-warning')?.textContent).toBe(
      translate('gallery.videoReview.originalAudioOverlap')
    );
    const change = (label: string, value: string) => {
      const input = f.host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
      expect(input).not.toBeNull();
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          input,
          value
        );
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      act(() =>
        input.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })
        )
      );
    };
    change(translate('gallery.videoReview.volume'), '150');
    expect(f.editor.selectedOriginal!.volume).toBe(1.5);
    const block = f.host.querySelector<HTMLElement>(
      '[data-ui="gallery.videoReview.originalAudioRange"]'
    )!;
    expect(block.textContent).toBe('150%');
    expect(block.classList.contains('review-timeline-item-cut')).toBe(false);
    expect(f.host.querySelector('[role="tab"][aria-controls$="-timing"]')).toBeNull();
    expect(
      f.host.querySelector(`input[aria-label="${translate('gallery.videoReview.rangeStart')}"]`)
    ).toBeNull();
    expect(
      f.host.querySelector(`input[aria-label="${translate('gallery.videoReview.rangeEnd')}"]`)
    ).toBeNull();
    f.send('pointerdown', 200, block.querySelector('[data-audio-edge="start"]')!);
    f.send('pointermove', 100);
    f.send('pointerup', 100);
    expect(f.editor.selectedOriginal).toMatchObject({ start: 1, end: 5, volume: 1.5 });
    f.send('pointerdown', 500, block.querySelector('[data-audio-edge="end"]')!);
    f.send('pointermove', 600);
    f.send('pointerup', 600);
    expect(f.editor.selectedOriginal).toMatchObject({ start: 1, end: 6, volume: 1.5 });
    const muteRange = f.host.querySelector<HTMLButtonElement>(
      `button[aria-label="${translate('gallery.videoReview.muteAudioRange')}"]`
    )!;
    expect(muteRange.disabled).toBe(false);
    act(() => muteRange.click());
    expect(f.editor.selectedOriginal!.volume).toBe(0);
    expect(muteRange.disabled).toBe(true);
    expect(block.textContent).toBe('');
    expect(block.classList.contains('review-timeline-item-cut')).toBe(true);
    expect(block.classList.contains('review-timeline-item-selected')).toBe(true);
    act(() =>
      f.host
        .querySelector<HTMLButtonElement>(
          `button[aria-label="${translate('gallery.videoReview.muteSourceAudio')}"]`
        )!
        .click()
    );
    expect(f.host.querySelector('[data-original-audio-lane] svg')?.getAttribute('style')).toContain(
      '0.2'
    );
    act(() =>
      f.host
        .querySelector<HTMLButtonElement>(
          `button[aria-label="${translate('gallery.videoReview.removeEdit')}"]`
        )!
        .click()
    );
    expect(f.editor.selectedOriginal).toBeNull();
  } finally {
    f.close();
  }
});

it('keeps the level and silence hint visible and restores volume only for the same range', () => {
  const f = setup();
  try {
    act(() => f.editor.addOriginal({ kind: 'range', start: 1, end: 2 }));
    const mixer = f.host.querySelector('.sniptale-disclosure-shell')!;
    const details = mixer.querySelector('details')!;
    const summary = details.querySelector('summary')!;
    expect(summary.textContent).toContain('50%');
    act(() => {
      summary.click();
      details.dispatchEvent(new Event('toggle'));
    });
    expect(details.open).toBe(false);
    const hint = translate('gallery.videoReview.audioRangeSpeedHint');
    expect(f.host.textContent).toContain(hint);
    expect(mixer.textContent).not.toContain(hint);

    act(() => f.editor.setDefaultOriginalVolume(0));
    act(() => f.editor.addOriginal({ kind: 'range', start: 3, end: 4 }));
    expect(details.open).toBe(false);
    expect(summary.textContent).toContain('0%');
    act(() => mixer.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!.click());
    expect(f.editor.selectedOriginal?.volume).toBe(1);
    expect(f.editor.originalRanges[0]!.volume).toBe(0.5);
    expect(summary.textContent).toContain('100%');
  } finally {
    f.close();
  }
});

it('keeps toolbar gain independent and edits an authored range after a cut hides it', () => {
  const f = setup();
  try {
    act(() => f.editor.addOriginal({ kind: 'range', start: 2, end: 4 }));
    const first = f.editor.selectedOriginal!;
    act(() => f.editor.setDefaultOriginalVolume(1.5));
    expect(f.editor.selectedOriginal?.volume).toBe(0.5);
    act(() => f.editor.addOriginal({ kind: 'range', start: 4, end: 6 }));
    expect(f.editor.selectedOriginal?.volume).toBe(1.5);
    act(() => f.editor.selectOriginal(first.id));
    f.setEdits([{ id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 }]);
    act(() => f.editor.patchOriginal(first.id, { volume: 0.75 }));
    expect(f.editor.selectedOriginal).toMatchObject({ id: first.id, volume: 0.75 });
    f.setEdits([]);
    expect(f.editor.selectedOriginal).toMatchObject({
      id: first.id,
      start: 2,
      end: 4,
      volume: 0.75,
    });
  } finally {
    f.close();
  }
});

it('explains rejected short and fully cut ranges without leaving the drawing tool', () => {
  const f = setup();
  try {
    act(() => f.editor.setOriginalTool(true));
    act(() => f.editor.addOriginal({ kind: 'range', start: 2, end: 2.005 }));
    expect(f.editor.selectedOriginal).toBeNull();
    expect(f.editor.originalTool).toBe(true);
    expect(f.host.querySelector('.sniptale-toast-warning')?.textContent).toBe(
      translate('gallery.videoReview.originalAudioTooShort')
    );
    f.setEdits([{ id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 }]);
    act(() => f.editor.addOriginal({ kind: 'range', start: 2, end: 4 }));
    expect(f.editor.selectedOriginal).toBeNull();
    expect(f.editor.originalTool).toBe(true);
    const toast = f.host.querySelector('.sniptale-toast-warning[role="status"]');
    expect(toast?.textContent).toBe(translate('gallery.videoReview.originalAudioCut'));
    expect(toast?.querySelector('button')).toBeNull();
  } finally {
    f.close();
  }
});

it('moves the range body without changing duration and bounds movement by neighbors', () => {
  const f = setup();
  try {
    act(() => f.editor.addOriginal({ kind: 'range', start: 2, end: 4 }));
    const id = f.editor.selectedOriginal!.id;
    act(() => f.editor.addOriginal({ kind: 'range', start: 6, end: 7 }));
    const range = f.host.querySelector('[data-ui="gallery.videoReview.originalAudioRange"]')!;
    f.send('pointerdown', 300, range);
    f.send('pointermove', 500);
    f.send('pointerup', 500);
    expect(f.editor.originalRanges.find((range) => range.id === id)).toMatchObject({
      id,
      start: 4,
      end: 6,
    });
    f.send('pointerdown', 500, range);
    f.send('pointermove', 950);
    f.send('pointerup', 950);
    expect(f.editor.originalRanges.find((range) => range.id === id)).toMatchObject({
      id,
      start: 4,
      end: 6,
    });
    f.send('pointerdown', 500, range);
    f.send('pointermove', 0);
    f.send('pointerup', 0);
    expect(f.editor.originalRanges.find((range) => range.id === id)).toMatchObject({
      id,
      start: 0,
      end: 2,
    });
  } finally {
    f.close();
  }
});

it('shows an audio placement warning without inserting messages into the track', () => {
  const f = setup();
  try {
    act(() => f.editor.addOriginal({ kind: 'range', start: 2, end: 5 }));
    act(() => f.editor.addOriginal({ kind: 'range', start: 3, end: 4 }));
    expect(f.host.querySelector('[data-original-audio-lane]')?.textContent).not.toContain(
      translate('gallery.videoReview.originalAudioOverlap')
    );
    expect(f.host.querySelector('.sniptale-toast-warning')?.textContent).toBe(
      translate('gallery.videoReview.originalAudioOverlap')
    );
  } finally {
    f.close();
  }
});

it('shows zero master volume as muted and restores actual playback through positive volume', () => {
  const f = setup();
  try {
    const control = f.host.querySelector<HTMLButtonElement>(
      '[data-track-controls] button[aria-pressed]'
    )!;
    const video = f.host.querySelector('video')!;
    const volume = f.host.querySelector<HTMLInputElement>(
      `input[aria-label="${translate('gallery.videoReview.sourceAudioVolume')}"]`
    );
    expect(volume).toBeNull();
    act(() => f.editor.setOriginal({ volume: 0 }));
    expect(video.muted).toBe(true);
    expect(control.getAttribute('aria-pressed')).toBe('false');
    act(() => f.editor.setOriginal({ volume: 0.4 }));
    expect(video.muted).toBe(false);
    expect(video.volume).toBe(0.4);
    act(() => control.click());
    expect(video.muted).toBe(true);
    act(() => f.editor.setOriginal({ volume: 0.7, muted: false }));
    expect(control.getAttribute('aria-pressed')).toBe('true');
    expect(video.muted).toBe(false);
    expect(video.volume).toBe(0.7);
    act(() => control.click());
    expect(control.title).toBe(translate('gallery.videoReview.restoreSourceAudio'));
    expect(f.lane.dataset['audioMuted']).toBe('true');
    act(() => control.click());
    expect(video.volume).toBe(0.7);
    expect(control.title).toBe(translate('gallery.videoReview.muteSourceAudio'));
    act(() => f.editor.setOriginal({ volume: 0 }));
    act(() => control.click());
    expect(video.muted).toBe(false);
    expect(video.volume).toBe(1);
    f.setBusy(true);
    act(() => control.click());
    expect(video.muted).toBe(false);
  } finally {
    f.close();
  }
});

it('renders legacy zero-volume snapshots as muted without changing document state', () => {
  const f = setup(0);
  try {
    const control = f.host.querySelector<HTMLButtonElement>(
      '[data-track-controls] button[aria-pressed]'
    )!;
    expect(control.getAttribute('aria-pressed')).toBe('false');
    expect(control.title).toBe(translate('gallery.videoReview.restoreSourceAudio'));
    expect(f.lane.dataset['audioMuted']).toBe('true');
    act(() => control.click());
    expect(f.host.querySelector('video')!.muted).toBe(false);
    expect(f.host.querySelector('video')!.volume).toBe(1);
  } finally {
    f.close();
  }
});

it('commits a source-gain gesture after delayed new-note admission', () => {
  let admit!: () => void;
  const f = setup(1, (action) => {
    admit = action;
  });
  try {
    act(() => f.editor.setOriginalTool(true));
    f.send('pointerdown', 200);
    f.setBusy(true);
    f.send('pointermove', 500);
    f.send('pointerup', 500);
    expect(f.editor.selectedOriginal).toBeNull();
    act(() => admit());
    expect(f.editor.selectedOriginal).toMatchObject({ start: 2, end: 5, volume: 0.5 });
  } finally {
    f.close();
  }
});

it('marks the whole muted source row without a dashed border while retaining the restore action', () => {
  const f = setup(0);
  try {
    const row = f.lane.closest('[data-review-track-muted]')!;
    const header = f.host.querySelector('[data-review-header-track="originalAudio"]')!;
    expect(row.getAttribute('data-review-track-muted')).toBe('true');
    expect(header.getAttribute('data-review-header-muted')).toBe('true');
    expect(f.lane.className).not.toContain('border-dashed');
    const restore = f.host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.restoreSourceAudio')}"]`
    )!;
    expect(restore.disabled).toBe(false);
    act(() => restore.click());
    expect(row.getAttribute('data-review-track-muted')).toBe('false');
    expect(header.getAttribute('data-review-header-muted')).toBe('false');
    expect(f.lane.className).not.toContain('border-dashed');
    const mute = f.host.querySelector<HTMLButtonElement>(
      `[aria-label="${translate('gallery.videoReview.muteSourceAudio')}"]`
    )!;
    act(() => mute.click());
    expect(row.getAttribute('data-review-track-muted')).toBe('true');
    expect(header.getAttribute('data-review-header-muted')).toBe('true');
    expect(f.lane.className).not.toContain('border-dashed');
  } finally {
    f.close();
  }
});

it('discards a gain draft and releases capture when the drawing tool is switched off', () => {
  const f = setup();
  try {
    f.lane.hasPointerCapture = vi.fn(() => true);
    act(() => f.editor.setOriginalTool(true));
    f.send('pointerdown', 100);
    f.send('pointermove', 300);
    act(() => f.editor.setOriginalTool(false));
    f.send('pointerup', 300);
    expect(f.editor.selectedOriginal).toBeNull();
    expect(f.onRange).not.toHaveBeenCalled();
    expect(f.lane.releasePointerCapture).toHaveBeenCalled();
  } finally {
    f.close();
  }
});

it('does not create gain automation from a deferred completed gesture after tool exit', () => {
  let admit!: () => void;
  const f = setup(1, (action) => {
    admit = action;
  });
  try {
    act(() => f.editor.setOriginalTool(true));
    f.send('pointerdown', 100);
    f.send('pointermove', 300);
    f.send('pointerup', 300);
    act(() => f.editor.setOriginalTool(false));
    act(() => admit());
    expect(f.editor.selectedOriginal).toBeNull();
    expect(f.onRange).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

it('snaps original-audio resize to edit edges and temporarily releases with Alt', () => {
  const f = setup();
  try {
    act(() => f.editor.addOriginal({ kind: 'range', start: 2, end: 5 }));
    const id = f.editor.originalRanges.find((range) => range.start === 2)!.id;
    const block = f.host.querySelector(`[data-audio-id="${id}"]`)!;
    f.send('pointerdown', 500, block.querySelector('[data-audio-edge="end"]')!);
    f.send('pointermove', 695);
    expect(f.host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe(
      'calc(70% - 0.5px)'
    );
    f.send('pointermove', 695, f.lane, 0, true);
    expect(f.host.querySelector<HTMLElement>('[data-resizing]')?.style.left).toBe(
      'calc(69.5% - 0.5px)'
    );
    f.send('pointermove', 695);
    f.send('pointerup', 695);
    expect(f.editor.originalRanges.find((range) => range.id === id)?.end).toBe(7);
  } finally {
    f.close();
  }
});

it('keeps original audio presentation asleep when the live editor only refreshes commands', () => {
  const f = setup();
  const hints = vi.spyOn(timelineHints, 'reviewTimelineHint');
  try {
    act(() => f.editor.addOriginal({ kind: 'range', start: 2, end: 4 }));
    hints.mockClear();
    f.setBusy(false);
    expect(hints).not.toHaveBeenCalled();
  } finally {
    hints.mockRestore();
    f.close();
  }
});

it('uses committed source-audio commands and excludes suspended replacements', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const original = { muted: false, volume: 1 };
  const first = vi.fn();
  const latest = vi.fn();
  const abandoned = vi.fn();
  const pending = new Promise<void>(() => {});
  function Suspend({ active }: { active: boolean }) {
    if (active) throw pending;
    return null;
  }
  const tree = (command: typeof first, suspended: boolean) => (
    <Suspense fallback="pending">
      <ReviewOriginalAudioTrack
        original={original}
        duration={10}
        busy={false}
        onOriginal={command}
      />
      <Suspend active={suspended} />
    </Suspense>
  );
  try {
    await act(async () => root.render(tree(first, false)));
    await act(async () => root.render(tree(latest, false)));
    await act(async () => startTransition(() => root.render(tree(abandoned, true))));
    const control = host.querySelector<HTMLButtonElement>(
      '[data-track-controls] button[aria-pressed]'
    )!;
    act(() => control.click());
    expect(latest).toHaveBeenCalledWith({ muted: true });
    expect(first).not.toHaveBeenCalled();
    expect(abandoned).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('refreshes source-audio presentation when original data, busy, density or projection changes', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  type Props = Parameters<typeof ReviewOriginalAudioTrack>[0];
  const original = {
    muted: false,
    volume: 1,
    ranges: [{ id: 'gain', start: 2, end: 4, volume: 0.5 }],
  };
  const base: Props = { original, duration: 10, busy: false, onOriginal: vi.fn() };
  const render = (overrides: Partial<Props>) =>
    act(() => root.render(<ReviewOriginalAudioTrack {...base} {...overrides} />));
  const hints = vi.spyOn(timelineHints, 'reviewTimelineHint');
  try {
    render({});
    for (const overrides of [
      { busy: true },
      { compact: true },
      { projection: createTrackProjection(10, []) },
      { original: { ...original, ranges: [{ id: 'gain', start: 3, end: 5, volume: 0.75 }] } },
    ]) {
      render({});
      hints.mockClear();
      render(overrides);
      expect(hints).toHaveBeenCalled();
    }
    expect(host.querySelector<HTMLElement>('[data-audio-id="gain"]')!.style.left).toBe('30%');
    expect(host.textContent).toContain('75%');
  } finally {
    act(() => root.unmount());
    host.remove();
    hints.mockRestore();
    vi.unstubAllGlobals();
  }
});
