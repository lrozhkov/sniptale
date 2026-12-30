import { CommandPressScope } from '@sniptale/ui/control-language/press';
import { InspectorLayout } from '../../ui/compact-inspector-controls/layout';
import { LibraryEditorExit } from '../../ui/library-editor-exit';
import { isLibraryPage } from '../../ui/library-page-navigation';
import '../../ui/compact-inspector-controls/inspector-surface.css';
import './interface.css';
import { GuideImageFramingProvider, useGuideImageFramingSession } from './image-framing-session';
import { TourHtmlExport } from './tour/export';
import { TourWorkspace } from './tour/workspace';
import type { TourSelection } from './tour/selection';
import type {
  GuideImageImportPlacement,
  GuideImageImportSource,
  GuideTemplateApplication,
} from '../../composition/persistence/scenario/store/public';
import { GuideImageDropZone } from './image-drop';
import { GuideResourceDrawer } from './resource-drawer';
import type { GuideProject } from '@sniptale/runtime-contracts/scenario/types/guide';
import { GuideBlockInspector } from './block-inspector';
import { GuideReader, useGuideReaderMode } from './reader';
import { GuideAppearance } from './appearance';
import { GuideDefaultAppearance } from './default-appearance';
import { guideFontSample } from './document-appearance';
import { getHtmlImagePreferences } from './html-image-settings';
import { applyGuideDefaultStyle } from '../../features/scenario/project/public';
import { GuidePageHeader, GuidePageFeedback } from './header';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { GuideImageControls } from './image-controls';
import type { Translate } from '../../platform/i18n';
import { createTranslator, useAppLocale, usePageLocaleMetadata } from '../../platform/i18n';
import type { GuideStructureOperation } from '../../features/scenario/project/public';
import { GuideImageEditor, TourImageEditor, useGuideImageEditorMode } from './image-editor';
import { GuideDocument, type GuideFocusRequest } from './guide-document';
import { GuideWorkspace, GuidePanelControls } from './workspace';
import { useGuidePanels } from './panel-layout';
import { useGuidePageState } from './runtime/use-state';
import { ScenarioEditorStart } from './start';
import { InspectorSectionMemoryProvider } from '../../ui/workspace-inspector-memory';
import { GuideAiEntry, GuideAiInspector } from './ai-assistant';

type GuideAiHeaderControl = { control: ReactNode; active: boolean; dismiss: () => void };

/** Keeps the desktop editing surface reachable by scrolling below the supported HD viewport. */
function ScenarioEditorViewport() {
  return (
    <div className="guide-editor-viewport sniptale-scroll-compact sniptale-scroll-compact-children">
      <CommandPressScope value={true}>
        <InspectorLayout>
          <div className="sniptale-compact-workspace sniptale-scenario-workspace">
            <InspectorSectionMemoryProvider>
              <ScenarioEditorPage />
            </InspectorSectionMemoryProvider>
          </div>
        </InspectorLayout>
      </CommandPressScope>
    </div>
  );
}

export { ScenarioEditorViewport as ScenarioEditorPage };

