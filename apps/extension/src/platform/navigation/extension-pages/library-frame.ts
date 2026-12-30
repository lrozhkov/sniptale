import { runtimeInfo } from '@sniptale/platform/browser/runtime';
import {
  isGallerySenderUrl,
  isImageEditorSenderUrl,
  isOwnedExtensionPagePath,
  isScenarioEditorSenderUrl,
} from './sender-url';

// Chrome retains the initial sender URL after history.replaceState. Only
// document selection may change within the verified editor document.
function toolEndpoint(url: string, kind: LibraryTool): string {
  if (kind === 'archive') return url;
  const endpoint = new URL(url);
  const selection =
    kind === 'image' ? ['assetId', 'originalId', 'bootstrap'] : ['projectId', 'stepId'];
  for (const key of selection) endpoint.searchParams.delete(key);
  return endpoint.href;
}

type LibraryTool = 'image' | 'scenario' | 'archive';

function matchesTool(url: string, kind: LibraryTool) {
  if (kind === 'image')
    return isImageEditorSenderUrl(url) && !new URL(url).searchParams.has('embed');
  if (kind === 'scenario')
    return isScenarioEditorSenderUrl(url) && !new URL(url).searchParams.has('view');
  return (
    isOwnedExtensionPagePath(url, 'apps/extension/src/web-snapshot-viewer/index.html') &&
    Boolean(new URL(url).searchParams.get('snapshotId'))
  );
}

// Chrome omits chrome-extension documents from webNavigation. Read the current
// extension contexts together, without caching a tab's previous document IDs.
export async function resolveLibraryToolFrame(tabId: number, kind: LibraryTool) {
  if (!Number.isSafeInteger(tabId) || tabId < 0) return null;
  try {
    const contexts = await runtimeInfo.getContexts({ tabIds: [tabId] });
    const pages = contexts.filter((page) => page.contextType === 'TAB' && page.tabId === tabId);
    const parent = pages.find((page) => page.frameId === 0);
    if (!parent?.documentId || !isGallerySenderUrl(parent.documentUrl)) return null;
    // The sandboxed archive content appears as an additional about:srcdoc
    // context. It has no extension endpoint and cannot identify the tool.
    const extension = runtimeInfo.getURL('');
    const children = pages.filter(
      (page) => page.frameId > 0 && page.documentUrl?.startsWith(extension)
    );
    const child = children[0];
    if (
      children.length !== 1 ||
      !child?.documentId ||
      child.documentId === parent.documentId ||
      !child.documentUrl ||
      !matchesTool(child.documentUrl, kind)
    )
      return null;
    return { frameId: child.frameId, documentId: child.documentId, url: child.documentUrl };
  } catch {
    return null;
  }
}

export async function isLibraryToolSender(
  sender: chrome.runtime.MessageSender | undefined,
  kind: LibraryTool
): Promise<boolean> {
  const tabId = sender?.tab?.id;
  if (
    !sender?.documentId ||
    sender.documentLifecycle !== 'active' ||
    !sender.frameId ||
    sender.frameId <= 0 ||
    typeof tabId !== 'number' ||
    !sender.url ||
    !matchesTool(sender.url, kind) ||
    !isGallerySenderUrl(sender.tab?.url) ||
    sender.id !== new URL(runtimeInfo.getURL('')).hostname
  )
    return false;
  const frame = await resolveLibraryToolFrame(tabId, kind);
  return (
    frame?.frameId === sender.frameId &&
    frame.documentId === sender.documentId &&
    toolEndpoint(frame.url, kind) === toolEndpoint(sender.url, kind)
  );
}
