import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import type { SyncProductCommand } from '../../../../contracts/messaging/contracts/runtime-message/sync-connection.types';
import type { AiEgressAuthority } from '../../../../features/ai/egress-authority';
import { resetAISecretUnlockRequestsForTests } from '../../../ai/settings/secret-unlock-route';
import { resetLlmSessionTokensForTests } from '../../../ai/llm/session-tokens';
import { hasPreauthorizedAiSettingsMutationMessage } from '../../../ai/settings/authorization/preauthorization';
import { hasPreauthorizedLlmSessionRequestMessage } from '../../../ai/llm/authorization/preauthorization';
import { authorizeBackgroundOwnedRouteMaybeAsync } from './owned';
import { authorizeIPCMessage } from './index';
import { hasPreauthorizedPopupTabRouteCapabilityRequestMessage } from '../capabilities/popup-tab/preauthorization';

const CONTENT_URL = 'https://example.test/page';
const REVIEW_URL =
  'chrome-extension://test/apps/extension/src/video-editor/index.html?workspaceId=video';
const POPUP_URL = 'chrome-extension://test/apps/extension/src/popup/index.html';
const SETTINGS_URL = 'chrome-extension://test/apps/extension/src/settings/index.html';
const VALID_CONTENT_HASH =
  'sha256:1111111111111111111111111111111111111111111111111111111111111111';

vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: {
    getContexts: (filter: chrome.runtime.ContextFilter) => chrome.runtime.getContexts(filter),
    getURL: (path: string) => `chrome-extension://test/${path}`,
  },
}));

function sender(props: {
  documentId?: string;
  frameId?: number;
  tabId?: number;
  url?: string;
}): chrome.runtime.MessageSender {
  return {
    ...(props.documentId === undefined ? {} : { documentId: props.documentId }),
    ...(props.frameId === undefined ? {} : { frameId: props.frameId }),
    ...(props.tabId === undefined ? {} : { tab: { id: props.tabId } as chrome.tabs.Tab }),
    ...(props.url === undefined ? {} : { url: props.url }),
  };
}

function createContentAuthority(): AiEgressAuthority {
  return {
    captureMode: 'selected_editable',
    contractVersion: 1,
    payloadHash: VALID_CONTENT_HASH,
    purpose: 'content-ai-pick',
    riskClass: 'safe_text',
  };
}

beforeEach(() => {
  resetAISecretUnlockRequestsForTests();
  resetLlmSessionTokensForTests();
  vi.stubGlobal('crypto', { randomUUID: () => 'token-1' });
});

afterEach(() => {
  resetAISecretUnlockRequestsForTests();
  resetLlmSessionTokensForTests();
  vi.unstubAllGlobals();
});

it('preauthorizes AI settings mutations only from the settings page', () => {
  const settingsMessage = {
    operation: 'save-global-prompt',
    prompt: 'Prompt',
    type: MessageType.AI_SETTINGS_MUTATION,
  };
  const scenarioPromptMessage = {
    prompt: 'Scenario prompt',
    operation: 'save-scenario-editor-prompt',
    type: MessageType.AI_SETTINGS_MUTATION,
  };

  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message: settingsMessage,
      sender: sender({ url: SETTINGS_URL }),
    })
  ).toEqual({ authorized: true });
  expect(hasPreauthorizedAiSettingsMutationMessage(settingsMessage)).toBe(true);

  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message: scenarioPromptMessage,
      sender: sender({ url: SETTINGS_URL }),
    })
  ).toEqual({ authorized: true });
  expect(hasPreauthorizedAiSettingsMutationMessage(scenarioPromptMessage)).toBe(true);
});

it('authorizes read-only AI settings queries without granting mutation authority', () => {
  const queryMessage = {
    operation: 'read-model-selection-bootstrap',
    type: MessageType.AI_SETTINGS_QUERY,
  };

  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message: queryMessage,
      sender: sender({ tabId: 7, url: CONTENT_URL }),
    })
  ).toEqual(
    expect.objectContaining({
      authorized: true,
      preauthorization: expect.objectContaining({
        kind: 'background-owned-route',
      }),
    })
  );
  expect(hasPreauthorizedAiSettingsMutationMessage(queryMessage)).toBe(false);
});

