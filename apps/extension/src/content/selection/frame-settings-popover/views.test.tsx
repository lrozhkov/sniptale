// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { EffectMode } from '../../../features/highlighter/contracts';
import { translate } from '../../../platform/i18n';
import { FrameSettingsPopoverContent } from '../../../composition/frame-annotation-controls/frame/views';

function createBorderPreset(id: string, name: string) {
  return {
    id,
    name,
    order: 0,
    tagIds: [],
    color: '#ff7a1a',
    width: 2,
    style: 'solid' as const,
    radius: 6,
    opacity: 100,
    shadow: 0,
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    customCss: '',
    fillPaint: { kind: 'solid' as const, color: '#00000000' },
    fillOpacity: 0,
    inheritCustomCss: false,
    strokeOpacity: 100,
  };
}

function renderContent(
  effectMode: EffectMode,
  decorationVisible = true,
  compact = false,
  customized = false
) {
  return renderToStaticMarkup(
    <FrameSettingsPopoverContent
      compact={compact}
      effectMode={effectMode}
      globalSettings={{
        borderPresets: [
          createBorderPreset('preset-1', 'Default'),
          createBorderPreset('preset-2', 'Secondary'),
        ],
        defaultBorderPresetId: 'preset-1',
        defaultEffectMode: 'border',
        systemPresetCatalogRevision: 1,
        defaultBlurSettings: {
          amount: 12,
          blurType: 'distortion',
          showBorder: decorationVisible,
        },
        defaultFocusSettings: { opacity: 0.65, showBorder: decorationVisible },
      }}
      handleBlurChange={vi.fn()}
      handleBlurShowBorderChange={vi.fn()}
      handleBlurTypeChange={vi.fn()}
      handleFocusBlurChange={vi.fn()}
      handleFocusChange={vi.fn()}
      handleFocusShowBorderChange={vi.fn()}
      handleManualBorderChange={vi.fn()}
      handleSelectPreset={vi.fn()}
      handleTogglePresetEnabled={vi.fn()}
      headerContext="element"
      localBlurSettings={{ amount: 12, blurType: 'distortion', showBorder: decorationVisible }}
      localBorderSettings={{
        ...createBorderPreset('preset-1', 'Default'),
        ...(customized ? {} : { sourcePresetId: 'preset-1', sourcePresetName: 'Default' }),
      }}
      localFocusSettings={{ opacity: 0.65, showBorder: decorationVisible }}
      onClose={vi.fn()}
      onShowPresets={vi.fn()}
      pendingPresetIds={new Set()}
      {...(customized ? {} : { selectedPresetId: 'preset-1' })}
      manual={{
        cssDraft: '',
        cssError: null,
        isSaving: false,
        onCssDraftChange: vi.fn(),
        save: vi.fn().mockResolvedValue(true),
      }}
    />
  );
}

function expectNoFrameStyleSectionHeading(markup: string) {
  expect(markup).not.toContain(
    `sniptale-content-popover-section-label">${translate(
      'content.overlayControls.frameStyleLabel'
    )}</label>`
  );
}

