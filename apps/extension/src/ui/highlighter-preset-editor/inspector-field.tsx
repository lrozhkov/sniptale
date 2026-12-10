import type { ReactNode } from 'react';
import { TextWithOverflowHint } from '../compact-inspector-controls/overflow-hint';
import { InspectorParameterRow, useInspectorLayout } from '../compact-inspector-controls/layout';

export function HighlighterPresetPropertyField(props: {
  children: ReactNode;
  compactLabel?: boolean;
  label: string;
  trailing?: ReactNode;
}) {
  const inspector = useInspectorLayout();
  if (inspector) {
    if (props.trailing) {
      return (
        <div
          className="flex min-w-0 items-center gap-1.5"
          data-ui="shared.highlighter-preset-editor.property-field-row"
        >
          <InspectorParameterRow
            className="min-w-0 flex-1 !pr-0"
            label={props.label}
            overflowTitle
            dataUi="shared.highlighter-preset-editor.property-field"
          >
            {props.children}
          </InspectorParameterRow>
          <div className="shrink-0 pr-2" data-ui="shared.highlighter-preset-editor.property-action">
            {props.trailing}
          </div>
        </div>
      );
    }
    return (
      <InspectorParameterRow
        label={props.label}
        overflowTitle
        dataUi="shared.highlighter-preset-editor.property-field"
      >
        {props.children}
      </InspectorParameterRow>
    );
  }
  return (
    <div
      data-ui="shared.highlighter-preset-editor.property-field"
      data-field-label={props.label}
      className={`grid min-w-0 items-center gap-2 ${
        props.compactLabel ? 'grid-cols-[4rem_minmax(0,1fr)]' : 'grid-cols-[7.5rem_minmax(0,1fr)]'
      }`}
    >
      <TextWithOverflowHint
        className="truncate text-[11px] font-semibold text-[var(--sniptale-color-text-secondary)]"
        text={props.label}
      />
      {props.trailing ? (
        <div className="flex min-w-0 items-center gap-1.5">
          <div className="min-w-0 flex-1">{props.children}</div>
          <div className="shrink-0" data-ui="shared.highlighter-preset-editor.property-action">
            {props.trailing}
          </div>
        </div>
      ) : (
        <div className="min-w-0">{props.children}</div>
      )}
    </div>
  );
}
