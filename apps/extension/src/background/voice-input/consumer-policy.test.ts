import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sniptale/platform/browser/runtime', () => ({
  runtimeInfo: {
    getURL: (path: string) => `chrome-extension://extension-id/${path}`,
  },
}));

import { authorizeVoiceInputPortSender } from './consumer-policy';

function createTab(id: number): chrome.tabs.Tab {
  return {
    active: true,
    autoDiscardable: true,
    discarded: false,
    frozen: false,
    groupId: -1,
    highlighted: true,
    id,
    incognito: false,
    index: 0,
    lastAccessed: 0,
    pinned: false,
    selected: true,
    windowId: 1,
  };
}

describe('voice input consumer policy', () => {
  beforeEach(() => vi.clearAllMocks());

  it('binds the Settings document by exact path and documentId', () => {
    expect(
      authorizeVoiceInputPortSender({
        documentId: 'settings-document',
        tab: createTab(2),
        url: 'chrome-extension://extension-id/apps/extension/src/settings/index.html?section=voice-input',
      })
    ).toEqual({
      consumerId: 'settings-test',
      documentId: 'settings-document',
      maxDurationMs: 30_000,
    });
  });

  it('binds a top-level web content document for page-tool voice input', () => {
    expect(
      authorizeVoiceInputPortSender({
        documentId: 'content-document',
        frameId: 0,
        tab: createTab(7),
        url: 'https://example.com/review',
      })
    ).toEqual({
      consumerId: 'content-page-tools',
      documentId: 'content-document',
      maxDurationMs: null,
    });
  });

  it('binds only the exact editor document for frame-callout voice input', () => {
    expect(
      authorizeVoiceInputPortSender({
        documentId: 'editor-document',
        url: 'chrome-extension://extension-id/apps/extension/src/editor/index.html?embed=scenario',
      })
    ).toEqual({
      consumerId: 'editor-callout',
      documentId: 'editor-document',
      maxDurationMs: null,
    });
    expect(
      authorizeVoiceInputPortSender({
        documentId: 'editor-lookalike',
        url: 'chrome-extension://extension-id/apps/extension/src/editor/index.html.evil',
      })
    ).toBeNull();
  });

  it('rejects a missing documentId and a lookalike extension path', () => {
    expect(
      authorizeVoiceInputPortSender({
        url: 'chrome-extension://extension-id/apps/extension/src/settings/index.html',
      })
    ).toBeNull();
    expect(
      authorizeVoiceInputPortSender({
        documentId: 'lookalike-document',
        url: 'chrome-extension://extension-id/apps/extension/src/settings/index.html.evil',
      })
    ).toBeNull();
  });

  it('rejects nested, non-web, and tabless content senders', () => {
    expect(
      authorizeVoiceInputPortSender({
        documentId: 'nested-document',
        frameId: 2,
        tab: createTab(2),
        url: 'https://example.com/frame',
      })
    ).toBeNull();
    expect(
      authorizeVoiceInputPortSender({
        documentId: 'extension-document',
        frameId: 0,
        tab: createTab(2),
        url: 'chrome-extension://extension-id/apps/extension/src/popup/index.html',
      })
    ).toBeNull();
    expect(
      authorizeVoiceInputPortSender({
        documentId: 'tabless-document',
        frameId: 0,
        url: 'https://example.com/review',
      })
    ).toBeNull();
  });
});

it('authorizes only the exact gallery extension document with a document identity', () => {
  const path = 'chrome-extension://extension-id/apps/extension/src/gallery/index.html';
  expect(authorizeVoiceInputPortSender({ documentId: 'gallery-document', url: path })).toEqual({
    consumerId: 'gallery-video-review',
    documentId: 'gallery-document',
    maxDurationMs: null,
  });
  for (const url of [path + '.evil', path.replace('extension-id', 'other-extension')]) {
    expect(authorizeVoiceInputPortSender({ documentId: 'forged', url })).toBeNull();
  }
  expect(authorizeVoiceInputPortSender({ url: path })).toBeNull();
});

it('authorizes only the exact scenario editor document for text dictation', () => {
  const path = 'chrome-extension://extension-id/apps/extension/src/scenario-editor/index.html';
  expect(
    authorizeVoiceInputPortSender({ documentId: 'guide', url: path + '?projectId=example' })
  ).toEqual({
    consumerId: 'scenario-editor',
    documentId: 'guide',
    maxDurationMs: null,
  });
  for (const url of [path + '.evil', path.replace('extension-id', 'other-extension')]) {
    expect(authorizeVoiceInputPortSender({ documentId: 'forged', url })).toBeNull();
  }
  expect(authorizeVoiceInputPortSender({ url: path })).toBeNull();
});

it('admits voice input on Review media and workspaces only in an active editor document', () => {
  vi.stubGlobal('chrome', { runtime: { id: 'extension-id' } });
  try {
    const base = 'chrome-extension://extension-id/apps/extension/src/video-editor/index.html';
    const owner = {
      id: 'extension-id',
      documentId: 'review',
      frameId: 0,
      url: base + '?workspaceId=a',
    };
    for (const url of [owner.url, base + '?mediaId=recording:a'])
      expect(authorizeVoiceInputPortSender({ ...owner, url })).toEqual({
        consumerId: 'video-review',
        documentId: 'review',
        maxDurationMs: null,
      });
    for (const patch of [
      { frameId: 1 },
      { documentLifecycle: 'cached' as const },
      { documentId: '' },
      { url: base },
      { url: base + '?project=a' },
      { url: base + '?groupId=a' },
    ])
      expect(authorizeVoiceInputPortSender({ ...owner, ...patch })).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
