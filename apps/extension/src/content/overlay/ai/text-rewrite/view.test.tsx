// @vitest-environment jsdom
import {
  Harness,
  click,
  deferred,
  fill,
  mocks,
  root,
  selectTarget,
  shadow,
  submit,
  target,
  trusted,
  ui,
} from './view.test-support';
import { act } from 'react';
import { TextJobProviderError } from '../../../../workflows/ai-session/text-request-port';
import { dispatchBridgedMouseEvent } from '../../../platform/trusted-events/synthetic-mouse';
import { translate } from '../../../../platform/i18n';
import { expect, it, vi } from 'vitest';
import { pagePreparationHistory } from '../../../parser/page-preparation/history';

it('opens the selected text form, rejects synthetic submission and commits literal text with Undo/Redo', async () => {
  await click(target, false);
  expect(ui('content.ai-text.pick-guidance')).not.toBeNull();
  await selectTarget();
  expect(ui('content.ai-text.source').textContent).toBe('Original words');
  await fill('Shorten this');
  expect(ui('content.ai-text.submit').getAttribute('data-command-tone')).toBe('primary');
  expect(shadow.querySelector('[data-ui="content.ai-text.replace-target"]')).toBeNull();
  await click(ui('content.ai-text.submit'), false);
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.remember).not.toHaveBeenCalled();
  mocks.request.mockResolvedValueOnce('<b>Literal answer</b>');
  await submit();
  expect(mocks.request).toHaveBeenCalledWith(
    expect.objectContaining({
      text: 'Original words',
      prompt: 'Shorten this',
      model: expect.objectContaining({ id: 'model' }),
    })
  );
  expect(target.textContent).toBe('Original words');
  expect(ui('content.ai-text.review-before').textContent).toBe('Original words');
  expect(ui<HTMLTextAreaElement>('content.ai-text.review-after').value).toBe(
    '<b>Literal answer</b>'
  );
  expect(ui('content.ai-text.review-back').getAttribute('data-command-tone')).toBe('secondary');
  expect(ui('content.ai-text.review-apply').getAttribute('data-command-tone')).toBe('primary');
  await click(ui('content.ai-text.review-apply'), false);
  expect(target.textContent).toBe('Original words');
  await click(ui('content.ai-text.review-apply'));
  expect(target.textContent).toBe('<b>Literal answer</b>');
  expect(target.querySelector('b')).toBeNull();
  expect(shadow.querySelector('[data-ui="content.ai-text.popover"]')).toBeNull();
  expect(ui('content.toolbar.ai-text').getAttribute('aria-pressed')).toBe('true');
  expect(shadow.activeElement).toBe(ui('content.toolbar.ai-text'));
  act(() => pagePreparationHistory.undo('page-editing'));
  expect(target.textContent).toBe('Original words');
  act(() => pagePreparationHistory.redo('page-editing'));
  expect(target.textContent).toBe('<b>Literal answer</b>');
  const next = document.createElement('p');
  next.textContent = 'Next text';
  document.body.append(next);
  await click(next);
  expect(ui('content.ai-text.source').textContent).toBe('Next text');
  expect(ui<HTMLTextAreaElement>('content.ai-text.prompt').value).toBe('Shorten this');
});

it('shows elapsed time and preserves the draft after Stop, retry and a late response', async () => {
  const pending = deferred<string>();
  mocks.request.mockReturnValueOnce(pending.promise);
  await selectTarget();
  await fill('Keep this draft');
  vi.useFakeTimers();
  await submit();
  expect(ui('content.ai-text.status').textContent).toContain('content.toolbar.aiTextWaiting');
  await act(async () => vi.advanceTimersByTimeAsync(2200));
  expect(ui('content.ai-text.status').querySelector('[role="timer"]')?.textContent).toContain(
    'content.toolbar.aiTextElapsed'
  );
  const signal: AbortSignal = mocks.request.mock.calls[0]?.[0].signal;
  await submit();
  expect(signal.aborted).toBe(true);
  expect(ui<HTMLTextAreaElement>('content.ai-text.prompt').value).toBe('Keep this draft');
  expect(target.textContent).toBe('Original words');
  await submit();
  await click(ui('content.ai-text.review-apply'));
  expect(target.textContent).toBe('Edited source');
  await act(async () => pending.resolve('Late old answer'));
  expect(target.textContent).toBe('Edited source');
});

