import {
  onPaletteStartupSettled,
  preparePaletteImport,
  readPaletteImportIdentity,
} from '../../../../composition/persistence/interface-palette';
import { settingsErrorClassName } from '../../../section-surface/classes';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type {
  SettingsTransferCommitReport,
  SettingsTransferConflictDecision,
  SettingsTransferInspection,
  SettingsTransferStrategy,
  SettingsTransferTreeNode,
} from '../../../../contracts/settings-transfer';
import { SETTINGS_TRANSFER_MAX_BYTES } from '../../../../contracts/settings-transfer';
import { translate } from '../../../../platform/i18n';
import { getAppThemeSnapshot, standardPaletteScope, subscribeAppTheme } from '../../../../ui/theme';
import {
  INTERFACE_PALETTE_NODE_ID,
  fingerprintPaletteAcceptance,
  replacesImportedPalettes,
  reviewImportedPalettes,
} from '../../../../workflows/settings-transfer';
import {
  settingsCompactWorkbenchClassName,
  settingsPanelClassName,
  useSettingsNavigationLock,
} from '../../../section-surface';
import { DelayedSettingsCenteredLoadingState } from '../../../section-surface/loading-state';
import { sendSettingsTransferOperation } from './client';
import { ImportFilePicker, ImportReport, ImportReview } from './import-surface';
import {
  flattenTransferTree,
  toggleTransferTreeNodesSelection,
  toggleTransferTreeSelection,
} from './ui-helpers';

type ImportInspection = SettingsTransferInspection & {
  palettes: ReturnType<typeof reviewImportedPalettes>;
};

export function SettingsTransferImportFlow() {
  const [starting, setStarting] = useState(true);
  useEffect(() => onPaletteStartupSettled(() => setStarting(false)), []);
  const { theme } = useSyncExternalStore(subscribeAppTheme, getAppThemeSnapshot);
  const { setLocked: setNavigationLocked } = useSettingsNavigationLock();
  const inputRef = useRef<HTMLInputElement>(null);
  const pickerButtonRef = useRef<HTMLButtonElement>(null);
  const inspectionRequestRef = useRef(0);
  const [fileText, setFileText] = useState('');
  const [inspection, setInspection] = useState<ImportInspection | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [strategy, setStrategy] = useState<SettingsTransferStrategy>('safe-merge');
  const [decisions, setDecisions] = useState<Record<string, SettingsTransferConflictDecision>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [report, setReport] = useState<SettingsTransferCommitReport | null>(null);
  const [busy, setBusy] = useState(false);
  const commitBusy = useRef(false);
  const [error, setError] = useState('');
  const errorRef = useRef<HTMLParagraphElement>(null);
  const review = useMemo(() => {
    if (!inspection?.palettes?.warnings.length || !selected.size) return null;
    const choice = { strategy, selectedNodeIds: [...selected], decisions };
    if (!replacesImportedPalettes({ ...choice, conflicts: inspection.conflicts })) return null;
    return {
      ...choice,
      package: inspection.package,
      tree: inspection.tree,
      fingerprint: inspection.fingerprint,
      warnings: inspection.palettes.warnings,
    };
  }, [inspection, selected, strategy, decisions]);
  // A new review needs its own explicit choice, even after switching back to the same settings.
  const [accepted, setAccepted] = useState<typeof review>(null);
  useEffect(
    () => () => {
      inspectionRequestRef.current++;
    },
    []
  );
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [error]);
  const inspectFile = async (file: File) => {
    if (starting || commitBusy.current) return;
    const requestId = ++inspectionRequestRef.current;
    setBusy(true);
    setError('');
    setReport(null);
    setFileText('');
    setInspection(null);
    setSelected(new Set());
    setDecisions({});
    setConfirmed(false);
    setAccepted(null);
    setStrategy('safe-merge');
    try {
      if (file.size > SETTINGS_TRANSFER_MAX_BYTES) throw new Error('Settings file is too large');
      const selectionIdentity = await preparePaletteImport();
      if (requestId !== inspectionRequestRef.current) return;
      const text = await file.text();
      if (requestId !== inspectionRequestRef.current) return;
      const response = await sendSettingsTransferOperation({
        operation: 'inspect-import',
        fileText: text,
      });
      if (requestId !== inspectionRequestRef.current) return;
      const ids = flattenTransferTree(response.inspection.tree).map((node) => node.id);
      if (ids.includes(INTERFACE_PALETTE_NODE_ID)) {
        const current = await readPaletteImportIdentity();
        if (requestId !== inspectionRequestRef.current) return;
        if (!selectionIdentity || current !== selectionIdentity) {
          setError(translate('settings.settingsTransfer.paletteImportUnavailable'));
          return;
        }
      }
      const palettes = reviewImportedPalettes(response.inspection.package.domains);
      setFileText(text);
      setInspection({ ...response.inspection, palettes });
      setSelected(new Set(ids));
      setDecisions(
        Object.fromEntries(
          response.inspection.conflicts.map((conflict) => [conflict.id, conflict.defaultDecision])
        )
      );
    } catch (caught) {
      if (requestId !== inspectionRequestRef.current) return;
      setError(importInspectionErrorMessage(caught));
    } finally {
      if (requestId === inspectionRequestRef.current) setBusy(false);
    }
  };
  const commit = async () => {
    if (!inspection || busy || commitBusy.current || !selected.size) return;
    if (review && accepted !== review) return;
    if (strategy === 'exact-restore' && !confirmed) return;
    const requestId = inspectionRequestRef.current;
    commitBusy.current = true;
    setBusy(true);
    setNavigationLocked(true);
    setError('');
    try {
      const request = {
        operation: 'commit-import' as const,
        fileText,
        strategy,
        selectedNodeIds: [...selected],
        decisions: { ...decisions },
        fingerprint: inspection.fingerprint,
        destructiveConfirmed: confirmed,
      };
      const contrastAcceptance = review ? await fingerprintPaletteAcceptance(review) : undefined;
      if (requestId !== inspectionRequestRef.current) return;
      const response = await sendSettingsTransferOperation({
        ...request,
        ...(contrastAcceptance === undefined ? {} : { contrastAcceptance }),
      });
      setReport(response.report);
    } catch (caught) {
      setError(importCommitErrorMessage(caught));
    } finally {
      setBusy(false);
      setAccepted(null);
      setConfirmed(false);
      commitBusy.current = false;
      setNavigationLocked(false);
    }
  };
  const toggle = (node: SettingsTransferTreeNode, checked: boolean) => {
    setConfirmed(false);
    setSelected((current) =>
      toggleTransferTreeSelection(current, node, checked, inspection?.tree ?? [])
    );
  };
  const bulkToggle = (nodes: readonly SettingsTransferTreeNode[], checked: boolean) => {
    setConfirmed(false);
    setSelected((current) =>
      toggleTransferTreeNodesSelection(current, nodes, checked, inspection?.tree ?? [])
    );
  };
  if (report) {
    return (
      <div {...standardPaletteScope(theme)} className={settingsCompactWorkbenchClassName}>
        <ImportReport
          report={report}
          onReset={() => {
            setReport(null);
            setInspection(null);
            setFileText('');
            requestAnimationFrame(() => pickerButtonRef.current?.focus());
          }}
        />
      </div>
    );
  }
  return (
    <section className={settingsPanelClassName}>
      <ImportFilePicker
        inputRef={inputRef}
        buttonRef={pickerButtonRef}
        compact={Boolean(inspection)}
        disabled={starting || busy}
        onFile={inspectFile}
      />
      {busy && !inspection ? (
        <div className={`mt-4 ${settingsCompactWorkbenchClassName}`}>
          <DelayedSettingsCenteredLoadingState />
        </div>
      ) : null}
      {inspection ? (
        <ImportReview
          inspection={inspection}
          theme={theme}
          selected={selected}
          strategy={strategy}
          decisions={decisions}
          confirmed={confirmed}
          warnings={review?.warnings ?? []}
          contrastConfirmed={review !== null && review === accepted}
          busy={busy}
          onToggle={toggle}
          onBulkToggle={bulkToggle}
          onStrategyChange={(next) => {
            setStrategy(next);
            setDecisions(defaultConflictDecisions(inspection, next));
            setConfirmed(false);
          }}
          onDecisionChange={(id, decision) =>
            setDecisions((current) => ({ ...current, [id]: decision }))
          }
          onConfirmedChange={setConfirmed}
          onContrastConfirmedChange={(checked) => setAccepted(checked ? review : null)}
          onExcludePalettes={() => {
            const node = flattenTransferTree(inspection.tree).find(
              ({ id }) => id === INTERFACE_PALETTE_NODE_ID
            );
            if (node) toggle(node, false);
          }}
          onCommit={() => void commit()}
        />
      ) : null}
      {error ? (
        <div
          {...standardPaletteScope(theme)}
          className={`mt-3 ${settingsCompactWorkbenchClassName}`}
        >
          <p ref={errorRef} role="alert" className={settingsErrorClassName}>
            {error}
          </p>
        </div>
      ) : null}
    </section>
  );
}

