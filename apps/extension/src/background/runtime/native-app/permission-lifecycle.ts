import { renderServer } from './render-server';
import { RENDER_ORIGIN_PERMISSION } from '../../../contracts/native-app/render';
import { browserPermissions } from '@sniptale/platform/browser/permissions';
import type { NativeAppRuntimeService } from './service-types';

const NATIVE_MESSAGING_PERMISSION = 'nativeMessaging' as const;

function includesNativeMessagingPermission(permissions: chrome.permissions.Permissions): boolean {
  return permissions.permissions?.includes(NATIVE_MESSAGING_PERMISSION) === true;
}

export function hasNativeMessagingPermission(): Promise<boolean> {
  return browserPermissions.contains({ permissions: [NATIVE_MESSAGING_PERMISSION] });
}

export function initializeNativeAppPermissionLifecycle(
  service: NativeAppRuntimeService
): () => void {
  let active = true;
  let generation = 0;

  const reconcile = async () => {
    const requestGeneration = ++generation;
    const granted = await hasNativeMessagingPermission().catch(() => false);
    const canConnect = granted && (await service.canAutoConnect().catch(() => false));
    if (!active || requestGeneration !== generation) return;
    if (canConnect) {
      service.connect();
    } else if (!granted) {
      service.disconnectForPermissionRevocation();
    }
  };

  const unsubscribeAdded = browserPermissions.subscribeToAdded((permissions) => {
    if (active && includesNativeMessagingPermission(permissions)) void reconcile();
  });
  const unsubscribeRemoved = browserPermissions.subscribeToRemoved((permissions) => {
    if (!active) return;
    // A rapid regrant cannot preserve a revoked connection or its recovery authority.
    const native = includesNativeMessagingPermission(permissions);
    if (native) {
      generation += 1;
      service.disconnectForPermissionRevocation();
    }
    const { origins } = permissions;
    const loopback = origins?.some((origin) => coversRenderOrigin(origin));
    if (native || loopback) service.revokeRenderPermission();
    if (origins?.length)
      void renderServer
        .permissionRemoved((httpsOrigin) =>
          origins.some((origin) => coversRenderOrigin(origin, httpsOrigin))
        )
        .catch(() => undefined);
  });
  void reconcile();

  return () => {
    active = false;
    generation += 1;
    unsubscribeAdded();
    unsubscribeRemoved();
  };
}

function coversRenderOrigin(pattern: string, httpsOrigin?: string): boolean {
  if (pattern === '<all_urls>') return true;
  if (!httpsOrigin && pattern === RENDER_ORIGIN_PERMISSION) return true;
  const match = /^(https?|\*):\/\/([^/]+)\//.exec(pattern);
  if (!match) return false;
  const [, scheme, name] = match;
  const url = new URL(httpsOrigin ?? 'http://127.0.0.1');
  if (scheme !== '*' && scheme + ':' !== url.protocol) return false;
  if (name === '*' || name === url.hostname) return true;
  return (
    !!name?.startsWith('*.') &&
    (url.hostname === name.slice(2) || url.hostname.endsWith(name.slice(1)))
  );
}
