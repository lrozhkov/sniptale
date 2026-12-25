import { translate } from '../../../platform/i18n';
import { LinkedDimensions } from '../../../ui/compact-inspector-controls/linked-dimensions';

interface SizeControlsRowProps {
  width: number;
  height: number;
  maxWidth?: number | undefined;
  maxHeight?: number | undefined;
  locked: boolean;
  onWidthChange: (value: number) => void;
  onHeightChange: (value: number) => void;
  onToggleLock: () => void;
  widthInputDataUi?: string;
  heightInputDataUi?: string;
  dataUi?: string;
  dataSizePanelDimensions?: boolean;
  className?: string;
}

/**
 * Canonical editor-owned size row. It keeps the visual/layout contract aligned across file menu,
 * expanded inspector, and compact popovers while leaving commit semantics to the owning surface.
 */
export function SizeControlsRow(props: SizeControlsRowProps) {
  return (
    <LinkedDimensions
      {...props}
      widthLabel={translate('editor.compact.widthDimension')}
      heightLabel={translate('editor.compact.heightDimension')}
      lockLabel={translate('editor.compact.keepAspectRatio')}
      lockDataUi="editor.size-controls.aspect-toggle"
    />
  );
}
