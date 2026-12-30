// @vitest-environment jsdom

import { InspectorLayout } from '../../../../ui/compact-inspector-controls/layout';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ send: vi.fn(), prepare: vi.fn(), identity: vi.fn() }));

vi.mock('../../../../composition/persistence/interface-palette', async (original) => ({
  ...(await original<typeof import('../../../../composition/persistence/interface-palette')>()),
  preparePaletteImport: mocks.prepare,
  readPaletteImportIdentity: mocks.identity,
}));

vi.mock('../../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../platform/i18n')>()),
  translate: (key: string) => key,
}));
vi.mock('../../../runtime/settings-transfer-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../runtime/settings-transfer-client')>()),
  createSettingsTransferClient: () => mocks.send,
}));

import { SettingsTransferSection } from './index';
import { SETTINGS_TRANSFER_MAX_BYTES } from '../../../../contracts/settings-transfer';
import { resolvePalette } from '../../../../contracts/settings/palette-colors';
import { buildSettingsTransferTree } from '../../../../workflows/settings-transfer';
import { SettingsNavigationLockProvider } from '../../../section-surface';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prepare.mockResolvedValue('missing:first');
  mocks.identity.mockResolvedValue('missing:first');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:settings'),
    revokeObjectURL: vi.fn(),
  });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    queueMicrotask(() => callback(0));
    return 1;
  });
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn(async () => undefined) },
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  Object.defineProperty(File.prototype, 'text', {
    configurable: true,
    value: vi.fn(async () => '{}'),
  });
  mocks.send.mockImplementation(async (message: { operation: string }) => {
    if (message.operation === 'read-export-tree') {
      return { operation: 'read-export-tree', tree: transferTree() };
    }
    if (message.operation === 'build-export-package') {
      return {
        operation: 'build-export-package',
        filename: 'settings.sniptale-settings.json',
        fileText: '{}',
      };
    }
    if (message.operation === 'inspect-import') {
      return {
        operation: 'inspect-import',
        inspection: inspectionFixture(),
      };
    }
    return { operation: 'commit-import', report: reportFixture() };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('loads the export catalog, supports selective choice, and downloads the package', async () => {
  await renderSection();
  expect(mocks.send).toHaveBeenCalledWith({ operation: 'read-export-tree' });

  await clickLabel('settings.settingsTransfer.selectivePackage');
  expect(
    container
      .querySelector('[aria-label="settings.settingsTransfer.selectivePackage"]')
      ?.getAttribute('aria-pressed')
  ).toBe('true');
  expect(container.querySelector('input[type="radio"]')).toBeNull();
  expect(container.querySelector('[role="tree"]')).not.toBeNull();
  await clickLabel('settings.settingsTransfer.clearAll');
  await clickLabel('settings.settingsTransfer.selectAll');
  await clickLabel('settings.settingsTransfer.download');
  expect(mocks.send).toHaveBeenLastCalledWith(
    expect.objectContaining({ operation: 'build-export-package', exportKind: 'selective' })
  );
  expect(URL.createObjectURL).toHaveBeenCalled();
});

it('uses 4px compact secondary button styling with neutral focus for Choose file', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  const chooseFile = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent === 'settings.settingsTransfer.chooseFile'
  );
  expect(chooseFile).toBeDefined();
  expect(chooseFile?.className).toContain('!rounded-[4px]');
  expect(chooseFile?.className).toContain('!h-8');
  expect(chooseFile?.className).toContain('focus-visible:shadow-none');
  expect(chooseFile?.className).toContain(
    'focus-visible:ring-[var(--sniptale-color-border-strong)]'
  );
});

