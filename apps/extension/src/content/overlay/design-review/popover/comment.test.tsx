// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi, beforeAll } from 'vitest';
import {
  loadContentCatalogFixture,
  prepareContentTranslations,
} from '../../../test-support/translations.test-support';

vi.mock('../../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadContentCatalogFixture>[0]) =>
    loadContentCatalogFixture(locale),
}));

beforeAll(() => prepareContentTranslations('ru'));
import { translate } from '../../../../platform/i18n';
import type { DesignReviewActions, DesignReviewViewState } from '../types';
import { PageStyleCommentField } from './comment';

const trustedEventMocks = vi.hoisted(() => ({
  isTrustedMouseEvent: vi.fn(() => true),
  isTrustedPointerEvent: vi.fn(() => true),
}));

vi.mock('../../../../composition/persistence/settings', () => ({
  loadSettings: async () => ({ voiceInput: { enabled: true } }),
  subscribeToVoiceInputPreferencesChanges: () => () => undefined,
}));

vi.mock('../../../../composition/voice-input/trusted-events', async (importOriginal) => ({
  ...(await importOriginal()),
  isTrustedMouseEvent: trustedEventMocks.isTrustedMouseEvent,
  isTrustedPointerEvent: trustedEventMocks.isTrustedPointerEvent,
}));

let host: HTMLDivElement;
let root: Root;

interface ColorChannels {
  alpha: number;
  blue: number;
  green: number;
  red: number;
}

const designTokensStylesheet = readFileSync('packages/ui/src/styles/design-tokens.css', 'utf8');

function readTokenValues(token: string): string[] {
  const [sharedSection = '', themedRest = ''] = designTokensStylesheet.split(
    "\n:root,\n.sniptale-theme-dark,\n[data-theme='dark'],"
  );
  const [darkSection = '', lightSection = ''] = themedRest.split(
    "\n.sniptale-theme-light,\n[data-theme='light'],"
  );
  const collect = (section: string, target: Map<string, string>) => {
    for (const line of section.split('\n')) {
      const match = line.trim().match(/^(--[\w-]+):\s*([^;]+);?$/);
      if (match) target.set(match[1]!, match[2]!.trim());
    }
  };
  const shared = new Map<string, string>();
  collect(sharedSection, shared);
  return [darkSection, lightSection].flatMap((section) => {
    const declarations = new Map(shared);
    collect(section, declarations);
    let value = declarations.get(token);
    let hops = 0;
    while (value && value.startsWith('var(') && hops < 5) {
      hops += 1;
      const refMatch = value.match(/^var\((--[\w-]+)\)$/);
      value = refMatch ? declarations.get(refMatch[1]!) : undefined;
    }
    return value ? [value] : [];
  });
}

function parseColor(value: string): ColorChannels {
  if (value.startsWith('#')) {
    const raw = value.slice(1);
    const hex = raw.length === 3 ? raw.replace(/./g, (digit) => digit + digit) : raw;
    const channels = hex.match(/.{2}/g)!.map((channel) => Number.parseInt(channel, 16));
    return { alpha: 1, blue: channels[2]!, green: channels[1]!, red: channels[0]! };
  }
  const [red, green, blue, alpha] = value
    .slice(value.indexOf('(') + 1, value.lastIndexOf(')'))
    .split(',')
    .map((channel) => Number.parseFloat(channel.trim()));
  return { alpha: alpha!, blue: blue!, green: green!, red: red! };
}

function composite(foreground: ColorChannels, background: ColorChannels): ColorChannels {
  return {
    alpha: 1,
    blue: foreground.blue * foreground.alpha + background.blue * (1 - foreground.alpha),
    green: foreground.green * foreground.alpha + background.green * (1 - foreground.alpha),
    red: foreground.red * foreground.alpha + background.red * (1 - foreground.alpha),
  };
}

function relativeLuminance(color: ColorChannels): number {
  const channel = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return channel(color.red) * 0.2126 + channel(color.green) * 0.7152 + channel(color.blue) * 0.0722;
}

