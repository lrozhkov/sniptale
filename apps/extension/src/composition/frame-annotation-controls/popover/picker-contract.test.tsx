// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { projectBorderPresetToAppliedSettings } from '@sniptale/runtime-contracts/highlighter/border-preset';
import { getCanonicalSystemCalloutPreset } from '../../../features/highlighter/callout-presets/catalog';
import { createDefaultFrameCallout } from '../../../features/highlighter/frame-annotation/defaults';
import {
  createStepBadgeSettingsFromTemplate,
  createSystemStepBadgePresetCatalog,
} from '../../../features/highlighter/step-badge-presets/catalog';
import { createDefaultHighlighterSettings } from '../../../features/highlighter/style/defaults';
import { translate } from '../../../platform/i18n';
import { CalloutSettingsPopoverContent } from '../callout/body';
import { FrameSettingsPopoverContent } from '../frame/views';
import { StepBadgePopoverContent } from '../step-badge/body';

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function assertUnifiedPickerContract(container: HTMLElement, expectFooter: boolean) {
  expect(container.querySelectorAll('[data-annotation-scroll-owner="true"]')).toHaveLength(1);
  expect(container.querySelector('.sniptale-glass-preset-list--scroll')).toBeNull();
  expect(container.querySelector('.sniptale-glass-preset-list')).not.toBeNull();
  expect(
    container.querySelector('[data-ui="shared.annotation-template-query.controls"]')
  ).not.toBeNull();
  expect(container.querySelector('.sniptale-settings-popover-header')).not.toBeNull();
  expect(
    container.querySelector('[data-ui="content.template-fork.customize-footer"]') !== null
  ).toBe(expectFooter);
  expect(container.querySelector('[data-template-fork-source]')).toBeNull();
  expect(container.querySelector('[data-frame-style-action="fork"]')).toBeNull();
  expect(container.querySelector('[data-frame-style-action="toggle-visibility"]')).toBeNull();
  expect(
    container.querySelector(`button[aria-label="${translate('content.templateFork.fork')}"]`)
  ).toBeNull();
  expect(
    container.querySelector(`button[aria-label="${translate('content.callout.hidePreset')}"]`)
  ).toBeNull();
  expect(
    container.querySelector(`button[title="${translate('content.stepBadge.hidePreset')}"]`)
  ).toBeNull();
}

