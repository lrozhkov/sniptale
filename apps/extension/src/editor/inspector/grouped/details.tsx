import { useInspectorDisclosure } from '../../../composition/inspector-disclosures/state';
import { InspectorDisclosureView } from '../../../ui/compact-inspector-controls/disclosure';
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/**
 * Native disclosure keeps editing controls mounted while its contents are collapsed.
 * Passing `open`/`onToggle` binds the group to editor inspector state instead of the
 * persisted disclosure preference.
 */
export function EditorInspectorDetails(props: {
  label: string;
  preferenceId: string;
  children: ReactNode;
  icon?: LucideIcon;
  initiallyOpen?: boolean;
  level?: 'section' | 'group';
  meta?: ReactNode;
  open?: boolean;
  onToggle?: (open: boolean) => void;
}) {
  const [storedOpen, setStoredOpen] = useInspectorDisclosure(
    props.preferenceId,
    props.initiallyOpen ?? false
  );
  const controlled = props.open !== undefined;
  const open = props.open ?? storedOpen;
  return (
    <InspectorDisclosureView
      dataUi="editor.inspector.disclosure"
      label={props.label}
      {...(props.icon ? { icon: props.icon } : {})}
      {...(props.level ? { level: props.level } : {})}
      {...(props.meta != null ? { summary: props.meta, summaryLayout: 'inline' as const } : {})}
      open={open}
      onOpenChange={(nextOpen) => {
        if (controlled) {
          props.onToggle?.(nextOpen);
        } else {
          setStoredOpen(nextOpen);
        }
      }}
      bodyClassName="sniptale-parameter-stack"
    >
      {props.children}
    </InspectorDisclosureView>
  );
}
