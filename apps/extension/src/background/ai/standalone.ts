import { z } from 'zod';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { AI_MODEL_OPERATIONS, AI_PERSISTED_SCENARIOS } from '../../contracts/settings/ai-catalog';
import {
  isAIModelInManagementMode,
  supportsAIScenarioModel,
} from '../../contracts/settings/model-operation';
import { ProviderFormSchema } from '../../features/ai/schemas/ai-settings';
import { loadSettings } from '../../composition/persistence/settings';
import { loadVoiceInputCorrectionSystemPrompt } from '../../composition/persistence/ai-settings';
import {
  parseVoiceInputPreferences,
  VOICE_INPUT_TRANSCRIPT_MAX_CHARS,
} from '@sniptale/runtime-contracts/voice-input';
import { transcribeVoiceAudio, getVoiceInputProcessingErrorCode } from '../voice-input/processing';
import { correctVoiceTranscript } from './llm/voice-correction';
import {
  initializeAiStorageAccess,
  readAiStorageReadiness,
} from '../../composition/persistence/ai-settings';
import { installEditorServices } from '../../platform/runtime-messaging/standalone';
import { parseAudioJobClientMessage } from '../../contracts/ai/audio';
import {
  aiSettingsMutationMessageSchema,
  aiSettingsQueryMessageSchema,
} from '../../contracts/messaging/contracts/ai-settings-schemas';
import { createBackgroundSecretProtection } from '../secret-protection/composition';
import { createAudioJobService } from './audio/service';
import { resolveAISettingsQueryResponse } from './settings/query-service';
import { createAiSettingsMutator } from './settings/mutations';
import { AIModelProviderChangedError } from '../../composition/persistence/ai-settings/graph-mutation-types';
import { SecretProtectionLockedError } from '../../composition/persistence/secret-protection/model';

const configurationSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list') }).strict(),
  ProviderFormSchema.extend({
    operation: z.literal('add-provider'),
    apiKey: z.string().min(1).max(10000).optional(),
  }).strict(),
  z
    .object({
      operation: z.literal('add-model'),
      providerId: z.string().uuid(),
      providerIncarnation: z.string().min(1),
      modelCode: z.string().trim().min(1),
      displayName: z.string().trim().min(1).optional(),
      task: z.enum(AI_MODEL_OPERATIONS),
      audio: z.unknown().optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal('select'),
      scenario: z.enum(AI_PERSISTED_SCENARIOS),
      modelId: z.string().uuid(),
      destinationBinding: z.string().min(1),
    })
    .strict(),
]);

function editorConfiguration(
  prepared: () => Promise<void>,
  mutate: ReturnType<typeof createAiSettingsMutator>
) {
  return async (raw: unknown) => {
    const input = configurationSchema.parse(raw);
    const type = MessageType.AI_SETTINGS_MUTATION;
    await prepared();
    if (input.operation === 'add-provider') {
      const { operation, ...connection } = input;
      if (connection.connectionType === 'chrome-built-in') throw new Error('unsupported');
      const id = crypto.randomUUID();
      const message = aiSettingsMutationMessageSchema.parse({
        type,
        operation,
        provider: { management: 'manual', ...connection, id, createdAt: Date.now() },
      });
      if (message.operation !== 'add-provider') throw new Error('invalid-input');
      await mutate(message);
      return { providerId: id };
    }
    const { modelSelection: catalog } = await resolveAISettingsQueryResponse({
      type: MessageType.AI_SETTINGS_QUERY,
      operation: 'read-model-selection-bootstrap',
    });
    if (!catalog) throw new Error('unavailable');
    const providers = catalog.providers.filter((p) => p.connectionType !== 'chrome-built-in');
    if (input.operation === 'list') {
      const byId = new Map(providers.map((p) => [p.id, p]));
      return {
        providers: providers.map(
          ({
            id,
            name,
            connectionType,
            incarnation,
            destinationBinding,
            hasStoredApiKey,
            management,
            enabled,
          }) => ({
            id,
            name,
            connectionType,
            incarnation,
            destinationBinding,
            hasStoredApiKey,
            management,
            enabled,
          })
        ),
        models: catalog.models
          .filter((model) => {
            const provider = byId.get(model.providerId);
            return provider && isAIModelInManagementMode(model, provider.management);
          })
          .map(({ id, providerId, modelCode, displayName, operation, capabilities, enabled }) => ({
            id,
            providerId,
            modelCode,
            displayName,
            operation,
            operations: capabilities?.operations,
            enabled,
          })),
      };
    }
    if (input.operation === 'add-model') {
      const { operation, providerId, providerIncarnation, modelCode, displayName, task, audio } =
        input;
      const provider = providers.find((p) => p.id === providerId);
      if (provider?.incarnation !== providerIncarnation) throw new Error('stale');
      const id = crypto.randomUUID();
      const message = aiSettingsMutationMessageSchema.parse({
        type,
        operation,
        providerIncarnation,
        model: {
          id,
          providerId,
          modelCode,
          displayName: displayName ?? modelCode,
          operation: task,
          source: 'manual',
          propertySource: 'manual',
          ...(audio === undefined ? {} : { audio }),
        },
      });
      if (message.operation !== 'add-model') throw new Error('invalid-input');
      await mutate(message);
      return { modelId: id };
    }
    const { scenario, modelId, destinationBinding } = input;
    const model = catalog.models.find((m) => m.id === modelId);
    const provider = providers.find((p) => p.id === model?.providerId);
    if (
      !model ||
      !provider ||
      provider.destinationBinding !== destinationBinding ||
      !supportsAIScenarioModel(model, provider, scenario)
    )
      throw new Error('unavailable');
    await mutate({
      type,
      operation: 'remember-scenario-selection',
      selection: {
        scenario,
        modelId,
        providerId: provider.id,
        modelCode: model.modelCode,
        destinationBinding,
        source: 'explicit',
      },
    });
    return { scenario, modelId };
  };
}

