// @vitest-environment jsdom

import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultInterfacePalette } from '../../../../../contracts/settings/interface-palette';
import {
  resolvePalette,
  type PaletteFamily,
  type PaletteMode,
} from '../../../../../contracts/settings/palette-colors';
import type { PaletteDraft } from '../../../../../composition/persistence/interface-palette';
import { InspectorLayout } from '../../../../../ui/compact-inspector-controls/layout';
import {
  SettingsGroup,
  SettingsNavigationLockProvider,
  useSettingsNavigationLock,
} from '../../../../section-surface';
import { PaletteEditor } from './palette-editor';

const owner = vi.hoisted(() => ({
  prepare: vi.fn(),
  change: vi.fn(),
  read: vi.fn(),
  bind: vi.fn(),
  take: vi.fn(),
  refresh: vi.fn(),
  snapshot: vi.fn(),
  subscribe: vi.fn(),
}));

vi.mock('../../../../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../../../../platform/i18n')>()),
  translate: (key: string) => key,
  useAppLocale: () => 'en',
}));
vi.mock('../../../../../ui/theme', async (original) => ({
  ...(await original<typeof import('../../../../../ui/theme')>()),
  getAppThemeSnapshot: owner.snapshot,
  subscribeAppTheme: owner.subscribe,
  refreshAppTheme: owner.refresh,
}));
vi.mock('../../../../../composition/persistence/interface-palette', async (original) => ({
  ...(await original<typeof import('../../../../../composition/persistence/interface-palette')>()),
  prepareInterfacePaletteEdit: owner.prepare,
  changeInterfacePalette: owner.change,
  readInterfacePaletteEdit: owner.read,
  takePaletteDraft: owner.take,
  bindPaletteDraft: owner.bind,
}));

function record(family: PaletteFamily = 'sniptale', revision = 2, generation = 'first') {
  const palettes = defaultInterfacePalette();
  palettes.light.selected = family;
  return { status: 'ready', version: { generation, revision }, palettes };
}

function snapshot(theme: PaletteMode = 'light', preference: PaletteMode | 'system' = 'system') {
  return {
    preference,
    theme,
    palettes: defaultInterfacePalette(),
    colors: {
      light: resolvePalette('light', 'sniptale'),
      dark: resolvePalette('dark', 'sniptale'),
    },
  };
}

let container: HTMLDivElement;
let root: Root;
let listener: () => void;
let transfer: () => PaletteDraft | null;
const release = vi.fn();

function Surface() {
  const { locked } = useSettingsNavigationLock();
  return (
    <div data-locked={locked}>
      <InspectorLayout>
        <PaletteEditor locale="en">
          {(controls) => <SettingsGroup title="Appearance">{controls}</SettingsGroup>}
        </PaletteEditor>
      </InspectorLayout>
    </div>
  );
}

async function mount() {
  await act(async () =>
    root.render(
      <StrictMode>
        <SettingsNavigationLockProvider>
          <Surface />
        </SettingsNavigationLockProvider>
      </StrictMode>
    )
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  owner.prepare.mockResolvedValue(record());
  owner.change.mockResolvedValue(record('nature', 3));
  owner.read.mockResolvedValue(record());
  owner.snapshot.mockReturnValue(snapshot());
  owner.refresh.mockResolvedValue(undefined);
  owner.take.mockReturnValue(null);
  owner.bind.mockImplementation((read: typeof transfer) => {
    transfer = read;
    return release;
  });
  owner.subscribe.mockImplementation((notify: () => void) => {
    listener = notify;
    return () => undefined;
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function node<T extends HTMLElement = HTMLButtonElement>(selector: string) {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error('Missing ' + selector);
  return element;
}

function control(name: string) {
  return node('[data-ui="settings.palette.' + name + '"]');
}

async function click(button: HTMLElement) {
  await act(async () => {
    button.focus();
    button.click();
  });
}

function key(target: EventTarget, code: string) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: code })
    );
  });
}

async function open(mode: PaletteMode = 'light') {
  const button = node('[data-ui="settings.palette.open"][data-mode="' + mode + '"]');
  await click(button);
  return button;
}

function family(id: PaletteFamily) {
  return node('[data-ui="settings.palette.family"][data-family="' + id + '"]');
}

