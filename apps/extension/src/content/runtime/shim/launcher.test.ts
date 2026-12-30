// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { catalogs } from 'sniptale:i18n/content-shim';
import { readCatalogTranslation } from '../../../platform/i18n/catalog-reader';
import type { AppLocale } from '@sniptale/platform/i18n/config';
import { normalizePageLaunchPreferences } from '../../../contracts/page-launch';
const trusted = vi.hoisted(() => vi.fn(() => false));
vi.mock('../../platform/trusted-events', () => ({ isTrustedDomEvent: trusted }));
import { createShimLauncher } from './launcher';
import { projectShimColors } from './preferences';
import type { ShimLauncherOptions } from './launcher';
let launcher: ReturnType<typeof createShimLauncher> | undefined;
beforeEach(() => {
  trusted.mockReturnValue(false);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({
    length: 1,
    0: new DOMRect(0, 0, 32, 32),
    item: () => new DOMRect(0, 0, 32, 32),
    [Symbol.iterator]: () => [new DOMRect(0, 0, 32, 32)][Symbol.iterator](),
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
});
afterEach(() => {
  launcher?.dispose();
  vi.useRealTimers();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function translator(locale: AppLocale) {
  return (key: string) => readCatalogTranslation(catalogs, locale, key);
}
function options(): ShimLauncherOptions {
  return {
    presentation: {
      preferences: {
        ...normalizePageLaunchPreferences(undefined),
        enabled: true,
        quickActionsCorner: true,
      },
      locale: 'en',
      theme: 'light',
      colors: projectShimColors(undefined),
      translate: translator('en'),
    },
    actions: [{ id: 'action', status: true, hotkey: null, name: '<script>unsafe</script>' }],
    open: vi.fn(async () => undefined),
    trigger: vi.fn(async () => undefined),
    saveCorner: vi.fn(async () => undefined),
  };
}
it('has one named native group, updates accepted corner and disposes without writes', () => {
  const source = options();
  launcher = createShimLauncher(source);
  const host = document.getElementById('sniptale-page-launcher')!;
  expect(host.getAttribute('data-floating-ui-capture-transient')).toBe('true');
  expect(host.style.getPropertyValue('--sniptale-action-cursor')).toBe('pointer');
  source.presentation.hand = false;
  launcher.update(source);
  expect(host.style.getPropertyValue('--sniptale-action-cursor')).toBe('default');
  expect(document.documentElement.style.getPropertyValue('--sniptale-action-cursor')).toBe('');
  const group = host.shadowRoot!.querySelector<HTMLElement>('.group')!;
  expect(group.dataset['hoverOnly']).toBe(String(source.presentation.preferences.hoverOnly));
  source.presentation.preferences.hoverOnly = !source.presentation.preferences.hoverOnly;
  launcher.update(source);
  expect(group.dataset['hoverOnly']).toBe(String(source.presentation.preferences.hoverOnly));
  expect(group.style.right).toBe('20px');
  source.presentation.preferences.corner = 'top-left';
  launcher.update(source);
  expect(group.style.left).toBe('20px');
  expect(group.style.top).toBe('20px');
  launcher.dispose();
  expect(host.isConnected).toBe(false);
  expect(source.saveCorner).not.toHaveBeenCalled();
});
it('refuses synthetic privileged clicks and leaves the site uncovered in hover-only mode', () => {
  const source = options();
  source.presentation.preferences.hoverOnly = true;
  launcher = createShimLauncher(source);
  const shadow = document.getElementById('sniptale-page-launcher')!.shadowRoot!;
  shadow.querySelector<HTMLButtonElement>('button[aria-label="Open page toolbar"]')!.click();
  shadow.querySelector<HTMLButtonElement>('button[aria-label="Quick actions"]')!.click();
  expect(source.open).not.toHaveBeenCalled();
  expect(source.trigger).not.toHaveBeenCalled();
  expect(shadow.querySelector('.menu')).toBeNull();
  expect(shadow.querySelector('.group')!.getAttribute('data-hidden')).toBe('true');
});

function currentShadow() {
  return document.getElementById('sniptale-page-launcher')!.shadowRoot!;
}
function namedButton(name: string) {
  return currentShadow().querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
}
async function flush() {
  for (let index = 0; index < 6; index++) await Promise.resolve();
}
it('hides the menu group before delivery and permits retry after failure', async () => {
  trusted.mockReturnValue(true);
  const source = options();
  let reject!: (error: Error) => void;
  source.trigger = vi.fn(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      })
  );
  launcher = createShimLauncher(source);
  const shadow = currentShadow();
  namedButton('Quick actions').click();
  const item = shadow.querySelector<HTMLButtonElement>('[role="menuitem"]')!;
  expect(item.querySelector('span')?.textContent).toBe('<script>unsafe</script>');
  expect(shadow.querySelector('script')).toBeNull();
  item.click();
  expect(shadow.querySelector('[role="menu"]')).toBeNull();
  expect(shadow.querySelector('.group')!.getAttribute('data-hidden')).toBe('true');
  namedButton('Quick actions').click();
  expect(source.trigger).toHaveBeenCalledOnce();
  reject(new Error('Native refusal'));
  await flush();
  expect(shadow.querySelector('[role="alert"]')!.textContent).toBe('Action failed. Try again.');
  source.trigger = vi.fn(async () => undefined);
  launcher.update(source);
  namedButton('Quick actions').click();
  shadow.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click();
  await flush();
  expect(source.trigger).toHaveBeenCalledOnce();
  expect(shadow.querySelector('[role="alert"]')).toBeNull();
});
it('supports keyboard menu navigation, Escape focus restoration and outside dismissal', () => {
  trusted.mockReturnValue(true);
  const source = options();
  source.actions.push({ id: 'second', status: true, name: 'Second', hotkey: null });
  launcher = createShimLauncher(source);
  const shadow = currentShadow();
  namedButton('Quick actions').click();
  const items = shadow.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
  expect(shadow.activeElement).toBe(items[0]);
  items[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  expect(shadow.activeElement).toBe(items[1]);
  items[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  expect(shadow.activeElement).toBe(items[0]);
  items[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(shadow.querySelector('[role="menu"]')).toBeNull();
  expect(shadow.activeElement).toBe(namedButton('Quick actions'));
  namedButton('Quick actions').click();
  document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  expect(shadow.querySelector('[role="menu"]')).toBeNull();
});
it('keeps the accepted corner on save refusal and discards a pending view on disposal', async () => {
  trusted.mockReturnValue(true);
  const source = options();
  source.saveCorner = vi.fn(async () => {
    throw new Error('Write refused');
  });
  launcher = createShimLauncher(source);
  namedButton('Move corner group').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
  );
  await flush();
  expect(source.saveCorner).toHaveBeenCalledWith('bottom-left', expect.any(Event));
  expect(currentShadow().querySelector<HTMLElement>('.group')!.style.right).toBe('20px');
  expect(currentShadow().querySelector('[role="alert"]')).not.toBeNull();
  let complete!: () => void;
  source.open = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      })
  );
  launcher.update(source);
  namedButton('Open page toolbar').click();
  launcher.dispose();
  complete();
  await flush();
  expect(document.getElementById('sniptale-page-launcher')).toBeNull();
});
it('reveals the entire hover group in its corner and keeps menus available while focused', () => {
  trusted.mockReturnValue(true);
  const source = options();
  source.presentation.preferences.hoverOnly = true;
  launcher = createShimLauncher(source);
  const shadow = currentShadow();
  expect(shadow.querySelector('.group')!.getAttribute('data-hidden')).toBe('true');
  window.dispatchEvent(
    new MouseEvent('pointermove', { clientX: innerWidth - 10, clientY: innerHeight - 10 })
  );
  expect(shadow.querySelector('.group')!.getAttribute('data-hidden')).toBe('false');
  namedButton('Quick actions').click();
  window.dispatchEvent(
    new MouseEvent('pointermove', { clientX: innerWidth / 2, clientY: innerHeight / 2 })
  );
  expect(shadow.querySelector('.group')!.getAttribute('data-hidden')).toBe('false');
  expect(shadow.querySelector('[role="menu"]')).not.toBeNull();
});

it('refreshes accepted actions and locale without closing and preserves logical item focus', async () => {
  trusted.mockReturnValue(true);
  const source = options();
  source.actions.push({ id: 'second', status: true, name: 'Second', hotkey: null });
  launcher = createShimLauncher(source);
  namedButton('Quick actions').click();
  const menu = currentShadow().querySelector('[role="menu"]');
  const next = {
    ...source,
    actions: [
      { id: 'second', status: true, name: 'Renamed second', hotkey: null },
      { ...source.actions[0]!, status: false },
      { id: 'third', status: true, name: 'Third', hotkey: null },
    ],
  };
  launcher.update(next);
  expect(currentShadow().querySelector('[role="menu"]')).toBe(menu);
  expect(currentShadow().activeElement?.querySelector('span')?.textContent).toBe('Renamed second');
  expect(
    [...currentShadow().querySelectorAll('[role="menuitem"]')].map(
      (item) => item.querySelector('span')?.textContent
    )
  ).toEqual(['Renamed second', 'Third']);
  currentShadow().querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[1]!.focus();
  launcher.update({
    ...next,
    presentation: { ...next.presentation, locale: 'ru', translate: translator('ru') },
  });
  expect(currentShadow().querySelector('[role="menu"]')).toBe(menu);
  expect(namedButton('Быстрые действия').getAttribute('aria-expanded')).toBe('true');
  expect(currentShadow().activeElement?.querySelector('span')?.textContent).toBe('Third');
  currentShadow().querySelector<HTMLButtonElement>('[role="menuitem"]')!.click();
  await flush();
  expect(source.trigger).toHaveBeenCalledWith(next.actions[0], expect.any(Event));
});

it('falls back to the nearest surviving item or trigger after removal without stealing outside focus', () => {
  trusted.mockReturnValue(true);
  const source = options();
  source.actions = ['first', 'second', 'third'].map((id) => ({
    id,
    name: id,
    status: true,
    hotkey: null,
  }));
  launcher = createShimLauncher(source);
  namedButton('Quick actions').click();
  currentShadow().querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[1]!.focus();
  const next = { ...source, actions: [source.actions[0]!, source.actions[2]!] };
  launcher.update(next);
  expect(currentShadow().activeElement?.querySelector('span')?.textContent).toBe('third');
  launcher.update({ ...source, actions: [] });
  expect(currentShadow().querySelector('[role="menu"]')).not.toBeNull();
  expect(currentShadow().activeElement).toBe(namedButton('Quick actions'));
  const outside = document.createElement('button');
  document.body.append(outside);
  outside.focus();
  launcher.update(next);
  expect(document.activeElement).toBe(outside);
  expect(currentShadow().querySelectorAll('[role="menuitem"]')).toHaveLength(2);
});

it('refreshes decorative glyphs on icon-only updates while retaining focused action identity', () => {
  trusted.mockReturnValue(true);
  const source = options();
  launcher = createShimLauncher(source);
  namedButton('Quick actions').click();
  const item = () => currentShadow().querySelector<HTMLButtonElement>('[role="menuitem"]')!;
  const original = item().querySelector('svg');
  expect(original).not.toBeNull();
  expect(original!.getAttribute('aria-hidden')).toBe('true');
  const originalGlyph = original!.innerHTML;
  launcher.update({
    ...source,
    actions: source.actions.map((action) => ({ ...action, icon: 'Zap' })),
  });
  expect(item().querySelector('svg')!.innerHTML).not.toBe(originalGlyph);
  expect(currentShadow().activeElement).toBe(item());
  expect(item().querySelector('span')?.textContent).toBe('<script>unsafe</script>');
  expect(currentShadow().querySelector('script')).toBeNull();
});

function shimDigit(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  (currentShadow().activeElement ?? namedButton('Quick actions')).dispatchEvent(event);
  return event;
}
it('assigns first10 enabled ordinals and forwards original trusted0 keyboard event', async () => {
  trusted.mockReturnValue(true);
  const source = options();
  source.actions = [
    { id: 'disabled', name: 'Disabled', status: false, hotkey: null },
    ...Array.from({ length: 11 }, (_, index) => ({
      id: `digit-${index}`,
      name: `Choice ${index + 1}`,
      status: true,
      hotkey: null,
    })),
  ];
  launcher = createShimLauncher(source);
  namedButton('Quick actions').click();
  expect([...currentShadow().querySelectorAll('kbd')].map((node) => node.textContent)).toEqual([
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    '9',
    '0',
  ]);
  const event = shimDigit('0');
  expect(event.defaultPrevented).toBe(true);
  expect(source.trigger).toHaveBeenCalledWith(source.actions[10], event);
  expect(currentShadow().querySelector('[role="menu"]')).toBeNull();
  await flush();
  namedButton('Quick actions').click();
  const next = { ...source, actions: [source.actions[5]!, source.actions[3]!] };
  launcher.update(next);
  const reordered = shimDigit('1');
  expect(source.trigger).toHaveBeenLastCalledWith(next.actions[0], reordered);
});
it('ignores modified, repeated, composing, untrusted, unavailable and consumed shim digits', async () => {
  trusted.mockReturnValue(true);
  const source = options();
  launcher = createShimLauncher(source);
  namedButton('Quick actions').click();
  for (const init of [
    { ctrlKey: true },
    { altKey: true },
    { metaKey: true },
    { shiftKey: true },
    { repeat: true },
    { isComposing: true },
  ]) {
    expect(shimDigit('1', init).defaultPrevented).toBe(false);
  }
  expect(shimDigit('0').defaultPrevented).toBe(false);
  trusted.mockReturnValue(false);
  expect(shimDigit('1').defaultPrevented).toBe(false);
  trusted.mockReturnValue(true);
  const event = new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true });
  event.preventDefault();
  currentShadow().activeElement!.dispatchEvent(event);
  expect(source.trigger).not.toHaveBeenCalled();
  shimDigit('1');
  await flush();
  expect(source.trigger).toHaveBeenCalledOnce();
});

