import type { ReactNode } from 'react';
import type { ProductActionButtonProps } from '@sniptale/ui/product-modal/actions';
import { WorkspaceInspectorActionButton } from '../../../../../ui/workspace-inspector-action';

function InspectorActions({ children }: { children: ReactNode }) {
  return <div data-ui="video-editor.inspector.actions">{children}</div>;
}

export function InspectorActionButton({
  separated = false,
  ...props
}: ProductActionButtonProps & { separated?: boolean; iconOnly?: boolean }) {
  const button = <WorkspaceInspectorActionButton {...props} />;
  return separated ? <InspectorActions>{button}</InspectorActions> : button;
}
