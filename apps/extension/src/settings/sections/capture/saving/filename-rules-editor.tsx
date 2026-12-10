import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  DEFAULT_FILENAME_TEMPLATE,
  FILENAME_CATEGORIES,
  FILENAME_TOKENS,
  isValidFilenameTemplate,
  resolveFilename,
  type FilenameRules,
} from '../../../../features/file-naming/rules';
import { translate } from '../../../../platform/i18n';
import { SettingsEditorDialog, settingsNeutralBadgeClassName } from '../../../section-surface';
import {
  FilenameTemplateInput,
  type FilenameTemplateInputHandle,
  type FilenameTemplateSelection,
} from './filename-template-input';
import { replaceTemplateRange } from './filename-template-segments';

export type FilenameRuleKey = keyof FilenameRules;
type FilenameCategory = (typeof FILENAME_CATEGORIES)[number];

const FILENAME_PREVIEW_CONTEXT = {
  timestamp: Date.UTC(2026, 8, 26, 12, 30, 45, 123),
  timezoneOffset: 0,
  operationId: 'example',
} as const;

const FILENAME_CATEGORY_EXTENSIONS: Record<FilenameCategory, string> = {
  images: 'png',
  recordings: 'mp4',
  documents: 'html',
  archives: 'zip',
  resources: 'sniptale-settings.json',
};

export function resolveDefaultRulePreview(rules: FilenameRules | null | undefined) {
  const defaultOnly = rules === null ? null : { template: rules?.template ?? '' };
  return resolveFilename(
    defaultOnly,
    {
      category: 'images',
      type: 'images',
      extension: FILENAME_CATEGORY_EXTENSIONS.images,
      index: 1,
    },
    FILENAME_PREVIEW_CONTEXT
  );
}

export function resolveCategoryRulePreview(
  rules: FilenameRules | null | undefined,
  category: FilenameCategory
) {
  return resolveFilename(
    rules,
    {
      category,
      type: category,
      extension: FILENAME_CATEGORY_EXTENSIONS[category],
      index: 1,
    },
    FILENAME_PREVIEW_CONTEXT
  );
}

function areFilenameRulesEqual(a: FilenameRules, b: FilenameRules): boolean {
  if (a.template !== b.template) return false;
  return FILENAME_CATEGORIES.every((category) => (a[category] ?? '') === (b[category] ?? ''));
}

function isStandardFilenameRules(rules: FilenameRules): boolean {
  if (rules.template !== '') return false;
  return FILENAME_CATEGORIES.every((category) => (rules[category] ?? '') === '');
}

type DraftStatus = 'saved' | 'unsaved' | 'saving' | 'failed';

interface FilenameRulesEditorDialogProps {
  initialField?: FilenameRuleKey;
  isLoading: boolean;
  onClose: () => void;
  onSave: (rules: FilenameRules) => Promise<void>;
  savedRules: FilenameRules | null | undefined;
}

