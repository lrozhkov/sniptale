import { CONTENT_TEXT_MAX_CHARS } from '../../../../contracts/ai/content-text';
import { ProductTextarea } from '@sniptale/ui/product-form-controls';
import { isFloatingCompositionKey } from '@sniptale/ui/floating-interactions/dismissal';
import { getAIProviderFailureKey } from '../../../../features/ai/provider-failure-copy';
import { useEffect, useId, useLayoutEffect, useRef, type SyntheticEvent } from 'react';
import { CornerDownLeft, Send, Settings2, Square } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { CONTENT_AI_PAYLOAD_LIMITS } from '@sniptale/runtime-contracts/ai/payload-policy';
import { usePromptTemplates } from '../../../../features/prompt-templates/hooks/use-prompt-templates';
import { AIModalPromptTemplatePicker } from '../modal/shell/prompt-template-picker';
import { useAIComposerKeyboardFocus } from '../modal/shell/composer-focus';
import { insertPromptText, normalizePromptText } from '../modal/session/native-prompt-edit';
import { formatAIContextUsageLabel, getAIContextUsage } from '../modal/shell/helpers';
import { openAIModalSettings } from '../modal/shell/settings-navigation';
import { AIModelSelector } from '../../../../features/ai/model-selector';
import { translate } from '../../../../platform/i18n';
import { estimateTokens } from '../../../parser/dom-tree-parser/ai/markdown';
import { isContentEventWithinElement } from '../../../platform/dom-host';
import { ContentVoiceInputButton } from '../../../voice-input/button';
import { useAIModalPromptVoiceInput } from '../modal/session/prompt-voice-input';
import { isTrustedDomEvent, isTrustedKeyboardEvent } from '../../../platform/trusted-events';
import { isBridgedMouseEvent } from '../../../platform/trusted-events/synthetic-mouse';
import type { useTextRewriteSession } from './session';

type Session = ReturnType<typeof useTextRewriteSession>;

// Some IMEs end composition with a key that omits the native composing flags.
// Track only our two editable textareas, and inspect their exact event path.
const composingTextareas = new WeakSet<EventTarget>();
const compositionHandlers = {
  onCompositionStart: (event: SyntheticEvent<HTMLTextAreaElement>) => {
    composingTextareas.add(event.currentTarget);
  },
  onCompositionEnd: (event: SyntheticEvent<HTMLTextAreaElement>) => {
    composingTextareas.delete(event.currentTarget);
  },
  onBlur: (event: SyntheticEvent<HTMLTextAreaElement>) => {
    composingTextareas.delete(event.currentTarget);
  },
};

export function isTextRewriteCompositionKey(event: KeyboardEvent): boolean {
  return (
    isFloatingCompositionKey(event) ||
    event.composedPath().some((target) => composingTextareas.has(target))
  );
}

function TextContextWarning({ session }: { session: Session }) {
  if (session.request.busy) return null;
  const selectedModel = session.models.models.find(
    (entry) => entry.id === session.models.selectedModelId
  );
  const contextWindow = selectedModel?.capabilities?.contextWindow;
  if (contextWindow === undefined) return null;
  const estimatedTokens =
    estimateTokens(session.target?.text ?? '') +
    estimateTokens(session.prompt) +
    estimateTokens(selectedModel?.systemPrompt?.trim() ?? '');
  const contextUsage = getAIContextUsage(estimatedTokens, contextWindow);
  const usageLabel = formatAIContextUsageLabel(contextUsage, translate('aiModal.tokensSuffix'));
  if (contextUsage.status !== 'near' && contextUsage.status !== 'exceeds')
    return (
      <p
        data-ui="content.ai-text.context-usage"
        className="min-w-0 flex-1 text-xs text-[var(--sniptale-color-text-secondary)]"
      >
        {usageLabel}
      </p>
    );
  const message = translate(
    contextUsage.status === 'exceeds'
      ? 'content.toolbar.aiTextContextExceeded'
      : 'content.toolbar.aiTextContextNear'
  ).replace('{usage}', usageLabel);
  return (
    <p
      role="status"
      data-ui="content.ai-text.context-warning"
      data-context-status={contextUsage.status}
      className="min-w-0 flex-1 text-xs leading-4"
      style={{
        color:
          contextUsage.status === 'exceeds'
            ? 'var(--sniptale-color-danger)'
            : 'var(--sniptale-color-warning)',
      }}
    >
      {message}
    </p>
  );
}