it('cancels on form close and stays in picker without applying a delayed response', async () => {
  const pending = deferred<string>();
  mocks.request.mockReturnValueOnce(pending.promise);
  await selectTarget();
  await fill('Instruction');
  await submit();
  const signal: AbortSignal = mocks.request.mock.calls[0]?.[0].signal;
  await click(ui('content.ai-text.close'));
  expect(signal.aborted).toBe(true);
  expect(ui('content.toolbar.ai-text').getAttribute('aria-pressed')).toBe('true');
  expect(shadow.querySelector('[data-ui="content.ai-text.popover"]')).toBeNull();
  expect(ui('content.ai-text.pick-guidance').classList.contains('sr-only')).toBe(true);
  expect(shadow.activeElement).toBe(ui('content.toolbar.ai-text'));
  await act(async () => pending.resolve('Late answer'));
  expect(target.textContent).toBe('Original words');
});

it('cancels when another mode hides the tool and does not apply its late result', async () => {
  const pending = deferred<string>();
  mocks.request.mockReturnValueOnce(pending.promise);
  await selectTarget();
  await fill('Instruction');
  await submit();
  const signal: AbortSignal = mocks.request.mock.calls[0]?.[0].signal;
  await act(async () => root.render(<Harness active={true} visible={false} />));
  expect(signal.aborted).toBe(true);
  expect(shadow.querySelector('[data-ui="content.ai-text.popover"]')).toBeNull();
  await act(async () => pending.resolve('Late answer'));
  expect(target.textContent).toBe('Original words');
});

it('switches the target during a request, preserving the draft and cancelling the request', async () => {
  const pending = deferred<string>();
  mocks.request.mockReturnValueOnce(pending.promise);
  await selectTarget();
  await fill('Shared instruction');
  await submit();
  const second = document.createElement('p');
  second.textContent = 'Second source';
  document.body.append(second);
  const signal: AbortSignal = mocks.request.mock.calls[0]?.[0].signal;
  await click(second);
  expect(signal.aborted).toBe(false);
  expect(ui('content.ai-text.source').textContent).toBe('Original words');
  await click(ui('content.ai-text.close'));
  await click(second);
  expect(signal.aborted).toBe(true);
  expect(ui('content.ai-text.source').textContent).toBe('Second source');
  expect(ui<HTMLTextAreaElement>('content.ai-text.prompt').value).toBe('Shared instruction');
  await submit();
  await act(async () => pending.resolve('Wrong old answer'));
  await click(ui('content.ai-text.review-apply'));
  expect(target.textContent).toBe('Original words');
  expect(second.textContent).toBe('Edited source');
});

it('preserves external source edits, then permits a fresh selection and request', async () => {
  const pending = deferred<string>();
  mocks.request.mockReturnValueOnce(pending.promise);
  await selectTarget();
  await fill('Instruction');
  await submit();
  target.textContent = 'External update';
  await act(async () => pending.resolve('Stale response'));
  expect(target.textContent).toBe('External update');
  expect(ui('content.ai-text.feedback').textContent).toBe('content.toolbar.aiTextStale');
  await click(ui('content.ai-text.close'));
  await selectTarget();
  await submit();
  await click(ui('content.ai-text.review-apply'));
  expect(target.textContent).toBe('Edited source');
  act(() => pagePreparationHistory.undo('page-editing'));
  expect(target.textContent).toBe('External update');
});

it('retains the accepted DOM and prompt after history refusal and allows retry', async () => {
  await selectTarget();
  await fill('Instruction');
  const refused = vi.spyOn(pagePreparationHistory, 'beginTransaction').mockReturnValueOnce(false);
  await submit();
  await click(ui('content.ai-text.review-apply'));
  expect(target.textContent).toBe('Original words');
  expect(ui('content.ai-text.feedback').textContent).toBe('content.toolbar.aiTextError');
  expect(ui<HTMLTextAreaElement>('content.ai-text.review-after').value).toBe('Edited source');
  refused.mockRestore();
  await click(ui('content.ai-text.review-apply'));
  expect(target.textContent).toBe('Edited source');
});

it.each(['too-large', 'timeout', 'model-unavailable'])(
  'shows a fixed recoverable %s error without changing the source',
  async (code) => {
    mocks.request.mockRejectedValueOnce(new Error(code));
    await selectTarget();
    await fill('Instruction');
    await submit();
    expect(ui('content.ai-text.feedback').getAttribute('role')).toBe('alert');
    expect(target.textContent).toBe('Original words');
    expect(ui<HTMLTextAreaElement>('content.ai-text.prompt').value).toBe('Instruction');
  }
);

