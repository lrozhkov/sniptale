// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type {
  InteractionPatch,
  InteractionPreferences,
} from '../../contracts/settings/interaction';
import { translate } from '../../platform/i18n';
import { InteractionContext, usePageInteraction } from './interaction';
import { InteractionSwitches } from './preferences';

type Snapshot = { interaction: InteractionPreferences };
type Listener = (preferences: InteractionPreferences) => void;

const persistence = vi.hoisted(() => ({
  load: vi.fn<() => Promise<Snapshot>>(),
  patch: vi.fn<(change: { interaction: InteractionPatch }) => Promise<Snapshot>>(),
  subscribe: vi.fn<(listener: Listener) => () => void>(),
  stop: vi.fn(),
}));

vi.mock('../../composition/persistence/settings', () => ({
  loadSettings: persistence.load,
  patchSettings: persistence.patch,
  subscribeToInteractionPreferencesChanges: persistence.subscribe,
}));

const defaults = { hand: true, details: false, keys: true };
let host: HTMLDivElement;
let root: Root;

function Page({ settingsPage }: { settingsPage: boolean }) {
  const interaction = usePageInteraction(settingsPage);
  return (
    <InteractionContext.Provider value={interaction}>
      <InteractionSwitches mode="image" />
    </InteractionContext.Provider>
  );
}

async function openPage(settingsPage = false) {
  await act(async () => root.render(<Page settingsPage={settingsPage} />));
  const details = host.querySelector<HTMLButtonElement>('[data-ui="interaction.details"]')!;
  const keys = host.querySelector<HTMLButtonElement>('[data-ui="interaction.keys"]')!;
  return { details, keys };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  persistence.load.mockReset().mockResolvedValue({ interaction: defaults });
  persistence.patch.mockReset();
  persistence.subscribe.mockReset().mockReturnValue(persistence.stop);
  persistence.stop.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('preserves a broadcast received before the opening read resolves', async () => {
  const opening = Promise.withResolvers<Snapshot>();
  persistence.load.mockReturnValueOnce(opening.promise);
  const { details, keys } = await openPage();
  expect(details.disabled).toBe(true);
  act(() => details.click());
  expect(persistence.subscribe).toHaveBeenCalledBefore(persistence.load);
  const receive = persistence.subscribe.mock.calls[0]![0];
  act(() => receive({ ...defaults, image: { details: true, keys: false } }));
  await act(async () => opening.resolve({ interaction: defaults }));
  expect(details.disabled).toBe(false);
  expect(details.getAttribute('aria-checked')).toBe('true');
  expect(keys.getAttribute('aria-checked')).toBe('false');
  expect(persistence.patch).not.toHaveBeenCalled();
  act(() => root.render(null));
  expect(persistence.stop).toHaveBeenCalledOnce();
});

it('keeps new window changes when a pending save returns an older profile', async () => {
  const saving = Promise.withResolvers<Snapshot>();
  persistence.patch.mockReturnValueOnce(saving.promise);
  const { details, keys } = await openPage();
  act(() => {
    details.click();
    keys.click();
  });
  expect(persistence.patch).toHaveBeenCalledExactlyOnceWith({
    interaction: { image: { details: true } },
  });
  expect(keys.disabled).toBe(true);
  const receive = persistence.subscribe.mock.calls[0]![0];
  act(() => receive({ ...defaults, image: { details: true, keys: false } }));
  await act(async () => saving.resolve({ interaction: { ...defaults, image: { details: true } } }));
  expect(details.getAttribute('aria-checked')).toBe('true');
  expect(keys.getAttribute('aria-checked')).toBe('false');
  expect(keys.disabled).toBe(false);
});

it('retries an unavailable read and ignores events from the previous subscription', async () => {
  persistence.load.mockRejectedValueOnce(new Error('unavailable'));
  const { details } = await openPage();
  expect(details.disabled).toBe(true);
  const alert = host.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain(translate('common.interaction.unavailable'));
  const previous = persistence.subscribe.mock.calls[0]![0];
  await act(async () => alert.querySelector('button')!.click());
  act(() => previous({ ...defaults, details: true }));
  expect(persistence.stop).toHaveBeenCalledOnce();
  expect(persistence.load).toHaveBeenCalledTimes(2);
  expect(details.disabled).toBe(false);
  expect(details.getAttribute('aria-checked')).toBe('false');
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(persistence.patch).not.toHaveBeenCalled();
});

it('keeps accepted values after refusal and retries only the requested flag', async () => {
  persistence.patch
    .mockRejectedValueOnce(new Error('refused'))
    .mockResolvedValueOnce({ interaction: { ...defaults, image: { keys: false } } });
  const { details, keys } = await openPage();
  await act(async () => keys.click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    translate('common.interaction.failed')
  );
  expect(keys.getAttribute('aria-checked')).toBe('true');
  expect(details.disabled).toBe(false);
  await act(async () => keys.click());
  const patch = { interaction: { image: { keys: false } } };
  expect(persistence.patch.mock.calls).toEqual([[patch], [patch]]);
  expect(keys.getAttribute('aria-checked')).toBe('false');
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('shows connected editors the current values and reserves writes for Settings', async () => {
  vi.stubGlobal('sniptaleConnectedGallery', {});
  persistence.load.mockResolvedValue({ interaction: { ...defaults, details: true } });
  persistence.patch.mockResolvedValue({ interaction: { ...defaults, image: { details: false } } });
  const editor = await openPage();
  expect(host.textContent).toContain(translate('common.interaction.readOnly'));
  expect(editor.details.getAttribute('aria-checked')).toBe('true');
  expect(editor.details.disabled).toBe(true);
  act(() => editor.details.click());
  expect(persistence.patch).not.toHaveBeenCalled();
  act(() => root.render(null));
  const settings = await openPage(true);
  expect(settings.details.disabled).toBe(false);
  expect(host.textContent).not.toContain(translate('common.interaction.readOnly'));
  await act(async () => settings.details.click());
  expect(persistence.patch).toHaveBeenCalledExactlyOnceWith({
    interaction: { image: { details: false } },
  });
  expect(settings.details.getAttribute('aria-checked')).toBe('false');
});
