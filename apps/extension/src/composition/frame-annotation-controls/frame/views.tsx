import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';

import { ContentPopoverSection } from '@sniptale/ui/content-popover-adapter';
import type { AnnotationTemplateTag } from '@sniptale/runtime-contracts/highlighter/annotation-template-tags';
import {
  ProductGlassPresetItem,
  ProductGlassPresetList,
  ProductGlassPresetMeta,
  ProductGlassPresetPreview,
} from '@sniptale/ui/product-glass-controls';
import { translate, useAppLocale } from '../../../platform/i18n';
import type {
  BlurSettings,
  BlurType,
  BorderPreset,
  EffectMode,
  FocusSettings,
  HighlighterSettings,
} from '../../../features/highlighter/contracts';
import { getBorderPresetPreviewStyle } from './helpers';
import { getBorderPresetDisplayName } from '../../../features/highlighter/presets/display-name';
import { PresetNameWithOverflowHint } from '../../../ui/compact-inspector-controls/overflow-hint';
import { BorderStyleInspector } from '../../../ui/highlighter-preset-editor/fields/inspector';
import type { LinkedAnnotationTemplateOptions } from '../../../ui/highlighter-preset-editor/fields/inspector';
import { HighlighterManualInspectorSurface } from '../../../ui/highlighter-preset-editor/manual-inspector-surface';
import { BorderManualSaveSettings } from '../../../ui/highlighter-preset-editor/fields/save-settings';
import type {
  AppliedBorderSettings,
  BorderVisualStylePatch,
} from '../../../features/highlighter/contracts';
import type { FloatingPopoverDrag } from '../popover/drag';
import { SettingsPopoverHeader, type SettingsPopoverContext } from '../popover/header';
import { useAnnotationPopoverHeight } from '../popover/use-popover-height';
import { PresetListCustomizeFooter, TemplateForkFooterBar } from '../popover/fork-footer';
import { selectOrClosePopoverPreset } from '../popover/preset-selection';
import { useOpeningPresetSelection } from '../popover/preset-order';
import {
  AnnotationTemplateQueryControls,
  AnnotationTemplateQueryEmpty,
  AnnotationTemplatePresetMetaLine,
  AnnotationTemplateQueryResults,
  queryAnnotationTemplateValues,
  resolveAnnotationTemplateTags,
  useAnnotationTemplateTagState,
} from '../../../ui/annotation-template-query';
import { TemplateForkReturnGuard, useTemplateForkWorkflow } from '../popover/template-fork';
import { ApplyToFutureFramesGuard, useApplyToFutureFrames } from '../popover/apply-future';
import { FrameBlurControls, FrameDecorationToggle, FrameFocusControls } from './effect-controls';

function getFrameEffectTitle(effectMode: EffectMode) {
  if (effectMode === 'border') return translate('content.interactiveFrame.effectBorder');
  if (effectMode === 'blur') return translate('content.interactiveFrame.effectBlur');
  return translate('content.interactiveFrame.effectFocus');
}

type FrameManualBorderEditor = {
  cssDraft: string;
  cssError: string | null;
  isSaving: boolean;
  onCssDraftChange: (value: string) => void;
  save: (input: {
    name?: string;
    overwrite?: BorderPreset;
    tagIds?: readonly string[];
  }) => Promise<boolean>;
};

interface FrameSettingsPopoverContentProps {
  acceptAction?: (event: Event) => boolean;
  compact?: boolean;
  effectMode: EffectMode;
  globalSettings: HighlighterSettings;
  handleBlurChange: (amount: number) => void;
  handleBlurShowBorderChange: (showBorder: boolean) => void;
  handleBlurTypeChange: (blurType: BlurType) => void;
  handleFocusBlurChange: (blurAmount: number) => void;
  handleFocusChange: (opacity: number) => void;
  handleFocusShowBorderChange: (showBorder: boolean) => void;
  handleManualBorderChange: (patch: BorderVisualStylePatch) => void;
  handleForkPreset?: (preset: BorderPreset) => void;
  handleSelectPreset: (preset: BorderPreset) => void;
  handleTogglePresetEnabled?: (preset: BorderPreset) => void;
  localBlurSettings: BlurSettings;
  localBorderSettings: AppliedBorderSettings;
  localFocusSettings: FocusSettings;
  linkedTemplateOptions?: LinkedAnnotationTemplateOptions;
  headerContext: SettingsPopoverContext;
  headerDrag?: FloatingPopoverDrag;
  onClose: () => void;
  onApplyToFuture?: () => void;
  onEffectModeChange?: (mode: EffectMode) => void;
  onShowPresets: () => void | Promise<void>;
  onFloatingInteractionChange?: (open: boolean) => void;
  pendingPresetIds: ReadonlySet<string>;
  selectedPresetId?: string;
  manual: FrameManualBorderEditor;
}

