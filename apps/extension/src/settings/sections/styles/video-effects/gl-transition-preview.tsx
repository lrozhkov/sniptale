import { useEffect, useState } from 'react';
import type { GlTransitionSelection } from '../../../../features/video/project/transition/gl-catalog';
import {
  ReviewMediaPresetPreview,
  resolveGlTransitionPreviewSample,
} from '../../../../ui/preset-drawer/media-preview';

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/**
 * Shared transition thumbnail preview for Settings.
 * Reuses the video editor's packaged poster/reel renderer (`ReviewMediaPresetPreview`)
 * so both Settings and Gallery display identical visuals and hover playback.
 */
export function GlTransitionPreview({ selection }: { selection: GlTransitionSelection }) {
  const sample = resolveGlTransitionPreviewSample(selection.name);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setPlaying(false);
  }, [sample]);

  return (
    <span
      data-ui="settings.gl-transition-preview"
      className="block h-full w-full"
      onPointerEnter={() => {
        if (!sample || prefersReducedMotion()) return;
        setPlaying(true);
      }}
      onPointerLeave={() => {
        setPlaying(false);
      }}
    >
      <ReviewMediaPresetPreview sample={sample} playing={playing} className="h-full w-full" />
    </span>
  );
}