function field(id: string) {
  return '[data-ui="settings.palette.field"][data-field="' + id + '"]';
}

function type(input: HTMLInputElement, raw: string) {
  act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, raw);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function enter(id: string, value: string) {
  await click(node(field(id) + ' [data-ui="shared.ui.color-selector.value-trigger"]'));
  const input = node<HTMLInputElement>(field(id) + ' input');
  type(input, value);
  key(input, 'Enter');
  return input;
}

it('requires a fresh warning choice before switching family or applying a draft', async () => {
  const prior = record('warm');
  prior.palettes.light.overrides = { nature: { accent: '#17654C', legacy: true } };
  owner.prepare.mockResolvedValue(prior);
  const result = record('nature', 3);
  result.palettes.light.overrides = { nature: { accent: '#2A765A', legacy: true } };
  owner.change.mockResolvedValueOnce({ status: 'busy' }).mockResolvedValueOnce(result);
  await mount();
  await open();
  await click(family('nature'));
  await enter('accent', '#2A765A');
  expect(control('contrast').textContent).toContain('settings.appearance.palette.below');
  expect(control('apply').textContent).toContain('settings.appearance.palette.saveAnyway');
  expect(control('apply').disabled).toBe(false);
  expect(owner.change).not.toHaveBeenCalled();
  await click(family('neutral'));
  expect(control('save-family').textContent).toContain('settings.appearance.palette.saveAnyway');
  expect(document.activeElement).not.toBe(control('save-family'));
  key(document.activeElement!, 'Escape');
  expect(owner.change).not.toHaveBeenCalled();
  await click(control('apply'));
  expect(control('editor').textContent).toContain('settings.appearance.palette.busy');
  expect(owner.change).toHaveBeenCalledWith(prior.version, {
    action: 'apply',
    mode: 'light',
    family: 'nature',
    overrides: { accent: '#2A765A', legacy: true },
    contrastAcceptance: expect.any(Object),
  });
  expect(transfer()).not.toHaveProperty('contrastAcceptance');
  await enter('accent', '#FFFFFF');
  expect(control('apply').disabled).toBe(true);
  await enter('accent', '#2A765A');
  await click(family('neutral'));
  await click(control('save-family'));
  expect(owner.change).toHaveBeenCalledTimes(2);
  expect(transfer()?.family).toBe('neutral');
});

it('recovers without relying on edited colors and restores the previous choice once', async () => {
  const prior = record();
  prior.palettes.light.overrides = {
    sniptale: { secondary: '#737373' },
    nature: { border: '#123456', legacy: true },
  };
  const applied = record('nature', 3);
  applied.palettes.light.overrides = {
    sniptale: { secondary: '#737373' },
    nature: { border: '#123456', legacy: true, accent: '#17644C' },
  };
  owner.prepare.mockResolvedValue(prior);
  owner.change
    .mockResolvedValueOnce(applied)
    .mockResolvedValueOnce({ ...prior, version: { ...prior.version, revision: 4 } });
  await mount();
  await open();
  await click(family('nature'));
  await enter('accent', '#17644C');
  await click(control('apply'));
  expect(transfer()).toBeNull();
  await click(control('undo'));
  expect(owner.change).toHaveBeenCalledOnce();
  expect(
    control('confirm-undo')
      .closest<HTMLElement>('[data-theme]')
      ?.style.getPropertyValue('--sniptale-palette-light-secondary')
  ).toBe('#525D75');
  key(document.activeElement!, 'Escape');
  expect(container.querySelector('[data-ui="settings.palette.confirm-undo"]')).toBeNull();
  await click(control('undo'));
  await click(control('confirm-undo'));
  expect(owner.change).toHaveBeenLastCalledWith(applied.version, {
    action: 'undo',
    mode: 'light',
    family: 'nature',
    overrides: { border: '#123456', legacy: true },
    selected: 'sniptale',
    contrastAcceptance: expect.any(Object),
  });
  expect(container.querySelector('[data-ui="settings.palette.undo"]')).toBeNull();
  expect(control('saved').textContent).toContain('settings.appearance.palette.undone');
});

