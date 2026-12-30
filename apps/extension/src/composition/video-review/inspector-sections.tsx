import { createPortal } from 'react-dom';
import {
  ReviewSelectionCommandSlotsContext,
  ReviewCommandMenuContext,
} from './selection-command-slots';
import {
  ReviewSelectionActionsContext,
  ReviewTimelineMultiSelectionContext,
} from './selection-actions';
import { InspectorDisclosurePreferences } from '../inspector-disclosures/state';
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react';
import { EllipsisVertical, Layers2, Info, type LucideIcon } from 'lucide-react';
import {
  ReviewInspectorSectionNavigation,
  ReviewInspectorSectionNavigationVariantContext,
} from './inspector-section-navigation';
import { ReviewDetails } from './controls';
import { InspectorColumn } from '../../ui/compact-inspector-controls/layout';
import { InspectorDisclosureView } from '../../ui/compact-inspector-controls/disclosure';
import { useOverflowTitle } from '../../ui/compact-inspector-controls/overflow-hint';
import { translate } from '../../platform/i18n';

const NestedInspectorSectionsContext = createContext(false);

const PresentationContext = createContext<{
  value: 'all' | 'sections';
  remembered?: string | undefined;
  remember?: ((id: string) => void) | undefined;
  registerSectionCount?: ((owner: object, count: number | null) => void) | undefined;
  headerSectionSlot?: HTMLElement | null | undefined;
  breadcrumbOwner?: object | null | undefined;
  registerBreadcrumbCandidate?: ((owner: object, eligible: boolean) => void) | undefined;
}>({ value: 'sections' });

export function useAllInspectorSections() {
  return useContext(PresentationContext).value === 'all';
}

/** Count visible section choices for the shared presentation button. */
export function useReportInspectorSections(count: number) {
  const { registerSectionCount } = useContext(PresentationContext);
  const owner = useRef({});
  useLayoutEffect(() => {
    const current = owner.current;
    registerSectionCount?.(current, count);
    return () => registerSectionCount?.(current, null);
  }, [registerSectionCount, count]);
}

/** Presentation stays outside the video document; disclosure choices survive editor sessions. */
export function ReviewInspectorPresentation(props: {
  value: 'all' | 'sections';
  section?:
    | 'project'
    | 'track'
    | 'scene'
    | 'selected'
    | 'comments'
    | 'export'
    | 'history'
    | 'preview'
    | 'speech'
    | 'text';
  selectionScope?: string | undefined;
  onSectionCountChange?: ((count: number) => void) | undefined;
  headerSectionSlot?: HTMLElement | null | undefined;
  children: ReactNode;
}) {
  const family =
    props.section === 'selected'
      ? (props.selectionScope ?? 'selection')
      : (props.section ?? 'selection');
  const [choices, setChoices] = useState<Readonly<Record<string, string>>>({});
  const onSectionCountChange = props.onSectionCountChange;
  const sectionCounts = useRef(new Map<object, number>());
  const registerSectionCount = useCallback(
    (owner: object, count: number | null) => {
      if (count === null) sectionCounts.current.delete(owner);
      else sectionCounts.current.set(owner, count);
      onSectionCountChange?.(Math.max(0, ...sectionCounts.current.values()));
    },
    [onSectionCountChange]
  );
  const breadcrumbCandidates = useRef(new Set<object>());
  const [breadcrumbOwner, setBreadcrumbOwner] = useState<object | null>(null);
  const registerBreadcrumbCandidate = useCallback((owner: object, eligible: boolean) => {
    if (eligible) breadcrumbCandidates.current.add(owner);
    else breadcrumbCandidates.current.delete(owner);
    const nextOwner = breadcrumbCandidates.current.values().next().value ?? null;
    setBreadcrumbOwner((current) => (current === nextOwner ? current : nextOwner));
  }, []);
  const remembered = choices[family];
  const remember = useCallback(
    (id: string) => setChoices((current) => ({ ...current, [family]: id })),
    [family]
  );
  const context = useMemo(
    () => ({
      value: props.value,
      remembered,
      remember,
      registerSectionCount,
      headerSectionSlot: props.headerSectionSlot,
      breadcrumbOwner,
      registerBreadcrumbCandidate,
    }),
    [
      props.value,
      remembered,
      remember,
      registerSectionCount,
      props.headerSectionSlot,
      breadcrumbOwner,
      registerBreadcrumbCandidate,
    ]
  );
  return (
    <InspectorDisclosurePreferences scope={`gallery:${family}`}>
      <PresentationContext value={context}>{props.children}</PresentationContext>
    </InspectorDisclosurePreferences>
  );
}

