import { InspectorFieldClear } from '../../../../../ui/compact-inspector-controls/text-field';
import { useRef, useState, type FormEvent } from 'react';
import type { AnnotationTemplateTag } from '@sniptale/runtime-contracts/highlighter/annotation-template-tags';
import { ProductInput, ProductSelect } from '@sniptale/ui/product-form-controls';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { translate } from '../../../../../platform/i18n';
import { SettingsEditorDialog, settingsMetaLabelClassName } from '../../../../section-surface';
import { settingsErrorClassName } from '../../../../section-surface/classes';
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
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const pending = useRef(false);
  const trimmedLabel = label.trim();
  const isRenameUnchanged = editingTag !== null && trimmedLabel === initialLabel.trim();
  const canReset = editingTag?.origin === 'system' && editingTag.customized === true;
  const hasUnsavedChanges = label !== initialLabel || mergeTarget !== '';
  const options = props.controller.state.tags
    .filter((tag) => tag.id !== editingTag?.id && editingTag?.origin !== 'system')
    .map((tag) => ({ label: getAnnotationTemplateTagDisplayName(tag), value: tag.id }));
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!trimmedLabel || isRenameUnchanged || pending.current) return;
    pending.current = true;
    setSaving(true);
    setSaveFailed(false);
    try {
      const saved = editingTag
        ? await props.controller.actions.rename(editingTag.id, trimmedLabel)
        : await props.controller.actions.create(trimmedLabel);
      if (saved) props.onClose();
      else setSaveFailed(true);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  const merge = async () => {
    if (!editingTag || !mergeTarget || pending.current) return;
    pending.current = true;
    setSaving(true);
    setSaveFailed(false);
    try {
      const merged = await props.controller.actions.merge(editingTag.id, mergeTarget);
      if (merged) props.onClose();
      else setSaveFailed(true);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  const reset = async () => {
    if (!editingTag || !canReset || pending.current) return;
    pending.current = true;
    setSaving(true);
    setSaveFailed(false);
    try {
      const resetOk = await props.controller.actions.reset(editingTag.id);
      if (resetOk) props.onClose();
      else setSaveFailed(true);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };

  return (
    <SettingsEditorDialog
      isOpen
      onClose={props.onClose}
      closeDisabled={saving}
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
            <div className="space-y-4">
              {saveFailed ? (
                <div role="alert" className={settingsErrorClassName}>
                  {translate('highlighter.templateTags.saveError')}
                </div>
              ) : null}
              <div>
                <label
                  className={`mb-1 block ${settingsMetaLabelClassName}`}
                  htmlFor="annotation-template-tag-name"
                >
                  {translate('highlighter.templateTags.name')}
                </label>
                <div className="sniptale-text-value" data-framed="">
                  <ProductInput
                    ref={nameRef}
                    autoFocus
                    disabled={saving}
                    id="annotation-template-tag-name"
                    maxLength={32}
                    onChange={(event) => {
                      setLabel(event.currentTarget.value);
                      setSaveFailed(false);
                    }}
                    value={label}
                  />
                  {!saving && label.length > 0 ? (
                    <InspectorFieldClear
                      label={translate('highlighter.templateTags.name')}
                      target={nameRef}
                    />
                  ) : null}
                </div>
              </div>
              {editingTag && editingTag.origin !== 'system' && options.length > 0 ? (
                <div>
                  <label className={`mb-1 block ${settingsMetaLabelClassName}`}>
                    {translate('highlighter.templateTags.mergeTarget')}
                  </label>
                  <div className="flex items-center gap-2">
                    <ProductSelect
                      aria-label={translate('highlighter.templateTags.mergeTarget')}
                      containerClassName="min-w-0 flex-1"
                      disabled={saving}
                      onChange={(nextTarget) => {
                        setMergeTarget(nextTarget);
                        setSaveFailed(false);
                      }}
                      options={options}
                      placeholder={translate('highlighter.templateTags.mergeTarget')}
                      value={mergeTarget}
                    />
                    <ProductActionButton
                      compact
                      className="shrink-0"
                      disabled={saving || !mergeTarget}
                      onClick={merge}
                      tone="secondary"
                      type="button"
                    >
                      {translate('highlighter.templateTags.merge')}
                    </ProductActionButton>
                  </div>
                </div>
              ) : null}
            </div>
          </ProductModalBody>
          <ProductModalFooter compact>
            {canReset ? (
              <ProductActionButton
                compact
                className="mr-auto"
                disabled={saving}
                onClick={reset}
                tone="secondary"
                type="button"
              >
                {translate('highlighter.templateTags.reset')}
              </ProductActionButton>
            ) : null}
            <ProductActionButton
              compact
              disabled={saving}
              onClick={requestClose}
              tone="secondary"
              type="button"
            >
              {translate('common.actions.cancel')}
            </ProductActionButton>
            <ProductActionButton
              compact
              disabled={saving || !trimmedLabel || isRenameUnchanged}
              tone="primary"
              type="submit"
            >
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