it('keeps preferences separate from the edited pair and applies one versioned profile', async () => {
  const saved = record('sniptale', 3);
  saved.palettes.dark = { selected: 'nature', overrides: { nature: { border: '#112233' } } };
  owner.change.mockResolvedValueOnce(saved);
  await mount();
  expect(owner.prepare).not.toHaveBeenCalled();
  expect(container.querySelectorAll('[data-ui="settings.palette.open"]')).toHaveLength(2);
  await open('dark');
  expect(container.querySelector('[data-locked="true"]')).not.toBeNull();
  expect(control('apply').disabled).toBe(true);
  const pickAccent = async (value?: string) => {
    await click(node(field('accent') + ' [data-ui="shared.ui.color-selector.picker-trigger"]'));
    const picker = '[data-ui="shared.ui.color-selector.picker"]';
    if (value) type(node<HTMLInputElement>(picker + ' input[type="text"]'), value);
    await click(node(picker + ' > div:last-child > button:last-child'));
  };
  await pickAccent();
  expect(transfer()?.overrides).toEqual({});
  expect(control('apply').disabled).toBe(true);
  await pickAccent('#ABCDEF');
  expect(transfer()?.overrides).toEqual({ accent: '#ABCDEF' });
  await pickAccent();
  expect(transfer()?.overrides).toEqual({ accent: '#ABCDEF' });
  await pickAccent(resolvePalette('dark', 'sniptale').accent.toLowerCase());
  expect(transfer()?.overrides).toEqual({});
  expect(control('apply').disabled).toBe(true);
  key(family('sniptale'), 'ArrowRight');
  expect(family('neutral').getAttribute('aria-checked')).toBe('true');
  key(family('neutral'), 'ArrowLeft');
  await click(family('nature'));
  expect(control('preview').style.getPropertyValue('--sniptale-palette-dark-accent')).toBe(
    '#74E2C1'
  );
  expect(document.body.style.getPropertyValue('--sniptale-palette-dark-accent')).toBe('');
  const additional = control('additional');
  expect(additional.parentElement?.closest('.sniptale-disclosure')).toBeNull();
  expect(additional.matches('details.sniptale-disclosure[data-variant="structural"]')).toBe(true);
  await click(node('[data-ui="settings.palette.additional"] summary'));
  expect(additional.hasAttribute('open')).toBe(true);
  await enter('border', '112233');
  owner.snapshot.mockReturnValue(snapshot('dark'));
  act(() => listener());
  expect(transfer()).toMatchObject({
    mode: 'dark',
    family: 'nature',
    overrides: { border: '#112233' },
  });
  expect(owner.change).not.toHaveBeenCalled();
  await click(control('apply'));
  expect(owner.change).toHaveBeenCalledExactlyOnceWith(record().version, {
    action: 'apply',
    mode: 'dark',
    family: 'nature',
    overrides: { border: '#112233' },
  });
  expect(transfer()).toBeNull();
  expect(owner.refresh).toHaveBeenCalledOnce();
  expect(control('saved')).toBeTruthy();
  expect(container.querySelector('[data-locked="false"]')).not.toBeNull();
});

it('keeps the typed draft on system changes and gives Escape to the upper layer first', async () => {
  await mount();
  const opener = await open();
  await click(family('warm'));
  const input = await enter('accent', '#1234');
  expect(control('apply').disabled).toBe(true);
  expect(transfer()?.input).toEqual({ field: 'accent', value: '#1234' });
  owner.snapshot.mockReturnValue(snapshot('dark'));
  act(() => listener());
  expect(input.value).toBe('#1234');
  expect(control('editor').dataset['mode']).toBe('light');
  type(input, 'transparent');
  expect(transfer()?.input).toBeUndefined();
  key(input, 'Escape');
  const swatch = node(field('accent') + ' [data-ui="shared.ui.color-selector.picker-trigger"]');
  await click(swatch);
  const hex = node<HTMLInputElement>(
    '[data-ui="shared.ui.color-selector.picker"] input[type="text"]'
  );
  type(hex, '#112233');
  expect(control('preview').style.getPropertyValue('--sniptale-palette-light-accent')).toBe(
    '#112233'
  );
  key(hex, 'Escape');
  expect(document.activeElement).toBe(swatch);
  expect(control('preview').style.getPropertyValue('--sniptale-palette-light-accent')).toBe(
    '#934019'
  );
  key(swatch, 'Escape');
  const keep = node('[data-discard-return="true"]');
  expect(document.activeElement).toBe(keep);
  key(keep, 'Escape');
  expect(document.activeElement).toBe(swatch);
  await click(control('cancel'));
  await click(node('[role="alertdialog"] button:last-child'));
  expect(document.activeElement).toBe(opener);
  expect(owner.change).not.toHaveBeenCalled();
});

