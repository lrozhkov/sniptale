import {
  buildSettingsRouteUrl,
  type SettingsRoute,
} from '../../platform/navigation/extension-pages/settings-route/codec';

export function getSettingsRouteHref(route: SettingsRoute): string {
  const url = buildSettingsRouteUrl(globalThis.location.href, route);
  return `${url.search}${url.hash}`;
}

export function navigateWithinSettings(route: SettingsRoute): void {
  const nextUrl = buildSettingsRouteUrl(globalThis.location.href, route);
  globalThis.history.pushState(null, '', nextUrl);
  globalThis.dispatchEvent(new PopStateEvent('popstate'));
}