function contrastRatio(left: ColorChannels, right: ColorChannels): number {
  const [lighter, darker] = [relativeLuminance(left), relativeLuminance(right)].sort(
    (first, second) => second - first
  );
  return (lighter! + 0.05) / (darker! + 0.05);
}

function createActions(): DesignReviewActions['comment'] & {
  close: () => void;
  voice: DesignReviewActions['voice'];
} {
  return {
    close: vi.fn(),
    commit: vi.fn(() => true),
    endComposition: vi.fn(),
    startComposition: vi.fn(),
    updateDraft: vi.fn(),
    voice: { start: vi.fn(), stop: vi.fn(), cancel: vi.fn() },
  };
}

function createState(
  overrides: Partial<DesignReviewViewState['comment']> = {}
): DesignReviewViewState['comment'] {
  return {
    commitFailed: false,
    draft: 'Review this',
    marker: 3,
    ...overrides,
  };
}

const idleVoiceState: DesignReviewViewState['voice'] = {
  active: false,
  pending: false,
  audioLevel: 0,
  caretPosition: null,
  errorCode: null,
  phase: 'idle',
};

async function renderField(
  state = createState(),
  actions = createActions(),
  voice = idleVoiceState,
  footer?: ReactNode
) {
  await act(async () => {
    root.render(
      <PageStyleCommentField
        actions={actions}
        disabled={false}
        footer={footer}
        state={state}
        voice={voice}
      />
    );
  });
  return { actions };
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  trustedEventMocks.isTrustedMouseEvent.mockReturnValue(true);
  trustedEventMocks.isTrustedPointerEvent.mockReturnValue(true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  host.remove();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('binds the comment draft, marker number, blur commit, and IME lifecycle actions', async () => {
  const { actions } = await renderField();
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea');

  expect(textarea?.value).toBe('Review this');
  expect(textarea?.rows).toBe(2);
  expect(document.activeElement).toBe(textarea);
  expect(document.body.textContent).toContain('Замечание №3');

  act(() => {
    if (!textarea) return;
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value'
    )?.set;
    setter?.call(textarea, 'Changed');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(actions.updateDraft).toHaveBeenCalledWith('Changed');

  act(() => {
    root.render(
      <PageStyleCommentField
        actions={actions}
        disabled={false}
        state={createState({ draft: 'Changed' })}
        voice={idleVoiceState}
      />
    );
  });
  const updatedTextarea = document.querySelector<HTMLTextAreaElement>('textarea');
  act(() => {
    updatedTextarea?.focus();
    updatedTextarea?.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    updatedTextarea?.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    updatedTextarea?.blur();
  });

  expect(actions.startComposition).toHaveBeenCalledOnce();
  expect(actions.endComposition).toHaveBeenCalledWith('Changed');
  expect(actions.commit).toHaveBeenCalledOnce();
});

it('keeps a neutral field surface while action buttons are pressed and focus changes', async () => {
  await renderField();
  const field = host.querySelector<HTMLElement>(
    '[data-ui="content.design-review.comment"] textarea'
  )?.parentElement;
  if (!field) throw new Error('Expected comment field');
  expect(field.dataset['focusModality']).toBe('pointer');
  expect(field.className).toContain('border-[color:var(--sniptale-color-field-border)]');
  expect(field.className).not.toContain('active:bg-');
  expect(field.className).toContain('sniptale-design-review-comment-field');
  expect(field.className).not.toContain('has-[textarea:focus]:ring-1');
  expect(field.className).not.toContain('focus-within:');

  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Tab' }));
  });
  expect(field.dataset['focusModality']).toBe('keyboard');
  expect(field.className).toContain('sniptale-design-review-comment-field');
  expect(field.className).not.toContain('has-[textarea:focus]:ring-1');
  expect(field.className).not.toContain('focus-within:ring-2');

  act(() => {
    field.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  });
  expect(field.dataset['focusModality']).toBe('pointer');
  expect(field.className).not.toContain('focus-within:ring-2');
});

it('keeps pointer typing quiet, adds focus only on keyboard entry, and clears on a pointer press', async () => {
  await renderField();
  const input = host.querySelector('textarea')!;
  const field = input.parentElement!;
  expect(field.dataset['keyboardFocus']).toBeUndefined();
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })));
  expect(field.dataset['keyboardFocus']).toBeUndefined();
  act(() => input.blur());
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })));
  act(() => input.focus());
  expect(field.dataset['keyboardFocus']).toBe('true');
  act(() => input.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));
  expect(field.dataset['keyboardFocus']).toBeUndefined();
});

