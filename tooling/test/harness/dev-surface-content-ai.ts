import type { AIEditChange } from '@sniptale/runtime-contracts/dom-tree';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { stripRuntimeMessageFreshness } from '@sniptale/runtime-contracts/protocol/runtime-message-freshness';
import type { AiPrivacyProof } from '@sniptale/runtime-contracts/protocol/ai-privacy';
import {
  DEFAULT_GLOBAL_SYSTEM_PROMPT,
  DEFAULT_SCENARIO_EDITOR_SYSTEM_PROMPT,
} from '../../../apps/extension/src/composition/persistence/ai-settings/prompts.constants';
import {
  CONTENT_TEXT_MAX_CHARS,
  CONTENT_TEXT_PORT_NAME,
  parseContentTextClientMessage,
  parseContentTextServerMessage,
  type ContentTextServerMessage,
} from '../../../apps/extension/src/contracts/ai/content-text';
import type { AiEgressAuthority } from '../../../apps/extension/src/contracts/ai/egress-authority';
import type {
  AIModelSelectionBootstrapPayload,
  AIProviderSelectorEntry,
  AiSettingsMutationResponse,
  AiSettingsQueryResponse,
} from '../../../apps/extension/src/contracts/messaging/ai-settings-runtime';
import {
  processWithLlmMessageSchema,
  processWithLlmResponseSchema,
  requestLlmSessionMessageSchema,
} from '../../../apps/extension/src/contracts/messaging/contracts/llm-schemas';
import type {
  LlmSessionPurpose,
  ProcessWithLLMResponse,
  RequestLlmSessionResponse,
} from '../../../apps/extension/src/contracts/messaging/llm';
import type { AIModel } from '../../../apps/extension/src/contracts/settings';
import {
  isAIPersistedScenario,
  type AIModelCapabilities,
  type AIPersistedScenario,
  type AIScenarioSelection,
} from '../../../apps/extension/src/contracts/settings/ai-catalog';
import {
  createAiPayloadHash,
  type LlmPrivacyPayload,
} from '../../../apps/extension/src/features/ai/privacy';
import { ChromeEvent } from './browser-mocks/browser-mocks.shared';
import type { RuntimeResponseOverride } from './browser-mocks/browser-mocks.types';

export const CONTENT_DEV_AI_SCENARIOS = ['success', 'slow', 'error', 'empty'] as const;
export type ContentDevAiScenario = (typeof CONTENT_DEV_AI_SCENARIOS)[number];

export interface ContentDevAiTimingOptions {
  successDelayMs?: number;
  slowDelayMs?: number;
  errorDelayMs?: number;
  slowProgressIntervalMs?: number;
}

export interface ContentDevAiState {
  scenario: ContentDevAiScenario;
  requestCount: number;
  cancelledCount: number;
  lastPrompt: string | null;
  lastMode: 'text' | 'structured' | null;
}

export interface ContentDevAiRuntimeController {
  responses: Record<string, RuntimeResponseOverride>;
  createTextRewritePort: () => chrome.runtime.Port;
  getState: () => ContentDevAiState;
  setScenario: (scenario: ContentDevAiScenario) => void;
  reset: () => void;
}

type RuntimeWithConnect = {
  connect?: (connectInfo?: chrome.runtime.ConnectInfo) => chrome.runtime.Port;
};

type ChromeGlobalHost = {
  chrome?: {
    runtime?: RuntimeWithConnect;
  };
};

interface IssuedLlmSession {
  authority: AiEgressAuthority;
  consumed: boolean;
  purpose: LlmSessionPurpose;
}

