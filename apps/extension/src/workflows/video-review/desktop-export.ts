import {
  RENDER_JOBS_PROTOCOL,
  type RenderOffer,
  type RenderPreparation,
} from '@sniptale/runtime-contracts/video/render-jobs';
import type { VideoWorkspaceSnapshot } from '../../composition/persistence/review-workspaces/contracts';
import type { DesktopTarget } from '../../contracts/native-app/render';
import { projectBackground, prepareBackgroundRecipe } from './background-recipe';

const geometry = { width: 160, height: 90, durationUs: 12_000_000 };
const media = { container: 'mp4', video: 'avc', audio: 'aac' } as const;
const plan = {
  profileId: 'avc-mf',
  ...geometry,
  fps: { numerator: 30, denominator: 1 },
  videoMode: 'render',
  audioMode: 'process',
  preset: 'balanced',
  presetVersion: 1,
} satisfies RenderPreparation['plan'];

/** Only the verified Windows profile can resume an explicitly selected background export. */
export function desktopProfileAvailable(offer: RenderOffer): boolean {
  const profile = offer.profiles.find((item) => item.profileId === plan.profileId);
  return !!(
    offer.protocol === RENDER_JOBS_PROTOCOL &&
    offer.resume &&
    offer.engine === 'sniptale-1' &&
    offer.recipeVersion === 1 &&
    offer.features.includes('background') &&
    profile &&
    profile.encoder === 'media-foundation' &&
    profile.control === 'vbr' &&
    profile.container === media.container &&
    profile.video === media.video &&
    profile.audio === media.audio &&
    profile.maxWidth >= plan.width &&
    profile.maxHeight >= plan.height &&
    profile.maxFps >= plan.fps.numerator
  );
}

export function desktopTarget(snapshot: VideoWorkspaceSnapshot): DesktopTarget | null {
  return projectBackground(snapshot)?.target ?? null;
}

export function prepareDesktopExport(
  snapshot: VideoWorkspaceSnapshot,
  key: string,
  signal: AbortSignal,
  inspect: boolean
) {
  return prepareBackgroundRecipe(snapshot, key, signal, inspect, plan);
}
