// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { PointerFeedbackFields } from './fields';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/project/action-feedback/validation';
import type { InspectorDisclosureProps } from '../compact-inspector-controls/shared';

vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  translate: (key: string) => key,
}));
function Details(props: InspectorDisclosureProps) {
  return (
    <details data-preference={props.preferenceId}>
      <summary>{props.label}</summary>
      {props.children}
    </details>
  );
}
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
  vi.unstubAllGlobals();
});

function stateChoiceOption(label: string, state: 'off' | 'on'): HTMLButtonElement {
  const group = [...host.querySelectorAll<HTMLElement>('[role="radiogroup"]')].find((node) => {
    const labelledBy = node.getAttribute('aria-labelledby');
    const name = labelledBy
      ? labelledBy
          .split(/\s+/)
          .map((id) => node.ownerDocument.getElementById(id)?.textContent ?? '')
          .join(' ')
          .trim()
      : (node.getAttribute('aria-label')?.trim() ?? '');
    return name === label;
  });
  expect(group).toBeDefined();
  const radio = group!.querySelector<HTMLButtonElement>(
    `[role="radio"][aria-label="shared.ui.stateChoice.${state}"]`
  );
  expect(radio).not.toBeNull();
  return radio!;
}

it('uses an immediate switch for a single gesture and patches only its display', () => {
  const change = vi.fn();
  act(() =>
    root.render(
      <PointerFeedbackFields
        gesture
        part="animation"
        values={[{ ...REVIEW_CLICK_DEFAULT, effect: 'press', radius: 90 }]}
        Details={Details}
        onChange={change}
      />
    )
  );
  const on = stateChoiceOption('gallery.videoReview.gestureFeedback', 'on');
  const off = stateChoiceOption('gallery.videoReview.gestureFeedback', 'off');
  expect(on.getAttribute('aria-checked')).toBe('true');
  expect(off.getAttribute('aria-checked')).toBe('false');
  act(() => off.click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ effect: 'off' });
  expect(host.textContent).not.toContain('gallery.videoReview.click_magnify');
});

it('shows the saved frame again when gesture feedback is enabled', () => {
  const change = vi.fn();
  const render = (effect: 'press' | 'off') =>
    act(() =>
      root.render(
        <PointerFeedbackFields
          gesture
          part="animation"
          values={[
            {
              ...REVIEW_CLICK_DEFAULT,
              effect,
              gestureAppearance: 'area',
              gestureArea: { x: 0.25, y: 0.3, width: 0.4, height: 0.4 },
            },
          ]}
          Details={Details}
          onChange={change}
        />
      )
    );
  render('off');
  expect(host.querySelector('[aria-label="gallery.videoReview.gestureAppearance"]')).toBeNull();
  expect(host.querySelector('details')).toBeNull();
  act(() => stateChoiceOption('gallery.videoReview.gestureFeedback', 'on').click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ effect: 'press' });
  render('press');
  expect(host.querySelector('[aria-label="gallery.videoReview.gestureAppearance"]')).not.toBeNull();
  expect(
    host.querySelector<HTMLInputElement>(
      'details input[aria-label="gallery.videoReview.gestureArea_x"]'
    )?.value
  ).toBe('25');
  expect(change).toHaveBeenCalledTimes(1);
});

it('represents mixed batch display with an indeterminate checkbox', () => {
  const change = vi.fn();
  act(() =>
    root.render(
      <PointerFeedbackFields
        gesture
        part="animation"
        values={[REVIEW_CLICK_DEFAULT, { ...REVIEW_CLICK_DEFAULT, effect: 'press' }]}
        Details={Details}
        onChange={change}
      />
    )
  );
  expect(host.querySelector('[role="radiogroup"]')).toBeNull();
  expect(host.querySelector('[role="switch"]')).toBeNull();
  const display = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(display.indeterminate).toBe(true);
  act(() => display.click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ effect: 'press' });
});

