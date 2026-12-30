import { AlertTriangle, Check, ChevronRight, RotateCcw } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  formatNumber,
  translate,
  type AppLocale,
  type TranslationDictionary,
} from '../../../../../platform/i18n';
import {
  PALETTE_FAMILIES,
  PALETTE_FIELDS,
  contrastDecision,
  normalizePaletteHex,
  paletteIssues,
  resolvePalette,
  suggestPaletteColor,
  type PaletteColors,
  type PaletteFamily,
  type PaletteField,
  type PaletteIssue,
  type PaletteMode,
  type PaletteOverrides,
} from '../../../../../contracts/settings/palette-colors';
import { CompactColorSelector } from '../../../../../ui/color-selector';
import { InspectorDisclosureView } from '../../../../../ui/compact-inspector-controls/disclosure';
import { paletteStyle, standardPaletteScope } from '../../../../../ui/theme';
import { SettingsControlRow, useSettingsNavigationLock } from '../../../../section-surface';
import { SettingsEditorDialog } from '../../../../section-surface/editor-dialog';
import {
  settingsErrorClassName,
  settingsMetaLabelClassName,
} from '../../../../section-surface/classes';
import { usePaletteEditor } from '../controller';

type Editor = ReturnType<typeof usePaletteEditor>;
type Dialog = NonNullable<Editor['dialog']>;
type Draft = NonNullable<Dialog['draft']>;
type CopyKey = keyof TranslationDictionary['settings']['appearance']['palette'];
type Copy = (key: CopyKey) => string;

function Miniature({ colors }: { colors: PaletteColors }) {
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-6 w-11 shrink-0 rounded border p-1"
      style={{ backgroundColor: colors.canvas, borderColor: colors.border }}
    >
      <span
        className="flex flex-1 items-end gap-1 rounded-sm p-0.5"
        style={{ backgroundColor: colors.panel }}
      >
        <span className="flex flex-1 flex-col gap-0.5">
          <span className="h-0.5 rounded" style={{ backgroundColor: colors.text }} />
          <span className="h-0.5 w-2/3 rounded" style={{ backgroundColor: colors.secondary }} />
        </span>
        <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: colors.accent }} />
      </span>
    </span>
  );
}

function PaletteSample(props: { mode: PaletteMode; colors: PaletteColors; copy: Copy }) {
  const { mode, colors, copy } = props;
  return (
    <div
      data-ui="settings.palette.preview"
      data-theme={mode}
      data-sniptale-portal-scope=""
      style={{ ...paletteStyle(mode, colors), colorScheme: mode }}
      className="rounded-lg bg-[var(--sniptale-color-surface-canvas)] p-3 text-[var(--sniptale-color-text-primary)]"
    >
      <div
        inert
        className="grid gap-3 rounded-md bg-[var(--sniptale-color-surface-panel)] p-3 text-[13px]"
      >
        <p className="font-semibold">{copy('recording')}</p>
        <ProductInput
          readOnly
          aria-label={copy('title')}
          value={copy('title')}
          className="outline-2 outline-offset-1 outline-[var(--sniptale-color-field-focus)]"
        />
        <div className="flex items-center justify-between rounded bg-[var(--sniptale-color-field-selected)] p-2">
          {copy('microphone')}
          <Check size={16} aria-hidden />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1 text-xs text-[var(--sniptale-color-text-warning)]">
            <AlertTriangle className="shrink-0" size={14} aria-hidden />
            {copy('lowSpace')}
          </span>
          <ProductActionButton compact>{copy('record')}</ProductActionButton>
        </div>
      </div>
    </div>
  );
}

