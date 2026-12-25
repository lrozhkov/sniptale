import type React from 'react';

import type { EditorFrameSettings } from '../../../features/editor/document/types';
import { translate } from '../../../platform/i18n';
import {
  ProductGlassLinkedPaddingFields,
  type ProductGlassLinkedPaddingValue,
} from '@sniptale/ui/product-glass-controls';
import { NumericValueField } from '../../chrome/ui';
import { PanelSection, useInspectorNumericDraft } from './shared';

type PaddingSide = keyof ProductGlassLinkedPaddingValue;

function selectFramePadding(frame: EditorFrameSettings): ProductGlassLinkedPaddingValue {
  return {
    top: frame.paddingTop,
    right: frame.paddingRight,
    bottom: frame.paddingBottom,
    left: frame.paddingLeft,
  };
}

function updateFramePadding(
  setFrameDraft: React.Dispatch<React.SetStateAction<EditorFrameSettings>>,
  padding: ProductGlassLinkedPaddingValue
) {
  setFrameDraft((frameDraft) => ({
    ...frameDraft,
    paddingTop: padding.top,
    paddingRight: padding.right,
    paddingBottom: padding.bottom,
    paddingLeft: padding.left,
  }));
}

export function FramePaddingFields(props: {
  frameDraft: EditorFrameSettings;
  setFrameDraft: React.Dispatch<React.SetStateAction<EditorFrameSettings>>;
  previewFrameDraft?: React.Dispatch<React.SetStateAction<EditorFrameSettings>> | undefined;
}) {
  const previewFrameDraft = props.previewFrameDraft;
  return (
    <div className="relative" data-ui="editor.frame.padding-fields">
      <ProductGlassLinkedPaddingFields
        fieldLayout="full-row"
        labels={{
          padding: translate('editor.scene.paddingAroundImage'),
          top: translate('highlighter.editor.paddingTop'),
          right: translate('highlighter.editor.paddingRight'),
          bottom: translate('highlighter.editor.paddingBottom'),
          left: translate('highlighter.editor.paddingLeft'),
          link: translate('highlighter.editor.paddingLinked'),
          unlink: translate('highlighter.editor.paddingSeparate'),
        }}
        padding={selectFramePadding(props.frameDraft)}
        onPreviewChange={
          previewFrameDraft
            ? (padding) => updateFramePadding(previewFrameDraft, padding)
            : undefined
        }
        onChange={(padding) => updateFramePadding(props.setFrameDraft, padding)}
        renderValueField={({ label, onChange, onPreview, side, value }) => (
          <PaddingValue
            label={label}
            value={value}
            onPreview={onPreview}
            onChange={onChange}
            side={side}
          />
        )}
      />
    </div>
  );
}

function PaddingValue(props: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  onPreview?: ((value: number) => void) | undefined;
  side: PaddingSide;
}) {
  const draft = useInspectorNumericDraft(props.value, props.onChange, props.onPreview);
  return (
    <div className="min-w-0" data-padding-side={props.side} data-padding-hover={props.side}>
      <NumericValueField
        className="w-full!"
        density="compact"
        focusAppearance="accent-box"
        label={props.label}
        max={4096}
        min={0}
        {...draft}
        unit="px"
      />
    </div>
  );
}

export function FramePaddingSection(props: {
  frameDraft: EditorFrameSettings;
  framePaddingSummary?: string;
  hideHeader?: boolean;
  setFrameDraft: React.Dispatch<React.SetStateAction<EditorFrameSettings>>;
  previewFrameDraft?: React.Dispatch<React.SetStateAction<EditorFrameSettings>> | undefined;
}) {
  return (
    <PanelSection
      label={translate('editor.scene.scenePaddingSection')}
      hideHeader={props.hideHeader ?? false}
    >
      <FramePaddingFields
        frameDraft={props.frameDraft}
        setFrameDraft={props.setFrameDraft}
        previewFrameDraft={props.previewFrameDraft}
      />
    </PanelSection>
  );
}
