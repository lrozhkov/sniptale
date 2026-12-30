// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { anchorReviewVisual } from '../../features/video/review/visual-anchor';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { ReviewKeyframeMarkers, projectReviewShapeOverviewKeys } from './keyframe-markers';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(node);
  });
  return host;
}

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  host?.remove();
  host = null;
});

describe('ReviewKeyframeMarkers', () => {
  it('aligns boundary, interior, and secondary markers on one top rail with symmetric narrow-end split', () => {
    const onSelect = vi.fn();
    const container = mount(
      <ReviewKeyframeMarkers
        pillSelected
        dataAttr="property-key"
        verticalBand="top"
        onSelect={onSelect}
        markers={[
          {
            id: 'start',
            positionPercent: 0,
            label: 'Opacity · 0.0',
            title: 'Opacity · 0.0',
            selected: true,
            draggable: false,
            boundary: 'start',
          },
          {
            id: 'secondary',
            positionPercent: 40,
            label: 'Width · 2.0',
            title: 'Width · 2.0',
            selected: false,
            secondary: true,
            draggable: false,
          },
          {
            id: 'interior',
            positionPercent: 85,
            label: 'Opacity · 4.2',
            title: 'Opacity · 4.2',
            selected: false,
            draggable: true,
          },
          {
            id: 'end',
            positionPercent: 100,
            label: 'Opacity · 5.0',
            title: 'Opacity · 5.0',
            selected: false,
            draggable: false,
            boundary: 'end',
          },
        ]}
      />
    );

    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-property-key]')
    );
    expect(buttons).toHaveLength(4);
    const [startBtn, secondaryBtn, interiorBtn, endBtn] = buttons as [
      HTMLButtonElement,
      HTMLButtonElement,
      HTMLButtonElement,
      HTMLButtonElement,
    ];

    for (const button of buttons) {
      const tokens = button.className.split(/\s+/);
      expect(tokens).toContain('-top-1.5');
      expect(tokens).toContain('h-5');
      expect(tokens).not.toContain('-translate-y-1/2');
      expect(tokens).not.toContain('bottom-0');
      expect(tokens).not.toContain('translate-y-1/2');
      expect(button.dataset['keyframeBand']).toBe('top');
    }

    expect(interiorBtn.querySelector('span')?.classList.contains('size-2.5')).toBe(true);
    expect(secondaryBtn.querySelector('span')?.classList.contains('size-2')).toBe(true);
    expect(startBtn.classList.contains('max-h-[calc(50%+4px)]')).toBe(true);
    expect(endBtn.classList.contains('max-h-[calc(50%+4px)]')).toBe(true);
    expect(secondaryBtn.classList.contains('max-h-[calc(50%+4px)]')).toBe(false);
    expect(interiorBtn.classList.contains('max-h-[calc(50%+4px)]')).toBe(false);
    expect(startBtn.style.left).toBe('0%');
    expect(secondaryBtn.style.left).toBe('40%');
    expect(interiorBtn.style.left).toBe('85%');
    expect(endBtn.style.left).toBe('100%');

    expect(startBtn.className.split(/\s+/)).toContain('z-30');
    expect(endBtn.className.split(/\s+/)).toContain('z-30');
    expect(secondaryBtn.className.split(/\s+/)).toContain('z-20');
    expect(interiorBtn.className.split(/\s+/)).toContain('z-20');

    expect(startBtn.dataset['focusBoundaryMark']).toBe('start');
    expect(startBtn.dataset['focusBoundarySelected']).toBe('true');
    expect(endBtn.dataset['focusBoundaryMark']).toBe('end');
    expect(secondaryBtn.dataset['keyframeSecondary']).toBe('true');

    expect(startBtn.style.cursor).toBe('grab');
    expect(secondaryBtn.style.cursor).toBe('grab');
    expect(interiorBtn.style.cursor).toBe('grab');
    expect(endBtn.style.cursor).toBe('grab');

    // Only the end-edge marker splits to the symmetric bottom-0 rail on ultra-narrow pills.
    expect(endBtn.className.split(/\s+/)).toContain('@max-[20px]/keyframes:top-auto');
    expect(endBtn.className.split(/\s+/)).toContain('@max-[20px]/keyframes:bottom-0');
    for (const button of [startBtn, secondaryBtn, interiorBtn]) {
      expect(button.className).not.toContain('@max-[20px]/keyframes:bottom-0');
    }
  });

  it('matches vertical and narrow end-edge geometry across overview and boundary states', () => {
    const onSelect = vi.fn();
    // Unselected hover overview omits `boundary` and uses clamped end target (~99.9999%).
    const container = mount(
      <ReviewKeyframeMarkers
        pillSelected={false}
        dataAttr="property-key"
        verticalBand="top"
        onSelect={onSelect}
        markers={[
          {
            id: 'overview:start',
            positionPercent: 0,
            label: 'Opacity · 0.0',
            title: 'Opacity · 0.0',
            selected: false,
            secondary: true,
            draggable: false,
          },
          {
            id: 'overview:end',
            positionPercent: 99.9999,
            label: 'Opacity · 5.0',
            title: 'Opacity · 5.0',
            selected: false,
            secondary: true,
            draggable: false,
          },
        ]}
      />
    );

    const [hoverStart, hoverEnd] = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-property-key]')
    ) as [HTMLButtonElement, HTMLButtonElement];

    expect(hoverStart.className.split(/\s+/)).toContain('-top-1.5');
    expect(hoverStart.className.split(/\s+/)).toContain('h-5');
    expect(hoverStart.className.split(/\s+/)).toContain('max-h-[calc(50%+4px)]');
    expect(hoverStart.className.split(/\s+/)).toContain('group-hover/pill:opacity-100');
    expect(hoverStart.dataset['keyframeBand']).toBe('top');
    expect(hoverStart.className).not.toContain('@max-[20px]/keyframes:bottom-0');

    expect(hoverEnd.className.split(/\s+/)).toContain('-top-1.5');
    expect(hoverEnd.className.split(/\s+/)).toContain('h-5');
    expect(hoverEnd.className.split(/\s+/)).toContain('max-h-[calc(50%+4px)]');
    expect(hoverEnd.className.split(/\s+/)).toContain('@max-[20px]/keyframes:top-auto');
    expect(hoverEnd.className.split(/\s+/)).toContain('@max-[20px]/keyframes:bottom-0');
    expect(hoverEnd.dataset['keyframeBand']).toBe('top');
  });

  it('preserves pointerdown drag isolation, click suppression, and keyboard navigation', () => {
    const onSelect = vi.fn();
    const parentPointerDown = vi.fn();
    const suppressClickIdRef = { current: 'interior' as string | null };
    const container = mount(
      <div onPointerDown={parentPointerDown}>
        <ReviewKeyframeMarkers
          pillSelected
          dataAttr="focus-key"
          verticalBand="top"
          onSelect={onSelect}
          suppressClickIdRef={suppressClickIdRef}
          markers={[
            {
              id: 'start',
              positionPercent: 0,
              label: 'Start',
              title: 'Start',
              selected: false,
              draggable: false,
              boundary: 'start',
            },
            {
              id: 'interior',
              positionPercent: 50,
              label: 'Key 1',
              title: 'Key 1',
              selected: false,
              draggable: true,
            },
            {
              id: 'secondary',
              positionPercent: 80,
              label: 'Other',
              title: 'Other',
              selected: false,
              secondary: true,
              draggable: false,
            },
          ]}
        />
      </div>
    );

    const [startBtn, interiorBtn, secondaryBtn] = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-focus-key]')
    ) as [HTMLButtonElement, HTMLButtonElement, HTMLButtonElement];

    // Boundary and non-draggable secondary markers stop pointerdown so they never drag the pill.
    act(() => {
      startBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      secondaryBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(parentPointerDown).not.toHaveBeenCalled();

    // Draggable interior markers bubble pointerdown to the parent drag handler.
    act(() => {
      interiorBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(parentPointerDown).toHaveBeenCalledOnce();

    // Suppressed click (after drag) is ignored once and clears the ref; next click selects.
    suppressClickIdRef.current = 'interior';
    act(() => {
      interiorBtn.click();
    });
    expect(onSelect).not.toHaveBeenCalled();
    expect(suppressClickIdRef.current).toBeNull();
    act(() => {
      interiorBtn.click();
    });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('interior');

    // Keyboard arrow navigation moves focus across sibling markers and Enter selects.
    startBtn.focus();
    act(() => {
      startBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(document.activeElement).toBe(interiorBtn);
    act(() => {
      interiorBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelect).toHaveBeenLastCalledWith('interior');
  });

  it('merges coincident cross-property shape keys into one overview bucket without duplicates', () => {
    const clip = {
      ...createReviewRectangle(2, 6, 0),
      keys: {
        opacity: [
          { id: 'op-0', at: 0, value: 1, transition: 'linear' as const },
          { id: 'op-2', at: 2, value: 0.5, transition: 'linear' as const },
        ],
        width: [
          { id: 'w-0', at: 0.0004, value: 0.4, transition: 'linear' as const },
          { id: 'w-4', at: 4, value: 0.6, transition: 'linear' as const },
        ],
      },
    };
    const buckets = projectReviewShapeOverviewKeys(clip);
    expect(buckets).toHaveLength(3);
    expect(buckets[0]!.fields).toEqual(['opacity', 'width']);
    expect(buckets[0]!.at).toBe(0);
    expect(buckets[0]!.target).toBe(2);
    expect(buckets[1]!.fields).toEqual(['opacity']);
    expect(buckets[1]!.target).toBe(4);
    expect(buckets[2]!.fields).toEqual(['width']);
    expect(buckets[2]!.target).toBeCloseTo(6, 5);
  });

  it('keeps both endpoints and locked interior keys selectable without starting a drag', () => {
    const onSelect = vi.fn();
    const parentPointerDown = vi.fn();
    const container = mount(
      <div onPointerDown={parentPointerDown}>
        <ReviewKeyframeMarkers
          pillSelected
          dataAttr="property-key"
          verticalBand="top"
          onSelect={onSelect}
          markers={[
            {
              id: 'boundary-default',
              positionPercent: 0,
              label: 'Opacity · 0.0',
              title: 'Opacity · 0.0',
              selected: false,
              boundary: 'start',
            },
            {
              id: 'interior-locked',
              positionPercent: 40,
              label: 'Opacity · 1.6',
              title: 'Opacity · 1.6',
              selected: false,
              draggable: false,
            },
            {
              id: 'boundary-draggable',
              positionPercent: 100,
              label: 'Opacity · 4.0',
              title: 'Opacity · 4.0',
              selected: true,
              draggable: true,
              boundary: 'end',
            },
          ]}
        />
      </div>
    );

    const [boundaryDefaultBtn, interiorLockedBtn, boundaryDraggableBtn] = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-property-key]')
    ) as [HTMLButtonElement, HTMLButtonElement, HTMLButtonElement];

    // Implicitly non-draggable boundary and explicitly non-draggable interior stop pointerdown.
    expect(boundaryDefaultBtn.dataset['focusBoundaryMark']).toBe('start');
    expect(boundaryDefaultBtn.style.cursor).toBe('grab');
    expect(boundaryDefaultBtn.className.split(/\s+/)).toContain('z-30');

    expect(interiorLockedBtn.dataset['focusBoundaryMark']).toBeUndefined();
    expect(interiorLockedBtn.style.cursor).toBe('grab');
    expect(interiorLockedBtn.className.split(/\s+/)).toContain('z-20');

    act(() => {
      boundaryDefaultBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      interiorLockedBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(parentPointerDown).not.toHaveBeenCalled();

    // The endpoint remains fixed even when a caller supplies a move handler.
    expect(boundaryDraggableBtn.dataset['focusBoundaryMark']).toBe('end');
    expect(boundaryDraggableBtn.style.cursor).toBe('grab');
    expect(boundaryDraggableBtn.className.split(/\s+/)).toContain('z-30');

    act(() => {
      boundaryDraggableBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(parentPointerDown).not.toHaveBeenCalled();
    act(() => boundaryDraggableBtn.click());
    expect(onSelect).toHaveBeenCalledWith('boundary-draggable');
  });
});

it('places a shape marker on the recorded sample after removing the authored speed ramp', () => {
  const ramp = SpeedRamp.create(
    { sourceStart: 0, sourceEnd: 4, curve: 'smooth', inSeconds: 1, outSeconds: 1 },
    { mode: 'speed', rate: 2 }
  );
  const shape = anchorReviewVisual(
    {
      ...createReviewRectangle(0, 2, 0),
      keys: { opacity: [{ id: 'fade', at: 0.5, value: 0.25, transition: 'linear' as const }] },
    },
    [
      {
        sourceStart: 0,
        sourceEnd: 4,
        resultStart: 0,
        resultEnd: 2.5,
        kind: 'speed',
        rate: 2,
        ramp: ramp.window(0, 4),
      },
    ]
  );
  const keys = projectReviewShapeOverviewKeys(shape, buildReviewTimeMap(4, []));
  expect(keys).toMatchObject([{ at: 0.5, target: 0.59375 }]);
});
