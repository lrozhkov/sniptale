import { forwardRef, useContext } from 'react';
import { CommandPressScope, useCommandPress } from '../control-language/press';
import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';
import { ProductInput, ProductRange } from '../product-form-controls';
import { joinClassNames } from './helpers';
import type { NumberInputProps } from '../number-input';

export interface ProductGlassIconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
}

export interface ProductGlassChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  stacked?: boolean;
}

export interface ProductGlassMiniButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
}

export interface ProductGlassSwitchProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  on?: boolean;
}

export type ProductGlassRangeProps = InputHTMLAttributes<HTMLInputElement>;

export type ProductGlassInputProps = NumberInputProps;

export interface ProductGlassBoldButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
}

export interface ProductGlassDestructiveButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
}

export const ProductGlassIconButton = forwardRef<HTMLButtonElement, ProductGlassIconButtonProps>(
  function ProductGlassIconButton(
    { active = false, className = '', type = 'button', ...props },
    ref
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={joinClassNames(
          'sniptale-glass-icon-button',
          active && 'sniptale-glass-icon-button--active',
          className
        )}
        {...props}
      />
    );
  }
);

export const ProductGlassChip = forwardRef<HTMLButtonElement, ProductGlassChipProps>(
  function ProductGlassChip(
    { active = false, stacked = false, className = '', type = 'button', ...props },
    ref
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={joinClassNames(
          'sniptale-glass-chip',
          stacked && 'sniptale-glass-chip--stacked',
          active && 'sniptale-glass-chip--active',
          className
        )}
        {...props}
      />
    );
  }
);

export const ProductGlassMiniButton = forwardRef<HTMLButtonElement, ProductGlassMiniButtonProps>(
  function ProductGlassMiniButton(
    { active = false, className = '', type = 'button', ...props },
    ref
  ) {
    return (
      <button
        ref={ref}
        type={type}
        className={joinClassNames(
          'sniptale-glass-mini-button',
          active && 'sniptale-glass-mini-button--active',
          className
        )}
        {...props}
      />
    );
  }
);

const ScopedCommandPressButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    propertyActive?: boolean;
    wrapScopedChildren?: boolean;
  }
>(function ScopedCommandPressButton(
  { propertyActive, wrapScopedChildren = false, type = 'button', children, ...props },
  ref
) {
  const scoped = useContext(CommandPressScope);
  const press = useCommandPress({ ...props, enabled: scoped });
  return (
    <button
      ref={ref}
      type={type}
      {...props}
      {...press.props}
      data-command-press={scoped ? '' : undefined}
      data-command-property={propertyActive !== undefined && scoped ? 'true' : undefined}
      data-active={propertyActive !== undefined && scoped ? String(propertyActive) : undefined}
      data-pressing={press.pressed ? 'true' : undefined}
    >
      {wrapScopedChildren && scoped ? (
        <span className="sniptale-command-content">{children}</span>
      ) : (
        children
      )}
    </button>
  );
});

export const ProductGlassSwitch = forwardRef<HTMLButtonElement, ProductGlassSwitchProps>(
  function ProductGlassSwitch(
    { on = false, className = '', type = 'button', children, ...props },
    ref
  ) {
    return (
      <ScopedCommandPressButton
        ref={ref}
        type={type}
        className={joinClassNames(
          'sniptale-glass-switch',
          on && 'sniptale-glass-switch--on',
          className
        )}
        {...props}
      >
        {children ?? <span className="sniptale-glass-switch-thumb" />}
      </ScopedCommandPressButton>
    );
  }
);

export const ProductGlassRange = forwardRef<HTMLInputElement, ProductGlassRangeProps>(
  function ProductGlassRange({ className = '', ...props }, ref) {
    return (
      <ProductRange
        {...props}
        ref={ref}
        className={joinClassNames('sniptale-glass-range', className)}
      />
    );
  }
);

export function ProductGlassRangeMeta({
  children,
  className = '',
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={joinClassNames('sniptale-glass-range-meta', className)} {...props}>
      {children}
    </div>
  );
}

export const ProductGlassInput = forwardRef<HTMLInputElement, ProductGlassInputProps>(
  function ProductGlassInput({ className = '', ...props }, ref) {
    return (
      <ProductInput
        ref={ref}
        className={joinClassNames('sniptale-glass-input', className)}
        {...props}
        type={props.type ?? 'text'}
      />
    );
  }
);

export const ProductGlassBoldButton = forwardRef<HTMLButtonElement, ProductGlassBoldButtonProps>(
  function ProductGlassBoldButton(
    { active = false, className = '', type = 'button', children, ...props },
    ref
  ) {
    return (
      <ScopedCommandPressButton
        ref={ref}
        type={type}
        propertyActive={active}
        wrapScopedChildren
        className={joinClassNames(
          'sniptale-glass-bold-button',
          active && 'sniptale-glass-bold-button--active',
          className
        )}
        {...props}
      >
        {children}
      </ScopedCommandPressButton>
    );
  }
);

export const ProductGlassDestructiveButton = forwardRef<
  HTMLButtonElement,
  ProductGlassDestructiveButtonProps
>(function ProductGlassDestructiveButton({ className = '', type = 'button', ...props }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      className={joinClassNames('sniptale-glass-destructive', className)}
      {...props}
    />
  );
});