function transferErrorCode(caught: unknown): string | null {
  return caught && typeof caught === 'object' && 'code' in caught && typeof caught.code === 'string'
    ? caught.code
    : null;
}

function importInspectionErrorMessage(caught: unknown): string {
  const code = transferErrorCode(caught);
  if (code === 'stale-plan') return translate('settings.settingsTransfer.paletteImportUnavailable');
  if (code === 'future-format') return translate('settings.settingsTransfer.futureFileError');
  if (code === 'unsupported-domain') {
    const domain =
      caught &&
      typeof caught === 'object' &&
      'message' in caught &&
      typeof caught.message === 'string'
        ? caught.message
        : '?';
    return translate('settings.settingsTransfer.domainFileError').replace('{domain}', domain);
  }
  if (code === 'invalid-package') return translate('settings.settingsTransfer.invalidFileError');
  return translate('settings.settingsTransfer.fileError');
}

function importCommitErrorMessage(caught: unknown): string {
  const code = transferErrorCode(caught);
  if (code === 'stale-plan') return translate('settings.settingsTransfer.staleError');
  if (code === 'rollback-failed') return translate('settings.settingsTransfer.rollbackError');
  if (code === 'quota-exceeded') return translate('settings.settingsTransfer.quotaError');
  return translate('settings.settingsTransfer.importError');
}

function defaultConflictDecisions(
  inspection: SettingsTransferInspection,
  strategy: SettingsTransferStrategy
): Record<string, SettingsTransferConflictDecision> {
  return Object.fromEntries(
    inspection.conflicts.map((conflict) => [
      conflict.id,
      strategy === 'safe-merge' && conflict.kind === 'item' ? 'import-as-copy' : 'use-imported',
    ])
  );
}