it('previews an import, confirms exact restore, commits, and exposes the report actions', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [new File(['{}'], 'a.json')],
  });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  expect(container.textContent).toContain('settings.settingsTransfer.compatibleFile');
  expect(container.querySelector('div[class*="border-dashed"]')?.getAttribute('data-compact')).toBe(
    'true'
  );
  expect(container.querySelectorAll('.overflow-y-auto')).toHaveLength(1);
  await clickLabel('settings.settingsTransfer.clearAll');
  await clickLabel('settings.settingsTransfer.selectAll');

  expect(container.querySelector('select')).toBeNull();
  await selectProductOption(
    'settings.settingsTransfer.strategy',
    'settings.settingsTransfer.overwrite'
  );
  expect(
    document.querySelector<HTMLButtonElement>(
      '[aria-label="settings.settingsTransfer.conflictDecisionLabel"]'
    )?.textContent
  ).toContain('settings.settingsTransfer.useImported');
  await selectProductOption(
    'settings.settingsTransfer.strategy',
    'settings.settingsTransfer.exactRestore'
  );
  const confirmation = [
    ...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  ].at(-1)!;
  await act(async () => confirmation.click());
  await selectProductOption(
    'settings.settingsTransfer.conflictDecisionLabel',
    'settings.settingsTransfer.keepLocal'
  );
  await clickLabel('settings.settingsTransfer.apply');

  expect(mocks.send).toHaveBeenLastCalledWith(
    expect.objectContaining({
      operation: 'commit-import',
      strategy: 'exact-restore',
      destructiveConfirmed: true,
    })
  );
  expect(container.textContent).toContain('settings.settingsTransfer.reportTitle');
  await clickLabel('settings.settingsTransfer.copyReport');
  expect(navigator.clipboard.writeText).toHaveBeenCalled();
  await clickLabel('settings.settingsTransfer.downloadReport');
  await clickLabel('settings.settingsTransfer.done');
  expect(container.textContent).toContain('settings.settingsTransfer.importTab');
  expect(document.activeElement?.textContent?.trim()).toBe('settings.settingsTransfer.chooseFile');
});

it('hides a conflict question when its tree node is deselected and shows its name', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  await selectFile();

  expect(container.textContent).toContain('image');
  expect(container.textContent).toContain('capture.image.format');
  expect(
    document.querySelector('[aria-label="settings.settingsTransfer.conflictDecisionLabel"]')
  ).not.toBeNull();
  const treeCheckboxes = container.querySelectorAll<HTMLInputElement>(
    '[role="tree"] input[type="checkbox"]'
  );
  await act(async () => treeCheckboxes[1]?.click());

  expect(
    document.querySelector('[aria-label="settings.settingsTransfer.conflictDecisionLabel"]')
  ).toBeNull();
});

it('prepares on selection only, blocks stale palette reviews and leaves legacy imports available', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  expect(mocks.prepare).not.toHaveBeenCalled();
  const response = inspectResponse('a'.repeat(64));
  response.inspection.tree[0]!.id = 'interface.preferences.palettes';
  mocks.send.mockResolvedValueOnce(response);
  mocks.identity.mockResolvedValueOnce('missing:replacement');
  await selectFile();
  expect(mocks.prepare).toHaveBeenCalledBefore(vi.mocked(File.prototype.text));
  expect(container.textContent).toContain('settings.settingsTransfer.paletteImportUnavailable');
  expect(container.textContent).not.toContain('settings.settingsTransfer.apply');
  mocks.prepare.mockResolvedValueOnce(null);
  mocks.send.mockResolvedValueOnce(response);
  await selectFile();
  expect(container.textContent).toContain('settings.settingsTransfer.paletteImportUnavailable');
  mocks.prepare.mockResolvedValueOnce(null);
  await selectFile();
  await clickLabel('settings.settingsTransfer.apply');
  expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ operation: 'commit-import' }));
});

const paletteId = 'interface.preferences.palettes';
const acceptContrast = 'settings.settingsTransfer.paletteContrastConfirm';

function paletteResponse() {
  const inspection = inspectionFixture();
  const palettes = {
    schemaVersion: 2,
    light: {
      selected: 'nature',
      overrides: { nature: { secondary: '#737373' }, warm: { secondary: '#737373' } },
    },
    dark: { selected: 'sniptale', overrides: {} },
  };
  const domains = {
    'interface.preferences': { schemaVersion: 1, data: { palettes, theme: 'dark' } },
  };
  return {
    operation: 'inspect-import',
    inspection: {
      ...inspection,
      package: { ...inspection.package, domains },
      tree: buildSettingsTransferTree([], {}, domains),
      conflicts: [{ ...inspection.conflicts[0]!, id: paletteId, nodeId: paletteId }],
    },
  };
}

function applyButton() {
  return [...container.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'settings.settingsTransfer.apply'
  )!;
}

