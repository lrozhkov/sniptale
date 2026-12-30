import { WelcomePage } from './welcome';
import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { InspectorLayout, InspectorSurface } from '../../../ui/compact-inspector-controls/layout';
import '../../../ui/compact-inspector-controls/inspector-surface.css';
import './interface.css';
import { Suspense, useState, useEffect, useRef } from 'react';
import { usePageLocaleMetadata } from '../../../platform/i18n';
import { useCommandPaletteHotkey } from '../../../ui/command-palette/hotkey';
import { DelayedSettingsCenteredLoadingState } from '../../section-surface/loading-state';
import {
  SettingsNavigationLockProvider,
  SettingsSectionHeaderActionsProvider,
  useSettingsNavigationLock,
} from '../../section-surface';
import { SettingsSidebar } from '../navigation/sidebar';
import { SettingsCommandPalette } from '../command-palette';
import { settingsPageContentClassName, settingsPageLayoutClassName } from '../../section-surface';
import {
  type SettingsRoute,
  updateSettingsRouteView,
} from '../../../platform/navigation/extension-pages/settings-route/codec';
import { useSettingsStore } from '../../runtime/store/useSettingsStore';
import { AISecretUnlockPage } from '../../sections/ai/unlock';
import {
  preloadDeferredSettingsSections,
  renderSettingsRouteContent,
  renderSettingsRouteHeader,
  shouldDeferSettingsTab,
} from './sections';
import { useSettingsRoute } from '../route/history';
import { PaletteRecovery } from './palette-recovery';
import { useSettingsStickyNavScrollPadding } from './sticky-nav-scroll';
import { SettingsSecretProtectionProvider } from '../../secret-protection/context';
import { RecordingMediaAccessProvider } from '../../runtime/recording-media-access/provider';

function SettingsPageSurface(props: {
  navigationLocked: boolean;
  onSearch: () => void;
  onRouteChange: (route: SettingsRoute) => void;
  route: SettingsRoute;
}) {
  const contentScrollRef = useRef<HTMLDivElement>(null);
  useSettingsStickyNavScrollPadding(contentScrollRef);
  const content = renderSettingsRouteContent(
    props.route,
    (view) => props.onRouteChange(updateSettingsRouteView(props.route, view)),
    (queueFilter) => props.onRouteChange({ section: 'saving', view: 'queue', queueFilter })
  );
  const header = renderSettingsRouteHeader(props.route.section);

  return (
    <div data-ui="settings.page.layout" className={settingsPageLayoutClassName}>
      <SettingsSidebar
        activeTab={props.route.section}
        onSearch={props.onSearch}
        disabled={props.navigationLocked}
        onTabChange={(section) => props.onRouteChange({ section })}
      />
      <main
        data-ui="settings.page.content"
        className={[settingsPageContentClassName, 'min-h-0 min-w-0 overflow-hidden'].join(' ')}
      >
        <div className="flex h-full min-h-0 min-w-0 flex-col">
          <div
            data-ui="settings.page.header"
            className="sniptale-settings-page-header shrink-0 px-6 pt-5"
          >
            {header}
          </div>
          <div
            ref={contentScrollRef}
            data-ui="settings.page.content-scroll"
            className={[
              'sniptale-settings-page-scroll',
              'min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain',
              '[scrollbar-gutter:stable] px-6 pb-6 pt-4',
              '[--settings-scroll-inset-x:1.5rem]',
              '[--settings-scroll-inset-top:1rem]',
            ].join(' ')}
          >
            {shouldDeferSettingsTab(props.route.section) ? (
              <Suspense fallback={<DelayedSettingsCenteredLoadingState />}>{content}</Suspense>
            ) : (
              content
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

function SettingsPageStyles() {
  return (
    <style>{`
      .sniptale-settings-workspace .line-clamp-2 {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
    `}</style>
  );
}

function SettingsPageMain() {
  const { loadSettings } = useSettingsStore();
  const { locked: navigationLocked } = useSettingsNavigationLock();
  const { navigate, route } = useSettingsRoute({ navigationBlocked: navigationLocked });
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  usePageLocaleMetadata('settings.navigation.documentTitle');

  useCommandPaletteHotkey({
    isOpen: commandPaletteOpen,
    onOpen: () => {
      if (!navigationLocked) setCommandPaletteOpen(true);
    },
    onClose: () => setCommandPaletteOpen(false),
  });

  useEffect(() => {
    if (import.meta.env.MODE !== 'standalone' || !navigationLocked) return;
    const block = (event: Event) => event.preventDefault();
    window.addEventListener('sniptale-settings-close', block);
    return () => window.removeEventListener('sniptale-settings-close', block);
  }, [navigationLocked]);
  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (navigationLocked) setCommandPaletteOpen(false);
  }, [navigationLocked]);

  useEffect(() => {
    if (import.meta.env.MODE === 'standalone') return;
    const preloadTimeoutId = window.setTimeout(() => {
      void preloadDeferredSettingsSections();
    }, 150);

    return () => {
      window.clearTimeout(preloadTimeoutId);
    };
  }, []);

  return (
    <InspectorSurface
      data-ui="settings.page.root"
      className={
        'sniptale-extension-surface sniptale-settings-workspace flex w-full flex-col ' +
        'bg-[var(--sniptale-color-surface-canvas)] ' +
        'text-[var(--sniptale-color-text-primary)]'
      }
    >
      <PaletteRecovery
        atAppearance={route.section === 'interface-browser' && route.view !== 'context-menu'}
        locked={navigationLocked || commandPaletteOpen}
        onOpenAppearance={() => navigate({ section: 'interface-browser', view: 'interface' })}
      />
      <SettingsSecretProtectionProvider
        route={route}
        onOpenConfiguration={() => navigate({ section: 'access-data', view: 'secret-protection' })}
      >
        <SettingsPageSurface
          route={route}
          navigationLocked={navigationLocked}
          onSearch={() => setCommandPaletteOpen(true)}
          onRouteChange={navigate}
        />
        <SettingsCommandPalette
          isOpen={commandPaletteOpen && !navigationLocked}
          activeTab={route.section}
          onClose={() => setCommandPaletteOpen(false)}
          onTabChange={(section) => navigate({ section })}
        />
        <SettingsPageStyles />
      </SettingsSecretProtectionProvider>
    </InspectorSurface>
  );
}

export function SettingsPage() {
  const isWelcomePage = new URL(globalThis.location.href).searchParams.get('welcome') === '1';
  const isAIUnlockPage = new URL(globalThis.location.href).searchParams.get('aiUnlock') === '1';
  return (
    <CommandPressScope value={true}>
      <InspectorLayout>
        <div className="sniptale-settings-viewport">
          {isAIUnlockPage ? (
            <AISecretUnlockPage />
          ) : isWelcomePage ? (
            <WelcomePage />
          ) : (
            <SettingsSectionHeaderActionsProvider>
              <SettingsNavigationLockProvider>
                <RecordingMediaAccessProvider>
                  <SettingsPageMain />
                </RecordingMediaAccessProvider>
              </SettingsNavigationLockProvider>
            </SettingsSectionHeaderActionsProvider>
          )}
        </div>
      </InspectorLayout>
    </CommandPressScope>
  );
}