it('grows from two lines with the draft and caps long comments inside the composer', async () => {
  const { actions } = await renderField(createState({ draft: '' }));
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea');
  if (!textarea) throw new Error('Expected Design Review comment field');
  let scrollHeight = 104;
  Object.defineProperty(textarea, 'scrollHeight', {
    configurable: true,
    get: () => scrollHeight,
  });

  act(() => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value'
    )?.set;
    setter?.call(textarea, 'A comment that wraps onto several lines');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(textarea.style.height).toBe('104px');
  expect(textarea.style.overflowY).toBe('hidden');

  scrollHeight = 240;
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value'
    )?.set;
    setter?.call(textarea, 'A much longer comment');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(textarea.style.height).toBe('160px');
  expect(textarea.style.overflowY).toBe('auto');
  expect(actions.updateDraft).toHaveBeenCalledTimes(2);
});

it('closes on Enter while preserving Shift+Enter for a new line', async () => {
  const { actions } = await renderField();
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea');
  if (!textarea) throw new Error('Expected Design Review comment field');

  act(() => {
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Enter',
        shiftKey: true,
      })
    );
  });
  expect(actions.close).not.toHaveBeenCalled();

  act(() => {
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })
    );
  });
  expect(actions.close).toHaveBeenCalledOnce();
});

it('closes the active comment editor on Escape', async () => {
  const { actions } = await renderField();
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea');
  if (!textarea) throw new Error('Expected Design Review comment field');

  act(() => {
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
  });

  expect(actions.close).toHaveBeenCalledOnce();
});

it('cancels active voice input on Escape without closing the comment popover', async () => {
  const actions = createActions();
  await renderField(createState({ draft: 'Keep draft' }), actions, {
    ...idleVoiceState,
    active: true,
    phase: 'listening',
  });
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea');
  if (!textarea) throw new Error('Expected Design Review comment field');

  act(() => {
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
  });

  expect(actions.voice.cancel).toHaveBeenCalledOnce();
  expect(actions.close).not.toHaveBeenCalled();
});

it('ignores Escape during IME composition without closing or cancelling the draft', async () => {
  const actions = createActions();
  await renderField(createState({ draft: 'Composing draft' }), actions, idleVoiceState);
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea');
  if (!textarea) throw new Error('Expected Design Review comment field');

  act(() => {
    textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  });

  const composingEscape = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    isComposing: true,
    key: 'Escape',
  });
  act(() => {
    textarea.dispatchEvent(composingEscape);
  });
  expect(composingEscape.defaultPrevented).toBe(false);
  expect(actions.close).not.toHaveBeenCalled();
  expect(actions.voice.cancel).not.toHaveBeenCalled();

  const legacyImeEscape = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'Escape',
  });
  Object.defineProperty(legacyImeEscape, 'keyCode', { value: 229 });
  act(() => {
    textarea.dispatchEvent(legacyImeEscape);
  });
  expect(legacyImeEscape.defaultPrevented).toBe(false);
  expect(actions.close).not.toHaveBeenCalled();

  act(() => {
    textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    textarea.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' })
    );
  });
  expect(actions.close).toHaveBeenCalledOnce();
});

