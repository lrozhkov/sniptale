import { useState, type ReactNode } from 'react';
import './disclosure.css';
import { ChevronDown, Info } from 'lucide-react';
import type { InspectorDisclosureProps } from './shared';
/** Native disclosure presentation; workspace owners retain preference identity and persistence. */
export function InspectorDisclosureView(
  props: Omit<InspectorDisclosureProps, 'preferenceId' | 'initiallyOpen'> & {
    dataUi: string;
    summary?: string;
    summaryLayout?: 'inline' | 'stacked';
    collapsedChevron?: 'down' | 'right';
    animated?: boolean;
    /** Commit mutually exclusive groups together instead of waiting for a native toggle event. */
    atomicToggle?: boolean;
    variant?: 'structural' | 'information';
    bodyClassName: string;
    open: boolean;
    onOpenChange(open: boolean): void;
  }
) {
  const level = props.level ?? 'group';
  const Heading = level === 'section' ? 'h3' : 'h4';
  const Icon = props.icon ?? (props.variant === 'information' ? Info : undefined);
  return (
    <details
      data-ui={props.dataUi}
      className={props.variant ? 'sniptale-disclosure' : undefined}
      data-variant={props.variant ?? 'structural'}
      data-level={level}
      data-summary-layout={props.summaryLayout}
      data-collapsed-chevron={props.collapsedChevron}
      data-animated={props.animated ? 'true' : undefined}
      open={props.open}
      onToggle={(event) => {
        if (event.currentTarget.open !== props.open) props.onOpenChange(event.currentTarget.open);
      }}
    >
      <summary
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
            {props.summary ? (
              <>
                <span className="sniptale-disclosure-label">{props.label}</span>
                <span className="sniptale-disclosure-value">{props.summary}</span>
              </>
            ) : (
              props.label
            )}
          </Heading>
        )}
        <ChevronDown size={level === 'section' ? 16 : 14} aria-hidden="true" />
      </summary>
      <div className={props.bodyClassName}>{props.children}</div>
    </details>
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
    if (node.closest('details:not([open])')) continue;
    return node;
  }
  return null;
}
