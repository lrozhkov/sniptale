import { expect, type Page } from '@playwright/test';
import { translate } from './catalog-fixture';
import { installGalleryPublicationObserver } from './gallery-preview-publication';

export type GraphicWorkload = 'shape' | 'text' | 'mixed' | 'dense' | 'copy';

const surface = '[data-ui="gallery.videoReview.manualPreview"] canvas[data-preview-front="true"]';
const stage = '[data-ui="gallery.videoReview.stage"]';
const shapes = '[data-shape-id]';
const titles = '[data-graphic-text]';

/** Exercise the actual editor commands. The five-object selection contains every shape and a title. */
export async function createPerformanceGraphics(page: Page, workload: GraphicWorkload) {
  const review = page.locator('[data-ui="gallery.videoReview.dialog"]');
  const button = (key: Parameters<typeof translate>[0]) =>
    review.getByRole('button', { name: translate(key, 'en'), exact: true });
  await review
    .locator('[data-review-header-track="annotationEffects"] [data-review-track-select]')
    .click();
  const canvas = page.locator(stage);
  const mixed = workload === 'mixed' || workload === 'dense';
  if (workload === 'text' || mixed) {
    await button('gallery.videoReview.annotationTextAdd').click();
    await expect(canvas.locator(titles)).toHaveCount(1);
  }
  if (workload !== 'text') {
    const kinds = mixed ? ['line', 'arrow', 'rectangle', 'ellipse'] : ['rectangle'];
    for (const [index, kind] of kinds.entries()) {
      await button('gallery.videoReview.shapeAdd').click();
      await page.locator('[data-preset-value="' + kind + '"]').click();
      await review.locator('.review-preset-footer-apply').click();
      await expect(canvas.locator(shapes)).toHaveCount(index + 1);
    }
  }
  if (mixed) {
    const selection = canvas.locator('[data-ui="gallery.videoReview.graphicSelection"]');
    await selection.focus();
    await selection.press('Control+a');
    await expect(canvas.locator('[data-graphic-frame]')).toBeVisible();
    if (workload === 'dense') {
      for (let count = 2; count <= 4; count++) {
        await selection.press('Control+d');
        await expect(canvas.locator(shapes)).toHaveCount(count * 4);
        await expect(canvas.locator(titles)).toHaveCount(count);
      }
      await selection.press('Control+a');
    }
    await expect(review.locator('[data-annotation-effect-id][aria-pressed="true"]')).toHaveCount(
      workload === 'dense' ? 20 : 5
    );
  }
  const selector = stage + ' ' + (workload === 'text' ? titles : shapes);
  const nodes = page.locator(selector);
  return { selector, index: (await nodes.count()) - 1 };
}