interface ActiveTextPortRequest {
  progressTimer: ReturnType<typeof setInterval> | null;
  settled: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

const DEV_AI_PROVIDER_ID = '10000000-0000-4000-8000-000000000001';
const DEV_AI_PROVIDER_INCARNATION = 'dev-sandbox-incarnation-1';
const DEV_AI_DESTINATION_BINDING = `sha256:${'1'.repeat(64)}`;
const DEV_AI_OBSERVED_AT = 1_700_000_000_000;

const DEFAULT_TIMING: Required<ContentDevAiTimingOptions> = {
  successDelayMs: 120,
  slowDelayMs: 2_500,
  errorDelayMs: 120,
  slowProgressIntervalMs: 500,
};

const TEXT_CAPABILITIES: AIModelCapabilities = {
  operations: { text: 'supported' },
  input: { text: 'supported' },
  output: { text: 'supported' },
  features: { 'structured-output': 'supported' },
  contextWindow: 128_000,
  maxOutputTokens: 4_096,
};

const wrappedConnects = new WeakSet<NonNullable<RuntimeWithConnect['connect']>>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNonEmptyString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function waitMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Parses deterministic sandbox scenario from `?ai=success|slow|error|empty`. */
export function parseContentDevAiScenario(search: string): ContentDevAiScenario {
  const value = new URLSearchParams(search).get('ai');
  return CONTENT_DEV_AI_SCENARIOS.find((candidate) => candidate === value) ?? 'success';
}

function createSandboxCatalog(): { models: AIModel[]; providers: AIProviderSelectorEntry[] } {
  const provider: AIProviderSelectorEntry = {
    id: DEV_AI_PROVIDER_ID,
    name: 'Local AI Sandbox',
    connectionType: 'openai-compatible',
    createdAt: DEV_AI_OBSERVED_AT,
    hasStoredApiKey: false,
    incarnation: DEV_AI_PROVIDER_INCARNATION,
    enabled: true,
    management: 'automatic',
    destinationKind: 'local-custom',
    destinationBinding: DEV_AI_DESTINATION_BINDING,
  };

  const models: AIModel[] = [
    {
      id: '10000000-0000-4000-8000-000000000002',
      providerId: DEV_AI_PROVIDER_ID,
      modelCode: 'sandbox-text-fast',
      displayName: 'Sandbox Text Fast (Mock)',
      enabled: true,
      source: 'catalog',
      propertySource: 'catalog',
      operation: 'text',
      capabilities: TEXT_CAPABILITIES,
      catalog: {
        displayName: 'Sandbox Text Fast (Mock)',
        lifecycle: 'active',
        observedAt: DEV_AI_OBSERVED_AT,
        capabilities: TEXT_CAPABILITIES,
      },
    },
    {
      id: '10000000-0000-4000-8000-000000000003',
      providerId: DEV_AI_PROVIDER_ID,
      modelCode: 'sandbox-text-structured',
      displayName: 'Sandbox Structured Editor (Mock)',
      enabled: true,
      source: 'catalog',
      propertySource: 'catalog',
      operation: 'text',
      capabilities: TEXT_CAPABILITIES,
      catalog: {
        displayName: 'Sandbox Structured Editor (Mock)',
        lifecycle: 'active',
        observedAt: DEV_AI_OBSERVED_AT,
        capabilities: TEXT_CAPABILITIES,
      },
    },
  ];

  return { models, providers: [provider] };
}

function maskNumericRuns(value: string): string {
  const isDigit = (char: string | undefined) => char !== undefined && char >= '0' && char <= '9';
  let result = '';
  for (let index = 0; index < value.length;) {
    if (!isDigit(value[index])) {
      result += value[index++];
      continue;
    }
    result += '****';
    index += 1;
    while (
      isDigit(value[index]) ||
      ((value[index] === '.' || value[index] === ',') && isDigit(value[index + 1]))
    )
      index += 1;
  }
  return result;
}

/** Deterministic plain-text synthesis that stays within CONTENT_TEXT_MAX_CHARS. */
export function synthesizeContentDevAiText(sourceText: string, prompt: string): string {
  const trimmedSource = sourceText.trim();
  const normalizedPrompt = prompt.trim().toLowerCase();
  let nextText: string;

  if (/(?:anonymiz|mask|redact|аноним|скрой|зв[её]здоч)/u.test(normalizedPrompt)) {
    const masked = maskNumericRuns(
      trimmedSource
        .split(/(\s+)/u)
        .map((token) => (token.includes('@') && token.includes('.') ? '****@****' : token))
        .join('')
    );
    nextText = masked === trimmedSource ? `${trimmedSource} [****]` : masked;
  } else if (/(?:uppercase|caps|заглавн|прописн)/u.test(normalizedPrompt)) {
    nextText = trimmedSource.toUpperCase();
  } else if (/(?:shorten|concise|brief|короч|кратк|сократ)/u.test(normalizedPrompt)) {
    const compact = trimmedSource.split(/[.!?]/u)[0]?.trim() ?? trimmedSource;
    const clipped = compact.length > 48 ? `${compact.slice(0, 45).trimEnd()}...` : compact;
    nextText = clipped === trimmedSource ? `${clipped} (concise)` : clipped;
  } else if (/(?:translate|перевед)/u.test(normalizedPrompt)) {
    const tag = /(?:русск|russian)/u.test(normalizedPrompt) ? '[RU]' : '[EN]';
    nextText = `${tag} ${trimmedSource}`;
  } else if (/(?:formal|business|официальн|делов)/u.test(normalizedPrompt)) {
    nextText = `Formalized: ${trimmedSource}`;
  } else if (/(?:emoji|эмодзи)/u.test(normalizedPrompt)) {
    nextText = `✨ ${trimmedSource} ✅`;
  } else {
    const hint = prompt.trim().replace(/\s+/gu, ' ').slice(0, 36);
    nextText = `${trimmedSource} [${hint}]`;
  }

  if (nextText === trimmedSource) {
    nextText = `${trimmedSource} (edited)`;
  }
  return nextText.slice(0, CONTENT_TEXT_MAX_CHARS);
}

function buildStructuredChangesFromJsonData(jsonData: string, prompt: string): AIEditChange[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonData);
  } catch {
    return [];
  }
  if (!isRecord(parsed)) return [];

  const changes: AIEditChange[] = [];

  if (Array.isArray(parsed['f'])) {
    for (const rawField of parsed['f']) {
      if (!isRecord(rawField)) continue;
      const fieldId = readNonEmptyString(rawField, 'id');
      const fieldName = readNonEmptyString(rawField, 'n');
      const currentValue = typeof rawField['c'] === 'string' ? rawField['c'] : null;
      if (!fieldId || !fieldName || currentValue === null) continue;
      changes.push({
        type: 'field',
        fieldId,
        fieldName,
        newValue: synthesizeContentDevAiText(currentValue || fieldName, prompt),
      });
    }
  }

  if (Array.isArray(parsed['t'])) {
    for (const rawTable of parsed['t']) {
      if (!isRecord(rawTable) || !Array.isArray(rawTable['r'])) continue;
      for (const rawRow of rawTable['r']) {
        if (!isRecord(rawRow)) continue;
        const rowId = readNonEmptyString(rawRow, 'id');
        const rowData = isRecord(rawRow['d']) ? rawRow['d'] : null;
        const editableColumns = isRecord(rawRow['new']) ? rawRow['new'] : rowData;
        if (!rowId || !rowData || !editableColumns) continue;

        const columnEdits: Record<string, string> = {};
        for (const columnName of Object.keys(editableColumns)) {
          const currentCell = rowData[columnName];
          if (typeof currentCell !== 'string' || currentCell.trim().length === 0) continue;
          columnEdits[columnName] = synthesizeContentDevAiText(currentCell, prompt);
        }
        if (Object.keys(columnEdits).length > 0) {
          changes.push({ type: 'tableRow', rowId, columnEdits });
        }
      }
    }
  }

  return changes;
}

