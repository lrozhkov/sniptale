import { expect, it, vi } from 'vitest';
import {
  buildVideoEditorUrl,
  parseVideoEditorTarget,
  resolveActiveVideoReviewTarget,
  resolveVideoEditorDocument,
} from './video-editor';

vi.mock('@sniptale/platform/browser/runtime', () => ({
  runtimeInfo: {
    getURL: (path: string) => 'chrome-extension://test/' + path,
    getContexts: (filter: chrome.runtime.ContextFilter) => chrome.runtime.getContexts(filter),
  },
}));

it('starts the existing extension page with no implicit selection', () => {
  expect(buildVideoEditorUrl()).toBe(
    'chrome-extension://test/apps/extension/src/video-editor/index.html'
  );
  expect(parseVideoEditorTarget('')).toBeNull();
});

it.each([
  ['workspace', 'workspaceId', 'recording:quick-project:foo&bar'],
  ['workspace', 'workspaceId', 'recording:legacy'],
  ['media', 'mediaId', 'recording:screen-a'],
  ['media', 'mediaId', 'project-asset:clip'],
  ['media', 'mediaId', 'export:готовое+видео'],
  ['recording', 'id', 'screen-a'],
  ['group', 'groupId', 'display-group'],
] as const)('round-trips an explicit %s target (%s)', (kind, key, id) => {
  const url = new URL(buildVideoEditorUrl({ kind, id }));
  expect(url.searchParams.get(key)).toBe(id);
  expect(parseVideoEditorTarget(url.search)).toEqual({ kind, id });
});

it.each(['?project=one', '?review=one&reviewRevision=3', '?project=old&workspaceId=one'])(
  'refuses a Montage URL before selecting a workspace (%s)',
  (search) => expect(parseVideoEditorTarget(search)).toBe('legacy')
);

it.each([
  '?id=one&id=two',
  '?mediaId=recording:a&workspaceId=p',
  '?id=one&unused=',
  '?id=recording:prefixed',
  '?mediaId=recording:quick-project:p',
  '?mediaId=incorrect',
  '?workspaceId=',
  '?groupId=%20',
  '?id=%FF',
  '?workspaceId=a%00b',
  '?reviewRevision=2',
  '?id=' + 'x'.repeat(257),
])('refuses ambiguous or malformed targets (%s)', (search) => {
  expect(parseVideoEditorTarget(search)).toBe('invalid');
});

it('does not open a tab for a malformed target', () => {
  expect(() => buildVideoEditorUrl({ kind: 'media', id: '' })).toThrow(
    'invalid-video-editor-target'
  );
});

it('admits only an active top-level document and a single valid destination', () => {
  vi.stubGlobal('chrome', { runtime: { id: 'test' } });
  try {
    const target = { kind: 'workspace' as const, id: 'recording:a:quick-project:b' };
    const base = buildVideoEditorUrl();
    const sender = {
      id: 'test',
      documentId: 'document',
      frameId: 0,
      url: buildVideoEditorUrl(target),
    };
    expect(resolveVideoEditorDocument(sender)).toEqual({ documentId: 'document', target });
    expect(resolveVideoEditorDocument({ ...sender, url: base })?.target).toBeNull();
    for (const patch of [
      { frameId: 1 },
      { id: 'other' },
      { documentId: '' },
      { documentLifecycle: 'cached' as const },
      { url: sender.url.replace('test/', 'foreign/') },
      { url: base + '.extra' },
      { url: base + '?project=b' },
      { url: sender.url + '&id=a' },
      { url: sender.url + '#x' },
    ])
      expect(resolveVideoEditorDocument({ ...sender, ...patch })).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('binds Review AI only to the same live top-level editor and its current target', async () => {
  const origin = 'chrome-extension://test';
  const base = buildVideoEditorUrl();
  const url = buildVideoEditorUrl({ kind: 'workspace', id: 'opened' });
  const actor = {
    id: 'test',
    origin,
    documentId: 'live',
    documentLifecycle: 'active' as const,
    frameId: 0,
    url: base,
    tab: { id: 21, url } as chrome.tabs.Tab,
  };
  const page = {
    contextType: 'TAB',
    tabId: 21,
    frameId: 0,
    documentOrigin: origin,
    documentId: actor.documentId,
    documentUrl: url,
  };
  const contexts = vi.fn().mockResolvedValue([page]);
  vi.stubGlobal('chrome', { runtime: { id: 'test', getContexts: contexts } });
  try {
    expect(await resolveActiveVideoReviewTarget(actor)).toEqual({
      kind: 'workspace',
      id: 'opened',
    });
    expect(contexts).toHaveBeenCalledWith({ tabIds: [21] });
    for (const patch of [
      { id: 'other' },
      { origin: 'https://example.test' },
      { frameId: 1 },
      { documentId: '' },
      { documentLifecycle: 'cached' as const },
      { url: base + '?project=legacy' },
      { url: base.replace('test/', 'other/') },
      { tab: { id: 21 } as chrome.tabs.Tab },
      { tab: { url } as chrome.tabs.Tab },
      { tab: { id: -1, url } as chrome.tabs.Tab },
    ])
      expect(await resolveActiveVideoReviewTarget({ ...actor, ...patch })).toBeNull();

    for (const patch of [
      { documentId: 'replaced' },
      { documentOrigin: 'https://example.test' },
      { documentUrl: base },
      { documentUrl: url + '#other' },
      { documentUrl: base + '?workspaceId=another' },
      { frameId: 1 },
      { tabId: 22 },
      { contextType: 'POPUP' },
    ]) {
      contexts.mockResolvedValueOnce([{ ...page, ...patch }]);
      expect(await resolveActiveVideoReviewTarget(actor)).toBeNull();
    }
    for (const invalid of [
      base,
      base + '?groupId=one',
      url + '&id=two',
      url.replace('test/', 'other/'),
    ]) {
      contexts.mockResolvedValue([{ ...page, documentUrl: invalid }]);
      expect(
        await resolveActiveVideoReviewTarget({
          ...actor,
          url,
          tab: { id: 21, url: invalid } as chrome.tabs.Tab,
        })
      ).toBeNull();
    }
    contexts
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([page, page])
      .mockRejectedValueOnce(Error('gone'));
    expect(await resolveActiveVideoReviewTarget(actor)).toBeNull();
    expect(await resolveActiveVideoReviewTarget(actor)).toBeNull();
    expect(await resolveActiveVideoReviewTarget(actor)).toBeNull();
    const media = buildVideoEditorUrl({ kind: 'media', id: 'recording:r' });
    contexts.mockResolvedValue([{ ...page, documentUrl: media }]);
    expect(
      await resolveActiveVideoReviewTarget({
        ...actor,
        url: base + '?id=r',
        tab: { id: 21, url: media } as chrome.tabs.Tab,
      })
    ).toEqual({ kind: 'media', id: 'recording:r' });
  } finally {
    vi.unstubAllGlobals();
  }
});
