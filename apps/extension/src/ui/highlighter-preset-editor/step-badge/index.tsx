import { HighlighterPresetEditorFooter } from '../footer';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type {
  StepBadgeAnchor,
  StepBadgePreset,
  StepBadgeSettings,
} from '@sniptale/runtime-contracts/highlighter/step-badge';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import { ProductModal, ProductModalBody, ProductModalHeader } from '@sniptale/ui/product-modal';
import { translate, useAppLocale } from '../../../platform/i18n';
import {
  createStepBadgeSettingsFromTemplate,
  createStepBadgeTemplateFromSettings,
} from '../../../features/highlighter/step-badge-presets/catalog';
import { getStepBadgePresetDisplayName } from '../../../features/highlighter/step-badge-presets/display-name';
import { usePresetEditorModalLifecycle } from '../modal-lifecycle';
import { OverflowHintScope } from '../../compact-inspector-controls/overflow-hint';
import { WorkspaceInspectorTabs } from '../../workspace-inspector-categories';
import {
  getStepBadgeInspectorSections,
  StepBadgeAppearanceSection,
  type StepBadgeInspectorSection,
} from './inspector';
import { StepBadgeCssSection } from './inspector-css';
import { StepBadgePositionGrid } from './position-grid';
import { StepBadgePresetPreview } from './thumbnail';
import { HighlighterPresetPropertyField as PropertyField } from '../inspector-field';
import { getDefaultStepBadgeAlphabet } from '../../../composition/frame-annotation-controls/step-badge/helpers';
import { AnnotationTemplateTagAssignment } from '../../annotation-template-query';
import { SegmentedRow, ToggleField } from '../../compact-inspector-controls';
import { InspectorFieldClear } from '../../compact-inspector-controls/text-field';
import type { PresetEditorDialogContainer } from '../dialog-container';
import {
  PRESET_EDITOR_DIALOG_WIDTH,
  PRESET_EDITOR_INSPECTOR_STYLE,
  PREVIEW_FRAME_SWATCHES,
  PresetEditorPreviewStage,
  PreviewFrameColorSwatches,
  type PreviewBackdrop,
  type PreviewFramePreset,
} from '../preview-stage';

type StepBadgePresetEditorProps = {
  dialogContainer?: PresetEditorDialogContainer;
  isNew?: boolean;
  isOpen: boolean;
  isSaving: boolean;
  preset: StepBadgePreset;
  onClose: () => void;
  onReset?: (() => void | Promise<void>) | undefined;
  onSave: (preset: StepBadgePreset) => void | Promise<void>;
};

function getAnchorPositionStyle(
  anchor: StepBadgeAnchor,
  offsets: readonly ('up' | 'down' | 'left' | 'right')[]
): CSSProperties {
  const vertical = anchor.startsWith('top') ? 0 : anchor.startsWith('bottom') ? 100 : 50;
  const horizontal = anchor.endsWith('left') ? 0 : anchor.endsWith('right') ? 100 : 50;
  const shiftX = (offsets.includes('right') ? 12 : 0) - (offsets.includes('left') ? 12 : 0);
  const shiftY = (offsets.includes('down') ? 12 : 0) - (offsets.includes('up') ? 12 : 0);
  return {
    left: `${horizontal}%`,
    top: `${vertical}%`,
    transform: `translate(calc(-50% + ${shiftX}px), calc(-50% + ${shiftY}px))`,
  };
}

function StepBadgePresetSettingsInspector(props: {
  frame: PreviewFramePreset;
  onPatch: (value: Partial<StepBadgeSettings>) => void;
  settings: StepBadgeSettings;
}) {
  const sections = [...getStepBadgeInspectorSections()];
  const renderSection = (section: StepBadgeInspectorSection) => {
    if (section === 'numbering') {
      return (
        <div className="grid gap-2">
          <StepBadgePresetNumberingSection onPatch={props.onPatch} settings={props.settings} />
          <div className="border-t border-solid border-[var(--sniptale-color-border-soft)] pt-2">
            <StepBadgePositionGrid
              anchor={props.settings.anchor ?? 'top-left'}
              offsets={props.settings.offsetDirections ?? []}
              onAnchorChange={(anchor) => props.onPatch({ anchor })}
              onOffsetToggle={(direction) =>
                props.onPatch({
                  offsetDirections: toggleOffset(props.settings.offsetDirections ?? [], direction),
                })
              }
            />
          </div>
        </div>
      );
    }
    if (section === 'appearance') {
      return (
        <StepBadgeAppearanceSection
          embedded
          frame={props.frame}
          onChange={props.onPatch}
          settings={props.settings}
        />
      );
    }
    return <StepBadgeCssSection onChange={props.onPatch} settings={props.settings} />;
  };

  return (
    <div
      className="min-w-0"
      data-ui="shared.highlighter-manual-inspector-surface"
      style={PRESET_EDITOR_INSPECTOR_STYLE}
    >
      <WorkspaceInspectorTabs
        ariaLabel={translate('content.stepBadge.manualNavigation')}
        dataUi="shared.step-badge-preset-editor.inspector"
        hideSectionHeading
        initialSection="numbering"
        renderSection={renderSection}
        sectionFamily="annotation-step-badge-preset-editor"
        sections={sections}
      />
    </div>
  );
}