async function openPaletteImport() {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  mocks.send.mockResolvedValueOnce(paletteResponse());
  await selectFile();
  const choice = () =>
    container.querySelector<HTMLInputElement>(`[aria-label="${acceptContrast}"]`);
  return { apply: applyButton(), choice };
}

it('checks acceptance only for effective replacement and resets it with each review', async () => {
  const { apply, choice } = await openPaletteImport();
  expect(apply.disabled).toBe(true);
  const scope = apply.closest<HTMLElement>('[data-sniptale-portal-scope]');
  expect(scope?.getAttribute('data-theme')).toMatch(/^(light|dark)$/u);
  for (const mode of ['light', 'dark'] as const) {
    expect(scope?.style.getPropertyValue(`--sniptale-palette-${mode}-secondary`)).toBe(
      resolvePalette(mode, 'sniptale').secondary
    );
  }
  expect(scope?.textContent).toContain('settings.settingsTransfer.paletteContrastWarning');
  expect(scope?.textContent).toContain('settings.appearance.palette.nature');
  expect(scope?.textContent).toContain('settings.appearance.palette.warm');
  expect(scope?.contains(choice())).toBe(true);
  await clickLabel(acceptContrast);
  expect(apply.disabled).toBe(false);
  await selectProductOption(
    'settings.settingsTransfer.conflictDecisionLabel',
    'settings.settingsTransfer.keepLocal'
  );
  expect(choice()).toBeNull();
  expect(apply.disabled).toBe(false);
  await selectProductOption(
    'settings.settingsTransfer.conflictDecisionLabel',
    'settings.settingsTransfer.useImported'
  );
  expect(choice()?.checked).toBe(false);
  await clickLabel(acceptContrast);
  await clickLabel('settings.settingsTransfer.clearAll');
  expect(choice()).toBeNull();
  expect(apply.disabled).toBe(true);
  await clickLabel('settings.settingsTransfer.selectAll');
  expect(choice()?.checked).toBe(false);
  await clickLabel(acceptContrast);
  await selectProductOption(
    'settings.settingsTransfer.strategy',
    'settings.settingsTransfer.overwrite'
  );
  expect(choice()?.checked).toBe(false);
  await clickLabel(acceptContrast);
  mocks.send.mockResolvedValueOnce(paletteResponse());
  await selectFile();
  expect(choice()?.checked).toBe(false);
  await clickLabel('settings.settingsTransfer.excludePalettes');
  expect(choice()).toBeNull();
  expect(document.activeElement?.getAttribute('role')).toBe('group');
  await clickLabel('settings.settingsTransfer.apply');
  const request = mocks.send.mock.calls.at(-1)?.[0];
  expect(request.operation).toBe('commit-import');
  expect(request.selectedNodeIds).not.toContain(paletteId);
  expect(request).not.toHaveProperty('contrastAcceptance');
});

