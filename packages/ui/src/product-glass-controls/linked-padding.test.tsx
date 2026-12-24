// @vitest-environment jsdom

import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  ProductGlassLinkedPaddingFields,
  type ProductGlassLinkedPaddingValue,
} from './linked-padding';

let container: HTMLDivElement;
let root: Root;
let padding: ProductGlassLinkedPaddingValue;
let setExternalPadding: (value: ProductGlassLinkedPaddingValue) => void = () => undefined;

const labels = {
  padding: 'Padding',
  top: 'Top',
  right: 'Right',
  bottom: 'Bottom',
  left: 'Left',
  link: 'Link',
  unlink: 'Unlink',
};

function Harness() {
  const [value, setValue] = useState<ProductGlassLinkedPaddingValue>({
    top: 2,
    right: 2,
    bottom: 2,
    left: 2,
  });
  const [, setRevision] = useState(0);
  padding = value;
  setExternalPadding = setValue;
  return (
    <>
      <button data-unrelated-rerender onClick={() => setRevision((current) => current + 1)} />
      <ProductGlassLinkedPaddingFields
        labels={labels}
        onChange={setValue}
        padding={{ ...value }}
        renderValueField={({ label, onChange, side, value: sideValue }) => (
          <button data-padding-side={side} onClick={() => onChange(8)} type="button">
            {label}:{sideValue}
          </button>
        )}
      />
    </>
  );
}

function UniformFieldHarness() {
  const [value, setValue] = useState<ProductGlassLinkedPaddingValue>({
    top: 4,
    right: 4,
    bottom: 4,
    left: 4,
  });
  padding = value;
  return (
    <ProductGlassLinkedPaddingFields
      labels={labels}
      onChange={setValue}
      padding={value}
      renderUniformField={({ onChange, value: uniformValue }) => (
        <button data-uniform-padding onClick={() => onChange(12)} type="button">
          Uniform:{uniformValue}
        </button>
      )}
      renderValueField={({ label, onChange, side, value: sideValue }) => (
        <button data-padding-side={side} onClick={() => onChange(8)} type="button">
          {label}:{sideValue}
        </button>
      )}
    />
  );
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<Harness />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('keeps all, vertical, and horizontal padding independently linkable', async () => {
  const globalLink = container.querySelector<HTMLButtonElement>('[data-padding-link="all"]');
  expect(globalLink?.getAttribute('aria-pressed')).toBe('true');

  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-padding-side="top"]')?.click()
  );
  expect(padding).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });

  await act(async () => globalLink?.click());
  expect(container.querySelector('[data-ui="shared.linked-padding-expanded"]')).not.toBeNull();

  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-padding-link="vertical"]')?.click()
  );
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-padding-side="top"]')?.click()
  );
  expect(padding).toMatchObject({ top: 8, bottom: 8 });
});

it('supports a persistent uniform control before padding is split by side', async () => {
  await act(async () => root.render(<UniformFieldHarness />));

  expect(container.querySelector('[data-uniform-padding]')?.textContent).toBe('Uniform:4');
  expect(container.querySelector('[data-padding-side="top"]')).toBeNull();

  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-uniform-padding]')?.click()
  );

  expect(padding).toEqual({ top: 12, right: 12, bottom: 12, left: 12 });
});

it('preserves an explicit unlink across a same-value controlled rerender', async () => {
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-padding-link="all"]')?.click()
  );
  expect(container.querySelector('[data-padding-link="all"]')?.getAttribute('aria-pressed')).toBe(
    'false'
  );

  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-unrelated-rerender]')?.click()
  );

  expect(container.querySelector('[data-padding-link="all"]')?.getAttribute('aria-pressed')).toBe(
    'false'
  );
  expect(container.querySelector('[data-ui="shared.linked-padding-expanded"]')).not.toBeNull();
});

it('reconciles link controls when the authoritative padding changes externally', async () => {
  expect(container.querySelector('[data-padding-link="all"]')?.getAttribute('aria-pressed')).toBe(
    'true'
  );

  await act(async () => setExternalPadding({ top: 1, right: 2, bottom: 3, left: 4 }));
  expect(container.querySelector('[data-padding-link="all"]')?.getAttribute('aria-pressed')).toBe(
    'false'
  );
  expect(container.querySelector('[data-ui="shared.linked-padding-expanded"]')).not.toBeNull();

  await act(async () => setExternalPadding({ top: 6, right: 6, bottom: 6, left: 6 }));
  expect(container.querySelector('[data-padding-link="all"]')?.getAttribute('aria-pressed')).toBe(
    'true'
  );
  expect(container.querySelector('[data-ui="shared.linked-padding-expanded"]')).toBeNull();
});