function StepBadgePresetNumberingSection(props: {
  onPatch: (value: Partial<StepBadgeSettings>) => void;
  settings: StepBadgeSettings;
}) {
  const locale = useAppLocale();
  const valueInputRef = useRef<HTMLInputElement>(null);
  const isAuto = props.settings.auto !== false;
  const valueLabel = translate('content.stepBadge.valueSection');
  return (
    <div className="sniptale-parameter-stack">
      <div title={translate('content.stepBadge.autoHint')}>
        <ToggleField
          label={translate('content.stepBadge.autoTitle')}
          value={isAuto}
          onChange={(auto) => props.onPatch({ auto })}
        />
      </div>
      {isAuto ? (
        <>
          <SegmentedRow<'number' | 'letter'>
            label={translate('content.stepBadge.typeLabel')}
            ariaLabel={translate('content.stepBadge.typeLabel')}
            value={props.settings.type === 'letter' ? 'letter' : 'number'}
            options={[
              { value: 'number', label: translate('content.stepBadge.typeNumber') },
              { value: 'letter', label: translate('content.stepBadge.typeLetter') },
            ]}
            onChange={(type) =>
              props.onPatch(
                type === 'letter'
                  ? { type, alphabet: getDefaultStepBadgeAlphabet(locale) }
                  : { type }
              )
            }
          />
          {props.settings.type === 'letter' ? (
            <SegmentedRow<'cyrillic' | 'latin'>
              label={translate('content.stepBadge.alphabetLabel')}
              ariaLabel={translate('content.stepBadge.alphabetLabel')}
              value={props.settings.alphabet === 'latin' ? 'latin' : 'cyrillic'}
              options={[
                { value: 'cyrillic', label: translate('content.stepBadge.alphabetCyrillic') },
                { value: 'latin', label: translate('content.stepBadge.alphabetLatin') },
              ]}
              onChange={(alphabet) => props.onPatch({ alphabet })}
            />
          ) : null}
        </>
      ) : (
        <PropertyField label={valueLabel}>
          <div className="sniptale-text-value" data-framed="">
            <ProductInput
              ref={valueInputRef}
              aria-label={valueLabel}
              className="sniptale-step-badge-input"
              maxLength={2}
              onChange={(event) => props.onPatch({ value: event.currentTarget.value })}
              type="text"
              value={props.settings.value}
            />
            {props.settings.value.length > 0 ? (
              <InspectorFieldClear label={valueLabel} target={valueInputRef} />
            ) : null}
          </div>
        </PropertyField>
      )}
    </div>
  );
}

