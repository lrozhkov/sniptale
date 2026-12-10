import { Film } from 'lucide-react';
import { GL_TRANSITIONS } from '../../features/video/project/transition/gl-catalog';
import './preset-drawer.css';

const media = '/gallery-preset-previews/';
const bundledGlTransitionSamples = new Set(GL_TRANSITIONS.map((entry) => entry.name));

/** Resolve the packaged poster/reel sample name for any bundled GL transition. */
export function resolveGlTransitionPreviewSample(
  transitionName: string | undefined
): string | undefined {
  return transitionName && bundledGlTransitionSamples.has(transitionName)
    ? transitionName
    : undefined;
}

/** Packaged reference frames are decorative. A missing frame leaves a recognizable choice. */
export function ReviewMediaPresetPreview({
  sample,
  playing,
  className,
}: {
  sample?: string | undefined;
  playing: boolean;
  className?: string | undefined;
}) {
  return (
    <span
      className={className ? `review-preset-sample ${className}` : 'review-preset-sample'}
      aria-hidden
    >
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