function FrameEffectParameterGroup(props: { children: ReactNode }) {
  return (
    <ContentPopoverSection>
      <div className="sniptale-parameter-stack">{props.children}</div>
    </ContentPopoverSection>
  );
}

export function FrameSettingsPopoverContent(props: FrameSettingsPopoverContentProps) {
  const showDecoration =
    props.effectMode === 'border' ||
    (props.effectMode === 'blur'
      ? props.localBlurSettings.showBorder === true
      : props.localFocusSettings.showBorder === true);
  const workflow = useTemplateForkWorkflow({
    ...(props.selectedPresetId ? { activeTemplateId: props.selectedPresetId } : {}),
    onFork: props.handleForkPreset ?? props.handleSelectPreset,
    onRestore: props.handleSelectPreset,
    onShowTemplates: props.onShowPresets,
    templates: props.globalSettings.borderPresets,
  });
  const applyToFuture = useApplyToFutureFrames(props.onApplyToFuture);
  const [saveOpen, setSaveOpen] = useState(false);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (workflow.saveRequest > 0) setSaveOpen(true);
  }, [workflow.saveRequest]);

  useEffect(() => {
    if (workflow.session.mode !== 'temporary') setSaveOpen(false);
  }, [workflow.session.mode]);

  const onUseForNewFrames =
    workflow.session.mode === 'temporary' &&
    props.headerContext === 'element' &&
    props.onApplyToFuture
      ? applyToFuture.request
      : undefined;
  const activePreset = props.globalSettings.borderPresets.find(
    (preset) => preset.id === props.selectedPresetId
  );
  const showGuards = applyToFuture.confirming || workflow.confirmingReturn;
  const heightViewMode =
    showGuards || !showDecoration
      ? 'guard'
      : workflow.session.mode === 'templates'
        ? 'picker'
        : saveOpen
          ? 'save'
          : 'manual';
  const popoverHeight = useAnnotationPopoverHeight({
    contentRef: scrollBodyRef,
    context: props.headerContext,
    tool: 'frame',
    viewMode: heightViewMode,
  });

  return (
    <>
      <SettingsPopoverHeader
        {...(workflow.session.mode === 'temporary'
          ? {
              action: {
                label: translate('content.templateFork.backToTemplates'),
                onClick: workflow.requestTemplates,
              },
              statusBadge: translate('content.templateFork.modifiedBadge'),
            }
          : {})}
        closeLabel={translate('content.interactiveFrame.closeEffectSettings')}
        context={props.headerContext}
        {...(props.headerDrag ? { drag: props.headerDrag } : {})}
        heightAction={popoverHeight.heightAction}
        onClose={props.onClose}
        title={getFrameEffectTitle(props.effectMode)}
      />
      <div
        className="sniptale-popover-scroll-body"
        data-annotation-scroll-owner="true"
        ref={scrollBodyRef}
      >
        {applyToFuture.confirming ? (
          <ApplyToFutureFramesGuard
            onCancel={applyToFuture.cancel}
            onConfirm={applyToFuture.confirm}
          />
        ) : workflow.confirmingReturn ? (
          <TemplateForkReturnGuard
            onContinue={workflow.continueEditing}
            onDiscard={workflow.discard}
            onGoToSave={workflow.goToSave}
          />
        ) : (
          <>
            {props.effectMode === 'blur' ? (
              <FrameEffectParameterGroup>
                <FrameBlurControls
                  embedded
                  handleBlurChange={props.handleBlurChange}
                  handleBlurTypeChange={props.handleBlurTypeChange}
                  settings={props.localBlurSettings}
                />
                <FrameDecorationToggle
                  embedded
                  onChange={props.handleBlurShowBorderChange}
                  showBorder={props.localBlurSettings.showBorder ?? false}
                />
              </FrameEffectParameterGroup>
            ) : null}

            {props.effectMode === 'focus' ? (
              <FrameEffectParameterGroup>
                <FrameFocusControls
                  embedded
                  handleFocusBlurChange={props.handleFocusBlurChange}
                  handleFocusChange={props.handleFocusChange}
                  settings={props.localFocusSettings}
                />
                <FrameDecorationToggle
                  embedded
                  onChange={props.handleFocusShowBorderChange}
                  showBorder={props.localFocusSettings.showBorder ?? false}
                />
              </FrameEffectParameterGroup>
            ) : null}

            {showDecoration ? (
              <FrameBorderSection
                borderPresets={props.globalSettings.borderPresets}
                {...(props.acceptAction ? { acceptAction: props.acceptAction } : {})}
                handleManualBorderChange={props.handleManualBorderChange}
                handleSelectPreset={props.handleSelectPreset}
                localBorderSettings={props.localBorderSettings}
                linkedTemplateOptions={
                  props.linkedTemplateOptions ?? { callouts: [], stepBadges: [] }
                }
                manual={{
                  ...props.manual,
                  save: (input) =>
                    props.manual.save({
                      ...input,
                      tagIds: workflow.session.sourceTemplate?.tagIds ?? [],
                    }),
                }}
                mode={workflow.session.mode === 'templates' ? 'preset' : 'manual'}
                onCreated={workflow.completeSave}
                onClose={props.onClose}
                {...(props.onFloatingInteractionChange
                  ? { onFloatingInteractionChange: props.onFloatingInteractionChange }
                  : {})}
                saveOpen={saveOpen}
                {...(props.selectedPresetId === undefined
                  ? {}
                  : { selectedPresetId: props.selectedPresetId })}
              />
            ) : null}
          </>
        )}
      </div>
      {!showGuards && showDecoration && workflow.session.mode === 'templates' && activePreset ? (
        <PresetListCustomizeFooter
          disabled={props.pendingPresetIds.has(activePreset.id)}
          onClick={() => workflow.fork(activePreset)}
        />
      ) : null}
      {!showGuards && showDecoration && workflow.session.mode === 'temporary' ? (
        <TemplateForkFooterBar
          onToggleSave={() => setSaveOpen((current) => !current)}
          {...(onUseForNewFrames ? { onUseForNewFrames } : {})}
          saveOpen={saveOpen}
        />
      ) : null}
    </>
  );
}

