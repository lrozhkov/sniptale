import {
  createSourceImageFilter,
  hasSourceImageFilters,
  type SourceImageFilterStack,
} from '../../../apps/extension/src/features/image-filters/contract';
import { DEFAULT_WINDOW_HEADER } from '../../../packages/runtime-contracts/src/window-header';
import { createReviewGpuPreview } from '../../../apps/extension/src/workflows/video-review/gpu-preview';
import {
  reviewPresentedGeometry,
  reviewGpuSourcePlane,
} from '../../../apps/extension/src/workflows/video-review/gpu-preview-geometry';
import { createReviewBackgroundPainter } from '../../../apps/extension/src/workflows/video-review/scene-background';
import {
  reviewWindowHeaderUrl,
  loadReviewWindowHeader,
} from '../../../apps/extension/src/workflows/video-review/window-header';
import { createQuickEditZoomRegion } from '../../../apps/extension/src/features/video/review/advanced/zoom';
import { DEFAULT_CAMERA_PERSPECTIVE } from '../../../apps/extension/src/features/video/project/motion/spatial';
import { projectQuickEditPoint } from '../../../apps/extension/src/features/video/composition/motion/spatial-geometry';
import {
  createGpuPreviewRenderer,
  type GpuPreviewLayer,
} from '../../../apps/extension/src/features/video/composition/canvas/gpu-preview';
import type { RenderResources } from '../../../apps/extension/src/features/video/composition/canvas/render-resources';
import type { QuickEditHomography } from '../../../apps/extension/src/features/video/composition/motion/spatial-geometry';
import type { PreviewScene } from '../../../apps/extension/src/workflows/video-review/preview-scene';

type GalleryVariant = 'direct' | 'filtered';
interface JoinRegion {
  name: 'internal-join' | 'header-interior' | 'video-interior';
  exteriorExcludedPixels: number;
  pixels: number;
  changedPixels: number;
  maxBackdropDifference: number;
}
interface ColorRegion {
  name: 'header-source-invariance' | 'video-color' | 'alternate-video-color';
  pixels: number;
  wrongPixels: number;
  maxExpectedDifference: number;
}
interface SourceFilterReceipt {
  filterKinds: string[];
  submissions: number;
}
interface HeaderAlpha {
  minimum: number;
  maximum: number;
  joinMinimum: number;
  joinMaximum: number;
  samples: number;
}
export interface GpuWindowJoinReport {
  rows: Array<{
    editor: 'Gallery';
    variant: GalleryVariant;
    activeDepth: boolean;
    activeCrop: boolean;
    activeOrientation: boolean;
    activeInnerTransform: boolean;
    uploadedHeaderAlpha: HeaderAlpha | null;
    headerUploads: number;
    maxHeaderSourcesPerRender: number;
    sourceFilterReceipts?: SourceFilterReceipt[];
    logicalJoin?: { x: number; y: number; width: number };
    fixedWindow?: { x: number; y: number; width: number; height: number };
    transformedJoinMidpoint?: { x: number; y: number } | null;
    exteriorMargin?: number;
    metrics: JoinRegion[];
    colors: ColorRegion[];
    headerAlpha: HeaderAlpha;
    headerWidth: number;
    headerHeight: number;
  }>;
  sampler: Array<{
    filtered: boolean;
    edgeDifference: number;
    interiorAlpha: number;
    edgeAlpha: number;
    exteriorAlpha: number;
    clippedAlpha: number;
    hardClipAlpha: number;
  }>;
}
declare global {
  interface Window {
    gpuWindowJoinFixture?: { run(): Promise<GpuWindowJoinReport> };
  }
}