/** Compare against a clean paused picture. Pixel reads are restricted to the held-position protocol. */
export async function watchGraphicPositions(page: Page, copy: boolean) {
  await installGalleryPublicationObserver(page);
  return page.evaluateHandle(
    ({ surface, stage, copy }) => {
      const canvas = document.querySelector<HTMLCanvasElement>(surface);
      const parent = canvas?.parentElement?.closest(
        '[data-ui="gallery.videoReview.manualPreview"]'
      );
      const root = document.querySelector(stage);
      if (!canvas || !parent || !root) throw new Error('Missing paused preview');
      const bounds = canvas.getBoundingClientRect();
      const width = Math.round(bounds.width);
      const height = Math.round(bounds.height);
      if (width <= 0 || height <= 0) throw new Error('Empty preview bounds');
      const context = new OffscreenCanvas(width, height).getContext('2d', {
        willReadFrequently: true,
      })!;
      const sample = (front: HTMLCanvasElement) => {
        context.drawImage(front, 0, 0, width, height);
        return context.getImageData(0, 0, width, height).data;
      };
      const clean = sample(canvas);
      function ink(front: HTMLCanvasElement) {
        const now = sample(front);
        let right = -1,
          bottom = -1,
          count = 0;
        // The trailing edge moves for both ordinary drags and copies over an unchanged source.
        for (let offset = 0; offset < now.length; offset += 4) {
          const difference =
            Math.abs(clean[offset]! - now[offset]!) +
            Math.abs(clean[offset + 1]! - now[offset + 1]!) +
            Math.abs(clean[offset + 2]! - now[offset + 2]!);
          if (difference < 90) continue;
          count++;
          const pixel = offset / 4;
          right = Math.max(right, pixel % width);
          bottom = Math.max(bottom, Math.floor(pixel / width));
        }
        return count >= 12 && right < width - 1 && bottom < height - 1 ? { right, bottom } : null;
      }
      const rows: {
        inputAt: number;
        dx: number;
        dy: number;
        frameAt?: number;
        inkAt?: number;
        readMs?: number;
      }[] = [];
      let reference: ReturnType<typeof ink> = null;
      let down: PointerEvent | undefined;
      let frame: DOMRect | undefined;
      let selector = '';
      let releasedAt: number | undefined, exactAt: number | undefined;
      const controller = new AbortController();
      const options = { capture: true, signal: controller.signal };
      const box = () => {
        const objects = root.querySelectorAll(selector);
        return (
          root.querySelector('[data-graphic-frame]') ?? objects[objects.length - 1]
        )?.getBoundingClientRect();
      };
      const observer = new MutationObserver(() => {
        const row = rows.at(-1);
        if (!frame || !row || row.frameAt !== undefined) return;
        const current = box();
        if (
          current &&
          Math.abs(current.x - frame.x - row.dx) <= 1 &&
          Math.abs(current.y - frame.y - row.dy) <= 1
        )
          row.frameAt = performance.now();
      });
      let unsubscribe: (() => void) | undefined;
      return {
        start(target: string) {
          selector = target;
          const front = document.querySelector<HTMLCanvasElement>(surface);
          reference = front && ink(front);
          frame = box();
          if (!frame || !reference) return false;
          observer.observe(root, { subtree: true, childList: true, attributes: true });
          document.addEventListener(
            'pointerdown',
            (event) => {
              if (event.isTrusted) down = event;
            },
            options
          );
          document.addEventListener(
            'pointermove',
            (event) => {
              if (!down || !event.isTrusted || !event.buttons) return;
              rows.push({
                inputAt: performance.now(),
                dx: event.clientX - down.clientX,
                dy: event.clientY - down.clientY,
              });
            },
            options
          );
          document.addEventListener(
            'pointerup',
            () => {
              releasedAt = performance.now();
            },
            options
          );
          unsubscribe = window.sniptaleTestWatchGalleryPublications!(parent, (front) => {
            const row = rows.at(-1);
            if (!row || !reference || (row.inkAt !== undefined && releasedAt === undefined)) return;
            const time = performance.now();
            const edge = ink(front);
            if (
              !edge ||
              Math.abs(edge.right - reference.right - row.dx) > 2 ||
              Math.abs(edge.bottom - reference.bottom - row.dy) > 2
            )
              return;
            if (row.inkAt === undefined) {
              row.inkAt = time;
              row.readMs = performance.now() - time;
            }
            if (releasedAt !== undefined) exactAt = time;
          });
          return true;
        },
        stop() {
          controller.abort();
          observer.disconnect();
          unsubscribe?.();
          const front = document.querySelector<HTMLCanvasElement>(surface);
          const edge = front && ink(front);
          const last = rows.at(-1);
          const finalMatch = !!(
            last &&
            edge &&
            reference &&
            Math.abs(edge.right - reference.right - last.dx) <= 2 &&
            Math.abs(edge.bottom - reference.bottom - last.dy) <= 2
          );
          return {
            rows,
            releasedAt,
            exactAt,
            copy,
            finalMatch,
            reference,
            edge,
            width,
            height,
            raster: [front?.width, front?.height],
            context: front && window.sniptaleTestPreviewGraphics?.context(front),
            graphicsEvents: window.sniptaleTestPreviewGraphics?.events,
          };
        },
      };
    },
    { surface, stage, copy }
  );
}