it('recovers after a model bootstrap refusal without sending a request without a model', async () => {
  await click(ui('content.toolbar.ai-text'));
  mocks.models.mockRejectedValueOnce(new Error('Synthetic catalog failure'));
  await click(ui('content.toolbar.ai-text'));
  await selectTarget();
  await fill('Instruction');
  expect(shadow.textContent).toContain('content.toolbar.aiTextModelsError');
  expect(ui<HTMLButtonElement>('content.ai-text.submit').disabled).toBe(true);
  expect(mocks.request).not.toHaveBeenCalled();
  await click(ui('content.toolbar.ai-text'));
  await click(ui('content.toolbar.ai-text'));
  await selectTarget();
  await fill('Instruction');
  await submit();
  await click(ui('content.ai-text.review-apply'));
  expect(target.textContent).toBe('Edited source');
});

it('keeps IME composition intact, then supports trusted keyboard submission and Escape cancellation', async () => {
  const pending = deferred<string>();
  mocks.request.mockReturnValueOnce(pending.promise);
  await selectTarget();
  await fill('Instruction');
  const input = ui<HTMLTextAreaElement>('content.ai-text.prompt');
  const composing = new KeyboardEvent('keydown', {
    key: 'Enter',
    ctrlKey: true,
    isComposing: true,
    composed: true,
    bubbles: true,
  });
  trusted.add(composing);
  await act(async () => input.dispatchEvent(composing));
  expect(mocks.request).not.toHaveBeenCalled();
  await act(async () =>
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, composed: true }))
  );
  const unflagged = new KeyboardEvent('keydown', {
    key: 'Enter',
    ctrlKey: true,
    composed: true,
    bubbles: true,
    cancelable: true,
  });
  const composingEscape = new KeyboardEvent('keydown', {
    key: 'Escape',
    composed: true,
    bubbles: true,
    cancelable: true,
  });
  trusted.add(unflagged);
  trusted.add(composingEscape);
  await act(async () => {
    input.dispatchEvent(unflagged);
    input.dispatchEvent(composingEscape);
  });
  expect(mocks.request).not.toHaveBeenCalled();
  expect(ui('content.ai-text.prompt')).toBe(input);
  expect(input.value).toBe('Instruction');
  expect(composingEscape.defaultPrevented).toBe(false);
  await act(async () =>
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, composed: true }))
  );
  const enter = new KeyboardEvent('keydown', {
    key: 'Enter',
    ctrlKey: true,
    composed: true,
    bubbles: true,
  });
  trusted.add(enter);
  await act(async () => input.dispatchEvent(enter));
  expect(mocks.request).toHaveBeenCalledOnce();
  const signal: AbortSignal = mocks.request.mock.calls[0]?.[0].signal;
  const escape = new KeyboardEvent('keydown', { key: 'Escape', composed: true, bubbles: true });
  trusted.add(escape);
  await act(async () => input.dispatchEvent(escape));
  expect(signal.aborted).toBe(true);
  expect(shadow.querySelector('[data-ui="content.ai-text.prompt"]')).toBeNull();
  expect(ui('content.toolbar.ai-text').getAttribute('aria-pressed')).toBe('true');
  await act(async () => pending.resolve('Late answer'));
  expect(target.textContent).toBe('Original words');
});

it.each([false, true])(
  'discloses selected text, instruction, destination and history (local=%s)',
  async (local) => {
    await click(ui('content.toolbar.ai-text'));
    mocks.models.mockResolvedValueOnce({
      scenario: 'page-edit',
      remembered: null,
      resolution: {
        status: 'initial',
        modelId: 'disclosed',
        previousSelection: null,
        reason: null,
      },
      models: [
        {
          id: 'disclosed',
          providerId: 'destination',
          modelCode: 'code',
          displayName: 'Disclosed model',
        },
      ],
      providers: [
        {
          id: 'destination',
          name: 'Disclosed provider',
          connectionType: local ? 'chrome-built-in' : 'openai-compatible',
        },
      ],
    });
    await click(ui('content.toolbar.ai-text'));
    await selectTarget();
    await fill('Instruction');
    const send = ui('content.ai-text.submit');
    const hint = send.getAttribute('title');
    expect(hint).toContain(
      local ? translate('aiModal.disclosureLocalDestination') : 'Disclosed provider'
    );
    expect(hint).toContain('Disclosed model');
    expect(hint).toContain(translate('content.toolbar.aiTextDisclosureData'));
    expect(hint).toContain(translate('aiModal.disclosureHistory'));
    expect(send.getAttribute('aria-description')).toBe(hint);
    expect(mocks.request).not.toHaveBeenCalled();
  }
);

