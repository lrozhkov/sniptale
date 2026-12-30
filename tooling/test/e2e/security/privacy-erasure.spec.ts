import { test, expect } from '../support/extension-fixture';
import type { Page } from '@playwright/test';
import { AI_PROVIDER_SECRETS_KEY } from '../../../../apps/extension/src/composition/persistence/ai-settings/constants';
import { SECRET_PROTECTION_WRITER_LOCK } from '../../../../apps/extension/src/composition/persistence/secret-protection/constants';
import { DB_NAME } from '../../../../apps/extension/src/composition/persistence/infrastructure/indexed-db/core.stores';
import { createQuickEditAdvancedState } from '../../../../apps/extension/src/features/video/review/advanced/defaults';
import {
  workspaceStorageHead,
  workspaceStorageRows,
} from '../../../../apps/extension/src/composition/persistence/review-workspaces/storage-format';
import type { VideoWorkspace } from '../../../../apps/extension/src/composition/persistence/review-workspaces/contracts';
import { createGuideProject } from '../../../../apps/extension/src/features/scenario/project/public';
import { createScenarioProjectEntry } from '../../../../apps/extension/src/composition/persistence/scenario/projects/entry';
import {
  scenarioStorageHead,
  scenarioStorageRows,
} from '../../../../apps/extension/src/composition/persistence/scenario/storage-format';
import {
  collectRetentionText,
  controlCheckpoint,
  openSecurityControl,
  restartExtensionServiceWorker,
} from '../support/security-helpers';
import {
  EMPTY_EXPORT_OPTIONS,
  grantAllSitesAccessFromSettings,
  openRealExtensionPage,
  POPUP_PATH,
  sendRuntimeMessage,
  SETTINGS_PATH,
} from './support';

const ERASURE_MODES = [
  {
    label: 'preserve-preferences',
    preservePreferences: true,
    providerId: '369401e1-2e9b-4a5d-9d9b-c33057d2921f',
  },
  {
    label: 'factory-reset',
    preservePreferences: false,
    providerId: 'f16ec583-7da9-4f55-91cb-221d612bf450',
  },
] as const;