it('requires separate exact restore and contrast choices on each attempt', async () => {
  const { apply, choice } = await openPaletteImport();
  await selectProductOption(
    'settings.settingsTransfer.strategy',
    'settings.settingsTransfer.exactRestore'
  );
  expect(
    container.querySelector('[aria-label="settings.settingsTransfer.conflictDecisionLabel"]')
  ).toBeNull();
  await clickLabel('settings.settingsTransfer.destructiveConfirm');
  expect(apply.disabled).toBe(true);
  await clickLabel(acceptContrast);
  expect(apply.disabled).toBe(false);
  const sent = Promise.withResolvers<void>();
  mocks.send.mockImplementationOnce(async () => {
    sent.resolve();
    throw Object.assign(new Error('Settings changed'), { code: 'stale-plan' });
  });
  await act(async () => {
    apply.click();
    apply.click();
    await sent.promise;
  });
  expect(container.textContent).toContain('settings.settingsTransfer.staleError');
  expect(choice()?.checked).toBe(false);
  expect(apply.disabled).toBe(true);
  const commits = mocks.send.mock.calls.filter(
    ([message]) => message.operation === 'commit-import'
  );
  expect(commits).toHaveLength(1);
  expect(commits[0]?.[0]).toMatchObject({
    strategy: 'exact-restore',
    destructiveConfirmed: true,
    contrastAcceptance: expect.stringMatching(/^[a-f0-9]{64}$/u),
  });
  await clickLabel(acceptContrast);
  expect(apply.disabled).toBe(true);

  const updated = paletteResponse();
  updated.inspection.fingerprint = 'b'.repeat(64);
  mocks.send.mockResolvedValueOnce(updated);
  await selectFile();
  expect(choice()?.checked).toBe(false);
  await clickLabel(acceptContrast);
  const retried = Promise.withResolvers<void>();
  mocks.send.mockImplementationOnce(async () => {
    retried.resolve();
    return { operation: 'commit-import', report: { ...reportFixture(), strategy: 'safe-merge' } };
  });
  expect(applyButton().disabled).toBe(false);
  await act(async () => {
    applyButton().click();
    await retried.promise;
  });
  const retry = mocks.send.mock.calls.at(-1)?.[0];
  expect(retry).toMatchObject({
    strategy: 'safe-merge',
    destructiveConfirmed: false,
    fingerprint: updated.inspection.fingerprint,
    contrastAcceptance: expect.stringMatching(/^[a-f0-9]{64}$/u),
  });
  expect(retry.contrastAcceptance).not.toBe(commits[0]?.[0].contrastAcceptance);
  expect(container.textContent).toContain('settings.settingsTransfer.reportTitle');
});

it('drops a pending contrast confirmation if the review closes before dispatch', async () => {
  const { apply } = await openPaletteImport();
  await clickLabel(acceptContrast);
  const pending = Promise.withResolvers<ArrayBuffer>();
  const digest = vi.spyOn(crypto.subtle, 'digest').mockReturnValueOnce(pending.promise);
  await act(async () => apply.click());
  expect(digest).toHaveBeenCalledTimes(1);
  expect(apply.disabled).toBe(true);
  await act(async () => root.render(null));
  await act(async () => pending.resolve(new ArrayBuffer(32)));
  expect(mocks.send).not.toHaveBeenCalledWith(
    expect.objectContaining({ operation: 'commit-import' })
  );
});

it('drops an accepted review when the next file contains a blocked hidden edit', async () => {
  const { apply } = await openPaletteImport();
  await clickLabel(acceptContrast);
  expect(apply.disabled).toBe(false);
  const invalid = paletteResponse();
  const preferences = invalid.inspection.package.domains['interface.preferences'].data;
  preferences.palettes.light.overrides.warm.secondary = '#FFFFFF';
  mocks.send.mockResolvedValueOnce(invalid);
  await selectFile();
  expect(container.textContent).toContain('settings.settingsTransfer.invalidFileError');
  expect(container.textContent).not.toContain(acceptContrast);
  expect(container.contains(apply)).toBe(false);
  expect(mocks.send).not.toHaveBeenCalledWith(
    expect.objectContaining({ operation: 'commit-import' })
  );
});

it('recovers from a file error and surfaces stale review without committing', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  const picker = container.querySelector('div[class*="border-dashed"]')!;
  const emptyDrop = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(emptyDrop, 'dataTransfer', { value: { files: [] } });
  await act(async () => picker.dispatchEvent(emptyDrop));

  mocks.send.mockRejectedValueOnce(new Error('invalid file'));
  await selectFile();
  expect(container.textContent).toContain('settings.settingsTransfer.fileError');

  await selectFile();
  const reveal = vi.fn();
  const element = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: reveal,
  });
  try {
    mocks.send.mockRejectedValueOnce({ code: 'stale-plan' });
    await clickLabel('settings.settingsTransfer.apply');
    expect(container.textContent).toContain('settings.settingsTransfer.staleError');
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest' });
  } finally {
    if (element) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', element);
    else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  }
});

it.each([
  ['stale-plan', 'settings.settingsTransfer.paletteImportUnavailable'],
  ['future-format', 'settings.settingsTransfer.futureFileError'],
  ['invalid-package', 'settings.settingsTransfer.invalidFileError'],
  ['unsupported-domain', 'settings.settingsTransfer.domainFileError'],
])('explains a rejected %s package before any import', async (code, messageKey) => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  mocks.send.mockRejectedValueOnce({ code, message: 'capture.unknown' });
  await selectFile();
  expect(container.textContent).toContain(messageKey);
  expect(container.textContent).not.toContain('settings.settingsTransfer.compatibleFile');
  expect(mocks.send).not.toHaveBeenCalledWith(
    expect.objectContaining({ operation: 'commit-import' })
  );
});