it('retains shim key guards for inherited disable, hidden and inert controls, then permits retry', async () => {
  trusted.mockReturnValue(true);
  const source = options();
  source.trigger = vi.fn().mockRejectedValueOnce(new Error('Refused')).mockResolvedValue(undefined);
  launcher = createShimLauncher(source);
  namedButton('Quick actions').click();
  const trigger = namedButton('Quick actions');
  const fieldset = document.createElement('fieldset');
  trigger.parentElement!.append(fieldset);
  fieldset.append(trigger);
  fieldset.disabled = true;
  expect(shimDigit('1').defaultPrevented).toBe(false);
  fieldset.disabled = false;
  trigger.style.visibility = 'hidden';
  expect(shimDigit('1').defaultPrevented).toBe(false);
  trigger.style.visibility = '';
  const host = document.getElementById('sniptale-page-launcher')!;
  host.setAttribute('inert', '');
  expect(shimDigit('1').defaultPrevented).toBe(false);
  host.removeAttribute('inert');
  expect(source.trigger).not.toHaveBeenCalled();
  shimDigit('1');
  await flush();
  expect(currentShadow().querySelector('[role="alert"]')).not.toBeNull();
  namedButton('Quick actions').click();
  shimDigit('1');
  await flush();
  expect(source.trigger).toHaveBeenCalledTimes(2);
  expect(currentShadow().querySelector('[role="alert"]')).toBeNull();
});