/** Composes the local guide workspace around its single edit/save state owner. */
function ScenarioEditorPage() {
  const locale = useAppLocale();
  const t = useMemo(() => createTranslator(locale), [locale]);
  const state = useGuidePageState();
  const [choice, setChoice] = useState<{ id: string; mode: 'guide' | 'tour' } | null>(null);
  const panels = useGuidePanels();
  const [tourSelection, setTourSelection] = useState<{ projectId: string; value: TourSelection }>();
  const imageEditor = useGuideImageEditorMode(state.images);
  const { project, status, editingLocked: disabled } = state;
  const reader = useGuideReaderMode(state.sealEdit);
  usePageLocaleMetadata(
    'scenario.editor.documentTitle',
    project?.name,
    reader.active ? 'scenario.editor.previewTitle' : undefined
  );
  const commandsDisabled = disabled || state.mutationPending;
  const importDisabled = commandsDisabled || status === 'conflict';
  const imports = guideImageImportCommands(state.commitChange);
  // Resolve once on entry. Removing the last step must never switch workspaces.
  const representation =
    project && choice?.id === project.id
      ? choice.mode
      : project?.tour && !project.items.length && project.purpose !== 'step-template'
        ? 'tour'
        : 'guide';
  if (choice?.id !== project?.id)
    setChoice(project ? { id: project.id, mode: representation } : null);
  const tourMode = representation === 'tour';
  const { focusRequest, selectItem, selectedStepId, operate } = useGuideNavigation(state);
  const framing = useGuideBlockSelection(state, panels, selectItem);
  const feedback = (
    <GuidePageFeedback
      status={status}
      actionError={state.actionError}
      onRetry={project ? state.save : undefined}
      onReload={project ? state.reload : undefined}
      disabled={commandsDisabled}
      t={t}
    />
  );
  if (imageEditor.tourSlideId && project)
    return (
      <TourImageEditor
        project={project}
        slideId={imageEditor.tourSlideId}
        t={t}
        onApply={(input) => state.commitChange({ kind: 'tour-edit', input })}
        onClose={imageEditor.closeTour}
      />
    );
  if (imageEditor.selection && project)
    return (
      <GuideImageEditor
        project={project}
        {...imageEditor.selection}
        t={t}
        onApply={(input) => state.commitChange({ kind: 'edit', input })}
        onClose={imageEditor.close}
      />
    );
  if (reader.active && project && tourMode)
    return <TourHtmlExport project={project} t={t} onClose={reader.close} />;
  if (reader.active && project)
    return (
      <GuideReader
        project={project}
        images={state.images}
        initialId={state.selectedId}
        feedback={
          status === 'failed' || status === 'conflict' || state.actionError ? feedback : null
        }
        t={t}
        onClose={reader.close}
      />
    );
  const renderHeader = (contextControls?: ReactNode, ai?: GuideAiHeaderControl) => (
    <ScenarioHeader
      state={state}
      panels={panels}
      reader={reader}
      framing={framing}
      tourMode={tourMode}
      representation={representation}
      onRepresentation={(mode) => {
        if (project) setChoice({ id: project.id, mode });
      }}
      contextControls={contextControls}
      ai={ai}
      feedback={feedback}
      t={t}
    />
  );
  if (!project) return <ScenarioEditorStart state={state} t={t} />;
  return (
    <main
      className="guide-page"
      data-project-mode={representation}
      tabIndex={-1}
      onPointerDownCapture={(event) => {
        const field = event.target;
        const continuingFieldEdit =
          field === event.currentTarget.ownerDocument.activeElement &&
          (field instanceof HTMLTextAreaElement ||
            (field instanceof HTMLInputElement &&
              ['text', 'number', 'search'].includes(field.type)));
        if (event.button === 0 && !continuingFieldEdit) state.sealEdit();
        state.beginInteraction(event.pointerId);
      }}
      onBlurCapture={(event) => {
        state.sealEdit();
        const field = event.target;
        if (
          !(field instanceof HTMLTextAreaElement) &&
          !(field instanceof HTMLInputElement && ['text', 'number', 'search'].includes(field.type))
        )
          return;
        // Commands that acquire the mutation gate consume the draft themselves.
        if (
          event.relatedTarget instanceof Element &&
          event.relatedTarget.closest('button,[role="button"]')
        )
          return;
        state.flushEdits();
      }}
      onKeyDownCapture={(event) => handleGuideHistoryShortcut(event, state.undo, state.redo)}
    >
      {tourMode && (
        <TourWorkspace
          key={project.id}
          project={project}
          images={state.images}
          panels={panels}
          header={renderHeader}
          disabled={disabled || status === 'conflict'}
          importDisabled={importDisabled}
          onChange={state.update}
          onImport={imports.resources}
          onImportNarration={(input) => state.commitChange({ kind: 'narration', input })}
          narrationAI={{
            prepareNarration: state.prepareNarration,
            applyNarration: state.applyNarration,
          }}
          initialSlideId={imageEditor.returnSlideId}
          selectionMemory={{
            selection: tourSelection?.projectId === project.id ? tourSelection.value : null,
            remember: (value) => setTourSelection({ projectId: project.id, value }),
          }}
          onEditImage={(slideId) => {
            state.sealEdit();
            imageEditor.openTour(slideId);
          }}
          t={t}
        />
      )}
      {!tourMode && (
        <GuideDocumentWorkspace
          key={project.id}
          state={state}
          project={project}
          panels={panels}
          header={(ai) => renderHeader(undefined, ai)}
          imports={imports}
          importDisabled={importDisabled}
          disabled={disabled}
          selectedStepId={selectedStepId}
          framing={framing}
          operate={operate}
          imageEditor={imageEditor}
          focusRequest={focusRequest}
          t={t}
        />
      )}
    </main>
  );
}

