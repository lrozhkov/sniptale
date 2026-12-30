import type { FabricImage, TMat2D } from 'fabric';

/** Dimensions of the source raster, independent of display scale and transforms. */
export interface RasterSize {
  readonly width: number;
  readonly height: number;
}

/** Image-bounded rectangle with exclusive right and bottom edges. */
export interface PixelBounds extends RasterSize {
  readonly x: number;
  readonly y: number;
}

/** Reject invalid dimensions before allocating or changing raster data. */
export function assertRasterSize(size: RasterSize): number {
  const { width, height } = size;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 32768 ||
    height > 32768 ||
    width * height > 100_000_000
  ) {
    throw new RangeError('Invalid raster dimensions');
  }
  return width * height;
}

/** Project a pixel of the full bitmap through the cropped object, including its parents. */
export function nativeRasterMatrix(
  image: Pick<FabricImage, 'width' | 'height' | 'cropX' | 'cropY' | 'calcTransformMatrix'>,
  source: RasterSize
): TMat2D {
  assertRasterSize(source);
  const [a, b, c, d, e, f] = image.calcTransformMatrix();
  const x = -image.cropX - image.width / 2;
  const y = -image.cropY - image.height / 2;
  return [a, b, c, d, e + a * x + c * y, f + b * x + d * y];
}
