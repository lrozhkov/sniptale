// @vitest-environment jsdom
import {
  BorderAppearanceFields,
  type BorderAppearancePatch,
} from '../../ui/focus-appearance/border';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { ReviewDetails } from './controls';
import {
  createQuickEditBorder,
  parseQuickEditBorder,
} from '../../features/video/project/scene/focus-appearance';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewBorderAnimation } from './border-inspector';

import {
  createQuickEditZoomRegion,
  updateQuickEditZoomRegion,
} from '../../features/video/review/advanced/zoom';

vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const field = (name: string, scope: ParentNode = host) =>
  scope.querySelector<HTMLInputElement>(`[aria-label="gallery.videoReview.${name}"]`)!;
const hold = () =>
  [...host.querySelectorAll('fieldset')].find(
    (node) =>
      node.closest('details')?.querySelector('summary h4')?.textContent ===
      'gallery.videoReview.borderHold'
  )!;
async function input(node: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function enter(node: HTMLInputElement, value: string) {
  await input(node, value);
  await act(async () =>
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  );
}
async function choose(label: string, option: string, scope: ParentNode = host) {
  const direct = (key: string) =>
    scope.querySelector<HTMLButtonElement>(`[title="gallery.videoReview.${key}"]`)!;
  const reveal = option.startsWith('borderDraw')
    ? 'borderDrawing'
    : option.startsWith('borderErase')
      ? 'borderErasing'
      : option.startsWith('borderRotate')
        ? 'borderRotation'
        : option;
  const control = direct(reveal);
  expect(control).not.toBeNull();
  expect(control.closest('[role="group"]')?.getAttribute('aria-label')).toBe(
    `gallery.videoReview.${label}`
  );
  await act(async () => control.click());
  expect(document.querySelector('[role="option"]')).toBeNull();
  if (
    option.startsWith('borderDraw') ||
    option.startsWith('borderErase') ||
    option.startsWith('borderRotate')
  )
    await act(async () =>
      direct(
        option.includes('Counterclockwise') ? 'borderCounterclockwise' : 'borderClockwise'
      ).click()
    );
}
async function editExact(name: string, value: string, cancel = false) {
  if (field(name).type === 'range') {
    const pencil = host.querySelector<HTMLButtonElement>(
      `button[aria-label="gallery.videoReview.${name}"]`
    )!;
    await act(async () => pencil.click());
  }
  const node = field(name);
  if (!cancel) return enter(node, value);
  await input(node, value);
  act(() => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
}

it('keeps the leading stroke choice inline with accessible, selected samples', async () => {
  const change = vi.fn();
  act(() =>
    root.render(
      <InspectorLayout>
        <BorderAppearanceFields
          Details={ReviewDetails}
          preferenceId="gallery.videoReview.borderPreciseArea"
          value={createQuickEditBorder()}
          renderStroke={(choice) => choice}
          onChange={change}
        />
      </InspectorLayout>
    )
  );
  const style = field('borderStyle');
  const row = style.closest('.sniptale-parameter-row');
  expect(host.querySelector('.sniptale-parameter-row')).toBe(row);
  expect(row?.getAttribute('data-layout')).toBe('inline');
  expect(style.getAttribute('data-icon-only')).toBe('true');
  expect(style.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toBe(
    'gallery.videoReview.borderStyle_solid'
  );
  await choose('borderStyle', 'borderStyle_dashed');
  expect(change).toHaveBeenCalledWith(expect.objectContaining({ style: 'dashed' }));
});

it('edits stroke style and clamped source area without changing unrelated appearance', async () => {
  let value = createQuickEditBorder();
  const preview = vi.fn();
  const change = vi.fn((patch: BorderAppearancePatch) => {
    value = { ...value, ...patch, area: { ...value.area, ...patch.area } };
    render();
  });
  const render = () =>
    root.render(
      <BorderAppearanceFields
        Details={ReviewDetails}
        preferenceId="gallery.videoReview.borderPreciseArea"
        value={value}
        onChange={change}
        onPreview={preview}
      />
    );
  act(render);
  await choose('borderStyle', 'borderStyle_dashed');
  await choose('borderStyle', 'borderStyle_dotted');
  await choose('borderStyle', 'borderStyle_solid');
  for (const [label, next] of [
    ['focusAreaX', '10'],
    ['focusAreaY', '20'],
    ['focusAreaWidth', '60'],
    ['focusAreaHeight', '70'],
    ['focusRoundness', '20'],
  ] as const)
    await enter(field(label), next);
  expect(value).toMatchObject({
    style: 'solid',
    width: 3,
    roundness: 0.2,
    area: { x: 0.1, y: 0.2, width: 0.6, height: 0.7 },
  });
  expect(host.querySelector('[aria-label="gallery.videoReview.focusRoundness range"]')).toBeNull();
  const increaseRoundness = field('focusRoundness')
    .closest('[data-ui="shared.ui.compact-inspector.numeric-value-field"]')!
    .querySelector<HTMLButtonElement>('[aria-label="shared.ui.numericIncrease"]')!;
  act(() => increaseRoundness.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(preview).toHaveBeenLastCalledWith({ roundness: 0.21 });
  act(() => window.dispatchEvent(new MouseEvent('pointercancel')));
  expect(value.roundness).toBe(0.2);
  await editExact('focusAreaWidth', '100');
  expect(value.area).toMatchObject({ x: 0, width: 1 });
  const count = change.mock.calls.length;
  await editExact('focusAreaWidth', '20', true);
  expect(change).toHaveBeenCalledTimes(count);
  expect(preview).toHaveBeenLastCalledWith(null);
});

it('uses source-time coupled duration budgets and exposes rotation speed only when needed', async () => {
  let region = {
    ...createQuickEditZoomRegion({ id: 'border', at: 0, duration: 10, endMax: 10 }),
    sourceAnchor: { start: 2, end: 4 },
    border: { ...createQuickEditBorder(), style: 'dashed' as const },
  };
  const preview = vi.fn();
  const change = vi.fn((patch: Parameters<typeof updateQuickEditZoomRegion>[2]) => {
    region = updateQuickEditZoomRegion([region], region.id, patch)[0]! as typeof region;
    render();
  });
  const render = () =>
    root.render(<ReviewBorderAnimation region={region} onChange={change} onPreview={preview} />);
  act(render);
  const phases = () => [...host.querySelectorAll('fieldset')].filter((node) => node !== hold());
  expect([...host.querySelectorAll('summary h4')].map((node) => node.textContent)).toEqual([
    'gallery.videoReview.zoomTransitionIn',
    'gallery.videoReview.borderHold',
    'gallery.videoReview.zoomTransitionOut',
  ]);
  const columns = host.querySelectorAll('.review-inspector-section-column');
  expect(columns).toHaveLength(2);
  expect(columns[0]!.contains(phases()[0]!)).toBe(true);
  expect(columns[0]!.contains(hold())).toBe(true);
  expect(columns[1]!.contains(phases()[1]!)).toBe(true);
  await choose('focusReveal', 'borderDraw', phases()[0]);
  await choose('focusReveal', 'borderErase', phases()[1]);
  expect(region.border).toMatchObject({ reveal: 'draw', exitReveal: 'erase' });
  await choose('focusReveal', 'borderDrawCounterclockwise', phases()[0]);
  await choose('focusReveal', 'borderEraseCounterclockwise', phases()[1]);
  expect(region.border).toMatchObject({ reveal: 'draw-ccw', exitReveal: 'erase-ccw' });
  await enter(field('zoomTransitionDuration', phases()[0]), '9');
  expect(region.enter.duration).toBe(1.7);
  expect(region.enter.duration + region.exit.duration).toBe(2);
  expect(phases()[0]!.querySelector('input[type="range"]')).toBeNull();
  await enter(field('zoomTransitionDuration', phases()[0]), '0.5');
  expect(region.enter.duration).toBe(0.5);
  const exitDuration = field('zoomTransitionDuration', phases()[1]);
  await input(exitDuration, '0.7');
  act(() =>
    exitDuration.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
  expect(region.exit.duration).toBe(0.3);
  await choose('focusReveal', 'borderAppear', phases()[0]);
  await choose('focusReveal', 'borderDisappear', phases()[1]);
  expect(region.enter.type).toBe('none');
  expect(region.exit.type).toBe('none');
  expect(field('zoomTransitionDuration', phases()[0])).toBeNull();
  expect(field('zoomTransitionDuration', phases()[1])).toBeNull();
  await choose('focusReveal', 'focusFade', phases()[0]);
  expect(field('zoomTransitionDuration', phases()[0]).disabled).toBe(false);
  expect(field('zoomTransitionDuration', phases()[1])).toBeNull();
  await choose('focusReveal', 'focusFade', phases()[1]);
  expect(field('zoomTransitionDuration', phases()[1]).disabled).toBe(false);
  expect(region.border).toMatchObject({ reveal: 'fade', exitReveal: 'fade' });
  expect(field('borderSpeed')).toBeNull();
  await choose('focusReveal', 'borderRotateClockwise', hold());
  expect(field('borderSegmentPercent').value).toBe('100');
  await editExact('borderSegmentPercent', '35');
  expect(region.border.segmentPercent).toBe(35);
  await editExact('borderSegmentPercent', '50', true);
  expect(region.border.segmentPercent).toBe(35);
  expect(preview).toHaveBeenLastCalledWith(null);
  await editExact('borderSegmentPercent', 'abc');
  expect(region.border.segmentPercent).toBe(35);
  await editExact('borderSegmentPercent', '200');
  expect(region.border.segmentPercent).toBe(100);
  await editExact('borderSegmentPercent', '1');
  expect(region.border.segmentPercent).toBe(1);
  await editExact('borderSpeed', '4');
  expect(region.border.period).toBe(0.5);
  await editExact('borderSpeed', '1', true);
  expect(region.border.period).toBe(0.5);
  await editExact('borderSpeed', 'abc');
  expect(region.border.period).toBe(0.5);
  await editExact('borderSpeed', '0');
  expect(region.border.period).toBe(20);
  await editExact('borderSpeed', '4');
  expect(region.border.period).toBe(0.5);
  await editExact('borderSpeed', '0.1');
  expect(region.border.period).toBe(20);
  await choose('focusReveal', 'borderRotateCounterclockwise', hold());
  expect(region.border.motion).toBe('counterclockwise');
  await choose('focusReveal', 'borderPulse', hold());
  expect(region.border.motion).toBe('pulse');
  expect(field('borderSegmentPercent')).toBeNull();
  expect(preview).toHaveBeenLastCalledWith(null);
  await choose('focusReveal', 'borderRipple', hold());
  expect(region.border.motion).toBe('ripple');
  expect(field('borderSegmentPercent')).toBeNull();
  await choose('focusReveal', 'borderStill', hold());
  expect(region.border.loop).toBe(false);
  expect(field('borderSpeed')).toBeNull();
});

it('commits an edited color and discards an open picker draft on Escape', async () => {
  const onChange = vi.fn();
  const onPreview = vi.fn();
  act(() =>
    root.render(
      <BorderAppearanceFields
        Details={ReviewDetails}
        preferenceId="gallery.videoReview.borderPreciseArea"
        value={createQuickEditBorder()}
        onChange={onChange}
        onPreview={onPreview}
      />
    )
  );
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[data-ui="shared.ui.color-selector.value-trigger"]')!
      .click()
  );
  await enter(field('borderColor'), '#123456');
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ color: '#123456ff' }));
  act(() =>
    host
      .querySelector<HTMLButtonElement>('[data-ui="shared.ui.color-selector.picker-trigger"]')!
      .click()
  );
  expect(document.querySelector('[data-ui="shared.ui.color-selector.picker"]')).not.toBeNull();
  await input(
    document.querySelector<HTMLInputElement>('input[aria-label="shared.ui.colorSelectorHex"]')!,
    '#abcdef'
  );
  expect(onPreview).toHaveBeenLastCalledWith(expect.objectContaining({ color: '#abcdefff' }));
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(onPreview).toHaveBeenLastCalledWith(null);
});

it('offers no rotating hold for a solid stroke', async () => {
  const region = {
    ...createQuickEditZoomRegion({ id: 'solid', at: 0 }),
    border: createQuickEditBorder(),
  };
  act(() => root.render(<ReviewBorderAnimation region={region} onChange={vi.fn()} />));
  const options = [...field('focusReveal', hold()).querySelectorAll('button')].map((node) =>
    node.getAttribute('title')
  );
  expect(options).toEqual([
    'gallery.videoReview.borderStill',
    'gallery.videoReview.borderPulse',
    'gallery.videoReview.borderRipple',
  ]);
});

it('stops rotation when switching to solid but retains pulse for all stroke styles', async () => {
  let value = {
    ...createQuickEditBorder(),
    style: 'dashed' as 'solid' | 'dashed' | 'dotted',
    loop: true,
  };
  const change = vi.fn((patch: BorderAppearancePatch) => {
    value = { ...value, ...patch, area: { ...value.area, ...patch.area } };
    render();
  });
  const render = () =>
    root.render(
      <BorderAppearanceFields
        Details={ReviewDetails}
        preferenceId="gallery.videoReview.borderPreciseArea"
        value={value}
        onChange={change}
      />
    );
  act(render);
  await choose('borderStyle', 'borderStyle_solid');
  expect(value.loop).toBe(false);
  value = { ...value, loop: true, motion: 'pulse' };
  act(render);
  await choose('borderStyle', 'borderStyle_dotted');
  await choose('borderStyle', 'borderStyle_solid');
  expect(value).toMatchObject({ loop: true, motion: 'pulse', style: 'solid' });
  value = { ...value, motion: 'ripple' };
  act(render);
  await choose('borderStyle', 'borderStyle_dashed');
  await choose('borderStyle', 'borderStyle_solid');
  expect(value).toMatchObject({ loop: true, motion: 'ripple', style: 'solid' });
});

it.each(['pulse', 'ripple'] as const)(
  'previews %s speed and cancels Escape without committing',
  async (motion) => {
    const region = {
      ...createQuickEditZoomRegion({ id: 'pulse', at: 0 }),
      border: { ...createQuickEditBorder(), motion, loop: true },
    };
    const onChange = vi.fn();
    const onPreview = vi.fn();
    act(() =>
      root.render(
        <ReviewBorderAnimation region={region} onChange={onChange} onPreview={onPreview} />
      )
    );
    expect(field('borderSpeed').value).toBe('1');
    expect(field('borderSegmentPercent')).toBeNull();
    const slider = field('borderSpeed range');
    expect(slider.type).toBe('range');
    act(() =>
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    );
    expect(onPreview.mock.lastCall?.[0].border.period).toBeCloseTo(
      2 / (2 / region.border.period + 0.1)
    );
    act(() => slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    act(() =>
      slider.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }))
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(onPreview).toHaveBeenLastCalledWith(null);
  }
);

