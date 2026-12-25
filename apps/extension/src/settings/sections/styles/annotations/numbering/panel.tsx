import { translate } from '../../../../../platform/i18n';
import { getStepBadgePresetDisplayName } from '../../../../../features/highlighter/step-badge-presets/display-name';
import { StepBadgePresetPreview } from '../../../../../ui/highlighter-preset-editor/step-badge/thumbnail';
import { DEFAULT_ANNOTATION_SESSION_DEFAULTS } from '@sniptale/runtime-contracts/highlighter/border-preset';
import { AnnotationCatalogPresetsPanel } from '../catalog-presets-panel';
import { useDefaultAnnotationFramePreviewContext } from '../preview-frame-context';
import type { StepBadgePresetCatalogController } from './types';

export function StepBadgePresetsPanel({
  controller,
}: {
  controller: StepBadgePresetCatalogController;
}) {
  const previewFrame = useDefaultAnnotationFramePreviewContext();
  const isReady = !controller.isLoading && !controller.error && controller.catalog !== null;
  return (
    <AnnotationCatalogPresetsPanel
      ariaLabel={translate('highlighter.stepBadgePresets.title')}
      addLabel={translate('highlighter.stepBadgePresets.add')}
      presets={controller.catalog?.presets ?? []}
      defaultPresetId={controller.catalog?.defaultPresetId}
      isReady={isReady}
      state={controller.isLoading ? 'loading' : controller.error ? 'error' : 'ready'}
      errorState={translate('highlighter.stepBadgePresets.messages.loadError')}
      isSaving={controller.isSaving}
      lastEnabledLabel={translate('highlighter.stepBadgePresets.lastEnabled')}
      makeDefaultLabel={translate('highlighter.stepBadgePresets.makeDefault')}
      getDisplayName={getStepBadgePresetDisplayName}
      getMeta={(preset) =>
        preset.settings.style.sizeSource === 'frame-border'
          ? translate('content.stepBadge.sizeFromFrame')
          : `${preset.settings.style.diameter}${translate('highlighter.section.unitPxSuffix')}`
      }
      renderPreview={(preset) => (
        <StepBadgePresetPreview frame={previewFrame.stepBadgeFrame} settings={preset.settings} />
      )}
      actions={controller.actions}
      newSession={{
        copy: {
          enabledDescription: translate(
            'highlighter.stepBadgePresets.newSession.enabledDescription'
          ),
          enabledLabel: translate('highlighter.stepBadgePresets.newSession.enabledLabel'),
          frameTemplate: translate('highlighter.stepBadgePresets.newSession.frameTemplate'),
          primaryTemplate: translate('highlighter.stepBadgePresets.newSession.primaryTemplate'),
          sourceDescription: translate('highlighter.stepBadgePresets.newSession.sourceDescription'),
          sourceLabel: translate('highlighter.stepBadgePresets.newSession.sourceLabel'),
          sectionDescription: translate(
            'highlighter.stepBadgePresets.newSession.sectionDescription'
          ),
          sectionTitle: translate('highlighter.stepBadgePresets.newSession.sectionTitle'),
        },
        defaults: controller.catalog?.newSessionDefaults ?? DEFAULT_ANNOTATION_SESSION_DEFAULTS,
        onEnabledChange: (enabled) => void controller.actions.setNewSessionEnabled(enabled),
        onTemplateSourceChange: (source) =>
          void controller.actions.setNewSessionTemplateSource(source),
      }}
    />
  );
}
