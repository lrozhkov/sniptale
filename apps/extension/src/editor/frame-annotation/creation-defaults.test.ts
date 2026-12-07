import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultHighlighterSettings } from '../../features/highlighter/style/defaults';
import { createSystemCalloutPresetCatalog } from '../../features/highlighter/callout-presets/catalog';
import { createSystemStepBadgePresetCatalog } from '../../features/highlighter/step-badge-presets/catalog';
import {
  createDefaultFrameCallout,
  createDefaultFrameStepBadge,
} from '../../features/highlighter/frame-annotation/defaults';
import {
  applyEditorCalloutToFutureDefaults,
  applyEditorFrameToFutureDefaults,
  applyEditorStepBadgeToFutureDefaults,
  createFrameAnnotationFromDefaults,
  getFrameAnnotationCreationDefaults,
  getFrameAnnotationTemplateSources,
  initializeFrameAnnotationCreationDefaults,
  resetFrameAnnotationCreationDefaultsForTesting,
  setFrameAnnotationCreationDefaults,
  setFrameAnnotationTemplateSource,
} from './creation-defaults';

const original = getFrameAnnotationCreationDefaults();

afterEach(() => resetFrameAnnotationCreationDefaultsForTesting());

describe('frame annotation creation defaults', () => {
  it('projects the selected frame, callout, and step settings into one canonical snapshot', () => {
    const callout = createDefaultFrameCallout();
    const stepBadge = createDefaultFrameStepBadge();
    setFrameAnnotationCreationDefaults((current) => ({
      ...current,
      effectMode: 'blur',
      blurSettings: { ...current.blurSettings, amount: 27, blurType: 'pixelate' },
      borderSettings: { ...current.borderSettings, customCss: 'border-radius: 24px;' },
      callout,
      stepBadge,
    }));

    const snapshot = createFrameAnnotationFromDefaults({
      id: 'frame-1',
      ordering: 4,
      x: 12,
      y: 20,
    });

    expect(snapshot).toMatchObject({
      id: 'frame-1',
      ordering: 4,
      x: 12,
      y: 20,
      width: 0,
      height: 0,
      effectMode: 'blur',
      blurSettings: { amount: 27, blurType: 'pixelate' },
      borderSettings: { customCss: 'border-radius: 24px;' },
      callout,
      stepBadge,
    });
  });

  it.each(['callout', 'step-badge'] as const)(
    'creates standalone %s without a companion or inherited frame style',
    (annotationKind) => {
      setFrameAnnotationCreationDefaults((current) => ({
        ...current,
        callout: createDefaultFrameCallout(),
        stepBadge: createDefaultFrameStepBadge(),
      }));
      const snapshot = createFrameAnnotationFromDefaults({
        id: 'standalone',
        ordering: 1,
        x: 120,
        y: 90,
        annotationKind,
      });
      expect(snapshot).toMatchObject({ annotationKind, x: 119.5, y: 89.5, width: 1, height: 1 });
      expect(annotationKind === 'callout' ? snapshot.stepBadge : snapshot.callout).toBeUndefined();
      if (annotationKind === 'step-badge') {
        expect(snapshot.stepBadge?.anchor).toBe('center');
        expect(snapshot.stepBadge?.style?.sizeSource).toBe('custom');
      } else expect(snapshot.callout?.style.colorBindings?.accent).toBe('custom');
    }
  );

  it('does not expose mutable owner state to a consumer', () => {
    const first = getFrameAnnotationCreationDefaults();
    first.borderSettings.color = '#000000';

    expect(getFrameAnnotationCreationDefaults().borderSettings.color).toBe(
      original.borderSettings.color
    );
  });

  it('hydrates newSessionDefaults and resolves linkedTemplates when templateSource is frame-default', async () => {
    const highlighter = createDefaultHighlighterSettings();
    const callouts = createSystemCalloutPresetCatalog();
    const stepBadges = createSystemStepBadgePresetCatalog();
    const linkedCallout = callouts[1]!;
    const linkedStepBadge = stepBadges[1]!;
    highlighter.defaultEffectMode = 'focus';
    highlighter.borderPresets[0] = {
      ...highlighter.borderPresets[0]!,
      effects: {
        blur: { amount: 8, blurType: 'gaussian' },
        focus: { opacity: 0.5, blurAmount: 0 },
        capture: { hideFrame: false },
        linkedTemplates: {
          calloutPresetId: linkedCallout.id,
          stepBadgePresetId: linkedStepBadge.id,
        },
      },
    };

    await initializeFrameAnnotationCreationDefaults(async () => highlighter, {
      loadCalloutCatalog: async () => ({
        catalogCustomized: false,
        defaultPresetId: callouts[0]!.id,
        newSessionDefaults: { enabled: true, templateSource: 'frame-default' },
        presets: callouts,
        systemCatalogRevision: 1,
      }),
      loadStepBadgeCatalog: async () => ({
        catalogCustomized: false,
        defaultPresetId: stepBadges[0]!.id,
        newSessionDefaults: { enabled: true, templateSource: 'frame-default' },
        presets: stepBadges,
        systemCatalogRevision: 1,
      }),
    });

    expect(getFrameAnnotationCreationDefaults().effectMode).toBe('focus');
    expect(getFrameAnnotationTemplateSources()).toEqual({
      callout: 'frame-default',
      stepBadge: 'frame-default',
    });

    const linkedSnapshot = createFrameAnnotationFromDefaults({
      id: 'linked-frame',
      ordering: 1,
      x: 10,
      y: 20,
    });
    expect(linkedSnapshot.callout?.sourcePresetId).toBe(linkedCallout.id);
    expect(linkedSnapshot.stepBadge?.sourcePresetId).toBe(linkedStepBadge.id);

    setFrameAnnotationTemplateSource('callout', 'forced');
    setFrameAnnotationTemplateSource('stepBadge', 'forced');
    const forcedSnapshot = createFrameAnnotationFromDefaults({
      id: 'forced-frame',
      ordering: 2,
      x: 10,
      y: 20,
    });
    expect(forcedSnapshot.callout?.sourcePresetId).toBe(callouts[0]!.id);
    expect(forcedSnapshot.stepBadge?.sourcePresetId).toBe(stepBadges[0]!.id);
  });

  it('applies element frame, callout, and step badge settings to future creation defaults', () => {
    applyEditorFrameToFutureDefaults({
      blurSettings: { amount: 14, blurType: 'distortion', showBorder: true },
      borderSettings: { ...original.borderSettings, color: '#2563eb' },
      effectMode: 'blur',
      focusSettings: { opacity: 0.7, blurAmount: 4, showBorder: true },
    });
    const customCallout = {
      ...createDefaultFrameCallout(),
      content: { bodyHtml: 'Instance text', titleText: 'Note' },
      placement: {
        ...createDefaultFrameCallout().placement,
        manualPlacement: { centerOffsetX: 40, centerOffsetY: 50 },
      },
    };
    applyEditorCalloutToFutureDefaults(customCallout);
    const customStepBadge = {
      ...createDefaultFrameStepBadge(),
      manualPlacement: { side: 'top' as const, position: 0.5, normalOffset: 12 },
      value: '7',
    };
    applyEditorStepBadgeToFutureDefaults(customStepBadge);

    const defaults = getFrameAnnotationCreationDefaults();
    expect(defaults.effectMode).toBe('blur');
    expect(defaults.borderSettings.color).toBe('#2563eb');
    expect(defaults.callout?.content.titleText).toBe('Note');
    expect(defaults.callout?.placement.manualPlacement).toBeUndefined();
    expect(defaults.stepBadge?.value).toBe('7');
    expect(defaults.stepBadge?.manualPlacement).toBeUndefined();
    expect(getFrameAnnotationTemplateSources()).toEqual({
      callout: 'forced',
      stepBadge: 'forced',
    });
  });
});