function TextRequestFeedback({ session }: { session: Session }) {
  const error = session.request.error;
  const providerReason = session.request.providerFailureReason;
  const providerKey = getAIProviderFailureKey(providerReason);
  const errorKeys = {
    stale: 'content.toolbar.aiTextStale',
    failed: 'content.toolbar.aiTextError',
    'model-unavailable': 'content.toolbar.aiTextModelUnavailable',
    'too-large': 'content.toolbar.aiTextTooLarge',
    timeout: 'content.toolbar.aiTextTimeout',
    cancelled: 'content.toolbar.aiTextCancelled',
    'context-window-exceeded': 'background.runtime.llmContextWindowExceeded',
    'response-truncated': 'background.runtime.llmResponseTruncated',
  } as const;
  return (
    <>
      {session.request.busy ? (
        <p
          role="status"
          data-ui="content.ai-text.status"
          className="mt-2 flex items-center gap-2 text-xs text-[var(--sniptale-color-text-secondary)]"
        >
          <span
            className="sniptale-spinner-inline inline-block size-3.5 shrink-0"
            aria-hidden="true"
          />
          <span>{translate('content.toolbar.aiTextWaiting')}</span>
          <span role="timer" aria-live="off" className="ms-auto tabular-nums">
            {translate('content.toolbar.aiTextElapsed').replace(
              '{seconds}',
              String(session.request.elapsed)
            )}
          </span>
        </p>
      ) : null}
      {error ? (
        <p
          role={error === 'cancelled' ? 'status' : 'alert'}
          data-ui="content.ai-text.feedback"
          className={[
            'mt-2 text-xs leading-5',
            error === 'cancelled'
              ? 'text-[var(--sniptale-color-text-secondary)]'
              : 'text-[var(--sniptale-color-danger)]',
          ].join(' ')}
        >
          {error === 'model-unavailable' && session.models.unavailableModelName ? (
            <>
              <bdi className="[overflow-wrap:anywhere]">
                {session.models.unavailableModelName}
              </bdi>{' '}
            </>
          ) : null}
          {translate(providerKey ?? errorKeys[error])}
        </p>
      ) : null}
      {session.models.pending && !session.request.busy ? (
        <p role="status" className="sr-only">
          {translate('common.states.saving')}
        </p>
      ) : null}
      {session.models.unavailable && error !== 'model-unavailable' ? (
        <p role="status" className="mt-2 text-xs">
          <bdi className="[overflow-wrap:anywhere]">{session.models.unavailableModelName}</bdi>{' '}
          {translate('aiModal.modelSelectionUnavailable')}
        </p>
      ) : null}
      {session.models.selectionFailed ? (
        <p role="alert" className="mt-2 text-xs text-[var(--sniptale-color-danger)]">
          {translate('aiModal.modelSelectionSaveFailed')}
        </p>
      ) : null}
      {session.models.failed ? (
        <div className="mt-2 flex items-center gap-2">
          <p role="alert" className="text-xs text-[var(--sniptale-color-danger)]">
            {translate('content.toolbar.aiTextModelsError')}
          </p>
          <ProductActionButton
            compact
            tone="secondary"
            onClick={session.models.reload}
            disabled={session.request.busy || session.models.pending}
          >
            {translate('common.actions.retry')}
          </ProductActionButton>
        </div>
      ) : null}
    </>
  );
}

function getTextDisclosure(models: Session['models']): string {
  const model = models.models.find((entry) => entry.id === models.selectedModelId);
  const provider = models.providers.find((entry) => entry.id === model?.providerId);
  const destination =
    provider?.connectionType === 'chrome-built-in'
      ? translate('aiModal.disclosureLocalDestination')
      : (provider?.name ?? translate('aiModal.disclosureExternalDestination'));
  const summary = translate('aiModal.disclosureSummary')
    .replace('{data}', translate('content.toolbar.aiTextDisclosureData'))
    .replace('{destination}', destination)
    .replace('{model}', model?.displayName ?? translate('aiModal.modelNotSelected'));
  return `${summary} ${translate('aiModal.disclosureHistory')}`;
}

