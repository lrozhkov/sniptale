import { parseInteractionPreferences } from '../../../contracts/settings/interaction';
import { parsePageLaunchPreferences } from '../../../contracts/page-launch';
import { normalizeConfigurableCaptureAction } from '../../../features/quick-actions-presets/policy';
import {
  CONTENT_TOOLBAR_DOCK_EDGES,
  RECORDING_TOOLBAR_CONTROLS,
  PAGE_TOOLBAR_CONTROLS,
  PAGE_TOOLBAR_OVERRIDE_MODES,
  PAGE_TOOLBAR_LAYOUT_MODES,
  PAGE_TOOLBAR_LAYOUT_MAX_ITEMS,
  PAGE_TOOLBAR_LAYOUT_MAX_DIVIDERS,
  isPageToolbarLayoutItem,
} from '../../../contracts/settings';
import type {
  CaptureActionType,
  ContentToolbarDisplayMode,
  ContentToolbarPreferences,
  FullPageCapturePreferences,
  FullPageQualityPolicy,
  LocalStoragePolicy,
  Settings,
} from '../../../contracts/settings';
import { parseFullPageQualityPolicy } from '../../../contracts/full-page-capture';
import {
  parseExportResourceLimits,
  type ExportResourceLimits,
} from '@sniptale/runtime-contracts/export';
import { isCaptureActionTypeValue } from '@sniptale/runtime-contracts/capture/action';
import { parseVoiceInputPreferences } from '@sniptale/runtime-contracts/voice-input';
import type { VoiceInputPreferences } from '@sniptale/runtime-contracts/voice-input';
import {
  isBoolean,
  isNumber,
  isPlainRecord,
  isRecord,
  isString,
} from '../infrastructure/guards/primitives';
import { parseSavePresets, parseViewportPresets } from './array.guards.ts';
import { assignParsedContextMenuSettings } from './context-menu.guards.ts';
import { DEFAULT_LOCAL_STORAGE_POLICY } from '../library-lifecycle/policy';
import {
  parsePagePackageCaptureTimingPolicy,
  type PagePackageCaptureTimingPolicy,
} from '@sniptale/runtime-contracts/page-package';

import { parseFilenameRules } from '../../../features/file-naming/rules';

interface ParsedSettingsStorageValue {
  hasInvalidRoot: boolean;
  invalidFieldCount: number;
  value: Partial<Settings>;
}

const INVALID_FIELD = Symbol('invalid-field');
const contentToolbarDisplayModes = new Set<ContentToolbarDisplayMode>(['horizontal', 'vertical']);
const imageFormats = new Set<Settings['imageFormat']>(['png', 'jpeg', 'webp']);
const retentionDays = new Set([1, 3, 7, 14, 30, 60, 90, 180, 365]);

type ParsedFieldValue<TValue> = TValue | undefined | typeof INVALID_FIELD;

function parseOptionalBoolean(value: unknown): ParsedFieldValue<boolean> {
  if (value === undefined) {
    return undefined;
  }

  return isBoolean(value) ? value : INVALID_FIELD;
}

function parseOptionalNumber(value: unknown): ParsedFieldValue<number> {
  if (value === undefined) {
    return undefined;
  }

  return isNumber(value) ? value : INVALID_FIELD;
}

function parseOptionalNullableString(value: unknown): ParsedFieldValue<string | null> {
  if (value === undefined) {
    return undefined;
  }

  return value === null || isString(value) ? value : INVALID_FIELD;
}

function parseOptionalCaptureAction(value: unknown): ParsedFieldValue<CaptureActionType> {
  if (value === undefined) {
    return undefined;
  }

  if (value === 'download') {
    return 'download_default';
  }

  return isCaptureActionTypeValue(value)
    ? normalizeConfigurableCaptureAction(value)
    : INVALID_FIELD;
}

function parseOptionalToolbarDisplayMode(
  value: unknown
): ParsedFieldValue<ContentToolbarDisplayMode> {
  if (value === undefined) {
    return undefined;
  }

  return isString(value) && contentToolbarDisplayModes.has(value as ContentToolbarDisplayMode)
    ? (value as ContentToolbarDisplayMode)
    : INVALID_FIELD;
}

