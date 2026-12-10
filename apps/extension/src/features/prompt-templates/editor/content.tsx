import { translate } from '../../../platform/i18n';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  ProductModal,
  ProductModalBody,
  ProductModalFooter,
  ProductModalHeader,
} from '@sniptale/ui/product-modal';
import { PromptTemplateEditorFields } from './fields';
import type { PromptTemplateEditorProps } from './types';
import type { usePromptTemplateEditorState } from './use-state';

function renderPromptTemplateEditorFooter(args: {
  isLoading: boolean;
  isSubmitDisabled: boolean;
  onClose: () => void;
  onSubmit: () => void;
}) {
  return (
    <ProductModalFooter compact>
      <ProductActionButton
        tone="secondary"
        compact
        onClick={args.onClose}
        disabled={args.isLoading}
      >
        {translate('common.actions.cancel')}
      </ProductActionButton>
      <ProductActionButton
        tone="primary"
        compact
        onClick={args.onSubmit}
        disabled={args.isSubmitDisabled || args.isLoading}
      >
        {args.isLoading
          ? `${translate('common.states.saving')}...`
          : translate('common.actions.save')}
      </ProductActionButton>
    </ProductModalFooter>
  );
}

export function PromptTemplateEditorContent({
  isLoading = false,
  onClose,
  renderContainer,
  submitError = null,
  template,
  state,
}: Pick<
  PromptTemplateEditorProps,
  'isLoading' | 'onClose' | 'renderContainer' | 'submitError' | 'template'
> & {
  state: ReturnType<typeof usePromptTemplateEditorState>;
}) {
  const title = template
    ? translate('templates.editor.editTitle')
    : translate('templates.editor.newTitle');
  const closeTitle = translate('templates.editor.closeTitle');
  const body = (
    <ProductModalBody compact asForm onSubmit={state.actions.handleSubmit}>
      <PromptTemplateEditorFields isLoading={isLoading} state={state} />
      {submitError ? (
        <div role="alert" className="sniptale-error-text">
          {submitError}
        </div>
      ) : null}
    </ProductModalBody>
  );
  const renderFooter = ({ requestClose }: { requestClose: () => void }) =>
    renderPromptTemplateEditorFooter({
      isLoading,
      isSubmitDisabled: state.validation.isDisabled,
      onClose: requestClose,
      onSubmit: () => {
        void state.actions.handleSubmit();
      },
    });

  if (renderContainer) {
    return (
      <>
        {renderContainer({
          children: body,
          closeTitle,
          footer: renderFooter,
          hasUnsavedChanges: state.hasUnsavedChanges,
          isLoading,
          onClose,
          onKeyDown: state.actions.handleKeyDown,
          title,
        })}
      </>
    );
  }

  return (
    <ProductModal
      width="480px"
      maxHeight="85vh"
      scrollable
      closeOnBackdrop={!isLoading}
      backdropClassName="sniptale-ai-template-editor-backdrop"
      onClose={onClose}
      onKeyDown={state.actions.handleKeyDown}
      dialogClassName="sniptale-ai-template-editor-modal"
    >
      <ProductModalHeader
        compact
        title={title}
        onClose={onClose}
        disabled={isLoading}
        closeTitle={closeTitle}
      />
      {body}
      {renderFooter({ requestClose: onClose })}
    </ProductModal>
  );
}
