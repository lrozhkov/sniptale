import type { NativeAppRuntimeStatus } from '../../../../../contracts/native-app/runtime';
import {
  settingsCompactWorkbenchClassName,
  settingsPanelClassName,
} from '../../../../section-surface';
import type { NativeRuntimeOperation } from '../types';
import { NativeStatusPanel } from './status-panel';

export function NativeConnectionView(props: {
  onAction: (operation: NativeRuntimeOperation) => void;
  status: NativeAppRuntimeStatus | null;
}) {
  return (
    <div className={[settingsCompactWorkbenchClassName, settingsPanelClassName].join(' ')}>
      <NativeStatusPanel status={props.status} onAction={props.onAction} />
    </div>
  );
}