function parseOptionalImageFormat(value: unknown): ParsedFieldValue<Settings['imageFormat']> {
  if (value === undefined) {
    return undefined;
  }

  return isString(value) && imageFormats.has(value as Settings['imageFormat'])
    ? (value as Settings['imageFormat'])
    : INVALID_FIELD;
}

function parseToolbarControls<Control extends string>(
  value: unknown,
  allowed: readonly Control[]
): ParsedFieldValue<Partial<Record<Control, boolean>>> {
  if (value === undefined) return undefined;
  if (!isPlainRecord(value)) return INVALID_FIELD;
  if (Object.keys(value).some((key) => !allowed.some((control) => control === key)))
    return INVALID_FIELD;
  const parsed: Partial<Record<Control, boolean>> = {};
  for (const control of allowed) {
    const visible = value[control];
    if (visible === undefined) continue;
    if (!isBoolean(visible)) return INVALID_FIELD;
    parsed[control] = visible;
  }
  return parsed;
}

function parsePageLayouts(
  value: unknown
): ParsedFieldValue<ContentToolbarPreferences['pageLayouts']> {
  if (value === undefined) return undefined;
  if (
    !isPlainRecord(value) ||
    Object.keys(value).some((key) => !PAGE_TOOLBAR_LAYOUT_MODES.some((mode) => mode === key))
  )
    return INVALID_FIELD;
  const parsed: NonNullable<ContentToolbarPreferences['pageLayouts']> = {};
  for (const mode of PAGE_TOOLBAR_LAYOUT_MODES) {
    const items = value[mode];
    if (items === undefined) continue;
    if (items === null) {
      parsed[mode] = null;
      continue;
    }
    if (
      !Array.isArray(items) ||
      items.length > PAGE_TOOLBAR_LAYOUT_MAX_ITEMS ||
      !items.every(isPageToolbarLayoutItem) ||
      new Set(items).size !== items.length ||
      items.filter((item) => item.startsWith('separator:')).length >
        PAGE_TOOLBAR_LAYOUT_MAX_DIVIDERS
    )
      return INVALID_FIELD;
    parsed[mode] = [...items];
  }
  return parsed;
}

function parsePageControlOverrides(
  value: unknown
): ParsedFieldValue<ContentToolbarPreferences['pageControlOverrides']> {
  if (value === undefined) return undefined;
  if (
    !isPlainRecord(value) ||
    Object.keys(value).some((key) => !PAGE_TOOLBAR_OVERRIDE_MODES.some((mode) => mode === key))
  )
    return INVALID_FIELD;
  const parsed: NonNullable<ContentToolbarPreferences['pageControlOverrides']> = {};
  for (const mode of PAGE_TOOLBAR_OVERRIDE_MODES) {
    const controls = value[mode];
    if (controls === undefined) continue;
    if (
      !isPlainRecord(controls) ||
      Object.keys(controls).some((key) => !PAGE_TOOLBAR_CONTROLS.some((control) => control === key))
    )
      return INVALID_FIELD;
    const choices: NonNullable<(typeof parsed)[typeof mode]> = {};
    for (const control of PAGE_TOOLBAR_CONTROLS) {
      const visible = controls[control];
      if (visible === undefined) continue;
      if (visible !== null && !isBoolean(visible)) return INVALID_FIELD;
      choices[control] = visible;
    }
    parsed[mode] = choices;
  }
  return parsed;
}