it('requires a separate confirmation for contrast repair and for switching edited families', async () => {
  await mount();
  await open();
  await click(family('warm'));
  await enter('accent', '#e7c693');
  expect(control('apply').disabled).toBe(true);
  expect(control('contrast').textContent).toContain('∶1');
  await click(control('suggest'));
  expect(transfer()?.overrides.accent).toBe('#E7C693');
  await click(control('confirm-shade'));
  expect(control('apply').disabled).toBe(false);
  const applied = record('warm', 3);
  applied.palettes.light.overrides = { warm: transfer()!.overrides };
  owner.change.mockResolvedValueOnce(applied);
  await click(family('neutral'));
  key(document.activeElement!, 'Escape');
  expect(family('warm').getAttribute('aria-checked')).toBe('true');
  await click(family('neutral'));
  await click(control('save-family'));
  expect(owner.change).toHaveBeenCalledOnce();
  expect(transfer()?.family).toBe('neutral');
  expect(transfer()?.version.revision).toBe(3);
  await enter('accent', '#112233');
  await click(family('nature'));
  await click(node('[data-ui="settings.palette.confirm"] button:nth-child(2)'));
  expect(transfer()?.family).toBe('nature');
  expect(owner.change).toHaveBeenCalledOnce();
});

it('switches an edited old palette to the new base only on its final reset', async () => {
  const prior = record('warm');
  prior.palettes.light.overrides = {
    warm: { accent: '#8F381A', legacy: true },
    nature: { border: '#334455', legacy: true },
  };
  owner.prepare.mockResolvedValue(prior);
  await mount();
  await open();
  const panel = () => control('preview').style.getPropertyValue('--sniptale-palette-light-panel');
  expect(panel()).toBe('#FFFCF8');
  await enter('accent', '#934019');
  expect(transfer()?.overrides).toEqual({ accent: '#934019', legacy: true });
  expect(panel()).toBe('#FFFCF8');
  await click(control('reset-field'));
  expect(panel()).toBe('#FFFFFF');
  expect(transfer()?.overrides).toEqual({});
  await enter('accent', '#8F381A');
  expect(panel()).toBe('#FFFFFF');
  expect(control('apply').disabled).toBe(false);
  const saved = record('warm', 3);
  saved.palettes.light.overrides = {
    ...prior.palettes.light.overrides,
    warm: { accent: '#8F381A' },
  };
  owner.change.mockResolvedValueOnce(saved);
  await click(control('apply'));
  expect(owner.change).toHaveBeenCalledWith(prior.version, {
    action: 'apply',
    mode: 'light',
    family: 'warm',
    overrides: { accent: '#8F381A' },
  });
});

it('resets one color, one family and both profiles only after deliberate actions', async () => {
  const prior = record('warm');
  prior.palettes.light.overrides = {
    warm: { accent: '#112233', border: '#AABBCC' },
    nature: { border: '#334455' },
  };
  prior.palettes.dark.selected = 'nature';
  owner.prepare.mockResolvedValue(prior);
  owner.snapshot.mockReturnValue(snapshot('light', 'light'));
  await mount();
  expect(container.querySelectorAll('[data-ui="settings.palette.open"]')).toHaveLength(1);
  await open();
  await click(control('reset-field'));
  expect(transfer()?.overrides).toEqual({ border: '#AABBCC' });
  await click(control('reset-family'));
  expect(transfer()?.overrides).toEqual({});
  const saved = record('warm', 3);
  saved.palettes.light.overrides = { nature: { border: '#334455' } };
  saved.palettes.dark.selected = 'nature';
  owner.change.mockResolvedValueOnce(saved).mockResolvedValueOnce(record('sniptale', 0, 'reset'));
  await click(control('apply'));
  expect(owner.change).toHaveBeenLastCalledWith(prior.version, {
    action: 'apply',
    mode: 'light',
    family: 'warm',
    overrides: {},
  });
  await open();
  await click(control('reset-all'));
  expect(owner.change).toHaveBeenCalledOnce();
  await click(control('confirm-reset'));
  expect(owner.change).toHaveBeenLastCalledWith(prior.version, { action: 'reset' });
});

