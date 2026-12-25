import { memo } from 'react';
import { PanelRightClose, PanelRightOpen, TriangleAlert, X } from 'lucide-react';
import { translate } from '../../../platform/i18n';
import { PreviewFloatingControl } from '../../../composition/library-preview/preview-floating-control';
import type { PreviewPanelProps } from './types';

export const PreviewInspectorControls = memo(function PreviewInspectorControls(
  props: Pick<
    PreviewPanelProps,
    'inspectorCollapsed' | 'onClose' | 'onInspectorToggle' | 'previewLoadStatus' | 'trashMode'
  >
) {
  const showWarning =
    props.inspectorCollapsed &&
    (props.previewLoadStatus === 'missing' || props.previewLoadStatus === 'error');
  const inspectorLabel = translate(
    showWarning
      ? 'gallery.preview.showReadFailure'
      : props.inspectorCollapsed
        ? 'gallery.preview.showInspector'
        : 'gallery.preview.hideInspector'
  );
  const InspectorIcon = showWarning
    ? TriangleAlert
    : props.inspectorCollapsed
      ? PanelRightOpen
      : PanelRightClose;

  return (
    <>
      {!props.trashMode ? (
        <PreviewFloatingControl ariaLabel={inspectorLabel} onClick={props.onInspectorToggle}>
          <InspectorIcon
            className={showWarning ? 'h-4 w-4 text-[var(--sniptale-color-danger)]' : 'h-4 w-4'}
            aria-hidden="true"
          />
        </PreviewFloatingControl>
      ) : null}
      <PreviewFloatingControl
        dismiss
        ariaLabel={translate('common.actions.close')}
        onClick={props.onClose}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </PreviewFloatingControl>
    </>
  );
});