function PresetEditorBody(props: {
  name: string;
  onPatch: (value: Partial<StepBadgeSettings>) => void;
  settings: StepBadgeSettings;
  setName: (value: string) => void;
  setTagIds: (value: string[]) => void;
  tagIds: string[];
}) {
  const template = createStepBadgeTemplateFromSettings(props.settings);
  const nameRef = useRef<HTMLInputElement>(null);
  const [backdrop, setBackdrop] = useState<PreviewBackdrop>('light');
  const [frameSwatch, setFrameSwatch] = useState(PREVIEW_FRAME_SWATCHES[0]!);
  const anchor = props.settings.anchor ?? 'top-left';
  const offsets = props.settings.offsetDirections ?? [];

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
            {translate('highlighter.stepBadgePresets.editor.name')}
          </label>
          <div className="sniptale-text-value" data-framed="">
            <ProductInput
              ref={nameRef}
              aria-label={translate('highlighter.stepBadgePresets.editor.name')}
              placeholder={translate('highlighter.stepBadgePresets.editor.name')}
              className="cursor-text"
              maxLength={64}
              style={{ cursor: 'text' }}
              value={props.name}
              onChange={(event) => props.setName(event.target.value)}
            />
            {props.name.length > 0 ? (
              <InspectorFieldClear
                label={translate('highlighter.stepBadgePresets.editor.name')}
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
        data-ui="shared.step-badge-preset-editor.layout"
      >
        <PresetEditorPreviewStage
          backdrop={backdrop}
          controls={
            <PreviewFrameColorSwatches onSelect={setFrameSwatch} selectedId={frameSwatch.id} />
          }
          dataUi="shared.step-badge-preset-editor.preview-panel"
          onBackdropChange={setBackdrop}
        >
          <div
            aria-hidden="true"
            className="relative h-[96px] w-[140px] rounded-[6px]"
            data-step-badge-preview-anchor={anchor}
            data-ui="shared.step-badge-preset-editor.preview-frame"
            style={{
              backgroundColor: frameSwatch.fillColor,
              border: `${frameSwatch.borderWidth}px solid ${frameSwatch.borderColor}`,
            }}
          >
            <div
              className="absolute transition-transform duration-150"
              style={getAnchorPositionStyle(anchor, offsets)}
            >
              <StepBadgePresetPreview frame={frameSwatch} settings={template} />
            </div>
          </div>
        </PresetEditorPreviewStage>
        <StepBadgePresetSettingsInspector
          frame={frameSwatch}
          onPatch={props.onPatch}
          settings={props.settings}
        />
      </div>
    </ProductModalBody>
  );
}

export function StepBadgePresetEditor(props: StepBadgePresetEditorProps) {
  const DialogContainer = props.dialogContainer;
  const locale = useAppLocale();
  const modalRootRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState('');
  const [settings, setSettings] = useState<StepBadgeSettings | null>(null);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [initialSnapshot, setInitialSnapshot] = useState<string | null>(null);

  useEffect(() => {
    if (!props.isOpen) return;
    const nextName = props.isNew ? '' : getStepBadgePresetDisplayName(props.preset, locale);
    const nextSettings = createStepBadgeSettingsFromTemplate(
      props.preset.settings,
      props.preset.id
    );
    const nextTagIds = props.isNew ? [] : (props.preset.tagIds ?? []);
    setName(nextName);
    setSettings(nextSettings);
    setTagIds(nextTagIds);
    setInitialSnapshot(
      JSON.stringify({ name: nextName, settings: nextSettings, tagIds: nextTagIds })
    );
  }, [locale, props.isNew, props.isOpen, props.preset]);

  usePresetEditorModalLifecycle({
    isOpen: !DialogContainer && props.isOpen && settings !== null,
    modalRootRef,
    onClose: props.onClose,
  });

  if (!props.isOpen || !settings) return null;
  const template = createStepBadgeTemplateFromSettings(settings);
  const patch = (value: Partial<StepBadgeSettings>) =>
    setSettings((current) =>
      current
        ? { ...current, ...value, ...(value.style ? { style: { ...value.style } } : {}) }
        : current
    );
  const save = () =>
    void props.onSave({
      ...props.preset,
      ...(props.isNew ? { id: '', origin: 'user' as const } : {}),
      name: name.trim(),
      settings: template,
      tagIds,
    });
  const title = translate(
    props.isNew
      ? 'highlighter.stepBadgePresets.editor.newTitle'
      : 'highlighter.stepBadgePresets.editor.editTitle'
  );
  const hasUnsavedChanges =
    initialSnapshot !== null && JSON.stringify({ name, settings, tagIds }) !== initialSnapshot;
  const body = (
    <OverflowHintScope>
      <PresetEditorBody
        name={name}
        onPatch={patch}
        settings={settings}
        setName={setName}
        setTagIds={setTagIds}
        tagIds={tagIds}
      />
    </OverflowHintScope>
  );
  const resetProps = props.onReset ? { onReset: props.onReset } : {};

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
              resetLabel={translate('highlighter.stepBadgePresets.reset')}
              isSaving={props.isSaving}
              name={name}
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
        maxHeight="88vh"
        scrollable
        onClose={props.onClose}
      >
        <ProductModalHeader compact title={title} onClose={props.onClose} />
        {body}
        <HighlighterPresetEditorFooter
          resetLabel={translate('highlighter.stepBadgePresets.reset')}
          isSaving={props.isSaving}
          name={name}
          onClose={props.onClose}
          {...resetProps}
          onSave={save}
        />
      </ProductModal>
    </div>
  );
}

function toggleOffset(
  offsets: NonNullable<StepBadgeSettings['offsetDirections']>,
  direction: NonNullable<StepBadgeSettings['offsetDirections']>[number]
) {
  return offsets.includes(direction)
    ? offsets.filter((item) => item !== direction)
    : [...offsets, direction];
}
