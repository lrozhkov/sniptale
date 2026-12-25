import { ScenarioInspectorActionButton } from './inspector-actions';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { LayoutTemplate, Save } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { InspectorFieldClear } from '../../ui/compact-inspector-controls/text-field';
import { GUIDE_LIMITS, type GuideStep } from '@sniptale/runtime-contracts/scenario/types/guide';
import { classifyGuideStepContent } from '../../features/scenario/project/public';
import type { GuideTemplateApplication } from '../../composition/persistence/scenario/store/public';
import type { Translate } from '../../platform/i18n';
import { SelectField } from '../../ui/compact-inspector-controls';
import { GuideInspectorGroup } from './inspector';
import { useGuideTemplateCatalog } from './template-catalog';

/** Save and application choices belong to the selected step, outside its exported content. */
export function GuideTemplateControls({
  step,
  disabled,
  onSave,
  onApply,
  t,
}: {
  step: GuideStep;
  disabled: boolean;
  onSave: (name: string) => Promise<boolean>;
  onApply: (templateId: string, mode: GuideTemplateApplication) => Promise<boolean>;
  t: Translate;
}) {
  const catalog = useGuideTemplateCatalog();
  const [selected, setSelected] = useState('');
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(step.title);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<'saved' | 'failed' | null>(null);
  const active = useRef(true);
  const lock = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (saving) input.current?.focus();
    else trigger.current?.focus();
  }, [saving]);
  const entries = catalog.entries.filter((entry) => entry.availability === 'available');
  const selection = entries.some((entry) => entry.id === selected) ? selected : '';
  const busy = disabled || pending;
  const cancelSave = () => {
    setSaving(false);
  };
  const run = async (operation: () => Promise<boolean>, save = false) => {
    if (busy || lock.current) return;
    lock.current = true;
    setPending(true);
    setFeedback(null);
    try {
      const ok = await operation();
      if (!active.current) return;
      setFeedback(ok ? (save ? 'saved' : null) : 'failed');
      if (ok && save) {
        cancelSave();
        void catalog.reload();
      }
    } catch {
      if (active.current) setFeedback('failed');
    } finally {
      lock.current = false;
      if (active.current) setPending(false);
    }
  };
  const content = classifyGuideStepContent(step);
  return (
    <GuideInspectorGroup
      id="stepTemplates"
      icon={LayoutTemplate}
      title={t('scenario.editor.stepTemplates')}
    >
      <div className="guide-template-controls">
        <GuideTemplatePicker
          entries={entries}
          selection={selection}
          status={catalog.status}
          busy={busy}
          content={content}
          onSelect={(next) => {
            setSelected(next);
            setFeedback(null);
          }}
          onRetry={() => void catalog.reload()}
          onApply={(mode) => void run(() => onApply(selection, mode))}
          t={t}
        />
        <ScenarioInspectorActionButton
          type="button"
          hidden={saving}
          aria-expanded={saving}
          disabled={busy}
          onClick={(event) => {
            trigger.current = event.currentTarget;
            setSaving(true);
            setFeedback(null);
          }}
        >
          <Save size={14} aria-hidden="true" />
          {t('scenario.editor.templateSave')}
        </ScenarioInspectorActionButton>
        {saving && (
          <GuideTemplateSaveForm
            input={input}
            name={name}
            busy={busy}
            onNameChange={setName}
            onCancel={cancelSave}
            onSave={() => void run(() => onSave(name.trim()), true)}
            t={t}
          />
        )}
        {feedback && (
          <p role={feedback === 'failed' ? 'alert' : 'status'}>
            {t(
              feedback === 'saved'
                ? 'scenario.editor.templateSaved'
                : 'scenario.editor.templateFailed'
            )}
          </p>
        )}
      </div>
    </GuideInspectorGroup>
  );
}

