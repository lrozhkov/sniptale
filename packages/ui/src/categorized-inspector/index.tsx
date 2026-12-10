import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

export type CategorizedInspectorSection<SectionId extends string> = {
  icon: ComponentType<{ size?: number }>;
  id: SectionId;
  label: string;
  status?: string;
};

function getNextSectionIndex(key: string, current: number, count: number): number | null {
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown' || key === 'ArrowRight') return (current + 1) % count;
  if (key === 'ArrowUp' || key === 'ArrowLeft') return (current - 1 + count) % count;
  return null;
}

export function InspectorSectionHeading(props: { control?: ReactNode; label: string }) {
  return (
    <div
      className={[
        'mb-2 flex min-h-7 items-center justify-between gap-2',
        'text-[13px] font-medium leading-5 text-[var(--sniptale-color-text-secondary)]',
      ].join(' ')}
      data-ui="shared.categorized-inspector.section-heading"
    >
      <span>{props.label}</span>
      {props.control}
    </div>
  );
}

function InspectorSectionNavigationItem<SectionId extends string>(props: {
  active: boolean;
  tabIndex?: number | undefined;
  buttonRef: (element: HTMLButtonElement | null) => void;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  section: CategorizedInspectorSection<SectionId>;
  statusPresentation?: 'below' | 'badge' | undefined;
}) {
  const Icon = props.section.icon;
  const status = props.section.status;
  const statusId = useId();
  const hasBadge = props.statusPresentation === 'badge' && !!status && /^\d+$/u.test(status);
  return (
    <div className="flex min-w-0 flex-col items-center gap-0.5">
      <button
        aria-label={props.section.label}
        aria-pressed={props.active}
        aria-describedby={hasBadge ? statusId : undefined}
        className={[
          'relative inline-flex h-9 w-9 items-center justify-center rounded-[7px]',
          'focus-visible:outline-none focus-visible:ring-2',
          'focus-visible:ring-[var(--sniptale-color-focus-ring)]',
          props.active
            ? 'bg-[var(--sniptale-color-surface-hover)] text-[var(--sniptale-color-text-primary)]'
            : 'text-[var(--sniptale-color-text-secondary)] hover:bg-[var(--sniptale-color-surface-input)]',
        ].join(' ')}
        onClick={props.onClick}
        onKeyDown={props.onKeyDown}
        ref={props.buttonRef}
        tabIndex={props.tabIndex}
        title={hasBadge ? `${props.section.label} (${status})` : props.section.label}
        type="button"
      >
        <Icon aria-hidden="true" size={17} />
        {hasBadge ? (
          <>
            <span
              aria-hidden="true"
              className={[
                'pointer-events-none absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4',
                'items-center justify-center rounded-full border',
                'border-[color:var(--sniptale-color-border-strong)]',
                'bg-[var(--sniptale-color-surface-panel)] px-0.5 text-[10px] font-medium',
                'tabular-nums leading-none text-[var(--sniptale-color-warning)]',
              ].join(' ')}
              data-ui="shared.categorized-inspector.section-status"
              data-status-presentation="badge"
              title={status}
            >
              {Number(status) > 99 ? '99+' : Number(status)}
            </span>
            <span id={statusId} className="sr-only">
              {status}
            </span>
          </>
        ) : null}
      </button>
      {status && !hasBadge ? (
        <span
          className={[
            'max-w-11 rounded-full px-1 text-center text-[8px] font-bold leading-[10px]',
            'break-words whitespace-normal text-[var(--sniptale-color-warning)]',
          ].join(' ')}
          data-ui="shared.categorized-inspector.section-status"
          title={props.section.status}
        >
          {props.section.status}
        </span>
      ) : null}
    </div>
  );
}

function useRequestedInspectorSection<SectionId extends string>(
  initialSection: SectionId,
  request: { id: SectionId; token: number } | undefined,
  sections: readonly CategorizedInspectorSection<SectionId>[]
) {
  const [activeSection, setActiveSection] = useState<SectionId>(initialSection);
  const activeExists = sections.some((section) => section.id === activeSection);
  const requestedId = request?.id;
  const requestedToken = request?.token;

  useEffect(() => {
    if (requestedId !== undefined && requestedToken !== undefined) setActiveSection(requestedId);
  }, [requestedId, requestedToken]);

  useEffect(() => {
    if (!activeExists && sections[0]) setActiveSection(sections[0].id);
  }, [activeExists, sections]);

  return {
    activeSection: activeExists ? activeSection : sections[0]?.id,
    setActiveSection,
  };
}