function parseOptionalContentToolbar(value: unknown): ParsedFieldValue<ContentToolbarPreferences> {
  if (value === undefined) {
    return undefined;
  }

  if (!isRecord(value)) {
    return INVALID_FIELD;
  }

  const displayMode = parseOptionalToolbarDisplayMode(value['displayMode']);
  if (displayMode === INVALID_FIELD) {
    return INVALID_FIELD;
  }

  const freePlacement = value['freePlacement'];
  const fadeDuringRecording = value['fadeDuringRecording'];
  if (fadeDuringRecording !== undefined && !isBoolean(fadeDuringRecording)) return INVALID_FIELD;
  const pageLayouts = parsePageLayouts(value['pageLayouts']);
  const pageControls = parseToolbarControls(value['pageControls'], PAGE_TOOLBAR_CONTROLS);
  const pageControlOverrides = parsePageControlOverrides(value['pageControlOverrides']);
  const recordingControls = parseToolbarControls(
    value['recordingControls'],
    RECORDING_TOOLBAR_CONTROLS
  );
  if (
    pageLayouts === INVALID_FIELD ||
    pageControls === INVALID_FIELD ||
    recordingControls === INVALID_FIELD ||
    pageControlOverrides === INVALID_FIELD
  )
    return INVALID_FIELD;
  const cropMode = value['cropMode'];
  if (cropMode !== undefined && cropMode !== 'drawing' && cropMode !== 'resize')
    return INVALID_FIELD;
  const rawDockEdge = value['dockEdge'];
  const dockEdge = CONTENT_TOOLBAR_DOCK_EDGES.find((edge) => edge === rawDockEdge);
  if (freePlacement !== undefined && !isBoolean(freePlacement)) return INVALID_FIELD;
  if (rawDockEdge !== undefined && dockEdge === undefined) return INVALID_FIELD;

  const position = value['position'];
  if (position !== undefined && position !== null) {
    if (!isRecord(position) || !isNumber(position['x']) || !isNumber(position['y'])) {
      return INVALID_FIELD;
    }
  }

  const parsedPosition =
    position === undefined || position === null
      ? null
      : {
          x: position['x'] as number,
          y: position['y'] as number,
        };

  return {
    ...(recordingControls === undefined ? {} : { recordingControls }),
    ...(pageLayouts === undefined ? {} : { pageLayouts }),
    ...(pageControls === undefined ? {} : { pageControls }),
    ...(pageControlOverrides === undefined ? {} : { pageControlOverrides }),
    ...(fadeDuringRecording === undefined ? {} : { fadeDuringRecording }),
    ...(cropMode === undefined ? {} : { cropMode }),
    ...(freePlacement === undefined ? {} : { freePlacement }),
    ...(dockEdge === undefined ? {} : { dockEdge }),
    displayMode: displayMode ?? 'horizontal',
    compactMenus: isBoolean(value['compactMenus']) ? value['compactMenus'] : false,
    position: parsedPosition,
  };
}

function parseOptionalFullPageImage(
  value: unknown
): ParsedFieldValue<NonNullable<Settings['fullPageImage']>> {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return INVALID_FIELD;
  const format = value['imageFormat'];
  const quality = value['imageQuality'];
  if (
    (format !== 'png' && format !== 'jpeg' && format !== 'webp') ||
    typeof quality !== 'number' ||
    !Number.isFinite(quality) ||
    quality < 1 ||
    quality > 100
  )
    return INVALID_FIELD;
  return { imageFormat: format, imageQuality: quality };
}

function parseOptionalFullPageCapture(
  value: unknown
): ParsedFieldValue<FullPageCapturePreferences> {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    return INVALID_FIELD;
  }
  const floatingElements = value['floatingElements'];
  if (
    (floatingElements !== 'hide' && floatingElements !== 'once' && floatingElements !== 'repeat') ||
    !isBoolean(value['freezeMotion']) ||
    !isBoolean(value['preloadLazyContent'])
  ) {
    return INVALID_FIELD;
  }
  return {
    floatingElements,
    freezeMotion: value['freezeMotion'],
    preloadLazyContent: value['preloadLazyContent'],
  };
}

function parseOptionalFullPageQuality(value: unknown): ParsedFieldValue<FullPageQualityPolicy> {
  if (value === undefined) return undefined;
  return parseFullPageQualityPolicy(value) ?? INVALID_FIELD;
}

function parseOptionalExportResourceLimits(value: unknown): ParsedFieldValue<ExportResourceLimits> {
  if (value === undefined) return undefined;
  return parseExportResourceLimits(value) ?? INVALID_FIELD;
}

function parseOptionalPagePackageCaptureTiming(
  value: unknown
): ParsedFieldValue<PagePackageCaptureTimingPolicy> {
  if (value === undefined) return undefined;
  return parsePagePackageCaptureTimingPolicy(value) ?? INVALID_FIELD;
}

