import type { NativeAppRuntimeStatus } from '../../../../../contracts/native-app/runtime';
import { settingsCompactWorkbenchClassName } from '../../../../section-surface';
import type { NativeRuntimeOperation } from '../types';
import { NativeStatusPanel } from './status-panel';

export function NativeConnectionView(props: {
  busy?: boolean;
  onAction: (operation: NativeRuntimeOperation) => void;
  status: NativeAppRuntimeStatus | null;
}) {
  return (
    <div className={settingsCompactWorkbenchClassName}>
      <NativeStatusPanel
        busy={props.busy ?? false}
        status={props.status}
        onAction={props.onAction}
      />
    </div>
  );
}
