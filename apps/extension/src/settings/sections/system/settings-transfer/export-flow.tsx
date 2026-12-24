import { Download } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useEffect, useId, useState } from 'react';
import { SegmentedRow } from '../../../../ui/compact-inspector-controls';
import type { SettingsTransferTreeNode } from '../../../../contracts/settings-transfer';
import { translate } from '../../../../platform/i18n';
import { SettingsGroup, settingsCompactWorkbenchClassName } from '../../../section-surface';
import { settingsErrorClassName } from '../../../section-surface/classes';
import { DelayedSettingsCenteredLoadingState } from '../../../section-surface/loading-state';
import { sendSettingsTransferOperation } from './client';
import { SettingsTransferTree } from './tree';
import {
  downloadSettingsTransferText,
  flattenTransferTree,
  toggleTransferTreeNodesSelection,
  toggleTransferTreeSelection,
} from './ui-helpers';

export function SettingsTransferExportFlow() {
  const [tree, setTree] = useState<SettingsTransferTreeNode[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [kind, setKind] = useState<'backup' | 'selective'>('backup');
  const [loadingTree, setLoadingTree] = useState(true);
  const [treeLoadFailed, setTreeLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const disabledReasonId = useId();
  const loadErrorId = useId();
  const privacyHintId = useId();
  const privacyHint = translate('settings.settingsTransfer.exportDescription');
  const loadErrorMessage = translate('settings.settingsTransfer.loadError');

  useEffect(() => {
    let disposed = false;
    void sendSettingsTransferOperation({ operation: 'read-export-tree' })
      .then(
        (response) => {
          if (disposed) return;
          setTree(response.tree);
          setSelected(new Set(flattenTransferTree(response.tree).map((node) => node.id)));
        },
        () => {
          if (!disposed) {
            setTreeLoadFailed(true);
            setError(translate('settings.settingsTransfer.loadError'));
          }
        }
      )
      .finally(() => {
        if (!disposed) setLoadingTree(false);
      });
    return () => {
      disposed = true;
    };
  }, []);

  const toggle = (node: SettingsTransferTreeNode, checked: boolean) => {
    setSelected((current) => toggleTransferTreeSelection(current, node, checked, tree));
  };
  const bulkToggle = (nodes: readonly SettingsTransferTreeNode[], checked: boolean) => {
    setSelected((current) => toggleTransferTreeNodesSelection(current, nodes, checked, tree));
  };
  const exportSettings = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await sendSettingsTransferOperation({
        operation: 'build-export-package',
        exportKind: kind,
        selectedNodeIds: [...selected],
      });
      downloadSettingsTransferText(response.filename, response.fileText);
    } catch {
      setError(translate('settings.settingsTransfer.exportError'));
    } finally {
      setBusy(false);
    }
  };

  const selectiveTreeLoadFailed = kind === 'selective' && !loadingTree && treeLoadFailed;
  const emptySelectiveSelection =
    kind === 'selective' && !loadingTree && !treeLoadFailed && selected.size === 0;
  const describedByIds = [
    privacyHintId,
    selectiveTreeLoadFailed
      ? loadErrorId
      : emptySelectiveSelection && !error
        ? disabledReasonId
        : null,
  ]
    .filter(Boolean)
    .join(' ');
  const showBottomError =
    Boolean(error) && !(selectiveTreeLoadFailed && error === loadErrorMessage);

  return (
    <div className={`${settingsCompactWorkbenchClassName} space-y-3`}>
      <SettingsGroup>
        <SegmentedRow
          columns={2}
          value={kind}
          label={translate('settings.settingsTransfer.exportKindLabel')}
          ariaLabel={translate('settings.settingsTransfer.exportKindLabel')}
          options={[
            {
              value: 'backup',
              label: translate('settings.settingsTransfer.completeBackup'),
            },
            {
              value: 'selective',
              label: translate('settings.settingsTransfer.selectivePackage'),
            },
          ]}
          onChange={setKind}
        />
        {kind === 'selective' ? (
          <div className="pt-2">
            {loadingTree ? (
              <DelayedSettingsCenteredLoadingState />
            ) : treeLoadFailed ? (
              <p id={loadErrorId} role="alert" className={`m-0 ${settingsErrorClassName}`}>
                {loadErrorMessage}
              </p>
            ) : (
              <SettingsTransferTree
                nodes={tree}
                selected={selected}
                onToggle={toggle}
                onBulkToggle={bulkToggle}
              />
            )}
          </div>
        ) : null}
      </SettingsGroup>

      <div className="space-y-2 px-2">
        {showBottomError ? (
          <p role="alert" className={`m-0 ${settingsErrorClassName}`}>
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <ProductActionButton
            compact
            tone="primary"
            className="w-fit"
            title={privacyHint}
            aria-describedby={describedByIds}
            disabled={busy || (kind === 'selective' && selected.size === 0)}
            onClick={() => void exportSettings()}
          >
            <Download size={16} aria-hidden="true" />
            {busy
              ? translate('settings.settingsTransfer.working')
              : translate('settings.settingsTransfer.download')}
          </ProductActionButton>
          <span id={privacyHintId} className="sr-only">
            {privacyHint}
          </span>
          {emptySelectiveSelection && !error ? (
            <p
              id={disabledReasonId}
              className="m-0 text-xs leading-4 tabular-nums text-[var(--sniptale-color-text-secondary)]"
            >
              {`${translate('settings.settingsTransfer.treeLabel')}: 0`}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