it('offers ready prompts and places public dictation inside the prompt field', async () => {
  await selectTarget();
  expect(ui('content.ai-text.prompt-field').contains(ui('content.ai-text.prompt'))).toBe(true);
  expect(ui('content.ai-text.prompt-field').contains(ui('content.ai-text.voice'))).toBe(true);
  expect(ui('content.ai-text.footer').contains(ui('content.ai-text.voice'))).toBe(false);
  const picker = ui('ai-modal.template-picker');
  await click(picker.querySelector<HTMLButtonElement>('button')!);
  const option = Array.from(shadow.querySelectorAll<HTMLElement>('[role="option"]')).find((node) =>
    node.textContent?.includes('Shorten')
  );
  if (!option) throw new Error('The ready prompt option is missing');
  await click(option);
  expect(ui<HTMLTextAreaElement>('content.ai-text.prompt').value).toBe(
    'Make the selected text concise.'
  );
  expect(mocks.request).not.toHaveBeenCalled();
});

it('persists only a trusted explicit model choice from the actual selector', async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 10, y: 10, width: 200, height: 40 })
  );
  await selectTarget();
  expect(mocks.remember).not.toHaveBeenCalled();
  const trigger = shadow.querySelector<HTMLButtonElement>('.sniptale-ai-model-selector-trigger')!;
  await click(trigger);
  const option = [...shadow.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent === 'Other text model'
  );
  if (!option) throw new Error('Model option missing');
  await click(option, false);
  expect(mocks.remember).not.toHaveBeenCalled();
  await click(option);
  expect(mocks.remember).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ scenario: 'page-edit' }),
    'page-edit',
    'other',
    'explicit'
  );
  expect(target.textContent).toBe('Original words');
  expect(mocks.request).not.toHaveBeenCalled();
});

it.each(['catalog', 'preference', 'destination'] as const)(
  'preserves the page and prompt without inference when %s preparation fails',
  async (failure) => {
    await selectTarget();
    await fill('Keep this instruction');
    const markup = target.innerHTML;
    const catalog = await mocks.models.mock.results[0]!.value;
    if (failure === 'catalog') mocks.models.mockRejectedValueOnce(new Error('Unavailable'));
    if (failure === 'preference') mocks.remember.mockRejectedValueOnce(new Error('Unavailable'));
    if (failure === 'destination') {
      const next = structuredClone(catalog);
      next.providers[0].destinationBinding = `sha256:${'b'.repeat(64)}`;
      mocks.models.mockResolvedValue(next);
    }
    await submit();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(target.innerHTML).toBe(markup);
    expect(ui<HTMLTextAreaElement>('content.ai-text.prompt').value).toBe('Keep this instruction');
    expect(shadow.textContent).toContain(
      failure === 'catalog'
        ? 'content.toolbar.aiTextModelsError'
        : failure === 'preference'
          ? 'aiModal.modelSelectionSaveFailed'
          : 'content.toolbar.aiTextModelUnavailable'
    );
    if (failure === 'catalog') {
      const retry = [...shadow.querySelectorAll<HTMLButtonElement>('button')].find(
        (node) => node.textContent === 'common.actions.retry'
      );
      if (!retry) throw new Error('Retry control missing');
      await click(retry);
      await submit();
      expect(mocks.request).toHaveBeenCalledOnce();
    }
  }
);
it('blocks submission and duplicate choices while an explicit choice is being saved', async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 10, y: 10, width: 200, height: 40 })
  );
  await selectTarget();
  await fill('Instruction');
  const pending = deferred<void>();
  mocks.remember.mockReturnValueOnce(pending.promise);
  await click(shadow.querySelector<HTMLButtonElement>('.sniptale-ai-model-selector-trigger')!);
  const option = [...shadow.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent === 'Other text model'
  );
  if (!option) throw new Error('Model option missing');
  await click(option);
  expect(ui<HTMLButtonElement>('content.ai-text.submit').disabled).toBe(true);
  expect(
    shadow.querySelector<HTMLButtonElement>('.sniptale-ai-model-selector-trigger')?.disabled
  ).toBe(true);
  await submit();
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.remember).toHaveBeenCalledOnce();
  await act(async () => pending.resolve());
  expect(ui<HTMLButtonElement>('content.ai-text.submit').disabled).toBe(false);
  expect(target.textContent).toBe('Original words');
});
it.each(['cancel', 'source-change'] as const)(
  'does not send a request after %s while fresh selection preparation is pending',
  async (change) => {
    await selectTarget();
    await fill('Instruction');
    const catalog = await mocks.models.mock.results[0]!.value;
    const pending = deferred<typeof catalog>();
    mocks.models.mockReturnValueOnce(pending.promise);
    await submit();
    expect(mocks.request).not.toHaveBeenCalled();
    if (change === 'cancel') await click(ui('content.ai-text.submit'));
    else target.textContent = 'Page changed during preparation';
    await act(async () => pending.resolve(catalog));
    expect(mocks.request).not.toHaveBeenCalled();
    expect(target.textContent).toBe(
      change === 'cancel' ? 'Original words' : 'Page changed during preparation'
    );
    expect(ui<HTMLTextAreaElement>('content.ai-text.prompt').value).toBe('Instruction');
    if (change === 'cancel') expect(mocks.remember).not.toHaveBeenCalled();
  }
);