/** Measure the principal axis of the visible ink, independently of the selection SVG. */
export async function watchTitleInk(page: Page) {
  await installGalleryPublicationObserver(page);
  return page.evaluateHandle((selector) => {
    const front = () => document.querySelector<HTMLCanvasElement>(selector);
    const canvas = front();
    if (!canvas) throw Error('Missing paused picture');
    const { width, height } = canvas;
    const context = new OffscreenCanvas(width, height).getContext('2d', {
      willReadFrequently: true,
    })!;
    const sample = (picture: HTMLCanvasElement) => {
      context.drawImage(picture, 0, 0, width, height);
      return context.getImageData(0, 0, width, height).data;
    };
    const clean = sample(canvas);
    const measure = (picture: HTMLCanvasElement) => {
      const now = sample(picture);
      let x = 0,
        y = 0,
        xx = 0,
        yy = 0,
        xy = 0,
        n = 0;
      for (let i = 0; i < now.length; i += 4) {
        const gain =
          Math.min(now[i]!, now[i + 1]!, now[i + 2]!) -
          Math.min(clean[i]!, clean[i + 1]!, clean[i + 2]!);
        if (gain < 55) continue;
        const u = (i / 4) % width;
        const v = Math.floor(i / 4 / width);
        x += u;
        y += v;
        xx += u * u;
        yy += v * v;
        xy += u * v;
        n++;
      }
      if (n < 10) return null;
      xx -= (x * x) / n;
      yy -= (y * y) / n;
      xy -= (x * y) / n;
      const angle = (Math.atan2(2 * xy, xx - yy) * 90) / Math.PI;
      const span = Math.hypot(xx - yy, 2 * xy);
      return {
        angle,
        n,
        x: x / n,
        y: y / n,
        length: Math.sqrt((xx + yy + span) / n),
        thickness: Math.sqrt((xx + yy - span) / n),
      };
    };
    const rows: {
      delay: number;
      read: number;
      ink: ReturnType<typeof measure>;
      input: number;
      held: boolean;
    }[] = [];
    const moves: { at: number; frameMs?: number }[] = [];
    const controller = new AbortController();
    const options = { signal: controller.signal, capture: true };
    const observer = new MutationObserver((records) => {
      const row = moves.at(-1);
      if (
        row &&
        row.frameMs === undefined &&
        records.some(
          ({ target }) =>
            target instanceof Element && target.matches('[data-graphic-text],[data-graphic-frame]')
        )
      )
        row.frameMs = performance.now() - row.at;
    });
    observer.observe(document, {
      subtree: true,
      attributes: true,
      attributeFilter: ['transform', 'points', 'width'],
    });
    let held = false;
    document.addEventListener(
      'pointermove',
      (event) => {
        if (event.buttons !== 1) return;
        held = true;
        moves.push({ at: performance.now() });
      },
      options
    );
    document.addEventListener(
      'pointerup',
      () => {
        held = false;
      },
      options
    );
    const parent = canvas.closest('[data-ui="gallery.videoReview.manualPreview"]')!;
    const unsubscribe = window.sniptaleTestWatchGalleryPublications!(parent, (picture) => {
      const last = moves.at(-1);
      if (!last) return;
      const at = performance.now();
      const ink = measure(picture);
      rows.push({
        input: moves.length,
        held,
        delay: at - last.at,
        read: performance.now() - at,
        ink,
      });
    });
    return {
      read: () => {
        const picture = front();
        return picture ? measure(picture) : null;
      },
      stop: () => {
        controller.abort();
        observer.disconnect();
        unsubscribe();
        return {
          width,
          height,
          rows,
          moves,
          context: window.sniptaleTestPreviewGraphics?.context(canvas),
          events: window.sniptaleTestPreviewGraphics?.events,
        };
      },
    };
  }, surface);
}
