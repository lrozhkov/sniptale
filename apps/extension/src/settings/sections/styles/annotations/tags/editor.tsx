import { InspectorFieldClear } from '../../../../../ui/compact-inspector-controls/text-field';
import { useRef, useState, type FormEvent } from 'react';
import type { AnnotationTemplateTag } from '@sniptale/runtime-contracts/highlighter/annotation-template-tags';
import { ProductInput, ProductSelect } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { translate } from '../../../../../platform/i18n';
import { SettingsEditorDialog, settingsMetaLabelClassName } from '../../../../section-surface';
import type { useAnnotationTemplateTagsController } from './controller';
import { getAnnotationTemplateTagDisplayName } from '../../../../../ui/annotation-template-query';

type Controller = ReturnType<typeof useAnnotationTemplateTagsController>;

export type AnnotationTemplateTagEditorState =
  | { mode: 'create' }
  | { mode: 'edit'; tag: AnnotationTemplateTag }
  | null;

function AnnotationTemplateTagEditorDialog(props: {
  controller: Controller;
  editor: Exclude<AnnotationTemplateTagEditorState, null>;
  onClose(): void;
}) {
  const editingTag = props.editor.mode === 'edit' ? props.editor.tag : null;
  const initialLabel = editingTag ? getAnnotationTemplateTagDisplayName(editingTag) : '';
  const [label, setLabel] = useState(initialLabel);
  const nameRef = useRef<HTMLInputElement>(null);
  const [mergeTarget, setMergeTarget] = useState('');
  const hasUnsavedChanges = label !== initialLabel || mergeTarget !== '';
  const options = props.controller.state.tags
    .filter((tag) => tag.id !== editingTag?.id && editingTag?.origin !== 'system')
    .map((tag) => ({ label: getAnnotationTemplateTagDisplayName(tag), value: tag.id }));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const nextLabel = label.trim();
    if (!nextLabel) return;
    const saved = editingTag
      ? editingTag.origin === 'system' &&
        editingTag.customized !== true &&
        nextLabel === getAnnotationTemplateTagDisplayName(editingTag)
        ? true
        : await props.controller.actions.rename(editingTag.id, nextLabel)
      : await props.controller.actions.create(nextLabel);
    if (saved) props.onClose();
  };
  const merge = async () => {
    if (!editingTag || !mergeTarget) return;
    const merged = await props.controller.actions.merge(editingTag.id, mergeTarget);
    if (merged) props.onClose();
  };

  return (
    <SettingsEditorDialog
      isOpen
      onClose={props.onClose}
      hasUnsavedChanges={hasUnsavedChanges}
      footerPlacement="content"
      width="420px"
      title={translate(
        editingTag ? 'highlighter.templateTags.editTitle' : 'highlighter.templateTags.createTitle'
      )}
    >
      {({ requestClose }) => (
        <form onSubmit={save} className="contents">
          <ProductModalBody compact>
            <label className={settingsMetaLabelClassName} htmlFor="annotation-template-tag-name">
              {translate('highlighter.templateTags.name')}
            </label>
            <div className="sniptale-text-value" data-framed="">
              <ProductInput
                ref={nameRef}
                autoFocus
                id="annotation-template-tag-name"
                maxLength={32}
                placeholder={translate('highlighter.templateTags.name')}
                onChange={(event) => setLabel(event.currentTarget.value)}
                value={label}
              />
              {label.length > 0 ? (
                <InspectorFieldClear
                  label={translate('highlighter.templateTags.name')}
                  target={nameRef}
                />
              ) : null}
            </div>
            {editingTag && editingTag.origin !== 'system' && options.length > 0 ? (
              <div className="mt-3 border-t border-[var(--sniptale-color-border-soft)] pt-3">
                <label className={settingsMetaLabelClassName}>
                  {translate('highlighter.templateTags.mergeTarget')}
                </label>
                <div className="mt-1 flex items-center gap-1">
                  <ProductSelect
                    aria-label={translate('highlighter.templateTags.mergeTarget')}
                    className="min-w-0 flex-1"
                    onChange={setMergeTarget}
                    options={options}
                    value={mergeTarget}
                  />
                  <ProductActionButton
                    compact
                    disabled={!mergeTarget}
                    onClick={merge}
                    tone="secondary"
                  >
                    {translate('highlighter.templateTags.merge')}
                  </ProductActionButton>
                </div>
              </div>
            ) : null}
          </ProductModalBody>
          <ProductModalFooter compact>
            <ProductActionButton compact onClick={requestClose} tone="secondary">
              {translate('common.actions.cancel')}
            </ProductActionButton>
            <ProductActionButton compact disabled={!label.trim()} type="submit">
              {translate(
                editingTag ? 'highlighter.templateTags.rename' : 'highlighter.templateTags.add'
              )}
            </ProductActionButton>
          </ProductModalFooter>
        </form>
      )}
    </SettingsEditorDialog>
  );
}

export function AnnotationTemplateTagEditor(props: {
  controller: Controller;
  editor: AnnotationTemplateTagEditorState;
  onClose(): void;
}) {
  if (!props.editor) return null;
  const sessionKey = props.editor.mode === 'edit' ? props.editor.tag.id : 'create';
  return (
    <AnnotationTemplateTagEditorDialog
      key={sessionKey}
      controller={props.controller}
      editor={props.editor}
      onClose={props.onClose}
    />
  );
}
