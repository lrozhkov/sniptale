import { useId, useLayoutEffect, useRef, type RefObject } from 'react';
import { translate } from '../../platform/i18n';
import { TextField } from '../../ui/compact-inspector-controls';
import { ReviewInspectorDetailDrawer } from './preset-drawer';
import { countLabel, label, toolTitle } from './tool-template-labels';
import { TemplateFields } from './tool-template-fields';
import { TemplateLibrary, TemplateNotice } from './tool-template-library';
import { useTemplateAudio } from './tool-template-audio';
import type { TemplateController } from './use-tool-templates';

function NameField({ owner, hintId }: { owner: TemplateController; hintId: string }) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    input.current?.focus();
  }, []);
  const { draft, busy } = owner;
  if (!draft) return null;
  return (
    <TextField
      ref={input}
      label={translate('gallery.videoReview.annotationTextTemplateName')}
      aria-required="true"
      aria-describedby={hintId}
      value={draft.name}
      maxLength={draft.tool === 'audio' ? 120 : 80}
      disabled={busy}
      onChange={(event) => owner.patch({ name: event.currentTarget.value })}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== 'Escape' && event.key !== 'Enter'))
          return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') owner.cancel();
        else event.currentTarget.form?.requestSubmit();
      }}
    />
  );
}

function Listen({ owner }: { owner: TemplateController }) {
  const { footerStart, render, notice, stop } = useTemplateAudio(owner);
  useLayoutEffect(() => {
    stop();
  }, [owner.plan, stop]);
  const option = owner.draft?.option;
  if (!option) return null;
  return (
    <div className="review-template-listen">
      {footerStart}
      {render({
        ...option,
        value: option.id || 'copy',
        label: option.name,
        categories: [],
        disabled: !owner.snapshot,
      })}
      {notice && <span role="alert">{notice}</span>}
    </div>
  );
}

export function ToolTemplatePanel({
  owner,
  trigger,
}: {
  owner: TemplateController;
  trigger: RefObject<HTMLButtonElement | null>;
}) {
  const formId = useId();
  const hintId = useId();
  const { draft, catalog, busy, error, snapshot, plan } = owner;
  if (!draft) return null;
  if (draft.mode === 'library') return <TemplateLibrary owner={owner} trigger={trigger} />;
  const { mode, previous } = draft;
  const deleting = mode === 'delete';
  const deleteBlocked = deleting && previous?.id === catalog.defaultAudioId;
  const editing = mode === 'save' || mode === 'update';
  const writing = editing || deleting;
  const available =
    !busy &&
    (writing
      ? catalog.status !== 'loading' &&
        error !== 'conflict' &&
        !deleteBlocked &&
        (deleting || (!!snapshot && !!draft.name.trim()))
      : !!snapshot && !owner.blocked && error !== 'font' && plan.changes > 0);
  const title =
    mode === 'save'
      ? translate('gallery.videoReview.annotationTextTemplateSave')
      : mode === 'update'
        ? translate('gallery.videoReview.annotationTextTemplateUpdate')
        : deleting
          ? translate('gallery.videoReview.annotationTextTemplateDelete')
          : mode === 'others'
            ? label('others')
            : mode === 'paste'
              ? label('paste')
              : toolTitle(draft.tool);
  const submit = deleting
    ? translate('gallery.videoReview.annotationTextTemplateDelete')
    : editing
      ? translate(
          mode === 'save'
            ? 'gallery.videoReview.annotationTextTemplateConfirm'
            : 'gallery.videoReview.annotationTextTemplateConfirmUpdate'
        )
      : mode === 'others' || !owner.resolved.single
        ? countLabel('applyCount', plan.changes)
        : translate('gallery.videoReview.presetDrawerApply');
  return (
    <ReviewInspectorDetailDrawer
      title={title}
      parentTitle=""
      dataUi="gallery.videoReview.templatePanel"
      restoreOnRemoval
      backLabel={mode === 'update' || deleting ? undefined : label('back')}
      backDisabled={busy}
      restoreFocus={() => trigger.current}
      onBack={owner.cancel}
      onRelease={owner.dismiss}
      footer={
        <>
          <button type="button" disabled={busy} onClick={owner.cancel}>
            {translate('common.actions.cancel')}
          </button>
          <button
            type="submit"
            form={formId}
            disabled={!available}
            className="review-preset-footer-apply"
          >
            {submit}
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="review-template-form"
        aria-label={title}
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          if (!available) return;
          if (writing) void owner.save();
          else owner.apply();
        }}
      >
        {editing && (
          <>
            <NameField owner={owner} hintId={hintId} />
            <p id={hintId}>{label('available')}</p>
          </>
        )}
        {deleting && previous && (
          <p>{label('deleteConfirm').replace('{name}', () => previous.name)}</p>
        )}
        {deleteBlocked && <p role="alert">{translate('settings.editor.defaultCannotDelete')}</p>}
        {!writing && draft.option && (
          <p>{label('from').replace('{name}', () => draft.option!.name)}</p>
        )}
        {!deleting && <TemplateFields owner={owner} editing={editing} />}
        {!writing && draft.tool === 'audio' && <Listen owner={owner} />}
        <TemplateNotice owner={owner} />
        {error === 'conflict' && (
          <div className="review-template-scope">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                await catalog.reload();
                owner.open('library');
              }}
            >
              {translate('gallery.videoReview.annotationTextTemplateReload')}
            </button>
            {editing && (
              <button
                type="button"
                disabled={busy || !snapshot || !draft.name.trim()}
                onClick={() => void owner.save(true)}
              >
                {label('saveAnother')}
              </button>
            )}
          </div>
        )}
      </form>
    </ReviewInspectorDetailDrawer>
  );
}
