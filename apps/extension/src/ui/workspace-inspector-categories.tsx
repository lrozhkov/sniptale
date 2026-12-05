import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentProps,
} from 'react';
import { createPortal } from 'react-dom';
import { CategorizedInspector, InspectorSectionHeading } from '@sniptale/ui/categorized-inspector';
import { useCommandPress } from '@sniptale/ui/control-language/press';
import { useOverflowHintScope } from './compact-inspector-controls/overflow-hint';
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

function needsWorkspaceSectionTabTitle(button: HTMLButtonElement): boolean {
  const labelNode = button.querySelector<HTMLElement>('.review-inspector-tab-label');
  if (!labelNode) return true;
  const tablist = button.closest<HTMLElement>('[role="tablist"]');
  if (tablist?.dataset['trackLayout'] === 'icons') return true;
  if (
    tablist?.dataset['variant'] === 'default' &&
    tablist.dataset['expandedLabels'] !== 'true' &&
    button.getAttribute('aria-selected') !== 'true'
  ) {
    return true;
  }
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(labelNode) : null;
  if (
    style &&
    (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')
  ) {
    return true;
  }
  return labelNode.scrollWidth > labelNode.clientWidth;
}

function WorkspaceSectionTab({
  label,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  const press = useCommandPress(props);
  const useOverflow = useOverflowHintScope();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [needsTitle, setNeedsTitle] = useState(false);
  const ariaSelected = props['aria-selected'];

  useLayoutEffect(() => {
    if (!useOverflow) {
      setNeedsTitle(false);
      return;
    }
    const button = buttonRef.current;
    if (!button) return;
    const measure = () => {
      setNeedsTitle(needsWorkspaceSectionTabTitle(button));
    };
    measure();

    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resizeObserver?.observe(button);
    const labelNode = button.querySelector<HTMLElement>('.review-inspector-tab-label');
    if (labelNode) resizeObserver?.observe(labelNode);

    const tablist = button.closest<HTMLElement>('[role="tablist"]');
    let mutationObserver: MutationObserver | null = null;
    if (tablist && typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(measure);
      mutationObserver.observe(tablist, {
        attributes: true,
        attributeFilter: ['data-track-layout', 'data-expanded-labels', 'data-variant'],
      });
    }

    return () => {
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [useOverflow, label, ariaSelected]);

  return (
    <button
      {...props}
      {...press.props}
      ref={buttonRef}
      type="button"
      title={useOverflow ? (needsTitle ? label : undefined) : label}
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
  hideSectionHeading = false,
  sectionFamily,
  ...props
}: Omit<ComponentProps<typeof WorkspaceInspectorCategories<SectionId>>, 'activeSectionRequest'> & {
  hideSectionHeading?: boolean;
}) {
  const memory = useWorkspaceInspectorSectionMemory(sectionFamily);
  const remembered = props.sections.find(({ id }) => id === memory.remembered)?.id;
  return (
    <WorkspaceInspectorTabPanel
      {...props}
      key={sectionFamily}
      hideSectionHeading={hideSectionHeading}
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
  hideSectionHeading = false,
  initialSection,
  onSectionChange,
  renderSection,
  renderSectionHeadingControl,
  sections,
}: Omit<
  ComponentProps<typeof WorkspaceInspectorCategories<SectionId>>,
  'activeSectionRequest' | 'sectionFamily'
> & { hideSectionHeading?: boolean }) {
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
  const showSectionHeading =
    (!breadcrumb || !hasTabs) && !(hideSectionHeading && hasTabs && !headingControl);
  return (
    <div
      data-ui={dataUi}
      data-hide-section-heading={hideSectionHeading ? 'true' : undefined}
      className="sniptale-workspace-inspector-tabs"
    >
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
        {showSectionHeading && (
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
