import { ProductTextarea } from '@sniptale/ui/product-form-controls';
import { getAIProviderFailureKey } from '../../../../features/ai/provider-failure-copy';
import { useEffect, useId, useLayoutEffect, useRef, type SyntheticEvent } from 'react';
import { Send, Settings2, Square } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { CONTENT_AI_PAYLOAD_LIMITS } from '@sniptale/runtime-contracts/ai/payload-policy';
import { usePromptTemplates } from '../../../../features/prompt-templates/hooks/use-prompt-templates';
import { AIModalPromptTemplatePicker } from '../modal/shell/prompt-template-picker';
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
  if (contextUsage.status !== 'near' && contextUsage.status !== 'exceeds') return null;
  const usageLabel = formatAIContextUsageLabel(contextUsage, translate('aiModal.tokensSuffix'));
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
      className="mt-2 text-xs leading-5"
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
      <TextContextWarning session={session} />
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
        event.isComposing ||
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
  }, [submitRequest, requestBusy, voiceBusy, session.models.pending]);
  return { textareaRef, voice, voiceBusy };
}

function TextRewritePromptFields({
  session,
  prompt,
}: {
  session: Session;
  prompt: ReturnType<typeof useTextRewritePrompt>;
}) {
  const templates = usePromptTemplates();
  const inputId = useId();
  const { textareaRef, voice, voiceBusy } = prompt;
  return (
    <>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label
          data-ui="content.ai-text.prompt-label"
          className="shrink-0 text-[12px] font-normal leading-4 text-[var(--sniptale-color-text-secondary)]"
          htmlFor={inputId}
        >
          {translate('content.toolbar.aiTextPrompt')}
        </label>
        <div className="min-w-0">
          <AIModalPromptTemplatePicker
            placement="inline"
            templates={templates.templates}
            isLoading={templates.isLoading}
            disabled={session.request.busy}
            onSelectTemplate={async (template) => {
              voice.actions.cancel();
              session.setPrompt(template.content);
              textareaRef.current?.focus();
            }}
          />
        </div>
      </div>
      {templates.error ? (
        <p role="alert" className="mb-1.5 text-xs text-[var(--sniptale-color-danger)]">
          {templates.error}
        </p>
      ) : null}
      <div className="relative" data-ui="content.ai-text.prompt-field">
        <ProductTextarea
          ref={textareaRef}
          id={inputId}
          data-ui="content.ai-text.prompt"
          autoFocus
          rows={3}
          value={session.prompt}
          disabled={session.request.busy}
          maxLength={CONTENT_AI_PAYLOAD_LIMITS.maxPromptChars}
          placeholder={translate('content.toolbar.aiTextPlaceholder')}
          className="min-h-20! max-h-40 resize-none! pe-12!"
          onChange={(event) => {
            if (voiceBusy) voice.actions.cancel();
            session.setPrompt(event.currentTarget.value);
          }}
        />
        <ContentVoiceInputButton
          className="!absolute bottom-2 right-2"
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
    </>
  );
}

function requireTrustedModelInteraction(event: SyntheticEvent) {
  if (isTrustedDomEvent(event.nativeEvent) || isBridgedMouseEvent(event.nativeEvent)) return;
  event.preventDefault();
  event.stopPropagation();
}

function TextRewriteFooter({ session, voiceBusy }: { session: Session; voiceBusy: boolean }) {
  return (
    <div
      className={[
        'flex min-w-0 shrink-0 items-center gap-1.5 border-t',
        'border-[color:var(--sniptale-color-border-soft)] px-3 py-2.5',
      ].join(' ')}
      data-ui="content.ai-text.footer"
    >
      <div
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
            disabled={session.request.busy || session.models.pending}
          />
        </div>
        <ProductActionButton
          tone="secondary"
          type="button"
          data-ui="content.ai-text.model-settings"
          aria-label={translate('aiModal.openModelSettings')}
          title={translate('aiModal.openModelSettings')}
          className="sniptale-ai-modal-inline-settings"
          disabled={session.request.busy}
          onClick={(event) =>
            void openAIModalSettings({ section: 'ai-connections' }, event.nativeEvent)
          }
        >
          <Settings2 aria-hidden="true" size={14} />
        </ProductActionButton>
      </div>
      <ProductActionButton
        compact
        tone="primary"
        type="button"
        data-ui="content.ai-text.submit"
        disabled={
          !session.request.busy &&
          (!session.prompt.trim() ||
            !session.models.selectedModelId ||
            voiceBusy ||
            session.models.pending)
        }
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
    </div>
  );
}

export function TextRewriteForm({ session }: { session: Session }) {
  const prompt = useTextRewritePrompt(session);
  return (
    <div className="flex min-h-0 flex-col">
      <div className="min-h-0 overflow-y-auto px-3 py-2.5">
        <TextRewritePromptFields session={session} prompt={prompt} />
        <TextRequestFeedback session={session} />
      </div>
      <TextRewriteFooter session={session} voiceBusy={prompt.voiceBusy} />
    </div>
  );
}