it('accepts the private synchronous bridge for model choice and refuses its retained replay', async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 10, y: 10, width: 200, height: 40 })
  );
  await selectTarget();
  const source = new MouseEvent('click');
  await act(async () => {
    dispatchBridgedMouseEvent(
      shadow.querySelector<HTMLButtonElement>('.sniptale-ai-model-selector-trigger')!,
      'click',
      source
    );
  });
  const option = [...shadow.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent === 'Other text model'
  );
  if (!option) throw new Error('Model option missing');
  let retained: Event | null = null;
  option.addEventListener('click', (event) => {
    retained = event;
  });
  await act(async () => {
    dispatchBridgedMouseEvent(option, 'click', source);
  });
  expect(mocks.remember).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ scenario: 'page-edit' }),
    'page-edit',
    'other',
    'explicit'
  );
  mocks.remember.mockClear();
  await click(shadow.querySelector<HTMLButtonElement>('.sniptale-ai-model-selector-trigger')!);
  const reopened = [...shadow.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent === 'Text model'
  );
  if (!reopened || !retained) throw new Error('Replay fixture missing');
  await act(async () => {
    reopened.dispatchEvent(retained!);
  });
  expect(mocks.remember).not.toHaveBeenCalled();
});

it('accepts private bridged Submit once and refuses the retained event on a later target', async () => {
  await selectTarget();
  await fill('Bridge instruction');
  const button = ui('content.ai-text.submit');
  let retained: Event | null = null;
  button.addEventListener('click', (event) => {
    retained = event;
  });
  await act(async () => {
    dispatchBridgedMouseEvent(button, 'click', new MouseEvent('click'));
  });
  expect(mocks.request).toHaveBeenCalledOnce();
  await click(ui('content.ai-text.review-apply'));
  expect(target.textContent).toBe('Edited source');
  act(() => pagePreparationHistory.undo('page-editing'));
  await selectTarget();
  await fill('Retained instruction');
  mocks.request.mockClear();
  mocks.remember.mockClear();
  if (!retained) throw new Error('Retained bridge event missing');
  await act(async () => {
    ui('content.ai-text.submit').dispatchEvent(retained!);
  });
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.remember).not.toHaveBeenCalled();
  expect(target.textContent).toBe('Original words');
});