it('distinguishes mixed gesture appearances from the default halo', () => {
  const change = vi.fn();
  const style = { ...REVIEW_CLICK_DEFAULT, effect: 'press' as const };
  act(() =>
    root.render(
      <PointerFeedbackFields
        gesture
        part="animation"
        values={[
          { ...style, gestureAppearance: 'path' },
          { ...style, gestureAppearance: 'area' },
        ]}
        Details={Details}
        onChange={change}
      />
    )
  );
  expect(host.textContent).toContain('gallery.videoReview.clickMixed');
  const halo = host.querySelector<HTMLButtonElement>(
    '[aria-label="gallery.videoReview.gesture_halo"]'
  )!;
  expect(halo.getAttribute('aria-pressed')).toBe('false');
  act(() => halo.click());
  expect(change).toHaveBeenCalledExactlyOnceWith({ gestureAppearance: 'halo' });
});

it('keeps disabled settings read-only through the controlled callback', () => {
  const change = vi.fn();
  act(() =>
    root.render(
      <PointerFeedbackFields
        gesture
        part="animation"
        disabled
        values={[{ ...REVIEW_CLICK_DEFAULT, effect: 'press' }]}
        Details={Details}
        onChange={change}
      />
    )
  );
  act(() => stateChoiceOption('gallery.videoReview.gestureFeedback', 'off').click());
  const path = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'gallery.videoReview.gesture_path'
  )!;
  act(() => path.click());
  expect(change).not.toHaveBeenCalled();
});

it('retains the runtime disclosure and excludes synthetic gesture timing and position', () => {
  const props = {
    gesture: true,
    values: [
      {
        ...REVIEW_CLICK_DEFAULT,
        effect: 'press' as const,
        gestureAppearance: 'area' as const,
        gestureArea: { x: 0.2, y: 0.2, width: 0.4, height: 0.4 },
      },
    ],
    Details,
    onChange: vi.fn(),
  };
  act(() => root.render(<PointerFeedbackFields {...props} part="animation" />));
  expect(host.querySelector('details')?.getAttribute('data-preference')).toBe(
    'review-click:gesture-area'
  );
  expect(
    host.querySelector('input[aria-label="gallery.videoReview.gestureArea_x"]')
  ).not.toBeNull();
  act(() => root.render(<PointerFeedbackFields {...props} part="timing" />));
  expect(host.querySelector('input')).toBeNull();
  act(() => root.render(<PointerFeedbackFields {...props} part="position" />));
  expect(host.querySelector('input')).toBeNull();
  expect(props.onChange).not.toHaveBeenCalled();
});

it('shows a narrow default rim only for optical lenses and preserves the authored width', () => {
  const change = vi.fn();
  const render = (lensOptics: 'flat' | 'optical', lensEdgeWidth?: number) =>
    act(() =>
      root.render(
        <PointerFeedbackFields
          part="appearance"
          Details={Details}
          onChange={change}
          values={[
            {
              ...REVIEW_CLICK_DEFAULT,
              effect: 'magnify',
              lensOptics,
              ...(lensEdgeWidth === undefined ? {} : { lensEdgeWidth }),
            },
          ]}
        />
      )
    );
  render('flat');
  expect(host.querySelector('[aria-label="gallery.videoReview.clickLensEdgeWidth"]')).toBeNull();
  render('optical');
  const shadow = host.querySelector<HTMLInputElement>(
    'input[type="range"][aria-label="gallery.videoReview.clickLensShadow range"]'
  );
  expect(shadow?.value).toBe('20');
  expect(shadow?.min).toBe('0');
  expect(shadow?.max).toBe('100');
  expect(
    host.querySelector<HTMLInputElement>(
      'input[type="text"][aria-label="gallery.videoReview.clickLensShadow"]'
    )?.value
  ).toBe('20');
  expect(
    host.querySelector<HTMLInputElement>(
      'input[aria-label="gallery.videoReview.clickLensEdgeWidth"]'
    )?.value
  ).toBe('8');
  render('optical', 4);
  for (const label of ['clickRadius', 'clickLensEdgeWidth']) {
    const row = host
      .querySelector(`input[aria-label="gallery.videoReview.${label}"]`)!
      .closest('[data-ui="shared.ui.compact-inspector.numeric-row"]')!;
    expect(row.querySelector('input[type="range"]')).toBeNull();
    expect(row.querySelectorAll('[data-stepper-placement="sides"] button')).toHaveLength(2);
  }
  expect(
    host.querySelector<HTMLInputElement>(
      'input[aria-label="gallery.videoReview.clickLensEdgeWidth"]'
    )?.value
  ).toBe('4');
  expect(change).not.toHaveBeenCalled();
});
