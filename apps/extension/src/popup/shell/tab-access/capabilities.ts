// policyStateIds: [] - this popup-local browser observation is reconstructible capability UI state.
import { useEffect, useRef, useState } from 'react';
import { browserTabs } from '@sniptale/platform/browser/tabs';
import { getTabCapabilities } from '../../../features/tab-capabilities/capabilities';
import { getPreparationTarget } from '../../../features/tab-capabilities/runtime';
import { isGallerySenderUrl } from '../../../platform/navigation/extension-pages/sender-url';
import { resolveLibraryToolFrame } from '../../../platform/navigation/extension-pages/library-frame';

type TabCapabilities = ReturnType<typeof getTabCapabilities>;
type CapabilityState = TabCapabilities['screenshotMode'];

function areCapabilityStatesEqual(current: CapabilityState, next: CapabilityState): boolean {
  return current.supported === next.supported && current.reason === next.reason;
}

function areVideoModesEqual(
  current: TabCapabilities['videoByMode'],
  next: TabCapabilities['videoByMode']
): boolean {
  const keys = Object.keys(current) as Array<keyof TabCapabilities['videoByMode']>;
  if (keys.length !== Object.keys(next).length) {
    return false;
  }
  return keys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(next, key) &&
      areCapabilityStatesEqual(current[key], next[key])
  );
}

function areCapabilitiesEqual(current: TabCapabilities, next: TabCapabilities): boolean {
  return (
    current === next ||
    (current.tabId === next.tabId &&
      current.url === next.url &&
      current.title === next.title &&
      current.isRestrictedPage === next.isRestrictedPage &&
      current.restrictedPageLabel === next.restrictedPageLabel &&
      areCapabilityStatesEqual(current.screenshotMode, next.screenshotMode) &&
      areCapabilityStatesEqual(current.quickActions, next.quickActions) &&
      areCapabilityStatesEqual(current.export, next.export) &&
      areVideoModesEqual(current.videoByMode, next.videoByMode))
  );
}

export function useActiveTabCapabilities(targetTabId?: number) {
  const [capabilities, setCapabilities] = useState(() => getTabCapabilities(null));
  const lastPublished = useRef(capabilities);
  useEffect(() => {
    let latest = 0;
    const refresh = async () => {
      const request = ++latest;
      let next: TabCapabilities;
      try {
        const tab =
          targetTabId === undefined
            ? (await browserTabs.query({ active: true, currentWindow: true }))[0]
            : await browserTabs.get(targetTabId);
        if (tab?.id && isGallerySenderUrl(tab.url)) {
          const viewer = await resolveLibraryToolFrame(tab.id, 'archive');
          next = { ...getTabCapabilities(getPreparationTarget(tab, viewer)), url: tab.url ?? null };
        } else {
          next = getTabCapabilities(tab);
        }
      } catch {
        next = getTabCapabilities(null);
      }
      if (request !== latest || areCapabilitiesEqual(lastPublished.current, next)) return;
      lastPublished.current = next;
      setCapabilities(next);
    };
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    const disposeActivated = browserTabs.subscribeToActivated(onFocus);
    const disposeUpdated = browserTabs.subscribeToUpdated((tabId, change, tab) => {
      if (
        (targetTabId === undefined ? tab.active : targetTabId === tabId) &&
        (change.status === 'complete' || typeof change.url === 'string')
      ) {
        void refresh();
      }
    });
    return () => {
      latest++;
      window.removeEventListener('focus', onFocus);
      disposeActivated();
      disposeUpdated();
    };
  }, [targetTabId]);

  return capabilities;
}
