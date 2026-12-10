import { createContext, useCallback, useContext, useEffect, useId } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { getRepresentativeColor, type Paint } from '@sniptale/foundation/paint';
import type {
  TourDocument,
  TourNavigationSlide,
} from '@sniptale/runtime-contracts/scenario/types/tour';

export type TourPaintPreview = { owner: string; slideId: string | null; paint: Paint };

export const TourPaintPreviewContext = createContext<Dispatch<
  SetStateAction<TourPaintPreview | null>
> | null>(null);

export function useTourPaintPreview(slideId: string | null) {
  const setPreview = useContext(TourPaintPreviewContext);
  const owner = useId();
  const reset = useCallback(
    () => setPreview?.((current) => (current?.owner === owner ? null : current)),
    [owner, setPreview]
  );
  useEffect(() => reset, [reset, slideId]);
  return {
    onPreviewChange: (paint: Paint) => setPreview?.({ owner, slideId, paint }),
    onPreviewReset: reset,
    onOpenChange: useCallback(
      (open: boolean) => {
        if (!open) reset();
      },
      [reset]
    ),
  };
}

export function paintTourStage(stage: TourDocument['stage'], paint: Paint): TourDocument['stage'] {
  return { ...stage, paint, background: getRepresentativeColor(paint).slice(0, 7), image: null };
}

export function paintNavigationSlide(
  slide: TourNavigationSlide,
  paint: Paint
): TourNavigationSlide {
  return {
    ...slide,
    background: { ...slide.background, paint, color: getRepresentativeColor(paint).slice(0, 7) },
  };
}
