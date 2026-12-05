import { HighlighterPresetEditorFooter } from '../footer';
import { useEffect, useRef, useState } from 'react';
import type {
  StepBadgePreset,
  StepBadgeSettings,
} from '@sniptale/runtime-contracts/highlighter/step-badge';
import { ProductField, ProductInput } from '@sniptale/ui/product-form-controls';
import { CategorizedInspector } from '@sniptale/ui/categorized-inspector';
import { HighlighterManualInspectorSurface } from '../manual-inspector-surface';
import { ContentPopoverSection } from '@sniptale/ui/content-popover-adapter';
import { ProductModal, ProductModalBody, ProductModalHeader } from '@sniptale/ui/product-modal';
import { translate, useAppLocale } from '../../../platform/i18n';
import {
  createStepBadgeSettingsFromTemplate,
  createStepBadgeTemplateFromSettings,
} from '../../../features/highlighter/step-badge-presets/catalog';
import { getStepBadgePresetDisplayName } from '../../../features/highlighter/step-badge-presets/display-name';
import { usePresetEditorModalLifecycle } from '../modal-lifecycle';
import {
  getStepBadgeInspectorSections,
  StepBadgeColorSection,
  StepBadgeSizeSection,
} from './inspector';
import { StepBadgeCssSection } from './inspector-css';
import { StepBadgePositionGrid } from './position-grid';
import { StepBadgePresetPreview } from './thumbnail';
import { HighlighterPresetPropertyField as PropertyField } from '../inspector-field';
import { getDefaultStepBadgeAlphabet } from '../../../composition/frame-annotation-controls/step-badge/helpers';
import { AnnotationTemplateTagAssignment } from '../../annotation-template-query';
import { SegmentedRow, ToggleField } from '../../compact-inspector-controls';
import { useInspectorLayout } from '../../compact-inspector-controls/layout';
import { InspectorFieldClear } from '../../compact-inspector-controls/text-field';
import type { PresetEditorDialogContainer } from '../dialog-container';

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

type PresetEditorSection = 'numbering' | 'position' | 'size' | 'colors' | 'css';

const PREVIEW_FRAME = {
  borderColor: '#f97316',
  borderWidth: 4,
  fillColor: '#fff7ed',
  fillOpacity: 0.16,
};

function StepBadgePresetSettingsInspector(props: {
  onPatch: (value: Partial<StepBadgeSettings>) => void;
  settings: StepBadgeSettings;
}) {
  const sections = [...getStepBadgeInspectorSections()] as const;
  const renderSection = (section: PresetEditorSection) => {
    if (section === 'numbering') {
      return <StepBadgePresetNumberingSection {...props} />;
    }
    if (section === 'position') {
      return (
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
      );
    }
    if (section === 'size') {
      return (
        <StepBadgeSizeSection
          embedded
          frame={PREVIEW_FRAME}
          onChange={props.onPatch}
          settings={props.settings}
        />
      );
    }
    if (section === 'colors') {
      return (
        <StepBadgeColorSection
          embedded
          frame={PREVIEW_FRAME}
          onChange={props.onPatch}
          settings={props.settings}
        />
      );
    }
    return <StepBadgeCssSection onChange={props.onPatch} settings={props.settings} />;
  };

  return (
    <ContentPopoverSection className="!p-0 overflow-hidden">
      <HighlighterManualInspectorSurface>
        <CategorizedInspector
          ariaLabel={translate('content.stepBadge.manualNavigation')}
          dataUi="shared.step-badge-preset-editor.inspector"
          initialSection="numbering"
          renderSection={renderSection}
          sections={sections}
          showSectionHeading
        />
      </HighlighterManualInspectorSurface>
    </ContentPopoverSection>
  );
}

function StepBadgePresetNumberingSection(props: {
  onPatch: (value: Partial<StepBadgeSettings>) => void;
  settings: StepBadgeSettings;
}) {
  const locale = useAppLocale();
  const inspector = useInspectorLayout();
  const valueInputRef = useRef<HTMLInputElement>(null);
  const isAuto = props.settings.auto !== false;
  const valueLabel = translate('content.stepBadge.valueSection');
  return (
    <div className={inspector ? 'sniptale-parameter-stack' : 'grid gap-3'}>
      <ToggleField
        presentation="segments"
        label={translate('content.stepBadge.autoTitle')}
        description={translate('content.stepBadge.autoHint')}
        value={isAuto}
        onChange={(auto) => props.onPatch({ auto })}
      />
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
  const inspector = useInspectorLayout();
  const nameInput = (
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
  );
  return (
    <ProductModalBody compact className="space-y-4">
      <div className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-4">
        <StepBadgePresetPreview settings={template} />
        <div className="space-y-4">
          <ProductField label={translate('highlighter.stepBadgePresets.editor.name')}>
            {inspector ? (
              <div className="sniptale-text-value" data-framed="">
                {nameInput}
                {props.name.length > 0 ? (
                  <InspectorFieldClear
                    label={translate('highlighter.stepBadgePresets.editor.name')}
                    target={nameRef}
                  />
                ) : null}
              </div>
            ) : (
              nameInput
            )}
          </ProductField>
          <AnnotationTemplateTagAssignment onChange={props.setTagIds} value={props.tagIds} />
        </div>
      </div>
      <StepBadgePresetSettingsInspector onPatch={props.onPatch} settings={props.settings} />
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
    <PresetEditorBody
      name={name}
      onPatch={patch}
      settings={settings}
      setName={setName}
      setTagIds={setTagIds}
      tagIds={tagIds}
    />
  );
  const resetProps = props.onReset ? { onReset: props.onReset } : {};

  if (DialogContainer) {
    return (
      <DialogContainer
        title={title}
        onClose={props.onClose}
        closeDisabled={props.isSaving}
        hasUnsavedChanges={hasUnsavedChanges}
        width="460px"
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
        isOpen
        width="400px"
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
