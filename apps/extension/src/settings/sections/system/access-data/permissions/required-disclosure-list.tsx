import { translate } from '../../../../../platform/i18n';
import {
  requiredManifestPermissionDisclosures,
  type RequiredPermissionCategory,
  type RequiredManifestPermissionDisclosure,
} from './permissions-lib/required-disclosures';

const categoryOrder: RequiredPermissionCategory[] = ['core', 'page', 'capture'];
const categoryHeadingClassName = [
  'text-[13px] font-medium leading-[18px]',
  'text-[var(--sniptale-color-text-secondary)]',
].join(' ');

const categoryTitleKeys = {
  capture: 'settings.permissions.requiredCategoryCapture',
  core: 'settings.permissions.requiredCategoryCore',
  page: 'settings.permissions.requiredCategoryPage',
} as const;

const requiredGrantIconClassName = [
  'flex h-7 w-7 flex-shrink-0 items-center justify-center',
  'text-[var(--sniptale-color-text-secondary)]',
].join(' ');

function RequiredManifestGrantCard(props: {
  disclosure: RequiredManifestPermissionDisclosure;
  index: number;
  total: number;
}) {
  const Icon = props.disclosure.icon;
  const isLast = props.index === props.total - 1;
  const isInLastRowMd = props.index >= props.total - (props.total % 2 === 0 ? 2 : 1);
  const hasRightBorderMd = props.index % 2 === 0 && !isLast;
  const cardClassName = [
    'grid gap-2 px-3 py-2 border-[var(--sniptale-color-border-soft)]',
    isLast ? '' : 'border-b',
    isInLastRowMd ? 'md:border-b-0' : 'md:border-b',
    hasRightBorderMd ? 'md:border-r' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cardClassName}>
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
          <div key={category} className="grid gap-2">
            <h2 className={categoryHeadingClassName}>{translate(categoryTitleKeys[category])}</h2>
            <div
              className={[
                'grid overflow-hidden rounded-[4px] border md:grid-cols-2',
                'border-[var(--sniptale-color-border-soft)]',
              ].join(' ')}
            >
              {disclosures.map((disclosure, index) => (
                <RequiredManifestGrantCard
                  key={disclosure.id}
                  disclosure={disclosure}
                  index={index}
                  total={disclosures.length}
                />
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}