it('rejects duplicate apply and reconciles uncertain writes', async () => {
  const wait = Promise.withResolvers<{ status: 'uncertain' }>();
  owner.change.mockReturnValueOnce(wait.promise);
  owner.read.mockResolvedValueOnce(record('nature', 3));
  await mount();
  await open();
  await click(family('nature'));
  const save = control('apply');
  act(() => {
    save.click();
    save.click();
  });
  expect(owner.change).toHaveBeenCalledOnce();
  expect(control('cancel').disabled).toBe(true);
  key(document, 'Escape');
  expect(control('editor')).toBeTruthy();
  await act(async () => wait.resolve({ status: 'uncertain' }));
  expect(owner.read).toHaveBeenCalledOnce();
  expect(owner.change).toHaveBeenCalledOnce();
  expect(control('saved')).toBeTruthy();
  expect(container.querySelector('[data-ui="settings.palette.undo"]')).toBeNull();
});

it('reconciles an uncertain change before retry and checks the whole expected profile', async () => {
  const unexpected = record('nature', 3);
  unexpected.palettes.dark.selected = 'warm';
  owner.change.mockResolvedValueOnce({ status: 'uncertain' });
  owner.read.mockResolvedValueOnce(unexpected);
  await mount();
  await open();
  await click(family('nature'));
  await click(control('apply'));
  expect(control('conflict')).toBeTruthy();
  expect(container.querySelector('[data-ui="settings.palette.undo"]')).toBeNull();
  expect(owner.change).toHaveBeenCalledOnce();
});

it.each(['conflict', 'uncertain'] as const)(
  'retains the %s comparison across a failed read and an explicit retry',
  async (status) => {
    const before = record('warm');
    if (status === 'uncertain') before.palettes.light.overrides.warm = { accent: '#737373' };
    owner.prepare.mockResolvedValueOnce(before);
    owner.change.mockResolvedValueOnce({ status });
    owner.read
      .mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValueOnce(record('nature', 3));
    await mount();
    await open();
    await click(family('nature'));
    await click(control('apply'));
    expect(control('editor').textContent).toContain('settings.appearance.palette.unavailable');
    await click(node('[data-ui="settings.palette.editor"] button'));
    expect(control('conflict')).toBeTruthy();
    expect(owner.read).toHaveBeenCalledTimes(2);
    expect(owner.change).toHaveBeenCalledOnce();
    expect(transfer()).toEqual({
      mode: 'light',
      family: 'nature',
      version: before.version,
      overrides: {},
    });
    expect(container.querySelector('[data-ui="settings.palette.undo"]')).toBeNull();
  }
);

it('forgets a replaced version on focus even when all colors match', async () => {
  await mount();
  await open();
  await click(family('nature'));
  await click(control('apply'));
  expect(control('undo')).toBeTruthy();
  owner.read.mockResolvedValueOnce(record('nature', 3, 'replacement'));
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(container.querySelector('[data-ui="settings.palette.undo"]')).toBeNull();
  expect(owner.change).toHaveBeenCalledOnce();
});

it.each(['busy', 'conflict', 'unavailable', 'uncertain'] as const)(
  'handles %s during undo without replaying the command',
  async (status) => {
    owner.change.mockResolvedValueOnce(record('nature', 3)).mockResolvedValueOnce({ status });
    owner.read.mockResolvedValue(record('sniptale', 4));
    await mount();
    await open();
    await click(family('nature'));
    await click(control('apply'));
    await click(control('undo'));
    expect(owner.change).toHaveBeenCalledTimes(2);
    expect(owner.change).toHaveBeenLastCalledWith(record('nature', 3).version, {
      action: 'undo',
      mode: 'light',
      family: 'nature',
      overrides: {},
      selected: 'sniptale',
    });
    const key = status === 'conflict' ? 'undoConflict' : status === 'uncertain' ? 'undone' : status;
    expect(control('saved').textContent).toContain('settings.appearance.palette.' + key);
    expect(!!container.querySelector('[data-ui="settings.palette.undo"]')).toBe(status === 'busy');
  }
);