it('shows legacy Solid rotation as still without rewriting saved state', () => {
  const region = {
    ...createQuickEditZoomRegion({ id: 'legacy', at: 0 }),
    border: { ...createQuickEditBorder(), loop: true },
  };
  const onChange = vi.fn();
  act(() => root.render(<ReviewBorderAnimation region={region} onChange={onChange} />));
  expect(hold().querySelector('[title="gallery.videoReview.borderStill"]')).toHaveProperty(
    'ariaPressed',
    'true'
  );
  expect(field('borderSpeed')).toBeNull();
  expect(field('borderSegmentPercent')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
  expect(region.border.loop).toBe(true);
});

it('edits a retained origin and hides direction for both two-sided phases', async () => {
  let region = {
    ...createQuickEditZoomRegion({ id: 'border', at: 0, duration: 10, endMax: 10 }),
    border: {
      ...createQuickEditBorder(),
      reveal: 'draw-both' as const,
      exitReveal: 'erase-both' as const,
    },
  };
  const change = (patch: Parameters<typeof updateQuickEditZoomRegion>[2]) => {
    region = updateQuickEditZoomRegion([region], region.id, patch)[0]! as typeof region;
    render();
  };
  const render = () =>
    root.render(
      <>
        <BorderAppearanceFields
          Details={ReviewDetails}
          preferenceId="origin"
          value={region.border}
          enterEnabled={region.enter.type !== 'none'}
          exitEnabled={region.exit.type !== 'none'}
          onChange={(patch) =>
            change({
              border: {
                ...region.border,
                ...patch,
                area: { ...region.border.area, ...patch.area },
              },
            })
          }
        />
        <ReviewBorderAnimation region={region} onChange={change} />
      </>
    );
  act(render);
  expect(host.textContent).toContain('gallery.videoReview.borderOrigin');
  for (const origin of ['top-center', 'top-left', 'top-right', 'bottom-right', 'bottom-left']) {
    await choose('borderOrigin', `borderOrigin_${origin}`);
    expect(region.border).toMatchObject({ origin });
    expect(
      host
        .querySelector(`[title="gallery.videoReview.borderOrigin_${origin}"]`)
        ?.getAttribute('aria-pressed')
    ).toBe('true');
  }
  expect(region.border).toMatchObject({ origin: 'bottom-left' });
  expect(host.querySelector('[title="gallery.videoReview.borderClockwise"]')).toBeNull();
  const phases = [...host.querySelectorAll('fieldset')].filter((node) => node !== hold());
  await choose('focusReveal', 'borderAppear', phases[0]);
  expect(field('borderOrigin')).not.toBeNull();
  await choose('focusReveal', 'borderDisappear', phases[1]);
  expect(field('borderOrigin')).toBeNull();
  expect(region.border).toMatchObject({
    origin: 'bottom-left',
    reveal: 'draw-both',
    exitReveal: 'erase-both',
  });
  await choose('focusReveal', 'borderBothSides', phases[0]);
  expect(field('borderOrigin')).not.toBeNull();
  await choose('focusReveal', 'focusFade', phases[0]);
  await choose('focusReveal', 'focusFade', phases[1]);
  expect(field('borderOrigin')).toBeNull();
  expect(region.border).toMatchObject({ origin: 'bottom-left' });
  await choose('focusReveal', 'borderBothSides', phases[0]);
  await choose('focusReveal', 'borderBothSides', phases[1]);
  expect(region.border).toMatchObject({
    origin: 'bottom-left',
    reveal: 'draw-both',
    exitReveal: 'erase-both',
  });
  expect(host.querySelector('[title="gallery.videoReview.borderClockwise"]')).toBeNull();
});

it('keeps the origin editable for a rotating segment with instant entry and exit', async () => {
  const change = vi.fn();
  act(() =>
    root.render(
      <BorderAppearanceFields
        Details={ReviewDetails}
        preferenceId="origin"
        value={{ ...createQuickEditBorder(), style: 'dashed', loop: true, segmentPercent: 35 }}
        enterEnabled={false}
        exitEnabled={false}
        onChange={change}
      />
    )
  );
  await choose('borderOrigin', 'borderOrigin_top-right');
  expect(change).toHaveBeenCalledExactlyOnceWith({ origin: 'top-right' });
});

it.each(['#ffffffff', '#ffffff80'])(
  'commits color %s in the canonical border storage format',
  async (color) => {
    let value = createQuickEditBorder();
    const change = (patch: BorderAppearancePatch) => {
      value = { ...value, ...patch, area: { ...value.area, ...patch.area } };
      render();
    };
    const render = () =>
      root.render(
        <BorderAppearanceFields
          Details={ReviewDetails}
          preferenceId="color"
          value={value}
          onChange={change}
        />
      );
    act(render);
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('[data-ui="shared.ui.color-selector.value-trigger"]')!
        .click()
    );
    await enter(field('borderColor'), color);
    expect(value.color).toBe(color);
    expect(parseQuickEditBorder(value)).toEqual(value);
  }
);