const output = { width: 1100, height: 720 };
const sourceSize = { width: 931, height: 520 };
const header = { ...DEFAULT_WINDOW_HEADER, title: 'Opaque seam', url: '' };
const perspective = {
  ...DEFAULT_CAMERA_PERSPECTIVE,
  enabled: true,
  rotateX: 11.3,
  rotateY: -17.4,
  rotateZ: 5.7,
  strength: 0.71,
};
const pose = { scale: 1.173, centerX: 0.53, centerY: 0.47, perspective };
const backdrops = ['#000000', '#ffffff'] as const;
const filteredStack: SourceImageFilterStack = {
  version: 1,
  filters: [
    createSourceImageFilter('blur', 'join-blur'),
    { ...createSourceImageFilter('bloom', 'join-bloom'), intensity: 0.12 },
  ],
};
function activeVideoFilterKinds(layers: readonly GpuPreviewLayer[]): string[] {
  return layers.flatMap((layer) => {
    const source = layer.source;
    if ('kind' in source && source.kind === 'group') return activeVideoFilterKinds(source.layers);
    if (!(source instanceof VideoFrame) || !layer.imageFilters) return [];
    return layer.imageFilters.stack.filters
      .filter((filter) => hasSourceImageFilters({ version: 1, filters: [filter] }))
      .map((filter) => filter.kind);
  });
}
function canvas(size = output) {
  return Object.assign(document.createElement('canvas'), size);
}
function context2d(target: HTMLCanvasElement) {
  const context = target.getContext('2d');
  if (!context) throw new Error('E_JOIN_2D_CONTEXT');
  return context;
}
const resources: RenderResources = {
  canvas(_role, size) {
    const target = canvas(size);
    return {
      canvas: target,
      context: context2d(target),
      release() {
        target.width = target.height = 0;
      },
    };
  },
  bytes() {
    return { release() {} };
  },
};
function pixels(target: HTMLCanvasElement) {
  return context2d(target).getImageData(0, 0, target.width, target.height).data;
}
function headerAlpha(source: CanvasImageSource, width: number, height: number): HeaderAlpha {
  const target = canvas({ width, height });
  const context = context2d(target);
  context.drawImage(source, 0, 0);
  const data = pixels(target);
  let minimum = 255,
    maximum = 0,
    joinMinimum = 255,
    joinMaximum = 0,
    samples = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3]!;
      minimum = Math.min(minimum, alpha);
      maximum = Math.max(maximum, alpha);
      if (y === height - 1 && x >= 24 && x < width - 24) {
        joinMinimum = Math.min(joinMinimum, alpha);
        joinMaximum = Math.max(joinMaximum, alpha);
        samples++;
      }
    }
  target.width = target.height = 0;
  return { minimum, maximum, joinMinimum, joinMaximum, samples };
}
function insideRoundedWindow(
  point: { x: number; y: number },
  rect: { x: number; y: number; width: number; height: number },
  radius: number,
  margin: number
) {
  const r = Math.min(radius, rect.width / 2, rect.height / 2);
  const dx = Math.abs(point.x - rect.x - rect.width / 2) - (rect.width / 2 - r);
  const dy = Math.abs(point.y - rect.y - rect.height / 2) - (rect.height / 2 - r);
  return (
    Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r <= -margin
  );
}
function compare(
  dark: Uint8ClampedArray,
  light: Uint8ClampedArray,
  inverse: QuickEditHomography,
  join: { x: number; y: number; width: number },
  visibility?: {
    inverse: QuickEditHomography;
    rect: { x: number; y: number; width: number; height: number };
    radius: number;
  }
): JoinRegion[] {
  const regions = [
    { name: 'internal-join', dy: 0 },
    { name: 'header-interior', dy: -12 },
    { name: 'video-interior', dy: 12 },
  ] as const;
  return regions.map(({ name, dy }) => {
    let exteriorExcludedPixels = 0;
    let count = 0,
      changedPixels = 0,
      maxBackdropDifference = 0;
    for (let y = 0; y < output.height; y++)
      for (let x = 0; x < output.width; x++) {
        const point = projectQuickEditPoint(inverse, { x: x + 0.5, y: y + 0.5 });
        if (
          !point ||
          point.x < join.x + 24 ||
          point.x > join.x + join.width - 24 ||
          Math.abs(point.y - join.y - dy) > 2
        )
          continue;
        if (visibility) {
          const fixed = projectQuickEditPoint(visibility.inverse, { x: x + 0.5, y: y + 0.5 });
          if (!fixed || !insideRoundedWindow(fixed, visibility.rect, visibility.radius, 2)) {
            exteriorExcludedPixels++;
            continue;
          }
        }
        const offset = (y * output.width + x) * 4;
        let delta = 0;
        for (let channel = 0; channel < 3; channel++)
          delta = Math.max(delta, Math.abs(dark[offset + channel]! - light[offset + channel]!));
        count++;
        if (delta > 1) changedPixels++;
        maxBackdropDifference = Math.max(maxBackdropDifference, delta);
      }
    if (count === 0) throw new Error('E_JOIN_EMPTY_ROI');
    return { name, pixels: count, changedPixels, maxBackdropDifference, exteriorExcludedPixels };
  });
}

