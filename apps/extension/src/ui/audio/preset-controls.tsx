import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Download, Pencil, Save, Trash2, Upload, X } from 'lucide-react';
import { EditorIconButton } from '@sniptale/ui/editor-chrome';
import type { AudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import { FileActionRow, SelectField, TextField } from '../compact-inspector-controls';
import { translate } from '../../platform/i18n';

/** Controlled catalogue presentation. The resource owner supplies all file and storage operations. */
export function AudioPresetControls(props: {
  items: readonly {
    id: string;
    label: string;
    enabled: boolean;
    unavailable: boolean;
    isUser: boolean;
    isDefault: boolean;
  }[];
  selectedId: string;
  modified: boolean;
  busy: boolean;
  canWrite: boolean;
  error: 'load' | 'write' | null;
  disabled?: boolean;
  filesOnly?: boolean;
  hasValue: boolean;
  select(id: string): AudioProcessing | null;
  onApply(value: AudioProcessing): void;
  renderSelect?(controls: {
    options: { value: string; label: string; disabled: boolean }[];
    value: string;
    disabled: boolean;
    choose(id: string): void;
  }): ReactNode;
  save(name: string): Promise<boolean>;
  rename(id: string, name: string): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  importFile(file: File): Promise<boolean>;
  exportCurrent(): void;
  reload(): Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const editingRoot = useRef<HTMLDivElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const restoreFocusPending = useRef(false);
  const [editing, setEditing] = useState<
    { kind: 'save' } | { kind: 'rename'; commit(name: string): Promise<boolean> } | null
  >(null);
  const [name, setName] = useState('');
  const selected = props.items.find((item) => item.id === props.selectedId);
  const disabled = props.disabled || props.busy;
  const showUserActions = Boolean(selected?.isUser);
  const showSecondaryActions = !props.filesOnly && (props.hasValue || showUserActions);

  useLayoutEffect(() => {
    if (editing || !restoreFocusPending.current) return;
    restoreFocusPending.current = false;
    const target = opener.current;
    opener.current = null;
    if (target && target.isConnected && !target.disabled) {
      target.focus({ preventScroll: true });
    }
  }, [editing]);

  const closeEditing = (restore: boolean) => {
    restoreFocusPending.current = restore;
    if (!restore) opener.current = null;
    setEditing(null);
  };

  const finish = async () => {
    const intent = editing;
    if (!intent) return;
    const ok = await (intent.kind === 'rename' ? intent.commit(name) : props.save(name));
    if (!ok) return;
    const shouldRestore =
      document.activeElement !== null &&
      (editingRoot.current?.contains(document.activeElement) ?? false);
    restoreFocusPending.current = shouldRestore;
    if (!shouldRestore) opener.current = null;
    setEditing((current) => (current === intent ? null : current));
  };

  const options = props.items.map((item) => ({
    value: item.id,
    label: item.label,
    disabled: !item.enabled || item.unavailable,
  }));
  const choose = (id: string) => {
    const value = props.select(id);
    if (value) props.onApply(value);
  };
  const importAction = {
    title: translate('audioProcessing.presets.import'),
    disabled: disabled || !props.canWrite,
    onClick: () => input.current?.click(),
  };

  return (
    <div className="min-w-0 space-y-1" data-ui="audio.preset-controls">
      <div
        role="group"
        aria-label={translate('audioProcessing.presets.title')}
        className="flex min-w-0 items-center gap-1"
      >
        {!props.filesOnly && (
          <div className="min-w-0 flex-1">
            {props.renderSelect ? (
              props.renderSelect({ options, value: props.selectedId, disabled, choose })
            ) : (
              <SelectField
                label={translate('audioProcessing.presets.title')}
                value={props.selectedId}
                placeholder={translate('audioProcessing.presets.custom')}
                disabled={disabled}
                options={options}
                onChange={choose}
              />
            )}
          </div>
        )}
        {props.filesOnly ? (
          <FileActionRow
            aria-label={importAction.title}
            className="min-w-0 flex-1"
            icon={<Upload size={15} className="shrink-0" aria-hidden />}
            disabled={importAction.disabled}
            onClick={importAction.onClick}
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">{importAction.title}</span>
          </FileActionRow>
        ) : (
          <EditorIconButton {...importAction}>
            <Upload size={15} aria-hidden />
          </EditorIconButton>
        )}
        {props.filesOnly && props.hasValue && (
          <FileActionRow
            className="!w-8 shrink-0 !px-0"
            title={translate('audioProcessing.presets.export')}
            aria-label={translate('audioProcessing.presets.export')}
            disabled={disabled}
            onClick={props.exportCurrent}
          >
            <Download size={15} aria-hidden />
          </FileActionRow>
        )}
      </div>
      {props.modified && !props.filesOnly ? (
        <p role="status" className="text-xs text-[var(--sniptale-color-text-muted)]">
          {translate('audioProcessing.presets.modified')}
        </p>
      ) : null}
      {showSecondaryActions ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {props.hasValue ? (
            <EditorIconButton
              ref={saveButton}
              title={translate('audioProcessing.presets.save')}
              disabled={disabled || !props.canWrite}
              onClick={() => {
                opener.current = saveButton.current;
                setName('');
                setEditing({ kind: 'save' });
              }}
            >
              <Save size={15} aria-hidden />
            </EditorIconButton>
          ) : null}
          {showUserActions ? (
            <EditorIconButton
              ref={renameButton}
              title={translate('audioProcessing.presets.rename')}
              disabled={disabled || !props.canWrite}
              onClick={() => {
                opener.current = renameButton.current;
                setName(selected?.label ?? '');
                if (selected) {
                  const id = selected.id;
                  setEditing({ kind: 'rename', commit: (name) => props.rename(id, name) });
                }
              }}
            >
              <Pencil size={15} aria-hidden />
            </EditorIconButton>
          ) : null}
          {showUserActions ? (
            <EditorIconButton
              title={translate('audioProcessing.presets.remove')}
              disabled={disabled || Boolean(selected?.isDefault) || !props.canWrite}
              danger
              onClick={() => {
                if (selected) void props.remove(selected.id);
              }}
            >
              <Trash2 size={15} aria-hidden />
            </EditorIconButton>
          ) : null}
          {props.hasValue ? (
            <EditorIconButton
              title={translate('audioProcessing.presets.export')}
              disabled={disabled}
              onClick={props.exportCurrent}
            >
              <Download size={15} aria-hidden />
            </EditorIconButton>
          ) : null}
        </div>
      ) : null}
      <input
        ref={input}
        className="sr-only"
        tabIndex={-1}
        type="file"
        accept=".json,application/json"
        aria-label={translate('audioProcessing.presets.importFile')}
        disabled={importAction.disabled}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void props.importFile(file);
        }}
      />
      {editing ? (
        <div ref={editingRoot} className="min-w-0 space-y-1">
          <TextField
            label={translate('audioProcessing.presets.name')}
            value={name}
            maxLength={120}
            disabled={disabled}
            onChange={(event) => setName(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                closeEditing(true);
              }
            }}
          />
          <div className="flex items-center justify-end gap-1">
            <EditorIconButton
              title={translate('audioProcessing.presets.cancel')}
              disabled={disabled}
              onClick={() => closeEditing(true)}
            >
              <X size={15} aria-hidden />
            </EditorIconButton>
            <EditorIconButton
              title={translate('audioProcessing.presets.confirm')}
              disabled={disabled || !name.trim()}
              onClick={() => void finish()}
            >
              <Check size={15} aria-hidden />
            </EditorIconButton>
          </div>
        </div>
      ) : null}
      {props.error ? (
        <div role="alert" className="space-y-1 text-xs text-[var(--sniptale-color-danger)]">
          <p>
            {translate(
              props.error === 'load'
                ? 'audioProcessing.presets.loadFailed'
                : 'audioProcessing.presets.writeFailed'
            )}
          </p>
          {props.error === 'load' ? (
            <button type="button" onClick={() => void props.reload()}>
              {translate('audioProcessing.presets.retry')}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
