import { useId, useState, type ReactNode, type SyntheticEvent } from 'react';
import './disclosure.css';
import { ChevronDown, Info, RotateCcw } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { type InspectorDisclosureProps } from './shared';
/** Native disclosure presentation; workspace owners retain preference identity and persistence. */
export function InspectorDisclosureView(
  props: Omit<InspectorDisclosureProps, 'preferenceId' | 'initiallyOpen'> & {
    dataUi: string;
    summary?: ReactNode;
    summaryLayout?: 'inline' | 'stacked';
    collapsedChevron?: 'down' | 'right';
    animated?: boolean;
    /** Commit mutually exclusive groups together instead of waiting for a native toggle event. */
    atomicToggle?: boolean;
    localSpaceActivation?: boolean;
    actions?: ReactNode;
    variant?: 'structural' | 'information';
    bodyClassName: string;
    open: boolean;
    onOpenChange(open: boolean): void;
  }
) {
  const bodyId = useId();
  const level = props.level ?? 'group';
  const Heading = level === 'section' ? 'h3' : 'h4';
  const Icon = props.icon ?? (props.variant === 'information' ? Info : undefined);
  const summaryNode = (
    <summary
      data-local-space-activation={props.localSpaceActivation ? 'true' : undefined}
      aria-controls={props.actions ? bodyId : undefined}
      onClick={
        props.atomicToggle
          ? (event) => {
              event.preventDefault();
              props.onOpenChange(!props.open);
            }
          : undefined
      }
    >
      {Icon ? <Icon size={16} aria-hidden="true" /> : null}
      {props.variant === 'information' ? (
        <span>{props.label}</span>
      ) : (
        <Heading>
          {props.summary != null ? (
            <>
              <span className="sniptale-disclosure-label">{props.label}</span>
              <span className="sniptale-disclosure-value">{props.summary}</span>
            </>
          ) : (
            props.label
          )}
        </Heading>
      )}
      <ChevronDown size={16} aria-hidden="true" />
    </summary>
  );
  const detailsProps = {
    'data-ui': props.actions ? undefined : props.dataUi,
    className: 'sniptale-disclosure',
    'data-variant': props.variant ?? 'structural',
    'data-level': level,
    'data-summary-layout': props.summaryLayout,
    'data-collapsed-chevron': props.collapsedChevron,
    'data-animated': props.animated ? 'true' : undefined,
    open: props.open,
    onToggle: (event: SyntheticEvent<HTMLDetailsElement>) => {
      if (event.currentTarget.open !== props.open) props.onOpenChange(event.currentTarget.open);
    },
  };
  if (props.actions) {
    return (
      <div
        data-ui={props.dataUi}
        className="sniptale-disclosure sniptale-disclosure-shell"
        data-variant={props.variant ?? 'structural'}
        data-level={level}
        data-open={props.open ? 'true' : undefined}
      >
        <div className="sniptale-disclosure-header">
          <details {...detailsProps}>{summaryNode}</details>
          <div className="sniptale-disclosure-actions">{props.actions}</div>
        </div>
        <div id={bodyId} className={props.bodyClassName} hidden={!props.open}>
          {props.children}
        </div>
      </div>
    );
  }
  return (
    <details {...detailsProps}>
      {summaryNode}
      <div className={props.bodyClassName}>{props.children}</div>
    </details>
  );
}

/** A reset belongs to the group it changes and stays accessible while collapsed. */
export function InspectorGroupReset(props: { label: string; disabled: boolean; onClick(): void }) {
  return (
    <ContentToolbarButton
      type="button"
      size="compact"
      tone="utility"
      title={props.label}
      data-local-space-activation="true"
      disabled={props.disabled}
      onClick={(event) => {
        const button = event.currentTarget;
        if (button === button.ownerDocument.activeElement) {
          button
            .closest('.sniptale-disclosure-header')
            ?.querySelector('summary')
            ?.focus({ preventScroll: true });
        }
        props.onClick();
      }}
    >
      <RotateCcw size={16} aria-hidden="true" />
    </ContentToolbarButton>
  );
}

/** Optional prose only. Feature owners retain warnings, editable fields, and persistence. */
export function InformationDisclosure(props: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <InspectorDisclosureView
      dataUi="shared.information-disclosure"
      variant="information"
      label={props.label}
      open={open}
      onOpenChange={setOpen}
      bodyClassName="sniptale-information-body"
    >
      {props.children}
    </InspectorDisclosureView>
  );
}

/** Finds the first input or button with an exact aria-label that is not inside a closed disclosure. */
export function findVisibleDisclosureControl(
  container: HTMLElement,
  label: string
): HTMLElement | null {
  for (const node of container.querySelectorAll<HTMLElement>(
    'input[aria-label], button[aria-label]'
  )) {
    if (node.getAttribute('aria-label') !== label) continue;
    if (node.closest('details:not([open]), [hidden]')) continue;
    return node;
  }
  return null;
}
