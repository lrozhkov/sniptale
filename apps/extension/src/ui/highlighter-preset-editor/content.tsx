import { useRef } from 'react';
import { translate } from '../../platform/i18n';
import { ProductModal, ProductModalBody, ProductModalHeader } from '@sniptale/ui/product-modal';
import { BorderPresetEditorFields } from './fields';
import { HighlighterPresetEditorFooter } from './footer';
import { PRESET_EDITOR_DIALOG_WIDTH } from './preview-stage';
import type { BorderPresetEditorProps } from './useBorderPresetEditorState';
import type { useBorderPresetEditorState } from './useBorderPresetEditorState';
import { usePresetEditorModalLifecycle } from './modal-lifecycle';
import { AnnotationTemplateTagAssignment } from '../annotation-template-query';
import { OverflowHintScope } from '../compact-inspector-controls/overflow-hint';

type EditorState = ReturnType<typeof useBorderPresetEditorState>;

export function BorderPresetEditorContent({
  dialogContainer: DialogContainer,
  hasUnsavedChanges = false,
  isSaving = false,
  onClose,
  onReset,
  preset,
  state,
  linkedTemplateOptions,
  tagIds = preset?.tagIds ?? [],
  onTagIdsChange = () => undefined,
}: Pick<
  BorderPresetEditorProps,
  'dialogContainer' | 'isSaving' | 'linkedTemplateOptions' | 'onClose' | 'onReset' | 'preset'
> & {
  hasUnsavedChanges?: boolean;
  state: EditorState;
  tagIds?: string[];
  onTagIdsChange?: (tagIds: string[]) => void;
}) {
  const modalRootRef = useRef<HTMLDivElement>(null);
  usePresetEditorModalLifecycle({
    isOpen: !DialogContainer,
    modalRootRef,
    onClose,
  });
  const title = preset
    ? translate('highlighter.editor.editTitle')
    : translate('highlighter.editor.newTitle');
  const saveDisabled = !state.name.trim() || state.hasBlockedProps || Boolean(state.cssError);
  const saveLabel = preset
    ? translate('common.actions.save')
    : translate('highlighter.editor.createButton');
  const resetProps =
    preset?.origin === 'system' && preset.customized === true && onReset ? { onReset } : {};
  const body = (
    <OverflowHintScope>
      <ProductModalBody compact className="space-y-3">
        <BorderPresetEditorFields
          {...(linkedTemplateOptions ? { linkedTemplateOptions } : {})}
          state={state}
          tagAssignment={
            <AnnotationTemplateTagAssignment onChange={onTagIdsChange} value={tagIds} />
          }
        />
      </ProductModalBody>
    </OverflowHintScope>
  );

  if (DialogContainer) {
    return (
      <DialogContainer
        dialogClassName="sniptale-highlighter-preset-editor-dialog"
        title={title}
        onClose={onClose}
        closeDisabled={isSaving}
        hasUnsavedChanges={hasUnsavedChanges}
        width={PRESET_EDITOR_DIALOG_WIDTH}
      >
        {({ requestClose }) => (
          <>
            {body}
            <HighlighterPresetEditorFooter
              cancelDisabled={isSaving}
              isSaving={isSaving}
              name={state.name}
              onClose={requestClose}
              onSave={state.handleSave}
              resetLabel={translate('highlighter.section.resetSystemPresetTitle')}
              saveDisabled={saveDisabled}
              saveLabel={saveLabel}
              {...resetProps}
            />
          </>
        )}
      </DialogContainer>
    );
  }

  return (
    <div ref={modalRootRef} style={{ display: 'contents' }}>
      <ProductModal
        dialogClassName="sniptale-highlighter-preset-editor-dialog"
        isOpen
        maxHeight="86vh"
        maxWidth="94vw"
        onClose={onClose}
        role="dialog"
        scrollable
        width={PRESET_EDITOR_DIALOG_WIDTH}
      >
        <ProductModalHeader compact title={title} onClose={onClose} />
        {body}
        <HighlighterPresetEditorFooter
          isSaving={isSaving}
          name={state.name}
          onClose={onClose}
          onSave={state.handleSave}
          resetLabel={translate('highlighter.section.resetSystemPresetTitle')}
          saveDisabled={saveDisabled}
          saveLabel={saveLabel}
          {...resetProps}
        />
      </ProductModal>
    </div>
  );
}