/** Centered dialog editor for default and per-category filename templates. */
export function FilenameRulesEditorDialog(props: FilenameRulesEditorDialogProps) {
  const isCorruptedSaved = props.savedRules === null;
  const baseline: FilenameRules = props.savedRules ? { ...props.savedRules } : { template: '' };

  const [draft, setDraft] = useState<FilenameRules>(() => ({ ...baseline }));
  const [touched, setTouched] = useState(false);
  const [status, setStatus] = useState<DraftStatus>('saved');
  const [activeField, setActiveField] = useState<FilenameRuleKey>(props.initialField ?? 'template');

  const writingRef = useRef(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const inputsRef = useRef<Partial<Record<FilenameRuleKey, FilenameTemplateInputHandle | null>>>(
    {}
  );
  const selectionsRef = useRef<Partial<Record<FilenameRuleKey, FilenameTemplateSelection>>>({});
  const pendingSelectionRef = useRef<{ field: FilenameRuleKey; caret: number } | null>(null);

  const hasChanges = isCorruptedSaved ? touched : !areFilenameRulesEqual(draft, baseline);
  const effectiveStatus: DraftStatus =
    status === 'saving' || status === 'failed' ? status : hasChanges ? 'unsaved' : 'saved';
  const isDirty = hasChanges || status === 'failed';
  const valid =
    isValidFilenameTemplate(draft.template) &&
    FILENAME_CATEGORIES.every((category) => isValidFilenameTemplate(draft[category] ?? ''));
  const disabled = props.isLoading || status === 'saving';
  const previewRules = isCorruptedSaved && !touched ? null : draft;

  useEffect(() => {
    const target = inputsRef.current[props.initialField ?? 'template'];
    target?.focus({ preventScroll: true });
  }, [props.initialField]);

  useEffect(() => {
    const pending = pendingSelectionRef.current;
    if (!pending) return;
    pendingSelectionRef.current = null;
    const input = inputsRef.current[pending.field];
    if (!input) return;
    input.focus();
    input.setSelection(pending.caret, pending.caret);
  }, [draft]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const syncSelection = (field: FilenameRuleKey, selection: FilenameTemplateSelection) => {
    selectionsRef.current[field] = selection;
  };

  const updateField = (field: FilenameRuleKey, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setTouched(true);
    setStatus('unsaved');
  };

  const resetSingleRule = (field: FilenameRuleKey) => {
    setDraft((current) => {
      if (field === 'template') {
        return { ...current, template: '' };
      }
      const next: FilenameRules = { ...current };
      delete next[field];
      return next;
    });
    selectionsRef.current[field] = { start: 0, end: 0 };
    setTouched(true);
    setStatus('unsaved');
  };

  const resetAll = () => {
    setDraft({ template: '' });
    selectionsRef.current = {};
    setTouched(true);
    setStatus('unsaved');
  };

  const insertToken = (field: FilenameRuleKey, token: (typeof FILENAME_TOKENS)[number]) => {
    const input = inputsRef.current[field];
    const value = draft[field] ?? '';
    const liveSelection = input?.getSelection();
    const tracked = selectionsRef.current[field];
    const start = liveSelection?.start ?? tracked?.start ?? value.length;
    const end = liveSelection?.end ?? tracked?.end ?? start;
    const insertion = `{${token}}`;
    const next = replaceTemplateRange(value, start, end, insertion, 200);
    selectionsRef.current[field] = { start: next.caret, end: next.caret };
    pendingSelectionRef.current = { field, caret: next.caret };
    updateField(field, next.value);
  };

  const save = async () => {
    if (!valid || disabled || !isDirty || writingRef.current) return;
    writingRef.current = true;
    setStatus('saving');
    try {
      await props.onSave(draft);
      setStatus('saved');
      props.onClose();
    } catch {
      setStatus('failed');
    } finally {
      writingRef.current = false;
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!valid) {
      const allFields: FilenameRuleKey[] = ['template', ...FILENAME_CATEGORIES];
      const firstInvalid = allFields.find((key) => !isValidFilenameTemplate(draft[key] ?? ''));
      if (firstInvalid) {
        inputsRef.current[firstInvalid]?.focus();
      }
      return;
    }
    void save();
  };

  const activeOverrideCount = FILENAME_CATEGORIES.filter((category) =>
    Boolean(draft[category]?.trim())
  ).length;
  const overridesHeading =
    activeOverrideCount > 0
      ? `${translate('settings.filenameRules.overrides')} (${activeOverrideCount})`
      : translate('settings.filenameRules.overrides');
  const statusToneClassName =
    effectiveStatus === 'failed'
      ? 'text-[var(--sniptale-color-danger)]'
      : effectiveStatus === 'unsaved'
        ? 'text-[var(--sniptale-color-warning)]'
        : 'text-[var(--sniptale-color-text-secondary)]';
  const resetAllDisabled =
    disabled || (isStandardFilenameRules(draft) && !(isCorruptedSaved && !touched));

  const activeFieldLabel = translate(`settings.filenameRules.${activeField}`);
  const insertTargetLabel = translate('settings.filenameRules.insertTarget').replace(
    '{field}',
    activeFieldLabel
  );

  const renderTokenBar = () => (
    <div
      className={[
        'flex shrink-0 flex-wrap items-center gap-1.5 px-4 py-2',
        'border-b border-solid border-[var(--sniptale-color-border-soft)]',
      ].join(' ')}
      role="group"
      aria-label={insertTargetLabel}
      data-ui="settings.filename-rules.tokens"
      data-target-field={activeField}
    >
      <span className="mr-1 text-xs text-[var(--sniptale-color-text-secondary)]">
        {insertTargetLabel}:
      </span>
      {FILENAME_TOKENS.map((token) => (
        <ProductActionButton
          key={token}
          type="button"
          compact
          tone="secondary"
          disabled={disabled}
          title={`{${token}}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => insertToken(activeField, token)}
        >
          {translate(`settings.filenameRules.${token}`)}
        </ProductActionButton>
      ))}
    </div>
  );

  const renderRuleRow = (key: FilenameRuleKey) => {
    const isTemplate = key === 'template';
    const rawValue = draft[key] ?? '';
    const hasCustomValue = Boolean(rawValue.trim());
    const hasAnyInput = rawValue.length > 0;
    const invalid = !isValidFilenameTemplate(rawValue);
    const preview = isTemplate
      ? resolveDefaultRulePreview(previewRules)
      : resolveCategoryRulePreview(previewRules, key);
    const labelText = translate(`settings.filenameRules.${key}`);
    const labelId = `filename-${key}-label`;
    const sourceBadge = isTemplate
      ? hasCustomValue
        ? translate('settings.filenameRules.custom')
        : translate('settings.filenameRules.standard')
      : hasCustomValue
        ? translate('settings.filenameRules.custom')
        : translate('settings.filenameRules.inherited');
    const isActive = activeField === key;

    return (
      <div
        key={key}
        data-ui="settings.filename-rules.editor-row"
        data-field={key}
        data-active={isActive ? 'true' : undefined}
        className={[
          'space-y-1.5 border-b border-solid border-[var(--sniptale-color-border-soft)]',
          'py-2.5 pl-2.5 first:pt-0 last:border-b-0 last:pb-0 border-l-2',
          isActive ? 'border-l-[var(--sniptale-color-border-strong)]' : 'border-l-transparent',
        ].join(' ')}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              id={labelId}
              className="select-none text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-primary)]"
            >
              {labelText}
            </span>
            <span className={`${settingsNeutralBadgeClassName} !px-1.5 !py-0 text-[11px]`}>
              {sourceBadge}
            </span>
          </div>
          {hasAnyInput ? (
            <ProductActionButton
              type="button"
              compact
              tone="secondary"
              disabled={disabled}
              data-ui="settings.filename-rules.reset-rule"
              data-field={key}
              aria-label={`${translate('settings.filenameRules.resetRule')}: ${labelText}`}
              onClick={() => resetSingleRule(key)}
            >
              {translate('settings.filenameRules.resetRule')}
            </ProductActionButton>
          ) : null}
        </div>

        <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-start">
          <div className="min-w-0 space-y-1">
            <div
              className={[
                'sniptale-text-value rounded-[4px] border border-solid',
                'bg-[var(--sniptale-color-field)] transition-colors',
                invalid
                  ? 'border-[var(--sniptale-color-danger)]'
                  : 'border-[var(--sniptale-color-field-border)]',
                disabled ? '' : 'hover:bg-[var(--sniptale-color-field-hover)]',
                hasAnyInput && !disabled ? 'pr-7' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              data-framed
            >
              <FilenameTemplateInput
                ref={(handle) => {
                  inputsRef.current[key] = handle;
                }}
                id={`filename-${key}`}
                ariaLabelledBy={labelId}
                value={rawValue}
                disabled={disabled}
                maxLength={200}
                placeholder={
                  isTemplate
                    ? DEFAULT_FILENAME_TEMPLATE
                    : translate('settings.filenameRules.inherit')
                }
                ariaInvalid={invalid}
                ariaDescribedBy={invalid ? `filename-${key}-error` : undefined}
                onFocus={() => setActiveField(key)}
                onSelectionChange={(selection) => syncSelection(key, selection)}
                onChange={(nextValue) => updateField(key, nextValue)}
                onSubmitRequest={() => formRef.current?.requestSubmit()}
              />
              {hasAnyInput && !disabled ? (
                <button
                  type="button"
                  className="sniptale-field-clear"
                  aria-label={translate('shared.ui.clearField').replace('{field}', labelText)}
                  title={translate('shared.ui.clearField').replace('{field}', labelText)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    updateField(key, '');
                    pendingSelectionRef.current = { field: key, caret: 0 };
                    inputsRef.current[key]?.focus();
                  }}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {invalid ? (
              <p
                id={`filename-${key}-error`}
                role="alert"
                className="select-text text-xs leading-4 text-[var(--sniptale-color-danger)]"
              >
                {translate('settings.filenameRules.invalid')}
              </p>
            ) : null}
          </div>

          <div className="min-w-0 space-y-0.5 sm:pt-1.5">
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs leading-4">
              <span className="select-none text-[var(--sniptale-color-text-secondary)]">
                {translate('settings.filenameRules.result')}:
              </span>
              <output
                htmlFor={`filename-${key}`}
                className="min-w-0 break-all font-mono select-text text-[var(--sniptale-color-text-primary)]"
              >
                {preview.filename}
              </output>
            </div>
            {preview.fallback ? (
              <p className="text-xs leading-4 text-[var(--sniptale-color-warning)]">
                {translate('settings.filenameRules.fallback')}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    );
  };

  return (
    <SettingsEditorDialog
      isOpen
      onClose={props.onClose}
      closeDisabled={status === 'saving'}
      hasUnsavedChanges={isDirty}
      width="640px"
      maxWidth="calc(100vw - 24px)"
      title={translate('settings.filenameRules.heading')}
    >
      {({ requestClose }) => (
        <form ref={formRef} onSubmit={handleSubmit} className="contents">
          {renderTokenBar()}
          <ProductModalBody compact className="space-y-4">
            {isCorruptedSaved && !touched ? (
              <p
                role="alert"
                className="select-text text-xs leading-4 text-[var(--sniptale-color-warning)]"
              >
                {translate('settings.filenameRules.corrupted')}
              </p>
            ) : null}

            <div>{renderRuleRow('template')}</div>

            <div className="space-y-1">
              <h3 className="text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-secondary)]">
                {overridesHeading}
              </h3>
              <div>{FILENAME_CATEGORIES.map(renderRuleRow)}</div>
            </div>

            <p className="text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
              {translate('settings.filenameRules.help')}
            </p>
          </ProductModalBody>

          <ProductModalFooter compact className="flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ProductActionButton
                type="button"
                compact
                tone="secondary"
                disabled={resetAllDisabled}
                onClick={resetAll}
              >
                {translate('settings.filenameRules.reset')}
              </ProductActionButton>
              <p role="status" className={`text-xs ${statusToneClassName}`}>
                {translate(`settings.filenameRules.${effectiveStatus}`)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <ProductActionButton
                type="button"
                compact
                tone="secondary"
                disabled={status === 'saving'}
                onClick={requestClose}
              >
                {translate('settings.filenameRules.cancel')}
              </ProductActionButton>
              <ProductActionButton
                type="submit"
                compact
                tone="primary"
                disabled={disabled || !valid || !isDirty}
              >
                {translate('settings.filenameRules.save')}
              </ProductActionButton>
            </div>
          </ProductModalFooter>
        </form>
      )}
    </SettingsEditorDialog>
  );
}
