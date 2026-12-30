import { hasPaletteDraft } from '../../../composition/persistence/interface-palette';
import { SETTINGS_NAV_ITEMS_BY_ID } from '../navigation/registry';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  buildSettingsRouteUrl,
  resolveSettingsRoute,
  type SettingsRoute,
} from '../../../platform/navigation/extension-pages/settings-route/codec';

function initializeRouteFromLocation(): SettingsRoute {
  const resolution = resolveSettingsRoute(globalThis.location.href);
  if (import.meta.env.MODE === 'standalone' && hasPaletteDraft()) {
    const route = { section: 'interface-browser', view: 'interface' } as const;
    globalThis.history.replaceState(
      null,
      '',
      buildSettingsRouteUrl(globalThis.location.href, route)
    );
    return route;
  }
  if (import.meta.env.MODE === 'standalone' && !SETTINGS_NAV_ITEMS_BY_ID[resolution.route.section])
    return { section: 'interface-browser' };
  if (resolution.shouldReplace) {
    globalThis.history.replaceState(null, '', resolution.normalizedUrl);
  }
  return resolution.route;
}

export function useSettingsRoute(options: { navigationBlocked?: boolean } = {}) {
  const [route, setRoute] = useState<SettingsRoute>(initializeRouteFromLocation);
  const routeRef = useRef(route);
  const addressRef = useRef(globalThis.location.href);
  const navigationBlockedRef = useRef(options.navigationBlocked ?? false);
  routeRef.current = route;
  navigationBlockedRef.current = options.navigationBlocked ?? false;

  useEffect(() => {
    const handlePopState = () => {
      if (navigationBlockedRef.current) {
        globalThis.history.replaceState(
          null,
          '',
          routeRef.current.section === 'interface-browser'
            ? addressRef.current
            : buildSettingsRouteUrl(globalThis.location.href, routeRef.current)
        );
        return;
      }
      setRoute(initializeRouteFromLocation());
      addressRef.current = globalThis.location.href;
    };
    globalThis.addEventListener('popstate', handlePopState);
    return () => globalThis.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((nextRoute: SettingsRoute) => {
    if (
      navigationBlockedRef.current ||
      (import.meta.env.MODE === 'standalone' && !SETTINGS_NAV_ITEMS_BY_ID[nextRoute.section])
    )
      return;
    const nextUrl = buildSettingsRouteUrl(globalThis.location.href, nextRoute);
    globalThis.history.pushState(null, '', nextUrl);
    addressRef.current = globalThis.location.href;
    setRoute(nextRoute);
  }, []);

  return { navigate, route };
}
