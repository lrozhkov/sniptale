import {
  useId,
  useLayoutEffect,
  type Dispatch,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
  type RefObject,
  type SetStateAction,
} from 'react';

import { translate } from '../../../../../platform/i18n';
import { ProductField, ProductTextarea } from '@sniptale/ui/product-form-controls';
import type { useAIModalState } from '../session';
import { AIModalPromptActions } from './prompt-actions';
import { useAIComposerKeyboardFocus } from './composer-focus';

export function AIModalPromptField(props: {
  disabled: boolean;
  handleKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  handleResizeStart?: (event: MouseEvent) => void;
  isResizing?: boolean;
  prompt: string;
  setPrompt: Dispatch<SetStateAction<string>>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  voice: ReturnType<typeof useAIModalState>['voice'];
  templates: ReturnType<typeof useAIModalState>['templates'];
  templatesLoading: boolean;
  onSelectTemplate: ReturnType<typeof useAIModalState>['handleSelectTemplate'];
}) {
  const composerFocus = useAIComposerKeyboardFocus();
  const hintId = useId();
  const voiceErrorId = useId();
  const hasVoiceError = props.voice.state.errorCode !== null;

  useLayoutEffect(() => {
    const caretPosition = props.voice.state.caretPosition;
    const textarea = props.textareaRef.current;
    if (caretPosition === null || !textarea) return;
    textarea.setSelectionRange(caretPosition, caretPosition);
  }, [props.textareaRef, props.voice.state.caretPosition]);

  useLayoutEffect(() => {
    const textarea = props.textareaRef.current;
    if (!textarea) return;
    resizePromptTextarea(textarea);
  }, [props.prompt, props.textareaRef]);

  useLayoutEffect(() => {
    const textarea = props.textareaRef.current;
    if (!textarea) return;
    const sync = () => resizePromptTextarea(textarea);
    window.addEventListener('resize', sync);
    const disconnectObserver = observePromptLayoutChanges(textarea, sync);
    return () => {
      window.removeEventListener('resize', sync);
      disconnectObserver();
    };
  }, [props.textareaRef]);

  return (
    <ProductField>
      <label
        className="sniptale-ai-drawer-composer-label"
        data-ui="content.ai-drawer.prompt-label"
        htmlFor="ai-prompt"
      >
        {translate('aiModal.promptLabel')}
      </label>
      <div
        className="sniptale-ai-modal-prompt-field sniptale-ai-drawer-composer-box"
        data-keyboard-focus={composerFocus.keyboardFocus || undefined}
      >
        <ProductTextarea
          ref={props.textareaRef as Ref<HTMLTextAreaElement>}
          aria-describedby={[hintId, hasVoiceError ? voiceErrorId : null].filter(Boolean).join(' ')}
          className="sniptale-ai-modal-prompt-textarea sniptale-compact-text-scroll"
          id="ai-prompt"
          value={props.prompt}
          onFocus={composerFocus.onFocus}
          onBlur={composerFocus.clear}
          onPointerDown={composerFocus.clear}
          onChange={(event) => {
            composerFocus.clear();
            if (props.voice.state.active || props.voice.state.pending) props.voice.actions.cancel();
            resizePromptTextarea(event.currentTarget);
            props.setPrompt(event.target.value);
          }}
          onKeyDown={props.handleKeyDown}
          disabled={props.disabled}
          placeholder={translate('aiModal.promptPlaceholder')}
          style={{ marginBottom: 0, resize: 'none' }}
        />
        {props.disabled ? null : (
          <div className="sniptale-ai-drawer-composer-bar">
            <AIModalPromptActions
              onSelectTemplate={props.onSelectTemplate}
              prompt={props.prompt}
              templates={props.templates}
              templatesLoading={props.templatesLoading}
              textareaRef={props.textareaRef}
              voice={props.voice}
            />
          </div>
        )}
      </div>
      <span className="sr-only" id={hintId}>
        {translate('aiModal.submitShortcutDescription')}
      </span>
      {hasVoiceError ? (
        <p className="sniptale-ai-modal-prompt-voice-error" id={voiceErrorId} role="alert">
          {translate('aiModal.voiceInputError')}
        </p>
      ) : null}
    </ProductField>
  );
}

const PROMPT_MIN_HEIGHT = 60;
const PROMPT_COMPACT_MIN_HEIGHT = 48;
const PROMPT_MAX_HEIGHT = 120;
const SHORT_DRAWER_HEIGHT = 460;

