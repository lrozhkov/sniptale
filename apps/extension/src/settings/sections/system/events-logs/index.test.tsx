// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMaintenanceLogEntry } from '../../../../composition/persistence/library-lifecycle/maintenance-log-model';
import { translate } from '../../../../platform/i18n';
const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  exportZip: vi.fn(),
  subscribe: vi.fn(),
  download: vi.fn(),
  unsubscribe: vi.fn(),
}));
vi.mock('../../../../composition/persistence/diagnostics/event-history', () => ({
  createEventHistory: () => ({ exportZip: mocks.exportZip }),
}));
vi.mock('../../../../composition/persistence/diagnostics/runtime-log', () => ({
  createRuntimeLog: () => ({ read: async () => [], subscribe: () => () => undefined }),
}));
vi.mock('../../../../composition/persistence/library-lifecycle/maintenance-log', () => ({
  createMaintenanceLog: () => ({ read: mocks.read, subscribe: mocks.subscribe }),
}));

import { EventsLogsSection } from './index';
import {
  SettingsSectionHeader,
  SettingsSectionHeaderActionsProvider,
} from '../../../section-surface';
let container: HTMLDivElement;
let root: Root;
let changed: () => void;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => 'blob:log');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => mocks.download());
  mocks.read.mockResolvedValue([
    createMaintenanceLogEntry(
      { operation: 'trash', code: 'expired', counts: { deleted: 2 } },
      1000
    ),
    createMaintenanceLogEntry(
      { operation: 'physical-delete', code: 'invalid', counts: { retained: 3 } },
      2000
    ),
  ]);
  mocks.subscribe.mockImplementation((listener) => {
    changed = listener;
    return mocks.unsubscribe;
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
function button(label: string) {
  return Array.from(container.querySelectorAll('button')).find(
    (node) => node.textContent === label
  )!;
}
async function open() {
  await act(async () => {
    root.render(
      <SettingsSectionHeaderActionsProvider>
        <SettingsSectionHeader kicker={translate('settings.eventsLogs.title')} description="" />
        <EventsLogsSection />
      </SettingsSectionHeaderActionsProvider>
    );
  });
}
it('loads on mount, filters messages and exports JSONL; unsubscribes on unmount', async () => {
  await open();
  expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
  const input = container.querySelector('input')!;
  expect(document.activeElement).not.toBe(input);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      'invalid'
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  act(() => button(translate('settings.eventsLogs.export')).click());
  expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
  expect(mocks.download).toHaveBeenCalledOnce();
  act(() => root.render(null));
  expect(mocks.unsubscribe).toHaveBeenCalledOnce();
});
it('shows the physical deletion summary in the Details column', async () => {
  mocks.read.mockResolvedValue([
    createMaintenanceLogEntry(
      {
        operation: 'physical-delete',
        code: 'replay-blocked',
        counts: { intents: 64, candidates: 128 },
        lockWaitMs: 1,
        lockHoldMs: 84,
        idbMs: 35,
        opfsMs: 42,
        invalidReason: 'idb-unknown-references',
        invalidStore: 'media_library',
      },
      1000
    ),
  ]);
  await open();
  const details = container.querySelector('tbody tr td:last-child')?.textContent;
  const unit = translate('settings.eventsLogs.durationUnit');
  for (const value of [
    '64',
    `1 ${unit}`,
    `84 ${unit}`,
    `35 ${unit}`,
    `42 ${unit}`,
    'idb-unknown-references',
    'media_library',
  ])
    expect(details).toContain(value);
});

it('shows storage failure and recovers on refresh without polling', async () => {
  mocks.read.mockRejectedValueOnce(new Error('storage unavailable'));
  await open();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    translate('settings.eventsLogs.unavailable')
  );
  await act(async () => button(translate('settings.eventsLogs.refresh')).click());
  expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
  mocks.read.mockResolvedValue([]);
  await act(async () => changed());
  expect(container.textContent).toContain(translate('settings.eventsLogs.empty'));
  expect(button(translate('settings.eventsLogs.export')).disabled).toBe(true);
});

async function choose(label: string, value: string) {
  await act(async () =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click()
  );
  const option = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
    (node) => node.textContent === value
  )!;
  await act(async () => option.click());
}
it('combines status, operation and period filters and surfaces export failure', async () => {
  mocks.read.mockResolvedValue([
    createMaintenanceLogEntry({ operation: 'trash', code: 'expired' }, Date.now()),
    createMaintenanceLogEntry({ operation: 'physical-delete', code: 'invalid' }, 1000),
  ]);
  await open();
  await choose(
    translate('settings.eventsLogs.status'),
    translate('settings.eventsLogs.statuses.completed')
  );
  expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  mocks.download.mockImplementationOnce(() => {
    throw new Error('download unavailable');
  });
  act(() => button(translate('settings.eventsLogs.export')).click());
  expect(container.textContent).toContain(translate('settings.eventsLogs.exportFailed'));
  await choose(
    translate('settings.eventsLogs.operation'),
    translate('settings.eventsLogs.operations.physical-delete')
  );
  expect(container.querySelectorAll('tbody tr')).toHaveLength(0);
  await choose(translate('settings.eventsLogs.operation'), translate('settings.eventsLogs.all'));
  await choose(translate('settings.eventsLogs.status'), translate('settings.eventsLogs.all'));
  await choose(translate('settings.eventsLogs.period'), translate('settings.eventsLogs.day'));
  expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
  await choose(translate('settings.eventsLogs.period'), translate('settings.eventsLogs.week'));
  expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
});

