import { EditorBackButton } from '@sniptale/ui/editor-chrome';
import { GuideResourceDialog } from './resource-drawer';
import { GuideStepActions } from './step-actions';
import type { GuideStructureOperation } from '../../features/scenario/project/public';
import { InspectorDisclosurePreferences } from '../../composition/inspector-disclosures/state';
import { useGuideHoverIntent } from './hover-intent';
import { GuideImageUpload } from './image-upload';
import { resolveGuideNumbering } from '../../features/scenario/project/public';
import { GuideResources } from './resource-list';
import { FloatingChromePanel } from '@sniptale/ui/floating-chrome';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useState, type ReactNode } from 'react';
import { WorkspaceInspectorBreadcrumb } from '../../ui/workspace-inspector-categories';
import {
  FileText,
  Image,
  PanelRight,
  Settings2,
  List,
  Type,
  Heading,
  StickyNote,
} from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import {
  handleInspectorBackKey,
  ScenarioInspectorHeader,
  ScenarioLibraryHeader,
} from './panel-header';
import { GuidePanelDivider, type useGuidePanels } from './panel-layout';
import type { GuideProject, GuideBlock } from '@sniptale/runtime-contracts/scenario/types/guide';
import type { Translate } from '../../platform/i18n';
import './workspace.css';
import './inspector.css';

type WorkspaceProps = {
  panels: ReturnType<typeof useGuidePanels>;
  project: GuideProject;
  selectedId: string | null;
  images: Record<string, string | null>;
  header: ReactNode;
  onUploadFile: (file: File, signal: AbortSignal) => Promise<boolean>;
  disabled: boolean;
  onSelect: (id: string) => void;
  onClearSelection?: () => void;
  onAddStep: () => void;
  onOperate?: (operation: GuideStructureOperation) => void;
  itemActions: ReactNode;
  rightTool?: ReactNode;
  inspectedBlockKind?: GuideBlock['kind'] | undefined;
  onBackFromBlock?: (() => void) | undefined;
  onCancelImageFraming?: (() => void) | undefined;
  children: ReactNode;
  t: Translate;
};

/** Composes the guide-specific outline and content inside the common scenario frame. */
export function GuideWorkspace(props: WorkspaceProps) {
  const { project, t } = props;
  return (
    <ScenarioWorkspaceFrame
      panels={props.panels}
      header={props.header}
      t={t}
      left={<GuideWorkspaceLibrary {...props} />}
      right={props.rightTool ?? <GuideInspector {...props} open={props.panels.rightOpen} />}
    >
      <div
        className="guide-document-scroll"
        onMouseDown={(event) => {
          if (event.button !== 0 || !(event.target instanceof HTMLElement)) return;
          if (!event.target.matches('.guide-document-scroll, .guide-document')) return;
          props.onClearSelection?.();
          event.currentTarget.focus({ preventScroll: true });
        }}
        tabIndex={0}
        aria-label={t('scenario.editor.guideDocument')}
      >
        {project.items.length === 0 && (
          <div className="guide-document-empty">
            <FileText size={32} aria-hidden="true" />
            <h2>{t('scenario.editor.guideFirstStep')}</h2>
            <GuideImageUpload
              placement={{ kind: 'steps' }}
              disabled={props.disabled}
              onUpload={props.onUploadFile}
              t={t}
            />
            <ProductActionButton
              tone="secondary"
              compact
              type="button"
              disabled={props.disabled}
              onClick={props.onAddStep}
            >
              {t('scenario.editor.guideAddStep')}
            </ProductActionButton>
          </div>
        )}
        {props.children}
      </div>
    </ScenarioWorkspaceFrame>
  );
}

