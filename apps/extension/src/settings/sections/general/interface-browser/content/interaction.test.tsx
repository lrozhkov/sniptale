// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { InteractionPreferences } from '../../../../../contracts/settings/interaction';
import { translate } from '../../../../../platform/i18n';
import { InteractionContext, usePageInteraction } from '../../../../../ui/native-hints/interaction';
import { InteractionSettings } from './interaction';

const persistence = vi.hoisted(() => ({ load: vi.fn(), patch: vi.fn() }));

vi.mock('../../../../../composition/persistence/settings', () => ({
  loadSettings: persistence.load,
  patchSettings: persistence.patch,
  subscribeToInteractionPreferencesChanges: () => () => undefined,
}));

const initial = {
  hand: true,
  details: false,
  keys: true,
  image: { keys: false },
  video: { details: true },
};
let host: HTMLDivElement;
let root: Root;

function Settings() {
  const interaction = usePageInteraction(true);
  return (
    <InteractionContext.Provider value={interaction}>
      <InteractionSettings />
    </InteractionContext.Provider>
  );
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  persistence.load.mockReset().mockResolvedValue({ interaction: initial });
  persistence.patch.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Settings />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function scopeButton() {
  return host.querySelector<HTMLButtonElement>('[aria-haspopup="listbox"]')!;
}

function choose(label: string) {
  act(() => scopeButton().click());
  const options = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  expect(options.map((option) => option.textContent)).toEqual([
    translate('common.interaction.all'),
    translate('common.interaction.image'),
    translate('common.interaction.video'),
    translate('common.interaction.scenario'),
  ]);
  act(() => options.find((option) => option.textContent === label)!.click());
  expect(scopeButton().textContent).toContain(label);
}

function choice(label: string) {
  const group = [...host.querySelectorAll('[role="radiogroup"]')].find(
    (node) => document.getElementById(node.getAttribute('aria-labelledby')!)?.textContent === label
  )!;
  const buttons = group.querySelectorAll<HTMLButtonElement>('[role="radio"]');
  const description = group.getAttribute('aria-describedby');
  return {
    off: buttons[0]!,
    on: buttons[1]!,
    source: description ? document.getElementById(description)?.textContent : null,
    caption: group
      .closest('[data-ui="settings.control-row"]')
      ?.querySelector('.settings-control-description')?.textContent,
  };
}

function resetButton() {
  return [...host.querySelectorAll('button')].find(
    (button) => button.textContent === translate('common.interaction.reset')
  );
}

it('shows inherited and explicit choices separately and resets only the selected editor', async () => {
  const details = translate('common.interaction.details');
  const keys = translate('common.interaction.keys');
  const inherited = translate('common.interaction.inherited');
  const custom = translate('common.interaction.custom');
  expect(scopeButton().textContent).toContain(translate('common.interaction.all'));
  expect(choice(details).off.getAttribute('aria-checked')).toBe('true');
  expect(choice(keys).on.getAttribute('aria-checked')).toBe('true');
  expect(resetButton()).toBeUndefined();
  choose(translate('common.interaction.image'));
  expect(choice(details)).toMatchObject({ source: inherited, caption: inherited });
  expect(choice(keys)).toMatchObject({ source: custom, caption: custom });
  expect(choice(keys).off.getAttribute('aria-checked')).toBe('true');
  expect(persistence.patch).not.toHaveBeenCalled();
  persistence.patch.mockResolvedValueOnce({
    interaction: { hand: true, details: false, keys: true, video: initial.video },
  });
  await act(async () => resetButton()!.click());
  expect(persistence.patch).toHaveBeenCalledExactlyOnceWith({ interaction: { image: null } });
  expect(resetButton()).toBeUndefined();
  expect(choice(keys)).toMatchObject({ source: inherited, caption: inherited });
  expect(choice(keys).on.getAttribute('aria-checked')).toBe('true');
  choose(translate('common.interaction.video'));
  expect(choice(details).source).toBe(custom);
  expect(choice(details).on.getAttribute('aria-checked')).toBe('true');
  expect(choice(keys).source).toBe(inherited);
});

it('writes individual flags, keeps the hand global and preserves inheritance while saving', async () => {
  const hand = translate('common.interaction.hand');
  const details = translate('common.interaction.details');
  const keys = translate('common.interaction.keys');
  const saving = Promise.withResolvers<{ interaction: InteractionPreferences }>();
  persistence.patch.mockReturnValueOnce(saving.promise);
  choose(translate('common.interaction.scenario'));
  expect(resetButton()).toBeUndefined();
  act(() => choice(details).on.click());
  expect(scopeButton().disabled).toBe(true);
  expect(choice(keys).off.disabled).toBe(true);
  expect(choice(details).off.getAttribute('aria-checked')).toBe('true');
  const scoped = { ...initial, scenario: { details: true } };
  await act(async () => saving.resolve({ interaction: scoped }));
  expect(choice(details).on.getAttribute('aria-checked')).toBe('true');
  expect(choice(details).source).toBe(translate('common.interaction.custom'));
  expect(choice(keys).source).toBe(translate('common.interaction.inherited'));
  persistence.patch.mockResolvedValueOnce({ interaction: { ...scoped, hand: false } });
  await act(async () => choice(hand).off.click());
  choose(translate('common.interaction.all'));
  expect(choice(hand).off.getAttribute('aria-checked')).toBe('true');
  expect(choice(details).off.getAttribute('aria-checked')).toBe('true');
  persistence.patch.mockResolvedValueOnce({ interaction: { ...scoped, hand: false, keys: false } });
  await act(async () => choice(keys).off.click());
  choose(translate('common.interaction.scenario'));
  expect(choice(keys).off.getAttribute('aria-checked')).toBe('true');
  expect(choice(keys).source).toBe(translate('common.interaction.inherited'));
  expect(persistence.patch.mock.calls).toEqual([
    [{ interaction: { scenario: { details: true } } }],
    [{ interaction: { hand: false } }],
    [{ interaction: { keys: false } }],
  ]);
});
