import type { AppLocale } from '../../../platform/i18n';
import { translate } from '../../../platform/i18n';
import type { DesignSystemRegistryEntry } from '../registry/types';
import { STATUS_BADGE_CLASS } from './constants';
import { localize } from '../localization';
export { DesignSystemCatalogVariantsSection } from './variants';

export function DesignSystemCatalogHeader(props: {
  entry: DesignSystemRegistryEntry;
  locale: AppLocale;
  scopeLabel: string;
}) {
  const statusLabel =
    props.entry.status === 'active'
      ? translate('designSystem.page.statusActive', props.locale)
      : translate('designSystem.page.statusPlanned', props.locale);

  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div
          className={
            'flex flex-wrap items-center gap-2 text-xs font-semibold uppercase ' +
            'tracking-[0.14em] text-[var(--sniptale-color-text-muted-strong)]'
          }
        >
          <span>{props.entry.kind}</span>
          <span
            className={
              'rounded-full border border-[var(--sniptale-color-border-soft)] ' +
              'px-2 py-0.5 normal-case tracking-normal'
            }
          >
            {props.scopeLabel}
          </span>
        </div>
        <h3 className="mt-2 text-xl font-semibold text-[var(--sniptale-color-text-primary-strong)]">
          {localize(props.locale, props.entry.labelRu, props.entry.labelEn)}
        </h3>
        <div className="mt-1 text-sm text-[var(--sniptale-color-text-secondary)]">
          {props.entry.componentId}
        </div>
      </div>
      <div className={STATUS_BADGE_CLASS}>{statusLabel}</div>
    </div>
  );
}
