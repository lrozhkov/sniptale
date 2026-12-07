import type { ReactNode } from 'react';
import { useInspectorLayout } from '../compact-inspector-controls/layout';
import { TextWithOverflowHint } from '../compact-inspector-controls/overflow-hint';

interface CompactMetricPairItem {
  control: ReactNode;
  dataUi?: string;
  label: string;
  labelId?: string;
}

interface CompactMetricPairProps {
  ariaLabel?: string;
  className?: string;
  dataUi?: string;
  first: CompactMetricPairItem;
  second: CompactMetricPairItem;
}

function CompactMetricCell(props: { item: CompactMetricPairItem; slot: 'first' | 'second' }) {
  const { item, slot } = props;
  return (
    <div
      className="flex min-w-0 min-h-[var(--sniptale-parameter-control-height,32px)] items-center gap-2"
      data-metric-slot={slot}
      data-ui={item.dataUi ?? `shared.highlighter-preset-editor.compact-metric-${slot}`}
    >
      <TextWithOverflowHint
        className={[
          'sniptale-interface-label min-w-0 truncate cursor-default',
          'text-[13px] leading-[18px] font-normal',
          'text-[var(--sniptale-color-text-secondary)]',
        ].join(' ')}
        id={item.labelId}
        text={item.label}
      />
      <div className="min-w-0 flex-1">{item.control}</div>
    </div>
  );
}

/** Two-column compact numeric/control row matching InspectorParameterRow label typography. */
export function CompactMetricPair(props: CompactMetricPairProps) {
  const inspector = useInspectorLayout();
  return (
    <div
      aria-label={props.ariaLabel}
      className={[
        'sniptale-compact-metric-pair grid min-w-0 grid-cols-2 items-center gap-2',
        inspector ? 'px-2' : '',
        props.className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-ui={props.dataUi ?? 'shared.highlighter-preset-editor.compact-metric-pair'}
      role={props.ariaLabel ? 'group' : undefined}
    >
      <CompactMetricCell item={props.first} slot="first" />
      <CompactMetricCell item={props.second} slot="second" />
    </div>
  );
}
