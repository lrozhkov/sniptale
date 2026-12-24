import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AppLocale } from '../../../platform/i18n';
import { translate } from '../../../platform/i18n';
import type { DesignSystemRegistryEntry } from '../registry/types';
import { localize } from '../localization';

export function DesignSystemCatalogVariantsSection(props: {
  entry: DesignSystemRegistryEntry;
  locale: AppLocale;
  previewMap: Map<string, ReactNode>;
}) {
  return (
    <section className="component-variants">
      <div className="sr-only">{translate('designSystem.page.variantsTitle', props.locale)}</div>
      {props.entry.variants.map((variant) => (
        <DesignSystemCatalogVariantCard
          key={variant.variantId}
          componentId={props.entry.componentId}
          variant={variant}
          locale={props.locale}
          previewMap={props.previewMap}
        />
      ))}
    </section>
  );
}

function DesignSystemCatalogVariantCard(props: {
  componentId: string;
  variant: DesignSystemRegistryEntry['variants'][number];
  locale: AppLocale;
  previewMap: Map<string, ReactNode>;
}) {
  const previewKey = `${props.componentId}.${props.variant.variantId}`;
  const preview = props.previewMap.get(previewKey);

  if (!preview) {
    throw new Error(`Missing design-system preview for "${previewKey}".`);
  }

  return (
    <section className="component-example">
      <h3>{localize(props.locale, props.variant.labelRu, props.variant.labelEn)}</h3>
      <div className="component-sample">
        <CommandPressScope value={true}>{preview}</CommandPressScope>
      </div>
      <details>
        <summary aria-label={translate('designSystem.page.technicalDetailsTitle', props.locale)}>
          <Info size={15} aria-hidden />
        </summary>
        <p>{localize(props.locale, props.variant.descriptionRu, props.variant.descriptionEn)}</p>
        <code>{props.variant.variantId}</code>
        <ul>
          {(props.locale === 'ru'
            ? props.variant.technicalNotesRu
            : props.variant.technicalNotesEn
          ).map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}
