import { ArrowLeft } from 'lucide-react';
import { translate } from '../../../platform/i18n';
import { resolveLayerEffectsActiveLayer } from '../../inspector/layer-effects/helpers';
import { EditorInspectorContent } from '../../inspector/content';
import { createEditorInspectorContentPanelProps } from '../../inspector/sidebar-expanded-content/helpers';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { EditorFloatingDocumentController } from './document-bar';

export function EditorFloatingLayerEffectsPanel({
  documentController,
  hasImage,
}: {
  documentController: EditorFloatingDocumentController;
  hasImage: boolean;
}) {
  const contentProps = createEditorInspectorContentPanelProps(hasImage, documentController);
  const layer = resolveLayerEffectsActiveLayer(
    contentProps.layers,
    contentProps.selection,
    contentProps.layerEffectsState.layerId
  );
  const backLabel = translate('editor.toolbar.layerEffectsBackToLayers');

  return (
    <div data-ui="editor.floating.layer-effects-panel" className="flex min-h-0 flex-1 flex-col">
      <div
        className={
          'layer-effects-panel-back flex min-w-0 shrink-0 items-center border-b ' +
          'border-[var(--sniptale-color-border-soft)] px-3'
        }
      >
        <ProductActionButton
          compact
          tone="secondary"
          className={layer ? 'w-8 shrink-0 px-0!' : undefined}
          aria-label={backLabel}
          title={backLabel}
          onClick={() => documentController.setInspector('tool')}
          data-ui="editor.floating.layer-effects-panel.back"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          {layer ? null : backLabel}
        </ProductActionButton>
        {layer ? (
          <h2
            className="min-w-0 flex-1 truncate text-sm font-semibold"
            data-ui="editor.floating.layer-effects-panel.name"
            title={layer.name}
          >
            {layer.name}
          </h2>
        ) : null}
      </div>
      <div className="layer-effects-viewport min-h-0 flex-1 overflow-hidden">
        <EditorInspectorContent
          {...contentProps}
          inspector="layer-effects"
          showDocumentActions={false}
          confirmDialog={null}
        />
      </div>
    </div>
  );
}
