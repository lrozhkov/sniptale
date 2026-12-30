import type { Page } from '@playwright/test';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';

/** Grant one local TLS origin in an isolated extension profile before the normal product request. */
export async function grantProviderOrigin(page: Page, extensionId: string, origin: string) {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    url.hostname !== '127.0.0.1' ||
    url.protocol !== 'https:' ||
    !url.port
  )
    throw new Error('Expected the HTTPS loopback provider origin.');
  if (
    !(await page.evaluate(
      (selected) => chrome.permissions.contains({ origins: [`${selected}/*`] }),
      origin
    ))
  ) {
    // Chrome's extension settings grant the actual optional host without a headless prompt.
    const settings = await page.context().newPage();
    try {
      await settings.goto('chrome://extensions/');
      await settings.waitForFunction('Boolean(chrome.developerPrivate?.addHostPermission)');
      const session = await page.context().newCDPSession(settings);
      try {
        const result: unknown = await session.send('Runtime.evaluate', {
          expression: [
            `new Promise((resolve,reject)=>`,
            `chrome.developerPrivate.addHostPermission(${JSON.stringify(extensionId)},`,
            `${JSON.stringify(origin + '/*')},`,
            `()=>chrome.runtime.lastError?reject(new Error('Origin grant refused')):resolve(true)))`,
          ].join(''),
          awaitPromise: true,
          returnByValue: true,
        });
        if (
          !isRecord(result) ||
          result['exceptionDetails'] !== undefined ||
          !isRecord(result['result']) ||
          result['result']['value'] !== true
        )
          throw new Error('Chrome extension settings refused the optional provider origin.');
      } finally {
        await session.detach();
      }
    } finally {
      await settings.close();
    }
  }
}