export type CategorizedInspectorScrollLayout = 'shared' | 'content';

export function CategorizedInspector<SectionId extends string>(props: {
  activeSectionRequest?: { id: SectionId; token: number };
  ariaLabel: string;
  className?: string;
  dataUi?: string;
  initialSection: SectionId;
  onSectionChange?: (section: SectionId) => void;
  renderSection: (section: SectionId) => ReactNode;
  renderSectionHeadingControl?: (section: SectionId) => ReactNode;
  scrollLayout?: CategorizedInspectorScrollLayout;
  sections: readonly CategorizedInspectorSection<SectionId>[];
  singleTabStop?: boolean;
  showSectionHeading?: boolean;
  /** Overlay numeric section counts on the icon; arbitrary status text remains below. */
  statusPresentation?: 'below' | 'badge';
}) {
  const isContentScroll = props.scrollLayout === 'content';
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const { activeSection: resolvedSection, setActiveSection } = useRequestedInspectorSection(
    props.initialSection,
    props.activeSectionRequest,
    props.sections
  );

  useEffect(() => {
    if (isContentScroll && contentRef.current) {
      contentRef.current.scrollTop = 0;
    }
  }, [isContentScroll, resolvedSection]);

  const handleNavigation = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const nextIndex = getNextSectionIndex(event.key, index, props.sections.length);
    if (nextIndex === null) return;
    event.preventDefault();
    const next = props.sections[nextIndex];
    if (!next) return;
    setActiveSection(next.id);
    props.onSectionChange?.(next.id);
    buttonRefs.current[nextIndex]?.focus();
  };

  if (!resolvedSection) return null;
  const resolvedSectionDefinition = props.sections.find(
    (section) => section.id === resolvedSection
  );

  return (
    <div
      className={[
        'grid grid-cols-[3rem_minmax(0,1fr)]',
        isContentScroll ? 'min-h-0 flex-1 grid-rows-[minmax(0,1fr)] overflow-hidden' : 'min-h-48',
        props.className,
      ]
        .filter(Boolean)
        .join(' ')}
      data-scroll-layout={isContentScroll ? 'content' : undefined}
      data-ui={props.dataUi}
    >
      <nav
        aria-label={props.ariaLabel}
        className={[
          'grid content-start gap-1 border-r border-solid p-1.5',
          'border-[color:var(--sniptale-color-border-soft)]',
          isContentScroll ? 'min-h-0 overflow-y-auto overscroll-contain' : undefined,
        ]
          .filter(Boolean)
          .join(' ')}
        data-ui="shared.categorized-inspector.navigation"
      >
        {props.sections.map((section, index) => (
          <InspectorSectionNavigationItem
            active={section.id === resolvedSection}
            buttonRef={(element) => {
              buttonRefs.current[index] = element;
            }}
            key={section.id}
            onClick={() => {
              setActiveSection(section.id);
              props.onSectionChange?.(section.id);
            }}
            onKeyDown={(event) => handleNavigation(event, index)}
            section={section}
            statusPresentation={props.statusPresentation}
            tabIndex={props.singleTabStop ? (section.id === resolvedSection ? 0 : -1) : undefined}
          />
        ))}
      </nav>
      <div
        className={[
          'min-w-0 p-2.5',
          isContentScroll
            ? 'min-h-0 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]'
            : undefined,
        ]
          .filter(Boolean)
          .join(' ')}
        data-ui="shared.categorized-inspector.content"
        ref={contentRef}
      >
        {props.showSectionHeading && resolvedSectionDefinition ? (
          <InspectorSectionHeading
            control={props.renderSectionHeadingControl?.(resolvedSection)}
            label={resolvedSectionDefinition.label}
          />
        ) : null}
        {props.renderSection(resolvedSection)}
      </div>
    </div>
  );
}
