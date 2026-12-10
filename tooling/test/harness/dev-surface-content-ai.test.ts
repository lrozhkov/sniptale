import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { SHA256_DIGEST_PATTERN } from '@sniptale/runtime-contracts/protocol/digest';
import { attachRuntimeMessageFreshness } from '@sniptale/platform/security/runtime-message-freshness';
import { describe, expect, it, vi } from 'vitest';
import {
  CONTENT_TEXT_PORT_NAME,
  parseContentTextServerMessage,
  type ContentTextServerMessage,
} from '../../../apps/extension/src/contracts/ai/content-text';
import type {
  AIModelSelectionBootstrapPayload,
  AiSettingsMutationResponse,
  AiSettingsQueryResponse,
} from '../../../apps/extension/src/contracts/messaging/ai-settings-runtime';
import { processWithLlmResponseSchema } from '../../../apps/extension/src/contracts/messaging/contracts/llm-schemas';
import { aiSettingsQueryResponseSchema } from '../../../apps/extension/src/contracts/messaging/contracts/ai-settings-schemas';
import type {
  ProcessWithLLMResponse,
  RequestLlmSessionResponse,
} from '../../../apps/extension/src/contracts/messaging/llm';
import { supportsAIScenarioModel } from '../../../apps/extension/src/contracts/settings/model-operation';
import { createContentAiEgressAuthority } from '../../../apps/extension/src/features/ai/egress-authority';
import { createAiPrivacyProof } from '../../../apps/extension/src/features/ai/privacy';
import { resolveAIScenarioModel } from '../../../apps/extension/src/features/ai/selection';
import { isRuntimeResponseOverrideHandler } from './browser-mocks/browser-mocks.types';
import {
  createContentDevAiRuntimeController,
  installContentDevAiTextPortMock,
  parseContentDevAiScenario,
  synthesizeContentDevAiText,
  type ContentDevAiRuntimeController,
} from './dev-surface-content-ai';

async function invokeAi<T>(
  controller: ContentDevAiRuntimeController,
  message: { type: string } & Record<string, unknown>
): Promise<T> {
  const override = controller.responses[message.type];
  expect(override).toBeDefined();
  const result = isRuntimeResponseOverrideHandler(override) ? await override(message) : override;
  return result as T;
}

async function readBootstrap(
  controller: ContentDevAiRuntimeController
): Promise<AIModelSelectionBootstrapPayload> {
  const res = await invokeAi<AiSettingsQueryResponse>(controller, {
    type: MessageType.AI_SETTINGS_QUERY,
    operation: 'read-model-selection-bootstrap',
  });
  expect(res.success).toBe(true);
  expect(aiSettingsQueryResponseSchema.safeParse(res).success).toBe(true);
  expect(res.modelSelection).toBeDefined();
  return res.modelSelection!;
}

async function issueTextSession(
  controller: ContentDevAiRuntimeController,
  text: string,
  userInitiatedAiExtraction = true
) {
  const payload = { markdownData: text };
  const privacyProof = await createAiPrivacyProof({
    captureMode: 'selected_editable',
    payload,
    riskClass: 'safe_text',
    sourceOrigin: 'http://127.0.0.1:4188',
    userInitiatedAiExtraction,
  });
  const egressAuthority = await createContentAiEgressAuthority({ payload, privacyProof });
  const sessionRes = await invokeAi<RequestLlmSessionResponse>(
    controller,
    attachRuntimeMessageFreshness({
      type: MessageType.REQUEST_LLM_SESSION,
      purpose: 'content-ai-pick',
      egressAuthority,
    })
  );
  expect(sessionRes.success).toBe(true);
  expect(sessionRes.token).toBeTruthy();
  return { egressAuthority, privacyProof, token: sessionRes.token! };
}