function Families(props: {
  draft: Draft;
  overrides: Partial<Record<PaletteFamily, PaletteOverrides>>;
  disabled: boolean;
  onSelect: (family: PaletteFamily) => void;
  copy: Copy;
}) {
  const { draft, copy, onSelect } = props;
  return (
    <div
      role="radiogroup"
      aria-label={copy('families')}
      className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,132px),1fr))] gap-2"
    >
      {PALETTE_FAMILIES.map((family, index) => {
        const selected = draft.family === family;
        const colors = resolvePalette(
          draft.mode,
          family,
          selected ? draft.overrides : props.overrides[family]
        );
        return (
          <button
            key={family}
            type="button"
            role="radio"
            data-ui="settings.palette.family"
            data-family={family}
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={props.disabled}
            className={[
              'flex flex-col gap-1 rounded-md border p-2 text-[13px] font-medium',
              'focus-visible:outline-2 focus-visible:outline-offset-1',
              'focus-visible:outline-[var(--sniptale-color-focus-ring)]',
              'hover:bg-[var(--sniptale-color-surface-hover)]',
              selected
                ? 'border-[var(--sniptale-color-accent)] bg-[var(--sniptale-color-field-selected)]'
                : 'border-[var(--sniptale-color-border-soft)]',
            ].join(' ')}
            onClick={() => onSelect(family)}
            onKeyDown={(event) => {
              const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
              const next = event.key === 'ArrowRight' || event.key === 'ArrowDown';
              if (!back && !next) return;
              event.preventDefault();
              const count = PALETTE_FAMILIES.length;
              const target = (index + (back ? -1 : 1) + count) % count;
              const option = PALETTE_FAMILIES[target];
              if (!option) return;
              event.currentTarget.parentElement?.querySelectorAll('button')[target]?.focus();
              onSelect(option);
            }}
          >
            <span className="flex w-full items-center justify-between">
              <Miniature colors={colors} />
              {selected ? <Check aria-hidden size={16} /> : null}
            </span>
            {copy(family)}
          </button>
        );
      })}
    </div>
  );
}

function ContrastMessage({
  issue,
  locale,
  copy,
}: {
  issue: PaletteIssue;
  locale: AppLocale;
  copy: Copy;
}) {
  const warning = contrastDecision(issue) === 'warning';
  const number = (value: number) => formatNumber(value, { maximumFractionDigits: 2 }, locale);
  const shown = number(issue.ratio);
  const roundedUp = [3, issue.minimum].find(
    (limit) => issue.ratio < limit && shown === number(limit)
  );
  return (
    <p
      role={warning ? 'status' : 'alert'}
      className={warning ? 'text-[var(--sniptale-color-text-warning)]' : settingsErrorClassName}
    >
      {copy(issue.reversed ? 'direction' : warning ? 'reduced' : 'contrast')}{' '}
      {copy(issue.foreground)} / {copy(issue.background)} · {roundedUp ? copy('below') + ' ' : ''}
      {shown}∶1 ({copy(warning ? 'recommended' : 'minimum')} {number(issue.minimum)}∶1)
    </p>
  );
}

function ContrastIssue(props: {
  issue: PaletteIssue;
  draft: Draft;
  field: PaletteField;
  locale: AppLocale;
  copy: Copy;
  onChange: (field: PaletteField, value: string) => void;
}) {
  const { draft, issue, copy } = props;
  const [offer, setOffer] = useState<{ field: PaletteField; value: string } | null>();
  const suggest = () => {
    const fields = new Set([
      props.field,
      ...PALETTE_FIELDS.filter((field) => draft.overrides[field]),
    ]);
    for (const field of fields) {
      const value = suggestPaletteColor(draft.mode, draft.family, draft.overrides, field);
      if (value) {
        setOffer({ field, value });
        return;
      }
    }
    setOffer(null);
  };
  return (
    <div className="grid gap-2 text-[13px]" data-ui="settings.palette.contrast">
      <ContrastMessage issue={issue} locale={props.locale} copy={copy} />
      {offer === null ? (
        <p>{copy('noShade')}</p>
      ) : offer ? (
        <ProductActionButton
          compact
          tone="secondary"
          data-ui="settings.palette.confirm-shade"
          disabled={!!draft.input}
          onClick={() => props.onChange(offer.field, offer.value)}
        >
          {copy('useShade')} · {copy(offer.field)} {offer.value}
        </ProductActionButton>
      ) : (
        <ProductActionButton
          compact
          tone="secondary"
          data-ui="settings.palette.suggest"
          disabled={!!draft.input}
          onClick={suggest}
        >
          {copy('suggest')}
        </ProductActionButton>
      )}
    </div>
  );
}