/** Keeps reference-guide composition independent from the tour representation. */
function GuideDocumentWorkspace({
  state,
  project,
  panels,
  header,
  imports,
  importDisabled,
  disabled,
  selectedStepId,
  framing,
  operate,
  imageEditor,
  focusRequest,
  t,
}: {
  state: ReturnType<typeof useGuidePageState>;
  project: GuideProject;
  panels: ReturnType<typeof useGuidePanels>;
  header: (ai: GuideAiHeaderControl) => ReactNode;
  imports: ReturnType<typeof guideImageImportCommands>;
  importDisabled: boolean;
  disabled: boolean;
  selectedStepId: string | null;
  framing: ReturnType<typeof useGuideBlockSelection>;
  operate: ReturnType<typeof useGuideNavigation>['operate'];
  imageEditor: ReturnType<typeof useGuideImageEditorMode>;
  focusRequest: ReturnType<typeof useGuideNavigation>['focusRequest'];
  t: Translate;
}) {
  const [aiTarget, setAiTarget] = useState<{
    stepId: string | null;
    blockId: string | null;
    wasOpen: boolean;
  }>();
  const aiTrigger = useRef<HTMLButtonElement>(null);
  const activeStep = project.items.find(
    (item) => item.id === selectedStepId && item.kind === 'step'
  );
  const activeBlock = framing.target?.block.id ?? null;
  const canRetarget =
    activeStep && (aiTarget?.stepId !== activeStep.id || aiTarget.blockId !== activeBlock);
  const dismissAi = () => setAiTarget(undefined);
  const returnFromAi = () => {
    dismissAi();
    if (aiTarget && panels.rightOpen !== aiTarget.wasOpen) panels.toggleRight();
    aiTrigger.current?.focus({ preventScroll: true });
  };
  const aiControl = (
    <GuideAiEntry
      triggerRef={aiTrigger}
      active={Boolean(aiTarget) && panels.rightOpen}
      status={state.status}
      disabled={disabled}
      onToggle={() => {
        if (aiTarget) {
          if (panels.rightOpen) returnFromAi();
          else panels.toggleRight();
        } else {
          state.sealEdit();
          setAiTarget({
            stepId: activeStep?.id ?? null,
            blockId: activeBlock,
            wasOpen: panels.rightOpen,
          });
          if (!panels.rightOpen) panels.toggleRight();
        }
      }}
      t={t}
    />
  );
  return (
    <GuideImageFramingProvider value={framing.session}>
      <GuideResourceDrawer
        panelStyle={panels.style}
        t={t}
        disabled={importDisabled}
        selectedStepId={selectedStepId}
        steps={project.items.filter((item) => item.kind === 'step')}
        onImport={imports.resources}
        onAddTextStep={
          project.purpose !== 'step-template'
            ? (title, description) =>
                !importDisabled && Boolean(state.operate({ kind: 'add-step', title, description }))
            : undefined
        }
      >
        <GuideImageDropZone
          t={t}
          project={project}
          disabled={importDisabled}
          onPlace={operate}
          onImport={imports.drop}
        >
          <GuideWorkspace
            onUploadFile={imports.uploadStep}
            header={header({ control: aiControl, active: Boolean(aiTarget), dismiss: dismissAi })}
            images={state.images}
            panels={panels}
            project={project}
            selectedId={state.selectedId}
            disabled={disabled}
            onClearSelection={framing.clear}
            onSelect={framing.selectStep}
            onOperate={operate}
            onAddStep={() => operate({ kind: 'add-step' })}
            inspectedBlockKind={framing.target?.block.kind}
            onBackFromBlock={framing.target ? framing.close : undefined}
            onCancelImageFraming={framing.imageId ? framing.finishFraming : undefined}
            rightTool={
              aiTarget && (
                <GuideAiInspector
                  open={panels.rightOpen}
                  project={project}
                  images={state.images}
                  selectedStepId={aiTarget.stepId}
                  selectedBlockId={aiTarget.blockId}
                  currentSelection={
                    canRetarget ? { stepId: activeStep.id, blockId: activeBlock } : undefined
                  }
                  onUseSelection={() => {
                    if (canRetarget)
                      setAiTarget({ ...aiTarget, stepId: activeStep.id, blockId: activeBlock });
                  }}
                  disabled={disabled || state.status === 'conflict'}
                  prepareProject={state.flushLatest}
                  onChange={state.update}
                  onBack={returnFromAi}
                  onClose={() => {
                    panels.toggleRight();
                    aiTrigger.current?.focus({ preventScroll: true });
                  }}
                  onReload={
                    state.status === 'ready' || state.status === 'saved' ? state.reload : undefined
                  }
                  t={t}
                />
              )
            }
            itemActions={
              <GuideContextualInspector
                onEditImage={(itemId, blockId) => {
                  state.sealEdit();
                  imageEditor.open(itemId, blockId);
                }}
                onSaveTemplate={state.saveTemplate}
                onApplyTemplate={(stepId, templateId, mode) =>
                  state.commitChange({ kind: 'template', input: { stepId, templateId, mode } })
                }
                presentation={panels.presentation}
                scope={panels.rightScope}
                project={project}
                selectedId={state.selectedId}
                framing={framing}
                images={state.images}
                disabled={disabled}
                onChange={state.update}
                t={t}
              />
            }
            t={t}
          >
            <GuideDocument
              selectedBlockId={framing.target?.block.id ?? null}
              onClearSelection={framing.clear}
              framedImageId={framing.imageId}
              onSelectBlock={framing.selectBlock}
              onFrameImage={framing.select}
              onUploadImage={imports.upload}
              onEditImage={(itemId, blockId) => {
                state.sealEdit();
                imageEditor.open(itemId, blockId);
              }}
              focusRequest={focusRequest}
              project={project}
              selectedId={state.selectedId}
              images={state.images}
              disabled={disabled}
              onChange={state.update}
              onOperate={operate}
              t={t}
            />
          </GuideWorkspace>
        </GuideImageDropZone>
      </GuideResourceDrawer>
    </GuideImageFramingProvider>
  );
}