it('rejects content AI scenario-prompt mutation and capability requests', () => {
  const contentSender = sender({ tabId: 7, url: CONTENT_URL });
  const scenarioPromptMessage = {
    prompt: 'Scenario prompt',
    operation: 'save-scenario-editor-prompt',
    type: MessageType.AI_SETTINGS_MUTATION,
  };

  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message: scenarioPromptMessage,
      sender: contentSender,
    })
  ).toEqual({ authorized: false, reason: 'Unauthorized AI settings mutation sender' });
});

it('preauthorizes LLM session issuance and popup tab-route capability issuance senders', () => {
  const llmMessage = {
    egressAuthority: createContentAuthority(),
    purpose: 'content-ai-pick',
    type: MessageType.REQUEST_LLM_SESSION,
  };
  const popupMessage = {
    operation: MessageType.EXPORT_POPUP_PREVIEW,
    requestId: 'route-req-1',
    tabId: 7,
    type: MessageType.REQUEST_POPUP_TAB_ROUTE_CAPABILITY,
  };

  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message: llmMessage,
      sender: sender({ documentId: 'doc-1', frameId: 0, tabId: 7, url: CONTENT_URL }),
    })
  ).toEqual({ authorized: true });
  expect(hasPreauthorizedLlmSessionRequestMessage(llmMessage)).toBe(true);
  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message: popupMessage,
      sender: sender({ url: POPUP_URL }),
    })
  ).toEqual({ authorized: true });
  expect(hasPreauthorizedPopupTabRouteCapabilityRequestMessage(popupMessage)).toBe(true);
});

it('preauthorizes AI secret unlock starts only for LLM-capable senders', () => {
  const message = {
    operation: 'start',
    purpose: 'content-ai-pick',
    type: MessageType.AI_SECRET_UNLOCK,
  };

  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message,
      sender: sender({ documentId: 'doc-1', frameId: 0, tabId: 7, url: CONTENT_URL }),
    })
  ).toEqual(
    expect.objectContaining({
      authorized: true,
      preauthorization: expect.objectContaining({
        kind: 'background-owned-route',
        routeContext: expect.objectContaining({
          authorityFamily: 'ai-secret-unlock-authority',
          preauthorization: { kind: 'ai-secret-unlock-route' },
          senderClassification: 'content-tab-runtime',
        }),
      }),
    })
  );
  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message: { ...message },
      sender: sender({ url: CONTENT_URL }),
    })
  ).toEqual({ authorized: false, reason: 'Unauthorized AI secret unlock sender' });
});

it('authorizes page-access requests only from extension UI pages', () => {
  const message = {
    operation: 'read-status',
    type: MessageType.PAGE_ACCESS,
  };

  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message,
      sender: sender({ url: POPUP_URL }),
    })
  ).toEqual({ authorized: true });
  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message: { ...message },
      sender: sender({ url: SETTINGS_URL }),
    })
  ).toEqual({ authorized: true });
  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message: { ...message },
      sender: sender({ documentId: 'doc-1', frameId: 0, tabId: 7, url: CONTENT_URL }),
    })
  ).toEqual({ authorized: false, reason: 'Unauthorized page access sender' });
});

it('authorizes local data erasure only from the owned settings page', () => {
  const message = {
    includeAiProviderSecrets: false,
    preservePreferences: true,
    type: MessageType.ERASE_LOCAL_EXTENSION_DATA,
  };

  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message,
      sender: sender({ url: SETTINGS_URL }),
    })
  ).toEqual({ authorized: true });
  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message: { ...message },
      sender: sender({ url: POPUP_URL }),
    })
  ).toEqual({ authorized: false, reason: 'Unauthorized local data erasure sender' });
  expect(
    authorizeIPCMessage({
      kind: 'background-owned',
      message: { ...message },
      sender: sender({ documentId: 'doc-1', frameId: 0, tabId: 7, url: CONTENT_URL }),
    })
  ).toEqual({ authorized: false, reason: 'Unauthorized local data erasure sender' });
});

