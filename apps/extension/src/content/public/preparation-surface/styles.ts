import inspectorDisclosureStyles from '../../../ui/compact-inspector-controls/disclosure.css?inline';
import inspectorSectionTabsStyles from '../../../ui/inspector-section-tabs.css?inline';
import workspaceInspectorCategoriesStyles from '../../../ui/workspace-inspector-categories.css?inline';
import inspectorSurfaceStyles from '../../../ui/compact-inspector-controls/inspector-surface.css?inline';
import drawingParameterStyles from '../../../ui/drawing-tools/parameter.css?inline';
import inspectorNumericStyles from '../../../ui/compact-inspector-controls/inspector-numeric-fields.css?inline';
import inspectorSelectStyles from '../../../ui/compact-inspector-controls/inspector-select.css?inline';
import inspectorColorStyles from '../../../ui/color-selector/inspector-color-value.css?inline';
import colorPickerStyles from '../../../ui/color-selector/picker.css?inline';
import paintTriggerStyles from '../../../ui/paint-selector/trigger.css?inline';
import baseStyles from '@sniptale/ui/styles?inline';
import aiModalStyles from '@sniptale/ui/styles/ai-modal?inline';
import glassStyles from '@sniptale/ui/styles/glass?inline';
import toolbarStyles from '@sniptale/ui/styles/toolbar?inline';
import overlayStyles from '@sniptale/ui/styles/overlays?inline';
import {
  normalizeContentEntrypointRemUnits,
  resolveContentEntrypointStyleUrls,
} from '../../platform/dom-host/shadow-styles';
import contentRuntimeEffectsStyles from './effects.css?inline';
import contentAiPickerStyles from '../../overlay/ai/pick/runtime/styles.css?inline';
import designReviewSettingsStyles from '../../overlay/design-review/settings/styles.css?inline';
import designReviewCheckStyles from '../../overlay/design-review/checks/styles.css?inline';
import frameSettingsPopoverStyles from '../../../composition/frame-annotation-controls/frame/styles.css?inline';
import calloutSettingsPopoverStyles from '../../../composition/frame-annotation-controls/callout/styles.css?inline';
import settingsPopoverStyles from '../../../composition/frame-annotation-controls/popover/styles.css?inline';
import frameAnnotationInteractionStyles from '../../../features/highlighter/frame-annotation/interaction/styles.css?inline';
import frameAnnotationCalloutFontStyles from '../../../features/highlighter/frame-annotation/callout/font.css?inline';
import contentHostStyles from './host.css?inline';

export { installContentInterfaceFonts } from './interface-fonts';

export { normalizeContentEntrypointRemUnits, resolveContentEntrypointStyleUrls };

export function createContentEntrypointStyles(): string {
  return normalizeContentEntrypointRemUnits(
    resolveContentEntrypointStyleUrls(
      [
        contentHostStyles,
        inspectorSurfaceStyles,
        inspectorNumericStyles,
        drawingParameterStyles,
        inspectorSelectStyles,
        inspectorColorStyles,
        inspectorDisclosureStyles,
        inspectorSectionTabsStyles,
        workspaceInspectorCategoriesStyles,
        colorPickerStyles,
        paintTriggerStyles,
        baseStyles,
        aiModalStyles,
        glassStyles,
        toolbarStyles,
        overlayStyles,
        contentRuntimeEffectsStyles,
        contentAiPickerStyles,
        designReviewSettingsStyles,
        designReviewCheckStyles,
        frameSettingsPopoverStyles,
        calloutSettingsPopoverStyles,
        settingsPopoverStyles,
        frameAnnotationInteractionStyles,
        frameAnnotationCalloutFontStyles,
      ].join('\n')
    )
  );
}

export { createContentEntrypointStyles as createPreparationSurfaceStyles };