function ColorFields(props: {
  editor: Editor;
  draft: Draft;
  colors: PaletteColors;
  saved: PaletteOverrides;
  copy: Copy;
  onChange: (field: PaletteField, value?: string) => void;
  onPreview: (preview: PaletteOverrides | null) => void;
}) {
  const { editor, draft, copy } = props;
  const [expanded, setExpanded] = useState(
    () => !!draft.input && PALETTE_FIELDS.slice(4).includes(draft.input.field)
  );
  const row = (field: PaletteField) => {
    const value = draft.overrides[field];
    const changed = props.saved[field] !== value;
    const label = copy(field);
    const reset = copy('resetField') + ' · ' + label;
    const input = draft.input?.field === field ? draft.input : null;
    const disabled = editor.pending || (!!draft.input && !input);
    return (
      <div
        key={field}
        data-ui="settings.palette.field"
        data-field={field}
        role="group"
        aria-label={label}
        className="grid grid-cols-[minmax(0,1fr)_minmax(130px,155px)_32px] items-center gap-1 py-1"
      >
        <div className="min-w-0">
          <div className="text-[13px] font-medium">{label}</div>
          <div className="text-xs text-[var(--sniptale-color-text-secondary)]">
            {copy(changed ? 'changed' : value ? 'savedColor' : 'inherited')}
          </div>
        </div>
        <CompactColorSelector
          localOnly
          disabled={disabled}
          initialLocalInput={input?.value}
          value={props.colors[field]}
          title={label}
          label={label}
          onLocalInputChange={(text) =>
            editor.update({ input: text === null ? null : { field, value: text } })
          }
          onChange={(color) => props.onChange(field, color)}
          onPreviewChange={(color) => {
            const hex = normalizePaletteHex(color);
            if (hex) props.onPreview({ [field]: hex });
          }}
          onPreviewReset={() => {
            props.onPreview(null);
            editor.update({ input: null });
          }}
        />
        <ProductActionButton
          compact
          tone="secondary"
          data-ui="settings.palette.reset-field"
          title={reset}
          aria-label={reset}
          disabled={disabled || !!input || !value}
          onClick={() => props.onChange(field)}
        >
          <RotateCcw aria-hidden size={14} />
        </ProductActionButton>
      </div>
    );
  };
  const additional = PALETTE_FIELDS.slice(4);
  return (
    <div>
      {PALETTE_FIELDS.slice(0, 4).map(row)}
      <InspectorDisclosureView
        dataUi="settings.palette.additional"
        variant="structural"
        label={copy('more')}
        open={expanded || (!!draft.input && additional.includes(draft.input.field))}
        atomicToggle
        onOpenChange={setExpanded}
        bodyClassName="pt-1"
      >
        {additional.map(row)}
      </InspectorDisclosureView>
      <ProductActionButton
        compact
        tone="secondary"
        className="mt-2"
        data-ui="settings.palette.reset-family"
        disabled={editor.pending || !!draft.input || !Object.keys(draft.overrides).length}
        onClick={() => editor.update({ overrides: {} })}
      >
        {copy('resetFamily')}
      </ProductActionButton>
    </div>
  );
}

function ReviewDraft(props: { dialog: Dialog; editor: Editor; copy: Copy; locale: AppLocale }) {
  const { dialog, editor, copy } = props;
  const { saved, draft, notice, mode } = dialog;
  if (!saved || !draft) {
    return (
      <div className="space-y-3">
        {notice ? (
          <p role="alert" className={settingsErrorClassName}>
            {copy(notice)}
          </p>
        ) : null}
        {notice && notice !== 'removed' && notice !== 'invalid' ? (
          <ProductActionButton
            tone="secondary"
            compact
            disabled={editor.pending}
            onClick={editor.retry}
          >
            {translate('common.actions.retry', props.locale)}
          </ProductActionButton>
        ) : null}
      </div>
    );
  }
  const profile = saved.palettes[mode];
  const colors = resolvePalette(mode, profile.selected, profile.overrides[profile.selected]);
  return (
    <div
      className="space-y-3"
      data-ui={notice === 'conflict' ? 'settings.palette.conflict' : undefined}
    >
      {notice ? <p role="alert">{copy(notice)}</p> : null}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))] gap-3">
        <div>
          <p className={settingsMetaLabelClassName}>
            {copy('savedColor')} · {copy(profile.selected)}
          </p>
          <PaletteSample mode={mode} colors={colors} copy={copy} />
        </div>
        <div>
          <p className={settingsMetaLabelClassName}>
            {copy('draft')} · {copy(draft.family)}
          </p>
          <PaletteSample
            mode={mode}
            colors={resolvePalette(mode, draft.family, draft.overrides)}
            copy={copy}
          />
        </div>
      </div>
      <ProductActionButton
        compact
        data-ui="settings.palette.review"
        disabled={editor.pending}
        onClick={editor.review}
      >
        {copy(notice === 'conflict' ? 'review' : 'continue')}
      </ProductActionButton>
    </div>
  );
}