describe('FrameSettingsPopoverContent', () => {
  it('always shows templates for border even when effect decoration is disabled', () => {
    const markup = renderContent('border', false);
    expect(markup).toContain('sniptale-frame-style-section');
    expect(markup).toContain('Default');
    expect(markup).not.toContain(translate('content.overlayControls.showBorderTitle'));
  });
  it('keeps one short canonical menu heading without duplicate section headings', () => {
    const markup = renderContent('border');

    expect(markup.match(/sniptale-toolbar-menu-title/g)).toHaveLength(1);
    expect(markup).toContain(translate('content.interactiveFrame.effectBorder'));
    expect(markup).not.toContain(translate('content.overlayControls.frameStyleSwitchToManual'));
    expect(markup).toContain('sniptale-settings-popover-close');
    expectNoFrameStyleSectionHeading(markup);
    expect(markup).toContain('shared.ui.content-popover-section');
    expect(markup).toContain('sniptale-content-popover-section');
    expect(markup).toContain('Default');
  });

  it('uses a single scroll owner, omits row copy/hide actions, and exposes customize footer', () => {
    const markup = renderContent('border');

    expect(markup).toContain('sniptale-frame-style-section');
    expect(markup).toContain('data-annotation-scroll-owner="true"');
    expect(markup).toContain('sniptale-glass-preset-list--menu');
    expect(markup).not.toContain('sniptale-glass-preset-list--scroll');
    expect(markup).toContain('data-ui="content.template-fork.customize-footer"');
    expect(markup).toContain('data-settings-action="customize-current"');
    expect(markup).toContain(translate('content.templateFork.customizeCurrent'));
    expect(markup).not.toContain('sniptale-frame-style-preset-actions');
    expect(markup).not.toContain('data-frame-style-action="fork"');
    expect(markup).not.toContain('data-frame-style-action="toggle-visibility"');
    expect(markup).not.toContain(translate('content.overlayControls.hideFrameStyle'));
    expect(markup).not.toContain(translate('content.overlayControls.addFrameStyle'));
    expect(markup).not.toContain('sniptale-frame-style-add');
  });

  it('opens directly in manual mode for customized frame styling', () => {
    const markup = renderContent('border', true, false, true);

    expect(markup).toContain('data-ui="shared.border-style-inspector"');
    expect(markup).toContain('data-ui="shared.highlighter-manual-inspector-surface"');
    expect(markup).not.toContain('sniptale-glass-preset-list--menu');
    expect(markup).not.toContain('data-settings-action="customize-current"');
  });

  it.each(['blur', 'focus'] as const)(
    'shows frame templates when %s decoration is enabled',
    (effectMode) => {
      const markup = renderContent(effectMode, true);

      expect(markup.match(/sniptale-toolbar-menu-title/g)).toHaveLength(1);
      expect(markup).toContain(
        translate(
          effectMode === 'blur'
            ? 'content.interactiveFrame.effectBlur'
            : 'content.interactiveFrame.effectFocus'
        )
      );
      expectNoFrameStyleSectionHeading(markup);
      expect(markup).toContain('sniptale-frame-style-section');
      expect(markup).toContain('Default');
      expect(markup).toContain('Secondary');
      expect(markup).not.toContain('sniptale-frame-style-add');
    }
  );

  it('keeps current-effect properties and templates without a duplicate mode selector', () => {
    const expandedMarkup = renderContent('blur', true, false);
    const compactMarkup = renderContent('blur', true, true);

    for (const markup of [expandedMarkup, compactMarkup]) {
      expect(markup).toContain(translate('content.interactiveFrame.effectBlur'));
      expect(markup).not.toContain('sniptale-frame-effect-mode-section');
      expect(markup).toContain(translate('content.overlayControls.blurTypeLabel'));
      expect(markup).toContain('Default');
    }
  });

  it.each(['blur', 'focus'] as const)(
    'hides the template section and its divider when %s decoration is disabled',
    (effectMode) => {
      const markup = renderContent(effectMode, false);

      expect(markup).not.toContain(translate('content.overlayControls.frameStyleLabel'));
      expect(markup).toContain(translate('content.overlayControls.showBorderTitle'));
      expect(markup).toContain('sniptale-glass-switch');
      expect(markup).not.toContain('sniptale-glass-switch--on');
      expect(markup).not.toContain('sniptale-frame-style-section');
      expect(markup).not.toContain('Default');
      expect(markup).not.toContain('Secondary');
      expect(markup).not.toContain('sniptale-frame-style-add');
      expect(markup).toContain('shared.ui.compact-inspector.numeric-row');
    }
  );

  it('renders blur and focus controls inside the shared section contract', () => {
    const blurMarkup = renderContent('blur');
    const focusMarkup = renderContent('focus');
    const parser = new DOMParser();

    expect(blurMarkup).toContain('shared.ui.content-popover-section');
    expect(blurMarkup).toContain('shared.ui.compact-inspector.numeric-row');
    expect(blurMarkup).toContain(translate('content.overlayControls.blurTypeLabel'));
    expect(blurMarkup).toContain(translate('content.overlayControls.blurTypeDistortion'));
    expect(blurMarkup).toContain(translate('content.overlayControls.showBorderTitle'));
    expect(blurMarkup).toContain('sniptale-glass-switch--on');
    expect(blurMarkup).toContain('select');
    expect(focusMarkup).toContain('shared.ui.content-popover-section');
    expect(focusMarkup).toContain('shared.ui.compact-inspector.numeric-row');
    expect(focusMarkup).toContain('type="range"');
    expect(focusMarkup).toContain('value="65"');
    expect(focusMarkup).toContain(translate('content.overlayControls.showBorderTitle'));
    expect(focusMarkup).toContain(translate('content.overlayControls.focusBlurLabel'));
    expect(focusMarkup).toContain('sniptale-glass-switch--on');
    for (const [markup, label, value, progress] of [
      [blurMarkup, translate('content.overlayControls.blurStrengthLabelPrefix'), '12', 11 / 24],
      [focusMarkup, translate('content.overlayControls.focusDimmingLabelPrefix'), '65', 0.65],
    ] as const) {
      const document = parser.parseFromString(markup, 'text/html');
      const dial = document.querySelector<HTMLElement>(
        '[data-ui="shared.ui.compact-inspector.numeric-dial"]'
      );
      expect(Number.parseFloat(dial?.style.getPropertyValue('--dial-pct') ?? '')).toBeCloseTo(
        progress * 100
      );
      expect(dial?.querySelector<HTMLInputElement>('input[type="range"]')?.value).toBe(value);
      expect(dial?.querySelector('input[type="text"]')?.getAttribute('aria-label')).toBe(label);
    }
    expect(blurMarkup.match(/sniptale-toolbar-menu-title/g)).toHaveLength(1);
    expect(focusMarkup.match(/sniptale-toolbar-menu-title/g)).toHaveLength(1);
    expect(blurMarkup).not.toContain('sniptale-glass-range-meta');
    expect(focusMarkup).not.toContain('sniptale-glass-range-meta');
  });

  it('places mode-specific controls before the template list', () => {
    const blurMarkup = renderContent('blur');
    const focusMarkup = renderContent('focus');

    expect(
      blurMarkup.indexOf(translate('content.overlayControls.blurStrengthLabelPrefix'))
    ).toBeLessThan(blurMarkup.indexOf(translate('content.overlayControls.blurTypeLabel')));
    expect(blurMarkup.indexOf(translate('content.overlayControls.blurTypeLabel'))).toBeLessThan(
      blurMarkup.indexOf('Default')
    );
    expect(
      focusMarkup.indexOf(translate('content.overlayControls.focusDimmingLabelPrefix'))
    ).toBeLessThan(focusMarkup.indexOf('Default'));
  });
});