it('does not promise restoration when import rollback cannot be verified', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  await selectFile();
  mocks.send.mockRejectedValueOnce({ code: 'rollback-failed' });
  await clickLabel('settings.settingsTransfer.apply');
  expect(container.textContent).toContain('settings.settingsTransfer.rollbackError');
});

it('surfaces a clipboard adapter failure when the import report cannot be copied', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  await selectFile();
  await clickLabel('settings.settingsTransfer.apply');
  vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new DOMException('Denied'));

  await clickLabel('settings.settingsTransfer.copyReport');
  await act(async () => Promise.resolve());

  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'settings.settingsTransfer.copyReportError'
  );
});

it('rejects an oversized file before reading or sending it', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  const readText = vi.fn<() => Promise<string>>();
  const oversizedFile = new File([], 'oversized.sniptale-settings.json');
  Object.defineProperty(oversizedFile, 'size', { value: SETTINGS_TRANSFER_MAX_BYTES + 1 });
  Object.defineProperty(oversizedFile, 'text', { value: readText });

  await selectFile(oversizedFile);

  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(readText).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalledWith(
    expect.objectContaining({ operation: 'inspect-import' })
  );
  expect(container.textContent).toContain('settings.settingsTransfer.fileError');
});

it('keeps the newest file preview when inspections resolve out of order', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  const first = deferred<ReturnType<typeof inspectResponse>>();
  const second = deferred<ReturnType<typeof inspectResponse>>();
  const inspections = [first, second];
  mocks.send.mockImplementation((message: { operation: string }) => {
    if (message.operation === 'inspect-import') return inspections.shift()!.promise;
    if (message.operation === 'commit-import') {
      return Promise.resolve({ operation: 'commit-import', report: reportFixture() });
    }
    throw new Error(`Unexpected operation: ${message.operation}`);
  });
  const fileA = new File(['A'], 'a.json');
  const fileB = new File(['B'], 'b.json');
  Object.defineProperty(fileA, 'text', { value: vi.fn(async () => 'file-a') });
  Object.defineProperty(fileB, 'text', { value: vi.fn(async () => 'file-b') });

  await selectFile(fileA);
  await act(async () => Promise.resolve());
  await selectFile(fileB);
  await act(async () => Promise.resolve());
  await act(async () => second.resolve(inspectResponse('b'.repeat(64))));
  await act(async () => first.resolve(inspectResponse('a'.repeat(64))));
  await clickLabel('settings.settingsTransfer.apply');

  expect(mocks.send).toHaveBeenLastCalledWith(
    expect.objectContaining({
      operation: 'commit-import',
      fileText: 'file-b',
      fingerprint: 'b'.repeat(64),
    })
  );
});

it('invalidates a previous preview when the next file is rejected', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  await selectFile();
  expect(container.textContent).toContain('settings.settingsTransfer.compatibleFile');
  const oversizedFile = new File([], 'oversized.sniptale-settings.json');
  Object.defineProperty(oversizedFile, 'size', { value: SETTINGS_TRANSFER_MAX_BYTES + 1 });

  await selectFile(oversizedFile);

  expect(container.textContent).toContain('settings.settingsTransfer.fileError');
  expect(container.textContent).not.toContain('settings.settingsTransfer.compatibleFile');
  expect(
    [...container.querySelectorAll('button')].some(
      (button) => button.textContent?.trim() === 'settings.settingsTransfer.apply'
    )
  ).toBe(false);
});