function PaletteDialog(props: { editor: Editor; dialog: Dialog; copy: Copy; locale: AppLocale }) {
  const { dialog, editor, copy } = props;
  const { mode, draft, saved } = dialog;
  const { snapshot, pending } = editor;
  const [last, setLast] = useState<PaletteField>('accent');
  const [probe, setProbe] = useState<PaletteOverrides | null>(null);
  const [confirm, setConfirm] = useState<PaletteFamily | 'reset' | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const stay = useRef<HTMLButtonElement>(null);
  const { setLocked } = useSettingsNavigationLock();
  useLayoutEffect(() => {
    setLocked(true);
    return () => setLocked(false);
  }, [setLocked]);
  useLayoutEffect(() => {
    if (confirm) stay.current?.focus();
    else {
      anchor.current?.focus({ preventScroll: true });
      anchor.current = null;
    }
  }, [confirm]);

  const ask = (target: PaletteFamily | 'reset') => {
    const active = document.activeElement;
    anchor.current = active instanceof HTMLElement ? active : null;
    setConfirm(target);
  };
  const change = (field: PaletteField, color?: string) => {
    if (!draft) return;
    const overrides = { ...draft.overrides };
    const value = normalizePaletteHex(color);
    if (color !== undefined && !value) return;
    // A derived color inherits the current inputs, including other edits to this family.
    delete overrides[field];
    const lastLegacyEdit = overrides.legacy && !PALETTE_FIELDS.some((key) => overrides[key]);
    if (lastLegacyEdit && !value) delete overrides.legacy;
    if (
      value &&
      (lastLegacyEdit || value !== resolvePalette(mode, draft.family, overrides)[field])
    ) {
      overrides[field] = value;
    }
    setLast(field);
    setProbe(null);
    editor.update({ overrides, input: null });
  };
  const choose = (family: PaletteFamily) => {
    if (!saved || family === draft?.family) return;
    setConfirm(null);
    setProbe(null);
    setLast('accent');
    editor.update({ family, overrides: saved.palettes[mode].overrides[family] ?? {}, input: null });
  };
  const profile = saved?.palettes[mode];
  const colors = draft && resolvePalette(mode, draft.family, draft.overrides);
  const issue = colors && paletteIssues(mode, colors)[0];
  const warning = issue && contrastDecision(issue) === 'warning';
  const editable = draft && saved && colors && profile && !dialog.checking;
  const cannotApply =
    pending || !!draft?.input || (!!issue && !warning) || !!probe || !editor.dirty;
  const current = snapshot.palettes[snapshot.theme].selected;
  const save = () => {
    const next = confirm && confirm !== 'reset' ? confirm : undefined;
    setConfirm(null);
    setProbe(null);
    void editor.accept(confirm === 'reset' ? 'reset' : warning ? 'accept-warning' : 'apply', next);
  };

  return (
    <SettingsEditorDialog
      width="720px"
      title={copy(mode)}
      hasUnsavedChanges={editor.dirty}
      onClose={editor.close}
      closeDisabled={pending}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && confirm && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          setConfirm(null);
        }
      }}
    >
      {({ requestClose }) => (
        <>
          <ProductModalBody compact>
            <div
              className="space-y-3"
              data-ui="settings.palette.editor"
              data-mode={mode}
              aria-busy={pending}
            >
              <p className={settingsMetaLabelClassName}>
                {copy('active')} · {copy(snapshot.theme)} · {copy(current)}
              </p>
              {pending ? <p role="status">{copy('pending')}</p> : null}
              {editable ? (
                <>
                  {dialog.notice ? (
                    <p role="alert" className={settingsErrorClassName}>
                      {copy(dialog.notice)}
                    </p>
                  ) : null}
                  {confirm ? (
                    <div className="grid gap-3" data-ui="settings.palette.confirm">
                      <p role="alert">
                        {copy(confirm === 'reset' ? 'confirmReset' : 'switchFamily')}
                      </p>
                      {confirm !== 'reset' && issue ? (
                        <ContrastMessage issue={issue} locale={props.locale} copy={copy} />
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        <ProductActionButton
                          ref={stay}
                          compact
                          tone="secondary"
                          onClick={() => setConfirm(null)}
                        >
                          {copy('continue')}
                        </ProductActionButton>
                        {confirm !== 'reset' ? (
                          <ProductActionButton
                            compact
                            tone="secondary"
                            onClick={() => choose(confirm)}
                          >
                            {copy('discard')}
                          </ProductActionButton>
                        ) : null}
                        <ProductActionButton
                          compact
                          tone={confirm === 'reset' ? 'danger' : 'primary'}
                          data-ui={
                            confirm === 'reset'
                              ? 'settings.palette.confirm-reset'
                              : 'settings.palette.save-family'
                          }
                          disabled={confirm !== 'reset' && cannotApply}
                          onClick={save}
                        >
                          {copy(
                            confirm === 'reset' ? 'resetAll' : warning ? 'saveAnyway' : 'apply'
                          )}
                        </ProductActionButton>
                      </div>
                    </div>
                  ) : null}
                  <div className="space-y-3" inert={!!confirm || pending}>
                    <Families
                      draft={draft}
                      overrides={profile.overrides}
                      disabled={pending || !!draft.input}
                      onSelect={(family) => {
                        if (family === draft.family) return;
                        if (editor.colorsChanged) ask(family);
                        else choose(family);
                      }}
                      copy={copy}
                    />
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))] items-start gap-4">
                      <div className="grid gap-2">
                        <div className={settingsMetaLabelClassName}>
                          {copy('preview')} · {copy(draft.family)}
                        </div>
                        <PaletteSample
                          mode={mode}
                          colors={
                            probe
                              ? resolvePalette(mode, draft.family, { ...draft.overrides, ...probe })
                              : colors
                          }
                          copy={copy}
                        />
                        {issue ? (
                          <ContrastIssue
                            key={JSON.stringify([draft.mode, draft.family, draft.overrides])}
                            issue={issue}
                            draft={draft}
                            field={last}
                            locale={props.locale}
                            copy={copy}
                            onChange={change}
                          />
                        ) : null}
                      </div>
                      <ColorFields
                        key={draft.family}
                        editor={editor}
                        draft={draft}
                        colors={colors}
                        saved={profile.overrides[draft.family] ?? {}}
                        copy={copy}
                        onChange={change}
                        onPreview={setProbe}
                      />
                    </div>
                  </div>
                </>
              ) : (
                <ReviewDraft dialog={dialog} editor={editor} copy={copy} locale={props.locale} />
              )}
            </div>
          </ProductModalBody>
          <ProductModalFooter compact className="flex-wrap">
            {editable && !confirm ? (
              <ProductActionButton
                compact
                tone="secondary"
                className="mr-auto"
                data-ui="settings.palette.reset-all"
                disabled={pending || !!draft.input}
                onClick={() => ask('reset')}
              >
                {copy('resetAll')}
              </ProductActionButton>
            ) : null}
            <ProductActionButton
              compact
              data-ui="settings.palette.cancel"
              tone="secondary"
              disabled={pending}
              onClick={confirm ? () => setConfirm(null) : requestClose}
            >
              {translate('common.actions.cancel', props.locale)}
            </ProductActionButton>
            {editable && !confirm ? (
              <ProductActionButton
                compact
                data-ui="settings.palette.apply"
                disabled={cannotApply}
                onClick={save}
              >
                {copy(warning ? 'saveAnyway' : 'apply')}
              </ProductActionButton>
            ) : null}
          </ProductModalFooter>
        </>
      )}
    </SettingsEditorDialog>
  );
}

