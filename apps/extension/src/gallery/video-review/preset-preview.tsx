import { useEffect, useMemo, useRef } from 'react';
import { Film, Shapes } from 'lucide-react';
import type { AnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import {
  applyEffectControlPreset,
  resolveEffectControlDefault,
} from '@sniptale/runtime-contracts/effect-controls';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import type {
  ReviewAnnotationEffectSnapshot,
  ReviewAnnotationTextClip,
  ReviewTextLoop,
  ReviewTextTransition,
} from '../../features/video/review/annotation-effects/types';
import { translate } from '../../platform/i18n';
import { drawReviewAnnotationText } from '../../workflows/video-review/draw-annotation-text';
import {
  readReviewAnnotationInkBounds,
  renderReviewAnnotationReferenceFrame,
} from '../../workflows/video-review/annotation-body-bounds';
import { useEffectCatalogPreviewQueue } from '../../ui/effect-catalog-preview';

const size = { width: 192, height: 108 };
const runMs = 900;
const media = '/gallery-preset-previews/';

/** Packaged reference frames are decorative. A missing frame leaves a recognizable choice. */
export function ReviewMediaPresetPreview({
  sample,
  playing,
}: {
  sample?: string | undefined;
  playing: boolean;
}) {
  return (
    <span className="review-preset-sample" aria-hidden>
      <Film size={22} />
      {sample ? (
        <>
          <img
            className="review-preset-poster"
            src={media + 'posters/' + sample + '.webp'}
            loading="lazy"
            decoding="async"
            alt=""
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
          />
          {playing ? (
            <img
              className="review-preset-reel"
              src={media + 'reels/' + sample + '.webp'}
              decoding="async"
              alt=""
              onLoad={(event) => {
                event.currentTarget.dataset['ready'] = '';
              }}
            />
          ) : null}
        </>
      ) : null}
    </span>
  );
}

type ReviewTextPresetPreviewProps =
  | {
      phase: 'entrance' | 'exit';
      preset: ReviewTextTransition['preset'];
      playing: boolean;
    }
  | {
      phase: 'hold';
      preset: ReviewTextLoop['preset'];
      playing: boolean;
    };

/** A bounded canvas paints the same motion used by Gallery's text compositor. */
export function ReviewTextPresetPreview({ phase, preset, playing }: ReviewTextPresetPreviewProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const sample = translate('gallery.videoReview.annotationTextSample');
  const clip = useMemo<ReviewAnnotationTextClip>(() => {
    const base = createReviewAnnotationTextClip('preset-preview', sample, 0, 2, 0);
    if (phase === 'hold') {
      return {
        ...base,
        fontSize: 0.19,
        loop: { ...base.loop, preset, period: 1, amount: 0.85 },
      };
    }
    return {
      ...base,
      fontSize: 0.19,
      [phase]: { ...base[phase], preset, duration: 0.6, distance: 0.42 },
    };
  }, [phase, preset, sample]);

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    let request = 0;
    const draw = (progress: number) => {
      const time =
        phase === 'hold'
          ? progress * clip.loop.period
          : (() => {
              const portion = Math.max(0, Math.min(1, (progress - 0.15) / 0.7));
              return phase === 'entrance' ? portion * 0.6 : 1.4 + portion * 0.5999;
            })();
      context.clearRect(0, 0, size.width, size.height);
      drawReviewAnnotationText(context, clip, time, size, size);
    };
    draw(phase === 'hold' ? 0.375 : phase === 'entrance' ? 0.62 : 0.4);
    if (playing && preset !== 'none') {
      let started: number | undefined;
      let previous = -1;
      const tick = (now: number) => {
        started ??= now;
        const frame = Math.min(15, Math.floor(((now - started) * 16) / runMs));
        if (frame !== previous) {
          draw(frame / 15);
          previous = frame;
        }
        if (frame < 15) request = requestAnimationFrame(tick);
      };
      request = requestAnimationFrame(tick);
    }
    return () => cancelAnimationFrame(request);
  }, [clip, phase, playing, preset]);

  return (
    <span className="review-preset-sample review-preset-text" aria-hidden>
      <canvas ref={canvas} width={size.width} height={size.height} />
    </span>
  );
}

