import { Check, MoonStar, SunMedium } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AppLocale } from '../../../platform/i18n';
import { translate } from '../../../platform/i18n';
import { PALETTE_FAMILIES, resolvePalette } from '../../../contracts/settings/palette-colors';
import type { PalettePreview } from '../../theme';
import type { DesignSystemRegistryEntry } from '../../catalog/registry/types';
import { DesignSystemCatalogCard } from '../../catalog/card';

const ACTIVE_THEME_CHIP_CLASS =
  'border-[var(--sniptale-color-border-accent-strong)] ' +
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-accent-soft)_82%,var(--sniptale-color-surface-panel)_18%)] ' +
  'text-[var(--sniptale-color-text-primary-strong)]';

const INACTIVE_THEME_CHIP_CLASS =
  'border-[var(--sniptale-color-border-soft)] ' +
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-canvas)_52%,transparent)] ' +
  'text-[var(--sniptale-color-text-secondary)] hover:border-[var(--sniptale-color-border-strong)]';

const ACTIVE_FILTER_CHIP_CLASS =
  'border-[var(--sniptale-color-border-accent-strong)] ' +
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-accent-soft)_82%,transparent)] ' +
  'text-[var(--sniptale-color-accent-emphasis)]';

const INACTIVE_FILTER_CHIP_CLASS =
  'border-[var(--sniptale-color-border-soft)] ' +
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-canvas)_74%,transparent)] ' +
  'text-[var(--sniptale-color-text-secondary)] hover:border-[var(--sniptale-color-border-strong)]';

const EMPTY_STATE_CLASS =
  'mt-5 rounded-[16px] border border-dashed border-[var(--sniptale-color-border-soft)] ' +
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-panel)_84%,transparent)] ' +
  'px-4 py-8 text-center text-sm text-[var(--sniptale-color-text-secondary)]';

const TOOLBAR_BUTTON_ACTIVE_CLASS =
  'border-[var(--sniptale-color-border-accent-strong)] ' +
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-accent-soft)_82%,transparent)] ' +
  'text-[var(--sniptale-color-text-primary-strong)]';

const TOOLBAR_BUTTON_INACTIVE_CLASS =
  'border-[var(--sniptale-color-border-soft)] ' +
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-panel)_88%,transparent)] ' +
  'text-[var(--sniptale-color-text-secondary)] hover:border-[var(--sniptale-color-border-strong)]';

export function DesignSystemThemeChips(props: {
  previewTheme: 'light' | 'dark';
  setPreviewTheme: (theme: 'light' | 'dark') => void;
}) {
  return (
    <>
      <ThemeChip
        theme="light"
        label={translate('designSystem.page.lightPreview')}
        icon={<SunMedium className="h-4 w-4" />}
        active={props.previewTheme === 'light'}
        onClick={() => props.setPreviewTheme('light')}
      />
      <ThemeChip
        theme="dark"
        label={translate('designSystem.page.darkPreview')}
        icon={<MoonStar className="h-4 w-4" />}
        active={props.previewTheme === 'dark'}
        onClick={() => props.setPreviewTheme('dark')}
      />
    </>
  );
}

export function PaletteChoices({
  theme,
  palette,
  locale,
}: {
  theme: 'light' | 'dark';
  palette: PalettePreview;
  locale: AppLocale;
}) {
  const labels = {
    sniptale: translate('designSystem.page.paletteSniptale', locale),
    neutral: translate('designSystem.page.paletteNeutral', locale),
    nature: translate('designSystem.page.paletteNature', locale),
    warm: translate('designSystem.page.paletteWarm', locale),
  };
  return (
    <div
      className="palette-choices"
      role="group"
      aria-label={translate('designSystem.page.paletteLabel', locale)}
    >
      {PALETTE_FAMILIES.map((id) => {
        const colors = resolvePalette(theme, id, palette.profile.overrides[id]);
        const selected = id === palette.profile.selected;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={selected}
            data-palette-choice={id}
            onClick={() => palette.select(id)}
          >
            <span className="palette-sample" aria-hidden="true">
              {(['panel', 'selected', 'secondary', 'accent'] as const).map((role) => (
                <span key={role} style={{ backgroundColor: colors[role] }} />
              ))}
            </span>
            {labels[id]}
            {selected && <Check size={16} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

export function FilterChip(props: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={[
        'rounded-full border px-2.5 py-1 text-xs font-semibold transition',
        props.active ? ACTIVE_FILTER_CHIP_CLASS : INACTIVE_FILTER_CHIP_CLASS,
      ].join(' ')}
    >
      {props.label}
    </button>
  );
}

export function CatalogSectionState(props: {
  entries: DesignSystemRegistryEntry[];
  locale: AppLocale;
  previewMap: Map<string, ReactNode>;
  renderEntry?: (entry: DesignSystemRegistryEntry) => ReactNode;
}) {
  if (props.entries.length === 0) {
    return (
      <div className={EMPTY_STATE_CLASS}>
        {translate('designSystem.page.emptyFilterState', props.locale)}
      </div>
    );
  }

  return (
    <div className="mt-5 grid gap-5">
      {props.entries.map((entry) =>
        props.renderEntry ? (
          props.renderEntry(entry)
        ) : (
          <DesignSystemCatalogCard
            key={entry.componentId}
            entry={entry}
            locale={props.locale}
            previewMap={props.previewMap}
          />
        )
      )}
    </div>
  );
}

function ThemeChip(props: {
  theme: 'light' | 'dark';
  label: string;
  icon: ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-ui={`design-system.theme-preview.${props.theme}`}
      aria-pressed={props.active}
      onClick={props.onClick}
      className={[
        'inline-flex h-10 items-center gap-2 rounded-[12px] border px-3.5 text-sm font-medium transition-colors',
        props.active ? ACTIVE_THEME_CHIP_CLASS : INACTIVE_THEME_CHIP_CLASS,
      ].join(' ')}
    >
      {props.icon}
      {props.label}
    </button>
  );
}

export function ToolbarButton(props: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.disabled}
      className={[
        'inline-flex h-10 items-center rounded-[12px] border px-3 text-sm font-medium transition-colors',
        props.active ? TOOLBAR_BUTTON_ACTIVE_CLASS : TOOLBAR_BUTTON_INACTIVE_CLASS,
        props.disabled ? 'cursor-not-allowed opacity-50' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {props.label}
    </button>
  );
}
