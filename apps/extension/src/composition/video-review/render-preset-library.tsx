import { Bookmark, Check, Copy, RefreshCw, Save, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { translate } from '../../platform/i18n';
import { SelectField, TextField } from '../../ui/compact-inspector-controls';
import { createBrowserExportPresetStorage } from '../persistence/annotation-text-templates/storage';
import { ReviewButton, reviewIconButtonClassName, reviewSelectFieldClassName } from './controls';
import { parseSavedRenderPreset, type SavedRenderPreset } from './export-contract';
import { ReviewInspectorDetailDrawer } from './preset-drawer';

type Actions = {
  capture(): SavedRenderPreset | null;
  apply(preset: SavedRenderPreset): void;
};
const openStorage = () => createBrowserExportPresetStorage(parseSavedRenderPreset);
type Storage = ReturnType<typeof openStorage>;
type Catalog = Awaited<ReturnType<Storage['load']>>;
type RecordEntry = Catalog['records'][number];
type Edit =
  | { kind: 'delete'; record: RecordEntry }
  | {
      kind: 'create';
      id: string;
      name: string;
      template: SavedRenderPreset;
      afterDeletion: string | null;
    };

const label = (
  key:
    | 'library'
    | 'saveCurrent'
    | 'name'
    | 'duplicate'
    | 'makeCopy'
    | 'savedChoice'
    | 'choose'
    | 'remove'
    | 'removePrompt'
    | 'removed'
    | 'changed'
    | 'empty'
    | 'full'
) => translate(`gallery.videoReview.renderProfile.${key}`);

/** Load only while the library is open. An old read cannot supersede a later storage notification. */
function useCatalog() {
  const [storage] = useState(openStorage);
  const [catalog, setCatalog] = useState<Catalog | null>();
  const serial = useRef(0);
  const invalidate = useCallback(() => ++serial.current, []);
  const refresh = useCallback(async () => {
    const current = invalidate();
    const value = await storage.load().catch(() => null);
    if (current === serial.current) {
      setCatalog(value);
      return value;
    }
    return null;
  }, [invalidate, storage]);
  useEffect(() => {
    const stop = storage.subscribe(() => void refresh());
    void refresh();
    return () => {
      invalidate();
      stop();
    };
  }, [invalidate, refresh, storage]);
  return { catalog, refresh, submit: storage.submit };
}

function PresetDrawer({
  actions,
  busy,
  dismiss,
  trigger,
}: {
  actions: Actions;
  busy: boolean;
  dismiss(): void;
  trigger: string;
}) {
  const { catalog, refresh, submit } = useCatalog();
  const [selected, select] = useState<string>();
  const [edit, setEdit] = useState<Edit>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const writing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const message = useId();
  const locked = pending || busy;
  const records = catalog?.records ?? [];
  const active = records.find((item) => item.revision === selected);
  const saving = edit?.kind === 'create';
  const duplicate =
    saving && records.some((item) => item.id !== edit.id && item.name === edit.name.trim());
  const full = records.length >= 100;
  const start = (value?: Edit) => {
    setNotice('');
    setError('');
    setEdit(value);
  };
  const create = (item?: RecordEntry) => {
    const template = item ? item.template : actions.capture();
    if (!template || !catalog) {
      setError(translate('common.errors.saveFailed'));
      return;
    }
    start({
      kind: 'create',
      id: crypto.randomUUID(),
      template,
      name: item?.name ?? '',
      afterDeletion: catalog.deletionRevision,
    });
  };
  const confirm = async () => {
    if (writing.current || locked || !catalog) return;
    if (!edit) {
      if (!active) return;
      actions.apply(active.template);
      dismiss();
      return;
    }
    if (saving && (!edit.name.trim() || duplicate)) return;
    writing.current = true;
    let created: string | undefined;
    setPending(true);
    setError('');
    try {
      // Retain both the create identity and the deletion fence if the acknowledgement is lost.
      const result = await submit(
        edit.kind === 'create'
          ? { ...edit, type: 'create' }
          : { type: 'delete', id: edit.record.id, previous: edit.record.revision }
      );
      if (result === 'saved') {
        if (edit.kind === 'create') created = edit.id;
        select(undefined);
        setEdit(undefined);
        setNotice(edit.kind === 'create' ? translate('common.states.saved') : label('removed'));
      } else if (result === 'conflict') {
        setError(label('changed'));
      } else setError(translate('common.errors.saveFailed'));
    } catch {
      setError(translate('common.errors.saveFailed'));
    } finally {
      const latest = await refresh();
      if (created) select(latest?.records.find((item) => item.id === created)?.revision);
      setPending(false);
      writing.current = false;
    }
  };
  useLayoutEffect(() => {
    if (!saving) return;
    input.current?.focus();
    input.current?.select();
  }, [saving]);
  const back = () => {
    if (!writing.current) {
      if (edit) start();
      else dismiss();
    }
  };
  const disabled =
    !catalog || locked || (saving ? !edit.name.trim() || duplicate : !edit && !active);
  const submitLabel = saving
    ? translate('common.actions.save')
    : edit
      ? translate('common.actions.delete')
      : translate('gallery.videoReview.presetDrawerApply');
  return (
    <ReviewInspectorDetailDrawer
      title={label('library')}
      dataUi="gallery.videoReview.renderPresetLibrary"
      parentTitle={translate('gallery.videoReview.exportSection')}
      restoreOnRemoval
      backDisabled={pending}
      restoreFocus={() => document.getElementById(trigger)}
      onBack={back}
      onRelease={dismiss}
      footer={
        <>
          <ReviewButton
            label={translate('common.actions.cancel')}
            leadingIcon={X}
            disabled={pending}
            onClick={back}
          />
          <ReviewButton
            label={pending ? translate('common.states.saving') : submitLabel}
            leadingIcon={saving ? Save : edit ? Trash2 : Check}
            disabled={disabled}
            className="review-preset-footer-apply"
            onClick={() => void confirm()}
          />
        </>
      }
    >
      <div
        className="sniptale-inspector-fields sniptale-parameter-stack min-w-0"
        aria-busy={pending}
      >
        {catalog === undefined && <p role="status">{translate('common.states.loading')}</p>}
        {catalog === null && (
          <>
            <p role="alert">{translate('common.errors.loadFailed')}</p>
            <ReviewButton
              label={translate('common.actions.retry')}
              leadingIcon={RefreshCw}
              disabled={pending}
              onClick={() => void refresh()}
            />
          </>
        )}
        {saving ? (
          <TextField
            ref={input}
            label={label('name')}
            value={edit.name}
            maxLength={80}
            disabled={locked}
            invalid={duplicate}
            aria-describedby={duplicate || error ? message : undefined}
            onChange={(event) => start({ ...edit, name: event.currentTarget.value })}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.key !== 'Enter') return;
              event.preventDefault();
              event.stopPropagation();
              void confirm();
            }}
          />
        ) : edit ? (
          <p className="break-words">
            {label('removePrompt').replace('{name}', () => edit.record.name)}
          </p>
        ) : catalog ? (
          <>
            <ReviewButton
              label={label('saveCurrent')}
              leadingIcon={Save}
              disabled={locked || full}
              onClick={() => create()}
            />
            {full && <p role="status">{label('full')}</p>}
            {records.length ? (
              <>
                <SelectField
                  className={reviewSelectFieldClassName}
                  label={label('savedChoice')}
                  value={active?.revision ?? ''}
                  placeholder={label('choose')}
                  disabled={locked}
                  options={records.map((item) => ({ value: item.revision, label: item.name }))}
                  onChange={(id) => {
                    select(id);
                    setNotice('');
                  }}
                />
                {active && (
                  <>
                    <p className="break-words">
                      {active.name} ·{' '}
                      {translate(`gallery.videoReview.renderProfile.${active.template.preset}`)}
                    </p>
                    <div className="flex flex-wrap gap-1">
                      <ReviewButton
                        label={label('makeCopy')}
                        leadingIcon={Copy}
                        disabled={locked || full}
                        onClick={() => create(active)}
                      />
                      <ReviewButton
                        label={label('remove')}
                        leadingIcon={Trash2}
                        disabled={locked}
                        onClick={() => start({ kind: 'delete', record: active })}
                      />
                    </div>
                  </>
                )}
              </>
            ) : (
              <p>{label('empty')}</p>
            )}
          </>
        ) : null}
        {duplicate || error ? (
          <p role="alert" id={message}>
            {duplicate ? label('duplicate') : error}
          </p>
        ) : notice ? (
          <p role="status">{notice}</p>
        ) : null}
      </div>
    </ReviewInspectorDetailDrawer>
  );
}

/** Applying a preset copies its settings into the session without publishing or editing the project. */
export function RenderPresetLibrary({ actions, busy }: { actions: Actions; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const trigger = useId();
  return (
    <>
      <ReviewButton
        className={reviewIconButtonClassName}
        label={label('library')}
        id={trigger}
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen(true)}
      >
        <Bookmark size={16} aria-hidden />
      </ReviewButton>
      {open && (
        <PresetDrawer
          actions={actions}
          busy={busy}
          dismiss={() => setOpen(false)}
          trigger={trigger}
        />
      )}
    </>
  );
}
