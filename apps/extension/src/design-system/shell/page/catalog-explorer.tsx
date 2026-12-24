import { useState, type ReactNode } from 'react';
import { RotateCcw } from 'lucide-react';
import { translate, type AppLocale } from '../../../platform/i18n';
import { catalogGroups, type CatalogPage } from './catalog-pages';
import { DesignSystemCatalogEntryDetails } from '../../catalog/card';
import { localize } from '../../catalog/localization';
import { CatalogSectionState } from './primitives';

const groupLabel = {
  controls: 'designSystem.page.navControls',
  patterns: 'designSystem.page.navPatterns',
  workspaces: 'designSystem.page.navWorkspaces',
} as const;

export function DesignSystemCatalogExplorerSection(props: {
  title: string;
  pages: CatalogPage[];
  expandedEntryId: string | null;
  locale: AppLocale;
  onSelectEntry: (componentId: string) => void;
  previewMap: Map<string, ReactNode>;
  children?: ReactNode;
}) {
  const { pages, locale, previewMap } = props;
  const selected = pages.find((page) => page.id === props.expandedEntryId) ?? pages[0];
  const [reset, setReset] = useState(0);
  const label = (entry: CatalogPage) => localize(locale, entry.labelRu, entry.labelEn);
  return (
    <div className="component-layout">
      <nav className="component-list" aria-label={props.title}>
        {props.children}
        {catalogGroups.map((group) => {
          const items = pages.filter((page) => page.group === group);
          return items.length ? (
            <section key={group}>
              <h2>{translate(groupLabel[group], locale)}</h2>
              {items.map((page) => (
                <button
                  key={page.id}
                  type="button"
                  data-page={page.id}
                  aria-current={selected === page ? 'true' : undefined}
                  onClick={() => props.onSelectEntry(page.id)}
                >
                  {label(page)}
                </button>
              ))}
            </section>
          ) : null;
        })}
      </nav>
      <div className="component-stage" key={selected?.id}>
        {selected ? (
          <article>
            <header className="component-title">
              <h2>{label(selected)}</h2>
              <button type="button" onClick={() => setReset((n) => n + 1)}>
                <RotateCcw size={14} aria-hidden />
                {translate('designSystem.page.resetExamples', locale)}
              </button>
            </header>
            <div className="component-gallery" key={reset}>
              {selected.entries.map((entry) => (
                <DesignSystemCatalogEntryDetails
                  key={entry.componentId}
                  entry={entry}
                  locale={locale}
                  previewMap={previewMap}
                />
              ))}
            </div>
          </article>
        ) : (
          <CatalogSectionState entries={[]} locale={locale} previewMap={previewMap} />
        )}
      </div>
    </div>
  );
}
