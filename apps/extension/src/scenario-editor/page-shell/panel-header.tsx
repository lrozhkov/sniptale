import { useContext, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowLeft, FileText, Image, List, X } from 'lucide-react';
import {
  WorkspaceInspectorBreadcrumb,
  WorkspaceSectionTabs,
} from '../../ui/workspace-inspector-categories';
import {
  WorkspaceInspectorPresentationButton,
  WorkspacePanelButton,
  WorkspacePanelHeader,
} from '../../ui/workspace-panel-header';
import type { Translate } from '../../platform/i18n';
import type { useGuidePanels } from './panel-layout';

type Panels = ReturnType<typeof useGuidePanels>;

function ScenarioPanelHeader({
  children,
  actions,
  panelId,
  onClose,
  t,
}: {
  children: ReactNode;
  actions?: ReactNode;
  panelId: string;
  onClose: () => void;
  t: Translate;
}) {
  return (
    <WorkspacePanelHeader
      className="guide-panel-heading"
      actions={
        <>
          {actions}
          <WorkspacePanelButton
            tone="close"
            title={t('scenario.editor.close')}
            aria-controls={panelId}
            aria-expanded
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </WorkspacePanelButton>
        </>
      }
    >
      {children}
    </WorkspacePanelHeader>
  );
}

export function ScenarioLibraryHeader({
  representation,
  panels,
  t,
}: {
  representation: 'guide' | 'tour';
  panels: Panels;
  t: Translate;
}) {
  const isTour = representation === 'tour';
  const sections = [
    {
      id: 'structure',
      icon: isTour ? List : FileText,
      label: t(isTour ? 'scenario.editor.tourSlides' : 'scenario.editor.outline'),
    },
    { id: 'resources', icon: Image, label: t('scenario.editor.guideResources') },
  ] as const;
  return (
    <ScenarioPanelHeader panelId="guide-library-panel" onClose={panels.toggleLeft} t={t}>
      <div className="guide-left-navigation">
        <WorkspaceSectionTabs
          id="guide-library-section"
          variant="track"
          label={t('scenario.editor.guideNavigation')}
          items={sections}
          value={panels.leftSection}
          onChange={(value) => {
            const section = sections.find(({ id }) => id === value);
            if (section) panels.openLeft(section.id);
          }}
        />
      </div>
    </ScenarioPanelHeader>
  );
}

export function ScenarioLibraryTabPanel({
  section,
  children,
}: {
  section: Panels['leftSection'];
  children: ReactNode;
}) {
  const inactive = section === 'structure' ? 'resources' : 'structure';
  return (
    <>
      <div
        className="guide-panel-scroll"
        role="tabpanel"
        id={`guide-library-section-${section}`}
        aria-labelledby={`guide-library-section-${section}-tab`}
      >
        {children}
      </div>
      <div
        hidden
        role="tabpanel"
        id={`guide-library-section-${inactive}`}
        aria-labelledby={`guide-library-section-${inactive}-tab`}
      />
    </>
  );
}

export function ScenarioInspectorHeader({
  title,
  leading,
  presentation,
  showSection = true,
  onTogglePresentation,
  onClose,
  t,
}: {
  title: string;
  leading: ReactNode;
  presentation: Panels['presentation'];
  showSection?: boolean;
  onTogglePresentation?: (() => void) | undefined;
  onClose: () => void;
  t: Translate;
}) {
  const all = presentation === 'all';
  const breadcrumb = useContext(WorkspaceInspectorBreadcrumb);
  return (
    <ScenarioPanelHeader
      panelId="guide-inspector-panel"
      onClose={onClose}
      t={t}
      actions={
        onTogglePresentation && (
          <WorkspaceInspectorPresentationButton
            dataUi="scenario-editor.inspector-presentation"
            all={all}
            label={t(
              all ? 'scenario.editor.inspectorShowSections' : 'scenario.editor.inspectorShowAll'
            )}
            onClick={onTogglePresentation}
          />
        )
      }
    >
      <div className="guide-inspector-heading">
        <span className="guide-inspector-heading-leading">{leading}</span>
        <div className="guide-inspector-heading-labels">
          <h2 title={title}>{title}</h2>
          <span
            className="guide-inspector-heading-section"
            ref={showSection ? breadcrumb?.setSlot : undefined}
          />
        </div>
      </div>
    </ScenarioPanelHeader>
  );
}

export function ScenarioInspectorBackButton({
  className,
  label,
  onBack,
}: {
  className?: string;
  label: string;
  onBack: () => void;
}) {
  return (
    <WorkspacePanelButton className={className} title={label} onClick={onBack}>
      <ArrowLeft size={16} aria-hidden="true" />
    </WorkspacePanelButton>
  );
}

export function handleInspectorBackKey(event: KeyboardEvent<HTMLDivElement>, onBack: () => void) {
  if (event.defaultPrevented || event.key !== 'Escape' || event.nativeEvent.isComposing) return;
  const { target } = event;
  if (!(target instanceof Element) || !event.currentTarget.contains(target)) return;
  if (
    target.closest(
      'input, textarea, select, [contenteditable="true"], [role="combobox"], ' +
        '[role="dialog"], [role="menu"], [role="listbox"], [aria-expanded="true"]'
    )
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  onBack();
}