it('blocks file and tab changes until a pending commit publishes its report', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  await selectFile();
  const commit = deferred<{
    operation: 'commit-import';
    report: ReturnType<typeof reportFixture>;
  }>();
  mocks.send.mockImplementation((message: { operation: string }) => {
    if (message.operation === 'commit-import') return commit.promise;
    throw new Error(`Unexpected operation: ${message.operation}`);
  });

  await selectProductOption(
    'settings.settingsTransfer.strategy',
    'settings.settingsTransfer.exactRestore'
  );
  const confirmation = [
    ...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
  ].at(-1)!;
  await act(async () => confirmation.click());
  await clickLabel('settings.settingsTransfer.apply');
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const exportTab = [...container.querySelectorAll('button')].find(
    (button) => button.textContent?.trim() === 'settings.settingsTransfer.exportTab'
  )!;
  const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!;
  const strategyTrigger = container.querySelector<HTMLButtonElement>(
    'button[aria-label="settings.settingsTransfer.strategy"]'
  )!;
  const conflictTrigger = container.querySelector<HTMLButtonElement>(
    'button[aria-label="settings.settingsTransfer.conflictDecisionLabel"]'
  )!;
  const treeCheckboxes = [
    ...container.querySelectorAll<HTMLInputElement>('[role="tree"] input[type="checkbox"]'),
  ];
  expect(input.disabled).toBe(true);
  expect(exportTab.disabled).toBe(true);
  expect(searchInput.disabled).toBe(true);
  expect(strategyTrigger.disabled).toBe(true);
  expect(conflictTrigger.disabled).toBe(true);
  expect(confirmation.disabled).toBe(true);
  expect(treeCheckboxes.length).toBeGreaterThan(0);
  expect(treeCheckboxes.every((checkbox) => checkbox.disabled)).toBe(true);
  await act(async () => exportTab.click());
  expect(container.textContent).toContain('settings.settingsTransfer.importTab');

  await act(async () => commit.resolve({ operation: 'commit-import', report: reportFixture() }));
  expect(container.textContent).toContain('settings.settingsTransfer.reportTitle');
});

it('syncs transfer tabs with route view and blocks route view changes while commit is locked', async () => {
  const onViewChange = vi.fn();
  await act(async () =>
    root.render(
      <InspectorLayout>
        <SettingsNavigationLockProvider>
          <SettingsTransferSection view="import" onViewChange={onViewChange} />
        </SettingsNavigationLockProvider>
      </InspectorLayout>
    )
  );
  await act(async () => Promise.resolve());

  expect(container.querySelector('input[type="file"]')).not.toBeNull();
  expect(container.querySelector('[aria-current="page"]')?.textContent?.trim()).toBe(
    'settings.settingsTransfer.importTab'
  );

  await clickLabel('settings.settingsTransfer.exportTab');
  expect(onViewChange).toHaveBeenCalledExactlyOnceWith('export');

  onViewChange.mockClear();
  await selectFile();
  const commit = deferred<{
    operation: 'commit-import';
    report: ReturnType<typeof reportFixture>;
  }>();
  mocks.send.mockImplementation((message: { operation: string }) => {
    if (message.operation === 'commit-import') return commit.promise;
    throw new Error(`Unexpected operation: ${message.operation}`);
  });

  await clickLabel('settings.settingsTransfer.apply');
  const exportTab = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === 'settings.settingsTransfer.exportTab'
  )!;
  expect(exportTab.disabled).toBe(true);
  await act(async () => exportTab.click());
  expect(onViewChange).not.toHaveBeenCalled();

  await act(async () => commit.resolve({ operation: 'commit-import', report: reportFixture() }));
  expect(container.textContent).toContain('settings.settingsTransfer.reportTitle');
});

async function renderSection() {
  await act(async () =>
    root.render(
      <InspectorLayout>
        <SettingsNavigationLockProvider>
          <SettingsTransferSection />
        </SettingsNavigationLockProvider>
      </InspectorLayout>
    )
  );
  await act(async () => Promise.resolve());
}

async function clickLabel(label: string) {
  const element = [...container.querySelectorAll('button, label')].find(
    (candidate) => candidate.textContent?.trim() === label
  );
  if (!element) throw new Error(`Missing control: ${label}`);
  await act(async () => (element as HTMLElement).click());
}

async function selectProductOption(ariaLabel: string, optionLabel: string) {
  const trigger = document.querySelector<HTMLButtonElement>(`button[aria-label="${ariaLabel}"]`);
  if (!trigger) throw new Error(`Missing select: ${ariaLabel}`);
  await act(async () => trigger.click());
  const option = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (candidate) => candidate.textContent?.includes(optionLabel)
  );
  if (!option) throw new Error(`Missing option: ${optionLabel}`);
  await act(async () => option.click());
}

