import {
  useRef,
  type CSSProperties,
  type HTMLInputTypeAttribute,
  type ReactNode,
  type RefObject,
} from 'react';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { ProductModal, ProductModalHeader } from '@sniptale/ui/product-modal';
import { AnnotationTemplateTagAssignment } from '../annotation-template-query';
import { InspectorFieldClear } from '../compact-inspector-controls/text-field';
import type { PresetEditorDialogContainer } from './dialog-container';
import { HighlighterPresetEditorFooter } from './footer';
import { PRESET_EDITOR_DIALOG_WIDTH } from './preview-stage';

export function HighlighterPresetIdentityRow(props: {
  inputClassName?: string;
  inputStyle?: CSSProperties;
  inputType?: HTMLInputTypeAttribute;
  name: string;
  nameLabel: string;
  onNameChange: (value: string) => void;
  onTagIdsChange: (value: string[]) => void;
  tagIds: string[];
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-3">
      <div className="min-w-0">
        <label
          className={[
            'mb-1 block text-[13px] leading-[18px] font-normal',
            'text-[var(--sniptale-color-text-secondary)]',
          ].join(' ')}
        >
          {props.nameLabel}
        </label>
        <div className="sniptale-text-value" data-framed="">
          <ProductInput
            ref={nameRef}
            aria-label={props.nameLabel}
            placeholder={props.nameLabel}
            {...(props.inputClassName ? { className: props.inputClassName } : {})}
            maxLength={64}
            onChange={(event) => props.onNameChange(event.target.value)}
            {...(props.inputStyle ? { style: props.inputStyle } : {})}
            {...(props.inputType ? { type: props.inputType } : {})}
            value={props.name}
          />
          {props.name.length > 0 ? (
            <InspectorFieldClear label={props.nameLabel} target={nameRef} />
          ) : null}
        </div>
      </div>
      <div className="min-w-0">
        <AnnotationTemplateTagAssignment onChange={props.onTagIdsChange} value={props.tagIds} />
      </div>
    </div>
  );
}

export function HighlighterPresetEditorDialogShell(props: {
  body: ReactNode;
  dialogContainer?: PresetEditorDialogContainer | undefined;
  hasUnsavedChanges: boolean;
  isSaving: boolean;
  maxHeight: string;
  modalRootRef: RefObject<HTMLDivElement | null>;
  name: string;
  onClose: () => void;
  onReset?: (() => void | Promise<void>) | undefined;
  onSave: () => void;
  resetLabel: string;
  title: string;
}) {
  const DialogContainer = props.dialogContainer;
  const resetProps = props.onReset ? { onReset: props.onReset } : {};

  if (DialogContainer) {
    return (
      <DialogContainer
        dialogClassName="sniptale-highlighter-preset-editor-dialog"
        title={props.title}
        onClose={props.onClose}
        closeDisabled={props.isSaving}
        hasUnsavedChanges={props.hasUnsavedChanges}
        width={PRESET_EDITOR_DIALOG_WIDTH}
      >
        {({ requestClose }) => (
          <>
            {props.body}
            <HighlighterPresetEditorFooter
              cancelDisabled={props.isSaving}
              resetLabel={props.resetLabel}
              isSaving={props.isSaving}
              name={props.name}
              onClose={requestClose}
              {...resetProps}
              onSave={props.onSave}
            />
          </>
        )}
      </DialogContainer>
    );
  }

  return (
    <div ref={props.modalRootRef} style={{ display: 'contents' }}>
      <ProductModal
        dialogClassName="sniptale-highlighter-preset-editor-dialog"
        isOpen
        width={PRESET_EDITOR_DIALOG_WIDTH}
        maxWidth="94vw"
        maxHeight={props.maxHeight}
        scrollable
        onClose={props.onClose}
      >
        <ProductModalHeader compact title={props.title} onClose={props.onClose} />
        {props.body}
        <HighlighterPresetEditorFooter
          resetLabel={props.resetLabel}
          isSaving={props.isSaving}
          name={props.name}
          onClose={props.onClose}
          {...resetProps}
          onSave={props.onSave}
        />
      </ProductModal>
    </div>
  );
}
