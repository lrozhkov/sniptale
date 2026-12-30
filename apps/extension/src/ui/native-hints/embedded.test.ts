// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { bindEmbeddedHints } from './embedded';

const storage = vi.hoisted(() => ({
  get: vi.fn(),
  subscribe: vi.fn(),
  stop: vi.fn(),
}));
vi.mock('../../composition/persistence/infrastructure/browser-storage', () => ({
  browserStorage: {
    sync: { get: storage.get },
    canObserveChanges: () => true,
    subscribeToChanges: storage.subscribe,
  },
}));

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

it('keeps the host page untouched and prevents stale reads from replacing accepted changes', async () => {
  const site = document.createElement('button');
  site.title = 'Site control';
  const host = document.createElement('div');
  document.body.append(site, host);
  const root = host.attachShadow({ mode: 'open' });
  const button = document.createElement('button');
  button.setAttribute('aria-label', 'Tool');
  root.append(button);
  let deliver!: (changes: unknown, area: string) => void;
  storage.subscribe.mockImplementation((listen) => {
    deliver = listen;
    return storage.stop;
  });
  let complete!: (result: unknown) => void;
  storage.get.mockReturnValue(
    new Promise((resolve) => {
      complete = resolve;
    })
  );
  const dispose = bindEmbeddedHints(root);
  const change = {
    sniptale_settings: { newValue: { interaction: { hand: false, details: true, keys: true } } },
  };
  const cursor = () => host.style.getPropertyValue('--sniptale-action-cursor');
  deliver(change, 'local');
  expect(cursor()).toBe('pointer');
  deliver(change, 'sync');
  complete({});
  await Promise.resolve();
  expect(cursor()).toBe('default');
  site.focus();
  expect(site.title).toBe('Site control');
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  button.focus();
  expect(root.querySelector('[role="tooltip"]')?.textContent).toBe('Tool');
  deliver({ sniptale_settings: {} }, 'sync');
  expect(cursor()).toBe('pointer');
  dispose();
  expect(root.querySelector('[role="tooltip"]')).toBeNull();
  expect(cursor()).toBe('');
  expect(storage.stop).toHaveBeenCalledOnce();
  expect(document.documentElement.hasAttribute('data-sniptale-interactions')).toBe(false);
});
