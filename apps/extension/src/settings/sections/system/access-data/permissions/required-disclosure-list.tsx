import { translate } from '../../../../../platform/i18n';
import { SettingsGroup } from '../../../../section-surface';
import {
  requiredManifestPermissionDisclosures,
  type RequiredPermissionCategory,
  type RequiredManifestPermissionDisclosure,
} from './permissions-lib/required-disclosures';

const categoryOrder: RequiredPermissionCategory[] = ['core', 'page', 'capture'];

const categoryTitleKeys = {
  capture: 'settings.permissions.requiredCategoryCapture',
  core: 'settings.permissions.requiredCategoryCore',
  page: 'settings.permissions.requiredCategoryPage',
} as const;

const requiredGrantIconClassName = [
  'flex h-7 w-7 flex-shrink-0 items-center justify-center',
  'text-[var(--sniptale-color-text-secondary)]',
].join(' ');

function RequiredManifestGrantCard(props: { disclosure: RequiredManifestPermissionDisclosure }) {
  const Icon = props.disclosure.icon;

  return (
    <div className="grid gap-2 px-1 py-1.5">
      <div className="flex items-start gap-3">
        <div className={requiredGrantIconClassName}>
          <Icon size={16} />
        </div>
        <div className="min-w-0">
          <h3 className="text-[13px] font-medium leading-[18px] text-[var(--sniptale-color-text-primary)]">
            {translate(props.disclosure.nameKey)}
          </h3>
          <p className="mt-1 text-xs leading-[18px] text-[var(--sniptale-color-text-secondary)]">
            {translate(props.disclosure.descriptionKey)}
          </p>
        </div>
      </div>
    </div>
  );
}

export function RequiredManifestPermissionDisclosureList() {
  return (
    <section
      className="grid gap-4"
      aria-label={translate('settings.permissions.requiredGrantsTitle')}
    >
      <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
        {translate('settings.permissions.requiredGrantsDescription')}
      </p>
      {categoryOrder.map((category) => {
        const disclosures = requiredManifestPermissionDisclosures.filter(
          (disclosure) => disclosure.category === category
        );
        return (
          <SettingsGroup key={category} title={translate(categoryTitleKeys[category])}>
            <div className="grid gap-1">
              {disclosures.map((disclosure) => (
                <RequiredManifestGrantCard key={disclosure.id} disclosure={disclosure} />
              ))}
            </div>
          </SettingsGroup>
        );
      })}
    </section>
  );
}
