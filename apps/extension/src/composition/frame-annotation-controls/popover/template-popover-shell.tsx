import { useEffect, useRef, useState, type ReactNode } from 'react';
import { translate } from '../../../platform/i18n';
import {
  AnnotationCreationPlacement,
  type AnnotationPlacementControl,
} from '../creation-placement';
import { ApplyToFutureFramesGuard, useApplyToFutureFrames } from './apply-future';
import type { FloatingPopoverDrag } from './drag';
import { PresetListCustomizeFooter, TemplateForkFooterBar } from './fork-footer';
import { SettingsPopoverHeader, type SettingsPopoverContext } from './header';
import type { AnnotationToolId } from './height-policy';
import { TemplateForkReturnGuard, useTemplateForkWorkflow } from './template-fork';
import type { TemplateSourceHeaderControl } from './template-source';
import { TemplateSourceRow } from './template-source-row';
import { useAnnotationPopoverHeight } from './use-popover-height';

export function useAnnotationTemplatePopoverSession<Preset extends { id: string }>(args: {
  activeTemplateId?: string | undefined;
  forceGuardHeight?: boolean;
  headerContext: SettingsPopoverContext;
  onApplyToFuture?: (() => void) | undefined;
  onFork: (template: Preset) => void;
  onRestore: (template: Preset) => void;
  onShowTemplates: () => void | Promise<void>;
  templates: readonly Preset[];
  tool: AnnotationToolId;
}) {
  const workflow = useTemplateForkWorkflow({
    ...(args.activeTemplateId ? { activeTemplateId: args.activeTemplateId } : {}),
    onFork: args.onFork,
    onRestore: args.onRestore,
    onShowTemplates: args.onShowTemplates,
    templates: args.templates,
  });
  const applyToFuture = useApplyToFutureFrames(args.onApplyToFuture);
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
    args.headerContext === 'element' &&
    args.onApplyToFuture
      ? applyToFuture.request
      : undefined;
  const activePreset = args.templates.find((preset) => preset.id === args.activeTemplateId);
  const showGuards = applyToFuture.confirming || workflow.confirmingReturn;
  const heightViewMode =
    showGuards || args.forceGuardHeight
      ? 'guard'
      : workflow.session.mode === 'templates'
        ? 'picker'
        : saveOpen
          ? 'save'
          : 'manual';
  const popoverHeight = useAnnotationPopoverHeight({
    contentRef: scrollBodyRef,
    context: args.headerContext,
    tool: args.tool,
    viewMode: heightViewMode,
  });

  return {
    activePreset,
    applyToFuture,
    onUseForNewFrames,
    popoverHeight,
    saveOpen,
    scrollBodyRef,
    setSaveOpen,
    showGuards,
    workflow,
  };
}

export function AnnotationTemplatePopoverShell<Preset extends { id: string }>(props: {
  afterBody?: ReactNode;
  children: ReactNode;
  closeLabel: string;
  creationPlacement?: AnnotationPlacementControl | undefined;
  destructiveAction?: { label: string; onClick: () => void } | undefined;
  headerContext: SettingsPopoverContext;
  headerDrag?: FloatingPopoverDrag | undefined;
  onClose: () => void;
  pendingPresetIds: ReadonlySet<string>;
  session: ReturnType<typeof useAnnotationTemplatePopoverSession<Preset>>;
  showFooter?: boolean;
  sourceControl?: TemplateSourceHeaderControl | null;
  title: string;
}) {
  const {
    activePreset,
    applyToFuture,
    onUseForNewFrames,
    popoverHeight,
    saveOpen,
    scrollBodyRef,
    setSaveOpen,
    showGuards,
    workflow,
  } = props.session;
  const showFooter = props.showFooter ?? true;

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
        closeLabel={props.closeLabel}
        context={props.headerContext}
        {...(props.destructiveAction ? { destructiveAction: props.destructiveAction } : {})}
        {...(props.headerDrag ? { drag: props.headerDrag } : {})}
        heightAction={popoverHeight.heightAction}
        onClose={props.onClose}
        title={props.title}
      />
      {props.creationPlacement ? (
        <AnnotationCreationPlacement {...props.creationPlacement} />
      ) : null}
      {props.sourceControl && workflow.session.mode === 'templates' && !showGuards ? (
        <TemplateSourceRow control={props.sourceControl} />
      ) : null}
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
          props.children
        )}
      </div>
      {props.afterBody}
      {!showGuards && showFooter && workflow.session.mode === 'templates' && activePreset ? (
        <PresetListCustomizeFooter
          disabled={props.pendingPresetIds.has(activePreset.id)}
          onClick={() => workflow.fork(activePreset)}
        />
      ) : null}
      {!showGuards && showFooter && workflow.session.mode === 'temporary' ? (
        <TemplateForkFooterBar
          onToggleSave={() => setSaveOpen((current) => !current)}
          {...(onUseForNewFrames ? { onUseForNewFrames } : {})}
          saveOpen={saveOpen}
        />
      ) : null}
    </>
  );
}