async function seedRetainedEditorHistory(page: Page, canary: string) {
  const first = createScenarioProjectEntry({
    existing: undefined,
    project: createGuideProject(canary, `scenario-${canary}`, 1),
    updatedAt: 1,
  });
  const scenario = createScenarioProjectEntry({
    existing: first,
    project: first.project,
    updatedAt: 2,
  });
  const workspace: VideoWorkspace = {
    aggregateId: `erasure-${canary}`,
    formatVersion: 1,
    sourceAssetId: 'erasure-bytes',
    source: { duration: 12, width: 640, height: 360, mimeType: 'video/webm', size: 15 },
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    cursor: 1,
    advanced: createQuickEditAdvancedState(),
    history: [
      {
        id: 'retained',
        at: 1,
        target: 'annotation',
        before: null,
        after: { id: 'text', text: canary, anchor: { kind: 'point', time: 2 } },
      },
    ],
  };
  await page.evaluate(
    ({ databaseName, head, rows, orphan, scenarioHead, scenarioRows, scenarioOrphan }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(databaseName);
        request.onupgradeneeded = () => {
          request.transaction?.abort();
          reject(new Error('Product database was not admitted'));
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(
            [
              'video_workspaces',
              'video_workspace_history',
              'scenario_projects',
              'scenario_project_history',
              'scenario_project_units',
            ],
            'readwrite'
          );
          tx.objectStore('video_workspaces').put(head);
          for (const row of rows) tx.objectStore('video_workspace_history').put(row);
          tx.objectStore('video_workspace_history').put(orphan);
          tx.objectStore('scenario_projects').put(scenarioHead);
          for (const row of scenarioRows) tx.objectStore('scenario_project_history').put(row);
          tx.objectStore('scenario_project_history').put(scenarioOrphan);
          tx.objectStore('scenario_project_units').put({
            projectId: scenarioOrphan.projectId,
            unitId: 'guide:erasure-orphan',
            revision: 1,
            value: { retainedEvidence: scenarioOrphan.project.retainedEvidence },
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    {
      databaseName: DB_NAME,
      scenarioHead: scenarioStorageHead(scenario),
      scenarioRows: scenarioStorageRows(scenario),
      scenarioOrphan: {
        projectId: `scenario-orphan-${canary}`,
        revision: 1,
        savedAt: 1,
        project: { retainedEvidence: canary },
      },
      head: workspaceStorageHead(workspace, ['indexed:v1']),
      rows: workspaceStorageRows(workspace),
      orphan: {
        aggregateId: `orphan-${canary}`,
        ordinal: 0,
        advanced: { retainedEvidence: canary },
      },
    }
  );
}

async function expectProviderAbsent(page: Page, providerId: string) {
  const snapshot = await page.evaluate(async (id) => {
    const reply: unknown = await chrome.runtime.sendMessage({
      __sniptaleRuntimeFreshness: { issuedAtEpochMs: Date.now(), nonce: crypto.randomUUID() },
      type: 'AI_SETTINGS_QUERY',
      operation: 'read-settings-page-runtime-data',
    });
    if (
      !reply ||
      typeof reply !== 'object' ||
      !('success' in reply) ||
      !reply.success ||
      !('settingsRuntimeData' in reply) ||
      !reply.settingsRuntimeData
    )
      return null;
    return { present: JSON.stringify(reply).includes(id) };
  }, providerId);
  expect(snapshot).toEqual({ present: false });
}

// The admitted writer owns the secret lease and holds or awaits atomic publication.
// Erasure reserves first, then its sync cleanup needs a database read behind that write.
async function waitForProviderWrite(page: Page, erasureQueued: boolean) {
  await expect
    .poll(() =>
      page.evaluate((secretLock) => {
        const storageLock = 'sniptale:persistence:privacy-erasure';
        return navigator.locks.query().then(({ held = [], pending = [] }) => {
          const writer = held.find((lock) => lock.name === secretLock && lock.mode === 'shared');
          if (!writer?.clientId) return null;
          const sameWorker = (lock: LockInfo) =>
            lock.name === storageLock && lock.clientId === writer.clientId;
          if (![...held, ...pending].some((lock) => sameWorker(lock) && lock.mode === 'exclusive'))
            return null;
          return pending.some((lock) => sameWorker(lock) && lock.mode === 'shared');
        });
      }, SECRET_PROTECTION_WRITER_LOCK)
    )
    .toBe(erasureQueued);
}

function observeProviderSecret(writer: Page, providerId: string) {
  return writer.evaluateHandle(
    ({ key, id }) => {
      const events: string[] = [];
      const hasProvider = (map: unknown) =>
        typeof map === 'object' && map !== null && Object.hasOwn(map, id);
      chrome.storage.local.onChanged.addListener((changes) => {
        const change = changes[key];
        if (!change) return;
        const before = hasProvider(change.oldValue);
        const after = hasProvider(change.newValue);
        if (before !== after) events.push(after ? 'written' : 'removed');
      });
      return events;
    },
    { key: AI_PROVIDER_SECRETS_KEY, id: providerId }
  );
}

for (const mode of ERASURE_MODES) {
  test(`privacy erasure (${mode.label}) waits for a write and prevents late recreation`, async ({
    context,
    extensionId,
  }) => {
    const control = await openSecurityControl(context, extensionId);
    const writer = await openRealExtensionPage(context, extensionId, SETTINGS_PATH);
    const eraser = await openRealExtensionPage(context, extensionId, SETTINGS_PATH);
    const gallery = await openRealExtensionPage(
      context,
      extensionId,
      'apps/extension/src/gallery/index.html'
    );
    await expect
      .poll(() =>
        eraser.evaluate(
          async (name) => (await indexedDB.databases()).some((db) => db.name === name),
          DB_NAME
        )
      )
      .toBe(true);
    await gallery.close();
    const historyCanary = `review-history-${mode.providerId}`;
    await seedRetainedEditorHistory(eraser, historyCanary);
    expect(await collectRetentionText(eraser)).toContain(historyCanary);
    await eraser.evaluate(() =>
      localStorage.setItem('sniptale-theme-preference', 'security-preserved-theme')
    );
    // Prepare the AI store before arming a checkpoint shared by all persistence writes.
    await expectProviderAbsent(writer, mode.providerId);
    await controlCheckpoint(control, 'pause', 'persistence-before-commit');

    const events = await observeProviderSecret(writer, mode.providerId);
    await writer.evaluate((providerId) => {
      Object.assign(window, {
        securityWriter: chrome.runtime.sendMessage({
          __sniptaleRuntimeFreshness: {
            issuedAtEpochMs: Date.now(),
            nonce: crypto.randomUUID(),
          },
          operation: 'add-provider',
          provider: {
            apiKey: `race-secret-${providerId}`,
            baseUrl: 'https://example.test/v1',
            connectionType: 'openai-compatible',
            createdAt: Date.now(),
            id: providerId,
            name: 'Race provider',
          },
          type: 'AI_SETTINGS_MUTATION',
        }),
      });
    }, mode.providerId);
    await controlCheckpoint(control, 'waitUntilPaused', 'persistence-before-commit');
    await waitForProviderWrite(writer, false);

    await eraser.evaluate((preservePreferences) => {
      Object.assign(window, {
        securityErasureSettled: false,
        securityErasure: chrome.runtime
          .sendMessage({
            __sniptaleRuntimeFreshness: {
              issuedAtEpochMs: Date.now(),
              nonce: crypto.randomUUID(),
            },
            includeAiProviderSecrets: true,
            preservePreferences,
            type: 'ERASE_LOCAL_EXTENSION_DATA',
          })
          .finally(() => Object.assign(window, { securityErasureSettled: true })),
      });
    }, mode.preservePreferences);
    await waitForProviderWrite(eraser, true);
    expect(await events.jsonValue()).toEqual([]);
    expect(
      await eraser.evaluate(
        () => (window as typeof window & { securityErasureSettled: boolean }).securityErasureSettled
      )
    ).toBe(false);
    await controlCheckpoint(control, 'release', 'persistence-before-commit');
    const erasure = await eraser.evaluate(
      () => (window as typeof window & { securityErasure: Promise<unknown> }).securityErasure
    );
    if (
      !erasure ||
      typeof erasure !== 'object' ||
      !('success' in erasure) ||
      erasure.success !== true
    ) {
      throw new Error(`Privacy erasure failed: ${JSON.stringify(erasure)}`);
    }
    expect(
      await eraser.evaluate(
        async (name) => (await indexedDB.databases()).some((db) => db.name === name),
        DB_NAME
      )
    ).toBe(false);
    expect(await collectRetentionText(eraser)).not.toContain(historyCanary);
    const writerResult = await writer.evaluate(
      () => (window as typeof window & { securityWriter: Promise<unknown> }).securityWriter
    );
    // Erasure revokes admission before the paused write can acknowledge its commit.
    expect(writerResult).toMatchObject({ success: false, reason: 'ai-secrets-locked' });
    await expect.poll(() => events.jsonValue()).toEqual(['written', 'removed']);
    await new Promise((resolve) => setTimeout(resolve, 750));
    await restartExtensionServiceWorker(context, eraser);
    await expectProviderAbsent(eraser, mode.providerId);
    expect(await collectRetentionText(eraser)).not.toContain(mode.providerId);
    expect(await collectRetentionText(eraser)).not.toContain(`race-secret-${mode.providerId}`);
    expect(await collectRetentionText(eraser)).not.toContain(historyCanary);
    expect(await eraser.evaluate(() => localStorage.getItem('sniptale-theme-preference'))).toBe(
      mode.preservePreferences ? 'security-preserved-theme' : null
    );

    expect(await events.jsonValue()).toEqual(['written', 'removed']);
    await writer.close();
    await eraser.close();
    await control.close();
  });
}

test('worker termination during queued erasure remains retryable without late recreation', async ({
  context,
  extensionId,
}) => {
  const providerId = 'fe2f8878-3b33-449d-b680-a648466e69d4';
  const secretCanary = `worker-erasure-secret-${providerId}`;
  const control = await openSecurityControl(context, extensionId);
  const writer = await openRealExtensionPage(context, extensionId, SETTINGS_PATH);
  const eraser = await openRealExtensionPage(context, extensionId, SETTINGS_PATH);
  await expectProviderAbsent(writer, providerId);
  const events = await observeProviderSecret(writer, providerId);
  await controlCheckpoint(control, 'pause', 'persistence-before-commit');

  await writer.evaluate((id) => {
    Object.assign(window, {
      interruptedWriter: chrome.runtime
        .sendMessage({
          __sniptaleRuntimeFreshness: {
            issuedAtEpochMs: Date.now(),
            nonce: crypto.randomUUID(),
          },
          operation: 'add-provider',
          provider: {
            apiKey: `worker-erasure-secret-${id}`,
            baseUrl: 'https://example.test/v1',
            connectionType: 'openai-compatible',
            createdAt: Date.now(),
            id,
            name: 'Interrupted erasure provider',
          },
          type: 'AI_SETTINGS_MUTATION',
        })
        .catch((error: unknown) => ({ interrupted: true, message: String(error) })),
    });
  }, providerId);
  await controlCheckpoint(control, 'waitUntilPaused', 'persistence-before-commit');
  await waitForProviderWrite(writer, false);
  await eraser.evaluate(() => {
    Object.assign(window, {
      interruptedErasure: chrome.runtime
        .sendMessage({
          __sniptaleRuntimeFreshness: {
            issuedAtEpochMs: Date.now(),
            nonce: crypto.randomUUID(),
          },
          includeAiProviderSecrets: true,
          preservePreferences: false,
          type: 'ERASE_LOCAL_EXTENSION_DATA',
        })
        .catch((error: unknown) => ({ interrupted: true, message: String(error) })),
    });
  });

  await waitForProviderWrite(eraser, true);
  expect(await events.jsonValue()).toEqual([]);
  await restartExtensionServiceWorker(context, eraser);
  await writer.evaluate(
    () => (window as typeof window & { interruptedWriter: Promise<unknown> }).interruptedWriter
  );
  await eraser.evaluate(
    () => (window as typeof window & { interruptedErasure: Promise<unknown> }).interruptedErasure
  );

  const retry = await sendRuntimeMessage(eraser, {
    includeAiProviderSecrets: true,
    preservePreferences: false,
    type: 'ERASE_LOCAL_EXTENSION_DATA',
  });
  expect(retry).toMatchObject({ success: true });
  await restartExtensionServiceWorker(context, eraser);
  expect(await collectRetentionText(eraser)).not.toContain(providerId);
  expect(await collectRetentionText(eraser)).not.toContain(secretCanary);
  await expectProviderAbsent(eraser, providerId);
  expect(await events.jsonValue()).toEqual([]);

  await eraser.close();
  await writer.close();
  await control.close();
});

test('factory reset cancels an export admitted before its first publication', async ({
  context,
  extensionId,
  hostOrigin,
}) => {
  const control = await openSecurityControl(context, extensionId);
  const popup = await openRealExtensionPage(context, extensionId, POPUP_PATH);
  const settings = await openRealExtensionPage(
    context,
    extensionId,
    `${SETTINGS_PATH}?section=access-data`
  );
  await grantAllSitesAccessFromSettings(settings);
  const tab = await context.newPage();
  await tab.goto(`${hostOrigin}/fixtures/host-page.html?privacy-erasure-export=1`);
  const tabId = await popup.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    const target = tabs.find((candidate) => candidate.url?.includes('privacy-erasure-export=1'));
    if (target?.id === undefined) throw new Error('Security export target tab is unavailable');
    return target.id;
  });
  const downloadsBefore = await popup.evaluate(async () =>
    (await chrome.downloads.search({})).map((download) => download.id)
  );

  await controlCheckpoint(control, 'pause', 'popup-export-after-admission');
  await popup.evaluate(
    ({ options, selectedTabId }) => {
      Object.assign(window, {
        securityExport: chrome.runtime.sendMessage({
          __sniptaleRuntimeFreshness: {
            issuedAtEpochMs: Date.now(),
            nonce: crypto.randomUUID(),
          },
          captureTiming: { loadTimeoutMs: 30_000, settleDelayMs: 2_000 },
          includeWebCopy: true,
          intent: 'save',
          jobId: 'security-erasure-export',
          locale: 'en',
          options,
          sources: [{ kind: 'tab', tabId: selectedTabId, title: 'Security export' }],
          type: 'START_PAGE_PACKAGE_JOB',
          warnings: [],
        }),
      });
    },
    {
      options: { ...EMPTY_EXPORT_OPTIONS, includeFullPageScreenshot: true },
      selectedTabId: tabId,
    }
  );
  await controlCheckpoint(control, 'waitUntilPaused', 'popup-export-after-admission');
  const erasurePromise = sendRuntimeMessage(settings, {
    includeAiProviderSecrets: true,
    preservePreferences: false,
    type: 'ERASE_LOCAL_EXTENSION_DATA',
  });
  await controlCheckpoint(control, 'release', 'popup-export-after-admission');
  const erasure = await erasurePromise;
  if (
    !erasure ||
    typeof erasure !== 'object' ||
    !('success' in erasure) ||
    erasure.success !== true
  ) {
    throw new Error(`Export erasure failed: ${JSON.stringify(erasure)}`);
  }
  await popup.evaluate(
    () => (window as typeof window & { securityExport: Promise<unknown> }).securityExport
  );
  await new Promise((resolve) => setTimeout(resolve, 750));
  await restartExtensionServiceWorker(context, popup);
  const status = await sendRuntimeMessage(popup, {
    jobId: 'security-erasure-export',
    type: 'GET_PAGE_PACKAGE_JOB_STATUS',
  });
  expect(status).toMatchObject({ success: true, status: null });
  expect(await collectRetentionText(popup)).not.toContain('security-erasure-export');
  const downloadsAfter = await popup.evaluate(async () =>
    (await chrome.downloads.search({})).map((download) => download.id)
  );
  expect(downloadsAfter).toEqual(downloadsBefore);
  await tab.close();
  await popup.close();
  await settings.close();
  await control.close();
});
