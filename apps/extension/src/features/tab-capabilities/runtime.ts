import { isOwnedSnapshotViewerPage, isRestrictedBrowserPage } from './url';
import { TabRuntimeCapability } from '@sniptale/runtime-contracts/tab-capabilities/types';
import { isGallerySenderUrl } from '../../platform/navigation/extension-pages/sender-url';

/** Project only a browser-verified Library child or its admitted port for page preparation. */
export function getPreparationTarget(
  tab: chrome.tabs.Tab,
  viewer: Pick<chrome.runtime.MessageSender, 'documentId' | 'frameId' | 'url'> | null | undefined
): chrome.tabs.Tab {
  if (
    !viewer?.documentId ||
    !viewer.frameId ||
    viewer.frameId < 0 ||
    !viewer.url ||
    !isGallerySenderUrl(tab.url) ||
    !isOwnedSnapshotViewerPage(viewer.url)
  )
    return tab;
  return { ...tab, url: viewer.url };
}

export function classifyTabRuntimeCapability(tab?: chrome.tabs.Tab | null): TabRuntimeCapability {
  if (!tab?.id) {
    return TabRuntimeCapability.Restricted;
  }

  if (isOwnedSnapshotViewerPage(tab.url)) {
    return TabRuntimeCapability.OwnedSnapshotViewer;
  }

  return isRestrictedBrowserPage(tab.url)
    ? TabRuntimeCapability.Restricted
    : TabRuntimeCapability.Regular;
}