function useTextRewritePrompt(session: Session) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const voice = useAIModalPromptVoiceInput({
    enabled: !session.request.busy,
    setPrompt: session.setPrompt,
  });
  const voiceBusy = voice.state.active || voice.state.pending;
  const cancelVoice = voice.actions.cancel;
  useLayoutEffect(() => {
    cancelVoice();
  }, [session.target, cancelVoice]);
  useLayoutEffect(() => {
    const caret = voice.state.caretPosition;
    const input = textareaRef.current;
    if (caret === null || !input || input.disabled) return;
    input.focus();
    input.setSelectionRange(caret, caret);
  }, [voice.state.caretPosition]);
  const { submit: submitRequest, busy: requestBusy } = session.request;
  useEffect(() => {
    const handleSubmitKey = (event: KeyboardEvent) => {
      if (
        !isTrustedKeyboardEvent(event) ||
        !isContentEventWithinElement(event, textareaRef.current) ||
        isTextRewriteCompositionKey(event) ||
        (session.target?.text.length ?? 0) > CONTENT_TEXT_MAX_CHARS ||
        event.key !== 'Enter' ||
        !(event.ctrlKey || event.metaKey) ||
        voiceBusy ||
        requestBusy ||
        session.models.pending
      )
        return;
      // The editable bridge dispatches an untrusted local key event before this original event.
      event.preventDefault();
      event.stopImmediatePropagation();
      void submitRequest(event);
    };
    window.addEventListener('keydown', handleSubmitKey, true);
    return () => window.removeEventListener('keydown', handleSubmitKey, true);
  }, [submitRequest, requestBusy, voiceBusy, session.models.pending, session.target]);
  return { textareaRef, voice, voiceBusy };
}