function FrameBorderSection(props: {
  acceptAction?: (event: Event) => boolean;
  borderPresets: BorderPreset[];
  handleManualBorderChange: (patch: BorderVisualStylePatch) => void;
  handleSelectPreset: (preset: BorderPreset) => void;
  selectedPresetId?: string;
  localBorderSettings: AppliedBorderSettings;
  linkedTemplateOptions: LinkedAnnotationTemplateOptions;
  manual: FrameManualBorderEditor;
  onCreated: () => void;
  mode: 'preset' | 'manual';
  onClose: () => void;
  onFloatingInteractionChange?: (open: boolean) => void;
  saveOpen: boolean;
}) {
  const locale = useAppLocale();

  return (
    <ContentPopoverSection className="sniptale-frame-style-section">
      {props.mode === 'preset' ? (
        <FramePresetMode
          {...(props.acceptAction ? { acceptAction: props.acceptAction } : {})}
          borderPresets={props.borderPresets}
          handleSelectPreset={props.handleSelectPreset}
          locale={locale}
          onClose={props.onClose}
          {...(props.onFloatingInteractionChange
            ? { onFloatingInteractionChange: props.onFloatingInteractionChange }
            : {})}
          {...(props.selectedPresetId === undefined
            ? {}
            : { selectedPresetId: props.selectedPresetId })}
        />
      ) : null}
      {props.mode === 'manual' ? <FrameManualMode {...props} /> : null}
    </ContentPopoverSection>
  );
}

