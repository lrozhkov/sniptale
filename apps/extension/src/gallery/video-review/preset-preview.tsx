import { useEffect, useMemo, useRef } from 'react';
import { Film, Shapes } from 'lucide-react';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import type {
  ReviewAnnotationTextClip,
  ReviewTextTransition,
} from '../../features/video/review/annotation-effects/types';
import { translate } from '../../platform/i18n';
import { drawReviewAnnotationText } from '../../workflows/video-review/draw-annotation-text';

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

/** A bounded canvas paints the same transition used by Gallery's text compositor. */
export function ReviewTextPresetPreview({
  phase,
  preset,
  playing,
}: {
  phase: 'entrance' | 'exit';
  preset: ReviewTextTransition['preset'];
  playing: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const sample = translate('gallery.videoReview.annotationTextSample');
  const clip = useMemo<ReviewAnnotationTextClip>(() => {
    const base = createReviewAnnotationTextClip('preset-preview', sample, 0, 2, 0);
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
      const portion = Math.max(0, Math.min(1, (progress - 0.15) / 0.7));
      const time = phase === 'entrance' ? portion * 0.6 : 1.4 + portion * 0.5999;
      context.clearRect(0, 0, size.width, size.height);
      drawReviewAnnotationText(context, clip, time, size, size);
    };
    draw(phase === 'entrance' ? 0.62 : 0.4);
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
