import { Search } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { translate } from '../../../platform/i18n';
import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import { SETTINGS_NAV_GROUPS, type SettingsNavItem } from './registry';
import type { SettingsTab } from '.';
import { settingsPageSidebarClassName } from '../../section-surface';

interface SettingsSidebarProps {
  onSearch?: () => void;
  activeTab: SettingsTab;
  disabled?: boolean;
  onTabChange: (tab: SettingsTab) => void;
}

const SETTINGS_NAV_CLASS_NAME = 'flex min-h-0 flex-col overflow-hidden';

const SETTINGS_ITEM_ACTIVE_CLASS_NAME = [
  'border-[var(--sniptale-color-border-soft)]',
  'bg-[var(--sniptale-color-surface-hover)] text-[var(--sniptale-color-text-primary)]',
].join(' ');

const SETTINGS_ITEM_IDLE_CLASS_NAME = 'text-[var(--sniptale-color-text-muted-strong)]';

const SETTINGS_ITEM_IDLE_HOVER_CLASS_NAME = [
  'hover:border-[var(--sniptale-color-border-soft)]',
  'hover:bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-hover)_72%,transparent)]',
  'hover:text-[var(--sniptale-color-text-primary)]',
].join(' ');

function getSettingsSidebarFooterLabel() {
  const brand = translate('settings.navigation.footerBrand');

  try {
    const manifest = runtimeInfo.getManifest();
    const version = manifest.version_name || manifest.version;
    return version ? `${brand} v${version}` : brand;
  } catch {
    return brand;
  }
}

function SettingsSidebarItem(props: {
  activeTab: SettingsTab;
  disabled?: boolean;
  item: SettingsNavItem;
  onTabChange: (tab: SettingsTab) => void;
}) {
  const isActive = props.activeTab === props.item.id;
  const Icon = props.item.icon;
  return (
    <ContentToolbarButton
      tone="property"
      active={isActive}
      key={props.item.id}
      type="button"
      title={translate(props.item.label)}
      disabled={props.disabled}
      aria-current={isActive ? 'page' : undefined}
      onClick={() => props.onTabChange(props.item.id)}
      className={`
        sniptale-settings-sidebar-item
        flex !h-auto min-h-[30px] !w-full cursor-pointer items-center !justify-start gap-2
        rounded-[4px] border border-transparent
        !px-2.5 !py-1 !whitespace-normal transition-colors
        text-left relative
        ${
          isActive
            ? SETTINGS_ITEM_ACTIVE_CLASS_NAME
            : `${SETTINGS_ITEM_IDLE_CLASS_NAME} ${SETTINGS_ITEM_IDLE_HOVER_CLASS_NAME}`
        }
      `}
    >
      <span
        className={[
          'flex-none',
          isActive
            ? 'text-[var(--sniptale-color-text-primary)]'
            : 'text-[var(--sniptale-color-text-secondary)]',
        ].join(' ')}
      >
        <Icon size={15} aria-hidden="true" />
      </span>
      <span
        className={[
          'sniptale-settings-sidebar-label min-w-0 text-[13px] leading-[18px]',
          isActive ? 'font-medium' : 'font-normal',
        ].join(' ')}
      >
        {translate(props.item.label)}
      </span>
    </ContentToolbarButton>
  );
}

export function SettingsSidebar({
  activeTab,
  disabled,
  onSearch,
  onTabChange,
}: SettingsSidebarProps) {
  const list = useRef<HTMLDivElement>(null);
  const [markerTop, setMarkerTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    const node = list.current;
    const selected = node?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!node || !selected) return;
    const measure = () => {
      const target = selected.getBoundingClientRect();
      setMarkerTop(
        target.top - node.getBoundingClientRect().top + node.scrollTop + (target.height - 18) / 2
      );
    };
    selected.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    observer?.observe(selected);
    return () => observer?.disconnect();
  }, [activeTab]);
  const sidebarTitle = translate('settings.navigation.sidebarEyebrow');
  return (
    <nav
      aria-label={sidebarTitle}
      data-ui="settings.sidebar"
      className={[SETTINGS_NAV_CLASS_NAME, settingsPageSidebarClassName].join(' ')}
    >
      <div
        data-ui="settings.sidebar.header"
        className={`sniptale-settings-sidebar-header flex items-center justify-between border-b border-solid
          border-[var(--sniptale-color-border-soft)] pl-3 pr-2 py-1`}
      >
        <p
          className={`sniptale-settings-sidebar-title text-[13px] leading-4 font-semibold tracking-[0.01em]
            text-[var(--sniptale-color-text-secondary)]`}
        >
          {sidebarTitle}
        </p>
        {onSearch ? (
          <ContentToolbarButton
            tone="utility"
            type="button"
            disabled={disabled}
            aria-label={translate('settings.navigation.search')}
            title={translate('settings.navigation.search')}
            onClick={onSearch}
          >
            <Search size={16} aria-hidden="true" />
          </ContentToolbarButton>
        ) : null}
      </div>

      <div
        ref={list}
        data-ui="settings.sidebar.nav-list"
        className={`sniptale-settings-sidebar-nav-list relative min-h-0 flex-1
          space-y-2.5 overflow-x-hidden overflow-y-auto overscroll-contain p-2`}
      >
        <span
          aria-hidden="true"
          data-ui="settings.sidebar.active-marker"
          className={`sniptale-settings-sidebar-active-marker pointer-events-none absolute
            left-2.5 h-[18px] w-[2px] rounded-full bg-[var(--sniptale-color-accent)]
            transition-[top] duration-150 motion-reduce:transition-none`}
          style={{ top: markerTop ?? 0, visibility: markerTop === null ? 'hidden' : undefined }}
        />
        {SETTINGS_NAV_GROUPS.map((group, groupIndex) => (
          <section
            key={group.id}
            aria-labelledby={`settings-nav-group-${group.id}`}
            className={
              groupIndex > 0
                ? `border-t border-solid pt-2.5
                  border-[color:color-mix(in_srgb,var(--sniptale-color-border-soft)_72%,transparent)]`
                : undefined
            }
          >
            <h2
              id={`settings-nav-group-${group.id}`}
              className={[
                'sniptale-settings-sidebar-group-title mb-1 px-2.5 text-[11px]',
                'font-semibold leading-4 tracking-[0.02em]',
                'text-[var(--sniptale-color-text-dim)]',
              ].join(' ')}
            >
              {translate(group.label)}
            </h2>
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <SettingsSidebarItem
                  key={item.id}
                  activeTab={activeTab}
                  {...(disabled === undefined ? {} : { disabled })}
                  item={item}
                  onTabChange={onTabChange}
                />
              ))}
            </div>
          </section>
        ))}
      </div>

      <div
        data-ui="settings.sidebar.footer"
        className={`sniptale-settings-sidebar-footer border-t border-solid
          border-[var(--sniptale-color-border-soft)] px-3 py-2`}
      >
        <p className="text-[11px] leading-4 text-[var(--sniptale-color-text-dim)]">
          {getSettingsSidebarFooterLabel()}
          {typeof __SNIPTALE_BUILD_LABEL__ === 'string' && (
            <span className="block select-text break-words tabular-nums">
              {__SNIPTALE_BUILD_LABEL__}
            </span>
          )}
        </p>
      </div>
    </nav>
  );
}
