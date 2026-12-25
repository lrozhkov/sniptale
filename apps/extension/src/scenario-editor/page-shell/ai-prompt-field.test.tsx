// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTranslator } from '../../platform/i18n';
const io = vi.hoisted(() => ({
  select: vi.fn(),
  navigate: vi.fn(),
  change: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  cancel: vi.fn(),
  state: { isLoading: false, isMutating: false, error: null as string | null },
  includeDefaultEnabled: true,
  extraTemplates: [] as { id: string; name: string; content: string; enabled: boolean }[],
}));
vi.mock('../../features/prompt-templates/hooks/use-prompt-templates', () => ({
  usePromptTemplates: (scope: string) => {
    if (scope !== 'scenario') throw new Error('Wrong template scope');
    return {
      ...io.state,
      selectTemplate: io.select,
      templates: [
        ...(io.includeDefaultEnabled
          ? [
              {
                id: 'enabled',
                name: 'Compact',
                content: 'Shorten the selected text',
                enabled: true,
              },
            ]
          : []),
        { id: 'disabled', name: 'Hidden', content: 'Disabled prompt', enabled: false },
        ...io.extraTemplates,
      ],
    };
  },
}));
vi.mock('../../platform/navigation/extension-pages', () => ({ openSettingsPage: io.navigate }));
vi.mock('../../composition/voice-input/session', () => ({
  useVoiceInputSession: () => ({
    actions: { start: io.start, stop: io.stop, cancel: io.cancel },
    state: { active: false, pending: false, audioLevel: 0, phase: 'idle', errorCode: null },
  }),
}));
import { GuideAiPromptField } from './ai-prompt-field';
let host: HTMLDivElement;
let root: Root;
async function render(disabled = false, value = 'Existing') {
  await act(async () =>
    root.render(
      <GuideAiPromptField
        value={value}
        onChange={io.change}
        disabled={disabled}
        t={createTranslator('en')}
      />
    )
  );
}
function getTrigger() {
  return host.querySelector<HTMLButtonElement>(
    '.guide-ai-prompt-input .guide-ai-prompt-templates button'
  )!;
}
function getMenu() {
  return document.querySelector<HTMLDivElement>('.guide-ai-prompt-menu');
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(16, 24, 28, 28)
  );
  io.state = { isLoading: false, isMutating: false, error: null };
  io.includeDefaultEnabled = true;
  io.extraTemplates = [];
  io.select.mockResolvedValue('Shorten the selected text');
  io.navigate.mockResolvedValue(undefined);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('inserts enabled templates, keeps later edits and remembers the choice', async () => {
  let finish!: () => void;
  io.select.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  await render();
  expect(host.textContent).not.toContain('Hidden');
  expect(
    host.querySelectorAll('.guide-ai-prompt-input .guide-ai-prompt-templates button')
  ).toHaveLength(1);
  expect(host.querySelector('.guide-ai-prompt-selected-dot')).toBeNull();
  const trigger = getTrigger();
  expect(trigger.getAttribute('aria-label')).toBe(createTranslator('en')('aiModal.templatesLabel'));
  expect(getMenu()).toBeNull();

  await act(async () => trigger.click());
  const menu = getMenu()!;
  expect(menu).not.toBeNull();
  expect(menu.textContent).not.toContain('Hidden');
  const options = menu.querySelectorAll<HTMLButtonElement>('[role="option"]');
  expect(options).toHaveLength(1);
  await act(async () => options[0]!.click());
  expect(io.change).toHaveBeenCalledExactlyOnceWith('Shorten the selected text');
  expect(io.select).toHaveBeenCalledWith(expect.objectContaining({ id: 'enabled' }));
  expect(document.activeElement).toBe(host.querySelector('textarea'));
  expect(getMenu()).toBeNull();

  await act(async () => finish());
  expect(io.change).toHaveBeenCalledTimes(1);

  await render(false, 'Shorten the selected text');
  expect(host.querySelector('.guide-ai-prompt-selected-dot')).not.toBeNull();
  expect(getTrigger().getAttribute('aria-label')).toBe(
    `${createTranslator('en')('aiModal.templatesLabel')}: Compact`
  );
  await act(async () => getTrigger().click());
  expect(getMenu()?.querySelector('[role="option"]')?.getAttribute('aria-selected')).toBe('true');
});
it('keeps a single icon trigger inside the field with settings inside the menu even when empty', async () => {
  io.includeDefaultEnabled = false;
  await render();
  const triggers = host.querySelectorAll<HTMLButtonElement>(
    '.guide-ai-prompt-input .guide-ai-prompt-templates button'
  );
  expect(triggers).toHaveLength(1);
  const trigger = triggers[0]!;
  expect(trigger.disabled).toBe(false);
  expect(getMenu()).toBeNull();

  await act(async () => trigger.click());
  const menu = getMenu()!;
  expect(menu).not.toBeNull();
  expect(menu.querySelector('[role="status"]')?.textContent).toBe(
    createTranslator('en')('scenario.editor.guideAiNoPrompts')
  );
  const settings = menu.querySelector<HTMLButtonElement>('.sniptale-select-search-action')!;
  expect(settings.getAttribute('aria-label')).toBe(
    createTranslator('en')('aiModal.openPromptTemplatesSettings')
  );

  settings.focus();
  await act(async () => {
    settings.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
  });
  expect(getMenu()).toBeNull();
  expect(document.activeElement).toBe(trigger);

  await act(async () => trigger.click());
  const settingsReopened = getMenu()!.querySelector<HTMLButtonElement>(
    '.sniptale-select-search-action'
  )!;
  await act(async () => settingsReopened.click());
  expect(io.navigate).toHaveBeenCalledExactlyOnceWith({
    route: { section: 'ai-prompts', view: 'scenario-templates' },
  });
  expect(getMenu()).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
it('disables field controls while pending and exposes template/settings failures', async () => {
  await render(true);
  expect(io.cancel).toHaveBeenCalledOnce();
  expect(host.querySelector('textarea')?.disabled).toBe(true);
  expect([...host.querySelectorAll('button')].every((button) => button.disabled)).toBe(true);
  io.state.error = 'Templates unavailable';
  io.navigate.mockRejectedValue(new Error('Unavailable'));
  await render();
  await act(async () => getTrigger().click());
  await act(async () =>
    getMenu()!.querySelector<HTMLButtonElement>('.sniptale-select-search-action')!.click()
  );
  expect(io.navigate).toHaveBeenCalledWith({
    route: { section: 'ai-prompts', view: 'scenario-templates' },
  });
  expect(getMenu()).toBeNull();
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(2);
});
it('searches templates inside the menu, restores focus on Escape, and locks during loading or mutation', async () => {
  io.extraTemplates = ['Clarify', 'Outline', 'Translate', 'Summarize', 'Proofread', 'Expand'].map(
    (name) => ({ id: name, name, content: `${name} the instruction`, enabled: true })
  );
  await render();
  const trigger = getTrigger();
  const textarea = host.querySelector<HTMLTextAreaElement>('textarea')!;
  const changeSearch = (input: HTMLInputElement, value: string) => {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const escape = (target: HTMLElement) => {
    act(() => {
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
  };

  expect(getMenu()).toBeNull();
  await act(async () => trigger.click());
  const firstMenu = getMenu()!;
  const firstSearch = firstMenu.querySelector<HTMLInputElement>('input')!;
  expect(document.activeElement).toBe(firstSearch);

  changeSearch(firstSearch, 'missing');
  expect(firstMenu.querySelector('[role="status"]')?.textContent).toBe(
    createTranslator('en')('scenario.editor.guideAiNoPrompts')
  );

  escape(firstSearch);
  expect(getMenu()).toBeNull();
  expect(document.activeElement).toBe(trigger);

  await act(async () => trigger.click());
  const reopenedMenu = getMenu()!;
  const reopenedSearch = reopenedMenu.querySelector<HTMLInputElement>('input')!;
  expect(reopenedSearch.value).toBe('');
  changeSearch(reopenedSearch, ' TRANSL ');
  const matches = reopenedMenu.querySelectorAll<HTMLButtonElement>('[role="option"]');
  expect(
    [...matches].map(
      (button) => button.querySelector('.sniptale-select-value-label-menu')?.textContent
    )
  ).toEqual(['Translate']);
  await act(async () => matches[0]!.click());
  expect(io.change).toHaveBeenCalledExactlyOnceWith('Translate the instruction');
  expect(document.activeElement).toBe(textarea);
  expect(getMenu()).toBeNull();

  await act(async () => trigger.click());
  expect(getMenu()).not.toBeNull();
  trigger.focus();
  escape(trigger);
  expect(getMenu()).toBeNull();

  io.state.isLoading = true;
  await render();
  expect(trigger.disabled).toBe(true);
  io.state.isLoading = false;
  io.state.isMutating = true;
  await render();
  expect(trigger.disabled).toBe(true);
});