function parseOptionalVoiceInput(value: unknown): ParsedFieldValue<VoiceInputPreferences> {
  if (value === undefined) {
    return undefined;
  }
  return parseVoiceInputPreferences(value) ?? INVALID_FIELD;
}

function parseOptionalLocalStoragePolicy(value: unknown): ParsedFieldValue<LocalStoragePolicy> {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return INVALID_FIELD;
  const defaultDestination = value['defaultDestination'];
  const recordingDestination = value['recordingDestination'];
  const webSnapshotDestination = value['webSnapshotDestination'];
  const cleanupEnabled = value['cleanupEnabled'];
  const draftRetentionDays = value['draftRetentionDays'];
  const videoDraftRetentionDays = value['videoDraftRetentionDays'];
  const trashCleanupEnabled = value['trashCleanupEnabled'];
  const trashRetentionDays = value['trashRetentionDays'];
  return {
    defaultDestination:
      defaultDestination === 'temporary' || defaultDestination === 'library'
        ? defaultDestination
        : DEFAULT_LOCAL_STORAGE_POLICY.defaultDestination,
    ...(recordingDestination === 'temporary' || recordingDestination === 'library'
      ? { recordingDestination }
      : {}),
    ...(webSnapshotDestination === 'temporary' || webSnapshotDestination === 'library'
      ? { webSnapshotDestination }
      : {}),
    cleanupEnabled: isBoolean(cleanupEnabled)
      ? cleanupEnabled
      : DEFAULT_LOCAL_STORAGE_POLICY.cleanupEnabled,
    draftRetentionDays:
      isNumber(draftRetentionDays) && retentionDays.has(draftRetentionDays)
        ? draftRetentionDays
        : DEFAULT_LOCAL_STORAGE_POLICY.draftRetentionDays,
    trashCleanupEnabled: isBoolean(trashCleanupEnabled)
      ? trashCleanupEnabled
      : DEFAULT_LOCAL_STORAGE_POLICY.trashCleanupEnabled,
    trashRetentionDays:
      isNumber(trashRetentionDays) && retentionDays.has(trashRetentionDays)
        ? trashRetentionDays
        : DEFAULT_LOCAL_STORAGE_POLICY.trashRetentionDays,
    videoDraftRetentionDays:
      isNumber(videoDraftRetentionDays) && retentionDays.has(videoDraftRetentionDays)
        ? videoDraftRetentionDays
        : DEFAULT_LOCAL_STORAGE_POLICY.videoDraftRetentionDays,
  };
}

function assignParsedSettingsField<TKey extends keyof Settings>(
  target: Partial<Settings>,
  key: TKey,
  parsedField: ParsedFieldValue<Settings[TKey]>
): number {
  if (parsedField === INVALID_FIELD) {
    return 1;
  }

  if (parsedField !== undefined) {
    target[key] = parsedField;
  }

  return 0;
}

