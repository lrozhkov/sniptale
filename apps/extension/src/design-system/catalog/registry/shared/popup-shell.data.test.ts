import { describe, expect, it } from 'vitest';

import { SHARED_DESIGN_SYSTEM_POPUP_SHELL_REGISTRY } from './popup-shell.data.ts';

const POPUP_COMPONENT_IDS = [
  'shared.ui.popup-select',
  'shared.ui.popup-action-button',
  'shared.ui.popup-footer-action',
  'shared.ui.popup-footer',
] as const;

describe('shared popup-shell design-system registry', () => {
  it('registers PopupSelect as the popup selector owner', () => {
    const popupSelectEntry = SHARED_DESIGN_SYSTEM_POPUP_SHELL_REGISTRY.find(
      (entry) => entry.componentId === 'shared.ui.popup-select'
    );

    expect(popupSelectEntry).toEqual(
      expect.objectContaining({
        canonicalImplementation: 'apps/extension/src/ui/popup-shell/select/index.tsx',
        canonicalPreview:
          'apps/extension/src/design-system/previews/popup-shell/select/design-system.tsx',
        previewFidelity: 'canonical',
      })
    );
    expect(popupSelectEntry?.variants.map((item) => item.variantId)).toEqual(['default']);
    expect(popupSelectEntry?.usageContexts.map((context) => context.usageId)).toEqual([
      'popup.export.capture-behavior',
      'popup.export.capture-timing',
    ]);
  });

  it('keeps popup action buttons and footer entries aligned with active popup controls', () => {
    const popupActionEntry = SHARED_DESIGN_SYSTEM_POPUP_SHELL_REGISTRY.find(
      (entry) => entry.componentId === 'shared.ui.popup-action-button'
    );
    const popupFooterActionEntry = SHARED_DESIGN_SYSTEM_POPUP_SHELL_REGISTRY.find(
      (entry) => entry.componentId === 'shared.ui.popup-footer-action'
    );
    const popupFooterEntry = SHARED_DESIGN_SYSTEM_POPUP_SHELL_REGISTRY.find(
      (entry) => entry.componentId === 'shared.ui.popup-footer'
    );

    expect(popupActionEntry).toEqual(
      expect.objectContaining({
        canonicalImplementation: 'apps/extension/src/ui/popup-shell/action-button/index.tsx',
        canonicalPreview:
          'apps/extension/src/design-system/previews/popup-shell/action-button/design-system.tsx',
      })
    );
    expect(popupActionEntry?.descriptionEn).toContain('flat popup CTA surface');
    expect(popupActionEntry?.variants.map((item) => item.variantId)).toEqual(['actions']);
    expect(popupActionEntry?.variants[0]?.technicalNotesEn.join(' ')).toContain(
      'without permanent accent-tinted fill'
    );

    expect(popupFooterActionEntry?.descriptionEn).toContain('borderless matte utility action');
    expect(popupFooterActionEntry?.variants.map((item) => item.variantId)).toEqual(['actions']);
    expect(popupFooterActionEntry?.variants[0]?.technicalNotesEn.join(' ')).toContain(
      'borderless matte idle state'
    );

    expect(popupFooterEntry?.variants.map((item) => item.variantId)).toEqual(['default', 'status']);
  });

  it('gives every popup card a unique meaningful title in ru and en without generic default labels', () => {
    const popupEntries = SHARED_DESIGN_SYSTEM_POPUP_SHELL_REGISTRY.filter((entry) =>
      POPUP_COMPONENT_IDS.includes(entry.componentId as (typeof POPUP_COMPONENT_IDS)[number])
    );
    const variants = popupEntries.flatMap((entry) => entry.variants);

    const ruLabels = variants.map((item) => item.labelRu);
    const enLabels = variants.map((item) => item.labelEn);

    expect(new Set(ruLabels).size).toBe(ruLabels.length);
    expect(new Set(enLabels).size).toBe(enLabels.length);
    expect(ruLabels).not.toContain('Обычный вид');
    expect(enLabels).not.toContain('Default');
  });
});