function FramePresetMode(props: {
  acceptAction?: (event: Event) => boolean;
  borderPresets: BorderPreset[];
  handleSelectPreset: (preset: BorderPreset) => void;
  locale: ReturnType<typeof useAppLocale>;
  onClose: () => void;
  onFloatingInteractionChange?: (open: boolean) => void;
  selectedPresetId?: string;
}) {
  const [query, setQuery] = useState('');
  const tagState = useAnnotationTemplateTagState();
  const opening = useOpeningPresetSelection(props.borderPresets, props.selectedPresetId);
  const orderedPresets = queryAnnotationTemplateValues({
    activeFilterTagIds: tagState.state.activeFilterTagIds,
    ...(opening.openingActivePresetId ? { activeTemplateId: opening.openingActivePresetId } : {}),
    getDisplayName: (preset) => getBorderPresetDisplayName(preset, props.locale),
    getTagIds: (preset) => preset.tagIds,
    query,
    tags: tagState.state.tags,
    values: opening.orderedPresets,
  });
  return (
    <>
      <AnnotationTemplateQueryControls
        activeFilterTagIds={tagState.state.activeFilterTagIds}
        compact
        disabled={tagState.isLoading || tagState.error}
        onActiveFilterTagIdsChange={tagState.setActiveFilterTagIds}
        {...(props.onFloatingInteractionChange
          ? { onFloatingInteractionChange: props.onFloatingInteractionChange }
          : {})}
        onQueryChange={setQuery}
        query={query}
        tags={tagState.state.tags}
      />
      <AnnotationTemplateQueryResults loading={tagState.isLoading}>
        {orderedPresets.length === 0 ? (
          <AnnotationTemplateQueryEmpty
            hasFilter={tagState.state.activeFilterTagIds.length > 0}
            onClearFilter={() => void tagState.setActiveFilterTagIds([])}
            onClearQuery={() => setQuery('')}
            query={query}
          />
        ) : (
          <ProductGlassPresetList variant="menu">
            {orderedPresets.map((preset) => (
              <FramePresetRow
                {...(props.acceptAction ? { acceptAction: props.acceptAction } : {})}
                handleSelectPreset={props.handleSelectPreset}
                key={preset.id}
                locale={props.locale}
                onClose={props.onClose}
                preset={preset}
                selected={props.selectedPresetId === preset.id}
                tags={resolveAnnotationTemplateTags(preset.tagIds, tagState.state.tags)}
              />
            ))}
          </ProductGlassPresetList>
        )}
      </AnnotationTemplateQueryResults>
    </>
  );
}

function FramePresetRow(props: {
  acceptAction?: (event: Event) => boolean;
  handleSelectPreset: (preset: BorderPreset) => void;
  locale: ReturnType<typeof useAppLocale>;
  onClose: () => void;
  preset: BorderPreset;
  selected: boolean;
  tags: readonly AnnotationTemplateTag[];
}) {
  const displayName = getBorderPresetDisplayName(props.preset, props.locale);
  const isEnabled = props.preset.enabled !== false;

  return (
    <div className="sniptale-frame-style-preset-row" data-enabled={String(isEnabled)}>
      <ProductGlassPresetItem
        active={props.selected}
        disabled={!isEnabled}
        showActiveIndicator
        onClick={(event) => {
          if (acceptFrameSettingsAction(event.nativeEvent, props.acceptAction)) {
            selectOrClosePopoverPreset({
              isActive: props.selected,
              onApply: props.handleSelectPreset,
              onClose: props.onClose,
              preset: props.preset,
            });
          }
        }}
      >
        <ProductGlassPresetPreview style={getBorderPresetPreviewStyle(props.preset)} />
        <ProductGlassPresetMeta>
          <AnnotationTemplatePresetMetaLine
            name={<PresetNameWithOverflowHint name={displayName} />}
            tags={props.tags}
          />
        </ProductGlassPresetMeta>
      </ProductGlassPresetItem>
    </div>
  );
}

function acceptFrameSettingsAction(
  event: Event,
  acceptAction: ((event: Event) => boolean) | undefined
): boolean {
  return acceptAction ? acceptAction(event) : event.isTrusted;
}

function FrameManualMode(props: {
  borderPresets: BorderPreset[];
  handleManualBorderChange: (patch: BorderVisualStylePatch) => void;
  localBorderSettings: AppliedBorderSettings;
  linkedTemplateOptions: LinkedAnnotationTemplateOptions;
  manual: FrameManualBorderEditor;
  onCreated: () => void;
  onFloatingInteractionChange?: (open: boolean) => void;
  saveOpen: boolean;
}) {
  if (props.saveOpen) {
    return (
      <BorderManualSaveSettings
        disabled={Boolean(props.manual.cssError)}
        isSaving={props.manual.isSaving}
        onSave={props.manual.save}
        onCreated={props.onCreated}
        onOverwritten={props.onCreated}
        {...(props.onFloatingInteractionChange
          ? { onFloatingInteractionChange: props.onFloatingInteractionChange }
          : {})}
        presets={props.borderPresets}
      />
    );
  }
  return (
    <HighlighterManualInspectorSurface>
      <BorderStyleInspector
        cssDraft={props.manual.cssDraft}
        cssError={props.manual.cssError}
        mode="popover"
        onChange={props.handleManualBorderChange}
        onCssDraftChange={props.manual.onCssDraftChange}
        {...(props.onFloatingInteractionChange
          ? { onFloatingInteractionChange: props.onFloatingInteractionChange }
          : {})}
        style={props.localBorderSettings}
        linkedTemplateOptions={props.linkedTemplateOptions}
      />
    </HighlighterManualInspectorSurface>
  );
}