it.each([
  ['invalid-credential', 'providerStatusInvalidKey'],
  ['permission-denied', 'providerStatusDenied'],
  ['model-unavailable', 'providerStatusModelUnavailable'],
  ['quota-exceeded', 'providerStatusQuota'],
  ['rate-limited', 'providerStatusRate'],
  ['network', 'providerStatusNetwork'],
  ['timeout', 'providerStatusTimeout'],
  ['service-error', 'providerStatusUnavailable'],
] as const)(
  'explains %s and preserves markup and the instruction for explicit retry',
  async (reason, key) => {
    await selectTarget();
    const before = target.innerHTML;
    await fill('Keep this instruction');
    mocks.request.mockRejectedValueOnce(new TextJobProviderError(reason, 'provider-failed'));
    await submit();
    expect(ui('content.ai-text.feedback').textContent).toBe(
      translate(`settings.aiProviders.${key}`)
    );
    expect(target.innerHTML).toBe(before);
    expect((ui('content.ai-text.prompt') as HTMLTextAreaElement).value).toBe(
      'Keep this instruction'
    );
    expect(mocks.request).toHaveBeenCalledOnce();
  }
);
it('clears provider evidence on a trusted explicit model choice without replay', async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 10, y: 10, width: 200, height: 40 })
  );
  await selectTarget();
  await fill('Keep this instruction');
  mocks.request.mockRejectedValueOnce(
    new TextJobProviderError('quota-exceeded', 'provider-failed')
  );
  await submit();
  await click(shadow.querySelector<HTMLButtonElement>('.sniptale-ai-model-selector-trigger')!);
  const choice = [...shadow.querySelectorAll<HTMLButtonElement>('button')].find(
    (node) => node.textContent === 'Other text model'
  )!;
  await click(choice);
  expect(shadow.querySelector('[data-ui="content.ai-text.feedback"]')).toBeNull();
  expect(mocks.request).toHaveBeenCalledOnce();
});

it('shows a loading selector with status until the delayed catalog resolves without implicit saves', async () => {
  const catalog = await mocks.models.mock.results[0]!.value;
  const pending = deferred<typeof catalog>();
  await click(ui('content.toolbar.ai-text'));
  mocks.models.mockReturnValueOnce(pending.promise);
  await click(ui('content.toolbar.ai-text'));
  await selectTarget();
  await fill('Shorten this');
  const loading = shadow.querySelector<HTMLButtonElement>('.sniptale-ai-model-selector-missing');
  expect(loading?.disabled).toBe(true);
  expect(loading?.dataset['state']).toBe('loading');
  expect(loading?.getAttribute('aria-busy')).toBe('true');
  expect(loading?.classList.contains('sniptale-select-sm')).toBe(true);
  expect(loading?.textContent).toContain('common.states.loading');
  expect(loading?.textContent).not.toContain('aiModal.modelsNotAvailable');
  expect(shadow.querySelector('[role="status"]')?.textContent).toBe('common.states.loading');
  expect(shadow.querySelector('[role="alert"]')).toBeNull();
  expect(ui<HTMLButtonElement>('content.ai-text.submit').disabled).toBe(true);
  expect(mocks.remember).not.toHaveBeenCalled();
  await act(async () => pending.resolve(catalog));
  const trigger = shadow.querySelector<HTMLButtonElement>('.sniptale-ai-model-selector-trigger');
  expect(trigger?.disabled).toBe(false);
  expect(trigger?.textContent).toContain('Text model');
  expect(shadow.querySelector('[role="status"]')).toBeNull();
  expect(ui<HTMLButtonElement>('content.ai-text.submit').disabled).toBe(false);
  expect(mocks.remember).not.toHaveBeenCalled();
});

it('expands long selected source text with a character counter and exposes model settings', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(200);
  const longText = 'A'.repeat(120);
  const longParagraph = document.createElement('p');
  longParagraph.textContent = longText;
  document.body.append(longParagraph);
  await click(longParagraph);

  expect(ui('content.ai-text.model-settings')).not.toBeNull();
  const toggle = ui<HTMLButtonElement>('content.ai-text.source-toggle');
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(shadow.querySelector('[data-ui="content.ai-text.source-full"]')).toBeNull();

  await click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(ui('content.ai-text.source-full').textContent).toContain(longText);
  expect(ui('content.ai-text.char-count').textContent).toContain('content.toolbar.aiTextCharCount');
});

it('renders a visible instruction label associated with the text prompt', async () => {
  await selectTarget();
  const label = ui<HTMLLabelElement>('content.ai-text.prompt-label');
  const textarea = ui<HTMLTextAreaElement>('content.ai-text.prompt');

  expect(label.classList.contains('sr-only')).toBe(false);
  expect(label.htmlFor).toBe(textarea.id);
  expect(textarea.id.length).toBeGreaterThan(0);
  expect(label.textContent).toBe('content.toolbar.aiTextPrompt');
});

