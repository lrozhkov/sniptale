import { useState } from 'react';
import { translate } from '../../../../platform/i18n';
import {
  SettingsSubpageTabs,
  settingsSectionClassName,
  useSettingsNavigationLock,
} from '../../../section-surface';
import { SettingsTransferExportFlow } from './export-flow';
import { SettingsTransferImportFlow } from './import-flow';

type Flow = 'export' | 'import';

function normalizeTransferView(view?: string): Flow {
  return view === 'import' ? 'import' : 'export';
}

export function SettingsTransferSection(
  props: {
    onViewChange?: (view: string) => void;
    view?: string;
  } = {}
) {
  const [uncontrolledFlow, setUncontrolledFlow] = useState<Flow>('export');
  const { locked: commitBusy } = useSettingsNavigationLock();
  const flow = props.view !== undefined ? normalizeTransferView(props.view) : uncontrolledFlow;

  const handleFlowChange = (next: string) => {
    if (commitBusy) return;
    const nextFlow = normalizeTransferView(next);
    if (props.onViewChange) {
      props.onViewChange(nextFlow);
      return;
    }
    if (props.view === undefined) {
      setUncontrolledFlow(nextFlow);
    }
  };

  return (
    <div className={settingsSectionClassName}>
      <SettingsSubpageTabs
        activeId={flow}
        ariaLabel={translate('settings.navigation.settingsTransfer')}
        disabled={commitBusy}
        items={[
          { id: 'export', label: translate('settings.settingsTransfer.exportTab') },
          { id: 'import', label: translate('settings.settingsTransfer.importTab') },
        ]}
        onChange={handleFlowChange}
      />
      {flow === 'export' ? <SettingsTransferExportFlow /> : <SettingsTransferImportFlow />}
    </div>
  );
}
