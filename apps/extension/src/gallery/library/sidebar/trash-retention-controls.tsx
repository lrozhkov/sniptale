import { Info } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { LOCAL_STORAGE_RETENTION_DAY_OPTIONS } from '../../../composition/persistence/library-lifecycle';
import { translate } from '../../../platform/i18n';
import { OptionRow } from '../../../ui/compact-inspector-controls/row-controls';
import type { GalleryTrashRetentionProps } from './types';

function TrashRetentionSettings(props: GalleryTrashRetentionProps) {
  const policy = props.policy;
  if (!policy) return null;
  const disabled = props.status !== 'ready' || !policy || props.saving;
  const enabled = policy.trashCleanupEnabled ?? false;
  const dayOptions = LOCAL_STORAGE_RETENTION_DAY_OPTIONS.map((days) => ({
    value: String(days),
    label: `${days} ${translate('gallery.app.trashRetentionDaySuffix')}`,
  }));

  return (
    <div aria-busy={props.saving}>
      <OptionRow
        appearance="field"
        dataUi="gallery.trash.retentionEnabled"
        label={translate('gallery.app.trashRetentionEnabled')}
        active={enabled}
        disabled={props.status !== 'ready'}
        onToggle={() => {
          if (disabled) return;
          props.onChange({ trashCleanupEnabled: !enabled });
        }}
      />
      <div className="gallery-retention-days" inert={!enabled} data-open={enabled}>
        <div className="min-h-0 overflow-hidden">
          <div className="pt-2">
            <div className="flex min-h-8 min-w-0 items-center justify-between gap-2 px-2">
              <label
                htmlFor="gallery-trash-retention-days"
                className="min-w-0 text-[13px] leading-[18px] font-medium text-[var(--sniptale-color-text-secondary)]"
              >
                {translate('gallery.app.trashRetentionDays')}
              </label>
              <ProductSelect<string>
                id="gallery-trash-retention-days"
                aria-label={translate('gallery.app.trashRetentionDays')}
                controlSize="sm"
                menuClassName="gallery-trash-retention-menu"
                menuWidth={144}
                containerClassName="!w-auto min-w-0 shrink-0"
                disabled={!enabled || disabled}
                options={dayOptions}
                value={String(policy.trashRetentionDays ?? 30)}
                onChange={(days) => props.onChange({ trashRetentionDays: Number(days) })}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TrashRetentionControls(props: GalleryTrashRetentionProps) {
  return (
    <section
      data-ui="gallery.trash.retention"
      aria-label={translate('gallery.app.trashRetentionTitle')}
      className="flex flex-col gap-2 border-t border-[var(--sniptale-color-border-subtle)] pt-3"
    >
      <div className="group/cleanup px-2">
        <h3
          aria-label={translate('gallery.app.trashRetentionTitle')}
          className="flex items-center gap-1.5 text-xs leading-4
            font-semibold text-[var(--sniptale-color-text-secondary)]"
        >
          <span
            role="img"
            tabIndex={0}
            className="inline-flex shrink-0 cursor-help"
            aria-label={translate('gallery.app.trashRetentionExplanation')}
            title={translate('gallery.app.trashRetentionExplanation')}
          >
            <Info size={13} aria-hidden="true" />
          </span>
          {translate('gallery.app.trashRetentionTitle')}
        </h3>
        <p
          aria-hidden="true"
          className="hidden pt-2 text-xs leading-4 text-[var(--sniptale-color-text-muted)]
          group-has-[:focus-visible]/cleanup:block"
        >
          {translate('gallery.app.trashRetentionExplanation')}
        </p>
      </div>
      {props.status === 'loading' ? (
        <p
          role="status"
          className="px-2 text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]"
        >
          {translate('gallery.app.trashRetentionLoading')}
        </p>
      ) : null}
      {props.status === 'unavailable' ? (
        <div className="space-y-2 px-2">
          <p role="alert" className="text-xs leading-[18px] text-[var(--sniptale-color-danger)]">
            {translate('gallery.app.trashRetentionUnavailable')}
          </p>
          <ProductActionButton tone="secondary" compact type="button" onClick={props.onRetry}>
            {translate('gallery.app.trashRetentionRetry')}
          </ProductActionButton>
        </div>
      ) : null}
      <TrashRetentionSettings {...props} />
      {props.saving ? (
        <p role="status" className="sr-only">
          {translate('gallery.app.trashRetentionSaving')}
        </p>
      ) : props.feedback === 'error' ? (
        <div className="space-y-2 px-2">
          <p role="alert" className="text-xs leading-[18px] text-[var(--sniptale-color-danger)]">
            {translate('gallery.app.trashRetentionSaveFailed')}
          </p>
          <ProductActionButton tone="secondary" compact type="button" onClick={props.onRetry}>
            {translate('gallery.app.trashRetentionRetry')}
          </ProductActionButton>
        </div>
      ) : null}
    </section>
  );
}
