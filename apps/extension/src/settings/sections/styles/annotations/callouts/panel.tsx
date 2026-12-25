import { translate } from '../../../../../platform/i18n';
import { getCalloutPresetDisplayName } from '../../../../../features/highlighter/callout-presets/display-name';
import { CalloutPresetPreview } from '../../../../../ui/highlighter-preset-editor/callout/thumbnail';
import { DEFAULT_ANNOTATION_SESSION_DEFAULTS } from '@sniptale/runtime-contracts/highlighter/border-preset';
import { AnnotationCatalogPresetsPanel } from '../catalog-presets-panel';
import { useDefaultAnnotationFramePreviewContext } from '../preview-frame-context';
import type { CalloutPresetCatalogController } from './types';

type Preset = NonNullable<CalloutPresetCatalogController['catalog']>['presets'][number];

function getConnectorLabel(kind: Preset['style']['connector']['kind']): string {
  if (kind === 'wedge') return translate('highlighter.calloutPresets.connector.wedge');
  if (kind === 'line') return translate('highlighter.calloutPresets.connector.line');
  return translate('highlighter.calloutPresets.connector.none');
}

export function CalloutPresetsPanel({
  controller,
}: {
  controller: CalloutPresetCatalogController;
}) {
  const previewFrame = useDefaultAnnotationFramePreviewContext();
  const isReady = !controller.isLoading && !controller.error && controller.catalog !== null;
  return (
    <AnnotationCatalogPresetsPanel
      ariaLabel={translate('highlighter.calloutPresets.title')}
      addLabel={translate('highlighter.calloutPresets.add')}
      presets={controller.catalog?.presets ?? []}
      defaultPresetId={controller.catalog?.defaultPresetId}
      isReady={isReady}
      state={controller.isLoading ? 'loading' : controller.error ? 'error' : 'ready'}
      errorState={translate('highlighter.calloutPresets.messages.loadError')}
      isSaving={controller.isSaving}
      lastEnabledLabel={translate('highlighter.calloutPresets.lastEnabled')}
      makeDefaultLabel={translate('highlighter.calloutPresets.makeDefault')}
      getDisplayName={getCalloutPresetDisplayName}
      getMeta={(preset) => getConnectorLabel(preset.style.connector.kind)}
      renderPreview={(preset) => (
        <CalloutPresetPreview
          frameColors={previewFrame.calloutFrameColors}
          placement={preset.placement}
          style={preset.style}
        />
      )}
      actions={controller.actions}
      newSession={{
        copy: {
          enabledDescription: translate('highlighter.calloutPresets.newSession.enabledDescription'),
          enabledLabel: translate('highlighter.calloutPresets.newSession.enabledLabel'),
          frameTemplate: translate('highlighter.calloutPresets.newSession.frameTemplate'),
          primaryTemplate: translate('highlighter.calloutPresets.newSession.primaryTemplate'),
          sourceDescription: translate('highlighter.calloutPresets.newSession.sourceDescription'),
          sourceLabel: translate('highlighter.calloutPresets.newSession.sourceLabel'),
          sectionDescription: translate('highlighter.calloutPresets.newSession.sectionDescription'),
          sectionTitle: translate('highlighter.calloutPresets.newSession.sectionTitle'),
        },
        defaults: controller.catalog?.newSessionDefaults ?? DEFAULT_ANNOTATION_SESSION_DEFAULTS,
        onEnabledChange: (enabled) => void controller.actions.setNewSessionEnabled(enabled),
        onTemplateSourceChange: (source) =>
          void controller.actions.setNewSessionTemplateSource(source),
      }}
    />
  );
}
