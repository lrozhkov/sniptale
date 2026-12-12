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

export function startEditorServices() {
  const protection = createBackgroundSecretProtection();
  const audio = createAudioJobService({}, protection.service);
  const mutate = createAiSettingsMutator(protection.service);
  protection.bindSync({
    containForSecretProtection: () => audio.cancelActiveJob(),
    revokeCredentialLeases: () => undefined,
  });
  let preparation: Promise<void> | undefined;
  async function prepare() {
    await protection.service.prepare();
    if ((await readAiStorageReadiness()).requiresReset)
      await protection.service.resetParticipant('ai');
    await initializeAiStorageAccess();
  }
  const dispose = installEditorServices({
    async request(raw, settings) {
      const query = aiSettingsQueryMessageSchema.safeParse(raw);
      const refused = { success: false, error: 'unavailable' };
      try {
        preparation ??= prepare().catch((error) => {
          preparation = undefined;
          throw error;
        });
        await preparation;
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
  window.addEventListener(
    'pagehide',
    () => {
      dispose();
      void audio.cancelActiveJob();
    },
    { once: true }
  );
}

if (import.meta.env.MODE === 'standalone' && location.search === '?managed') startEditorServices();