it('starts at the current caret, supports push-to-talk, and renders before the Enter hint', async () => {
  vi.useFakeTimers();
  const actions = createActions();
  await renderField(
    createState({ draft: 'Keep this text' }),
    actions,
    idleVoiceState,
    <span>Action</span>
  );
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea');
  const button = document.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.comment-voice-input"]'
  );
  const footer = document.querySelector('[data-ui="content.design-review.comment-footer"]');
  if (!textarea || !button || !footer) throw new Error('Expected comment voice controls');
  textarea.setSelectionRange(5, 5);
  const down = new MouseEvent('pointerdown', { bubbles: true, button: 0 });
  Object.defineProperty(down, 'pointerId', { value: 9 });

  act(() => button.dispatchEvent(down));
  act(() => vi.advanceTimersByTime(450));
  const up = new MouseEvent('pointerup', { bubbles: true, button: 0 });
  Object.defineProperty(up, 'pointerId', { value: 9 });
  act(() => button.dispatchEvent(up));

  expect(actions.voice.start).toHaveBeenCalledWith(5);
  expect(actions.voice.stop).toHaveBeenCalledOnce();
  expect(
    button.compareDocumentPosition(
      footer.querySelector('[data-ui="content.design-review.comment-submit-hint"]')!
    ) & Node.DOCUMENT_POSITION_FOLLOWING
  ).not.toBe(0);
  vi.useRealTimers();
});

it('keeps listening after a short microphone click until the same control is used again', async () => {
  vi.useFakeTimers();
  const actions = createActions();
  await renderField(createState(), actions, idleVoiceState, <span>Action</span>);
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea');
  const button = document.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.comment-voice-input"]'
  );
  if (!textarea || !button) throw new Error('Expected comment voice controls');
  textarea.setSelectionRange(3, 3);
  const down = new MouseEvent('pointerdown', { bubbles: true, button: 0 });
  const up = new MouseEvent('pointerup', { bubbles: true, button: 0 });
  Object.defineProperty(down, 'pointerId', { value: 11 });
  Object.defineProperty(up, 'pointerId', { value: 11 });

  act(() => button.dispatchEvent(down));
  act(() => vi.advanceTimersByTime(200));
  act(() => button.dispatchEvent(up));

  expect(actions.voice.start).toHaveBeenCalledWith(3);
  expect(actions.voice.stop).not.toHaveBeenCalled();
  vi.useRealTimers();
});

it('rejects synthetic pointer and keyboard-style click starts from the host page', async () => {
  const actions = createActions();
  trustedEventMocks.isTrustedMouseEvent.mockReturnValue(false);
  trustedEventMocks.isTrustedPointerEvent.mockReturnValue(false);
  await renderField(createState(), actions, idleVoiceState, <span>Action</span>);
  const button = document.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.comment-voice-input"]'
  );
  if (!button) throw new Error('Expected comment voice control');
  const down = new MouseEvent('pointerdown', { bubbles: true, button: 0 });
  Object.defineProperty(down, 'pointerId', { value: 12 });

  act(() => button.dispatchEvent(down));
  act(() => button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })));

  expect(actions.voice.start).not.toHaveBeenCalled();
});

it('accepts a trusted keyboard-style click start', async () => {
  const actions = createActions();
  await renderField(createState(), actions, idleVoiceState, <span>Action</span>);
  const button = document.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.comment-voice-input"]'
  );
  if (!button) throw new Error('Expected comment voice control');

  act(() => button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })));

  expect(actions.voice.start).toHaveBeenCalledOnce();
});

it('shows an audio-reactive active ring and stops from the same microphone button', async () => {
  const actions = createActions();
  await renderField(
    createState(),
    actions,
    {
      active: true,
      pending: false,
      audioLevel: 0.5,
      caretPosition: 4,
      errorCode: null,
      phase: 'listening',
    },
    <span>Action</span>
  );
  const button = document.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.comment-voice-input"]'
  );
  const ring = button?.querySelector<HTMLSpanElement>('span[aria-hidden="true"]');
  if (!button) throw new Error('Expected active voice button');

  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(ring?.style.transform).toBe('scale(1.2)');
  const down = new MouseEvent('pointerdown', { bubbles: true, button: 0 });
  Object.defineProperty(down, 'pointerId', { value: 10 });
  act(() => button.dispatchEvent(down));

  expect(actions.voice.stop).toHaveBeenCalledOnce();
});

