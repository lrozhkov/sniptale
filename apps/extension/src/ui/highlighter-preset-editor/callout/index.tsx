import { ProductInput } from '@sniptale/ui/product-form-controls';
import { HighlighterPresetEditorFooter } from '../footer';
import { useEffect, useRef, useState } from 'react';
import type {
  CalloutAnchor,
  CalloutPreset,
  CalloutSettings,
  CalloutSettingsPatch,
  CalloutVisualStyle,
} from '@sniptale/runtime-contracts/highlighter/callout';
import { ProductModal, ProductModalBody, ProductModalHeader } from '@sniptale/ui/product-modal';
import { translate, useAppLocale } from '../../../platform/i18n';
import { CalloutManualSettings } from './inspector';
import { CalloutSettingsPositionGrid } from './position-grid';
import { CalloutPresetPreview } from './thumbnail';
import { useCalloutPresetEditorDraft } from './draft';
import { usePresetEditorModalLifecycle } from '../modal-lifecycle';
import { AnnotationTemplateTagAssignment } from '../../annotation-template-query';
import { clonePaint } from '@sniptale/foundation/paint';
import { OverflowHintScope } from '../../compact-inspector-controls/overflow-hint';
import { InspectorFieldClear } from '../../compact-inspector-controls/text-field';
import type { PresetEditorDialogContainer } from '../dialog-container';
import {
  PRESET_EDITOR_DIALOG_WIDTH,
  PRESET_EDITOR_INSPECTOR_STYLE,
  PREVIEW_FRAME_SWATCHES,
  PresetEditorPreviewStage,
  PreviewFrameColorSwatches,
  type PreviewBackdrop,
} from '../preview-stage';

function getPresetPlacement(anchor: CalloutAnchor): CalloutPreset['placement'] {
  if (anchor === 'middle-left') return { anchor, side: 'left' };
  if (anchor === 'middle-right') return { anchor, side: 'right' };
  if (anchor.startsWith('bottom')) return { anchor, side: 'bottom' };
  return { anchor, side: 'top' };
}

function applyStylePatch(style: CalloutVisualStyle, patch: CalloutSettingsPatch) {
  return {
    accentEdge: { ...style.accentEdge, ...patch.style?.accentEdge },
    badge: { ...style.badge, ...patch.style?.badge },
    colorBindings: { ...style.colorBindings, ...patch.style?.colorBindings },
    connector: {
      ...style.connector,
      ...patch.style?.connector,
      cornerStyle: { ...style.connector.cornerStyle, ...patch.style?.connector?.cornerStyle },
      curve: { ...style.connector.curve, ...patch.style?.connector?.curve },
      spacing: { ...style.connector.spacing, ...patch.style?.connector?.spacing },
    },
    customCss: patch.style?.customCss ?? style.customCss,
    surface: { ...style.surface, ...patch.style?.surface },
    title: {
      ...style.title,
      ...patch.style?.title,
      fillPaint: clonePaint(patch.style?.title?.fillPaint ?? style.title.fillPaint),
    },
    typography: { ...style.typography, ...patch.style?.typography },
  };
}

function createInspectorSettings(
  content: CalloutPreset['content'],
  placement: CalloutPreset['placement'],
  style: CalloutVisualStyle
): CalloutSettings {
  return {
    content: { bodyHtml: '', titleText: content.titleText },
    enabled: true,
    placement,
    style,
  };
}

type CalloutPresetEditorProps = {
  dialogContainer?: PresetEditorDialogContainer;
  isOpen: boolean;
  isNew?: boolean;
  isSaving: boolean;
  preset: CalloutPreset;
  onClose: () => void;
  onReset?: (() => void | Promise<void>) | undefined;
  onSave: (preset: CalloutPreset) => void | Promise<void>;
};