it('shows only the compact icon label and dismisses it without activating the launcher', () => {
  vi.useFakeTimers();
  const source = options();
  source.presentation.preferences.hoverOnly = false;
  launcher = createShimLauncher(source);
  const actions = namedButton('Quick actions');
  const tip = () => currentShadow().querySelector('[role=tooltip]');
  actions.dispatchEvent(new MouseEvent('pointerenter'));
  vi.advanceTimersByTime(599);
  expect(tip()).toBeNull();
  vi.advanceTimersByTime(1);
  expect(tip()?.textContent).toBe('Quick actions');
  actions.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', composed: true }));
  expect(tip()).toBeNull();
  expect(actions.hasAttribute('title')).toBe(false);
  expect(source.open).not.toHaveBeenCalled();
});

function launcherPalette(dark: 'nature' | 'warm') {
  return projectShimColors({
    palettes: {
      schemaVersion: 1,
      light: { selected: 'warm', overrides: {} },
      dark: { selected: dark, overrides: {} },
    },
  });
}

function mountedLauncherRules() {
  const style = currentShadow().querySelector('style')!;
  expect(style.isConnected).toBe(true);
  // jsdom does not expose a sheet for shadow styles. Parse the mounted rules in its document.
  const reader = document.createElement('style');
  reader.textContent = style.textContent;
  document.head.append(reader);
  try {
    return Array.from(reader.sheet!.cssRules).filter(
      (rule): rule is CSSStyleRule => 'selectorText' in rule
    );
  } finally {
    reader.remove();
  }
}