function TextRewritePromptFields({
  session,
  prompt,
}: {
  session: Session;
  prompt: ReturnType<typeof useTextRewritePrompt>;
}) {
  const composerFocus = useAIComposerKeyboardFocus();
  const templates = usePromptTemplates();
  const inputId = useId();
  const { textareaRef, voice, voiceBusy } = prompt;
  return (
    <>
      <label data-ui="content.ai-text.prompt-label" className="sr-only" htmlFor={inputId}>
        {translate('content.toolbar.aiTextPrompt')}
      </label>
      {templates.error ? (
        <p role="alert" className="mb-1.5 text-xs text-[var(--sniptale-color-danger)]">
          {templates.error}
        </p>
      ) : null}
      <div
        className="sniptale-ai-text-composer-box"
        data-ui="content.ai-text.prompt-field"
        data-keyboard-focus={composerFocus.keyboardFocus || undefined}
      >
        <ProductTextarea
          ref={textareaRef}
          id={inputId}
          data-ui="content.ai-text.prompt"
          {...compositionHandlers}
          autoFocus
          rows={2}
          value={session.prompt}
          disabled={session.request.busy}
          maxLength={CONTENT_AI_PAYLOAD_LIMITS.maxPromptChars}
          placeholder={translate('content.toolbar.aiTextPlaceholder')}
          className="sniptale-ai-text-composer-input max-h-40 resize-none!"
          onFocus={composerFocus.onFocus}
          onPointerDown={composerFocus.clear}
          onBlur={(event) => {
            compositionHandlers.onBlur(event);
            composerFocus.clear();
          }}
          onChange={(event) => {
            composerFocus.clear();
            if (voiceBusy) voice.actions.cancel();
            session.setPrompt(event.currentTarget.value);
          }}
        />
        <div
          className="flex min-w-0 items-center justify-between gap-2 px-2 pb-1"
          data-ui="content.ai-text.composer-actions"
        >
          <div className="shrink-0">
            <AIModalPromptTemplatePicker
              placement="inline"
              prompt={session.prompt}
              templates={templates.templates}
              isLoading={templates.isLoading}
              disabled={session.request.busy}
              onSelectTemplate={async (template) => {
                voice.actions.cancel();
                const textarea = textareaRef.current;
                if (
                  textarea &&
                  insertPromptText(textarea, 0, textarea.value.length, template.content)
                ) {
                  session.setPrompt(textarea.value);
                } else {
                  session.setPrompt(normalizePromptText(template.content));
                  textarea?.focus({ preventScroll: true });
                }
              }}
            />
          </div>
          <TextContextWarning session={session} />
          <div className="ms-auto flex shrink-0 items-center gap-1">
            <div onMouseDown={(event) => event.preventDefault()}>
              <ContentVoiceInputButton
                dataUi="content.ai-text.voice"
                disabled={session.request.busy}
                labels={{
                  error: translate('aiModal.voiceInputError'),
                  start: translate('aiModal.voiceInputStart'),
                  stop: translate('aiModal.voiceInputStop'),
                }}
                onStart={() =>
                  voice.actions.start(
                    session.prompt,
                    textareaRef.current?.selectionStart ?? session.prompt.length
                  )
                }
                onStop={voice.actions.stop}
                onCancel={voice.actions.cancel}
                state={voice.state}
              />
            </div>
            <span
              aria-label={translate('aiModal.submitShortcutDescription')}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-[var(--sniptale-color-text-dim)]"
              data-ui="content.ai-text.submit-hint"
              role="img"
              title={translate('aiModal.submitShortcutDescription')}
            >
              <CornerDownLeft size={14} strokeWidth={1.8} aria-hidden="true" />
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

function requireTrustedModelInteraction(event: SyntheticEvent) {
  if (isTrustedDomEvent(event.nativeEvent) || isBridgedMouseEvent(event.nativeEvent)) return;
  event.preventDefault();
  event.stopPropagation();
}

function TextRewriteFooter({ session, voiceBusy }: { session: Session; voiceBusy: boolean }) {
  const disabledReason = session.request.busy
    ? null
    : session.models.pending
      ? 'content.toolbar.aiTextSavingModel'
      : !session.models.selectedModelId
        ? 'content.toolbar.aiTextChooseModel'
        : voiceBusy
          ? 'content.toolbar.aiTextFinishVoice'
          : !session.prompt.trim()
            ? 'content.toolbar.aiTextEnterInstruction'
            : (session.target?.text.length ?? 0) > CONTENT_TEXT_MAX_CHARS
              ? 'content.toolbar.aiTextTooLarge'
              : null;
  return (
    <div
      className={[
        'flex min-w-0 shrink-0 flex-wrap items-center gap-1.5 rounded-b-[8px] border-t border-transparent',
        'px-3 py-2',
      ].join(' ')}
      data-ui="content.ai-text.footer"
    >
      <div
        data-ui="content.ai-text.model"
        className="flex min-w-0 flex-1 items-center gap-1"
        onMouseDownCapture={requireTrustedModelInteraction}
        onClickCapture={requireTrustedModelInteraction}
      >
        <div className="min-w-0 flex-1">
          <AIModelSelector
            loading={session.models.loading}
            models={session.models.models}
            providers={session.models.providers}
            selectedModelId={session.models.selectedModelId}
            onSelect={session.models.select}
            onOpen={session.models.reload}
            isEventWithinElement={isContentEventWithinElement}
            isKeyboardSelectionTrusted={isTrustedKeyboardEvent}
            disabled={session.request.busy || session.models.pending}
            searchAction={{
              label: translate('aiModal.openModelSettings'),
              icon: <Settings2 aria-hidden="true" size={14} />,
              onClick: (event) =>
                void openAIModalSettings({ section: 'ai-connections' }, event.nativeEvent),
            }}
          />
        </div>
      </div>
      <ProductActionButton
        compact
        tone={session.request.busy ? 'secondary' : 'primary'}
        type="button"
        data-ui="content.ai-text.submit"
        disabled={disabledReason !== null}
        title={session.request.busy ? undefined : getTextDisclosure(session.models)}
        aria-description={session.request.busy ? undefined : getTextDisclosure(session.models)}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        onClick={(event) => {
          if (session.request.busy) session.request.cancel();
          else void session.request.submit(event.nativeEvent);
        }}
      >
        {session.request.busy ? (
          <Square size={14} aria-hidden="true" />
        ) : (
          <Send size={14} aria-hidden="true" />
        )}
        {translate(
          session.request.busy ? 'content.toolbar.aiTextStop' : 'content.toolbar.aiTextSend'
        )}
      </ProductActionButton>
      {disabledReason && disabledReason !== 'content.toolbar.aiTextEnterInstruction' ? (
        <p
          data-ui="content.ai-text.disabled-reason"
          className="basis-full text-xs leading-4 text-[var(--sniptale-color-text-secondary)]"
        >
          {translate(disabledReason)}
        </p>
      ) : null}
    </div>
  );
}

function TextComposeForm({ session }: { session: Session }) {
  const prompt = useTextRewritePrompt(session);
  return (
    <div className="flex min-h-0 flex-col">
      <div className="min-h-0 overflow-y-auto px-3 pt-1 pb-2.5">
        <TextRewritePromptFields session={session} prompt={prompt} />
        <TextRequestFeedback session={session} />
      </div>
      <TextRewriteFooter session={session} voiceBusy={prompt.voiceBusy} />
    </div>
  );
}

function TextReview({ session }: { session: Session }) {
  const proposal = session.request.proposal!;
  const unchanged = proposal.text === proposal.target.text;
  const invalid = !proposal.text.trim() || proposal.text.length > CONTENT_TEXT_MAX_CHARS;
  const resultId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <div data-ui="content.ai-text.review" className="flex min-h-0 flex-col">
      <div className="min-h-0 overflow-y-auto px-3 py-2.5">
        <h3 ref={headingRef} tabIndex={-1} className="mb-2 text-sm font-medium">
          {translate('content.toolbar.aiTextReviewTitle')}
        </h3>
        <p className="mb-1 text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate('content.toolbar.aiTextBefore')}
        </p>
        <div
          data-ui="content.ai-text.review-before"
          className={[
            'mb-3 max-h-24 overflow-auto rounded-[6px] border border-[color:var(--sniptale-color-border-soft)]',
            'bg-[var(--sniptale-color-surface-input)]/40 px-2.5 py-2',
            'text-xs whitespace-pre-wrap break-words select-text',
          ].join(' ')}
        >
          {proposal.target.text}
        </div>
        <label
          htmlFor={resultId}
          className="mb-1 block text-xs text-[var(--sniptale-color-text-secondary)]"
        >
          {translate('content.toolbar.aiTextAfter')}
        </label>
        <ProductTextarea
          id={resultId}
          data-ui="content.ai-text.review-after"
          {...compositionHandlers}
          value={proposal.text}
          rows={4}
          maxLength={CONTENT_TEXT_MAX_CHARS}
          onChange={(event) => session.request.editProposal(event.currentTarget.value)}
          className="min-h-24! max-h-48 resize-none!"
        />
        {proposal.target.hasInlineMarkup && !unchanged ? (
          <p
            role="note"
            data-ui="content.ai-text.markup-warning"
            className="mt-2 text-xs leading-5 text-[var(--sniptale-color-warning)]"
          >
            {translate('content.toolbar.aiTextMarkupWarning')}
          </p>
        ) : null}
        {unchanged || invalid ? (
          <p role="status" className="mt-2 text-xs">
            {translate(
              unchanged ? 'content.toolbar.aiTextNoChange' : 'content.toolbar.aiTextInvalidResult'
            )}
          </p>
        ) : null}
        <TextRequestFeedback session={session} />
      </div>
      <div
        data-ui="content.ai-text.review-footer"
        className={[
          'flex shrink-0 items-center justify-between gap-2 rounded-b-[8px] border-t border-transparent',
          'px-3 py-2',
        ].join(' ')}
      >
        <ProductActionButton
          compact
          tone="secondary"
          data-ui="content.ai-text.review-back"
          onClick={session.request.discard}
        >
          {translate('content.toolbar.aiTextBack')}
        </ProductActionButton>
        <ProductActionButton
          compact
          tone="primary"
          data-ui="content.ai-text.review-apply"
          disabled={unchanged || invalid || session.request.error === 'stale'}
          onClick={(event) => session.request.apply(event.nativeEvent)}
        >
          {translate('content.toolbar.aiTextApply')}
        </ProductActionButton>
      </div>
    </div>
  );
}
export function TextRewriteForm({ session }: { session: Session }) {
  return session.request.proposal ? (
    <TextReview session={session} />
  ) : (
    <TextComposeForm session={session} />
  );
}
