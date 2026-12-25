import { useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  DEFAULT_FILENAME_TEMPLATE,
  FILENAME_CATEGORIES,
  type FilenameRules,
} from '../../../../features/file-naming/rules';
import { translate, useAppLocale } from '../../../../platform/i18n';
import { useSettingsStore } from '../../../runtime/store/useSettingsStore';
import {
  SettingsGroup,
  settingsCompactWorkbenchClassName,
  settingsNeutralBadgeClassName,
} from '../../../section-surface';
import {
  FilenameRulesEditorDialog,
  resolveCategoryRulePreview,
  resolveDefaultRulePreview,
  type FilenameRuleKey,
} from './filename-rules-editor';

/** Read-only summary of active filename rules with right-edge drawer editing. */
export function FilenameRulesSettings() {
  useAppLocale();
  const { settings, updateSettings, isLoading } = useSettingsStore();
  const [editingField, setEditingField] = useState<FilenameRuleKey | null>(null);

  const savedRules = settings.filenameRules;
  const isCorrupted = savedRules === null;
  const effectiveRules: FilenameRules = savedRules ?? { template: '' };
  const defaultPreview = resolveDefaultRulePreview(savedRules);
  const hasCustomDefault = Boolean(effectiveRules.template.trim());
  const customOverrideCount = FILENAME_CATEGORIES.filter((category) =>
    Boolean((effectiveRules[category] ?? '').trim())
  ).length;

  const handleSave = async (nextRules: FilenameRules) => {
    await updateSettings({ filenameRules: nextRules });
  };

  return (
    <div className={settingsCompactWorkbenchClassName}>
      <SettingsGroup
        title={translate('settings.filenameRules.heading')}
        description={
          isCorrupted ? (
            <span role="alert" className="text-[var(--sniptale-color-warning)]">
              {translate('settings.filenameRules.corrupted')}
            </span>
          ) : undefined
        }
        actions={
          <ProductActionButton
            type="button"
            compact
            tone="secondary"
            disabled={isLoading}
            onClick={() => setEditingField('template')}
          >
            {translate('settings.filenameRules.edit')}
          </ProductActionButton>
        }
      >
        <div className="w-full space-y-2.5 px-2" data-ui="settings.filename-rules.summary">
          <div
            data-ui="settings.filename-rules.default-summary"
            className="grid grid-cols-1 items-baseline gap-x-4 gap-y-1 sm:grid-cols-[minmax(160px,184px)_minmax(0,1fr)]"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-primary)]">
                {translate('settings.filenameRules.template')}
              </span>
              <span className={`${settingsNeutralBadgeClassName} !px-1.5 !py-0 text-[11px]`}>
                {hasCustomDefault
                  ? translate('settings.filenameRules.custom')
                  : translate('settings.filenameRules.standard')}
              </span>
            </div>
            <div className="min-w-0 space-y-0.5">
              <p className="break-all font-mono text-[12px] leading-4 text-[var(--sniptale-color-text-secondary)]">
                {hasCustomDefault ? effectiveRules.template : DEFAULT_FILENAME_TEMPLATE}
              </p>
              <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[12px] leading-4">
                <span className="text-[var(--sniptale-color-text-secondary)]">
                  {translate('settings.filenameRules.result')}:
                </span>
                <output className="break-all font-mono select-text text-[var(--sniptale-color-text-primary)]">
                  {defaultPreview.filename}
                </output>
              </div>
              {defaultPreview.fallback ? (
                <p className="text-xs leading-4 text-[var(--sniptale-color-warning)]">
                  {translate('settings.filenameRules.fallback')}
                </p>
              ) : null}
            </div>
          </div>

          <div
            className={[
              '-mx-2 space-y-1 rounded-[var(--sniptale-control-radius)]',
              'bg-[var(--sniptale-color-surface-panel)] p-2',
            ].join(' ')}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] leading-5 font-medium text-[var(--sniptale-color-text-primary)]">
                {customOverrideCount > 0
                  ? `${translate('settings.filenameRules.overrides')} (${customOverrideCount})`
                  : translate('settings.filenameRules.overrides')}
              </h3>
              {customOverrideCount < FILENAME_CATEGORIES.length ? (
                <span className="text-[11px] leading-4 text-[var(--sniptale-color-text-secondary)]">
                  {translate('settings.filenameRules.inherited')}
                </span>
              ) : null}
            </div>
            <dl className="m-0 space-y-0.5">
              {FILENAME_CATEGORIES.map((category) => {
                const rawOverride = effectiveRules[category] ?? '';
                const hasCustomOverride = Boolean(rawOverride.trim());
                const preview = resolveCategoryRulePreview(savedRules, category);
                return (
                  <div
                    key={category}
                    data-ui="settings.filename-rules.category-row"
                    data-custom={hasCustomOverride ? 'true' : 'false'}
                    className={[
                      'grid grid-cols-1 sm:grid-cols-[minmax(160px,184px)_minmax(0,1fr)]',
                      'items-baseline gap-x-4 gap-y-0.5 py-1',
                    ].join(' ')}
                  >
                    <dt className="flex min-w-0 flex-wrap items-center gap-1.5 text-[13px] leading-[18px]">
                      <span
                        className={
                          hasCustomOverride
                            ? 'font-medium text-[var(--sniptale-color-text-primary)]'
                            : 'text-[var(--sniptale-color-text-secondary)]'
                        }
                      >
                        {translate(`settings.filenameRules.${category}`)}
                      </span>
                      {hasCustomOverride ? (
                        <span
                          className={`${settingsNeutralBadgeClassName} !px-1.5 !py-0 text-[11px]`}
                        >
                          {translate('settings.filenameRules.custom')}
                        </span>
                      ) : null}
                    </dt>
                    <dd className="m-0 min-w-0 space-y-0.5">
                      {hasCustomOverride ? (
                        <p
                          className={[
                            '[overflow-wrap:anywhere] font-mono text-[11px] leading-4',
                            'text-[var(--sniptale-color-text-secondary)]',
                          ].join(' ')}
                        >
                          {rawOverride}
                        </p>
                      ) : null}
                      <output
                        className={[
                          'block [overflow-wrap:anywhere] font-mono text-[12px] leading-4 select-text',
                          hasCustomOverride
                            ? 'text-[var(--sniptale-color-text-primary)]'
                            : 'text-[var(--sniptale-color-text-secondary)]',
                        ].join(' ')}
                      >
                        {preview.filename}
                      </output>
                      {preview.fallback ? (
                        <p className="text-xs leading-4 text-[var(--sniptale-color-warning)]">
                          {translate('settings.filenameRules.fallback')}
                        </p>
                      ) : null}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>
        </div>
      </SettingsGroup>

      {editingField !== null ? (
        <FilenameRulesEditorDialog
          initialField={editingField}
          isLoading={isLoading}
          onClose={() => setEditingField(null)}
          onSave={handleSave}
          savedRules={savedRules}
        />
      ) : null}
    </div>
  );
}
