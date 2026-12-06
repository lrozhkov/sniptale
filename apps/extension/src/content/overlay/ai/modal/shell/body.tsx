import { useEffect, useRef } from 'react';
import { isTrustedKeyboardEvent } from '../../../../platform/trusted-events';
import { isContentEventWithinElement } from '../../../../platform/dom-host';
import { AIModalDialog } from './dialog';
import {
  createAIModalKeyDownHandler,
  createAIModalSubmitHandler,
  getAIModalFooterProps,
} from './helpers';
import { AIModalSelectionFeedback } from './model-selector';
import { AIModalFooter } from './footer';
import { AIModalHeaderTitle } from './header';
import { renderAIModalPromptField } from './prompt-field';
import { AIModalReviewPanel } from './review';
import type { AIModalProps } from './types';
import type { useAIModalState } from '../session';

export function AIModalContent({
  isLoading,
  failure,
  onApplyReview,
  onCancelLoading,
  onClose,
  onDiscardReview,
  onSubmit,
  pendingReview,
  treeData,
  state,
}: AIModalProps & {
  state: ReturnType<typeof useAIModalState>;
}) {
  const preparation = useRef<AbortController | null>(null);
  const hadPendingReview = useRef(Boolean(pendingReview));
  useEffect(() => () => preparation.current?.abort(), []);
  useEffect(() => {
    const hadReview = hadPendingReview.current;
    const hasReview = Boolean(pendingReview);
    hadPendingReview.current = hasReview;
    if (hadReview && !hasReview && !isLoading) {
      state.textareaRef.current?.focus();
    }
  }, [isLoading, pendingReview, state.textareaRef]);
  const handleClose = () => {
    preparation.current?.abort();
    state.voice.actions.cancel();
    onClose();
  };
  const handleCancelLoading =
    onCancelLoading === undefined
      ? undefined
      : () => {
          preparation.current?.abort();
          onCancelLoading();
        };
  const handleSubmit = createAIModalSubmitHandler(
    (prompt, selectedData) => {
      if (preparation.current) return;
      const controller = new AbortController();
      preparation.current = controller;
      state.voice.actions.cancel();
      void state.modelSelection
        .prepareModelSelection(controller.signal)
        .then(({ modelId }) => {
          controller.signal.throwIfAborted();
          onSubmit(prompt, selectedData, modelId);
        })
        .catch(() => {
          // The selection workflow owns catalog, preference and unavailable feedback.
        })
        .finally(() => {
          if (preparation.current === controller) preparation.current = null;
        });
    },
    isLoading || state.modelSelection.selectionPending || Boolean(pendingReview),
    state.prompt,
    state.selectedData,
    state.selectedModelId
  );
  const footerProps = getAIModalFooterProps(
    handleSubmit,
    isLoading,
    handleClose,
    state,
    handleCancelLoading
  );
  const handleKeyDown = createAIModalKeyDownHandler({
    canSubmit: !footerProps.disabledSubmit && !pendingReview,
    handleSubmit,
  });

  useEffect(() => {
    const handleNativeShortcut = (event: KeyboardEvent) => {
      if (
        !isTrustedKeyboardEvent(event) ||
        !isContentEventWithinElement(event, state.textareaRef.current) ||
        event.isComposing ||
        event.key !== 'Enter' ||
        !(event.ctrlKey || event.metaKey) ||
        footerProps.disabledSubmit ||
        Boolean(pendingReview)
      )
        return;
      // The editable bridge forwards an untrusted local event before this original event.
      event.preventDefault();
      event.stopImmediatePropagation();
      handleSubmit();
    };
    window.addEventListener('keydown', handleNativeShortcut, true);
    return () => window.removeEventListener('keydown', handleNativeShortcut, true);
  }, [footerProps.disabledSubmit, handleSubmit, pendingReview, state.textareaRef]);

  return (
    <AIModalDialog
      onClose={handleClose}
      onStopVoice={state.voice.actions.cancel}
      promptField={
        <>
          {renderAIModalPromptField({
            disabled: Boolean(isLoading),
            handleKeyDown,
            state,
          })}
          <AIModalSelectionFeedback selection={state.modelSelection} />
          {failure?.phase === 'request' ? (
            <p
              role="alert"
              className="sniptale-ai-drawer-review-issues"
              data-ui="content.ai-drawer.request-error"
            >
              {failure.message}
            </p>
          ) : null}
        </>
      }
      state={state}
      title={<AIModalHeaderTitle {...(treeData === undefined ? {} : { treeData })} />}
      voiceActive={state.voice.state.active || state.voice.state.pending}
      {...(isLoading === undefined ? {} : { isLoading })}
      {...(handleCancelLoading === undefined ? {} : { onCancelLoading: handleCancelLoading })}
      {...(pendingReview && onDiscardReview !== undefined ? { onDiscardReview } : {})}
      {...(pendingReview
        ? {
            reviewPanel: (
              <AIModalReviewPanel
                isLoading={Boolean(isLoading)}
                review={pendingReview}
                {...(failure?.phase === 'apply' ? { failure: failure.message } : {})}
                {...(onApplyReview === undefined ? {} : { onApply: onApplyReview })}
                {...(handleCancelLoading === undefined
                  ? {}
                  : { onCancelLoading: handleCancelLoading })}
                {...(onDiscardReview === undefined ? {} : { onDiscard: onDiscardReview })}
              />
            ),
          }
        : {})}
      {...(treeData === undefined ? {} : { treeData })}
    >
      <AIModalFooter {...footerProps} retry={failure?.phase === 'request'} />
    </AIModalDialog>
  );
}