/** Binds header actions to the active representation and the shared project session. */
function ScenarioHeader({
  state,
  panels,
  reader,
  framing,
  tourMode,
  representation,
  onRepresentation,
  contextControls,
  ai,
  feedback,
  t,
}: {
  state: ReturnType<typeof useGuidePageState>;
  panels: ReturnType<typeof useGuidePanels>;
  reader: ReturnType<typeof useGuideReaderMode>;
  framing: ReturnType<typeof useGuideBlockSelection>;
  tourMode: boolean;
  representation: 'guide' | 'tour';
  onRepresentation: (value: 'guide' | 'tour') => void;
  contextControls?: ReactNode;
  ai: GuideAiHeaderControl | undefined;
  feedback: ReactNode;
  t: Translate;
}) {
  const { project, status, editingLocked: disabled } = state;
  const commandsDisabled = disabled || state.mutationPending;
  return (
    <GuidePageHeader
      autosaveEnabled={state.autosaveEnabled}
      onAutosaveChange={state.setAutosaveEnabled}
      aiControl={ai?.control}
      onAppearance={() => {
        ai?.dismiss();
        if (!tourMode) framing.clear();
        panels.openRight('document');
      }}
      appearanceActive={panels.rightOpen && !ai?.active && panels.rightScope === 'document'}
      onPreview={reader.open}
      previewRef={reader.trigger}
      previewLabel={t(
        tourMode ? 'scenario.editor.exportTourHtml' : 'scenario.editor.guideReaderOpen'
      )}
      previewDisabled={disabled || (tourMode && !project?.tour?.slides.length)}
      showSnap={!tourMode}
      onMaterials={() => {
        state.sealEdit();
        panels.setMaterials(true);
      }}
      alternateMode={
        project && project.purpose !== 'step-template'
          ? {
              target: tourMode ? 'guide' : 'tour',
              open: () => {
                state.sealEdit();
                ai?.dismiss();
                panels.openRight('selection');
                onRepresentation(tourMode ? 'guide' : 'tour');
              },
            }
          : undefined
      }
      status={status}
      commandsDisabled={commandsDisabled}
      contextControls={contextControls}
      onDuplicate={state.duplicate}
      onDelete={state.remove}
      leftControls={
        project && (
          <>
            {isLibraryPage() && (
              <LibraryEditorExit
                key={project.id}
                disabled={disabled}
                confirmSave={() =>
                  !state.autosaveEnabled &&
                  (status === 'dirty' ||
                    status === 'saving' ||
                    status === 'failed' ||
                    status === 'conflict')
                }
                prepareExit={state.prepareExit}
              />
            )}
            <GuidePanelControls panels={panels} t={t} side="left" representation={representation} />
          </>
        )
      }
      panelControls={project && <GuidePanelControls panels={panels} t={t} side="right" />}
      project={project}
      disabled={disabled}
      feedback={feedback}
      canUndo={state.canUndo}
      canRedo={state.canRedo}
      onUndo={state.undo}
      onRedo={state.redo}
      onChange={state.update}
      t={t}
    />
  );
}

