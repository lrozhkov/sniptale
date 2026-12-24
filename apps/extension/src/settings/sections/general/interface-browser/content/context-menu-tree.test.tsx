// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadSettingsCatalogFixture,
  prepareSettingsTranslations,
} from '../../../../catalog-fixture.test-support';
import type { ContextMenuTree } from '../../../../../contracts/settings/context-menu-layout';
import { ContextMenuTreeView } from './context-menu-tree';

vi.mock('@sniptale/ui/product-feedback/confirm-dialog', () => ({
  ProductConfirmDialog: ({
    title,
    message,
    onConfirm,
    onCancel,
  }: {
    title: string;
    message: string;
    onConfirm(): void;
    onCancel(): void;
  }) => (
    <div role="dialog">
      <h2>{title}</h2>
      <p>{message}</p>
      <button type="button" onClick={onConfirm}>
        Confirm removal
      </button>
      <button type="button" onClick={onCancel}>
        Cancel removal
      </button>
    </div>
  ),
}));

const initial: ContextMenuTree = {
  version: 2,
  nodes: [
    { type: 'command', command: 'sniptale.settings', enabled: true },
    {
      type: 'section',
      id: 'tools',
      title: 'Tools',
      enabled: true,
      children: [{ type: 'command', command: 'sniptale.gallery', enabled: true }],
    },
    { type: 'command', command: 'sniptale.video.tab', enabled: true },
  ],
};
const catalog = [
  { command: 'sniptale.settings', label: 'Settings', group: 'Open', available: true },
  { command: 'sniptale.gallery', label: 'Gallery', group: 'Open', available: true },
  { command: 'sniptale.video.tab', label: 'Tab video', group: 'Video', available: true },
  { command: 'sniptale.export.start', label: 'Export', group: 'Export', available: true },
];
let container: HTMLDivElement;
let root: Root;
let latest: ContextMenuTree;
function Harness({ start = initial }: { start?: ContextMenuTree }) {
  const [tree, setTree] = useState(start);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  latest = tree;
  return (
    <ContextMenuTreeView
      tree={tree}
      catalog={catalog}
      locale="en"
      selectedKey={selectedKey}
      onSelect={setSelectedKey}
      onChange={setTree}
      expanded={expanded}
      onExpanded={setExpanded}
      onAnnounce={() => undefined}
    />
  );
}
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<Harness />));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
function row(key: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(`[data-tree-key="${key}"]`);
  if (!found) throw new Error(`Missing row ${key}`);
  return found;
}
async function key(target: HTMLElement, value: string, altKey = false) {
  await act(async () =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: value, altKey, bubbles: true }))
  );
}
async function click(label: string) {
  const found = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.getAttribute('aria-label') === label || button.textContent?.trim() === label
  );
  if (!found) throw new Error(`Missing button ${label}`);
  await act(async () => found.click());
}

it('keeps tree arrow navigation and uses Alt+arrows for movement without move buttons', async () => {
  await act(async () => row('command:sniptale.settings').focus());
  await key(row('command:sniptale.settings'), 'ArrowDown');
  expect(document.activeElement).toBe(row('section:tools'));
  await key(row('section:tools'), 'ArrowRight');
  await key(row('section:tools'), 'ArrowRight');
  expect(document.activeElement).toBe(row('command:sniptale.gallery'));
  await key(row('command:sniptale.gallery'), 'ArrowLeft');
  expect(document.activeElement).toBe(row('section:tools'));
  expect(container.querySelector('button[aria-label^="Move up"]')).toBeNull();
  await key(row('command:sniptale.video.tab'), 'ArrowUp', true);
  expect(latest.nodes[1]).toMatchObject({ command: 'sniptale.video.tab' });
  await key(row('command:sniptale.video.tab'), 'ArrowDown', true);
  expect(latest.nodes[2]).toMatchObject({ command: 'sniptale.video.tab' });
});

it('confirms section removal and moves descendants to its parent without loss', async () => {
  const removeSectionButton = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Remove section and move actions to its parent: Tools"]'
  );
  expect(removeSectionButton?.getAttribute('title')).toBe(
    'Remove section and move actions to its parent'
  );
  await click('Remove section and move actions to its parent: Tools');
  expect(container.querySelector('[role="dialog"]')).toBeTruthy();
  expect(latest.nodes[1]).toMatchObject({ id: 'tools' });
  await click('Confirm removal');
  expect(latest.nodes.map((node) => (node.type === 'command' ? node.command : node.id))).toEqual([
    'sniptale.settings',
    'sniptale.gallery',
    'sniptale.video.tab',
  ]);
});

it('creates a section inside a selected section and commits its name before saving', async () => {
  await act(async () => row('section:tools').focus());
  await click('Add');
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Section name"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, 'Nested');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(latest.nodes[1]).toMatchObject({
    children: [{ command: 'sniptale.gallery' }, { type: 'section', title: 'Nested' }],
  });
});

