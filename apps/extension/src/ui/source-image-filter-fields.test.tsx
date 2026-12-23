// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SourceImageFilterFields } from './source-image-filter-fields';
import {
  createSourceImageFilter,
  type SourceImageFilterStack,
} from '../features/image-filters/contract';
vi.mock('../platform/i18n', async (original) => ({
  ...(await original<typeof import('../platform/i18n')>()),
  translate: (key: string) => key,
}));
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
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
function button(label: string, scope: ParentNode = host) {
  const item = [...scope.querySelectorAll('button')].find(
    (item) => item.getAttribute('aria-label') === label || item.textContent === label
  );
  if (!item) throw new Error('Missing button ' + label);
  return item;
}
function filterSummary(label: string, scope: ParentNode = host) {
  const summary = [...scope.querySelectorAll<HTMLElement>('details > summary[aria-controls]')].find(
    (item) => item.textContent === label
  );
  if (!summary) throw new Error('Missing filter disclosure ' + label);
  return summary;
}

async function expand(summary: HTMLElement) {
  const details = summary.closest('details')!;
  expect(details.open).toBe(false);
  await act(async () => {
    const toggled = new Promise<void>((resolve) => {
      details.addEventListener('toggle', () => resolve(), { once: true });
    });
    summary.click();
    await toggled;
  });
  expect(details.open).toBe(true);
}

const addTrigger = () => button('videoEditor.sidebar.sourceFiltersAdd');
async function addFilter(kind: string) {
  act(() => addTrigger().click());
  const option = button('videoEditor.sidebar.sourceFiltersAdd' + kind, document.body);
  expect(option.getAttribute('role')).toBe('option');
  await act(async () => {
    option.click();
  });
}

it(
  'authors a controlled ordered stack with intensity parameters ' +
    'toggles and deletion without mutating the input',
  async () => {
    const initial: SourceImageFilterStack = {
        version: 1,
        filters: [createSourceImageFilter('blur', 'existing')],
      },
      before = structuredClone(initial);
    let current: SourceImageFilterStack | undefined = initial;
    function Harness() {
      const [value, setValue] = useState<SourceImageFilterStack | undefined>(initial);
      current = value;
      return <SourceImageFilterFields value={value} onChange={setValue} />;
    }
    act(() => root.render(<Harness />));
    await addFilter('Color');
    expect(current?.filters.map((item) => item.kind)).toEqual(['blur', 'color']);
    expect(addTrigger().textContent).toBe('videoEditor.sidebar.sourceFiltersAdd');
    const color = host.querySelector<HTMLElement>('[data-source-filter-id]:last-child');
    if (!color) throw new Error('Missing color');
    const disclosure = filterSummary('videoEditor.sidebar.sourceFiltersColor', color);
    expect(button('common.actions.delete', color).closest('[hidden]')).toBeNull();
    await expand(disclosure);
    const input = color.querySelector<HTMLInputElement>(
      'input[aria-label="videoEditor.sidebar.sourceFiltersBrightness"]'
    );
    if (!input) throw new Error('Missing brightness');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        '1.75'
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(current?.filters[1]?.parameters).toMatchObject({ brightness: 1.75 });
    const intensity = color.querySelector<HTMLInputElement>(
      'input[aria-label="videoEditor.sidebar.sourceFiltersIntensity"]'
    );
    if (!intensity) throw new Error('Missing intensity');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        intensity,
        '35'
      );
      intensity.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() =>
      intensity.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    );
    expect(current?.filters[1]?.intensity).toBe(0.35);
    act(() => button('videoEditor.sidebar.sourceFiltersUp', color).click());
    expect(current?.filters.map((item) => item.kind)).toEqual(['color', 'blur']);
    act(() => button('videoEditor.sidebar.sourceFiltersEnabled', color).click());
    expect(current?.filters[0]?.enabled).toBe(false);
    act(() => button('common.actions.delete', color).click());
    expect(current?.filters.map((item) => item.id)).toEqual(['existing']);
    act(() => button('common.actions.delete').click());
    expect(current).toBeUndefined();
    expect(initial).toEqual(before);
  }
);
it('keeps every mutation control disabled when locked and refuses to exceed the stack bound', () => {
  const value: SourceImageFilterStack = {
      version: 1,
      filters: Array.from({ length: 16 }, (_, index) =>
        createSourceImageFilter('blur', 'filter-' + index)
      ),
    },
    onChange = vi.fn();
  act(() => root.render(<SourceImageFilterFields value={value} onChange={onChange} />));
  expect(addTrigger().disabled).toBe(true);
  act(() => root.render(<SourceImageFilterFields value={value} disabled onChange={onChange} />));
  const disclosures = host.querySelectorAll('details > summary[aria-controls]');
  const mutations = [...host.querySelectorAll('button,input')];
  expect(disclosures).toHaveLength(16);
  expect(mutations.length).toBeGreaterThan(0);
  expect(mutations.every((item) => item.matches(':disabled'))).toBe(true);
  act(() => button('common.actions.delete').click());
  expect(onChange).not.toHaveBeenCalled();
});

it('allows disclosing stored filter values on initial locked mount without enabling mutations', async () => {
  const value: SourceImageFilterStack = {
      version: 1,
      filters: [
        {
          id: 'locked-blur',
          kind: 'blur',
          enabled: true,
          intensity: 0.4,
          parameters: { radius: 12.5 },
        },
      ],
    },
    onChange = vi.fn();
  act(() => root.render(<SourceImageFilterFields value={value} disabled onChange={onChange} />));
  const disclosure = filterSummary('videoEditor.sidebar.sourceFiltersBlur');
  const bodyId = disclosure.getAttribute('aria-controls');
  if (!bodyId) throw new Error('Missing disclosure controls');
  const body = document.getElementById(bodyId);
  if (!body) throw new Error('Missing disclosure body');
  expect(body.hidden).toBe(true);
  expect(disclosure.matches(':disabled')).toBe(false);
  await expand(disclosure);
  expect(body.hidden).toBe(false);
  const radius = body.querySelector<HTMLInputElement>(
    'input[aria-label="videoEditor.sidebar.sourceFiltersRadius"]'
  );
  const intensity = body.querySelector<HTMLInputElement>(
    'input[aria-label="videoEditor.sidebar.sourceFiltersIntensity"]'
  );
  if (!radius || !intensity) throw new Error('Missing stored parameter inputs');
  expect(radius.closest('[hidden]')).toBeNull();
  expect(radius.value).toBe('12.5');
  expect(intensity.value).toBe('40');
  const mutations = [...host.querySelectorAll('button,input')];
  expect(mutations.length).toBeGreaterThan(0);
  expect(mutations.every((item) => item.matches(':disabled'))).toBe(true);
  act(() => button('common.actions.delete').click());
  expect(onChange).not.toHaveBeenCalled();
});

it.each(['Monochrome', 'Sepia', 'Sharpen', 'Pixelate', 'Vignette', 'Grain'] as const)(
  'adds the validated %s operation through the controlled inspector',
  async (name) => {
    let current: SourceImageFilterStack | undefined;
    function Harness() {
      const [value, setValue] = useState<SourceImageFilterStack>();
      current = value;
      return <SourceImageFilterFields value={value} onChange={setValue} />;
    }
    act(() => root.render(<Harness />));
    await addFilter(name);
    expect(current?.filters).toHaveLength(1);
    expect(current?.filters[0]?.kind).toBe(name.toLowerCase());
    if (name === 'Grain')
      expect(current?.filters[0]?.parameters).toEqual({ amount: 0.1, seed: 1337 });
  }
);