const productRequestId = '11111111-1111-4111-8111-111111111111';
const productGallery = 'chrome-extension://test/apps/extension/src/gallery/index.html';
const productCreate = {
  kind: 'workspace-create' as const,
  parentUrl: 'https://dav.test/root/',
  accountId: 'alice',
  authentication: { kind: 'bearer' as const, accessToken: 'private-token' },
};
const productReplica = {
  kind: 'replica-prepare' as const,
  selection: {
    rootKind: 'video-project' as const,
    rootId: 'project',
    operationId: 'operation',
    sourceDigest: 'a'.repeat(64),
  },
};

function authorizeProduct(
  command: SyncProductCommand,
  productSender: chrome.runtime.MessageSender
) {
  return authorizeIPCMessage({
    kind: 'background-owned',
    message: { type: MessageType.SYNC_PRODUCT_COMMAND, requestId: productRequestId, command },
    sender: productSender,
  });
}

it('authorizes product commands only for the document that owns each verb', () => {
  expect(authorizeProduct(productCreate, sender({ url: SETTINGS_URL }))).toEqual({
    authorized: true,
  });
  expect(authorizeProduct(productReplica, sender({ url: productGallery }))).toEqual({
    authorized: true,
  });
  for (const productSender of [sender({ url: SETTINGS_URL }), sender({ url: productGallery })]) {
    expect(authorizeProduct({ kind: 'status' }, productSender)).toEqual({ authorized: true });
    expect(
      authorizeProduct({ kind: 'catalog-refresh', bypassCache: false }, productSender)
    ).toEqual({ authorized: true });
  }
  expect(authorizeProduct(productCreate, sender({ url: productGallery }))).toEqual({
    authorized: false,
    reason: 'Sync product command refused',
  });
  expect(authorizeProduct(productReplica, sender({ url: SETTINGS_URL }))).toEqual({
    authorized: false,
    reason: 'Sync product command refused',
  });
});

it('rejects malformed product commands and untrusted or inactive product documents', () => {
  const senders: chrome.runtime.MessageSender[] = [
    sender({ url: CONTENT_URL, frameId: 0, tabId: 7 }),
    sender({ url: productGallery, frameId: 1 }),
    sender({ url: `${SETTINGS_URL}?aiUnlock=1` }),
    { ...sender({ url: SETTINGS_URL }), documentLifecycle: 'cached' },
  ];
  for (const productSender of senders) {
    expect(authorizeProduct({ kind: 'status' }, productSender)).toEqual({
      authorized: false,
      reason: 'Sync product command refused',
    });
  }
  expect(
    authorizeProduct(
      {
        ...productReplica,
        selection: { ...productReplica.selection, sourceDigest: 'invalid' },
      },
      sender({ url: productGallery })
    )
  ).toEqual({
    authorized: false,
    reason: 'Sync product command refused',
  });
});

function reviewSender(): chrome.runtime.MessageSender {
  const origin = 'chrome-extension://test';
  const page = {
    contextType: 'TAB',
    frameId: 0,
    tabId: 41,
    documentId: 'editor',
    documentUrl: REVIEW_URL,
    documentOrigin: origin,
  };
  vi.stubGlobal('chrome', { runtime: { id: 'test', getContexts: async () => [page] } });
  return {
    ...sender({ url: REVIEW_URL, frameId: 0, documentId: 'editor' }),
    tab: { id: 41, url: REVIEW_URL } as chrome.tabs.Tab,
    id: 'test',
    origin,
    documentLifecycle: 'active',
  };
}