it('renames an existing section with F2 without permanent row controls', async () => {
  await key(row('section:tools'), 'F2');
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Section name"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, 'Tools updated');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(latest.nodes[1]).toMatchObject({ id: 'tools', title: 'Tools updated' });
});

it('renames a section with a pointer double-click', async () => {
  await act(async () =>
    row('section:tools')
      .querySelector('[title="Tools"]')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  );
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Section name"]')!;
  expect(input?.value).toBe('Tools');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, 'Pointer tools');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(latest.nodes[1]).toMatchObject({ title: 'Pointer tools' });
});

it('does not turn a displayed command label into a title override on pointer blur', async () => {
  await act(async () =>
    row('command:sniptale.settings')
      .querySelector('[title="Settings"]')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  );
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Rename: Settings"]')!;
  expect(input.value).toBe('');
  expect(input.placeholder).toBe('Settings');
  await act(async () => input.blur());
  expect(latest.nodes[0]).toMatchObject({ command: 'sniptale.settings' });
  expect(latest.nodes[0]).not.toHaveProperty('title');
});

it('exposes a rename row button for both sections and commands with matching input labels', async () => {
  await click('Rename: Tools');
  const sectionInput = container.querySelector<HTMLInputElement>(
    'input[aria-label="Section name"]'
  )!;
  expect(sectionInput.value).toBe('Tools');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(sectionInput, 'Utilities');
    sectionInput.dispatchEvent(new Event('input', { bubbles: true }));
    sectionInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(latest.nodes[1]).toMatchObject({ id: 'tools', title: 'Utilities' });

  await click('Rename: Settings');
  const commandInput = container.querySelector<HTMLInputElement>(
    'input[aria-label="Rename: Settings"]'
  )!;
  expect(commandInput.placeholder).toBe('Settings');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(commandInput, 'Preferences');
    commandInput.dispatchEvent(new Event('input', { bubbles: true }));
    commandInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(latest.nodes[0]).toMatchObject({ command: 'sniptale.settings', title: 'Preferences' });
});

it('moves keyboard focus to the first rendered child when an earlier child is disabled', async () => {
  const start: ContextMenuTree = {
    version: 2,
    nodes: [
      {
        type: 'section',
        id: 'tools',
        title: 'Tools',
        enabled: true,
        children: [
          { type: 'command', command: 'sniptale.gallery', enabled: false },
          { type: 'command', command: 'sniptale.settings', enabled: true },
        ],
      },
    ],
  };
  await act(async () => root.render(<Harness key="disabled-child" start={start} />));
  await act(async () => row('section:tools').focus());
  await key(row('section:tools'), 'ArrowRight');
  await key(row('section:tools'), 'ArrowRight');
  expect(document.activeElement).toBe(row('command:sniptale.settings'));
});

it('omits legacy disabled sections and has no folder state switch', async () => {
  const start: ContextMenuTree = {
    version: 2,
    nodes: [{ type: 'section', id: 'hidden', title: 'Hidden', enabled: false, children: [] }],
  };
  await act(async () => root.render(<Harness key="hidden" start={start} />));
  expect(container.querySelector('[data-tree-key="section:hidden"]')).toBeNull();
  expect(container.querySelector('[role="switch"]')).toBeNull();
  expect(container.textContent).not.toContain('Restore hidden sections');
  await act(async () => root.render(<Harness key="active-section" />));
  expect(row('section:tools').querySelector('[role="switch"]')).toBeNull();
});

it('creates a visible section when only legacy disabled sections exist and can cancel it', async () => {
  const start: ContextMenuTree = {
    version: 2,
    nodes: [{ type: 'section', id: 'disabled', title: 'Disabled', enabled: false, children: [] }],
  };
  await act(async () => root.render(<Harness key="disabled-creation" start={start} />));
  expect(container.querySelector('[data-tree-key="section:disabled"]')).toBeNull();
  await click('Add');
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Section name"]');
  expect(input).not.toBeNull();
  expect(latest.nodes[0]).toEqual(start.nodes[0]);
  expect(latest.nodes).toHaveLength(2);
  expect(document.activeElement).toBe(input);
  await key(input!, 'Escape');
  expect(latest).toEqual(start);
});

it('explains an expanded empty user section without changing its contents', async () => {
  const start: ContextMenuTree = {
    version: 2,
    nodes: [{ type: 'section', id: 'custom', title: 'Custom', enabled: true, children: [] }],
  };
  await act(async () => root.render(<Harness key="empty-custom" start={start} />));
  expect(container.textContent).not.toContain('No commands in this section.');
  await key(row('section:custom'), 'ArrowRight');
  expect(container.textContent).toContain(
    'No commands in this section. Select a command from the catalog to add it.'
  );
  expect(latest).toEqual(start);
  await key(row('section:custom'), 'ArrowLeft');
  expect(container.textContent).not.toContain('No commands in this section.');
});

vi.mock('../../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadSettingsCatalogFixture>[0]) =>
    loadSettingsCatalogFixture(locale),
}));

beforeAll(() => prepareSettingsTranslations('en'));
