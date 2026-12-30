import {
  aiSettingsMutationResponseSchema,
  aiSettingsQueryResponseSchema,
} from '../../contracts/messaging/contracts/ai-settings-schemas';
import { z } from 'zod';
import { parseInteractionPatch } from '../../contracts/settings/interaction';
import { isAppLocale } from '@sniptale/platform/i18n/config';
import {
  PALETTE_VERSION,
  type InterfacePalette,
  type PaletteProfile,
} from '../../contracts/settings/interface-palette';
import { parsePaletteChange } from '../../contracts/settings/palette-change';
import {
  changeInterfacePalette,
  decodeInterfacePalette,
  INTERFACE_PALETTE_KEY,
  prepareInterfacePaletteEdit,
  readInterfacePaletteEdit,
} from '../../composition/persistence/interface-palette';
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
const themeChoice = z.enum(['system', 'dark', 'light']);
const operation = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('appearance') }),
  z.strictObject({ action: z.literal('palette-read'), schemaVersion: z.literal(PALETTE_VERSION) }),
  z.strictObject({
    action: z.literal('palette-prepare'),
    schemaVersion: z.literal(PALETTE_VERSION),
  }),
  z.strictObject({
    action: z.literal('palette-change'),
    schemaVersion: z.literal(PALETTE_VERSION),
    expected: z.strictObject({ generation: z.uuidv4(), revision: z.int().nonnegative() }),
    change: z.unknown(),
  }),
  z.strictObject({ action: z.literal('theme'), value: themeChoice }),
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
      interaction: z.unknown().optional(),
      voiceInput: z.record(z.string(), z.unknown()).optional(),
      filenameRules: z.unknown().optional(),
    }),
  }),
  z.strictObject({ action: z.literal('ai'), settings: z.boolean(), message: z.unknown() }),
]);

function project(settings: Awaited<ReturnType<typeof loadSettings>>) {
  const { interaction, voiceInput, filenameRules, exportResourceLimits, localStoragePolicy } =
    settings;
  return { interaction, voiceInput, filenameRules, exportResourceLimits, localStoragePolicy };
}

function visibleProfile({ selected, overrides }: PaletteProfile): PaletteProfile {
  const patch = overrides[selected];
  return { selected, overrides: patch ? { [selected]: patch } : {} };
}

function visiblePalettes({ light, dark }: InterfacePalette) {
  return {
    [INTERFACE_PALETTE_KEY]: {
      schemaVersion: PALETTE_VERSION,
      light: visibleProfile(light),
      dark: visibleProfile(dark),
    },
  };
}

export async function serverSettings(raw: unknown, authorize?: () => Promise<boolean>) {
  const input = operation.parse(raw);
  switch (input.action) {
    case 'appearance': {
      const current = await browserStorage.local.get([theme, locale, INTERFACE_PALETTE_KEY]);
      const { palettes } = decodeInterfacePalette(current[INTERFACE_PALETTE_KEY]);
      const preference = themeChoice.safeParse(current[theme]);
      return {
        ...(preference.success ? { [theme]: preference.data } : {}),
        ...(isAppLocale(current[locale]) ? { [locale]: current[locale] } : {}),
        ...visiblePalettes(palettes),
      };
    }
    case 'palette-read': {
      if (!authorize) throw Error('denied');
      const result = await readInterfacePaletteEdit();
      if (!(await authorize())) throw Error('denied');
      return { result };
    }
    case 'palette-prepare': {
      if (!authorize) throw Error('denied');
      return { result: await prepareInterfacePaletteEdit(authorize) };
    }
    case 'palette-change': {
      if (!authorize) throw Error('denied');
      const { expected, change } = input;
      const command = parsePaletteChange(expected, change);
      if (!command) throw Error('invalid');
      const result = await changeInterfacePalette(expected, command, authorize);
      return result.status === 'ready'
        ? { result, appearance: visiblePalettes(result.palettes) }
        : { result };
    }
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
      const { interaction: rawInteraction, ...change } = input.patch;
      const interaction =
        rawInteraction === undefined ? undefined : parseInteractionPatch(rawInteraction);
      if (interaction === null) throw Error('invalid');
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
        ...(interaction ? { interaction } : {}),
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