/** Keeps document history shortcuts outside higher-priority modal interactions. */
function handleGuideHistoryShortcut(
  event: KeyboardEvent<HTMLElement>,
  undo: () => void,
  redo: () => void
) {
  const matchesUndo = event.code ? event.code === 'KeyZ' : event.key.toLowerCase() === 'z';
  if (!(event.ctrlKey || event.metaKey) || event.altKey || !matchesUndo) return;
  if (
    event.target instanceof Element &&
    event.target.closest(
      '[role="dialog"], [role="alertdialog"], [data-ui="audio-recording.inspector"], ' +
        '[data-ui="scenario-editor.ai-inspector"] input, [data-ui="scenario-editor.ai-inspector"] textarea'
    )
  )
    return;
  event.preventDefault();
  const field = event.target;
  const page = event.currentTarget;
  if (event.shiftKey) redo();
  else undo();
  // Removing the focused block must not strand the next history shortcut on body.
  requestAnimationFrame(() => {
    if (
      field instanceof Element &&
      !field.isConnected &&
      page.isConnected &&
      page.ownerDocument.activeElement === page.ownerDocument.body
    )
      page.focus({ preventScroll: true });
  });
}

/** Routes the right inspector to current image framing or the selected step's appearance. */
function GuideContextualInspector({
  onEditImage,
  onSaveTemplate,
  onApplyTemplate,
  scope,
  presentation,
  project,
  selectedId,
  framing,
  images,
  disabled,
  onChange,
  t,
}: {
  onEditImage: (itemId: string, blockId: string) => void;
  presentation: 'all' | 'sections';
  project: GuideProject;
  selectedId: string | null;
  scope: 'selection' | 'document';
  onSaveTemplate: (stepId: string, name: string) => Promise<boolean>;
  onApplyTemplate: (
    stepId: string,
    templateId: string,
    mode: GuideTemplateApplication
  ) => Promise<boolean>;
  framing: ReturnType<typeof useGuideBlockSelection>;
  images: Record<string, string | null>;
  disabled: boolean;
  onChange: ReturnType<typeof useGuidePageState>['update'];
  t: Translate;
}) {
  if (scope === 'document')
    return (
      <GuideDefaultAppearance
        style={project.style}
        sample={guideFontSample(project.items)}
        htmlImages={getHtmlImagePreferences(project)}
        onHtmlImagesChange={(patch) =>
          onChange({ ...project, htmlExport: { ...getHtmlImagePreferences(project), ...patch } })
        }
        disabled={disabled}
        t={t}
        onApply={(style, resetSteps) =>
          onChange(applyGuideDefaultStyle(project, style, resetSteps))
        }
      />
    );
  if (!selectedId)
    return <p className="guide-inspector-hint">{t('scenario.editor.guideSelectForSettings')}</p>;
  return framing.target?.block.kind === 'image' ? (
    <GuideImageControls
      presentation={presentation}
      layout={framing.target.item.layout}
      stepId={framing.target.item.id}
      onEdit={() => {
        if (framing.target) onEditImage(framing.target.item.id, framing.target.block.id);
      }}
      block={framing.target.block}
      htmlDefaults={project.htmlExport}
      url={images[framing.target.block.assetId]}
      disabled={disabled}
      onStartFraming={() => {
        if (!framing.target) return;
        const target = framing.target;
        const surface = [
          ...document.querySelectorAll<HTMLElement>('.guide-block[data-block-id]'),
        ].find((element) => element.dataset['blockId'] === target.block.id);
        surface
          ?.querySelector<HTMLButtonElement>('[data-frame-image]')
          ?.focus({ preventScroll: true });
        framing.select(target.item.id, target.block.id, true);
      }}
      onChange={framing.change}
      onEscape={framing.imageId ? framing.finishFraming : framing.close}
      t={t}
    />
  ) : framing.target ? (
    <GuideBlockInspector
      presentation={presentation}
      item={framing.target.item}
      block={framing.target.block}
      disabled={disabled}
      onChange={framing.change}
      t={t}
    />
  ) : (
    <GuideAppearance
      presentation={presentation}
      onSaveTemplate={onSaveTemplate}
      onApplyTemplate={onApplyTemplate}
      project={project}
      selectedId={selectedId}
      disabled={disabled}
      onChange={onChange}
      t={t}
    />
  );
}

