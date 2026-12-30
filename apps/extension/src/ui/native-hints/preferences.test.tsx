// @vitest-environment jsdom

import { act, type ContextType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { translate } from '../../platform/i18n';
import { InteractionContext, type InteractionMode } from './interaction';
import { InteractionSwitches } from './preferences';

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

function show(
  mode: InteractionMode,
  menu: boolean,
  state: Partial<ContextType<typeof InteractionContext>> = {}
) {
  const change = vi.fn();
  const close = vi.fn();
  const value: ContextType<typeof InteractionContext> = {
    preferences: { hand: false, details: false, keys: true, video: { details: true } },
    status: 'ready',
    readOnly: false,
    change,
    retry: vi.fn(),
    ...state,
  };
  act(() =>
    root.render(
      <InteractionContext.Provider value={value}>
        <div onClick={close}>
          <InteractionSwitches mode={mode} menu={menu} />
        </div>
      </InteractionContext.Provider>
    )
  );
  const details = host.querySelector<HTMLButtonElement>('[data-ui="interaction.details"]')!;
  const keys = host.querySelector<HTMLButtonElement>('[data-ui="interaction.keys"]')!;
  return { details, keys, change, close };
}

it('keeps the editor menu open and changes just the selected override', () => {
  const { details, keys, change, close } = show('video', true);
  expect(host.querySelectorAll('[role="menuitemcheckbox"]')).toHaveLength(2);
  expect(details.textContent).toBe(translate('common.interaction.details'));
  expect(keys.textContent).toBe(translate('common.interaction.keys'));
  expect(details.getAttribute('aria-checked')).toBe('true');
  expect(keys.getAttribute('aria-checked')).toBe('true');
  act(() => details.click());
  act(() => keys.click());
  expect(change.mock.calls).toEqual([
    [{ video: { details: false } }],
    [{ video: { keys: false } }],
  ]);
  expect(close).not.toHaveBeenCalled();
});

it('labels both command dialog switches and leaves general choices unscoped', () => {
  const { details, keys, change } = show('all', false);
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(2);
  expect(details.getAttribute('aria-label')).toBe(translate('common.interaction.details'));
  expect(keys.getAttribute('aria-label')).toBe(translate('common.interaction.keys'));
  expect(details.getAttribute('aria-checked')).toBe('false');
  expect(keys.getAttribute('aria-checked')).toBe('true');
  act(() => details.click());
  act(() => keys.click());
  expect(change.mock.calls).toEqual([[{ details: true }], [{ keys: false }]]);
});

it.each(['loading', 'saving'] as const)('blocks menu and dialog writes while %s', (status) => {
  const menu = show('image', true, { status });
  expect(menu.details.getAttribute('aria-disabled')).toBe('true');
  expect(host.querySelector('[role="group"]')?.getAttribute('aria-busy')).toBe(
    String(status === 'saving')
  );
  act(() => menu.details.click());
  expect(menu.change).not.toHaveBeenCalled();
  expect(menu.close).not.toHaveBeenCalled();
  const dialog = show('image', false, { status });
  expect(dialog.keys.disabled).toBe(true);
  act(() => dialog.keys.click());
  expect(dialog.change).not.toHaveBeenCalled();
});