function PresetEditorBody(props: {
  content: CalloutPreset['content'];
  name: string;
  placement: CalloutPreset['placement'];
  setName: (value: string) => void;
  setTagIds: (value: string[]) => void;
  setContent: (value: CalloutPreset['content']) => void;
  setPlacement: (value: CalloutPreset['placement']) => void;
  setStyle: (value: CalloutVisualStyle) => void;
  style: CalloutVisualStyle;
  tagIds: string[];
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  const [backdrop, setBackdrop] = useState<PreviewBackdrop>('light');
  const [frameSwatch, setFrameSwatch] = useState(PREVIEW_FRAME_SWATCHES[0]!);
  const frameColors = {
    borderColor: frameSwatch.borderColor,
    fillColor: frameSwatch.fillColor,
  };

  return (
    <ProductModalBody compact className="space-y-3">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-3">
        <div className="min-w-0">
          <label
            className={[
              'mb-1 block text-[13px] leading-[18px] font-normal',
              'text-[var(--sniptale-color-text-secondary)]',
            ].join(' ')}
          >
            {translate('highlighter.calloutPresets.editor.name')}
          </label>
          <div className="sniptale-text-value" data-framed="">
            <ProductInput
              ref={nameRef}
              aria-label={translate('highlighter.calloutPresets.editor.name')}
              placeholder={translate('highlighter.calloutPresets.editor.name')}
              maxLength={64}
              onChange={(event) => props.setName(event.target.value)}
              type="text"
              value={props.name}
            />
            {props.name.length > 0 ? (
              <InspectorFieldClear
                label={translate('highlighter.calloutPresets.editor.name')}
                target={nameRef}
              />
            ) : null}
          </div>
        </div>
        <div className="min-w-0">
          <AnnotationTemplateTagAssignment onChange={props.setTagIds} value={props.tagIds} />
        </div>
      </div>
      <div
        className="grid grid-cols-[240px_minmax(0,1fr)] items-start gap-4"
        data-ui="shared.callout-preset-editor.layout"
      >
        <PresetEditorPreviewStage
          backdrop={backdrop}
          controls={
            <PreviewFrameColorSwatches onSelect={setFrameSwatch} selectedId={frameSwatch.id} />
          }
          dataUi="shared.callout-preset-editor.preview-panel"
          onBackdropChange={setBackdrop}
        >
          <CalloutPresetPreview
            editor
            frameColors={frameColors}
            placement={props.placement}
            style={props.style}
          />
        </PresetEditorPreviewStage>
        <div className="min-w-0" style={PRESET_EDITOR_INSPECTOR_STYLE}>
          <CalloutManualSettings
            frameColors={frameColors}
            settings={createInspectorSettings(props.content, props.placement, props.style)}
            positionSection={
              <div className="grid gap-2" data-ui="shared.callout-preset-editor.position">
                <div className="text-[12px] leading-4 font-medium text-[var(--sniptale-color-text-secondary)]">
                  {translate('highlighter.calloutPresets.editor.defaultPosition')}
                </div>
                <CalloutSettingsPositionGrid
                  anchor={props.placement.anchor}
                  layout="square"
                  onChange={(anchor) =>
                    props.setPlacement({
                      ...getPresetPlacement(anchor),
                      connectorAttachments: props.placement.connectorAttachments ?? {
                        block: { mode: 'auto' },
                        frame: { mode: 'auto' },
                      },
                    })
                  }
                />
              </div>
            }
            onChange={(patch) => {
              if (patch.content?.titleText !== undefined) {
                props.setContent({ titleText: patch.content.titleText });
              }
              props.setStyle(applyStylePatch(props.style, patch));
            }}
          />
        </div>
      </div>
    </ProductModalBody>
  );
}

export function CalloutPresetEditor(props: CalloutPresetEditorProps) {
  const DialogContainer = props.dialogContainer;
  const locale = useAppLocale();
  const modalRootRef = useRef<HTMLDivElement>(null);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [initialTagIds, setInitialTagIds] = useState<string[]>([]);
  const source = props.preset;
  const draft = useCalloutPresetEditorDraft({ isOpen: props.isOpen, locale, source });
  useEffect(() => {
    if (props.isOpen) {
      const nextTagIds = props.isNew ? [] : (source.tagIds ?? []);
      setTagIds(nextTagIds);
      setInitialTagIds(nextTagIds);
    }
  }, [props.isNew, props.isOpen, source.id, source.tagIds]);
  usePresetEditorModalLifecycle({
    isOpen: !DialogContainer && props.isOpen && Boolean(draft.style && draft.preset),
    modalRootRef,
    onClose: props.onClose,
  });
  if (!props.isOpen || !draft.style || !draft.preset) return null;
  const preset = draft.preset;
  const title = translate(
    props.isNew
      ? 'highlighter.calloutPresets.editor.newTitle'
      : 'highlighter.calloutPresets.editor.editTitle'
  );
  const hasUnsavedChanges =
    draft.hasUnsavedChanges || JSON.stringify(tagIds) !== JSON.stringify(initialTagIds);
  const body = (
    <OverflowHintScope>
      <PresetEditorBody
        content={preset.content}
        name={draft.name}
        placement={draft.placement}
        setName={draft.setName}
        setTagIds={setTagIds}
        setContent={draft.setContent}
        setPlacement={draft.setPlacement}
        setStyle={draft.setStyle}
        style={draft.style}
        tagIds={tagIds}
      />
    </OverflowHintScope>
  );
  const resetProps =
    source.origin === 'system' && source.customized === true && props.onReset
      ? { onReset: props.onReset }
      : {};
  const save = () => void props.onSave({ ...preset, tagIds });

  if (DialogContainer) {
    return (
      <DialogContainer
        dialogClassName="sniptale-highlighter-preset-editor-dialog"
        title={title}
        onClose={props.onClose}
        closeDisabled={props.isSaving}
        hasUnsavedChanges={hasUnsavedChanges}
        width={PRESET_EDITOR_DIALOG_WIDTH}
      >
        {({ requestClose }) => (
          <>
            {body}
            <HighlighterPresetEditorFooter
              cancelDisabled={props.isSaving}
              resetLabel={translate('highlighter.calloutPresets.reset')}
              isSaving={props.isSaving}
              name={draft.name}
              onClose={requestClose}
              {...resetProps}
              onSave={save}
            />
          </>
        )}
      </DialogContainer>
    );
  }

  return (
    <div ref={modalRootRef} style={{ display: 'contents' }}>
      <ProductModal
        dialogClassName="sniptale-highlighter-preset-editor-dialog"
        isOpen
        width={PRESET_EDITOR_DIALOG_WIDTH}
        maxWidth="94vw"
        maxHeight="86vh"
        scrollable
        onClose={props.onClose}
      >
        <ProductModalHeader compact title={title} onClose={props.onClose} />
        {body}
        <HighlighterPresetEditorFooter
          resetLabel={translate('highlighter.calloutPresets.reset')}
          isSaving={props.isSaving}
          name={draft.name}
          onClose={props.onClose}
          {...resetProps}
          onSave={save}
        />
      </ProductModal>
    </div>
  );
}