/**
 * Local contract-faithful AI runtime and port mock for the content-preparation dev surface.
 * Validates session tokens, egress authority, and privacy proofs without network or API keys.
 */
export function createContentDevAiRuntimeController(options?: {
  scenario?: ContentDevAiScenario;
  now?: () => number;
  timing?: ContentDevAiTimingOptions;
}): ContentDevAiRuntimeController {
  const now = options?.now ?? (() => Date.now());
  const timing: Required<ContentDevAiTimingOptions> = {
    ...DEFAULT_TIMING,
    ...options?.timing,
  };
  const initialScenario: ContentDevAiScenario =
    options?.scenario ??
    (typeof location !== 'undefined' ? parseContentDevAiScenario(location.search) : 'success');

  const state: ContentDevAiState = {
    scenario: initialScenario,
    requestCount: 0,
    cancelledCount: 0,
    lastPrompt: null,
    lastMode: null,
  };

  let sessionSeq = 0;
  const issuedSessions = new Map<string, IssuedLlmSession>();
  const rememberedSelections = new Map<AIPersistedScenario, AIScenarioSelection>();

  const getActiveCatalog = () =>
    state.scenario === 'empty' ? { models: [], providers: [] } : createSandboxCatalog();

  const createModelSelectionBootstrap = (): AIModelSelectionBootstrapPayload => {
    const catalog = getActiveCatalog();
    return {
      chromeAiEnabled: false,
      globalSystemPrompt: DEFAULT_GLOBAL_SYSTEM_PROMPT,
      models: catalog.models,
      providers: catalog.providers,
    };
  };

  const handleAiSettingsQuery = (message: unknown): AiSettingsQueryResponse => {
    if (!isRecord(message)) {
      return { success: false, error: 'Invalid AI settings query.' };
    }
    const operation = readNonEmptyString(message, 'operation');
    switch (operation) {
      case 'read-model-selection-bootstrap':
        return { success: true, modelSelection: createModelSelectionBootstrap() };
      case 'read-scenario-selection': {
        const scenario = message['scenario'];
        if (state.scenario === 'empty' || !isAIPersistedScenario(scenario)) {
          return { success: true, scenarioSelection: null };
        }
        return {
          success: true,
          scenarioSelection: rememberedSelections.get(scenario) ?? null,
        };
      }
      case 'read-chrome-ai-content-system-prompt':
        return { success: true, systemPrompt: DEFAULT_GLOBAL_SYSTEM_PROMPT };
      case 'read-scenario-editor-system-prompt':
        return { success: true, scenarioEditorSystemPrompt: DEFAULT_SCENARIO_EDITOR_SYSTEM_PROMPT };
      default:
        return {
          success: false,
          error: 'Unsupported AI settings query in content-preparation sandbox.',
        };
    }
  };

  const handleAiSettingsMutation = (message: unknown): AiSettingsMutationResponse => {
    if (!isRecord(message)) {
      return { success: false, error: 'Invalid AI settings mutation.' };
    }
    const operation = readNonEmptyString(message, 'operation');
    if (operation === 'refresh-managed-catalogs') {
      return { success: true, result: 'accepted' };
    }
    if (operation === 'read-secret-protection-status') {
      return {
        success: true,
        secretProtectionStatus: {
          isEnabled: false,
          isUnlocked: true,
          mode: 'transparent',
          participants: { ai: false, webdav: false },
        },
      };
    }
    if (operation === 'remember-scenario-selection') {
      const selection = message['selection'];
      if (!isRecord(selection)) {
        return { success: false, error: 'Missing scenario selection payload.' };
      }
      const scenario = selection['scenario'];
      const modelId = readNonEmptyString(selection, 'modelId');
      const providerId = readNonEmptyString(selection, 'providerId');
      const modelCode = readNonEmptyString(selection, 'modelCode');
      const source = selection['source'];
      if (
        !isAIPersistedScenario(scenario) ||
        !modelId ||
        !providerId ||
        !modelCode ||
        (source !== 'explicit' && source !== 'initial')
      ) {
        return { success: false, error: 'Invalid scenario selection payload.' };
      }
      const catalog = getActiveCatalog();
      const model = catalog.models.find(
        (entry) =>
          entry.id === modelId && entry.providerId === providerId && entry.modelCode === modelCode
      );
      const provider = catalog.providers.find((entry) => entry.id === providerId);
      if (!model || !provider) {
        return { success: false, error: 'Selected model is unavailable in sandbox catalog.' };
      }
      rememberedSelections.set(scenario, {
        displayName: model.displayName,
        modelCode: model.modelCode,
        modelId: model.id,
        providerId: provider.id,
        providerIncarnation: provider.incarnation ?? DEV_AI_PROVIDER_INCARNATION,
        selectedAt: now(),
        source,
      });
      return { success: true, result: 'accepted' };
    }
    return {
      success: false,
      error: 'Unsupported AI settings mutation in content-preparation sandbox.',
    };
  };

  const handleRequestLlmSession = (message: unknown): RequestLlmSessionResponse => {
    const parsed = requestLlmSessionMessageSchema.safeParse(stripRuntimeMessageFreshness(message));
    if (!parsed.success) {
      return { success: false, error: 'Invalid LLM session request.' };
    }
    if (parsed.data.egressAuthority.purpose !== parsed.data.purpose) {
      return { success: false, error: 'LLM egress authority purpose mismatch.' };
    }
    const token = `dev-llm-session-${++sessionSeq}-${now().toString(36)}`;
    issuedSessions.set(token, {
      authority: parsed.data.egressAuthority,
      consumed: false,
      purpose: parsed.data.purpose,
    });
    return { success: true, token };
  };

  const consumeContentAiSession = async (args: {
    token: string;
    payload: LlmPrivacyPayload;
    privacyProof: AiPrivacyProof;
  }): Promise<{ ok: true } | { ok: false; error: string }> => {
    const session = issuedSessions.get(args.token);
    if (!session || session.consumed || session.purpose !== 'content-ai-pick') {
      return { ok: false, error: 'Invalid or already consumed LLM session token.' };
    }
    if (session.authority.purpose !== 'content-ai-pick') {
      return { ok: false, error: 'LLM session egress authority purpose mismatch.' };
    }
    if (!args.privacyProof.userInitiatedAiExtraction) {
      return { ok: false, error: 'AI request requires explicit user initiated extraction.' };
    }
    const expectedHash = await createAiPayloadHash(args.payload);
    if (
      args.privacyProof.payloadHash !== expectedHash ||
      session.authority.payloadHash !== expectedHash ||
      args.privacyProof.captureMode !== session.authority.captureMode ||
      args.privacyProof.riskClass !== session.authority.riskClass
    ) {
      return { ok: false, error: 'AI privacy proof and egress authority binding mismatch.' };
    }
    session.consumed = true;
    return { ok: true };
  };

  const handleProcessWithLlm = async (message: unknown): Promise<ProcessWithLLMResponse> => {
    const parsed = processWithLlmMessageSchema.safeParse(stripRuntimeMessageFreshness(message));
    if (!parsed.success) {
      return { success: false, error: 'Invalid PROCESS_WITH_LLM message contract.' };
    }
    const payload: LlmPrivacyPayload = {
      ...(parsed.data.jsonData === undefined ? {} : { jsonData: parsed.data.jsonData }),
      ...(parsed.data.markdownData === undefined ? {} : { markdownData: parsed.data.markdownData }),
    };
    const verification = await consumeContentAiSession({
      token: parsed.data.llmSessionToken,
      payload,
      privacyProof: parsed.data.privacyProof,
    });
    if (!verification.ok) {
      return { success: false, error: verification.error };
    }
    if (state.scenario === 'empty') {
      return { success: false, error: 'No AI models are available in the empty sandbox scenario.' };
    }
    const catalog = getActiveCatalog();
    if (parsed.data.modelId && !catalog.models.some((model) => model.id === parsed.data.modelId)) {
      return { success: false, error: 'Selected model is unavailable in sandbox catalog.' };
    }

    state.requestCount += 1;
    state.lastPrompt = parsed.data.prompt;
    state.lastMode = 'structured';

    const delayMs =
      state.scenario === 'slow'
        ? timing.slowDelayMs
        : state.scenario === 'error'
          ? timing.errorDelayMs
          : timing.successDelayMs;
    await waitMs(delayMs);

    if (state.scenario === 'error') {
      return processWithLlmResponseSchema.parse({
        success: false,
        error: 'Simulated AI provider error in content-preparation sandbox.',
      });
    }

    const changes = parsed.data.jsonData
      ? buildStructuredChangesFromJsonData(parsed.data.jsonData, parsed.data.prompt)
      : [];
    return processWithLlmResponseSchema.parse({
      success: true,
      changes,
    });
  };

  const createTextRewritePort = (): chrome.runtime.Port => {
    const onDisconnect = new ChromeEvent<[chrome.runtime.Port]>();
    const onMessage = new ChromeEvent<[unknown, chrome.runtime.Port]>();
    const activeRequests = new Map<string, ActiveTextPortRequest>();
    let disconnected = false;

    const clearRequestTimers = (entry: ActiveTextPortRequest) => {
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      if (entry.progressTimer !== null) {
        clearInterval(entry.progressTimer);
        entry.progressTimer = null;
      }
    };

    const emit = (message: ContentTextServerMessage) => {
      if (disconnected) return;
      const validated = parseContentTextServerMessage(message);
      if (!validated) return;
      onMessage.emit(validated, port);
    };

    const handleStart = async (
      start: Extract<
        NonNullable<ReturnType<typeof parseContentTextClientMessage>>,
        { type: 'start' }
      >
    ) => {
      const entry: ActiveTextPortRequest = {
        progressTimer: null,
        settled: false,
        timer: null,
      };
      activeRequests.set(start.requestId, entry);

      const finishWith = (message: ContentTextServerMessage) => {
        if (entry.settled || disconnected) return;
        entry.settled = true;
        clearRequestTimers(entry);
        activeRequests.delete(start.requestId);
        emit(message);
      };

      if (state.scenario === 'empty') {
        finishWith({
          type: 'failure',
          requestId: start.requestId,
          code: 'model-unavailable',
        });
        return;
      }

      const catalog = getActiveCatalog();
      const model = catalog.models.find(
        (candidate) =>
          candidate.id === start.modelId &&
          candidate.providerId === start.approvedProviderId &&
          candidate.modelCode === start.approvedModelCode
      );
      const provider = catalog.providers.find(
        (candidate) =>
          candidate.id === start.approvedProviderId &&
          candidate.destinationBinding === start.approvedDestination
      );
      if (!model || !provider) {
        finishWith({
          type: 'failure',
          requestId: start.requestId,
          code: 'unauthorized',
        });
        return;
      }

      const verification = await consumeContentAiSession({
        token: start.llmSessionToken,
        payload: { markdownData: start.text },
        privacyProof: start.privacyProof,
      });
      if (entry.settled || disconnected) return;
      if (!verification.ok) {
        finishWith({
          type: 'failure',
          requestId: start.requestId,
          code: 'unauthorized',
        });
        return;
      }

      state.requestCount += 1;
      state.lastPrompt = start.prompt;
      state.lastMode = 'text';

      emit({ type: 'progress', requestId: start.requestId });

      const activeScenario = state.scenario;
      const delayMs =
        activeScenario === 'slow'
          ? timing.slowDelayMs
          : activeScenario === 'error'
            ? timing.errorDelayMs
            : timing.successDelayMs;

      if (activeScenario === 'slow' && timing.slowProgressIntervalMs > 0) {
        entry.progressTimer = setInterval(() => {
          if (!entry.settled && !disconnected) {
            emit({ type: 'progress', requestId: start.requestId });
          }
        }, timing.slowProgressIntervalMs);
      }

      entry.timer = setTimeout(() => {
        if (activeScenario === 'error') {
          finishWith({
            type: 'failure',
            requestId: start.requestId,
            code: 'provider-failed',
            failureReason: 'service-error',
          });
          return;
        }
        finishWith({
          type: 'result',
          requestId: start.requestId,
          text: synthesizeContentDevAiText(start.text, start.prompt),
        });
      }, delayMs);
    };

    const port = {
      name: CONTENT_TEXT_PORT_NAME,
      onDisconnect,
      onMessage,
      postMessage: (raw: unknown) => {
        if (disconnected) return;
        const parsed = parseContentTextClientMessage(raw);
        if (!parsed) {
          if (isRecord(raw)) {
            const requestId = readNonEmptyString(raw, 'requestId');
            if (requestId) {
              queueMicrotask(() => {
                emit({ type: 'failure', requestId, code: 'invalid-request' });
              });
            }
          }
          return;
        }

        if (parsed.type === 'keepalive') {
          const existing = activeRequests.get(parsed.requestId);
          if (existing && !existing.settled) {
            queueMicrotask(() => {
              if (!existing.settled && !disconnected) {
                emit({ type: 'progress', requestId: parsed.requestId });
              }
            });
          }
          return;
        }

        if (parsed.type === 'cancel') {
          const existing = activeRequests.get(parsed.requestId);
          if (existing && !existing.settled) {
            existing.settled = true;
            clearRequestTimers(existing);
            activeRequests.delete(parsed.requestId);
            state.cancelledCount += 1;
            queueMicrotask(() => {
              emit({ type: 'failure', requestId: parsed.requestId, code: 'cancelled' });
            });
          }
          return;
        }

        void handleStart(parsed);
      },
      disconnect: () => {
        if (disconnected) return;
        disconnected = true;
        for (const entry of activeRequests.values()) {
          entry.settled = true;
          clearRequestTimers(entry);
        }
        activeRequests.clear();
        onDisconnect.emit(port);
      },
    } as chrome.runtime.Port;

    return port;
  };

  const responses: Record<string, RuntimeResponseOverride> = {
    [MessageType.AI_SETTINGS_QUERY]: handleAiSettingsQuery,
    [MessageType.AI_SETTINGS_MUTATION]: handleAiSettingsMutation,
    [MessageType.REQUEST_LLM_SESSION]: handleRequestLlmSession,
    [MessageType.PROCESS_WITH_LLM]: handleProcessWithLlm,
  };

  return {
    responses,
    createTextRewritePort,
    getState: () => ({ ...state }),
    setScenario: (scenario) => {
      state.scenario = scenario;
      if (scenario === 'empty') {
        rememberedSelections.clear();
      }
    },
    reset: () => {
      state.scenario = initialScenario;
      state.requestCount = 0;
      state.cancelledCount = 0;
      state.lastPrompt = null;
      state.lastMode = null;
      issuedSessions.clear();
      rememberedSelections.clear();
    },
  };
}

/** Wraps chrome.runtime.connect for CONTENT_TEXT_PORT_NAME only, delegating all other ports. */
export function installContentDevAiTextPortMock(
  resolveController: () => ContentDevAiRuntimeController | null,
  host: ChromeGlobalHost = globalThis as ChromeGlobalHost
): void {
  const runtime = host.chrome?.runtime;
  if (!runtime || typeof runtime.connect !== 'function') return;
  const baseConnect = runtime.connect;
  if (wrappedConnects.has(baseConnect)) return;

  const wrappedConnect = (connectInfo?: chrome.runtime.ConnectInfo): chrome.runtime.Port => {
    if (connectInfo?.name === CONTENT_TEXT_PORT_NAME) {
      const controller = resolveController();
      if (controller) {
        return controller.createTextRewritePort();
      }
    }
    return baseConnect.call(runtime, connectInfo);
  };
  wrappedConnects.add(wrappedConnect);

  Object.defineProperty(runtime, 'connect', {
    configurable: true,
    writable: true,
    value: wrappedConnect,
  });
}
