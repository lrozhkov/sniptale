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
  extraTemplates: [] as { id: string; name: string; content: string; enabled: boolean }[],
}));
vi.mock('../../features/prompt-templates/hooks/use-prompt-templates', () => ({
  usePromptTemplates: (scope: string) => {
    if (scope !== 'scenario') throw new Error('Wrong template scope');
    return {
      ...io.state,
      selectTemplate: io.select,
      templates: [
        { id: 'enabled', name: 'Compact', content: 'Shorten the selected text', enabled: true },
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
async function render(disabled = false) {
  await act(async () =>
    root.render(
      <GuideAiPromptField
        value="Existing"
        onChange={io.change}
        disabled={disabled}
        t={createTranslator('en')}
      />
    )
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  io.state = { isLoading: false, isMutating: false, error: null };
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
  vi.unstubAllGlobals();
});
it('inserts only enabled scenario templates immediately without a late overwrite', async () => {
  let finish!: () => void;
  io.select.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  await render();
  expect(host.textContent).not.toContain('Hidden');
  const trigger = host.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  act(() => trigger.click());
  await act(async () => host.querySelector<HTMLButtonElement>('.guide-ai-prompt-item')!.click());
  expect(io.change).toHaveBeenCalledExactlyOnceWith('Shorten the selected text');
  await act(async () => finish());
  expect(io.change).toHaveBeenCalledTimes(1);
});
it('disables field controls while pending and exposes template/settings failures', async () => {
  await render(true);
  expect(io.cancel).toHaveBeenCalledOnce();
  expect(host.querySelector('textarea')?.disabled).toBe(true);
  expect([...host.querySelectorAll('button')].every((button) => button.disabled)).toBe(true);
  io.state.error = 'Templates unavailable';
  io.navigate.mockRejectedValue(new Error('Unavailable'));
  await render();
  await act(async () =>
    host.querySelector<HTMLButtonElement>('.guide-ai-prompt-settings')!.click()
  );
  expect(io.navigate).toHaveBeenCalledWith({
    route: { section: 'ai-prompts', view: 'scenario-templates' },
  });
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(2);
});
it('searches additional templates and restores focus when closing with Escape', async () => {
  io.extraTemplates = ['Clarify', 'Outline', 'Translate', 'Summarize', 'Proofread', 'Expand'].map(
    (name) => ({ id: name, name, content: `${name} the instruction`, enabled: true })
  );
  await render();
  const more = host.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  const list = host.querySelector<HTMLDivElement>('.guide-ai-prompt-more')!;
  const search = list.querySelector<HTMLInputElement>('input')!;
  const textarea = host.querySelector<HTMLTextAreaElement>('textarea')!;
  const changeSearch = (value: string) => {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        search,
        value
      );
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const escape = (target: HTMLElement) => {
    act(() => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  };

  expect(list.hidden).toBe(true);
  act(() => more.click());
  expect(list.hidden).toBe(false);
  escape(textarea);
  expect(list.hidden).toBe(false);
  changeSearch('missing');
  expect(list.querySelector('[role="status"]')?.textContent).toBe(
    createTranslator('en')('scenario.editor.guideAiNoPrompts')
  );
  search.focus();
  escape(search);
  expect(list.hidden).toBe(true);
  expect(document.activeElement).toBe(more);
  act(() => more.click());
  expect(search.value).toBe('');
  changeSearch(' TRANSL ');
  const matches = list.querySelectorAll<HTMLButtonElement>('button.guide-ai-prompt-item');
  expect([...matches].map((button) => button.textContent)).toEqual(['Translate']);
  await act(async () => matches[0]!.click());
  expect(io.change).toHaveBeenCalledExactlyOnceWith('Translate the instruction');
  expect(document.activeElement).toBe(textarea);
  expect(list.hidden).toBe(true);
  act(() => more.click());
  escape(more);
  expect(list.hidden).toBe(true);

  io.state.isLoading = true;
  await render();
  expect(more.disabled).toBe(true);
  io.state.isLoading = false;
  io.state.isMutating = true;
  await render();
  expect(more.disabled).toBe(true);
});