/** Owns one disposable block selection; edits still use the page's canonical updater. */
function useGuideBlockSelection(
  state: Pick<ReturnType<typeof useGuidePageState>, 'project' | 'selectedId' | 'update'>,
  panels: Pick<ReturnType<typeof useGuidePanels>, 'rightOpen' | 'toggleRight' | 'selectRightScope'>,
  selectItem: (id: string | null, requestFocus?: boolean) => void
) {
  const [selection, setSelection] = useState<{ itemId: string; blockId: string } | null>(null);
  const imageFraming = useGuideImageFramingSession(state.project, state.update);
  const framedId = imageFraming.session?.block.id ?? null;
  const cancelFraming = imageFraming.cancel;
  const item = state.project?.items.find(
    (entry) =>
      entry.kind === 'step' && entry.blocks.some((block) => block.id === selection?.blockId)
  );
  const block =
    item?.kind === 'step' ? item.blocks.find((entry) => entry.id === selection?.blockId) : null;
  const target =
    item?.kind === 'step' && block && state.selectedId === item.id ? { item, block } : null;
  const targetValid = target !== null;
  useEffect(() => {
    if (selection && item && item.id !== selection.itemId) {
      setSelection({ itemId: item.id, blockId: selection.blockId });
      selectItem(item.id, false);
      const moved = [...document.querySelectorAll<HTMLElement>('.guide-block[data-block-id]')].find(
        (element) => element.dataset['blockId'] === selection.blockId
      );
      moved?.focus({ preventScroll: true });
    }
  }, [item, selection, selectItem]);
  useEffect(() => {
    if (selection && !targetValid && (!item || item.id === selection.itemId)) {
      setSelection(null);
      cancelFraming();
    }
  }, [selection, targetValid, item, cancelFraming]);
  const close = () => {
    setSelection(null);
    cancelFraming();
    const parent = document.getElementById(state.selectedId ?? '');
    parent?.focus({ preventScroll: true });
  };
  const finishFraming = () => {
    cancelFraming();
  };
  const clear = () => {
    setSelection(null);
    cancelFraming();
    selectItem(null, false);
    panels.selectRightScope('document');
  };
  return {
    target,
    session: imageFraming.session,
    imageId: target?.block.kind === 'image' && framedId === target.block.id ? framedId : null,
    clear,
    finishFraming,
    close,
    selectStep: (itemId: string) => {
      panels.selectRightScope('selection');
      setSelection(null);
      cancelFraming();
      selectItem(itemId);
    },
    selectBlock: (itemId: string, blockId: string | null) => {
      panels.selectRightScope('selection');
      selectItem(itemId, false);
      if (blockId !== selection?.blockId) cancelFraming();
      setSelection(blockId ? { itemId, blockId } : null);
      if (blockId && !panels.rightOpen) panels.toggleRight();
    },
    select: (itemId: string, blockId: string, editing: boolean) => {
      if (!editing) {
        imageFraming.commit();
        return;
      }
      panels.selectRightScope('selection');
      selectItem(itemId, false);
      setSelection({ itemId, blockId });
      const step = state.project?.items.find((item) => item.id === itemId);
      const image =
        step?.kind === 'step' ? step.blocks.find((block) => block.id === blockId) : null;
      if (image?.kind === 'image') imageFraming.begin(itemId, image);
      if (!panels.rightOpen) panels.toggleRight();
    },
    change: (next: NonNullable<typeof target>['block'], group?: string | null) => {
      if (!state.project || !target) return;
      state.update(
        {
          ...state.project,
          items: state.project.items.map((entry) =>
            entry.id === target.item.id
              ? {
                  ...target.item,
                  blocks: target.item.blocks.map((current) =>
                    current.id === next.id ? next : current
                  ),
                }
              : entry
          ),
        },
        group
      );
    },
  };
}