it('binds the mounted group, menu, hint, states and alert to the private surface colors', () => {
  const source = options();
  source.failed = true;
  source.presentation.colors = launcherPalette('nature');
  launcher = createShimLauncher(source);
  const shadow = currentShadow();
  const surface = shadow.querySelector<HTMLElement>('.surface')!;
  const alert = surface.querySelector('[role=alert]');
  expect(alert).not.toBeNull();
  const rules = mountedLauncherRules();
  for (const [selector, property, role] of [
    ['.group', 'background', 'panel'],
    ['.group', 'color', 'text'],
    ['.group', 'border', 'border'],
    ['.menu', 'background', 'panel'],
    ['.menu', 'color', 'text'],
    ['[role=tooltip]', 'background', 'text'],
    ['[role=tooltip]', 'color', 'panel'],
    ['button:enabled:hover', 'background', 'hover'],
    ['button:focus-visible', 'outline', 'focus'],
    ['button.actions[aria-expanded=true]', 'background', 'selected'],
    ['button.actions[aria-expanded=true]::before', 'border-top-color', 'accent'],
    ['.error', 'background', 'panel'],
    ['.error', 'color', 'danger'],
  ] as const) {
    const rule = rules.findLast(
      (entry) =>
        entry.selectorText.split(',').some((item) => item.trim() === selector) &&
        entry.style.getPropertyValue(property)
    );
    const key = '--sniptale-launcher-' + role;
    expect(rule?.style.getPropertyValue(property)).toContain('var(' + key + ')');
    expect(surface.style.getPropertyValue(key)).toBe(source.presentation.colors.light[role]);
  }
  expect(surface.style.getPropertyValue('--sniptale-launcher-danger')).toBe('#AF1937');
  launcher.update({
    ...source,
    presentation: { ...source.presentation, theme: 'dark' },
  });
  expect(surface.querySelector('[role=alert]')).toBe(alert);
  expect(surface.style.getPropertyValue('--sniptale-launcher-danger')).toBe('#FF9C97');
  expect(shadow.host.getAttribute('style')).not.toContain('--sniptale-launcher-');
  expect(document.documentElement.style.getPropertyValue('--sniptale-launcher-panel')).toBe('');
});

