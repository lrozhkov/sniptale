import type { Page } from '@playwright/test';

declare global {
  interface Window {
    sniptaleTestWatchGalleryPublications?: (
      host: Element,
      publish: (canvas: HTMLCanvasElement, coalesced: number) => void
    ) => () => void;
  }
}

/** Installs a test-only source of Gallery front publications for the current document. */
export async function installGalleryPublicationObserver(page: Page) {
  await page.evaluate(() => {
    if (window.sniptaleTestWatchGalleryPublications) return;
    const frontSelector = 'canvas[data-preview-front="true"]';
    const transfers = new Set<(canvas: HTMLCanvasElement) => void>();
    const bitmapPrototype = globalThis.ImageBitmapRenderingContext?.prototype;
    let restoreTransfer: (() => void) | undefined;

    const watchTransfer = (receive: (canvas: HTMLCanvasElement) => void) => {
      const original = bitmapPrototype?.transferFromImageBitmap;
      if (bitmapPrototype && original && transfers.size === 0) {
        const observed: typeof original = function (
          this: ImageBitmapRenderingContext,
          bitmap: ImageBitmap | null
        ) {
          original.call(this, bitmap);
          const { canvas } = this;
          if (bitmap && canvas instanceof HTMLCanvasElement)
            for (const listener of transfers) listener(canvas);
        };
        bitmapPrototype.transferFromImageBitmap = observed;
        restoreTransfer = () => {
          if (bitmapPrototype.transferFromImageBitmap === observed)
            bitmapPrototype.transferFromImageBitmap = original;
        };
      }
      transfers.add(receive);
      return () => {
        transfers.delete(receive);
        if (transfers.size === 0) {
          restoreTransfer?.();
          restoreTransfer = undefined;
        }
      };
    };

    const isFront = (node: Element | null): node is HTMLCanvasElement =>
      node instanceof HTMLCanvasElement &&
      node.isConnected &&
      node.matches(frontSelector) &&
      node.width > 0 &&
      node.height > 0;
    const announcements = (records: readonly MutationRecord[], canvas: HTMLCanvasElement) =>
      records.filter((record) =>
        record.type === 'attributes'
          ? record.target === canvas && record.oldValue !== 'true'
          : [...record.addedNodes].some((node) => node.contains(canvas))
      ).length;

    window.sniptaleTestWatchGalleryPublications = (host, publish) => {
      const observer = new MutationObserver((records) => {
        const canvas = host.querySelector(frontSelector);
        if (!isFront(canvas)) return;
        const count = announcements(records, canvas);
        if (count > 0) publish(canvas, count - 1);
      });
      observer.observe(host, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-preview-front'],
        attributeOldValue: true,
      });
      const stopTransfer = watchTransfer((canvas) => {
        if (!isFront(canvas) || !host.contains(canvas)) return;
        // A transfer in the same turn as a front announcement has one receipt.
        const count = announcements(observer.takeRecords(), canvas);
        publish(canvas, Math.max(0, count - 1));
      });
      return () => {
        observer.disconnect();
        stopTransfer();
      };
    };
  });
}