function resolvePromptTextareaBounds(textarea: HTMLTextAreaElement): {
  minHeight: number;
  maxHeight: number;
} {
  const drawerHeight = textarea.closest<HTMLElement>('.sniptale-ai-drawer')?.clientHeight ?? 0;
  if (drawerHeight > 0 && drawerHeight <= SHORT_DRAWER_HEIGHT) {
    const maxHeight = Math.max(
      PROMPT_COMPACT_MIN_HEIGHT,
      Math.min(PROMPT_MAX_HEIGHT, Math.floor(drawerHeight * 0.24))
    );
    return {
      minHeight: Math.min(PROMPT_COMPACT_MIN_HEIGHT, maxHeight),
      maxHeight,
    };
  }
  return { minHeight: PROMPT_MIN_HEIGHT, maxHeight: PROMPT_MAX_HEIGHT };
}

function readElementWidth(element: Element): number {
  const rectWidth = element.getBoundingClientRect().width;
  if (Number.isFinite(rectWidth) && rectWidth > 0) return rectWidth;
  return element instanceof HTMLElement ? element.clientWidth : 0;
}

function readObservedEntryWidth(entry: ResizeObserverEntry): number {
  const borderBoxWidth = entry.borderBoxSize?.[0]?.inlineSize;
  if (typeof borderBoxWidth === 'number' && Number.isFinite(borderBoxWidth)) {
    return borderBoxWidth;
  }
  if (Number.isFinite(entry.contentRect.width)) {
    return entry.contentRect.width;
  }
  return readElementWidth(entry.target);
}

function observePromptLayoutChanges(
  textarea: HTMLTextAreaElement,
  onResize: () => void
): () => void {
  if (typeof ResizeObserver === 'undefined') {
    return () => undefined;
  }

  const composerBox = textarea.closest<HTMLElement>('.sniptale-ai-drawer-composer-box');
  const drawer = textarea.closest<HTMLElement>('.sniptale-ai-drawer');
  const targets = Array.from(
    new Set<HTMLElement>(
      [composerBox ?? textarea.parentElement ?? textarea, drawer].filter(
        (element): element is HTMLElement => element !== null
      )
    )
  );

  const lastWidths = new Map<Element, number>(
    targets.map((target) => [target, readElementWidth(target)])
  );
  let lastBounds = resolvePromptTextareaBounds(textarea);
  let frameId: number | null = null;

  const scheduleSync = () => {
    if (frameId !== null) return;
    frameId = window.requestAnimationFrame(() => {
      frameId = null;
      onResize();
    });
  };

  const observer = new ResizeObserver((entries) => {
    let shouldResize = false;

    if (entries.length === 0) {
      for (const target of targets) {
        const nextWidth = readElementWidth(target);
        const previousWidth = lastWidths.get(target) ?? 0;
        if (Math.abs(nextWidth - previousWidth) >= 0.5) {
          lastWidths.set(target, nextWidth);
          shouldResize = true;
        }
      }
    } else {
      for (const entry of entries) {
        const nextWidth = readObservedEntryWidth(entry);
        const previousWidth = lastWidths.get(entry.target) ?? 0;
        if (Math.abs(nextWidth - previousWidth) >= 0.5) {
          lastWidths.set(entry.target, nextWidth);
          shouldResize = true;
        }
      }
    }

    const nextBounds = resolvePromptTextareaBounds(textarea);
    if (
      nextBounds.minHeight !== lastBounds.minHeight ||
      nextBounds.maxHeight !== lastBounds.maxHeight
    ) {
      lastBounds = nextBounds;
      shouldResize = true;
    }

    if (shouldResize) {
      scheduleSync();
    }
  });

  for (const target of targets) {
    observer.observe(target);
  }

  return () => {
    observer.disconnect();
    if (frameId !== null) {
      window.cancelAnimationFrame(frameId);
      frameId = null;
    }
  };
}

function resizePromptTextarea(textarea: HTMLTextAreaElement | null): void {
  if (!textarea) return;
  const { minHeight, maxHeight } = resolvePromptTextareaBounds(textarea);
  textarea.style.height = 'auto';
  const scrollHeight = textarea.scrollHeight;
  const height = Math.min(Math.max(scrollHeight, minHeight), maxHeight);
  textarea.style.height = `${height}px`;
  textarea.style.overflowY = scrollHeight > maxHeight ? 'auto' : 'hidden';
}

export function renderAIModalPromptField(args: {
  disabled: boolean;
  handleKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  state: ReturnType<typeof useAIModalState>;
}) {
  return (
    <AIModalPromptField
      disabled={args.disabled}
      handleKeyDown={args.handleKeyDown}
      onSelectTemplate={args.state.handleSelectTemplate}
      prompt={args.state.prompt}
      setPrompt={args.state.setPrompt}
      textareaRef={args.state.textareaRef}
      templates={args.state.templates}
      templatesLoading={args.state.templatesLoading}
      voice={args.state.voice}
    />
  );
}
