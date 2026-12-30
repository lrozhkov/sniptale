// @vitest-environment jsdom
import { it, vi, expect } from 'vitest';
import { translate } from '../../platform/i18n';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { editSequence } from '../../features/video/review/montage/commands';
import { SequenceJoinInspector, SequenceJoinMarkers, trackSeams } from './sequence-join';
import type { Controls } from './sequence-controls';

const id = () => crypto.randomUUID();
const trackId = 'screen';
const split = editSequence(
  sequenceFixture(),
  { kind: 'split', clipId: 'a1', time: 6, trackId },
  id
);
const track = split.tracks[0]!;

it('offers keyboard focus only at shared edges, including a closed cut and excluding background', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const select = vi.fn();
  const controls = { duration: 12, select, focus: {} } as unknown as Controls;
  try {
    await act(async () => root.render(<SequenceJoinMarkers controls={controls} track={track} />));
    const marker = host.querySelector('button')!;
    expect(marker.tabIndex).toBe(0);
    marker.click();
    expect(select).toHaveBeenCalledWith({ trackId, clipId: track.clips[1]!.id, leftId: 'a1' }, 6);
    for (const mode of ['background', 'ripple'] as const) {
      const cut = editSequence(
        sequenceFixture(),
        { kind: 'cut', trackId, mode, range: { start: 3, end: 4 } },
        id
      );
      expect(trackSeams(cut.tracks[0]!)).toHaveLength(mode === 'background' ? 0 : 1);
    }
    const gap = editSequence(
      split,
      { kind: 'trim', trackId, clipId: 'a1', edge: 'end', sourceTime: 5 },
      id
    );
    expect(trackSeams(gap.tracks[0]!)).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('previews both sides and only publishes a transition for a current seam', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  const capture = vi.fn().mockReturnValue({ document: { sequence: split } });
  const isCurrent = vi.fn(() => true),
    commitSequence = vi.fn(),
    previewJoin = vi.fn();
  const controls = {
    sequence: split,
    commands: { capture, isCurrent },
    resource: { session: { commitSequence } },
    previewJoin,
  } as unknown as Controls;
  const seam = trackSeams(track)[0]!;
  let commit!: () => Promise<boolean>;
  try {
    act(() =>
      root.render(
        <SequenceJoinInspector
          controls={controls}
          track={track}
          seam={seam}
          Fields={({ onChange }) => {
            commit = () => onChange(null);
            return null;
          }}
        />
      )
    );
    const fades = host.querySelectorAll('.review-inspector-columns > [data-clip-fade]');
    expect(Array.from(fades, (el) => el.getAttribute('data-clip-fade'))).toEqual(['end', 'start']);
    const preview = translate('gallery.videoReview.sequencePreviewJoin');
    host.querySelector<HTMLButtonElement>(`button[aria-label="${preview}"]`)!.click();
    expect(previewJoin).toHaveBeenCalledWith(5.5, 6.5);
    capture.mockReturnValueOnce({ document: { sequence: sequenceFixture() } });
    expect(await commit()).toBe(false);
    expect(commitSequence).not.toHaveBeenCalled();
    commitSequence.mockRejectedValueOnce(new Error('stale'));
    await act(async () => {
      expect(await commit()).toBe(false);
    });
    expect(host.querySelector('[role=alert]')).toBeTruthy();
    await act(async () => {
      expect(await commit()).toBe(true);
    });
    expect(host.querySelector('[role=alert]')).toBeNull();
    const [command, guard] = commitSequence.mock.lastCall!;
    expect(command).toEqual({
      kind: 'join',
      trackId,
      leftId: 'a1',
      rightId: track.clips[1]!.id,
      settings: null,
    });
    isCurrent.mockReturnValue(false);
    expect(guard.available()).toBe(false);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

import { ClipFadeField } from './sequence-join';

it.each(['start', 'end'] as const)('previews and disables the free %s fade', (edge) => {
  const host = document.createElement('div'),
    root = createRoot(host);
  const apply = vi.fn(),
    previewJoin = vi.fn();
  const controls = { apply, previewJoin } as unknown as Controls;
  const clip = { ...track.clips[0]!, fadeIn: 1, fadeOut: 1 };
  try {
    act(() =>
      root.render(
        <ClipFadeField
          controls={controls}
          clip={clip}
          edge={edge}
          track={{ ...track, clips: [clip] }}
        />
      )
    );
    const label = translate(
      edge === 'start' ? 'gallery.videoReview.clipFadeIn' : 'gallery.videoReview.clipFadeOut'
    );
    expect(host.querySelector('[role=group]')?.getAttribute('aria-label')).toBe(label);
    host
      .querySelector<HTMLButtonElement>(
        '[aria-label="' + translate('gallery.videoReview.clipFadePreview') + '"]'
      )!
      .click();
    expect(previewJoin.mock.calls[0]).toEqual(edge === 'start' ? [0, 1.5] : [4.5, 6]);
    host.querySelector<HTMLButtonElement>('[role=radio][aria-checked=false]')!.click();
    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'clip-fade', edge, seconds: 0 })
    );
  } finally {
    act(() => root.unmount());
  }
});

it('names each joined edge by its caption and opens the corresponding seam', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const select = vi.fn();
  const controls = { select } as unknown as Controls;
  const left = track.clips[0]!;
  const right = track.clips[1]!;
  const join = {
    leftId: left.id,
    rightId: right.id,
    settings: { type: 'dissolve' as const, before: 0.4, after: 0.4 },
  };
  const joined = { ...track, joins: [join] };
  try {
    act(() =>
      root.render(
        <>
          <ClipFadeField controls={controls} track={joined} clip={left} edge="end" />
          <ClipFadeField controls={controls} track={joined} clip={right} edge="start" />
        </>
      )
    );
    const buttons = host.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]!.textContent).toContain(translate('gallery.videoReview.clipFadeOut'));
    expect(buttons[1]!.textContent).toContain(translate('gallery.videoReview.clipFadeIn'));
    for (const button of buttons) {
      expect(button.getAttribute('aria-label')).toBe(button.textContent);
      expect(button.title).toBe(translate('gallery.videoReview.clipFadeJoin'));
      button.click();
      expect(select).toHaveBeenLastCalledWith({ trackId, clipId: right.id, leftId: left.id }, 6);
    }
    expect(select).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
  }
});
