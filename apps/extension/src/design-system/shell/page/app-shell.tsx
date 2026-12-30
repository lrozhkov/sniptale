import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeft, Boxes, SwatchBook } from 'lucide-react';
import { translate, type AppLocale } from '../../../platform/i18n';
import type { PalettePreview } from '../../theme';
import type { AppTheme } from '../../../ui/theme';
import { DesignSystemCatalogExplorerSection } from './catalog-explorer';
import { DesignSystemTokenGroupsSection } from './catalog-sections';
import { DesignSystemFiltersSection } from './filter-sections';
import { DesignSystemOverviewSection } from './overview-section';
import { DesignSystemThemeChips } from './primitives';
import type { DesignSystemPageState } from './state';
import './components.css';

export function DesignSystemAppShell(props: {
  locale: AppLocale;
  previewMap: Map<string, ReactNode>;
  previewTheme: AppTheme;
  palette: PalettePreview;
  setPreviewTheme: (theme: AppTheme) => void;
  state: DesignSystemPageState;
}) {
  const { state, locale, previewTheme, setPreviewTheme } = props;
  const title = translate('designSystem.page.componentsTitle', locale);
  const reference = translate('designSystem.page.catalogInfo', locale);
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const update = () => setHash(window.location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: 'start' });
  }, [hash]);
  const pageUrl = window.location.href.split('#')[0];
  const info = hash === '#overview' || hash === '#tokens';
  return (
    <main data-ui="design-system.page.root" className="component-browser">
      <header className="component-bar">
        {info ? (
          <a href={pageUrl + '#components'} className="component-link">
            <ArrowLeft size={16} aria-hidden />
            {title}
          </a>
        ) : (
          <h1>
            <Boxes size={21} aria-hidden />
            {title}
          </h1>
        )}
        {info ? (
          <div className="reference-toolbar">
            <DesignSystemThemeChips previewTheme={previewTheme} setPreviewTheme={setPreviewTheme} />
          </div>
        ) : (
          <DesignSystemFiltersSection
            locale={locale}
            previewTheme={previewTheme}
            setPreviewTheme={setPreviewTheme}
            state={state}
          />
        )}
      </header>
      {info ? (
        <div className="component-stage">
          <div className="reference-page">
            <DesignSystemOverviewSection title={reference} locale={locale} />
            <DesignSystemTokenGroupsSection
              locale={locale}
              theme={previewTheme}
              palette={props.palette}
            />
          </div>
        </div>
      ) : (
        <DesignSystemCatalogExplorerSection
          title={title}
          pages={state.pages}
          expandedEntryId={state.expandedEntryId}
          locale={locale}
          onSelectEntry={state.setExpandedEntryId}
          previewMap={props.previewMap}
        >
          <a className="component-link" href={pageUrl + '#overview'}>
            <SwatchBook size={16} aria-hidden />
            {reference}
          </a>
        </DesignSystemCatalogExplorerSection>
      )}
    </main>
  );
}