it('preserves edits across refusal and reviews a replacement before retry', async () => {
  owner.change
    .mockResolvedValueOnce({ status: 'busy' })
    .mockResolvedValueOnce({ status: 'conflict' });
  const latest = record('warm', 2, 'replacement');
  latest.palettes.light.overrides = { neutral: { border: '#ABABAB' } };
  owner.read.mockResolvedValueOnce(latest);
  await mount();
  await open();
  await click(family('nature'));
  await click(control('apply'));
  expect(control('editor').textContent).toContain('settings.appearance.palette.busy');
  expect(transfer()?.family).toBe('nature');
  await click(control('apply'));
  expect(control('conflict').textContent).toContain('settings.appearance.palette.warm');
  expect(transfer()?.version.generation).toBe('first');
  expect(container.querySelector('[data-ui="settings.palette.apply"]')).toBeNull();
  await click(control('review'));
  expect(transfer()?.version.generation).toBe('replacement');
  expect(owner.change).toHaveBeenCalledTimes(2);
  const saved = record('nature', 3, 'replacement');
  saved.palettes.light.overrides = latest.palettes.light.overrides;
  owner.change.mockResolvedValueOnce(saved);
  await click(control('apply'));
  expect(owner.change).toHaveBeenLastCalledWith(latest.version, {
    action: 'apply',
    mode: 'light',
    family: 'nature',
    overrides: {},
  });
});

it('refuses a missing generation and never prepares it automatically', async () => {
  owner.change.mockResolvedValueOnce({ status: 'conflict' });
  owner.read.mockResolvedValueOnce({ status: 'conflict' });
  await mount();
  await open();
  await click(family('warm'));
  await click(control('apply'));
  expect(control('editor').textContent).toContain('settings.appearance.palette.removed');
  expect(transfer()?.family).toBe('warm');
  expect(owner.prepare).toHaveBeenCalledOnce();
  expect(container.querySelector('[data-ui="settings.palette.apply"]')).toBeNull();
});

it('restores the local input once without reissuing a command', async () => {
  owner.take.mockReturnValueOnce({
    mode: 'light',
    family: 'warm',
    overrides: {},
    version: record().version,
    input: { field: 'accent', value: '#12' },
  });
  await mount();
  expect(owner.take).toHaveBeenCalledOnce();
  expect(owner.prepare).not.toHaveBeenCalled();
  await click(control('review'));
  const input = node<HTMLInputElement>(field('accent') + ' input');
  expect(input.value).toBe('#12');
  expect(control('apply').disabled).toBe(true);
  key(input, 'Escape');
  expect(control('apply').disabled).toBe(false);
  expect(owner.change).not.toHaveBeenCalled();
  await act(async () => root.render(null));
  expect(release).toHaveBeenCalled();
});

it('offers a read-only retry if the new connection cannot confirm a previous reset', async () => {
  owner.take.mockReturnValueOnce({
    mode: 'light',
    family: 'warm',
    overrides: {},
    version: record().version,
    reset: true,
  });
  owner.read
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(record('sniptale', 0, 'next'));
  await mount();
  expect(control('editor').textContent).toContain('settings.appearance.palette.unavailable');
  await click(node('[data-ui="settings.palette.editor"] button'));
  expect(owner.read).toHaveBeenCalledTimes(2);
  expect(owner.prepare).not.toHaveBeenCalled();
  expect(owner.change).not.toHaveBeenCalled();
  expect(control('saved')).toBeTruthy();
});

it('keeps opening retry explicit and verifies an uncertain preparation', async () => {
  owner.prepare
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ status: 'uncertain' });
  await mount();
  await open();
  expect(control('editor').textContent).toContain('settings.appearance.palette.unavailable');
  await click(node('[data-ui="settings.palette.editor"] button'));
  expect(owner.read).toHaveBeenCalledOnce();
  expect(family('sniptale').getAttribute('aria-checked')).toBe('true');
  await click(control('cancel'));
  expect(owner.change).not.toHaveBeenCalled();
});
