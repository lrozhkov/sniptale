import { getControlSecondaryButtonClassName } from '@sniptale/ui/control-language';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useId, useMemo, useState, type RefObject } from 'react';
import { writeBrowserClipboardText } from '@sniptale/platform/browser/clipboard';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import type {
  SettingsTransferCommitReport,
  SettingsTransferConflictDecision,
  SettingsTransferInspection,
  SettingsTransferStrategy,
  SettingsTransferTreeNode,
} from '../../../../contracts/settings-transfer';
import { translate } from '../../../../platform/i18n';
import { SettingsControlRow, SettingsGroup } from '../../../section-surface';
import { SettingsTransferTree } from './tree';
import { buildVisibleSettingsTransferConflicts } from './conflict-view';
import { downloadSettingsTransferText } from './ui-helpers';

const subtleSurfaceBgClassName =
  'bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-canvas)_35%,var(--sniptale-color-surface-panel)_65%)]';

const importDropzoneClassName = [
  'w-full max-w-[680px] rounded-[4px] border border-dashed p-5 text-center',
  'border-[var(--sniptale-color-border-strong)]',
  subtleSurfaceBgClassName,
].join(' ');

const conflictTableHeadClassName = [
  'border-b border-[var(--sniptale-color-border-soft)]',
  subtleSurfaceBgClassName,
].join(' ');

const conflictLabelClassName = [
  'block truncate text-[13px] font-medium leading-[18px]',
  'text-[var(--sniptale-color-text-primary)]',
].join(' ');

export function ImportFilePicker(props: {
  inputRef: RefObject<HTMLInputElement | null>;
  buttonRef: RefObject<HTMLButtonElement | null>;
  disabled: boolean;
  onFile: (file: File) => Promise<void>;
}) {
  const acceptFile = (file?: File) => {
    if (file) void props.onFile(file);
  };
  return (
    <div
      className={importDropzoneClassName}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (props.disabled) return;
        acceptFile(event.dataTransfer.files[0]);
      }}
    >
      <input
        ref={props.inputRef}
        className="sr-only"
        type="file"
        disabled={props.disabled}
        accept=".json,.sniptale-settings.json"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          acceptFile(file);
        }}
      />
      <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
        {translate('settings.settingsTransfer.dropFile')}
      </p>
      <button
        type="button"
        ref={props.buttonRef}
        className={[
          getControlSecondaryButtonClassName({ density: 'compact' }),
          'mt-3 !h-8 !min-h-8 !rounded-[4px] !px-3 text-[13px] leading-[18px]',
          'border border-solid border-[var(--sniptale-color-border-strong)]',
          'bg-[var(--sniptale-color-surface-panel)]',
          'focus-visible:shadow-none focus-visible:ring-1 focus-visible:ring-[var(--sniptale-color-border-strong)]',
        ].join(' ')}
        disabled={props.disabled}
        onClick={() => props.inputRef.current?.click()}
      >
        {translate('settings.settingsTransfer.chooseFile')}
      </button>
    </div>
  );
}

type ImportReviewProps = {
  inspection: SettingsTransferInspection;
  selected: Set<string>;
  strategy: SettingsTransferStrategy;
  decisions: Record<string, SettingsTransferConflictDecision>;
  confirmed: boolean;
  busy: boolean;
  onToggle: (node: SettingsTransferTreeNode, checked: boolean) => void;
  onBulkToggle: (nodes: readonly SettingsTransferTreeNode[], checked: boolean) => void;
  onStrategyChange: (strategy: SettingsTransferStrategy) => void;
  onDecisionChange: (id: string, decision: SettingsTransferConflictDecision) => void;
  onConfirmedChange: (confirmed: boolean) => void;
  onCommit: () => void;
};

