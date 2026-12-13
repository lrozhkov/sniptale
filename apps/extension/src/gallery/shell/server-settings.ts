import {
  aiSettingsMutationResponseSchema,
  aiSettingsQueryResponseSchema,
} from '../../contracts/messaging/contracts/ai-settings-schemas';
import { z } from 'zod';
import { isAppLocale } from '@sniptale/platform/i18n/config';
import { browserStorage } from '../../composition/persistence/infrastructure/browser-storage';
import { LOCAL_STORAGE_RETENTION_DAY_OPTIONS } from '../../composition/persistence/library-lifecycle/policy';
import {
  loadSettings,
  patchSettings,
  patchLocalStoragePolicy,
  StaleLocalStoragePolicyError,
} from '../../composition/persistence/settings';
import { parseStoredSettings } from '../../composition/persistence/settings/guards';
import { setAppThemePreference } from '../../ui/theme';
import { setLocalePreference } from '../../platform/i18n';
import { requestEditorConfiguration } from '../../platform/runtime-messaging/standalone';

const theme = 'sniptale-theme-preference';
const locale = 'sniptale-locale-preference';
const operation = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('appearance') }),
  z.strictObject({ action: z.literal('theme'), value: z.enum(['system', 'dark', 'light']) }),
  z.strictObject({
    action: z.literal('locale'),
    value: z.custom<import('@sniptale/platform/i18n/config').AppLocale>(isAppLocale),
  }),
  z.strictObject({ action: z.literal('preferences') }),
  z.strictObject({
    action: z.literal('retention'),
    expected: z.record(z.string(), z.unknown()),
    patch: z.strictObject({
      trashCleanupEnabled: z.boolean().optional(),
      trashRetentionDays: z.literal(LOCAL_STORAGE_RETENTION_DAY_OPTIONS).optional(),
    }),
  }),
  z.strictObject({
    action: z.literal('patch'),
    patch: z.strictObject({
      voiceInput: z.record(z.string(), z.unknown()).optional(),
      filenameRules: z.unknown().optional(),
    }),
  }),
  z.strictObject({ action: z.literal('ai'), settings: z.boolean(), message: z.unknown() }),
]);

function project(settings: Awaited<ReturnType<typeof loadSettings>>) {
  const { voiceInput, filenameRules, exportResourceLimits, localStoragePolicy } = settings;
  return { voiceInput, filenameRules, exportResourceLimits, localStoragePolicy };
}

export async function serverSettings(raw: unknown) {
  const input = operation.parse(raw);
  switch (input.action) {
    case 'appearance':
      return browserStorage.local.get([theme, locale]);
    case 'theme':
      await setAppThemePreference(input.value);
      return { [theme]: input.value };
    case 'locale':
      await setLocalePreference(input.value);
      return { [locale]: input.value };
    case 'preferences':
      return project(await loadSettings());
    case 'retention': {
      const current = await loadSettings();
      const policy = current.localStoragePolicy;
      if (Object.entries(policy).some(([key, value]) => input.expected[key] !== value))
        return { ...project(current), stale: true };
      const { trashCleanupEnabled, trashRetentionDays } = input.patch;
      try {
        return project(
          await patchLocalStoragePolicy(
            {
              ...(trashCleanupEnabled !== undefined ? { trashCleanupEnabled } : {}),
              ...(trashRetentionDays !== undefined ? { trashRetentionDays } : {}),
            },
            policy
          )
        );
      } catch (error) {
        if (error instanceof StaleLocalStoragePolicyError)
          return { ...project(await loadSettings()), stale: true };
        throw error;
      }
    }
    case 'patch': {
      const change = input.patch;
      const existing = await loadSettings();
      const parsed = parseStoredSettings({
        ...change,
        ...(change.voiceInput
          ? { voiceInput: { ...existing.voiceInput, ...change.voiceInput } }
          : {}),
      });
      if (parsed.hasInvalidRoot || parsed.invalidFieldCount) throw Error('invalid');
      const { voiceInput, filenameRules } = parsed.value;
      const result = await patchSettings({
        ...(filenameRules !== undefined ? { filenameRules } : {}),
        ...(voiceInput && change.voiceInput
          ? {
              voiceInput: Object.fromEntries(
                Object.entries(voiceInput).filter(([key]) => Object.hasOwn(change.voiceInput!, key))
              ),
            }
          : {}),
      });
      return project(result);
    }
    case 'ai': {
      const response = await requestEditorConfiguration(input.message, input.settings);
      return z
        .union([aiSettingsMutationResponseSchema, aiSettingsQueryResponseSchema])
        .parse(response);
    }
  }
}