it('omits any context warning when the selected model has no known contextWindow', async () => {
  const longParagraph = document.createElement('p');
  longParagraph.textContent = 'Word '.repeat(200);
  document.body.append(longParagraph);
  await click(longParagraph);
  await fill('Rewrite concisely');

  expect(shadow.querySelector('[data-ui="content.ai-text.context-warning"]')).toBeNull();
});

it('shows a concise non-blocking context warning only when near or exceeding a known contextWindow', async () => {
  await click(ui('content.toolbar.ai-text'));
  mocks.models.mockResolvedValue({
    scenario: 'page-edit',
    remembered: null,
    resolution: { status: 'initial', modelId: 'bounded', previousSelection: null, reason: null },
    models: [
      {
        id: 'bounded',
        providerId: 'provider',
        modelCode: 'qwen-small',
        displayName: 'Bounded model',
        capabilities: {
          operations: {},
          input: {},
          output: {},
          features: {},
          contextWindow: 100,
        },
      },
    ],
    providers: [
      {
        id: 'provider',
        name: 'Provider',
        connectionType: 'alibaba',
        incarnation: 'page-provider-incarnation',
        createdAt: 1,
        hasStoredApiKey: true,
        destinationKind: 'external',
        destinationBinding: `sha256:${'a'.repeat(64)}`,
      },
    ],
  });
  await click(ui('content.toolbar.ai-text'));

  // Well below limit: no extra UI
  await selectTarget();
  await fill('Short');
  expect(shadow.querySelector('[data-ui="content.ai-text.context-warning"]')).toBeNull();

  // Near limit (~85 / 100 tokens): concise warning, submit remains enabled
  const nearParagraph = document.createElement('p');
  nearParagraph.textContent = 'A'.repeat(340);
  document.body.append(nearParagraph);
  await click(ui('content.ai-text.close'));
  await click(nearParagraph);
  await fill('Short');
  const nearWarning = ui('content.ai-text.context-warning');
  expect(ui('content.ai-text.composer-actions').contains(nearWarning)).toBe(true);
  expect(ui('content.ai-text.composer-actions').contains(ui('content.ai-text.voice'))).toBe(true);
  expect(nearWarning.dataset['contextStatus']).toBe('near');
  expect(nearWarning.textContent).toContain('content.toolbar.aiTextContextNear');
  expect(ui<HTMLButtonElement>('content.ai-text.submit').disabled).toBe(false);

  // Exceeds limit (~120 / 100 tokens): concise warning, still non-blocking
  const overParagraph = document.createElement('p');
  overParagraph.textContent = 'B'.repeat(480);
  document.body.append(overParagraph);
  await click(ui('content.ai-text.close'));
  await click(overParagraph);
  await fill('Short');
  const overWarning = ui('content.ai-text.context-warning');
  expect(overWarning.dataset['contextStatus']).toBe('exceeds');
  expect(overWarning.textContent).toContain('content.toolbar.aiTextContextExceeded');
  expect(ui<HTMLButtonElement>('content.ai-text.submit').disabled).toBe(false);

  await submit();
  expect(mocks.request).toHaveBeenCalledOnce();
  expect(ui('content.ai-text.review')).not.toBeNull();
  expect(shadow.querySelector('[data-ui="content.ai-text.context-warning"]')).toBeNull();
  expect(shadow.querySelector('[data-ui="content.ai-text.context-usage"]')).toBeNull();
});

it.each([
  ['context-window-exceeded', 'background.runtime.llmContextWindowExceeded'],
  ['response-truncated', 'background.runtime.llmResponseTruncated'],
] as const)(
  'keeps prompt editable, model preserved and retry working after %s failure',
  async (code, expectedKey) => {
    await selectTarget();
    const before = target.innerHTML;
    await fill('Keep this instruction');
    mocks.request.mockRejectedValueOnce(new Error(code));
    await submit();

    expect(ui('content.ai-text.feedback').textContent).toBe(expectedKey);
    expect(target.innerHTML).toBe(before);
    const textarea = ui<HTMLTextAreaElement>('content.ai-text.prompt');
    expect(textarea.disabled).toBe(false);
    expect(textarea.value).toBe('Keep this instruction');
    expect(ui<HTMLButtonElement>('content.ai-text.submit').disabled).toBe(false);

    await fill('Shorter instruction');
    await submit();
    await click(ui('content.ai-text.review-apply'));
    expect(target.textContent).toBe('Edited source');
  }
);