function drawAnnotationThumbnail(canvas: HTMLCanvasElement, bitmap: ImageBitmap) {
  const { width, height } = bitmap;
  const raster = new OffscreenCanvas(width, height);
  const source = raster.getContext('2d', { willReadFrequently: true });
  const target = canvas.getContext('2d');
  if (!source || !target) return;
  source.drawImage(bitmap, 0, 0);
  const ink = readReviewAnnotationInkBounds(
    source.getImageData(0, 0, width, height).data,
    width,
    height
  );
  if (!ink) return;
  const inkWidth = ink.right - ink.left;
  const inkHeight = ink.bottom - ink.top;
  const scale = Math.min((size.width - 28) / inkWidth, (size.height - 24) / inkHeight);
  const fitWidth = inkWidth * scale;
  const fitHeight = inkHeight * scale;
  target.clearRect(0, 0, size.width, size.height);
  target.drawImage(
    raster,
    ink.left,
    ink.top,
    inkWidth,
    inkHeight,
    (size.width - fitWidth) / 2,
    (size.height - fitHeight) / 2,
    fitWidth,
    fitHeight
  );
  canvas.dataset['previewState'] = 'ready';
}

/** Use one static reference pose per visible appearance card, independent of the editor transport. */
export function ReviewAnnotationAppearancePreview({
  document,
  locale,
  preset,
  snapshot,
}: {
  document: AnimationTemplate;
  locale: string;
  preset: string;
  snapshot: ReviewAnnotationEffectSnapshot | undefined;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const queue = useEffectCatalogPreviewQueue();
  useEffect(() => {
    const target = canvas.current;
    if (!target || !queue || !snapshot || typeof OffscreenCanvas === 'undefined') return;
    const controller = new AbortController();
    const { signal } = controller;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      queue.enqueue(async (getExecutor) => {
        if (signal.aborted) return;
        const defaults = Object.fromEntries(
          document.controls.map((control) => [
            control.id,
            resolveEffectControlDefault(control, locale),
          ])
        );
        const controls = applyEffectControlPreset(document, defaults, preset);
        const { bitmap } = await renderReviewAnnotationReferenceFrame(
          { executor: getExecutor(), document, snapshot, controls, signal },
          320
        );
        try {
          if (!signal.aborted) drawAnnotationThumbnail(target, bitmap);
        } finally {
          bitmap.close();
        }
      });
    });
    observer.observe(target);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [document, locale, preset, queue, snapshot]);
  return (
    <span className="review-preset-sample review-preset-annotation" aria-hidden>
      <Shapes size={22} />
      <canvas ref={canvas} width={size.width} height={size.height} />
    </span>
  );
}

// Source digests of the verified documents used to render the packaged samples.
const annotationSampleDigests = {
  'sniptale-arrow': '79f181cc9688ba40a2c8f909ce676cf20720083d42dedc5879819b33367b4ed0',
  'sniptale-leader-labels': 'd0dce7cc72a7200002e8f1e707228af11e5f8062fb42bd17e80769a0e50073c1',
};

export function ReviewAnnotationPresetPreview({
  template,
  sourceDigest,
  control,
  value,
  playing,
}: {
  template: string;
  sourceDigest: string | undefined;
  control: string;
  value: string | number;
  playing: boolean;
}) {
  if (
    (template === 'sniptale-arrow' || template === 'sniptale-leader-labels') &&
    sourceDigest === annotationSampleDigests[template] &&
    control === 'motionStyle' &&
    (value === 'draw' || value === 'fade')
  ) {
    return <ReviewMediaPresetPreview sample={`${template}-${value}`} playing={playing} />;
  }
  return (
    <span className="review-preset-sample" aria-hidden>
      <Shapes size={24} />
    </span>
  );
}