function GuideWorkspaceLibrary(props: WorkspaceProps) {
  const { t } = props;
  const { materials, setMaterials } = props.panels;
  return (
    <>
      <FloatingChromePanel
        role="complementary"
        id="guide-library-panel"
        className="guide-library-panel"
        hidden={!props.panels.leftOpen}
        aria-label={t('scenario.editor.guideNavigation')}
      >
        <ScenarioLibraryHeader representation="guide" panels={props.panels} t={t} />
        <div className="guide-panel-scroll">
          <GuideOutline {...props} />
        </div>
      </FloatingChromePanel>
      {materials && (
        <GuideResourceDialog
          id="guide-project-materials"
          catalog
          t={t}
          title={t('scenario.editor.guideResources')}
          onClose={() => setMaterials(false)}
        >
          <div className="guide-project-materials guide-panel-scroll">
            <section
              className="guide-image-resources"
              aria-label={t('scenario.editor.guideLibraryImages')}
            >
              <h3>
                <Image size={15} aria-hidden="true" />
                <span>{t('scenario.editor.guideLibraryImages')}</span>
              </h3>
              <GuideImageUpload
                compact
                menu={props.project.items.some(
                  (item) =>
                    item.kind === 'step' && item.blocks.some((block) => block.kind === 'image')
                )}
                placement={{ kind: 'steps' }}
                disabled={props.disabled}
                onUpload={props.onUploadFile}
                t={t}
              />
              <GuideResources
                {...props}
                onSelect={(id) => {
                  setMaterials(false);
                  props.onSelect(id);
                }}
                selectedStepId={props.selectedId}
              />
            </section>
          </div>
        </GuideResourceDialog>
      )}
    </>
  );
}

/** Both representations share the same panel geometry, header position and resize gutters. */
export function ScenarioWorkspaceFrame({
  panels,
  interactionBlocked = false,
  header,
  left,
  right,
  children,
  t,
}: {
  panels: ReturnType<typeof useGuidePanels>;
  interactionBlocked?: boolean;
  header: ReactNode;
  left: ReactNode;
  right: ReactNode;
  children: ReactNode;
  t: Translate;
}) {
  const [inspectorHeading, setInspectorHeading] = useState<HTMLElement | null>(null);
  const hoverIntent = useGuideHoverIntent();
  return (
    <div
      className="guide-workspace"
      style={panels.style}
      data-left-open={panels.leftOpen}
      data-right-open={panels.rightOpen}
    >
      <div style={{ display: 'contents' }} inert={interactionBlocked}>
        {left}
      </div>
      {!interactionBlocked && panels.leftOpen && (
        <GuidePanelDivider side="left" panels={panels} label={t('scenario.editor.outline')} />
      )}
      <div ref={hoverIntent} className="guide-center-panel" inert={interactionBlocked}>
        {header}
        {children}
      </div>
      {!interactionBlocked && panels.rightOpen && (
        <GuidePanelDivider
          side="right"
          panels={panels}
          label={t('scenario.editor.guideInspector')}
        />
      )}
      <WorkspaceInspectorBreadcrumb
        value={{ slot: inspectorHeading, setSlot: setInspectorHeading }}
      >
        {right}
      </WorkspaceInspectorBreadcrumb>
    </div>
  );
}

function GuideOutline({
  onOperate,
  disabled,
  project,
  selectedId,
  onSelect,
  t,
}: Pick<WorkspaceProps, 'project' | 'selectedId' | 'onSelect' | 'onOperate' | 'disabled' | 't'>) {
  const numbers = resolveGuideNumbering(project.items);
  return (
    <nav aria-label={t('scenario.editor.outline')} className="guide-outline">
      {project.items.map((item) => {
        return (
          <div className="guide-outline-row" key={item.id} data-current={selectedId === item.id}>
            <a
              href={`#${encodeURIComponent(item.id)}`}
              className={item.kind === 'section' ? 'guide-outline-section' : 'guide-outline-step'}
              aria-current={selectedId === item.id ? 'step' : undefined}
              onClick={(event) => {
                event.preventDefault();
                onSelect(item.id);
              }}
            >
              <span className="guide-outline-number" aria-hidden="true">
                {item.kind === 'step' ? numbers.get(item.id)?.label : <FileText size={14} />}
              </span>
              <span>{item.title || t('scenario.editor.untitledStep')}</span>
            </a>
            {onOperate && (
              <GuideStepActions
                project={project}
                itemId={item.id}
                disabled={disabled}
                tone="utility"
                onOperate={onOperate}
                t={t}
              />
            )}
          </div>
        );
      })}
    </nav>
  );
}