function PaletteResult({
  editor,
  copy,
  locale,
}: {
  editor: Editor;
  copy: Copy;
  locale: AppLocale;
}) {
  const [confirm, setConfirm] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const { restore, savedNotice, pending } = editor;
  const asking = !!restore && confirm && editor.undoWarning;
  useLayoutEffect(() => {
    if (asking) cancel.current?.focus();
  }, [asking]);
  function dismiss() {
    setConfirm(false);
    undo.current?.focus();
  }
  if (!restore && !savedNotice) return null;
  return (
    <div
      {...standardPaletteScope(editor.snapshot.theme)}
      className="flex flex-wrap items-center gap-2 rounded-md p-2 text-[13px]"
      onKeyDown={(event) => {
        if (asking && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        }
      }}
    >
      {savedNotice ? (
        <p role="status" data-ui="settings.palette.saved">
          {copy(savedNotice)}
        </p>
      ) : null}
      {restore ? (
        <ProductActionButton
          compact
          ref={undo}
          disabled={pending}
          data-ui="settings.palette.undo"
          tone="secondary"
          onClick={() => {
            if (editor.undoWarning) setConfirm(true);
            else void editor.undo();
          }}
        >
          <RotateCcw aria-hidden size={14} />
          {copy('undo')}
        </ProductActionButton>
      ) : null}
      {asking ? (
        <>
          <p role="alert" className="basis-full">
            {copy('undoWarning')}
          </p>
          <ProductActionButton ref={cancel} compact tone="secondary" onClick={dismiss}>
            {translate('common.actions.cancel', locale)}
          </ProductActionButton>
          <ProductActionButton
            compact
            data-ui="settings.palette.confirm-undo"
            disabled={pending}
            onClick={() => {
              setConfirm(false);
              void editor.undo(true);
            }}
          >
            {copy('confirmUndo')}
          </ProductActionButton>
        </>
      ) : null}
    </div>
  );
}

