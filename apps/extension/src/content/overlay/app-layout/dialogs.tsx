import { Suspense } from 'react';
import { LazyAIModal } from '../ai/modal/shell/lazy';
import { AutoBlurModal } from '../auto-blur/modal';
import { AutoBlurProgressOverlay } from '../auto-blur/progress-overlay';
import { CountdownToast } from '../countdown-toast';
import { SaveDialogModal } from '../save-dialog-modal';
import { handleContentSaveDialogSave } from './save';
import type { ContentAppLayoutDialogsProps } from './types';

function ContentSaveDialog(props: ContentAppLayoutDialogsProps) {
  if (!props.saveDialogState) {
    return null;
  }

  const saveDialogState = props.saveDialogState;

  return (
    <SaveDialogModal
      dataUrl={saveDialogState.dataUrl}
      defaultFilename={saveDialogState.filename}
      onSave={(actionType, presetId, filename, contentIntentSource) =>
        handleContentSaveDialogSave({
          actionType,
          contentIntentSource,
          filename,
          presetId,
          saveDialogState,
        })
      }
      onClose={() => props.setSaveDialogState(null)}
      onSessionDontAsk={props.setSessionActivePresetId}
    />
  );
}

function ContentAIModal(props: ContentAppLayoutDialogsProps['aiController']) {
  if (!props.isAIModalOpen) {
    return null;
  }

  return (
    <Suspense fallback={null}>
      <LazyAIModal
        isOpen={props.isAIModalOpen}
        onClose={props.handleCloseAIModal}
        onSubmit={props.handleSubmitAIPrompt}
        isLoading={props.isAILoading}
        treeData={props.treeData}
        {...(props.failure === undefined ? {} : { failure: props.failure })}
        {...(props.handleCancelAIPrompt === undefined
          ? {}
          : { onCancelLoading: props.handleCancelAIPrompt })}
        {...(props.pendingReview === undefined ? {} : { pendingReview: props.pendingReview })}
        {...(props.handleApplyAiReview === undefined
          ? {}
          : { onApplyReview: props.handleApplyAiReview })}
        {...(props.handleDiscardAiReview === undefined
          ? {}
          : { onDiscardReview: props.handleDiscardAiReview })}
      />
    </Suspense>
  );
}

export function ContentDialogStack(props: { dialogs: ContentAppLayoutDialogsProps }) {
  const { dialogs } = props;

  return (
    <>
      <ContentAIModal {...dialogs.aiController} />

      <AutoBlurModal controller={dialogs.autoBlurController} />

      <AutoBlurProgressOverlay
        active={dialogs.autoBlurController.isFullPageScanning}
        onCancel={dialogs.autoBlurController.cancelFullPageScan}
      />

      <ContentSaveDialog {...dialogs} />

      {dialogs.countdown !== null ? (
        <CountdownToast count={dialogs.countdown} onCancel={dialogs.handleCancelCountdown} />
      ) : null}
      {dialogs.countdown === null && dialogs.quickActionToastCountdown !== null ? (
        <CountdownToast count={dialogs.quickActionToastCountdown} />
      ) : null}
    </>
  );
}
