// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AudioFadeHandles } from './sequence-fades';

it('keeps the edited edge until acknowledgement and restores a refused fade', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const change = vi.fn<(field: string, value: number, refuse: () => void) => void>();
  const draw = (owner: object, fadeIn: number) =>
    act(() => {
      root.render(
        <AudioFadeHandles
          duration={6}
          owner={owner}
          fades={{ fadeIn, fadeOut: 1 }}
          editable
          selected
          change={change}
        />
      );
    });
  const edge = (name: string) =>
    host.querySelector<HTMLButtonElement>('[data-fade-edge="' + name + '"]')!;
  const value = (name: string) => Number(edge(name).getAttribute('aria-valuenow'));
  const key = (name: string, key: string) =>
    act(() => {
      edge(name).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
    });
  try {
    const owner = {};
    draw(owner, 1);
    key('start', 'ArrowRight');
    expect(change).toHaveBeenCalledWith('fadeIn', 1.01, expect.any(Function));
    draw(owner, 1);
    expect(value('start')).toBe(1.01);
    act(() => change.mock.calls[0]![2]());
    expect(value('start')).toBe(1);
    key('end', 'ArrowLeft');
    expect(value('end')).toBe(1.01);
    draw({}, 2);
    expect(value('start')).toBe(2);
    expect(value('end')).toBe(1);
  } finally {
    act(() => root.unmount());
  }
});

import { ClipFades } from './sequence-fades';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import type { Controls } from './use-sequence-controls';
import { useReviewResizeBoundary } from './timeline-resize-guide';
vi.mock('./timeline-resize-guide', () => ({ useReviewResizeBoundary: vi.fn() }));

it.each(['start', 'end'])('previews the %s ramp and commits only a released drag', (edge) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'),
    root = createRoot(host);
  const clip = sequenceFixture(6).tracks[0]!.clips[0]!;
  const apply = vi.fn();
  const controls = {
    apply,
    motion: { busy: () => false },
    focus: { frameRate: 30 },
  } as unknown as Controls;
  const field = edge === 'start' ? 'fadeIn' : 'fadeOut';
  try {
    act(() =>
      root.render(
        <div data-review-clip-target>
          <ClipFades
            clip={{ ...clip, fadeIn: 1, fadeOut: 1 }}
            controls={controls}
            trackId="screen"
            editable
            selected
            seamStart
            seamEnd
            joinedStart={undefined}
            joinedEnd={undefined}
            fades={{ fadeIn: 1, fadeOut: 1 }}
          />
        </div>
      )
    );
    const node = host.querySelector<HTMLButtonElement>('[data-fade-edge="' + edge + '"]')!;
    node.setPointerCapture = vi.fn();
    node.hasPointerCapture = () => true;
    node.releasePointerCapture = vi.fn();
    node.parentElement!.closest('[data-review-clip-target]')!.getBoundingClientRect = () =>
      new DOMRect(0, 0, 600, 40);
    const fire = (type: string, clientX: number) =>
      act(() => {
        node.dispatchEvent(
          Object.assign(new MouseEvent(type, { bubbles: true, clientX }), { pointerId: 1 })
        );
      });
    const to = edge === 'start' ? 300 : 100;
    fire('pointerdown', 200);
    fire('pointermove', to);
    fire('pointercancel', to);
    expect(apply).not.toHaveBeenCalled();
    fire('pointerdown', 200);
    let next!: FrameRequestCallback;
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      next = fn;
      return 1;
    });
    fire('pointermove', to);
    act(() => next(10));
    expect(node.getAttribute('aria-valuenow')).toBe('2');
    expect(vi.mocked(useReviewResizeBoundary).mock.lastCall?.[4]).toMatchObject({
      edge,
      clip: { [field]: 2 },
    });
    fire('pointerup', to);
    expect(apply.mock.lastCall?.[0]).toMatchObject({ edge, seconds: 2 });
    fire('click', to);
    fire('dblclick', to);
    expect(apply.mock.lastCall?.[0]).toMatchObject({ edge, seconds: 0 });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