it('rechecks the current Review document before each picker read and write', async () => {
  const owner = reviewSender();
  const actor = { ...owner, url: REVIEW_URL.split('?')[0]! };
  const mutation = {
    type: MessageType.AI_SETTINGS_MUTATION,
    operation: 'remember-scenario-selection',
    selection: { scenario: 'gallery-speech' },
  };
  const query = {
    type: MessageType.AI_SETTINGS_QUERY,
    operation: 'read-scenario-selection',
    scenario: 'gallery-speech',
  };
  const request = (message: typeof mutation | typeof query) =>
    authorizeBackgroundOwnedRouteMaybeAsync({ kind: 'background-owned', message, sender: actor });
  expect(await request(query)).toMatchObject({ authorized: true });
  expect(await request(mutation)).toEqual({ authorized: true });
  expect(hasPreauthorizedAiSettingsMutationMessage(mutation)).toBe(true);
  vi.stubGlobal('chrome', { runtime: { id: 'test', getContexts: async () => [] } });
  const stale = { ...mutation };
  expect(await request(query)).toMatchObject({ authorized: false });
  expect(await request(stale)).toMatchObject({ authorized: false });
  expect(hasPreauthorizedAiSettingsMutationMessage(stale)).toBe(false);
});

it.each([CONTENT_URL, REVIEW_URL])(
  'admits bounded picker maintenance without granting provider-edit authority for %s',
  async (url) => {
    const maintenance = {
      type: MessageType.AI_SETTINGS_MUTATION,
      operation: 'refresh-managed-catalogs',
    };
    const providerCheck = {
      type: MessageType.AI_SETTINGS_MUTATION,
      operation: 'refresh-provider-catalog',
      providerId: 'provider',
    };
    const contentSender = url === REVIEW_URL ? reviewSender() : sender({ url, tabId: 41 });
    expect(
      await authorizeBackgroundOwnedRouteMaybeAsync({
        kind: 'background-owned',
        message: maintenance,
        sender: contentSender,
      })
    ).toEqual({ authorized: true });
    expect(
      (
        await authorizeBackgroundOwnedRouteMaybeAsync({
          kind: 'background-owned',
          message: providerCheck,
          sender: contentSender,
        })
      ).authorized
    ).toBe(false);
    expect(
      (
        await authorizeBackgroundOwnedRouteMaybeAsync({
          kind: 'background-owned',
          message: maintenance,
          sender: sender({ url: SETTINGS_URL + '?aiUnlock=1', tabId: 41 }),
        })
      ).authorized
    ).toBe(false);
    expect(
      (
        await authorizeBackgroundOwnedRouteMaybeAsync({
          kind: 'background-owned',
          message: maintenance,
          sender: sender({ url: CONTENT_URL }),
        })
      ).authorized
    ).toBe(false);
  }
);

it.each([
  ['chrome-extension://test/apps/extension/src/editor/index.html', 41, 'image-generation', true],
  ['chrome-extension://test/apps/extension/src/editor/index.html', 41, 'image-editing', true],
  [
    'chrome-extension://test/apps/extension/src/editor/index.html?embedded=1',
    41,
    'image-editing',
    true,
  ],
  ['chrome-extension://test/apps/extension/src/editor/index.html', 41, 'page-edit', false],
  ['https://example.test/page', 41, 'image-generation', false],
  [
    'chrome-extension://foreign/apps/extension/src/editor/index.html',
    41,
    'image-generation',
    false,
  ],
  ['chrome-extension://test/apps/extension/src/gallery/index.html', 41, 'image-editing', false],
  [
    'chrome-extension://test/apps/extension/src/scenario-editor/index.html',
    41,
    'image-generation',
    false,
  ],
  [
    'chrome-extension://test/apps/extension/src/video-editor/index.html',
    41,
    'image-editing',
    false,
  ],
  ['https://example.test/page', 41, 'page-edit', true],
  ['https://example.test/page', 41, 'gallery-speech', false],
  [
    'chrome-extension://test/apps/extension/src/gallery/index.html',
    undefined,
    'gallery-speech',
    true,
  ],
  ['chrome-extension://test/apps/extension/src/gallery/index.html', 41, 'page-edit', false],
  [REVIEW_URL, 41, 'video-transcription', false],
  [REVIEW_URL, 41, 'video-speech', false],
  [REVIEW_URL, 41, 'video-text-edit', false],
  [REVIEW_URL, 41, 'gallery-transcription', true],
  [REVIEW_URL, 41, 'gallery-speech', true],
  [REVIEW_URL, 41, 'gallery-text-edit', true],
  [
    'chrome-extension://test/apps/extension/src/video-editor/index.html',
    41,
    'scenario-edit',
    false,
  ],
  [
    'chrome-extension://test/apps/extension/src/scenario-editor/index.html',
    undefined,
    'scenario-edit',
    true,
  ],
  [
    'chrome-extension://test/apps/extension/src/settings/index.html?aiUnlock=1',
    41,
    'page-edit',
    false,
  ],
] as const)(
  'scopes scenario selection reads and writes to %s and %s for %s',
  async (url, tabId, scenario, allowed) => {
    const selection = {
      scenario,
      modelId: 'model',
      providerId: 'provider',
      modelCode: 'exact-code',
      destinationBinding: VALID_CONTENT_HASH,
      source: 'explicit',
    };
    const mutation = {
      type: MessageType.AI_SETTINGS_MUTATION,
      operation: 'remember-scenario-selection',
      selection,
    };
    const query = {
      type: MessageType.AI_SETTINGS_QUERY,
      operation: 'read-scenario-selection',
      scenario,
    };
    const actor =
      url === REVIEW_URL
        ? reviewSender()
        : sender({ url, ...(tabId === undefined ? {} : { tabId }) });
    expect(
      (
        await authorizeBackgroundOwnedRouteMaybeAsync({
          kind: 'background-owned',
          message: mutation,
          sender: actor,
        })
      ).authorized
    ).toBe(allowed);
    expect(
      (
        await authorizeBackgroundOwnedRouteMaybeAsync({
          kind: 'background-owned',
          message: query,
          sender: actor,
        })
      ).authorized
    ).toBe(allowed);
  }
);