export function startEditorServices() {
  const protection = createBackgroundSecretProtection();
  const audio = createAudioJobService({}, protection.service);
  const mutate = createAiSettingsMutator(protection.service);
  let recognition: AbortController | undefined;
  protection.bindSync({
    containForSecretProtection: () => {
      recognition?.abort();
      return audio.cancelActiveJob();
    },
    revokeCredentialLeases: () => undefined,
  });
  let preparation: Promise<void> | undefined;
  async function prepare() {
    await protection.service.prepare();
    if ((await readAiStorageReadiness()).requiresReset)
      await protection.service.resetParticipant('ai');
    await initializeAiStorageAccess();
  }
  function prepared() {
    preparation ??= prepare().catch((error) => {
      preparation = undefined;
      throw error;
    });
    return preparation;
  }
  const dispose = installEditorServices({
    async recognize({ audio, durationSeconds, preferences, signal: caller }) {
      if (recognition) throw new Error('busy-speech');
      const controller = new AbortController();
      recognition = controller;
      const signal = AbortSignal.any([controller.signal, caller]);
      const beforeSend = async () => {
        signal.throwIfAborted();
        const current = parseVoiceInputPreferences((await loadSettings()).voiceInput);
        if (
          !current ||
          current.enabled === false ||
          current.backend !== 'model' ||
          JSON.stringify(current) !== JSON.stringify(parseVoiceInputPreferences(preferences))
        )
          throw new Error('stale');
        signal.throwIfAborted();
      };
      try {
        await prepared();
        await beforeSend();
        if (!preferences.transcription) throw new Error('model-unavailable');
        const text = await transcribeVoiceAudio(
          {
            input: new File([audio], 'dictation.wav', { type: audio.type }),
            selection: preferences.transcription,
            language: preferences.language,
            durationSeconds,
            signal,
            beforeSend,
          },
          protection.service
        );
        await beforeSend();
        if (!text.trim()) throw new Error('no-speech');
        if (text.length > VOICE_INPUT_TRANSCRIPT_MAX_CHARS) throw new Error('too-large');
        if (!preferences.correction?.enabled || !preferences.correction.model) return text;
        try {
          const prompt = await loadVoiceInputCorrectionSystemPrompt();
          await beforeSend();
          const corrected = await correctVoiceTranscript({
            selection: preferences.correction.model,
            transcript: text,
            prompt,
            signal,
            beforeSend,
            protection: protection.service,
          });
          await beforeSend();
          return corrected.trim() && corrected.length <= VOICE_INPUT_TRANSCRIPT_MAX_CHARS
            ? corrected
            : text;
        } catch {
          await beforeSend();
          return text;
        }
      } catch (error) {
        throw new Error(getVoiceInputProcessingErrorCode(error), { cause: error });
      } finally {
        recognition = undefined;
      }
    },
    async request(raw, settings) {
      const query = aiSettingsQueryMessageSchema.safeParse(raw);
      const refused = { success: false, error: 'unavailable' };
      try {
        await prepared();
        if (query.success) {
          if (
            !settings &&
            query.data.operation !== 'read-model-selection-bootstrap' &&
            query.data.operation !== 'read-scenario-selection'
          )
            return refused;
          return await resolveAISettingsQueryResponse(query.data, protection.service);
        }
        const parsed = aiSettingsMutationMessageSchema.safeParse(raw);
        if (!parsed.success) return refused;
        const message = parsed.data;
        if (
          !settings &&
          message.operation !== 'remember-scenario-selection' &&
          message.operation !== 'refresh-managed-catalogs'
        )
          return refused;
        if (message.operation === 'read-secret-protection-status')
          return { success: true, secretProtectionStatus: await protection.service.readStatus() };
        if ('participant' in message && message.participant === 'webdav') return refused;
        await mutate(message);
        return { success: true, result: 'accepted' };
      } catch (error) {
        if (error instanceof SecretProtectionLockedError)
          return { ...refused, reason: 'ai-secrets-locked' };
        if (error instanceof AIModelProviderChangedError)
          return { ...refused, reason: error.reason };
        return refused;
      }
    },
    audio(send) {
      const job = audio.connect(send, 'gallery');
      return {
        receive(raw) {
          const message = parseAudioJobClientMessage(raw);
          if (!message) throw new Error('invalid-request');
          job.receive(message);
        },
        disconnect: job.disconnect,
      };
    },
  });
  const host = window as Window & { sniptaleConfigureAI?: ReturnType<typeof editorConfiguration> };
  host.sniptaleConfigureAI = editorConfiguration(prepared, mutate);
  window.addEventListener(
    'pagehide',
    () => {
      recognition?.abort();
      delete host.sniptaleConfigureAI;
      dispose();
      void audio.cancelActiveJob();
    },
    { once: true }
  );
}

if (
  import.meta.env.MODE === 'standalone' &&
  location.search === '?managed' &&
  !Reflect.has(window, 'sniptaleConnectedGallery')
)
  startEditorServices();
