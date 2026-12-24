import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type React from 'react';
import { ImageUp, Trash2 } from 'lucide-react';

import { translate } from '../../../../platform/i18n';

type EditorInspectorFrameBackgroundImageActionsProps = {
  hasImage: boolean;
  onClearBackgroundImage: () => void;
  onPickBackgroundImage: () => void;
};

export function EditorInspectorFrameBackgroundImageActions(
  props: EditorInspectorFrameBackgroundImageActionsProps
): React.ReactElement {
  const { hasImage, onClearBackgroundImage, onPickBackgroundImage } = props;

  return (
    <div className="grid grid-cols-1 gap-2">
      <ProductActionButton
        compact
        tone="secondary"
        type="button"
        className="w-full"
        onClick={onPickBackgroundImage}
      >
        <ImageUp size={16} strokeWidth={2} aria-hidden="true" />
        {hasImage ? translate('editor.scene.replaceImage') : translate('editor.scene.uploadImage')}
      </ProductActionButton>
      {hasImage ? (
        <ProductActionButton
          compact
          tone="danger"
          type="button"
          className="w-full"
          onClick={onClearBackgroundImage}
        >
          <Trash2 size={16} strokeWidth={2} aria-hidden="true" />
          {translate('editor.scene.clearImage')}
        </ProductActionButton>
      ) : null}
    </div>
  );
}
