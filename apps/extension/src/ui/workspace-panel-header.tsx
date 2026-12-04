import type { ComponentPropsWithRef, ReactNode } from 'react';
import { List, PanelLeft } from 'lucide-react';
import { ContentToolbarButton, type ContentToolbarButtonProps } from '@sniptale/ui/content-toolbar';
import './workspace-panel-header.css';

/** Both side panels share the content height and keep their divider outside it. */
export function WorkspacePanelHeader(props: {
  children: ReactNode;
  actions: ReactNode;
  className?: string;
  hidden?: boolean;
}) {
  return (
    <header
      className={['sniptale-workspace-panel-header', props.className].filter(Boolean).join(' ')}
      hidden={props.hidden}
    >
      <div className="sniptale-workspace-panel-header-row">
        <div className="sniptale-workspace-panel-header-title">{props.children}</div>
        <div
          className="sniptale-workspace-panel-header-actions"
          data-ui="shared.workspace-panel.actions"
        >
          {props.actions}
        </div>
      </div>
    </header>
  );
}

export function WorkspacePanelButton(props: ComponentPropsWithRef<typeof ContentToolbarButton>) {
  return <ContentToolbarButton type="button" tone="utility" {...props} size="compact" />;
}

export function WorkspaceInspectorPresentationButton({
  all,
  label,
  ...props
}: Pick<ContentToolbarButtonProps, 'dataUi' | 'onClick'> & { all: boolean; label: string }) {
  const Icon = all ? List : PanelLeft;
  return (
    <WorkspacePanelButton title={label} aria-label={label} aria-pressed={all} {...props}>
      <Icon size={14} aria-hidden="true" />
    </WorkspacePanelButton>
  );
}
