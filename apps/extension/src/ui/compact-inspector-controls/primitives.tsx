import React from 'react';

import {
  ProductInput,
  ProductRange,
  ProductTextarea,
  type ProductInputProps,
  type ProductRangeProps,
  type ProductTextareaProps,
} from '@sniptale/ui/product-form-controls';
import {
  COMPACT_INSPECTOR_INTERACTIVE_CONTROL_CLASS_NAME,
  resolveCompactInspectorInteractiveControlStyle,
} from './interactive-control-style';
import { cx } from './shared';
export type { ProductTextareaProps as CompactTextareaProps } from '@sniptale/ui/product-form-controls';
export { CompactSelect } from './select';
export type { CompactSelectOption, CompactSelectProps } from './select';

export const CompactInput = React.forwardRef<HTMLInputElement, ProductInputProps>(
  function CompactInput({ className, ...props }, ref) {
    return (
      <ProductInput ref={ref} {...props} className={cx('sniptale-input-compact', className)} />
    );
  }
);

export const CompactTextarea = React.forwardRef<HTMLTextAreaElement, ProductTextareaProps>(
  function CompactTextarea({ className, ...props }, ref) {
    return (
      <ProductTextarea
        ref={ref}
        {...props}
        data-ui="shared.ui.compact-textarea"
        className={cx(
          'sniptale-compact-text-scroll',
          'w-full min-w-0 max-w-full resize-y',
          className
        )}
      />
    );
  }
);

export const CompactRange = React.forwardRef<HTMLInputElement, ProductRangeProps>(
  function CompactRange({ className, style, ...props }, ref) {
    return (
      <ProductRange
        ref={ref}
        {...props}
        className={cx(
          'w-full min-w-0 max-w-full',
          COMPACT_INSPECTOR_INTERACTIVE_CONTROL_CLASS_NAME,
          className
        )}
        style={resolveCompactInspectorInteractiveControlStyle(style)}
      />
    );
  }
);