describe('dev-surface-content-ai', () => {
  it('parses deterministic ?ai scenario query values and defaults to success', () => {
    expect(parseContentDevAiScenario('?mode=quick-edit&ai=success')).toBe('success');
    expect(parseContentDevAiScenario('?mode=quick-edit&ai=slow')).toBe('slow');
    expect(parseContentDevAiScenario('?mode=quick-edit&ai=error')).toBe('error');
    expect(parseContentDevAiScenario('?mode=quick-edit&ai=empty')).toBe('empty');
    expect(parseContentDevAiScenario('?mode=quick-edit&ai=unknown')).toBe('success');
    expect(parseContentDevAiScenario('')).toBe('success');
  });

  it('serves a contract-valid local model catalog, persists scenario selection, and supports empty mode', async () => {
    const controller = createContentDevAiRuntimeController({
      scenario: 'success',
      now: () => 1_700_000_000_000,
    });
    const bootstrap = await readBootstrap(controller);
    expect(bootstrap.chromeAiEnabled).toBe(false);
    expect(bootstrap.providers).toHaveLength(1);
    expect(bootstrap.models.length).toBeGreaterThanOrEqual(2);

    const provider = bootstrap.providers[0]!;
    expect(provider.hasStoredApiKey).toBe(false);
    expect(provider.destinationKind).toBe('local-custom');
    expect(provider.destinationBinding).toMatch(SHA256_DIGEST_PATTERN);

    for (const model of bootstrap.models) {
      expect(supportsAIScenarioModel(model, provider, 'page-edit')).toBe(true);
      expect(supportsAIScenarioModel(model, provider, 'page-extract')).toBe(true);
    }

    const initialSelection = await invokeAi<AiSettingsQueryResponse>(controller, {
      type: MessageType.AI_SETTINGS_QUERY,
      operation: 'read-scenario-selection',
      scenario: 'page-edit',
    });
    expect(initialSelection).toEqual({ success: true, scenarioSelection: null });

    const resolved = resolveAIScenarioModel({
      scenario: 'page-edit',
      models: bootstrap.models,
      providers: bootstrap.providers,
      selection: initialSelection.scenarioSelection ?? null,
    });
    expect(resolved.status).toBe('initial');
    expect(resolved.modelId).toBeTruthy();

    const chosen = bootstrap.models[1]!;
    const rememberRes = await invokeAi<AiSettingsMutationResponse>(controller, {
      type: MessageType.AI_SETTINGS_MUTATION,
      operation: 'remember-scenario-selection',
      selection: {
        scenario: 'page-edit',
        modelId: chosen.id,
        providerId: provider.id,
        modelCode: chosen.modelCode,
        destinationBinding: provider.destinationBinding,
        source: 'explicit',
      },
    });
    expect(rememberRes).toEqual({ success: true, result: 'accepted' });

    const remembered = await invokeAi<AiSettingsQueryResponse>(controller, {
      type: MessageType.AI_SETTINGS_QUERY,
      operation: 'read-scenario-selection',
      scenario: 'page-edit',
    });
    expect(remembered.success).toBe(true);
    expect(remembered.scenarioSelection).toMatchObject({
      modelId: chosen.id,
      modelCode: chosen.modelCode,
      providerId: provider.id,
      providerIncarnation: provider.incarnation,
      source: 'explicit',
    });

    const refreshRes = await invokeAi<AiSettingsMutationResponse>(controller, {
      type: MessageType.AI_SETTINGS_MUTATION,
      operation: 'refresh-managed-catalogs',
    });
    expect(refreshRes).toEqual({ success: true, result: 'accepted' });

    const emptyController = createContentDevAiRuntimeController({ scenario: 'empty' });
    const emptyBootstrap = await readBootstrap(emptyController);
    expect(emptyBootstrap.models).toEqual([]);
    expect(emptyBootstrap.providers).toEqual([]);
    const emptyRemember = await invokeAi<AiSettingsMutationResponse>(emptyController, {
      type: MessageType.AI_SETTINGS_MUTATION,
      operation: 'remember-scenario-selection',
      selection: {
        scenario: 'page-edit',
        modelId: chosen.id,
        providerId: provider.id,
        modelCode: chosen.modelCode,
        source: 'explicit',
      },
    });
    expect(emptyRemember.success).toBe(false);
  });

  it(
    'runs inline text rewrite over CONTENT_TEXT_PORT_NAME with proof verification, ' +
      'error, empty, and cancellation',
    async () => {
      const controller = createContentDevAiRuntimeController({
        scenario: 'success',
        timing: {
          successDelayMs: 10,
          slowDelayMs: 180,
          errorDelayMs: 10,
          slowProgressIntervalMs: 30,
        },
      });
      const otherPort = { name: 'other-port' } as chrome.runtime.Port;
      const baseConnect = vi.fn(() => otherPort);
      const host = { chrome: { runtime: { connect: baseConnect } } };

      installContentDevAiTextPortMock(() => controller, host);
      installContentDevAiTextPortMock(() => controller, host);

      expect(host.chrome.runtime.connect({ name: 'other-port' })).toBe(otherPort);
      expect(baseConnect).toHaveBeenCalledOnce();

      const bootstrap = await readBootstrap(controller);
      const model = bootstrap.models[0]!;
      const provider = bootstrap.providers[0]!;

      // 1. Success scenario
      const sourceText = 'Checkout API latency is 42 ms';
      const successSession = await issueTextSession(controller, sourceText);
      const successPort = host.chrome.runtime.connect({ name: CONTENT_TEXT_PORT_NAME });
      const successEvents: ContentTextServerMessage[] = [];
      successPort.onMessage.addListener((raw) => {
        const parsed = parseContentTextServerMessage(raw);
        expect(parsed).not.toBeNull();
        if (parsed) successEvents.push(parsed);
      });

      const successRequestId = '10000000-0000-4000-8000-000000000001';
      successPort.postMessage({
        type: 'start',
        requestId: successRequestId,
        text: sourceText,
        prompt: 'Anonymize numbers',
        modelId: model.id,
        approvedProviderId: provider.id,
        approvedDestination: provider.destinationBinding!,
        approvedModelCode: model.modelCode,
        llmSessionToken: successSession.token,
        privacyProof: successSession.privacyProof,
      });

      await vi.waitFor(() => {
        expect(successEvents).toHaveLength(2);
      });
      expect(successEvents).toEqual([
        { type: 'progress', requestId: successRequestId },
        {
          type: 'result',
          requestId: successRequestId,
          text: synthesizeContentDevAiText(sourceText, 'Anonymize numbers'),
        },
      ]);
      successPort.disconnect();

      // 2. Slow scenario + cancellation prevents late result emission
      controller.setScenario('slow');
      const slowSession = await issueTextSession(controller, sourceText);
      const slowPort = host.chrome.runtime.connect({ name: CONTENT_TEXT_PORT_NAME });
      const slowEvents: ContentTextServerMessage[] = [];
      slowPort.onMessage.addListener((raw) => {
        const parsed = parseContentTextServerMessage(raw);
        expect(parsed).not.toBeNull();
        if (parsed) slowEvents.push(parsed);
      });

      const slowRequestId = '10000000-0000-4000-8000-000000000002';
      slowPort.postMessage({
        type: 'start',
        requestId: slowRequestId,
        text: sourceText,
        prompt: 'Make it formal',
        modelId: model.id,
        approvedProviderId: provider.id,
        approvedDestination: provider.destinationBinding!,
        approvedModelCode: model.modelCode,
        llmSessionToken: slowSession.token,
        privacyProof: slowSession.privacyProof,
      });

      await vi.waitFor(() => {
        expect(slowEvents.length).toBeGreaterThanOrEqual(2);
      });
      expect(slowEvents.every((event) => event.type === 'progress')).toBe(true);

      slowPort.postMessage({ type: 'cancel', requestId: slowRequestId });
      await vi.waitFor(() => {
        expect(slowEvents[slowEvents.length - 1]).toEqual({
          type: 'failure',
          requestId: slowRequestId,
          code: 'cancelled',
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 220));
      expect(slowEvents.some((event) => event.type === 'result')).toBe(false);
      expect(controller.getState().cancelledCount).toBe(1);
      slowPort.disconnect();

      // 3. Error scenario
      controller.setScenario('error');
      const errorSession = await issueTextSession(controller, sourceText);
      const errorPort = host.chrome.runtime.connect({ name: CONTENT_TEXT_PORT_NAME });
      const errorEvents: ContentTextServerMessage[] = [];
      errorPort.onMessage.addListener((raw) => {
        const parsed = parseContentTextServerMessage(raw);
        if (parsed) errorEvents.push(parsed);
      });

      const errorRequestId = '10000000-0000-4000-8000-000000000003';
      errorPort.postMessage({
        type: 'start',
        requestId: errorRequestId,
        text: sourceText,
        prompt: 'Rewrite text',
        modelId: model.id,
        approvedProviderId: provider.id,
        approvedDestination: provider.destinationBinding!,
        approvedModelCode: model.modelCode,
        llmSessionToken: errorSession.token,
        privacyProof: errorSession.privacyProof,
      });
      await vi.waitFor(() => {
        expect(errorEvents).toHaveLength(2);
      });
      expect(errorEvents).toEqual([
        { type: 'progress', requestId: errorRequestId },
        {
          type: 'failure',
          requestId: errorRequestId,
          code: 'provider-failed',
          failureReason: 'service-error',
        },
      ]);
      errorPort.disconnect();

      // 4. Empty scenario
      controller.setScenario('empty');
      const emptySession = await issueTextSession(controller, sourceText);
      const emptyPort = host.chrome.runtime.connect({ name: CONTENT_TEXT_PORT_NAME });
      const emptyEvents: ContentTextServerMessage[] = [];
      emptyPort.onMessage.addListener((raw) => {
        const parsed = parseContentTextServerMessage(raw);
        if (parsed) emptyEvents.push(parsed);
      });

      const emptyRequestId = '10000000-0000-4000-8000-000000000004';
      emptyPort.postMessage({
        type: 'start',
        requestId: emptyRequestId,
        text: sourceText,
        prompt: 'Rewrite text',
        modelId: model.id,
        approvedProviderId: provider.id,
        approvedDestination: provider.destinationBinding!,
        approvedModelCode: model.modelCode,
        llmSessionToken: emptySession.token,
        privacyProof: emptySession.privacyProof,
      });
      await vi.waitFor(() => {
        expect(emptyEvents).toHaveLength(1);
      });
      expect(emptyEvents).toEqual([
        {
          type: 'failure',
          requestId: emptyRequestId,
          code: 'model-unavailable',
        },
      ]);
      emptyPort.disconnect();
    }
  );

  it('refuses replayed session tokens, tampered payload hashes, and non-user-initiated proofs', async () => {
    const controller = createContentDevAiRuntimeController({
      scenario: 'success',
      timing: { successDelayMs: 0 },
    });
    const bootstrap = await readBootstrap(controller);
    const model = bootstrap.models[0]!;
    const provider = bootstrap.providers[0]!;

    const originalText = 'Original heading';
    const session = await issueTextSession(controller, originalText);

    // Tampered text (payload hash mismatch)
    const tamperedPort = controller.createTextRewritePort();
    const tamperedEvents: ContentTextServerMessage[] = [];
    tamperedPort.onMessage.addListener((raw) => {
      const parsed = parseContentTextServerMessage(raw);
      if (parsed) tamperedEvents.push(parsed);
    });
    const tamperedReqId = '20000000-0000-4000-8000-000000000001';
    tamperedPort.postMessage({
      type: 'start',
      requestId: tamperedReqId,
      text: 'Tampered heading',
      prompt: 'Rewrite',
      modelId: model.id,
      approvedProviderId: provider.id,
      approvedDestination: provider.destinationBinding!,
      approvedModelCode: model.modelCode,
      llmSessionToken: session.token,
      privacyProof: session.privacyProof,
    });
    await vi.waitFor(() => {
      expect(tamperedEvents).toHaveLength(1);
    });
    expect(tamperedEvents).toEqual([
      { type: 'failure', requestId: tamperedReqId, code: 'unauthorized' },
    ]);
    tamperedPort.disconnect();

    // Non-user-initiated proof
    const nonUserSession = await issueTextSession(controller, originalText, false);
    const nonUserPort = controller.createTextRewritePort();
    const nonUserEvents: ContentTextServerMessage[] = [];
    nonUserPort.onMessage.addListener((raw) => {
      const parsed = parseContentTextServerMessage(raw);
      if (parsed) nonUserEvents.push(parsed);
    });
    const nonUserReqId = '20000000-0000-4000-8000-000000000002';
    nonUserPort.postMessage({
      type: 'start',
      requestId: nonUserReqId,
      text: originalText,
      prompt: 'Rewrite',
      modelId: model.id,
      approvedProviderId: provider.id,
      approvedDestination: provider.destinationBinding!,
      approvedModelCode: model.modelCode,
      llmSessionToken: nonUserSession.token,
      privacyProof: nonUserSession.privacyProof,
    });
    await vi.waitFor(() => {
      expect(nonUserEvents).toHaveLength(1);
    });
    expect(nonUserEvents).toEqual([
      { type: 'failure', requestId: nonUserReqId, code: 'unauthorized' },
    ]);
    nonUserPort.disconnect();

    // Valid consumption followed by replay refusal
    const validPort = controller.createTextRewritePort();
    const validEvents: ContentTextServerMessage[] = [];
    validPort.onMessage.addListener((raw) => {
      const parsed = parseContentTextServerMessage(raw);
      if (parsed) validEvents.push(parsed);
    });
    const firstReqId = '20000000-0000-4000-8000-000000000003';
    validPort.postMessage({
      type: 'start',
      requestId: firstReqId,
      text: originalText,
      prompt: 'Rewrite',
      modelId: model.id,
      approvedProviderId: provider.id,
      approvedDestination: provider.destinationBinding!,
      approvedModelCode: model.modelCode,
      llmSessionToken: session.token,
      privacyProof: session.privacyProof,
    });
    await vi.waitFor(() => {
      expect(validEvents.some((event) => event.type === 'result')).toBe(true);
    });

    const replayReqId = '20000000-0000-4000-8000-000000000004';
    validPort.postMessage({
      type: 'start',
      requestId: replayReqId,
      text: originalText,
      prompt: 'Rewrite again',
      modelId: model.id,
      approvedProviderId: provider.id,
      approvedDestination: provider.destinationBinding!,
      approvedModelCode: model.modelCode,
      llmSessionToken: session.token,
      privacyProof: session.privacyProof,
    });
    await vi.waitFor(() => {
      expect(validEvents[validEvents.length - 1]).toEqual({
        type: 'failure',
        requestId: replayReqId,
        code: 'unauthorized',
      });
    });
    validPort.disconnect();
  });

  it('produces contract-valid structured field and table edits for PROCESS_WITH_LLM across scenarios', async () => {
    const controller = createContentDevAiRuntimeController({
      scenario: 'success',
      timing: { successDelayMs: 0, slowDelayMs: 0, errorDelayMs: 0 },
    });
    const bootstrap = await readBootstrap(controller);
    const model = bootstrap.models[0]!;

    const jsonData = JSON.stringify({
      i: 'Rewrite fields and table cells',
      f: [
        { id: 'field-owner', n: 'Account Owner', c: 'Elena Morozova', new: '' },
        { id: 'field-quota', n: 'Monthly Quota', c: '125,000 requests · $490.00', new: '' },
      ],
      t: [
        {
          ttl: 'Service Diagnostics',
          r: [
            {
              id: 'row-1',
              d: { ID: 'INV-2041', Service: 'Checkout API', Latency: '42 ms', Status: 'Healthy' },
              new: { ID: '', Service: '', Latency: '', Status: '' },
            },
          ],
        },
      ],
    });

    const issueStructuredSession = async (data: string) => {
      const payload = { jsonData: data };
      const privacyProof = await createAiPrivacyProof({
        captureMode: 'selected_editable',
        payload,
        riskClass: 'safe_text',
        sourceOrigin: 'http://127.0.0.1:4188',
        userInitiatedAiExtraction: true,
      });
      const egressAuthority = await createContentAiEgressAuthority({ payload, privacyProof });
      const res = await invokeAi<RequestLlmSessionResponse>(controller, {
        type: MessageType.REQUEST_LLM_SESSION,
        purpose: 'content-ai-pick',
        egressAuthority,
      });
      expect(res.success).toBe(true);
      return { privacyProof, token: res.token! };
    };

    const successSession = await issueStructuredSession(jsonData);
    const successRes = await invokeAi<ProcessWithLLMResponse>(controller, {
      type: MessageType.PROCESS_WITH_LLM,
      jsonData,
      llmSessionToken: successSession.token,
      privacyProof: successSession.privacyProof,
      prompt: 'Anonymize numbers and prices',
      modelId: model.id,
    });
    const parsedSuccess = processWithLlmResponseSchema.parse(successRes);
    expect(parsedSuccess.success).toBe(true);
    expect(parsedSuccess.changes).toHaveLength(3);
    expect(parsedSuccess.changes?.[0]).toMatchObject({
      type: 'field',
      fieldId: 'field-owner',
      fieldName: 'Account Owner',
    });
    expect(parsedSuccess.changes?.[1]).toEqual({
      type: 'field',
      fieldId: 'field-quota',
      fieldName: 'Monthly Quota',
      newValue: '**** requests · $****',
    });
    expect(parsedSuccess.changes?.[2]).toEqual({
      type: 'tableRow',
      rowId: 'row-1',
      columnEdits: {
        ID: 'INV-****',
        Service: 'Checkout API [****]',
        Latency: '**** ms',
        Status: 'Healthy [****]',
      },
    });

    // Error scenario
    controller.setScenario('error');
    const errorSession = await issueStructuredSession(jsonData);
    const errorRes = await invokeAi<ProcessWithLLMResponse>(controller, {
      type: MessageType.PROCESS_WITH_LLM,
      jsonData,
      llmSessionToken: errorSession.token,
      privacyProof: errorSession.privacyProof,
      prompt: 'Rewrite',
      modelId: model.id,
    });
    expect(processWithLlmResponseSchema.parse(errorRes)).toMatchObject({
      success: false,
      error: expect.any(String),
    });

    // Tampered payload rejected
    controller.setScenario('success');
    const tamperSession = await issueStructuredSession(jsonData);
    const tamperRes = await invokeAi<ProcessWithLLMResponse>(controller, {
      type: MessageType.PROCESS_WITH_LLM,
      jsonData: '{"f":[],"t":[]}',
      llmSessionToken: tamperSession.token,
      privacyProof: tamperSession.privacyProof,
      prompt: 'Rewrite',
      modelId: model.id,
    });
    expect(tamperRes.success).toBe(false);
  });
});