/** Native save-form presentation preserves the owning transaction and its draft. */
function GuideTemplateSaveForm({
  input,
  name,
  busy,
  onNameChange,
  onCancel,
  onSave,
  t,
}: {
  input: RefObject<HTMLInputElement | null>;
  name: string;
  busy: boolean;
  onNameChange(name: string): void;
  onCancel(): void;
  onSave(): void;
  t: Translate;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) onSave();
      }}
      onKeyDown={(event) => {
        if (
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.key !== 'Escape' ||
          busy
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <div className="sniptale-text-value">
        <ProductInput
          ref={input}
          aria-label={t('scenario.editor.templateName')}
          value={name}
          maxLength={GUIDE_LIMITS.maxLabelLength}
          disabled={busy}
          onChange={(event) => onNameChange(event.target.value)}
        />
        {name && !busy ? (
          <InspectorFieldClear label={t('scenario.editor.templateName')} target={input} />
        ) : null}
      </div>
      <div className="guide-template-save-actions">
        <ProductActionButton tone="primary" compact type="submit" disabled={busy || !name.trim()}>
          {t('scenario.editor.templateSave')}
        </ProductActionButton>
        <ProductActionButton
          tone="secondary"
          compact
          type="button"
          disabled={busy}
          onClick={onCancel}
        >
          {t('common.actions.cancel')}
        </ProductActionButton>
      </div>
    </form>
  );
}

/** Catalog selection and explicit content policy share one compact presentation. */
function GuideTemplatePicker({
  entries,
  selection,
  status,
  busy,
  content,
  onSelect,
  onRetry,
  onApply,
  t,
}: {
  entries: readonly { id: string; name: string }[];
  selection: string;
  status: 'loading' | 'ready' | 'failed';
  busy: boolean;
  content: ReturnType<typeof classifyGuideStepContent>;
  onSelect: (id: string) => void;
  onRetry: () => void;
  onApply: (mode: GuideTemplateApplication) => void;
  t: Translate;
}) {
  return (
    <>
      {status === 'loading' && <p role="status">{t('scenario.editor.templateLoading')}</p>}
      {status === 'failed' && (
        <div role="alert">
          <p>{t('scenario.editor.templateLoadFailed')}</p>
          <ScenarioInspectorActionButton
            type="button"
            disabled={busy}
            onClick={() => void onRetry()}
          >
            {t('scenario.editor.guideRetry')}
          </ScenarioInspectorActionButton>
        </div>
      )}
      {entries.length > 0 && (
        <>
          <SelectField
            label={t('scenario.editor.stepTemplates')}
            value={selection}
            disabled={busy}
            options={[
              { value: '', label: t('scenario.editor.templateChoose') },
              ...entries.map((entry) => ({ value: entry.id, label: entry.name })),
            ]}
            onChange={onSelect}
          />
          {selection && (
            <>
              <ScenarioInspectorActionButton
                type="button"
                disabled={busy}
                onClick={() =>
                  onApply(
                    content === 'empty' ? 'replace' : content === 'image' ? 'capture' : 'appearance'
                  )
                }
              >
                {t(
                  content === 'authored'
                    ? 'scenario.editor.templateAppearanceOnly'
                    : content === 'image'
                      ? 'scenario.editor.templateKeepImage'
                      : 'scenario.editor.guideApplyAppearance'
                )}
              </ScenarioInspectorActionButton>
              {content !== 'empty' && (
                <ScenarioInspectorActionButton
                  type="button"
                  disabled={busy}
                  onClick={() => onApply('replace')}
                >
                  {t('scenario.editor.templateReplaceContent')}
                </ScenarioInspectorActionButton>
              )}
              <p className="guide-inspector-hint">{t('scenario.editor.templateApplyHelp')}</p>
            </>
          )}
        </>
      )}
      {status === 'ready' && entries.length === 0 && (
        <p className="guide-inspector-hint">{t('scenario.editor.templateEmpty')}</p>
      )}
    </>
  );
}
