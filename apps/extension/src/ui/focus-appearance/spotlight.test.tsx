// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import { translate } from '../../platform/i18n';
import { InspectorLayout } from '../compact-inspector-controls/layout';
import { SpotlightAppearanceFields } from './spotlight';

let host: HTMLDivElement;
let root: Root;
const change = vi.fn(),
  preview = vi.fn();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  change.mockClear();
  preview.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function render(shape?: 'circle' | 'rounded') {
  act(() =>
    root.render(
      <SpotlightAppearanceFields
        value={{
          ...createQuickEditSpotlight(),
          effect: 'magnify',
          ...(shape ? { lensShape: shape } : {}),
        }}
        onChange={change}
        onPreview={preview}
        preferenceId="lens-test"
        Details={({ children }) => <div>{children}</div>}
      />
    )
  );
}
it('uses diameter for a circle and rectangular geometry for explicit and legacy rectangles', () => {
  const diameter = () =>
    host.querySelector(`input[aria-label="${translate('gallery.videoReview.focusLensDiameter')}"]`);
  const roundness = () =>
    host.querySelector(`input[aria-label="${translate('gallery.videoReview.focusRoundness')}"]`);
  render('circle');
  expect(diameter()).not.toBeNull();
  expect(roundness()).toBeNull();
  for (const shape of ['rounded', undefined] as const) {
    render(shape);
    expect(diameter()).toBeNull();
    expect(roundness()).not.toBeNull();
  }
  const rectangle = [...host.querySelectorAll('button')].find(
    (node) => node.textContent === translate('gallery.videoReview.focusLensRounded')
  )!;
  act(() => rectangle.click());
  expect(change).not.toHaveBeenCalled();
  const circle = [...host.querySelectorAll('button')].find(
    (node) => node.textContent === translate('gallery.videoReview.clickLens_circle')
  )!;
  act(() => circle.click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ lensShape: 'circle' });
});
it.each(['circle', 'rounded'] as const)(
  'keeps precise X and Y beside placement for a %s lens without resizing it',
  (lensShape) => {
    const area = { x: 0.1, y: 0.25, width: 0.25, height: 0.5 };
    act(() =>
      root.render(
        <InspectorLayout>
          <SpotlightAppearanceFields
            value={{ ...createQuickEditSpotlight('lens'), area, lensShape }}
            onChange={change}
            onPreview={preview}
            preferenceId="lens-test"
            framing={{ renderChoice: (choice) => choice, lensPlacement: <div data-placement /> }}
            Details={({ label, children }) => (
              <details>
                <summary>{label}</summary>
                {children}
              </details>
            )}
          />
        </InspectorLayout>
      )
    );
    const shape = host.querySelector(
      `[aria-label="${translate('gallery.videoReview.clickLensShape')}"]`
    );
    expect(shape?.closest('.sniptale-parameter-row')?.getAttribute('data-layout')).toBe('inline');
    expect(shape?.hasAttribute('data-adaptive-icons')).toBe(true);
    const buttons = [...shape!.querySelectorAll('button')];
    expect(buttons.map((option) => option.textContent)).toEqual([
      translate('gallery.videoReview.clickLens_circle'),
      translate('gallery.videoReview.focusLensRounded'),
    ]);
    expect(buttons[lensShape === 'circle' ? 0 : 1]?.getAttribute('aria-pressed')).toBe('true');
    const optics = host.querySelector(
      `[aria-label="${translate('gallery.videoReview.clickLensOptics')}"]`
    )!;
    const details = host.querySelector('[data-placement] ~ details')!;
    expect(optics.closest('details')).toBeNull();
    expect(optics.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const summary = details?.querySelector('summary');
    expect(summary?.textContent).toBe(translate('gallery.videoReview.precisePosition'));
    act(() => summary!.click());
    const fields = [...details!.querySelectorAll('input[type="text"]')];
    expect(fields.map((input) => input.getAttribute('aria-label'))).toEqual([
      translate('gallery.videoReview.focusAreaX'),
      translate('gallery.videoReview.focusAreaY'),
    ]);
    expect(change).not.toHaveBeenCalled();
    act(() => {
      fields[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    expect(change).toHaveBeenCalledExactlyOnceWith({ area: { ...area, x: 0.11 } });
    expect(preview).toHaveBeenLastCalledWith(null);
  }
);
it('previews diameter, cancels without writing, then commits one centered size change', () => {
  render('circle');
  const fieldLabel = translate('gallery.videoReview.focusLensDiameter');
  const row = host
    .querySelector(`input[aria-label="${fieldLabel}"]`)!
    .closest('[data-ui="shared.ui.compact-inspector.numeric-row"]')!;
  const increaseLabel = translate('shared.ui.numericIncrease').replace('{field}', fieldLabel);
  const stepper = row.querySelector<HTMLButtonElement>(`button[aria-label="${increaseLabel}"]`)!;
  expect(stepper).not.toBeNull();
  const key = (type: string, key: string) =>
    act(() => {
      if (key === 'Escape')
        window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
      else if (type === 'keydown')
        stepper.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      else window.dispatchEvent(new MouseEvent('pointerup'));
    });
  key('keydown', 'ArrowRight');
  expect(change).not.toHaveBeenCalled();
  const area = preview.mock.lastCall?.[0].area;
  expect(area.width).toBeCloseTo(0.51);
  expect(area.x + area.width / 2).toBeCloseTo(0.5);
  key('keydown', 'Escape');
  key('keyup', 'ArrowRight');
  expect(preview).toHaveBeenLastCalledWith(null);
  expect(change).not.toHaveBeenCalled();
  key('keydown', 'ArrowRight');
  key('keyup', 'ArrowRight');
  expect(change).toHaveBeenCalledExactlyOnceWith({ area });
});