/** One parameter group supplied to the selected-object inspector. */
export type ReviewInspectorSection = {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Null omits a secondary disclosure icon; category navigation retains its meaningful icon. */
  disclosureIcon?: LucideIcon | null;
  /** Commands beside the group heading in the combined view. */
  disclosureActions?: ReactNode;
  content: ReactNode;
  /** Collections and spatial editors use all available space. Parameter groups reflow as units. */
  layout?: 'parameters' | 'collection' | 'workspace';
  /** Optional standalone rendering in all-settings view when the section owns its own top-level disclosures. */
  allContent?: ReactNode | undefined;
  /** Initial disclosure preference for the combined view. */
  initiallyOpen?: boolean;
};

export const ReviewInspectorCloneContext = createContext<ReactNode>(null);

function ReviewInspectorActionContents({ children }: { children: ReactNode }) {
  const clone = useContext(ReviewInspectorCloneContext);
  return (
    <div className="review-inspector-actions">
      {clone}
      {children}
    </div>
  );
}

/** Selected-object commands share metadata and local geometry in either presentation mode. */
export function reviewInspectorActions(content: ReactNode): ReviewInspectorSection {
  return {
    id: 'actions',
    label: translate('gallery.videoReview.actionActions'),
    icon: EllipsisVertical,
    content: <ReviewInspectorActionContents>{content}</ReviewInspectorActionContents>,
  };
}

/** The inspector header owns placement for the active command menu. */
export const ReviewInspectorActionTrayContext = createContext<HTMLElement | null>(null);

/** Commands are separate from parameter categories and retain their existing owners. */
export function ReviewInspectorActionTray({ children }: { children: ReactNode }) {
  const host = useContext(ReviewInspectorActionTrayContext);
  const tray = (
    <div
      className="review-inspector-action-tray"
      data-ui="gallery.videoReview.inspectorActionTray"
      data-section="actions"
    >
      <ReviewSelectionCommandSlotsContext value={null}>
        <ReviewCommandMenuContext value={!!host}>{children}</ReviewCommandMenuContext>
      </ReviewSelectionCommandSlotsContext>
    </div>
  );
  return host ? createPortal(tray, host) : tray;
}