function parseDefaultPresetSettingsFields(
  value: Record<string, unknown>,
  nextValue: Partial<Settings>
): number {
  let invalidFieldCount = 0;

  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'defaultImagePresetId',
    parseOptionalNullableString(value['defaultImagePresetId'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'defaultVideoPresetId',
    parseOptionalNullableString(value['defaultVideoPresetId'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'defaultExportPresetId',
    parseOptionalNullableString(value['defaultExportPresetId'])
  );

  return invalidFieldCount;
}

function parsePrivacySettingsFields(
  value: Record<string, unknown>,
  nextValue: Partial<Settings>
): number {
  let invalidFieldCount = 0;

  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'authenticatedSnapshotAssetsEnabled',
    parseOptionalBoolean(value['authenticatedSnapshotAssetsEnabled'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'anonymousCrossOriginSnapshotAssetsEnabled',
    parseOptionalBoolean(value['anonymousCrossOriginSnapshotAssetsEnabled'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'externalSnapshotAssetRedirectsEnabled',
    parseOptionalBoolean(value['externalSnapshotAssetRedirectsEnabled'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'externalSnapshotLinksEnabled',
    parseOptionalBoolean(value['externalSnapshotLinksEnabled'])
  );
  return invalidFieldCount;
}

function parseScalarSettingsFields(
  value: Record<string, unknown>
): Pick<ParsedSettingsStorageValue, 'invalidFieldCount' | 'value'> {
  const nextValue: Partial<Settings> = {};
  let invalidFieldCount = 0;
  if (value['interaction'] !== undefined) {
    invalidFieldCount += assignParsedSettingsField(
      nextValue,
      'interaction',
      parseInteractionPreferences(value['interaction']) ?? INVALID_FIELD
    );
  }
  if (value['pageLaunch'] !== undefined) {
    invalidFieldCount += assignParsedSettingsField(
      nextValue,
      'pageLaunch',
      parsePageLaunchPreferences(value['pageLaunch']) ?? INVALID_FIELD
    );
  }

  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'captureAction',
    parseOptionalCaptureAction(value['captureAction'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'contentToolbar',
    parseOptionalContentToolbar(value['contentToolbar'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'fullPageImage',
    parseOptionalFullPageImage(value['fullPageImage'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'fullPageCapture',
    parseOptionalFullPageCapture(value['fullPageCapture'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'exportResourceLimits',
    parseOptionalExportResourceLimits(value['exportResourceLimits'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'fullPageQuality',
    parseOptionalFullPageQuality(value['fullPageQuality'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'pagePackageCaptureTiming',
    parseOptionalPagePackageCaptureTiming(value['pagePackageCaptureTiming'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'voiceInput',
    parseOptionalVoiceInput(value['voiceInput'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'localStoragePolicy',
    parseOptionalLocalStoragePolicy(value['localStoragePolicy'])
  );
  invalidFieldCount += assignParsedContextMenuSettings(nextValue, value['contextMenu']);
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'saveCapturesToGallery',
    parseOptionalBoolean(value['saveCapturesToGallery'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'defaultViewportPresetId',
    parseOptionalNullableString(value['defaultViewportPresetId'])
  );
  invalidFieldCount += parseDefaultPresetSettingsFields(value, nextValue);
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'imageFormat',
    parseOptionalImageFormat(value['imageFormat'])
  );
  invalidFieldCount += assignParsedSettingsField(
    nextValue,
    'imageQuality',
    parseOptionalNumber(value['imageQuality'])
  );
  invalidFieldCount += parsePrivacySettingsFields(value, nextValue);

  return { invalidFieldCount, value: nextValue };
}

function parseArraySettingsFields(
  value: Record<string, unknown>,
  nextValue: Partial<Settings>
): number {
  let invalidFieldCount = 0;

  const viewportPresets = parseViewportPresets(value['viewportPresets']);
  invalidFieldCount += viewportPresets.invalidEntryCount + (viewportPresets.hasInvalidRoot ? 1 : 0);
  if (viewportPresets.value !== undefined) {
    nextValue.viewportPresets = viewportPresets.value;
  }

  const savePresets = parseSavePresets(value['presets']);
  invalidFieldCount += savePresets.invalidEntryCount + (savePresets.hasInvalidRoot ? 1 : 0);
  if (savePresets.value !== undefined) {
    nextValue.presets = savePresets.value;
  }

  return invalidFieldCount;
}

export function parseStoredSettings(value: unknown): ParsedSettingsStorageValue {
  if (value === undefined) {
    return { value: {}, hasInvalidRoot: false, invalidFieldCount: 0 };
  }

  if (!isRecord(value)) {
    return { value: {}, hasInvalidRoot: true, invalidFieldCount: 0 };
  }

  const scalarFields = parseScalarSettingsFields(value);
  if (value['filenameRules'] !== undefined) {
    const rules = parseFilenameRules(value['filenameRules']);
    scalarFields.value.filenameRules = rules;
    if (!rules && value['filenameRules'] !== null) scalarFields.invalidFieldCount += 1;
  }
  const invalidFieldCount =
    scalarFields.invalidFieldCount + parseArraySettingsFields(value, scalarFields.value);

  return {
    value: scalarFields.value,
    hasInvalidRoot: false,
    invalidFieldCount,
  };
}
