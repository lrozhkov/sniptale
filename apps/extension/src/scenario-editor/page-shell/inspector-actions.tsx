import type { ProductActionButtonProps } from '@sniptale/ui/product-modal/actions';
import { WorkspaceInspectorActionButton } from '../../ui/workspace-inspector-action';

/**
 * One visual language for scenario inspector inline actions: neutral commands, explicit
 * navigation rows and separated destructive actions.
 */
export function ScenarioInspectorActionButton({
  tone,
  layout = 'row',
  className,
  ...props
}: Omit<ProductActionButtonProps, 'tone'> & {
  tone?: 'danger';
  layout?: 'row' | 'icon';
}) {
  return (
    <WorkspaceInspectorActionButton
      data-ui="scenario-editor.inspector-action"
      aria-label={props['aria-label'] ?? props.title}
      tone={tone ?? 'secondary'}
      iconOnly={layout === 'icon'}
      className={cx(
        'scenario-inspector-action',
        tone === 'danger' && 'scenario-inspector-action-danger',
        className
      )}
      {...props}
    />
  );
}
function cx(...classNames: Array<string | false | null | undefined>): string {
  return classNames.filter(Boolean).join(' ');
}
