import { settingsErrorClassName } from '../../../../section-surface/classes';
import type React from 'react';

import { ProductModalBody } from '@sniptale/ui/product-modal';

export function AiProvidersFormModalBody(props: {
  children: React.ReactNode;
  onSubmit: (event: React.FormEvent) => void;
  submitAction?: React.ReactNode;
  submitError?: string;
}) {
  return (
    <ProductModalBody compact asForm onSubmit={props.onSubmit} className="space-y-3">
      {props.submitError ? (
        <div
          role="alert"
          className={[
            settingsErrorClassName,
            props.submitAction ? 'flex flex-wrap items-center justify-between gap-2' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <span>{props.submitError}</span>
          {props.submitAction}
        </div>
      ) : null}
      {props.children}
    </ProductModalBody>
  );
}