it('offers stacked full-width fields without changing inline consumers', async () => {
  await act(async () =>
    root.render(
      <ProductGlassLinkedPaddingFields
        fieldLayout="stacked"
        labels={labels}
        padding={{ top: 1, right: 2, bottom: 3, left: 4 }}
        onChange={vi.fn()}
        renderValueField={({ label }) => <input aria-label={label} />}
      />
    )
  );
  const fields = container.querySelectorAll('[data-padding-axis] input');
  expect(fields).toHaveLength(4);
  for (const field of fields) expect(field.parentElement?.className).toContain('grid-cols-1');
});

it('keeps the linked value beside its label and places the full-row control below', async () => {
  await act(async () =>
    root.render(
      <ProductGlassLinkedPaddingFields
        fieldLayout="full-row"
        labels={labels}
        padding={{ top: 4, right: 4, bottom: 4, left: 4 }}
        onChange={vi.fn()}
        renderUniformField={() => <input aria-label="Padding range" type="range" />}
        renderValueField={({ label }) => <input aria-label={label} type="text" />}
      />
    )
  );
  const fields = container.querySelector('[data-ui="shared.linked-padding-fields"]');
  expect(fields?.firstElementChild?.querySelector('input[type="text"]')).not.toBeNull();
  expect(fields?.querySelector('input[type="range"]')?.parentElement).toBe(fields);
  expect(
    fields?.querySelector('[data-padding-link="all"]')?.closest('[data-padding-hover="all"]')
  ).toBe(fields?.firstElementChild);
});

it('uses the same linkage for previews and commits while preserving an explicit split', async () => {
  const commit = vi.fn();
  const preview = vi.fn();
  function LiveHarness() {
    const [value, setValue] = useState({ top: 2, right: 2, bottom: 2, left: 2 });
    return (
      <ProductGlassLinkedPaddingFields
        labels={labels}
        padding={value}
        onChange={(next) => {
          commit(next);
          setValue(next);
        }}
        onPreviewChange={(next) => {
          preview(next);
          setValue(next);
        }}
        renderValueField={({ side, onChange, onPreview }) => (
          <button
            data-padding-side={side}
            onPointerMove={() => onPreview?.(8)}
            onClick={() => onChange(8)}
          />
        )}
      />
    );
  }
  await act(async () => root.render(<LiveHarness />));
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-padding-link="all"]')?.click()
  );
  const top = container.querySelector<HTMLButtonElement>('[data-padding-side="top"]')!;
  await act(async () => top.dispatchEvent(new PointerEvent('pointermove', { bubbles: true })));
  expect(preview).toHaveBeenLastCalledWith({ top: 8, bottom: 8, left: 2, right: 2 });
  expect(commit).not.toHaveBeenCalled();
  expect(container.querySelector('[data-padding-link="all"]')?.getAttribute('aria-pressed')).toBe(
    'false'
  );
  await act(async () => top.click());
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit).toHaveBeenLastCalledWith({ top: 8, bottom: 8, left: 2, right: 2 });
});

it('centers a split axis link and restores inline placement on relink', async () => {
  function FullRowHarness() {
    const [value, setValue] = useState<ProductGlassLinkedPaddingValue>({
      top: 16,
      right: 16,
      bottom: 16,
      left: 16,
    });
    return (
      <ProductGlassLinkedPaddingFields
        fieldLayout="full-row"
        labels={labels}
        onChange={setValue}
        padding={value}
        renderValueField={({ label, side }) => (
          <input aria-label={label} data-padding-side={side} type="text" />
        )}
      />
    );
  }
  await act(async () => root.render(<FullRowHarness />));
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-padding-link="all"]')?.click()
  );

  const verticalGroup = container.querySelector('[data-padding-axis="vertical"]')!;
  expect(verticalGroup.querySelectorAll('.sniptale-parameter-row')).toHaveLength(1);
  expect(verticalGroup.querySelector('[data-padding-axis-link="vertical"]')).toBeNull();

  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-padding-link="vertical"]')?.click()
  );

  const splitRows = verticalGroup.querySelectorAll('.sniptale-parameter-row');
  expect(splitRows).toHaveLength(2);
  expect(splitRows[0]?.getAttribute('data-padding-hover')).toBe('top');
  expect(splitRows[1]?.getAttribute('data-padding-hover')).toBe('bottom');
  expect(splitRows[0]?.querySelector('[data-padding-link="vertical"]')).toBeNull();
  expect(splitRows[1]?.querySelector('[data-padding-link="vertical"]')).toBeNull();

  const centeredSlot = verticalGroup.querySelector('[data-padding-axis-link="vertical"]')!;
  expect(centeredSlot).not.toBeNull();
  expect(centeredSlot.className).toContain('absolute');
  expect(centeredSlot.className).toContain('inset-y-0');
  expect(centeredSlot.className).toContain('items-center');
  expect(centeredSlot.querySelector('[data-padding-link="vertical"]')).not.toBeNull();

  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-padding-link="vertical"]')?.click()
  );
  expect(verticalGroup.querySelectorAll('.sniptale-parameter-row')).toHaveLength(1);
  expect(verticalGroup.querySelector('[data-padding-axis-link="vertical"]')).toBeNull();
});
