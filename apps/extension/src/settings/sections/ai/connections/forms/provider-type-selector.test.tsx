// @vitest-environment jsdom
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { translate } from '../../../../../platform/i18n';
import { ProviderTypeSelector, type ProviderTypeOption } from './provider-type-selector';

const OPTIONS: readonly ProviderTypeOption[] = [
  { value: 'openai-compatible', label: 'OpenAI-compatible' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'google', label: 'Google Gemini' },
  { value: 'ollama', label: 'Ollama' },
  { value: 'openrouter', label: 'OpenRouter' },
];

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function render(node: React.ReactNode) {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => {
    root?.render(node);
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('filters providers, bounds list height, and supports clearing the search query', async () => {
  const onChange = vi.fn();
  await render(
    <CommandPressScope value={true}>
      <ProviderTypeSelector
        ariaLabel="Provider type"
        value="openai-compatible"
        onChange={onChange}
        options={OPTIONS}
      />
    </CommandPressScope>
  );

  const trigger = container!.querySelector<HTMLButtonElement>(
    '[data-ui="settings.ai-provider.type-trigger"]'
  )!;
  await act(async () => trigger.click());

  const search = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  const listbox = document.querySelector<HTMLElement>(
    '[data-ui="settings.ai-provider.type-list"]'
  )!;
  const menu = listbox.closest<HTMLElement>('.sniptale-dropdown-menu')!;
  const portalRoot = menu.parentElement!;

  expect(document.activeElement).toBe(search);
  expect(search.type).toBe('search');
  expect(search.getAttribute('aria-autocomplete')).toBe('list');
  expect(search.getAttribute('aria-expanded')).toBe('true');
  expect(search.getAttribute('aria-controls')).toBe(listbox.id);
  expect(search.closest('.sniptale-inspector-search')).not.toBeNull();
  expect(search.placeholder).toBe(translate('settings.aiProviders.providerSearchPlaceholder'));
  expect(search.getAttribute('aria-label')).toBe(
    translate('settings.aiProviders.providerSearchPlaceholder')
  );
  expect(listbox.className).toContain('max-h-[220px]');
  expect(listbox.className).toContain('overflow-y-auto');
  expect(Number.parseInt(menu.style.maxHeight, 10)).toBeLessThanOrEqual(280);
  expect(portalRoot.getAttribute('data-floating-ui-root')).toBe('true');
  expect(portalRoot.getAttribute('data-floating-ui-owned-by')).toBe(
    trigger.parentElement?.getAttribute('data-floating-ui-owner-id')
  );

  await act(async () => setInputValue(search, 'open'));
  expect(
    Array.from(document.querySelectorAll('[role="option"]')).map((node) => node.textContent)
  ).toEqual(['OpenAI-compatible', 'OpenRouter']);

  const clearButton = document.querySelector<HTMLButtonElement>(
    `button[aria-label="${translate('settings.aiProviders.providerSearchClear')}"]`
  )!;
  expect(clearButton.parentElement?.className).toContain('sniptale-inspector-search');
  expect(clearButton.parentElement?.contains(search)).toBe(true);
  expect(clearButton.className).toContain('sniptale-field-clear');
  await act(async () => clearButton.click());
  expect(search.value).toBe('');
  expect(document.activeElement).toBe(search);
  expect(document.querySelectorAll('[role="option"]')).toHaveLength(OPTIONS.length);

  await act(async () => setInputValue(search, 'no-such-provider'));
  expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
  expect(listbox.textContent).toContain(translate('settings.aiProviders.providerSearchEmpty'));
});

it('navigates with arrows, selects on Enter without submitting form, and closes on Escape/Tab', async () => {
  const onChange = vi.fn();
  const onFormSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
  const onWrapperKeyDown = vi.fn();

  await render(
    <div onKeyDown={onWrapperKeyDown}>
      <form onSubmit={onFormSubmit}>
        <ProviderTypeSelector
          ariaLabel="Provider type"
          value="openai-compatible"
          onChange={onChange}
          options={OPTIONS}
        />
      </form>
    </div>
  );

  const trigger = container!.querySelector<HTMLButtonElement>(
    '[data-ui="settings.ai-provider.type-trigger"]'
  )!;

  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  let search = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  expect(search).toBeTruthy();

  await act(async () => setInputValue(search, 'open'));
  await act(async () => {
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  const highlighted = document.querySelector<HTMLElement>(
    '[role="option"][data-highlighted="true"]'
  );
  expect(highlighted?.textContent).toBe('OpenRouter');
  expect(search.getAttribute('aria-activedescendant')).toBe(highlighted?.id);

  await act(async () => {
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(onChange).toHaveBeenCalledWith('openrouter');
  expect(onFormSubmit).not.toHaveBeenCalled();
  expect(document.querySelector('input[role="combobox"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);

  await act(async () => trigger.click());
  search = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  onWrapperKeyDown.mockClear();
  await act(async () => {
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(document.querySelector('input[role="combobox"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(onWrapperKeyDown).not.toHaveBeenCalled();

  await act(async () => trigger.click());
  search = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  await act(async () => {
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  });
  expect(document.querySelector('input[role="combobox"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('contains wheel scrolling on the provider listbox without propagating to outer containers', async () => {
  const onChange = vi.fn();
  await render(
    <ProviderTypeSelector
      ariaLabel="Provider type"
      value="openai-compatible"
      onChange={onChange}
      options={OPTIONS}
    />
  );

  const trigger = container!.querySelector<HTMLButtonElement>(
    '[data-ui="settings.ai-provider.type-trigger"]'
  )!;
  await act(async () => trigger.click());

  const listbox = document.querySelector<HTMLElement>(
    '[data-ui="settings.ai-provider.type-list"]'
  )!;
  const menu = listbox.closest<HTMLElement>('.sniptale-dropdown-menu')!;
  const firstOption = listbox.querySelector<HTMLButtonElement>('[role="option"]')!;

  listbox.style.overflowY = 'auto';
  Object.defineProperty(listbox, 'clientHeight', { configurable: true, value: 100 });
  Object.defineProperty(listbox, 'scrollHeight', { configurable: true, value: 300 });
  listbox.scrollTop = 0;

  const onOuterWheel = vi.fn();
  menu.addEventListener('wheel', onOuterWheel);

  const wheelEvent = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 40 });
  firstOption.dispatchEvent(wheelEvent);

  expect(wheelEvent.defaultPrevented).toBe(true);
  expect(listbox.scrollTop).toBe(40);
  expect(onOuterWheel).not.toHaveBeenCalled();

  menu.removeEventListener('wheel', onOuterWheel);
});
