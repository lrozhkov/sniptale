import { useState } from 'react';
import { ArrowUpRight, LayoutTemplate } from 'lucide-react';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  SettingsCollection,
  settingsModalClassName,
  settingsSectionClassName,
} from '../../../section-surface';
import { translate, useAppLocale } from '../../../../platform/i18n';
import { useScenarioLayoutsSettings } from './controller';

const INLINE_ALERT_CLASS_NAME = [
  'flex flex-wrap items-center justify-between gap-2 rounded-[4px] border',
  'border-[var(--sniptale-color-border-soft)] px-3 py-2 text-[13px] leading-[18px]',
  'text-[var(--sniptale-color-danger)]',
].join(' ');

export function ScenarioLayoutsSection() {
  useAppLocale();
  const state = useScenarioLayoutsSettings();
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);
  return (
    <section className={settingsSectionClassName} data-ui="settings.scenario-layouts">
      {state.entries.length > 0 && (
        <p className="max-w-[68ch] text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
          {translate('scenario.editor.templateCatalogHelp')}
        </p>
      )}
      {state.error && state.entries.length > 0 && (
        <div role="alert" className={INLINE_ALERT_CLASS_NAME}>
          <p>{translate('scenario.editor.templateCatalogFailed')}</p>
          <ProductActionButton
            tone="secondary"
            compact
            type="button"
            disabled={state.busy}
            onClick={() => void state.reload()}
          >
            {translate('scenario.editor.guideRetry')}
          </ProductActionButton>
        </div>
      )}
      <SettingsCollection
        ariaLabel={translate('settings.navigation.scenarioLayouts')}
        state={state.loading ? 'loading' : state.error && !state.entries.length ? 'error' : 'ready'}
        errorState={
          <div className="flex flex-col items-center gap-2">
            <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]">
              {translate('scenario.editor.templateLoadFailed')}
            </p>
            <ProductActionButton
              tone="secondary"
              compact
              type="button"
              disabled={state.busy}
              onClick={() => void state.reload()}
            >
              {translate('scenario.editor.guideRetry')}
            </ProductActionButton>
          </div>
        }
        emptyState={translate('scenario.editor.templateEmpty')}
        toolbarControls={
          <div className="flex w-full min-w-0 flex-wrap items-center gap-3">
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              className="w-auto gap-1.5"
              disabled={state.busy}
              onClick={() => void state.create()}
            >
              <span>{translate('scenario.editor.templateCreate')}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </ProductActionButton>
          </div>
        }
        items={state.entries.map((entry) => ({
          id: entry.id,
          title: entry.name,
          preview: <LayoutTemplate size={20} aria-hidden="true" />,
          previewVariant: 'icon',
          busy: state.busy,
          ...(entry.availability !== 'available'
            ? {
                badges: [
                  {
                    id: 'unavailable',
                    label: translate('scenario.editor.templateUnavailable'),
                    tone: 'warning' as const,
                  },
                ],
              }
            : {}),
          capabilities: { edit: entry.availability === 'available', delete: true },
        }))}
        onAction={(action) => {
          if (action.type === 'edit') void state.edit(action.itemId);
          if (action.type === 'delete') {
            const entry = state.entries.find((item) => item.id === action.itemId);
            setDeleteFailed(false);
            setDeleting({ id: action.itemId, name: entry?.name ?? '' });
          }
        }}
      />
      <ProductConfirmDialog
        isOpen={deleting !== null}
        isLoading={state.busy}
        dialogClassName={settingsModalClassName}
        title={
          deleting?.name
            ? `${translate('scenario.editor.templateDeleteTitle')} (${deleting.name})`
            : translate('scenario.editor.templateDeleteTitle')
        }
        message={
          deleteFailed
            ? translate('scenario.editor.templateCatalogFailed')
            : translate('scenario.editor.templateDeleteHelp')
        }
        confirmText={translate('common.actions.delete')}
        cancelText={translate('common.actions.cancel')}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          if (await state.remove(deleting.id)) setDeleting(null);
          else setDeleteFailed(true);
        }}
      />
    </section>
  );
}