/** Only an explicit edit starts a versioned session. Ordinary renders show the public snapshot. */
export function PaletteEditor({
  locale,
  children,
}: {
  locale: AppLocale;
  children: (controls: ReactNode) => ReactNode;
}) {
  const editor = usePaletteEditor();
  const { snapshot, dialog } = editor;
  const copy: Copy = (key) => translate(`settings.appearance.palette.${key}` as const, locale);
  const modes = ['light', 'dark'] as const;
  const preference = snapshot.preference ?? 'system';
  const previous = useRef<PaletteMode | undefined>(undefined);
  const activeOpener = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!dialog && previous.current && preference !== 'system' && previous.current !== preference) {
      activeOpener.current?.focus({ preventScroll: true });
    }
    previous.current = dialog?.mode;
  }, [dialog, preference]);
  const controls = (
    <>
      {modes.map((mode) => {
        if (preference !== 'system' && preference !== mode && dialog?.mode !== mode) return null;
        const family = snapshot.palettes[mode].selected;
        const active = snapshot.theme === mode;
        return (
          <SettingsControlRow key={mode} label={copy(mode)}>
            <ProductActionButton
              tone="secondary"
              compact
              className="w-full gap-2 aria-disabled:opacity-50"
              ref={active ? activeOpener : null}
              data-ui="settings.palette.open"
              aria-disabled={editor.starting}
              data-mode={mode}
              data-family={family}
              aria-haspopup="dialog"
              aria-label={[copy(mode), copy(family), active && copy('active')]
                .filter(Boolean)
                .join(' · ')}
              onClick={() => {
                if (!editor.starting && !dialog && !editor.pending) void editor.open(mode);
              }}
            >
              <Miniature colors={snapshot.colors[mode]} />
              {copy(family)}
              {active ? <Check size={14} aria-hidden /> : null}
              <ChevronRight size={14} aria-hidden />
            </ProductActionButton>
          </SettingsControlRow>
        );
      })}
      {!dialog ? <PaletteResult editor={editor} copy={copy} locale={locale} /> : null}
    </>
  );
  // Keep the dialog outside the SettingsGroup disclosure so its fields get their own surface.
  return (
    <>
      {children(controls)}
      {dialog ? (
        <div {...standardPaletteScope(snapshot.theme)} className="contents">
          <PaletteDialog dialog={dialog} editor={editor} copy={copy} locale={locale} />
        </div>
      ) : null}
    </>
  );
}
