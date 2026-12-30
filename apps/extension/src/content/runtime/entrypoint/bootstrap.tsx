import { bindEmbeddedHints } from '../../../ui/native-hints/embedded';
import { createRoot } from 'react-dom/client';
import { ColorCopyActivation } from '../../../ui/color-selector/inspector-color-value';
import { isBridgedMouseEvent } from '../../platform/trusted-events/synthetic-mouse';
import {
  initializeContentUiRoots,
  mountContentUiHost,
  getContentUiPageZoomRevision,
  installContentUiScaleCompensation,
  setContentUiPageZoomAtRevision,
} from '../../platform/dom-host';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { getContentRuntimeServices } from '../../application/runtime-services/services';
import {
  createContentEntrypointStyles,
  installContentInterfaceFonts,
} from '../../public/preparation-surface/styles';
import {
  createShadowHost,
  createShadowRootWithStyles,
} from '@sniptale/platform/browser/shadow-dom';
import { initializeAppTheme } from '../../../ui/theme';
import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import type { ViewportInfo } from '@sniptale/runtime-contracts/video/types/types';
import { App } from '../../overlay/app/view';
import { logTopLevelContentScriptLoad } from './diagnostics';
import { initializeTopLevelContentRuntime } from '../bootstrap';
import { installContentUiActivationBridge } from '../ui-activation-bridge';
import { installContentToastHostAdapter } from '../../platform/dom-host/toast-host';
import {
  CONTENT_RUNTIME_HOST_ID,
  CONTENT_RUNTIME_MARKER_ATTRIBUTE,
  hasRegisteredContentRuntimeCleanup,
} from './markers';
import {
  disposeExistingContentRuntime,
  registerContentRuntimeCleanup,
  runWhenContentBodyReady,
} from './lifecycle';

function getContentRuntimeMarkerVersion(): string {
  if (
    typeof __SNIPTALE_CONTENT_RUNTIME_BUILD_ID__ === 'string' &&
    __SNIPTALE_CONTENT_RUNTIME_BUILD_ID__.length > 0
  ) {
    return `dynamic-${__SNIPTALE_CONTENT_RUNTIME_BUILD_ID__}`;
  }

  try {
    return `dynamic-manifest-${runtimeInfo.getManifest().version}`;
  } catch {
    return 'dynamic-dev';
  }
}

function readWindowViewportInfo(): ViewportInfo {
  const visualViewport = window.visualViewport;
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    devicePixelRatio: window.devicePixelRatio || 1,
    viewportOffsetX: visualViewport?.offsetLeft ?? 0,
    viewportOffsetY: visualViewport?.offsetTop ?? 0,
    visualViewportScale: visualViewport?.scale ?? 1,
  };
}

function installPageZoomSynchronization(): () => void {
  let disposed = false;
  let requestGeneration = 0;
  const synchronize = () => {
    const generation = ++requestGeneration;
    const pageZoomRevision = getContentUiPageZoomRevision();
    void getContentRuntimeServices()
      .messaging.sendRuntimeMessage({ type: MessageType.SCREENSHOT_MODE_STATUS })
      .then((response) => {
        if (
          !disposed &&
          generation === requestGeneration &&
          response.success &&
          typeof response.pageZoom === 'number'
        ) {
          setContentUiPageZoomAtRevision(response.pageZoom, pageZoomRevision);
        }
      })
      .catch(() => undefined);
  };
  synchronize();
  window.addEventListener('resize', synchronize);
  return () => {
    disposed = true;
    window.removeEventListener('resize', synchronize);
  };
}

/**
 * Boots the top-level content UI and wires its runtime ownership seams.
 */
export function initializeTopLevelContentEntry(): void {
  const existingHost = document.getElementById(CONTENT_RUNTIME_HOST_ID);
  const contentRuntimeMarkerVersion = getContentRuntimeMarkerVersion();
  if (
    existingHost?.getAttribute(CONTENT_RUNTIME_MARKER_ATTRIBUTE) === contentRuntimeMarkerVersion &&
    hasRegisteredContentRuntimeCleanup()
  ) {
    if (existingHost.shadowRoot) {
      void installContentInterfaceFonts(existingHost.shadowRoot).catch(() => undefined);
    }
    return;
  }

  disposeExistingContentRuntime();
  existingHost?.remove();

  if (!document.body) {
    runWhenContentBodyReady(initializeTopLevelContentEntry);
    return;
  }

  const host = createShadowHost(CONTENT_RUNTIME_HOST_ID);
  host.setAttribute(CONTENT_RUNTIME_MARKER_ATTRIBUTE, contentRuntimeMarkerVersion);
  const disposeTheme = initializeAppTheme('system', host, { applyColorSchemeInline: false });

  const shadow = createShadowRootWithStyles(host, createContentEntrypointStyles());
  const { appContainer } = initializeContentUiRoots(shadow);
  const disposeContentUiActivationBridge = installContentUiActivationBridge(shadow);
  const disposeContentHostPlacement = mountContentUiHost(host);
  void installContentInterfaceFonts(shadow).catch(() => undefined);
  const disposeContentUiScaleCompensation = installContentUiScaleCompensation(host);

  const disposeHints = bindEmbeddedHints(shadow);
  const root = createRoot(appContainer);
  root.render(
    <ColorCopyActivation value={(event) => event.isTrusted || isBridgedMouseEvent(event)}>
      <App />
    </ColorCopyActivation>
  );
  const disposeContentRuntime = initializeTopLevelContentRuntime(readWindowViewportInfo);
  const disposePageZoomSynchronization = installPageZoomSynchronization();
  const disposeToastHostAdapter = installContentToastHostAdapter();
  registerContentRuntimeCleanup(() => {
    try {
      disposeContentRuntime();
    } finally {
      try {
        disposeHints();
        disposeContentHostPlacement();
        disposeContentUiActivationBridge();
        disposeContentUiScaleCompensation();
        disposePageZoomSynchronization();
        disposeToastHostAdapter();
        root.unmount();
      } finally {
        disposeTheme();
        host.remove();
      }
    }
  });

  logTopLevelContentScriptLoad();
}