/** Selection and structural commands share one disposable document focus intent. */
function useGuideNavigation(
  state: Pick<
    ReturnType<typeof useGuidePageState>,
    'project' | 'selectedId' | 'selectItem' | 'operate'
  >
) {
  const [focusRequest, setFocusRequest] = useState<GuideFocusRequest>({ sequence: 0 });
  const selectItem = (id: string | null, requestFocus = true) => {
    state.selectItem(id);
    setFocusRequest((current) => ({
      sequence: current.sequence + 1,
      preserveFocus: !requestFocus,
    }));
  };
  const { project } = state;
  const operate = (operation: GuideStructureOperation) => {
    const selected = project?.items.find((item) => item.id === state.selectedId);
    const requested =
      operation.kind === 'add-step' && selected?.kind === 'step'
        ? { ...operation, layout: operation.layout ?? selected.layout }
        : operation;
    const next = state.operate(requested);
    if (!next) return;
    const placement = operation.kind === 'transfer-block' || operation.kind === 'place-block';
    const { target, addedItem, addedBlock } = resolveOperationFocus(
      project,
      next,
      placement
        ? operation.targetItemId
        : operation.kind === 'set-row-start'
          ? operation.itemId
          : state.selectedId
    );
    if (target) {
      state.selectItem(target.id, next);
      setFocusRequest((current) => ({
        sequence: current.sequence + 1,
        ...(placement
          ? { preserveFocus: true }
          : addedItem
            ? {
                field: true,
                ...(addedItem.kind === 'step' && addedItem.blocks[0]?.kind === 'text'
                  ? { blockId: addedItem.blocks[0].id }
                  : {}),
              }
            : addedBlock
              ? { blockId: addedBlock.id }
              : {}),
      }));
    } else state.selectItem(null, next);
  };
  const selected = project?.items.find((item) => item.id === state.selectedId);
  const selectedStepId = selected?.kind === 'step' ? selected.id : null;
  return { focusRequest, selectItem, selectedStepId, operate };
}

/** Maps canonical structural changes to a document focus destination without owning edit state. */
function resolveOperationFocus(
  project: GuideProject | null,
  next: GuideProject,
  selectedId: string | null
) {
  const addedItem = next.items.find(
    (item) => !project?.items.some((current) => current.id === item.id)
  );
  const previousBlockIds = new Set(
    project?.items.flatMap((item) =>
      item.kind === 'step' ? item.blocks.map((block) => block.id) : []
    )
  );
  const addedBlockItem = next.items.find(
    (item) => item.kind === 'step' && item.blocks.some((block) => !previousBlockIds.has(block.id))
  );
  const addedBlock =
    addedBlockItem?.kind === 'step'
      ? addedBlockItem.blocks.find((block) => !previousBlockIds.has(block.id))
      : undefined;
  const target =
    addedItem ??
    addedBlockItem ??
    next.items.find((item) => item.id === selectedId) ??
    next.items[0];
  return { target, addedItem, addedBlock };
}

/** Adapts library, drop and upload gestures to the existing single import transaction. */
function guideImageImportCommands(commit: ReturnType<typeof useGuidePageState>['commitChange']) {
  const resources = (input: Extract<Parameters<typeof commit>[0], { kind: 'import' }>['input']) =>
    commit({ kind: 'import', input });
  return {
    resources,
    uploadStep: (file: File, signal: AbortSignal) =>
      resources({ sources: [{ kind: 'file', file }], placement: { kind: 'steps' }, signal }),
    drop: (
      sources: GuideImageImportSource[],
      placement: GuideImageImportPlacement,
      signal: AbortSignal
    ) => resources({ sources, placement, signal }),
    upload: (stepId: string, blockId: string | null, file: File, signal: AbortSignal) =>
      resources({
        sources: [{ kind: 'file', file }],
        placement:
          blockId === null
            ? { kind: 'blocks', stepId }
            : { kind: 'replace-image', stepId, blockId },
        signal,
      }),
  };
}
