// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  formatNumber: (value: number) => String(value),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));

import { ViewportSelectorButton } from './views';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

async function renderButton(props: Parameters<typeof ViewportSelectorButton>[0]) {
  await act(async () => {
    root?.render(<ViewportSelectorButton {...props} />);
  });
}

it('exposes menu disclosure semantics and updates aria-expanded and data-menu-open', async () => {
  const onToggle = vi.fn();
  await renderButton({
    currentViewport: null,
    disabled: false,
    isOpen: false,
    onToggle,
  });

  const button = container?.querySelector<HTMLButtonElement>(
    '[data-ui="content.toolbar.viewport-button"]'
  );
  if (!button) {
    throw new Error('Expected viewport selector button');
  }

  expect(button.getAttribute('aria-haspopup')).toBe('menu');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(button.getAttribute('data-menu-open')).toBe('false');
  expect(button.getAttribute('data-menu-indicator')).toBe('true');
  expect(button.getAttribute('data-active')).toBeNull();
  expect(button.querySelector('svg')).not.toBeNull();

  await renderButton({
    currentViewport: null,
    disabled: false,
    isOpen: true,
    onToggle,
  });

  expect(button.getAttribute('aria-haspopup')).toBe('menu');
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(button.getAttribute('data-menu-open')).toBe('true');
});

it('renders the active viewport badge and only forwards toggle clicks when enabled', async () => {
  const onToggle = vi.fn();
  await renderButton({
    currentViewport: { presetId: 'preset-hd', target: 'window', width: 1280, height: 720 },
    disabled: false,
    isOpen: false,
    onToggle,
  });

  const button = container?.querySelector<HTMLButtonElement>(
    '[data-ui="content.toolbar.viewport-button"]'
  );
  if (!button) {
    throw new Error('Expected viewport selector button');
  }

  expect(button.getAttribute('data-active')).toBe('true');
  expect(button.querySelector('.sniptale-viewport-badge')?.textContent).toBe('1280720');
  expect(button.querySelector('svg')).toBeNull();

  await act(async () => {
    button.click();
  });
  expect(onToggle).toHaveBeenCalledTimes(1);

  await renderButton({
    currentViewport: { presetId: 'preset-hd', target: 'window', width: 1280, height: 720 },
    disabled: true,
    isOpen: false,
    onToggle,
  });

  expect(button.disabled).toBe(true);
  await act(async () => {
    button.click();
  });
  expect(onToggle).toHaveBeenCalledTimes(1);
});