it('switches System and same-mode colors without replacing the open hint or focused menu', () => {
  vi.useFakeTimers();
  trusted.mockReturnValue(true);
  const listeners = new Set<() => void>();
  const media = {
    matches: false,
    addEventListener: vi.fn((_type: string, fn: () => void) => listeners.add(fn)),
    removeEventListener: vi.fn((_type: string, fn: () => void) => listeners.delete(fn)),
  };
  vi.stubGlobal('matchMedia', () => media);
  const changeSystem = (dark: boolean) => {
    media.matches = dark;
    listeners.forEach((listener) => listener());
  };
  const source = options();
  source.presentation.theme = 'system';
  source.presentation.colors = launcherPalette('nature');
  launcher = createShimLauncher(source);
  const shadow = currentShadow();
  const surface = shadow.querySelector<HTMLElement>('.surface')!;
  const group = surface.querySelector<HTMLElement>('.group')!;
  const panel = () => surface.style.getPropertyValue('--sniptale-launcher-panel');
  const accent = () => surface.style.getPropertyValue('--sniptale-launcher-accent');
  const corner = group.style.cssText;
  const actions = namedButton('Quick actions');
  actions.dispatchEvent(new MouseEvent('pointerenter'));
  vi.advanceTimersByTime(600);
  const hint = surface.querySelector('[role=tooltip]');
  expect(hint).not.toBeNull();
  expect(panel()).toBe('#FFFFFF');
  expect(accent()).toBe('#934019');
  changeSystem(true);
  expect(surface.querySelector('[role=tooltip]')).toBe(hint);
  expect(panel()).toBe('#242527');
  expect(accent()).toBe('#74E2C1');
  expect(shadow.host.getAttribute('data-theme')).toBe('dark');

  actions.click();
  const menu = surface.querySelector<HTMLElement>('[role=menu]')!;
  const focused = menu.querySelector('[role=menuitem]');
  expect(shadow.activeElement).toBe(focused);
  menu.scrollTop = 13;
  const warm = { ...source.presentation, colors: launcherPalette('warm') };
  launcher.update({ ...source, presentation: warm });
  expect(media.addEventListener).toHaveBeenCalledOnce();
  expect(panel()).toBe('#242527');
  expect(accent()).toBe('#FFB387');
  expect(shadow.activeElement).toBe(focused);
  expect(surface.querySelector('[role=menu]')).toBe(menu);
  expect(menu.scrollTop).toBe(13);

  launcher.update({ ...source, presentation: { ...warm, theme: 'dark' } });
  expect(listeners.size).toBe(0);
  changeSystem(false);
  expect(panel()).toBe('#242527');
  expect(accent()).toBe('#FFB387');
  launcher.update({
    ...source,
    presentation: { ...warm, colors: projectShimColors(undefined) },
  });
  expect(panel()).toBe('#FFFFFF');
  expect(shadow.host.getAttribute('data-theme')).toBe('light');
  expect(shadow.activeElement).toBe(focused);
  expect(group.style.cssText).toBe(corner);
  expect(source.saveCorner).not.toHaveBeenCalled();
  expect(listeners.size).toBe(1);
  launcher.dispose();
  expect(listeners.size).toBe(0);
  expect(media.removeEventListener).toHaveBeenCalledTimes(2);
  changeSystem(true);
  expect(panel()).toBe('#FFFFFF');
});