function TransientReviewDetails(props: {
  label: string;
  initiallyOpen: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(props.initiallyOpen);
  return (
    <InspectorDisclosureView
      level="section"
      label={props.label}
      open={open}
      onOpenChange={setOpen}
      dataUi="gallery.videoReview.disclosure"
      bodyClassName="review-inspector-section-body"
    >
      {props.children}
    </InspectorDisclosureView>
  );
}

/** The same row navigates all item parameters; a single group needs no grouping chrome. */
export function ReviewInspectorSections({
  sections: suppliedSections,
  secondColumnFrom,
  sectionsOwnDisclosures = false,
  beforeContent,
  selection,
  rememberSection = true,
  rememberDisclosures = true,
}: {
  sections: readonly ReviewInspectorSection[];
  /** Keep related groups together when the all-settings view has room for two columns. */
  secondColumnFrom?: string;
  /** Reuse the section's own headings in the combined view. */
  sectionsOwnDisclosures?: boolean;
  /** Shared editing controls below the tabs, or above the complete list in all-settings mode. */
  beforeContent?: ReactNode;
  selection?: { id: string; disabled?: boolean; onChange(id: string): void };
  rememberSection?: boolean;
  rememberDisclosures?: boolean;
}) {
  const actionTarget = useContext(ReviewSelectionActionsContext);
  const selectionCount = useContext(ReviewTimelineMultiSelectionContext)?.keys.length ?? 0;
  const actions = suppliedSections.find((section) => section.id === 'actions');
  const sections = suppliedSections.filter((section) => section.id !== 'actions');
  const actionPanel =
    actions && actionTarget?.commandHost
      ? createPortal(
          <ReviewSelectionCommandSlotsContext value={actionTarget.commandSlots}>
            {selectionCount > 1 ? (
              <span
                className="review-selection-count"
                title={translate('gallery.videoReview.timelineSelectionCount').replace(
                  '{count}',
                  String(selectionCount)
                )}
              >
                <Layers2 size={14} aria-hidden="true" />
                <span aria-hidden="true">{selectionCount}</span>
                <span className="sr-only">
                  {translate('gallery.videoReview.timelineSelectionCount').replace(
                    '{count}',
                    String(selectionCount)
                  )}
                </span>
              </span>
            ) : null}
            {actions.content}
          </ReviewSelectionCommandSlotsContext>,
          actionTarget.commandHost
        )
      : null;
  const context = useContext(PresentationContext);
  const isTrack = useContext(ReviewInspectorSectionNavigationVariantContext) === 'track';
  const isNested = useContext(NestedInspectorSectionsContext);
  useReportInspectorSections(sections.length);
  const registerBreadcrumbCandidate = context.registerBreadcrumbCandidate;
  const sectionOwner = useRef({});
  const showTabs = context.value !== 'all' && sections.length > 1;
  const breadcrumbEligible = !isNested && showTabs && isTrack;
  useLayoutEffect(() => {
    const owner = sectionOwner.current;
    registerBreadcrumbCandidate?.(owner, breadcrumbEligible);
    return () => registerBreadcrumbCandidate?.(owner, false);
  }, [registerBreadcrumbCandidate, breadcrumbEligible]);
  const [local, setLocal] = useState<string>();
  const [activeLabelClipped, setActiveLabelClipped] = useState(false);
  const id = useId();
  const remembered = selection?.id ?? (rememberSection ? (context.remembered ?? local) : local);
  const remember =
    selection?.onChange ?? (rememberSection ? context.remember : undefined) ?? setLocal;
  // Keep DOM and tab order stable on resize. Custom groups can opt into a fixed split.
  const preferred = secondColumnFrom ? sections.findIndex((s) => s.id === secondColumnFrom) : -1;
  const boundary = preferred > 0 ? preferred : Math.ceil(sections.length / 2);
  const renderGroup = (section: ReviewInspectorSection) =>
    section.allContent !== undefined ? (
      <Fragment key={section.id}>{section.allContent}</Fragment>
    ) : sectionsOwnDisclosures ? (
      <div key={section.id} data-section={section.id} className="min-w-0">
        {section.content}
      </div>
    ) : rememberDisclosures ? (
      <ReviewDetails
        key={section.id}
        level="section"
        label={section.label}
        actions={section.disclosureActions}
        preferenceId={`group:${section.id}`}
        initiallyOpen={section.initiallyOpen ?? true}
      >
        <div data-section={section.id}>{section.content}</div>
      </ReviewDetails>
    ) : (
      <TransientReviewDetails
        key={section.id}
        label={section.label}
        initiallyOpen={section.initiallyOpen ?? true}
      >
        <div data-section={section.id}>{section.content}</div>
      </TransientReviewDetails>
    );
  const current = sections.find((section) => section.id === remembered) ?? sections[0];
  const breadcrumbOverflow = useOverflowTitle<HTMLSpanElement>(current?.label, {
    enabled: Boolean(
      breadcrumbEligible &&
      context.breadcrumbOwner === sectionOwner.current &&
      context.headerSectionSlot &&
      current &&
      activeLabelClipped
    ),
  });
  const headerBreadcrumb =
    breadcrumbEligible &&
    context.breadcrumbOwner === sectionOwner.current &&
    context.headerSectionSlot &&
    current &&
    activeLabelClipped
      ? createPortal(
          <>
            <span className="review-track-heading-sep" aria-hidden="true">
              /
            </span>
            <span
              ref={breadcrumbOverflow.ref}
              className="review-track-heading-section truncate"
              title={breadcrumbOverflow.title}
              data-ui="gallery.videoReview.selectedHeadingSection"
            >
              {current.label}
            </span>
          </>,
          context.headerSectionSlot
        )
      : null;
  return (
    <>
      {actionPanel}
      {headerBreadcrumb}
      <div
        data-ui="gallery.videoReview.inspectorSections"
        data-presentation={context.value === 'all' ? 'all' : 'tabs'}
        className={
          context.value === 'all' && sections.length > 1
            ? 'sniptale-inspector-columns'
            : 'flex min-w-0 max-w-full flex-col'
        }
      >
        {context.value === 'all' && sections.length > 1 ? (
          <NestedInspectorSectionsContext value={true}>
            {beforeContent && <div className="col-span-full min-w-0">{beforeContent}</div>}
            {sections.length === 2 &&
            sections.every((section) => section.allContent === undefined) ? (
              sections.map(renderGroup)
            ) : (
              <>
                <ReviewInspectorColumn>
                  {sections.slice(0, boundary).map(renderGroup)}
                </ReviewInspectorColumn>
                <ReviewInspectorColumn>
                  {sections.slice(boundary).map(renderGroup)}
                </ReviewInspectorColumn>
              </>
            )}
          </NestedInspectorSectionsContext>
        ) : current ? (
          <>
            <ReviewInspectorSectionNavigation
              id={id}
              value={current.id}
              items={sections}
              disabled={selection?.disabled}
              onChange={remember}
              label={translate('scenario.editor.inspectorShowSections')}
              onActiveLabelClippedChange={isTrack ? setActiveLabelClipped : undefined}
            />
            {beforeContent}
            <div
              key={current.id}
              className="review-inspector-section-body"
              data-inspector-layout={current.layout ?? 'parameters'}
              data-section={current.id}
              role="tabpanel"
              id={`${id}-${current.id}`}
              aria-label={current.label}
              aria-labelledby={sections.length > 1 ? `${id}-${current.id}-tab` : undefined}
            >
              <NestedInspectorSectionsContext value={true}>
                {current.content}
              </NestedInspectorSectionsContext>
            </div>
          </>
        ) : null}
        {actions ? <ReviewInspectorActionTray>{actions.content}</ReviewInspectorActionTray> : null}
      </div>
    </>
  );
}

/** Stack related disclosures independently of the adjacent column's open state. */
export function ReviewInspectorColumn({ children }: { children: ReactNode }) {
  return <InspectorColumn className="review-inspector-section-column">{children}</InspectorColumn>;
}

/** Each child stays one semantic unit as available inspector space changes. */
export function ReviewInspectorColumns({
  children,
  colorFields,
}: {
  children: ReactNode;
  colorFields?: boolean;
}) {
  return (
    <div className="review-inspector-columns" data-color-fields={colorFields || undefined}>
      {children}
    </div>
  );
}

export function reviewInformationSections(content: ReactNode): ReviewInspectorSection[] {
  return content
    ? [
        {
          id: 'information',
          initiallyOpen: false,
          label: translate('gallery.videoReview.actionInformation'),
          icon: Info,
          content,
        },
      ]
    : [];
}
