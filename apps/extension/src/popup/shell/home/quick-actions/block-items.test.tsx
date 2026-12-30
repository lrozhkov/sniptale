// @vitest-environment jsdom

import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  cleanupRenderedNode,
  createQuickAction,
  getContainer,
  renderNode,
} from '../page-shell/popup-home.test.helpers';

const { dynamicIconSpy } = vi.hoisted(() => ({
  dynamicIconSpy: vi.fn(),
}));

vi.mock('../../../../features/quick-actions-presets/catalog', () => ({
  createBundledQuickAction: vi.fn(),
  getCaptureActionDescriptors: vi.fn(),
  getBundledQuickActionConfig: vi.fn(),
  getBundledQuickActions: vi.fn(),
  getQuickActionDisplayName: (action: { id: string }) => `display:${action.id}`,
  isBundledQuickAction: vi.fn(),
  mergeStoredQuickActions: vi.fn(),
  normalizeQuickAction: vi.fn(),
  resetBundledQuickAction: vi.fn(),
}));

vi.mock('./meta', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./meta')>()),
  DynamicIcon: (props: { color?: string; name: string }) => {
    dynamicIconSpy(props);
    return <span data-testid="dynamic-icon">{props.name}</span>;
  },
  getQuickActionColor: vi.fn(),
  getQuickActionMeta: () => 'Visible page',
}));

import { QuickActionListItem } from './block-items/item';

async function renderDensityVariant(
  density: 'regular' | 'compact' | 'dense' | 'tight',
  onTriggerAction: (actionId: string) => void
) {
  await renderNode(
    <QuickActionListItem
      action={createQuickAction({ id: density })}
      presets={[]}
      density={density}
      onTriggerAction={onTriggerAction}
    />
  );
}

function expectDensityMeta(density: 'regular' | 'compact' | 'dense' | 'tight') {
  if (density === 'regular' || density === 'compact') {
    expect(getContainer()?.textContent).toContain('Visible page');
    return;
  }

  expect(getContainer()?.textContent).not.toContain('Visible page');
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  dynamicIconSpy.mockReset();
});

afterEach(() => {
  cleanupRenderedNode();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('renders enabled items across supported density variants and triggers the action id', async () => {
  const onTriggerAction = vi.fn();

  for (const density of ['regular', 'compact', 'dense', 'tight'] as const) {
    await renderDensityVariant(density, onTriggerAction);

    const button = getContainer()?.querySelector('button');
    expect(button?.dataset['popupHint']).toBe('display:' + density);
    expect(button?.dataset['hintLabel']).toBe('display:' + density);
    expect(button?.dataset['hintDescription']).toBe('Visible page');
    expect(button?.getAttribute('aria-keyshortcuts')).toBe('Control+Shift+K');
    expect(button?.hasAttribute('title')).toBe(false);
    const keys = [...button!.querySelectorAll('kbd')];
    expect(keys.map((key) => key.textContent)).toEqual(['Ctrl', 'Shift', 'K']);
    expect(keys[0]?.parentElement?.getAttribute('aria-hidden')).toBe('true');
    expect(button?.className).toContain('group');
    expect(
      button?.querySelector('[data-testid="dynamic-icon"]')?.parentElement?.className
    ).toContain('group-hover:scale-110');
    expect(
      button?.querySelector('[data-testid="dynamic-icon"]')?.parentElement?.className
    ).not.toContain('color-accent');
    expectDensityMeta(density);

    act(() => {
      button?.click();
    });
  }

  expect(onTriggerAction).toHaveBeenNthCalledWith(1, 'regular');
  expect(onTriggerAction).toHaveBeenNthCalledWith(2, 'compact');
  expect(onTriggerAction).toHaveBeenNthCalledWith(3, 'dense');
  expect(onTriggerAction).toHaveBeenNthCalledWith(4, 'tight');
  expect(dynamicIconSpy).toHaveBeenLastCalledWith({ name: 'Camera' });
});

it('renders disabled items with the disabled title and blocks triggering', async () => {
  const onTriggerAction = vi.fn();

  await renderNode(
    <QuickActionListItem
      action={createQuickAction({ id: 'disabled-action' })}
      presets={[]}
      density="tight"
      disabledTitle="Quick actions unavailable"
      onTriggerAction={onTriggerAction}
    />
  );

  const button = getContainer()?.querySelector('button');

  expect(button?.disabled).toBe(true);
  expect(button?.getAttribute('data-popup-hint')).toBe('Quick actions unavailable');
  expect(button?.dataset['hintLabel']).toBe('display:disabled-action');
  expect(button?.dataset['hintDescription']).toBe('Quick actions unavailable');
  expect(button?.hasAttribute('aria-keyshortcuts')).toBe(false);
  expect(button?.querySelector('kbd')).toBeNull();

  act(() => {
    button?.click();
  });

  expect(onTriggerAction).not.toHaveBeenCalled();
  expect(dynamicIconSpy).toHaveBeenCalledWith({
    color: 'var(--sniptale-color-text-dim)',
    name: 'Camera',
  });
});

it('uses the assigned keys after remapping an action and on macOS', async () => {
  vi.stubGlobal('navigator', { platform: 'MacIntel' });
  const hotkey = { ctrlKey: false, altKey: true, metaKey: true, shiftKey: false, key: 'ArrowDown' };
  const draw = (binding: typeof hotkey) =>
    renderNode(
      <QuickActionListItem
        action={createQuickAction({ id: 'remapped', hotkey: binding })}
        presets={[]}
        density="tight"
        onTriggerAction={vi.fn()}
      />
    );
  await draw(hotkey);
  const button = getContainer()!.querySelector('button')!;
  expect(button.getAttribute('aria-keyshortcuts')).toBe('Meta+Alt+ArrowDown');
  expect([...button.querySelectorAll('kbd')].map((key) => key.textContent)).toEqual([
    '⌘',
    '⌥',
    '↓',
  ]);
  await draw({ ...hotkey, metaKey: false, altKey: false, ctrlKey: true, key: 'ы' });
  expect(button.getAttribute('aria-keyshortcuts')).toBe('Control+S');
  expect([...button.querySelectorAll('kbd')].map((key) => key.textContent)).toEqual(['Ctrl', 'S']);
});

it('omits the trailing keys when the quick action has no assigned shortcut', async () => {
  await renderNode(
    <QuickActionListItem
      action={{
        ...createQuickAction({ id: 'no-hotkey' }),
        hotkey: null,
      }}
      presets={[]}
      density="regular"
      onTriggerAction={vi.fn()}
    />
  );

  expect(getContainer()?.querySelector('kbd')).toBeNull();
  expect(getContainer()?.querySelector('[aria-keyshortcuts]')).toBeNull();
});
