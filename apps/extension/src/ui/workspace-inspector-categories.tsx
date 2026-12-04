import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentProps,
} from 'react';
import { createPortal } from 'react-dom';
import { CategorizedInspector, InspectorSectionHeading } from '@sniptale/ui/categorized-inspector';
import { useCommandPress } from '@sniptale/ui/control-language/press';
import { InspectorSectionTabs } from './inspector-section-tabs';
import { useWorkspaceInspectorSectionMemory } from './workspace-inspector-memory';
import './workspace-inspector-categories.css';

/** Workspace inspectors share the category rail, heading and keyboard entry point. */
export function WorkspaceInspectorCategories<SectionId extends string>({
  sectionFamily,
  onSectionChange,
  ...props
}: Omit<
  ComponentProps<typeof CategorizedInspector<SectionId>>,
  'className' | 'showSectionHeading' | 'singleTabStop'
> & { sectionFamily?: string }) {
  const memory = useWorkspaceInspectorSectionMemory(sectionFamily);
  const remembered = props.sections.find(({ id }) => id === memory.remembered)?.id;
  return (
    <CategorizedInspector
      {...props}
      key={sectionFamily}
      initialSection={remembered ?? props.initialSection}
      onSectionChange={(section) => {
        memory.remember(section);
        onSectionChange?.(section);
      }}
      className="sniptale-workspace-inspector-categories"
      showSectionHeading
      singleTabStop
    />
  );
}

function WorkspaceSectionTab({
  label,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  const press = useCommandPress(props);
  return (
    <button
      {...props}
      {...press.props}
      type="button"
      title={label}
      aria-label={label}
      className={`review-command ${className ?? ''}`}
      data-command-press=""
      data-pressing={press.pressed ? 'true' : undefined}
    >
      <span className="review-command-content sniptale-command-content">{children}</span>
    </button>
  );
}

export const WorkspaceInspectorBreadcrumb = createContext<{
  slot: HTMLElement | null;
  setSlot: (slot: HTMLElement | null) => void;
} | null>(null);

export function WorkspaceSectionTabs(
  props: Omit<ComponentProps<typeof InspectorSectionTabs>, 'Button'>
) {
  return <InspectorSectionTabs {...props} Button={WorkspaceSectionTab} />;
}

/** Reuses the source track's compact tabs with scenario-owned section content. */
export function WorkspaceInspectorTabs<SectionId extends string>({
  sectionFamily,
  ...props
}: Omit<ComponentProps<typeof WorkspaceInspectorCategories<SectionId>>, 'activeSectionRequest'>) {
  const memory = useWorkspaceInspectorSectionMemory(sectionFamily);
  const remembered = props.sections.find(({ id }) => id === memory.remembered)?.id;
  return (
    <WorkspaceInspectorTabPanel
      {...props}
      key={sectionFamily}
      initialSection={remembered ?? props.initialSection}
      onSectionChange={(section) => {
        memory.remember(section);
        props.onSectionChange?.(section);
      }}
    />
  );
}

function WorkspaceInspectorTabPanel<SectionId extends string>({
  ariaLabel,
  dataUi,
  initialSection,
  onSectionChange,
  renderSection,
  renderSectionHeadingControl,
  sections,
}: Omit<
  ComponentProps<typeof WorkspaceInspectorCategories<SectionId>>,
  'activeSectionRequest' | 'sectionFamily'
>) {
  const id = useId();
  const navigation = useRef<HTMLElement>(null);
  const [active, setActive] = useState(initialSection);
  const [activeLabelClipped, setActiveLabelClipped] = useState(false);
  const breadcrumb = useContext(WorkspaceInspectorBreadcrumb);
  const current = sections.find((section) => section.id === active) ?? sections[0];
  if (!current) return null;
  const hasTabs = sections.length > 1;
  const headingControl = renderSectionHeadingControl?.(current.id);
  const hasTabActions =
    breadcrumb &&
    (headingControl || sections.some(({ id: section }) => renderSectionHeadingControl?.(section)));
  return (
    <div data-ui={dataUi} className="sniptale-workspace-inspector-tabs">
      {breadcrumb?.slot &&
        hasTabs &&
        activeLabelClipped &&
        createPortal(
          <>
            <span aria-hidden="true">/</span>
            <span title={current.label} data-ui="shared.workspace-panel.selected-section">
              {current.label}
            </span>
          </>,
          breadcrumb.slot
        )}
      {hasTabs && (
        <nav ref={navigation} aria-label={ariaLabel}>
          <WorkspaceSectionTabs
            id={id}
            items={sections}
            value={current.id}
            variant="track"
            requireFullTrackLabels
            label={ariaLabel}
            onActiveLabelClippedChange={breadcrumb ? setActiveLabelClipped : undefined}
            onChange={(value) => {
              const next = sections.find((section) => section.id === value);
              if (!next) return;
              const scroll = navigation.current?.closest('.guide-panel-scroll');
              if (scroll) scroll.scrollTop = 0;
              setActive(next.id);
              onSectionChange?.(next.id);
            }}
          />
          {hasTabActions && <div className="workspace-inspector-tab-actions">{headingControl}</div>}
        </nav>
      )}
      <div
        role={sections.length > 1 ? 'tabpanel' : undefined}
        id={`${id}-${current.id}`}
        aria-labelledby={sections.length > 1 ? `${id}-${current.id}-tab` : undefined}
      >
        {(!breadcrumb || !hasTabs) && (
          <InspectorSectionHeading label={current.label} control={headingControl} />
        )}
        {renderSection(current.id)}
      </div>
      {sections
        .filter((section) => section.id !== current.id)
        .map((section) => (
          <div
            key={section.id}
            id={`${id}-${section.id}`}
            role="tabpanel"
            aria-labelledby={`${id}-${section.id}-tab`}
            hidden
          />
        ))}
    </div>
  );
}
