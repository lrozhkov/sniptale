import { useRef, useState, type ReactNode } from 'react';
import { InspectorDisclosureView } from '../compact-inspector-controls/disclosure';
import { useSpoilerRevealOnOpen } from './spoiler-scroll';

interface CompactInlineSpoilerProps {
  children: ReactNode;
  className?: string;
  dataUi?: string;
  defaultOpen?: boolean;
  label: string;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
  /** Renders a subtle 1px hairline separator above the spoiler row. */
  separated?: boolean;
  summary?: string;
}

/** Single-row inline-summary spoiler for secondary Tier-2 annotation parameters. */
export function CompactInlineSpoiler(props: CompactInlineSpoilerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(props.defaultOpen ?? false);
  const isControlled = props.open !== undefined;
  const open = props.open ?? uncontrolledOpen;
  useSpoilerRevealOnOpen({ animated: true, containerRef, open });
  const handleOpenChange = (nextOpen: boolean) => {
    if (!isControlled) setUncontrolledOpen(nextOpen);
    props.onOpenChange?.(nextOpen);
  };

  return (
    <div
      ref={containerRef}
      className={[
        'sniptale-compact-spoiler min-w-0',
        props.separated
          ? 'mt-1.5 border-t border-solid border-[var(--sniptale-color-border-soft)] pt-1.5'
          : '',
        props.className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <InspectorDisclosureView
        animated
        bodyClassName="sniptale-compact-spoiler-body mt-1.5 flex flex-col gap-1.5"
        collapsedChevron="down"
        dataUi={props.dataUi ?? 'shared.highlighter-preset-editor.compact-spoiler'}
        label={props.label}
        onOpenChange={handleOpenChange}
        open={open}
        {...(props.summary !== undefined ? { summary: props.summary } : {})}
        summaryLayout="inline"
        variant="structural"
      >
        {props.children}
      </InspectorDisclosureView>
    </div>
  );
}