it.each([
  [SETTINGS_URL, true],
  [CONTENT_URL, false],
  [POPUP_URL, false],
  ['chrome-extension://test/apps/extension/src/gallery/index.html', false],
  [`${SETTINGS_URL}?aiUnlock=1`, false],
])('restricts provider enabled patches to ordinary Settings: %s', (url, allowed) => {
  const message = {
    type: MessageType.AI_SETTINGS_MUTATION,
    operation: 'set-provider-enabled',
    providerId: 'provider',
    providerIncarnation: 'incarnation',
    enabled: false,
  };
  expect(
    authorizeIPCMessage({ kind: 'background-owned', message, sender: sender({ url }) }).authorized
  ).toBe(allowed);
  expect(hasPreauthorizedAiSettingsMutationMessage(message)).toBe(allowed);
});

it('admits only the finite popup sync runtime verbs through the IPC kernel', () => {
  vi.stubGlobal('chrome', { runtime: { id: 'test' } });
  const popup = { id: 'test', url: POPUP_URL };
  for (const command of [{ kind: 'runtime-status' }, { kind: 'checkpoint-flush' }] as const)
    expect(authorizeProduct(command, popup)).toEqual({ authorized: true });
  for (const command of [
    { kind: 'status' },
    { kind: 'checkpoint-wake' },
    { kind: 'cache-status' },
    { kind: 'catalog-refresh', bypassCache: false },
  ] as const)
    expect(authorizeProduct(command, popup)).toEqual({
      authorized: false,
      reason: 'Sync product command refused',
    });
  for (const candidate of [
    { ...popup, id: 'other' },
    { ...popup, tab: { id: 1 } as chrome.tabs.Tab },
    { ...popup, url: POPUP_URL + '?fake=1' },
  ])
    expect(authorizeProduct({ kind: 'runtime-status' }, candidate)).toEqual({
      authorized: false,
      reason: 'Sync product command refused',
    });
});