export function ImportReview(props: ImportReviewProps) {
  const destructiveBlocked = props.strategy === 'exact-restore' && !props.confirmed;
  const emptySelection = props.selected.size === 0;
  const disabledReasonId = useId();
  const confirmId = useId();

  return (
    <div className="mt-4 w-full max-w-[680px] space-y-4">
      <SettingsGroup
        title={translate('settings.settingsTransfer.treeLabel')}
        description={translate('settings.settingsTransfer.compatibleFile')}
      >
        <div className="px-2 pt-1">
          <SettingsTransferTree
            nodes={props.inspection.tree}
            selected={props.selected}
            onToggle={props.onToggle}
            onBulkToggle={props.onBulkToggle}
          />
        </div>
      </SettingsGroup>

      <SettingsGroup>
        <ImportStrategy
          inspection={props.inspection}
          strategy={props.strategy}
          onChange={props.onStrategyChange}
        />
        <ImportConflictTable
          inspection={props.inspection}
          selected={props.selected}
          decisions={props.decisions}
          onChange={props.onDecisionChange}
        />
      </SettingsGroup>

      <div className="space-y-3 px-2">
        {props.strategy === 'exact-restore' ? (
          <label
            id={confirmId}
            className={[
              'flex items-start gap-2 rounded-[4px] border px-3 py-2 text-[13px] leading-[18px]',
              destructiveBlocked
                ? 'border-[var(--sniptale-color-border-strong)] text-[var(--sniptale-color-text-primary)]'
                : 'border-[var(--sniptale-color-border-soft)] text-[var(--sniptale-color-text-secondary)]',
            ].join(' ')}
          >
            <input
              className="sniptale-checkbox mt-0.5"
              type="checkbox"
              checked={props.confirmed}
              onChange={(event) => props.onConfirmedChange(event.currentTarget.checked)}
            />
            <span>{translate('settings.settingsTransfer.destructiveConfirm')}</span>
          </label>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <ProductActionButton
            compact
            tone="primary"
            aria-describedby={
              emptySelection ? disabledReasonId : destructiveBlocked ? confirmId : undefined
            }
            disabled={props.busy || emptySelection || destructiveBlocked}
            onClick={props.onCommit}
          >
            {props.busy
              ? translate('settings.settingsTransfer.working')
              : translate('settings.settingsTransfer.apply')}
          </ProductActionButton>
          {emptySelection ? (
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

function ImportStrategy(props: {
  inspection: SettingsTransferInspection;
  strategy: SettingsTransferStrategy;
  onChange: (strategy: SettingsTransferStrategy) => void;
}) {
  const options = [
    { value: 'safe-merge', label: translate('settings.settingsTransfer.safeMerge') },
    { value: 'overwrite-matching', label: translate('settings.settingsTransfer.overwrite') },
    {
      value: 'exact-restore',
      label: translate('settings.settingsTransfer.exactRestore'),
      disabled: !props.inspection.exactRestoreAvailable,
    },
  ] satisfies Array<{ value: SettingsTransferStrategy; label: string; disabled?: boolean }>;
  return (
    <SettingsControlRow label={translate('settings.settingsTransfer.strategy')}>
      <ProductSelect<SettingsTransferStrategy>
        aria-label={translate('settings.settingsTransfer.strategy')}
        value={props.strategy}
        options={options}
        onChange={props.onChange}
      />
    </SettingsControlRow>
  );
}

function ImportConflictTable(props: {
  inspection: SettingsTransferInspection;
  selected: ReadonlySet<string>;
  decisions: Record<string, SettingsTransferConflictDecision>;
  onChange: (id: string, decision: SettingsTransferConflictDecision) => void;
}) {
  const conflicts = buildVisibleSettingsTransferConflicts({
    conflicts: props.inspection.conflicts,
    selected: props.selected,
    tree: props.inspection.tree,
  });
  if (conflicts.length === 0) return null;
  return (
    <div className="mx-2 mt-2 overflow-x-auto rounded-[4px] border border-[var(--sniptale-color-border-soft)]">
      <table className="w-full border-collapse text-left text-xs">
        <thead className={conflictTableHeadClassName}>
          <tr>
            <th className="px-3 py-2 font-medium text-[var(--sniptale-color-text-secondary)]">
              {translate('settings.settingsTransfer.conflict')}
            </th>
            <th className="px-3 py-2 font-medium text-[var(--sniptale-color-text-secondary)]">
              {translate('settings.settingsTransfer.decision')}
            </th>
          </tr>
        </thead>
        <tbody>
          {conflicts.map(({ conflict, label }) => (
            <tr
              key={conflict.id}
              className="border-t border-[var(--sniptale-color-border-soft)] first:border-t-0"
            >
              <td className="max-w-xs px-3 py-2">
                <span className={conflictLabelClassName}>{label}</span>
                <span className="block truncate font-mono text-[11px] leading-4 text-[var(--sniptale-color-text-dim)]">
                  {conflict.nodeId}
                </span>
              </td>
              <td className="w-64 px-3 py-2">
                <ProductSelect<SettingsTransferConflictDecision>
                  controlSize="sm"
                  aria-label={translate('settings.settingsTransfer.conflictDecisionLabel').replace(
                    '{name}',
                    label
                  )}
                  value={props.decisions[conflict.id] ?? conflict.defaultDecision}
                  options={conflict.allowedDecisions.map((decision) => ({
                    value: decision,
                    label: translateConflictDecision(decision),
                  }))}
                  onChange={(decision) => props.onChange(conflict.id, decision)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function translateConflictDecision(decision: SettingsTransferConflictDecision): string {
  if (decision === 'keep-local') return translate('settings.settingsTransfer.keepLocal');
  if (decision === 'use-imported') return translate('settings.settingsTransfer.useImported');
  return translate('settings.settingsTransfer.importCopy');
}

export function ImportReport(props: { report: SettingsTransferCommitReport; onReset: () => void }) {
  const reportText = useMemo(() => `${JSON.stringify(props.report, null, 2)}\n`, [props.report]);
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'error'>('idle');
  const copyReport = async () => {
    setCopyState('copying');
    try {
      await writeBrowserClipboardText(reportText);
      setCopyState('idle');
    } catch {
      setCopyState('error');
    }
  };
  return (
    <div className="w-full max-w-[560px]">
      <SettingsGroup title={translate('settings.settingsTransfer.reportTitle')}>
        <dl className="m-0 divide-y divide-[var(--sniptale-color-border-subtle)] px-2 text-[13px] leading-[18px]">
          <div className="flex min-h-7 items-center justify-between gap-3 py-1">
            <dt className="text-[var(--sniptale-color-text-secondary)]">
              {translate('settings.settingsTransfer.added')}
            </dt>
            <dd className="m-0 tabular-nums text-[var(--sniptale-color-text-primary)]">
              {props.report.added}
            </dd>
          </div>
          <div className="flex min-h-7 items-center justify-between gap-3 py-1">
            <dt className="text-[var(--sniptale-color-text-secondary)]">
              {translate('settings.settingsTransfer.updated')}
            </dt>
            <dd className="m-0 tabular-nums text-[var(--sniptale-color-text-primary)]">
              {props.report.updated}
            </dd>
          </div>
          <div className="flex min-h-7 items-center justify-between gap-3 py-1">
            <dt className="text-[var(--sniptale-color-text-secondary)]">
              {translate('settings.settingsTransfer.copied')}
            </dt>
            <dd className="m-0 tabular-nums text-[var(--sniptale-color-text-primary)]">
              {props.report.copiedRemapped}
            </dd>
          </div>
          <div className="flex min-h-7 items-center justify-between gap-3 py-1">
            <dt className="text-[var(--sniptale-color-text-secondary)]">
              {translate('settings.settingsTransfer.skipped')}
            </dt>
            <dd className="m-0 tabular-nums text-[var(--sniptale-color-text-primary)]">
              {props.report.skipped}
            </dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-2 px-2 pt-3">
          <ProductActionButton
            compact
            tone="secondary"
            disabled={copyState === 'copying'}
            onClick={() => void copyReport()}
          >
            {copyState === 'copying'
              ? translate('settings.settingsTransfer.working')
              : translate('settings.settingsTransfer.copyReport')}
          </ProductActionButton>
          <ProductActionButton
            compact
            tone="secondary"
            onClick={() =>
              downloadSettingsTransferText('sniptale-settings-import-report.json', reportText)
            }
          >
            {translate('settings.settingsTransfer.downloadReport')}
          </ProductActionButton>
          <ProductActionButton compact tone="primary" onClick={props.onReset}>
            {translate('settings.settingsTransfer.done')}
          </ProductActionButton>
        </div>
        {copyState === 'error' ? (
          <p
            className="mt-2 px-2 text-xs leading-4 text-[var(--sniptale-color-danger)]"
            role="alert"
          >
            {translate('settings.settingsTransfer.copyReportError')}
          </p>
        ) : null}
      </SettingsGroup>
    </div>
  );
}
