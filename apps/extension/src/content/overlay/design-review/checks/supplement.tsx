import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

/** Optional evidence and methodology use one plain text disclosure, never another card. */
export function CheckSupplement(props: { dataUi: string; label: string; children: ReactNode }) {
  return (
    <details className="sniptale-check-supplement" data-ui={props.dataUi}>
      <summary>
        <span>{props.label}</span>
        <ChevronDown size={13} aria-hidden="true" />
      </summary>
      <div className="sniptale-check-supplement-body">{props.children}</div>
    </details>
  );
}