function background(color: string) {
  return {
    enabled: true,
    type: 'solid',
    color,
    zoomBehavior: 'window',
    layout: { padding: 40.13, cornerRadius: 18, shadow: { intensity: 0, color: '#000000' } },
  } as const;
}
function scene(variant: GalleryVariant = 'direct'): PreviewScene {
  return {
    source: sourceSize,
    canvas: output,
    windowHeader: header,
    background: background('#000000'),
    ...(variant === 'filtered' ? { sourceFilters: filteredStack } : {}),
    zoomRegions: [
      {
        ...createQuickEditZoomRegion({ id: 'pose', at: 0, duration: 8 }),
        transform: { scale: pose.scale, centerX: pose.centerX, centerY: pose.centerY },
        perspective,
        enter: { type: 'none', duration: 0 },
        exit: { type: 'none', duration: 0 },
      },
    ],
    comments: [],
    keys: [],
    clicks: [],
  };
}
async function galleryJoin(
  source: HTMLCanvasElement,
  variant: GalleryVariant
): Promise<GpuWindowJoinReport['rows'][number]> {
  const signal = new AbortController().signal;
  const bitmapHeader = await loadReviewWindowHeader(
    reviewWindowHeaderUrl(header, source.width, source.height),
    signal
  );
  const owner = createReviewGpuPreview({ resources, reserve: () => ({ release() {} }) });
  const painter = createReviewBackgroundPainter(resources);
  const frame = new VideoFrame(source, { timestamp: 1_000_000 });
  const dimensions = { canonical: output, backing: output };
  const baseScene = scene(variant);
  const geometry = reviewPresentedGeometry(
    { ...baseScene, background: background('#000000') },
    dimensions,
    1
  );
  const images: Uint8ClampedArray[] = [];
  const sourceFilterReceipts: SourceFilterReceipt[] = [];
  const galleryBackdrops = variant === 'filtered' ? ['#000000', '#00ff00'] : backdrops;
  try {
    for (const color of galleryBackdrops) {
      const evidence: SourceFilterReceipt = { filterKinds: [], submissions: 0 };
      const receipt = await owner.renderPresentation({
        scene: { ...baseScene, background: background(color) },
        dimensions,
        geometry,
        frame,
        sourceTime: 1,
        header: bitmapHeader,
        image: null,
        painter,
        captions: null,
        signal,
        acquireOutput(size, provider) {
          const target = canvas(size);
          const surface = provider.createSurface?.(target, { offscreen: true });
          if (!surface) throw new Error('E_JOIN_GALLERY_SURFACE');
          return {
            canvas: target,
            surface: {
              ...surface,
              async present(request) {
                evidence.filterKinds = activeVideoFilterKinds(request.layers);
                await surface.present({
                  ...request,
                  onSubmitted() {
                    evidence.submissions++;
                    request.onSubmitted?.();
                  },
                });
              },
            },
            release: () => surface.dispose(),
          };
        },
      });
      if (!receipt || receipt.outputKind !== 'gpu-surface' || owner.fallbackReason)
        throw new Error('E_JOIN_GALLERY_GPU');
      const target = canvas();
      try {
        context2d(target).drawImage(receipt.canvas, 0, 0);
        images.push(pixels(target));
        sourceFilterReceipts.push(evidence);
      } finally {
        receipt.release();
        target.width = target.height = 0;
      }
    }
    const plane = reviewGpuSourcePlane(geometry.layout, background('#000000'));
    return {
      editor: 'Gallery',
      colors: [],
      variant,
      activeDepth: false,
      activeCrop: false,
      activeOrientation: false,
      activeInnerTransform: false,
      uploadedHeaderAlpha: null,
      headerUploads: 0,
      maxHeaderSourcesPerRender: 0,
      sourceFilterReceipts,
      metrics: compare(images[0]!, images[1]!, plane.outerInverse, {
        x: plane.header.x,
        y: plane.header.y + plane.header.height,
        width: plane.header.width,
      }),
      headerAlpha: headerAlpha(bitmapHeader, bitmapHeader.width, bitmapHeader.height),
      headerWidth: bitmapHeader.width,
      headerHeight: bitmapHeader.height,
    };
  } finally {
    frame.close();
    owner.dispose();
    painter.dispose();
    bitmapHeader.close();
  }
}
async function samplerControls(): Promise<GpuWindowJoinReport['sampler']> {
  const owner = await createGpuPreviewRenderer();
  if (!owner) throw new Error('E_JOIN_SAMPLER_GPU');
  const source = canvas({ width: 8, height: 8 });
  const context = context2d(source);
  context.fillStyle = 'rgba(100,150,200,0.5)';
  context.fillRect(0, 0, 8, 8);
  const rows: GpuWindowJoinReport['sampler'] = [];
  const size = { width: 64, height: 56 };
  const read = (data: Uint8ClampedArray, x: number, y: number, channel: number) =>
    data[(y * size.width + x) * 4 + channel]!;
  try {
    for (const filtered of [false, true]) {
      const base: GpuPreviewLayer = {
        source,
        rect: { x: 8.37, y: 8.43, width: 40.6, height: 30.8 },
        inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        clampSourceEdges: ['bottom'],
        ...(filtered ? { blur: 0.001 } : {}),
      };
      const render = async (layer: GpuPreviewLayer) => {
        const bitmap = await owner.render({
          output: size,
          logical: size,
          layers: [layer],
          signal: new AbortController().signal,
        });
        const target = canvas(size);
        try {
          context2d(target).drawImage(bitmap, 0, 0);
          return pixels(target);
        } finally {
          bitmap.close();
          target.width = target.height = 0;
        }
      };
      const plain = await render(base),
        clipped = await render({
          ...base,
          clip: { rect: { x: 20.2, y: 0, width: 40, height: 56 }, radius: 0, shape: 'hard-rect' },
        });
      let edgeDifference = 0;
      for (let channel = 0; channel < 4; channel++)
        edgeDifference = Math.max(
          edgeDifference,
          Math.abs(read(plain, 32, 38, channel) - read(plain, 32, 20, channel))
        );
      rows.push({
        filtered,
        edgeDifference,
        interiorAlpha: read(plain, 32, 20, 3),
        edgeAlpha: read(plain, 32, 38, 3),
        exteriorAlpha: read(plain, 32, 41, 3),
        clippedAlpha: read(clipped, 10, 20, 3),
        hardClipAlpha: read(clipped, 20, 20, 3),
      });
    }
    return rows;
  } finally {
    source.width = source.height = 0;
    owner.dispose();
  }
}

/** Fixed synthetic GPU seam proof. It accepts no page, project or remote input. */
export function installGpuWindowJoinFixture() {
  window.gpuWindowJoinFixture = {
    async run() {
      const source = canvas(sourceSize);
      const context = context2d(source);
      context.fillStyle = '#dbdcdd';
      context.fillRect(0, 0, source.width, source.height);
      try {
        const rows = [await galleryJoin(source, 'direct'), await galleryJoin(source, 'filtered')];
        return { rows, sampler: await samplerControls() };
      } finally {
        source.width = source.height = 0;
      }
    },
  };
}