async function selectFile(file: File = new File(['{}'], 'a.json')) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [file],
  });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
}

function transferTree() {
  return [
    {
      id: 'capture',
      parentId: null,
      domainId: 'capture',
      labelKey: 'capture',
      descriptionKey: 'capture',
      kind: 'collection' as const,
      classification: 'transferable' as const,
      selectable: true,
      requiredBy: [],
      children: [
        {
          id: 'capture.image',
          parentId: 'capture',
          domainId: 'capture.image',
          labelKey: 'image',
          descriptionKey: 'image',
          kind: 'collection' as const,
          classification: 'transferable' as const,
          selectable: true,
          requiredBy: [],
          children: [
            {
              id: 'capture.image.format',
              parentId: 'capture.image',
              domainId: 'capture.image',
              labelKey: 'capture.image.format',
              descriptionKey: 'capture.image.format',
              kind: 'scalar' as const,
              classification: 'transferable' as const,
              selectable: true,
              requiredBy: [],
              children: [],
            },
          ],
        },
      ],
    },
  ];
}

function inspectionFixture() {
  return {
    fingerprint: 'a'.repeat(64),
    package: {
      format: 'sniptale-settings' as const,
      formatVersion: 1 as const,
      exportKind: 'backup' as const,
      exportedAt: '2026-08-16T12:00:00.000Z',
      source: { appVersion: '1.0.0' },
      domains: {},
    },
    tree: transferTree(),
    conflicts: [
      {
        id: 'capture.image.format',
        nodeId: 'capture.image.format',
        kind: 'scalar' as const,
        allowedDecisions: ['keep-local' as const, 'use-imported' as const],
        defaultDecision: 'use-imported' as const,
      },
    ],
    summary: {
      added: 0,
      updated: 0,
      copiedRemapped: 0,
      unchanged: 0,
      skipped: 0,
      warnings: [],
      clearedAiSecretBindings: [],
      missingAiSecretBindings: [],
    },
    exactRestoreAvailable: true,
  };
}

function inspectResponse(fingerprint: string) {
  return {
    operation: 'inspect-import' as const,
    inspection: { ...inspectionFixture(), fingerprint },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

function reportFixture() {
  return {
    ...inspectionFixture().summary,
    status: 'committed' as const,
    strategy: 'exact-restore' as const,
    appliedNodeIds: ['capture.image'],
  };
}

it('highlights a file drag, blocks duplicate drops during inspection and recovers after failure', async () => {
  await renderSection();
  await clickLabel('settings.settingsTransfer.importTab');
  const input = container.querySelector<HTMLInputElement>('input[type=file]')!;
  const zone = input.parentElement!;
  const pending = deferred<ReturnType<typeof inspectResponse>>();
  mocks.send.mockClear().mockReturnValueOnce(pending.promise);
  async function drag(type: string, relatedTarget: Node | null = null) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
      relatedTarget: { value: relatedTarget },
      dataTransfer: { value: { files: [new File(['{}'], 'settings.json')] } },
    });
    await act(async () => {
      zone.dispatchEvent(event);
    });
  }
  await drag('dragenter');
  expect(zone.dataset['dragActive']).toBe('true');
  await drag('dragleave', input);
  expect(zone.dataset['dragActive']).toBe('true');
  await drag('dragleave');
  expect(zone.dataset['dragActive']).toBeUndefined();
  await drag('dragover');
  await drag('dragover');
  expect(zone.dataset['dragActive']).toBe('true');
  await drag('drop');
  expect(input.disabled).toBe(true);
  await drag('dragenter');
  await drag('drop');
  expect(mocks.send).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(inspectResponse('preview')));
  expect(container.textContent).toContain('settings.settingsTransfer.compatibleFile');
  mocks.send.mockRejectedValueOnce({ code: 'invalid-package' });
  await drag('drop');
  expect(container.querySelector('[role=alert]')?.textContent).toContain('invalidFileError');
  expect(input.disabled).toBe(false);
  await drag('drop');
  expect(container.textContent).toContain('settings.settingsTransfer.compatibleFile');
  expect(container.querySelector('[role=alert]')).toBeNull();
});