it('keeps discovery and exact workspace selection exclusive to Settings', () => {
  const source = {
    kind: 'join' as const,
    identity: { incarnation: productRequestId, revision: 2 },
  };
  const authentication = { kind: 'bearer' as const, accessToken: 'private' };
  const commands: SyncProductCommand[] = [
    {
      kind: 'workspace-discover',
      rootUrl: 'https://dav.example/root/',
      accountId: 'account',
      authentication,
      previous: null,
    },
    {
      kind: 'workspace-join',
      source,
      prefix: 'Workspace/',
      expected: {
        spaceId: productRequestId,
        bootstrapId: productRequestId,
        fingerprint: 'a'.repeat(64),
      },
      authentication,
    },
    {
      kind: 'workspace-enroll',
      source,
      authentication,
      storagePolicy: { version: 1, mode: 'on-demand' },
    },
  ];
  vi.stubGlobal('chrome', { runtime: { id: 'test' } });
  for (const command of commands) {
    expect(authorizeProduct(command, sender({ url: SETTINGS_URL }))).toEqual({ authorized: true });
    for (const other of [
      sender({ url: productGallery }),
      { id: 'test', url: POPUP_URL },
      sender({ url: CONTENT_URL, tabId: 1, documentId: 'doc', frameId: 0 }),
    ])
      expect(authorizeProduct(command, other)).toEqual({
        authorized: false,
        reason: 'Sync product command refused',
      });
  }
});

it('keeps saved Scenario HTML preparation in the Gallery product boundary', () => {
  const command: SyncProductCommand = {
    kind: 'scenario-export-prepare',
    projectId: 'scenario',
    exportId: 'saved-html',
  };
  expect(authorizeProduct(command, sender({ url: productGallery }))).toEqual({ authorized: true });
  for (const candidate of [
    sender({ url: SETTINGS_URL }),
    sender({ url: CONTENT_URL, tabId: 1, frameId: 0, documentId: 'content' }),
    { id: 'test', url: POPUP_URL },
  ])
    expect(authorizeProduct(command, candidate)).toEqual({
      authorized: false,
      reason: 'Sync product command refused',
    });
});

it('keeps whole Library preparation in the Gallery product boundary', () => {
  const command: SyncProductCommand = {
    kind: 'library-backup-prepare',
    expected: { incarnation: '11111111-1111-4111-8111-111111111111', revision: 1 },
    options: {
      includeDrafts: false,
      includeSourceMetadata: true,
      includeTelemetry: true,
      includeWebSnapshots: true,
      scope: 'all',
    },
  };
  expect(authorizeProduct(command, sender({ url: productGallery }))).toEqual({ authorized: true });
  for (const candidate of [
    sender({ url: SETTINGS_URL }),
    sender({ url: CONTENT_URL, tabId: 1, frameId: 0, documentId: 'content' }),
    sender({ url: 'chrome-extension://test/apps/extension/src/editor/index.html' }),
    sender({ url: 'chrome-extension://test/apps/extension/src/scenario-editor/index.html' }),
    sender({ url: 'chrome-extension://test/apps/extension/src/video-editor/index.html' }),
    { id: 'test', url: POPUP_URL },
  ])
    expect(authorizeProduct(command, candidate)).toEqual({
      authorized: false,
      reason: 'Sync product command refused',
    });
});

it('refuses picker requests from an inactive or embedded editor even with a tab ID', async () => {
  const owner = reviewSender();
  for (const patch of [
    { frameId: 1 },
    { documentId: '' },
    { documentLifecycle: 'cached' as const },
    { url: REVIEW_URL.replace('workspaceId', 'project') },
  ]) {
    for (const message of [
      { type: MessageType.AI_SETTINGS_MUTATION, operation: 'refresh-managed-catalogs' },
      { type: MessageType.AI_SETTINGS_QUERY, operation: 'read-model-selection-bootstrap' },
    ])
      expect(
        (
          await authorizeBackgroundOwnedRouteMaybeAsync({
            kind: 'background-owned',
            message,
            sender: { ...owner, ...patch },
          })
        ).authorized
      ).toBe(false);
  }
});

it('allows model selection in Review without granting access to the page prompt', async () => {
  const sender = reviewSender();
  const query = async (operation: string) =>
    (
      await authorizeBackgroundOwnedRouteMaybeAsync({
        kind: 'background-owned',
        sender,
        message: {
          type: MessageType.AI_SETTINGS_QUERY,
          operation,
          ...(operation === 'read-chrome-ai-content-system-prompt' ? { modelId: 'model' } : {}),
        },
      })
    ).authorized;
  expect(await query('read-model-selection-bootstrap')).toBe(true);
  expect(await query('read-chrome-ai-content-system-prompt')).toBe(false);
});