it('exports full history independently of recent filters and prevents duplicate ZIP requests', async () => {
  let finish!: (blob: Blob) => void;
  mocks.exportZip.mockImplementation(
    () =>
      new Promise<Blob>((resolve) => {
        finish = resolve;
      })
  );
  await open();
  act(() => button(translate('settings.eventsLogs.exportZip')).click());
  expect(button(translate('settings.eventsLogs.exporting')).disabled).toBe(true);
  act(() => button(translate('settings.eventsLogs.exporting')).click());
  expect(mocks.exportZip).toHaveBeenCalledOnce();
  await act(async () => finish(new Blob(['zip'])));
  expect(mocks.download).toHaveBeenCalledOnce();
  mocks.exportZip.mockRejectedValueOnce(new Error('unavailable'));
  await act(async () => button(translate('settings.eventsLogs.exportZip')).click());
  expect(container.textContent).toContain(translate('settings.eventsLogs.exportFailed'));
});

it('shows reversible draft moves separately from permanent deletion counts', async () => {
  mocks.read.mockResolvedValue([
    createMaintenanceLogEntry(
      { operation: 'drafts', code: 'moved-to-trash', counts: { moved: 2, retained: 1 } },
      1000
    ),
  ]);
  await open();
  expect(container.querySelector('tbody')?.textContent).toContain(
    `${translate('settings.eventsLogs.counts.moved')}: 2`
  );
  expect(container.querySelector('tbody')?.textContent).toContain(
    `${translate('settings.eventsLogs.counts.retained')}: 1`
  );
  expect(container.querySelector('tbody')?.textContent).not.toContain(
    translate('settings.eventsLogs.counts.deleted')
  );
});

it('separates refresh next to filters from the grouped download actions', async () => {
  await open();
  const exportsGroup = container.querySelector('[data-ui="settings.events-log.actions"]');
  const filtersGroup = container.querySelector('[data-ui="settings.events-log.filters"]');
  const exportButtons = Array.from(exportsGroup?.querySelectorAll('button') ?? []).map(
    (node) => node.textContent
  );
  expect(exportButtons).toEqual([
    translate('settings.eventsLogs.export'),
    translate('settings.eventsLogs.exportZip'),
  ]);
  const exportRecentButton = exportsGroup?.querySelector<HTMLButtonElement>(
    '[data-ui="settings.events-log.export-recent"]'
  );
  const exportHistoryButton = exportsGroup?.querySelector<HTMLButtonElement>(
    '[data-ui="settings.events-log.export-history"]'
  );
  expect(container.textContent).not.toContain(translate('settings.eventsLogs.retention'));
  expect(exportRecentButton?.textContent).toBe(translate('settings.eventsLogs.export'));
  expect(exportRecentButton?.title).toBe(translate('settings.eventsLogs.exportHint'));
  expect(exportHistoryButton?.textContent).toBe(translate('settings.eventsLogs.exportZip'));
  expect(exportHistoryButton?.title).toBe(translate('settings.eventsLogs.exportZipHint'));
  expect(exportRecentButton?.title).not.toBe(exportHistoryButton?.title);
  const refreshButton = filtersGroup?.querySelector<HTMLButtonElement>(
    '[data-ui="settings.events-log.refresh"]'
  );
  expect(refreshButton?.textContent).toBe(translate('settings.eventsLogs.refresh'));
  expect(exportsGroup?.contains(refreshButton!)).toBe(false);
});

it('reads journal notifications and downloads server history without local storage', async () => {
  const journal = vi.fn().mockResolvedValue([[], []]);
  const journalFile = vi.fn().mockResolvedValue({ id: 'ticket' });
  vi.stubGlobal('sniptaleConnectedGallery', { journal, journalFile });
  await open();
  expect(journal).toHaveBeenCalledOnce();
  await act(async () => {
    window.dispatchEvent(new Event('sniptale-journal-changed'));
  });
  expect(journal).toHaveBeenCalledTimes(2);
  expect(mocks.read).not.toHaveBeenCalled();
  await act(async () => button(translate('settings.eventsLogs.exportZip')).click());
  expect(journalFile).toHaveBeenCalledOnce();
  expect(mocks.download).toHaveBeenCalledOnce();
  expect(mocks.exportZip).not.toHaveBeenCalled();
});