/** The fixed panel header names only the object its controls currently edit. */
function inspectorTitle(props: WorkspaceProps): string {
  const { t, inspectedBlockKind } = props;
  if (props.panels.rightScope === 'document') return t('scenario.editor.guideEntireDocument');
  if (inspectedBlockKind) {
    const labels = {
      image: 'scenario.editor.guideAddImage',
      'image-slot': 'scenario.editor.guideAddImage',
      text: 'scenario.editor.guideAddText',
      heading: 'scenario.editor.guideHeading',
      note: 'scenario.editor.guideAddNote',
    } as const;
    return t(labels[inspectedBlockKind]);
  }
  const selected = props.project.items.find((item) => item.id === props.selectedId);
  return selected
    ? selected.title || t('scenario.editor.untitledStep')
    : t('scenario.editor.guideInspector');
}

/** Selected-item details and project tools use one scrollable app panel. */
function GuideInspector(props: WorkspaceProps & { open: boolean }) {
  const family =
    props.panels.rightScope === 'document'
      ? 'document'
      : (props.inspectedBlockKind ??
        props.project.items.find((item) => item.id === props.selectedId)?.kind ??
        'none');
  const { t } = props;
  const onBack =
    props.panels.rightScope === 'selection'
      ? (props.onCancelImageFraming ?? props.onBackFromBlock)
      : undefined;
  const Icon =
    props.panels.rightScope === 'document'
      ? FileText
      : props.inspectedBlockKind
        ? {
            image: Image,
            'image-slot': Image,
            text: Type,
            heading: Heading,
            note: StickyNote,
          }[props.inspectedBlockKind]
        : family === 'step' || family === 'section'
          ? List
          : Settings2;
  const grouped =
    props.panels.rightScope === 'selection' &&
    !props.onCancelImageFraming &&
    (!props.inspectedBlockKind ||
      props.inspectedBlockKind === 'image' ||
      props.inspectedBlockKind === 'text' ||
      props.inspectedBlockKind === 'heading' ||
      props.inspectedBlockKind === 'note') &&
    props.project.items.some((item) => item.id === props.selectedId && item.kind === 'step');
  return (
    <FloatingChromePanel
      role="complementary"
      id="guide-inspector-panel"
      className="guide-inspector-panel sniptale-inspector-surface sniptale-inspector-fields"
      hidden={!props.open}
      aria-label={t('scenario.editor.guideInspector')}
      onKeyDown={onBack ? (event) => handleInspectorBackKey(event, onBack) : undefined}
    >
      <ScenarioInspectorHeader
        title={inspectorTitle(props)}
        leading={
          onBack ? (
            <EditorBackButton
              label={t(
                props.onCancelImageFraming
                  ? 'common.actions.cancel'
                  : 'scenario.editor.guideStepSettings'
              )}
              onBack={onBack}
            />
          ) : (
            <Icon size={16} aria-hidden="true" />
          )
        }
        presentation={props.panels.presentation}
        onTogglePresentation={grouped ? props.panels.togglePresentation : undefined}
        onClose={props.panels.toggleRight}
        t={t}
      />
      <InspectorDisclosurePreferences scope={`guide:${family}`}>
        <div
          className="guide-panel-scroll"
          data-inspector-presentation={grouped ? props.panels.presentation : 'all'}
        >
          {props.itemActions}
        </div>
      </InspectorDisclosurePreferences>
    </FloatingChromePanel>
  );
}

/** Collapsed sections reopen directly into the requested inspector content. */
export function GuidePanelControls({
  panels,
  t,
  side,
  representation = 'guide',
}: {
  panels: ReturnType<typeof useGuidePanels>;
  t: Translate;
  side: 'left' | 'right';
  representation?: 'guide' | 'tour';
}) {
  if (side === 'right')
    return panels.rightOpen ? null : (
      <ContentToolbarButton
        tone="utility"
        className="guide-panel-reopen"
        title={t('scenario.editor.guideInspector')}
        aria-controls="guide-inspector-panel"
        onClick={panels.toggleRight}
      >
        <PanelRight size={16} aria-hidden="true" />
      </ContentToolbarButton>
    );
  if (panels.leftOpen) return null;
  return (
    <div className="guide-collapsed-sections">
      <ContentToolbarButton
        tone="utility"
        className="guide-panel-reopen"
        title={t(
          representation === 'tour' ? 'scenario.editor.tourSlides' : 'scenario.editor.outline'
        )}
        aria-controls="guide-library-panel"
        onClick={panels.toggleLeft}
      >
        {representation === 'tour' ? (
          <List size={16} aria-hidden="true" />
        ) : (
          <FileText size={16} aria-hidden="true" />
        )}
      </ContentToolbarButton>
    </div>
  );
}
