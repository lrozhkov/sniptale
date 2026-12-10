import {
  ProductActionButton,
  type ProductActionButtonProps,
} from '@sniptale/ui/product-modal/actions';
import './workspace-inspector-action.css';

/** Commands that act on inspector content use one compact, wrapping button. */
export function WorkspaceInspectorActionButton({
  className,
  iconOnly = false,
  tone = 'secondary',
  ...props
}: ProductActionButtonProps & { iconOnly?: boolean }) {
  return (
    <ProductActionButton
      {...props}
      className={['sniptale-workspace-inspector-action', className].filter(Boolean).join(' ')}
      compact
      tone={tone}
      data-inspector-action="true"
      data-inspector-icon={iconOnly || undefined}
      data-inspector-tone={tone}
      data-command-layout={iconOnly ? undefined : 'multiline'}
    />
  );
}