describe('annotation template picker unified scroll and row contract', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const framePickerContractTitle = [
    'uses a single scroll owner and omits fork/hide row buttons in frame picker',
    'regardless of footer visibility',
  ].join(' ');

  it(framePickerContractTitle, () => {
    const defaults = createDefaultHighlighterSettings();
    const activePreset = defaults.borderPresets[0]!;

    const renderFrame = (selectedPresetId: string) => {
      act(() =>
        root.render(
          <FrameSettingsPopoverContent
            effectMode="border"
            globalSettings={defaults}
            handleBlurChange={vi.fn()}
            handleBlurShowBorderChange={vi.fn()}
            handleBlurTypeChange={vi.fn()}
            handleFocusBlurChange={vi.fn()}
            handleFocusChange={vi.fn()}
            handleFocusShowBorderChange={vi.fn()}
            handleManualBorderChange={vi.fn()}
            handleSelectPreset={vi.fn()}
            headerContext="toolbar"
            localBlurSettings={defaults.defaultBlurSettings}
            localBorderSettings={projectBorderPresetToAppliedSettings(activePreset)}
            localFocusSettings={defaults.defaultFocusSettings}
            manual={{
              cssDraft: '',
              cssError: null,
              isSaving: false,
              onCssDraftChange: vi.fn(),
              save: vi.fn(async () => true),
            }}
            onClose={vi.fn()}
            onShowPresets={vi.fn()}
            pendingPresetIds={new Set()}
            selectedPresetId={selectedPresetId}
          />
        )
      );
    };

    renderFrame(activePreset.id);
    assertUnifiedPickerContract(host, true);
    expect(host.querySelector('.sniptale-glass-preset-check')).not.toBeNull();
    expect(host.querySelector('.sniptale-frame-style-preset-actions')).toBeNull();

    renderFrame('missing-preset-id');
    assertUnifiedPickerContract(host, false);
    expect(host.querySelector('.sniptale-frame-style-preset-actions')).toBeNull();
  });

  const calloutPickerContractTitle = [
    'uses a single scroll owner and omits fork/hide row buttons in callout picker',
    'while keeping customized system reset',
  ].join(' ');

  it(calloutPickerContractTitle, () => {
    const basePreset = getCanonicalSystemCalloutPreset('system-callout-bubble');
    const customizedPreset = { ...basePreset, customized: true, id: 'system-callout-customized' };
    const settings = createDefaultFrameCallout();
    const saveSection = {
      error: null,
      isSaving: false,
      onCreate: vi.fn(async () => true),
      onOverwrite: vi.fn(async () => true),
      presets: [basePreset, customizedPreset],
    };

    const renderCallout = (sourcePresetId: string) => {
      act(() =>
        root.render(
          <CalloutSettingsPopoverContent
            handleDelete={vi.fn()}
            handleSettingChange={vi.fn()}
            headerContext="toolbar"
            localSettings={{ ...settings, sourcePresetId }}
            onApplyPreset={vi.fn()}
            onClose={vi.fn()}
            onResetPreset={vi.fn()}
            onShowPresets={vi.fn()}
            pendingPresetIds={new Set()}
            presetError={null}
            presets={[basePreset, customizedPreset]}
            saveSection={saveSection}
            templateSourceControl={{ onChange: vi.fn(), value: 'forced' }}
          />
        )
      );
    };

    renderCallout(basePreset.id);
    assertUnifiedPickerContract(host, true);
    expect(host.querySelector('[data-ui="shared.annotation-template-source"]')).not.toBeNull();
    expect(host.querySelector('.sniptale-glass-preset-check')).not.toBeNull();
    const rows = [...host.querySelectorAll<HTMLElement>('.sniptale-callout-preset-row')];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.dataset['hasActions']).toBeUndefined();
    expect(rows[0]?.querySelector('.sniptale-callout-preset-actions')).toBeNull();
    expect(rows[1]?.dataset['hasActions']).toBe('true');
    expect(rows[1]?.querySelectorAll('.sniptale-callout-preset-action')).toHaveLength(1);

    renderCallout('missing-preset-id');
    assertUnifiedPickerContract(host, false);
  });

  const stepBadgePickerContractTitle = [
    'uses a single scroll owner and omits fork/hide row buttons in step-badge picker',
    'regardless of footer visibility',
  ].join(' ');

  it(stepBadgePickerContractTitle, () => {
    const catalog = createSystemStepBadgePresetCatalog();
    const activePreset = catalog[0]!;
    const customizedPreset = { ...catalog[1]!, customized: true };
    const baseSettings = createStepBadgeSettingsFromTemplate(
      activePreset.settings,
      activePreset.id
    );

    const renderStepBadge = (sourcePresetId: string) => {
      act(() =>
        root.render(
          <StepBadgePopoverContent
            frameId="frame-1"
            frameVisuals={{ borderColor: '#f97316', borderWidth: 2 }}
            headerContext="toolbar"
            isAuto
            localStepBadgeSettings={{ ...baseSettings, sourcePresetId }}
            onAlphabetChange={vi.fn()}
            onAnchorChange={vi.fn()}
            onApplyPreset={vi.fn()}
            onAutoModeChange={vi.fn()}
            onClose={vi.fn()}
            onCreatePreset={vi.fn(async () => ({ outcome: 'applied' }))}
            onDisable={vi.fn()}
            onOffsetToggle={vi.fn()}
            onResetPreset={vi.fn()}
            onSettingsChange={vi.fn()}
            onShowPresets={vi.fn()}
            onTypeChange={vi.fn()}
            onUpdatePreset={vi.fn(async () => ({ outcome: 'applied' }))}
            onValueChange={vi.fn()}
            pendingPresetIds={new Set()}
            presetError={null}
            presets={[activePreset, customizedPreset]}
            templateSettings={activePreset.settings}
            templateSourceControl={{ onChange: vi.fn(), value: 'frame-default' }}
          />
        )
      );
    };

    renderStepBadge(activePreset.id);
    assertUnifiedPickerContract(host, true);
    expect(host.querySelector('[data-ui="shared.annotation-template-source"]')).not.toBeNull();
    expect(host.querySelector('.sniptale-glass-preset-check')).not.toBeNull();
    const rows = [...host.querySelectorAll<HTMLElement>('.sniptale-callout-preset-row')];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.dataset['hasActions']).toBeUndefined();
    expect(rows[0]?.querySelector('.sniptale-callout-preset-actions')).toBeNull();
    expect(rows[1]?.dataset['hasActions']).toBe('true');
    expect(rows[1]?.querySelectorAll('.sniptale-callout-preset-action')).toHaveLength(1);

    renderStepBadge('missing-preset-id');
    assertUnifiedPickerContract(host, false);
  });
});
