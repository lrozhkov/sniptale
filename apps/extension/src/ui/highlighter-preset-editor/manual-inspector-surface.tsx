import type { ReactNode } from 'react';
import { useInspectorLayout } from '../compact-inspector-controls/layout';
import { OverflowHintScope } from '../compact-inspector-controls/overflow-hint';

export function HighlighterManualInspectorSurface(props: { children: ReactNode }) {
  const inspector = useInspectorLayout();
  return (
    <OverflowHintScope>
      <div
        className={[
          'overflow-hidden border border-solid border-[var(--sniptale-color-border-soft)]',
          inspector ? 'rounded-[4px]' : 'rounded-[12px]',
        ].join(' ')}
        data-ui="shared.highlighter-manual-inspector-surface"
      >
        {props.children}
      </div>
    </OverflowHintScope>
  );
}