it('warns before changing mixed formatting and restores exact markup with Undo', async () => {
  target.innerHTML = '<strong>Original</strong> words';
  const markup = target.innerHTML;
  await selectTarget();
  await fill('Make concise');
  await submit();
  expect(ui('content.ai-text.markup-warning').textContent).toContain(
    'content.toolbar.aiTextMarkupWarning'
  );
  expect(target.innerHTML).toBe(markup);
  await click(ui('content.ai-text.review-apply'));
  expect(target.textContent).toBe('Edited source');
  act(() => pagePreparationHistory.undo('page-editing'));
  expect(target.innerHTML).toBe(markup);
});
it('keeps the prompt on Back, refuses identical proposals and rechecks staleness on Apply', async () => {
  mocks.request.mockResolvedValueOnce(target.textContent);
  await selectTarget();
  await fill('Instruction');
  await submit();
  expect(ui<HTMLButtonElement>('content.ai-text.review-apply').disabled).toBe(true);
  await click(ui('content.ai-text.review-back'));
  expect(ui<HTMLTextAreaElement>('content.ai-text.prompt').value).toBe('Instruction');
  await submit();
  target.textContent = 'External edit';
  await click(ui('content.ai-text.review-apply'));
  expect(target.textContent).toBe('External edit');
  expect(ui('content.ai-text.feedback').textContent).toBe('content.toolbar.aiTextStale');
  expect(pagePreparationHistory.getState().canUndo).toBe(false);
});

it('applies the user-edited proposal rather than the original model response', async () => {
  await selectTarget();
  await fill('Instruction');
  await submit();
  const result = ui<HTMLTextAreaElement>('content.ai-text.review-after');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(result, 'Edited by user');
    result.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  });
  expect(target.textContent).toBe('Original words');
  await click(ui('content.ai-text.review-apply'));
  expect(target.textContent).toBe('Edited by user');
});

it('preserves an edited proposal during flagged and unflagged IME Escape', async () => {
  await selectTarget();
  await fill('Instruction');
  await submit();
  const result = ui<HTMLTextAreaElement>('content.ai-text.review-after');
  const pressEscape = (isComposing = false) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      composed: true,
      cancelable: true,
      isComposing,
    });
    trusted.add(event);
    result.dispatchEvent(event);
    return event;
  };
  await act(async () => {
    result.focus();
    expect(pressEscape(true).defaultPrevented).toBe(false);
    result.dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true, composed: true })
    );
    expect(pressEscape().defaultPrevented).toBe(false);
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    trusted.add(enter);
    result.dispatchEvent(enter);
  });
  expect(ui('content.ai-text.review-after')).toBe(result);
  expect(target.textContent).toBe('Original words');
  expect(mocks.request).toHaveBeenCalledOnce();
  await act(async () => {
    result.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, composed: true }));
    pressEscape();
  });
  expect(shadow.querySelector('[data-ui="content.ai-text.review"]')).toBeNull();
  expect(ui<HTMLTextAreaElement>('content.ai-text.prompt').value).toBe('Instruction');
  expect(target.textContent).toBe('Original words');
});

it('restores focus on review Escape, then reselects from the toolbar with the draft', async () => {
  await selectTarget();
  await fill('Keep this draft');
  await submit();
  const result = ui<HTMLTextAreaElement>('content.ai-text.review-after');
  result.focus();
  const escape = () =>
    new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      composed: true,
      cancelable: true,
    });
  const reviewEscape = escape();
  trusted.add(reviewEscape);
  await act(async () => result.dispatchEvent(reviewEscape));
  const prompt = ui<HTMLTextAreaElement>('content.ai-text.prompt');
  expect(prompt.value).toBe('Keep this draft');
  expect(shadow.activeElement).toBe(prompt);

  const composeEscape = escape();
  trusted.add(composeEscape);
  await act(async () => prompt.dispatchEvent(composeEscape));
  const trigger = ui('content.toolbar.ai-text');
  expect(shadow.activeElement).toBe(trigger);
  expect(trigger.getAttribute('aria-pressed')).toBe('true');
  expect(shadow.querySelector('[data-ui="content.ai-text.popover"]')).toBeNull();
  const next = document.createElement('p');
  next.textContent = 'Next target';
  document.body.append(next);
  await click(next);
  expect(ui('content.ai-text.source').textContent).toBe('Next target');
  expect(ui<HTMLTextAreaElement>('content.ai-text.prompt').value).toBe('Keep this draft');
});