it('keeps Desktop rendering exclusive to the active top-level Gallery document', () => {
  vi.stubGlobal('chrome', { runtime: { id: 'test' } });
  const gallery: chrome.runtime.MessageSender = {
    ...sender({ url: productGallery + '?review=1', tabId: 7, frameId: 0, documentId: 'gallery' }),
    id: 'test',
    origin: 'chrome-extension://test',
    documentLifecycle: 'active',
  };
  const request = {
    type: MessageType.NATIVE_APP_RENDER,
    requestId: productRequestId,
    action: { op: 'resume' },
  };
  const check = (actor: chrome.runtime.MessageSender, message = request) =>
    authorizeIPCMessage({ kind: 'background-owned', sender: actor, message });
  expect(check(gallery)).toMatchObject({
    authorized: true,
    preauthorization: {
      routeContext: {
        senderClassification: 'gallery-page',
        messageBinding: { requestId: productRequestId, type: MessageType.NATIVE_APP_RENDER },
      },
    },
  });
  const actors: chrome.runtime.MessageSender[] = [
    { ...gallery, id: 'another' },
    { ...gallery, documentId: '' },
    { ...gallery, frameId: 1 },
    { ...gallery, origin: 'https://other.example' },
    { ...gallery, documentLifecycle: 'cached' },
    { ...gallery, url: SETTINGS_URL },
    { ...gallery, url: REVIEW_URL },
    { ...gallery, url: POPUP_URL },
    { ...gallery, url: CONTENT_URL },
    { ...gallery, url: productGallery.replace('test/', 'foreign/') },
    { ...gallery, url: 'http://127.0.0.1/apps/extension/src/gallery/index.html' },
    { id: 'test', documentId: 'gallery', url: productGallery, frameId: 0 },
  ];
  for (const actor of actors) expect(check(actor).authorized).toBe(false);
  expect(check(gallery, { ...request, action: { op: 'prepare' } }).authorized).toBe(false);
  for (const type of [MessageType.NATIVE_APP_QUERY, MessageType.NATIVE_APP_MUTATION]) {
    const message = { type, requestId: productRequestId };
    expect(
      authorizeIPCMessage({ kind: 'background-owned', sender: gallery, message }).authorized
    ).toBe(false);
    expect(
      authorizeIPCMessage({
        kind: 'background-owned',
        sender: sender({ url: SETTINGS_URL }),
        message,
      }).authorized
    ).toBe(true);
  }
});

it('binds local pairing to active extension documents and server jobs to Gallery only', () => {
  vi.stubGlobal('chrome', { runtime: { id: 'test' } });
  const actor: chrome.runtime.MessageSender = {
    ...sender({ url: SETTINGS_URL, tabId: 7, frameId: 0, documentId: 'approved' }),
    id: 'test',
    origin: 'chrome-extension://test',
    documentLifecycle: 'active',
  };
  const pair = { op: 'pair', port: 3121 };
  const job = { op: 'render', action: { op: 'resume' } };
  const check = (from: chrome.runtime.MessageSender, action: typeof pair | typeof job) =>
    authorizeIPCMessage({
      kind: 'background-owned',
      sender: from,
      message: { type: MessageType.RENDER_SERVER, requestId: productRequestId, action },
    }).authorized;
  expect(check(actor, pair)).toBe(true);
  expect(check(actor, job)).toBe(false);
  const gallery = { ...actor, url: productGallery };
  expect(check(gallery, pair)).toBe(true);
  expect(check(gallery, job)).toBe(true);
  for (const change of [
    { url: POPUP_URL },
    { url: CONTENT_URL },
    { frameId: 1 },
    { id: 'other' },
    { origin: 'https://other.invalid' },
    { documentId: '' },
    { documentLifecycle: 'cached' as const },
  ]) {
    expect(check({ ...gallery, ...change }, pair)).toBe(false);
    expect(check({ ...gallery, ...change }, job)).toBe(false);
  }
  vi.unstubAllGlobals();
});