it('surfaces a localized voice failure without discarding the comment draft', async () => {
  await renderField(
    createState({ draft: 'Still here' }),
    createActions(),
    {
      active: false,
      pending: false,
      audioLevel: 0,
      caretPosition: null,
      errorCode: 'permission-denied',
      phase: 'error',
    },
    <span>Action</span>
  );

  expect(document.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Still here');
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('Проверьте микрофон');
});

it('keeps the recoverable localized error associated with the textarea', async () => {
  await renderField(createState({ commitFailed: true }));
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea');
  const alert = document.querySelector<HTMLElement>('[role="alert"]');

  expect(alert?.textContent).toContain('Текст сохранён в поле');
  expect(textarea?.getAttribute('aria-describedby')?.split(' ')).toContain(alert?.id);
});

it('uses AA secondary text pairs for marker, placeholder, and hint copy in both themes', async () => {
  await renderField();
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea');
  const marker = document.querySelector<HTMLElement>('section div span');
  const hintId = textarea?.getAttribute('aria-describedby')?.split(' ')[0];
  const hint = hintId ? document.getElementById(hintId) : null;

  expect(marker?.className).toContain('text-[var(--sniptale-color-text-secondary)]');
  expect(textarea?.className).toContain('placeholder:text-[var(--sniptale-color-text-secondary)]');
  expect(hint?.className).toContain('sr-only');

  const canvasValues = readTokenValues('--sniptale-color-surface-canvas');
  const panelValues = readTokenValues('--sniptale-color-surface-panel');
  const inputValues = readTokenValues('--sniptale-color-surface-input');
  const secondaryValues = readTokenValues('--sniptale-color-text-secondary');
  expect(canvasValues).toHaveLength(2);
  canvasValues.forEach((canvasValue, index) => {
    const canvas = parseColor(canvasValue);
    const panel = composite(parseColor(panelValues[index]!), canvas);
    const input = composite(parseColor(inputValues[index]!), panel);
    const secondary = parseColor(secondaryValues[index]!);
    expect(contrastRatio(secondary, panel)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(secondary, input)).toBeGreaterThanOrEqual(4.5);
  });
});

it('disables editing when no page target is selected', async () => {
  const actions = createActions();
  act(() => {
    root.render(
      <PageStyleCommentField
        actions={actions}
        disabled
        state={createState({ draft: '', marker: null })}
        voice={idleVoiceState}
      />
    );
  });

  expect(document.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(true);
});

it('ships the comment field and marker copy in both supported locales', async () => {
  expect(translate('content.designReview.commentLabel', 'ru')).toBe('Комментарий к элементу');
  expect(translate('content.designReview.commentLabel', 'en')).toBe('Element comment');
  expect(translate('content.designReview.commentCommitFailed', 'en')).toContain(
    'draft is still here'
  );
  expect(translate('content.designReview.voiceInputStart', 'ru')).toContain('Удерживайте');
  expect(translate('content.designReview.voiceInputError', 'en')).toContain('voice input settings');
});

it('cancels processing before applying a manually edited comment', async () => {
  const actions = createActions();
  await renderField(createState(), actions, {
    ...idleVoiceState,
    pending: true,
    phase: 'processing-text',
  });
  const textarea = host.querySelector('textarea');
  if (!textarea) throw new Error('Expected comment textarea');
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(textarea, 'Manual');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(actions.voice.cancel).toHaveBeenCalledOnce();
  expect(actions.updateDraft).toHaveBeenCalledWith('Manual');
});

it('cancels pending processing from the same microphone control', async () => {
  const actions = createActions();
  await renderField(
    createState(),
    actions,
    { ...idleVoiceState, pending: true, phase: 'processing-asr' },
    <span>Action</span>
  );
  const button = host.querySelector<HTMLButtonElement>(
    '[data-ui="content.design-review.comment-voice-input"]'
  );
  if (!button) throw new Error('Expected comment microphone');
  expect(button.disabled).toBe(false);
  act(() => button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })));
  expect(actions.voice.cancel).toHaveBeenCalledOnce();
  expect(actions.voice.start).not.toHaveBeenCalled();
});
