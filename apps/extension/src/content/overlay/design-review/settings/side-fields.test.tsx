// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DesignReviewActions, DesignReviewViewState } from '../types';
import {
  LinkedSideFields,
  SIDE_ORDER,
  createBorderSideProperty,
  createSideProperty,
} from './side-fields';
import { SideValueInput } from './side-value-input';

const marginProperties = SIDE_ORDER.map((side) => createSideProperty('margin', side));
const fieldKey = marginProperties.join('|');

function createState(values: DesignReviewViewState['values']): DesignReviewViewState {
  return {
    treeNavigation: { parent: null, child: null },
    action: 'refine',
    anchor: null,
    comment: { commitFailed: false, draft: '', marker: null },
    defaultValues: { ...values },
    draftPatch: { declarations: [] },
    modifiedProperties: [],
    text: { editable: true, modified: false, preview: 'Heading', resettable: false },
    selection: null,
    settingsOpen: true,
    values,
    voice: {
      active: false,
      pending: false,
      audioLevel: 0,
      caretPosition: null,
      errorCode: null,
      phase: 'idle',
    },
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function renderSides(
  state: DesignReviewViewState,
  callbacks: {
    onChange?: DesignReviewActions['updateValue'];
    onChangeMany?: DesignReviewActions['updateValues'];
    onLinkedChange?: (fieldKey: string, linked: boolean) => void;
  } = {}
) {
  const onChange = callbacks.onChange ?? vi.fn<DesignReviewActions['updateValue']>();
  const onChangeMany = callbacks.onChangeMany ?? vi.fn<DesignReviewActions['updateValues']>();
  const onLinkedChange =
    callbacks.onLinkedChange ?? vi.fn<(key: string, linked: boolean) => void>();
  act(() => {
    root.render(
      <LinkedSideFields
        disabled={false}
        label="Внешние"
        properties={marginProperties}
        state={state}
        onChange={onChange}
        onChangeMany={onChangeMany}
        onLinkedChange={onLinkedChange}
      />
    );
  });
  return { onChange, onChangeMany, onLinkedChange };
}

it('shows one compact value while all sides are linked', () => {
  const equalValues = Object.fromEntries(marginProperties.map((property) => [property, '8px']));
  const { onLinkedChange } = renderSides(createState(equalValues));

  expect(
    container.querySelector('[data-ui="content.design-review.side-values-compact"]')
  ).not.toBeNull();
  expect(container.querySelectorAll('input')).toHaveLength(1);
  const compact = container.querySelector('[data-ui="content.design-review.side-values-compact"]');
  expect(compact?.parentElement?.className).not.toContain('col-span-2');
  expect(container.querySelector('input')?.value).toBe('8');
  const unlink = container.querySelector<HTMLButtonElement>('button[data-side-link="all"]');
  expect(unlink?.getAttribute('aria-pressed')).toBe('true');
  expect(unlink?.className).not.toContain('text-[var(--sniptale-color-accent)]');
  expect(unlink?.className).toContain('border-0');
  expect(unlink?.className).toContain('bg-transparent');
  expect(unlink?.className).not.toContain('sniptale-glass-icon-button');
  act(() => unlink?.click());
  expect(onLinkedChange).toHaveBeenCalledWith(fieldKey, false);

  expect(container.querySelectorAll('[data-side-axis]')).toHaveLength(0);
});

it('automatically expands four values when all sides differ', () => {
  const unequalValues = Object.fromEntries(
    marginProperties.map((property, index) => [property, `${index + 1}px`])
  );
  renderSides(createState(unequalValues));
  expect(
    container.querySelector('button[data-side-link="all"]')?.getAttribute('aria-pressed')
  ).toBe('false');
  expect(container.querySelectorAll('input')).toHaveLength(4);
  expect(
    container.querySelector('[data-ui="content.design-review.side-values-expanded"]')
  ).not.toBeNull();
});

it('shows one full-width value per equal axis when the global link starts disabled', () => {
  const equalValues = Object.fromEntries(marginProperties.map((property) => [property, '8px']));
  renderSides({ ...createState(equalValues), sideFieldLinks: { [fieldKey]: false } });

  expect(container.querySelectorAll('input')).toHaveLength(2);
  expect(
    container.querySelector('[data-ui="content.design-review.side-values-expanded"]')?.className
  ).toContain('w-full');
});

it('updates all four properties from the single compact value while globally linked', () => {
  const equalValues = Object.fromEntries(marginProperties.map((property) => [property, '8px']));
  const onChangeMany = vi.fn();
  renderSides(createState(equalValues), { onChangeMany });
  const topInput = container.querySelector<HTMLInputElement>('[data-side-value="top"] input')!;
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

  act(() => {
    valueSetter?.call(topInput, '12');
    topInput.dispatchEvent(new Event('input', { bubbles: true }));
  });

  expect(onChangeMany).toHaveBeenLastCalledWith(
    marginProperties.map((property) => ({ property, value: '12px' }))
  );
});

it('shows one value per linked axis and two only after that axis is unlinked', () => {
  const equalValues = Object.fromEntries(marginProperties.map((property) => [property, '8px']));
  const onChangeMany = vi.fn();
  renderSides(
    { ...createState(equalValues), sideFieldLinks: { [fieldKey]: false } },
    { onChangeMany }
  );
  expect(container.querySelectorAll('input')).toHaveLength(2);
  const verticalLink = container.querySelector<HTMLButtonElement>(
    'button[data-side-link="vertical"]'
  );
  expect(verticalLink?.getAttribute('aria-pressed')).toBe('true');

  act(() => verticalLink?.click());
  expect(verticalLink?.getAttribute('aria-pressed')).toBe('false');
  expect(container.querySelectorAll('input')).toHaveLength(3);

  act(() => verticalLink?.click());
  expect(onChangeMany).toHaveBeenLastCalledWith([
    { property: 'margin-top', value: '8px' },
    { property: 'margin-bottom', value: '8px' },
  ]);
  expect(verticalLink?.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelectorAll('input')).toHaveLength(2);
});

it.each([
  ['12', '12px'],
  ['auto', 'auto'],
  ['calc(100% - 2em)', 'calc(100% - 2em)'],
  ['2em', '2em'],
  ['50%', '50%'],
  ['', ''],
])('preserves globally linked input transition %s as %s', (draft, expected) => {
  const values = Object.fromEntries(marginProperties.map((property) => [property, '8px']));
  const onChangeMany = vi.fn();
  renderSides(createState(values), { onChangeMany });
  const input = container.querySelector<HTMLInputElement>('input')!;
  const unit = container.querySelector(`[id="${input.getAttribute('aria-describedby')}"]`);
  expect(input.value).toBe('8');
  expect(unit?.textContent).toBe('px');
  expect(unit?.getAttribute('aria-hidden')).toBeNull();
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, draft);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(onChangeMany).toHaveBeenLastCalledWith(
    marginProperties.map((property) => ({ property, value: expected }))
  );
});

it.each([
  ['2em', '2', 'em'],
  ['50%', '50', '%'],
  ['auto', 'auto', null],
  ['calc(100% - 2em)', 'calc(100% - 2em)', null],
])('keeps supported linked value %s with an accessible separate unit', (value, numeric, unit) => {
  const values = Object.fromEntries(marginProperties.map((property) => [property, value]));
  renderSides(createState(values));
  const input = container.querySelector<HTMLInputElement>('input')!;
  expect(input.value).toBe(numeric);
  const unitId = input.getAttribute('aria-describedby');
  expect(unitId === null ? null : container.querySelector(`[id="${unitId}"]`)?.textContent).toBe(
    unit
  );
});

it('steps a focused linked side once through the linked update callback', () => {
  const values = Object.fromEntries(marginProperties.map((property) => [property, '1,5em']));
  const { onChange, onChangeMany } = renderSides(createState(values));
  const input = container.querySelector<HTMLInputElement>('input')!;
  input.focus();
  const wheel = new WheelEvent('wheel', {
    altKey: true,
    deltaY: 20,
    bubbles: true,
    cancelable: true,
  });
  act(() => input.dispatchEvent(wheel));
  expect(wheel.defaultPrevented).toBe(true);
  expect(onChangeMany).toHaveBeenCalledExactlyOnceWith(
    marginProperties.map((property) => ({ property, value: '0.5em' }))
  );
  expect(onChange).not.toHaveBeenCalled();
});

it.each(['text', 'length'] as const)(
  'retains normal wheel for %s without numeric edit authority',
  (kind) => {
    const onChange = vi.fn();
    act(() =>
      root.render(
        <SideValueInput disabled={kind === 'length'} kind={kind} value="12px" onChange={onChange} />
      )
    );
    const input = container.querySelector<HTMLInputElement>('input')!;
    input.focus();
    const wheel = new WheelEvent('wheel', {
      altKey: true,
      deltaY: -20,
      bubbles: true,
      cancelable: true,
    });
    act(() => input.dispatchEvent(wheel));
    expect(wheel.defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  }
);

it('stacks color side controls on full-width rows in compact and expanded modes', () => {
  const colorProperties = SIDE_ORDER.map((side) => createBorderSideProperty(side, 'color'));
  const colorFieldKey = colorProperties.join('|');
  const equalColors = Object.fromEntries(colorProperties.map((property) => [property, '#0f172a']));
  const onChange = vi.fn();
  const onChangeMany = vi.fn();
  const onLinkedChange = vi.fn();

  act(() => {
    root.render(
      <LinkedSideFields
        disabled={false}
        label="Цвет рамки"
        properties={colorProperties}
        state={createState(equalColors)}
        onChange={onChange}
        onChangeMany={onChangeMany}
        onLinkedChange={onLinkedChange}
      />
    );
  });

  const field = container.querySelector('[data-ui="content.design-review.side-field"]');
  const compact = container.querySelector('[data-ui="content.design-review.side-values-compact"]');
  const linkAll = container.querySelector('[data-side-link="all"]');
  expect(compact?.parentElement?.parentElement).toBe(field);
  expect(linkAll?.parentElement?.contains(compact ?? null)).toBe(false);

  act(() => {
    root.render(
      <LinkedSideFields
        disabled={false}
        label="Цвет рамки"
        properties={colorProperties}
        state={{ ...createState(equalColors), sideFieldLinks: { [colorFieldKey]: false } }}
        onChange={onChange}
        onChangeMany={onChangeMany}
        onLinkedChange={onLinkedChange}
      />
    );
  });

  const axisRows = container.querySelectorAll('[data-side-axis] [data-side-value]');
  expect(axisRows).toHaveLength(2);
  for (const row of axisRows) {
    expect(row.parentElement?.className).toContain('grid-cols-1');
  }
});
