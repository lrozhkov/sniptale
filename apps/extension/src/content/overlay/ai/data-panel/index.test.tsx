// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedDOMTree } from '@sniptale/runtime-contracts/dom-tree';
import { AIModalDataPanel } from './index';

const treeData = {
  context: 'Team details',
  title: 'Selected data',
  structure: [
    {
      id: 'section-1',
      title: 'Team',
      type: 'section',
      selected: true,
      children: [
        {
          id: 'field-1',
          label: 'Status',
          value: 'Open',
          valueType: 'string',
          type: 'field',
          selected: true,
        },
        {
          id: 'table-1',
          type: 'table',
          headers: ['Name', 'Role'],
          selected: true,
          rows: [
            { id: 'row-1', selector: 'tr', selected: true, data: { Name: 'Alice', Role: 'Owner' } },
          ],
        },
      ],
    },
  ],
} satisfies ParsedDOMTree;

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

function required<T extends HTMLElement>(selector: string): T {
  const element = host.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

describe('AIModalDataPanel', () => {
  it('forwards effective column, filtered leaf and loading state through the actual panel', async () => {
    const onSelectedDataChange = vi.fn();
    const render = (isLoading = false, data: ParsedDOMTree | null = treeData) =>
      act(async () => {
        root.render(
          <AIModalDataPanel
            treeData={data}
            selectedData=""
            isLoading={isLoading}
            onSelectedDataChange={onSelectedDataChange}
          />
        );
      });
    await render();
    const selected = () => onSelectedDataChange.mock.lastCall?.[0];
    expect(selected()).toContain('"Role":"Owner"');
    expect(selected()).toContain('"n":"Status"');

    const column = [
      ...host.querySelectorAll<HTMLLabelElement>('[data-ui="ai-modal.table-columns"] label'),
    ]
      .find((label) => label.textContent === 'Role')
      ?.querySelector<HTMLInputElement>('input');
    expect(column?.checked).toBe(true);
    act(() => column?.click());
    expect(selected()).not.toContain('"Role"');
    expect(selected()).toContain('"Name":"Alice"');
    const row = required<HTMLInputElement>('.sniptale-tree-row-table input');
    expect(row.indeterminate).toBe(true);
    expect(required<HTMLInputElement>('input[aria-label="Team"]').indeterminate).toBe(true);

    const filter = required<HTMLInputElement>('input[type="search"]');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
        filter,
        'Status'
      );
      filter.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('.sniptale-tree-row-table')).toBeNull();
    const bulk = required<HTMLButtonElement>('[data-ui="content.ai-drawer.select-visible"]');
    act(() => bulk.click());
    expect(selected()).not.toContain('"n":"Status"');
    expect(selected()).toContain('"Name":"Alice"');
    const beforePending = selected();

    await render(true);
    expect(filter.disabled).toBe(true);
    expect(bulk.disabled).toBe(true);
    expect(
      [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].every(
        (input) => input.disabled
      )
    ).toBe(true);
    act(() => bulk.click());
    expect(selected()).toBe(beforePending);

    await render(false);
    expect(filter.value).toBe('Status');
    expect(bulk.disabled).toBe(false);
    expect(selected()).toBe(beforePending);
    await render(false, null);
    expect(host.firstElementChild).toBeNull();
    expect(selected()).toBe('');
  });
});
