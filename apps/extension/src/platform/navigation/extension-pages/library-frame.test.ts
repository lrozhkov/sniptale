import { afterEach, expect, it, vi } from 'vitest';
import { isLibraryToolSender, resolveLibraryToolFrame } from './library-frame';

const getURL = (path: string) => 'chrome-extension://test/' + path;
const parent = {
  tabId: 31,
  frameId: 0,
  contextType: 'TAB',
  documentId: 'parent',
  documentUrl: getURL('apps/extension/src/gallery/index.html'),
};
const child = {
  ...parent,
  frameId: 3,
  documentId: 'child',
  documentUrl: getURL('apps/extension/src/editor/index.html?assetId=abc'),
};
const sender = {
  id: 'test',
  tab: { id: 31, url: parent.documentUrl } as chrome.tabs.Tab,
  frameId: child.frameId,
  documentId: child.documentId,
  documentLifecycle: 'active' as const,
  url: child.documentUrl,
};
afterEach(() => vi.unstubAllGlobals());

it('binds only one matching live tool to the same Library tab and document', async () => {
  const getContexts = vi.fn().mockResolvedValue([parent, child]);
  vi.stubGlobal('chrome', { runtime: { getURL, getContexts } });
  expect(await isLibraryToolSender(sender, 'image')).toBe(true);
  expect(getContexts).toHaveBeenCalledWith({ tabIds: [31] });
  for (const patch of [
    { id: 'other' },
    { frameId: 4 },
    { documentId: 'old' },
    { documentLifecycle: 'cached' as const },
    { url: child.documentUrl + '&embed=scenario' },
    { url: child.documentUrl + '&other=1' },
    { tab: { ...sender.tab, id: 42 } },
    { tab: { ...sender.tab, url: 'https://other.invalid/' } },
  ]) {
    expect(await isLibraryToolSender({ ...sender, ...patch }, 'image')).toBe(false);
  }
  expect(await isLibraryToolSender(sender, 'archive')).toBe(false);
  for (const pages of [
    [child],
    [parent],
    [parent, child, { ...child, frameId: 5 }],
    [parent, { ...child, documentUrl: child.documentUrl + '&embed=scenario' }],
    [{ ...parent, documentUrl: child.documentUrl }, child],
    [parent, { ...child, documentId: 'replacement' }],
  ]) {
    getContexts.mockResolvedValueOnce(pages);
    expect(await isLibraryToolSender(sender, 'image')).toBe(false);
  }
  getContexts.mockRejectedValueOnce(Error('closed'));
  expect(await resolveLibraryToolFrame(31, 'image')).toBeNull();
});

it('excludes read-only Scenario and archive content from editor authority', async () => {
  const getContexts = vi.fn();
  vi.stubGlobal('chrome', { runtime: { getURL, getContexts } });
  for (const [file, kind, expected] of [
    ['scenario-editor/index.html?projectId=a', 'scenario', true],
    ['scenario-editor/index.html?view=guide', 'scenario', false],
    ['web-snapshot-viewer/index.html?snapshotId=a', 'archive', true],
    ['web-snapshot-viewer/index.html', 'archive', false],
    ['web-snapshot-viewer/index.html?snapshotId=a', 'scenario', false],
  ] as const) {
    const url = getURL('apps/extension/src/' + file);
    getContexts.mockResolvedValue([
      parent,
      { ...child, documentUrl: url },
      { ...child, documentUrl: 'about:srcdoc', documentId: 'content', frameId: 9 },
    ]);
    expect(await isLibraryToolSender({ ...sender, url }, kind)).toBe(expected);
  }
});

it('accepts a changed selection after replaceState but refuses a different document or view', async () => {
  const url = getURL('apps/extension/src/scenario-editor/index.html?projectId=project');
  const message = { ...sender, url };
  const page = { ...child, documentUrl: url + '&stepId=step' };
  const getContexts = vi.fn().mockResolvedValue([parent, page]);
  vi.stubGlobal('chrome', { runtime: { getURL, getContexts } });
  expect(await isLibraryToolSender(message, 'scenario')).toBe(true);
  getContexts.mockResolvedValueOnce([parent, { ...page, documentId: 'other' }]);
  expect(await isLibraryToolSender(message, 'scenario')).toBe(false);
  getContexts.mockResolvedValueOnce([parent, { ...page, documentUrl: url + '&view=tour' }]);
  expect(await isLibraryToolSender(message, 'scenario')).toBe(false);
});
