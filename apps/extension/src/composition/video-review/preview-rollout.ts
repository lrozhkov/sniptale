import { resolvePreparedPreviewRollout } from '../../workflows/video/preview-rollout';

type GpuPreviewCadenceExperimentActivation = 'query' | 'build-env' | 'none';
type GpuPreviewCadenceExperimentDisabledReason =
  | 'non-e2e-build'
  | 'query-disabled'
  | 'non-direct-presentation'
  | 'not-enabled';

type GpuPreviewCadenceExperimentConfig = {
  armed: boolean;
  activation: GpuPreviewCadenceExperimentActivation;
  directPresentation: boolean;
  buildOptIn: boolean;
  disabledReason?: GpuPreviewCadenceExperimentDisabledReason;
};

export function resolveDirectWebGpuPresentation(search?: string): boolean {
  if (import.meta.env.MODE !== 'test-e2e') {
    return false;
  }
  const rawSearch = search ?? (typeof window !== 'undefined' ? window.location?.search : undefined);
  if (!rawSearch) return false;
  try {
    return new URLSearchParams(rawSearch).get('gpuPreviewSync') === 'direct';
  } catch {
    return false;
  }
}

export function resolveGpuPreviewCadenceExperimentConfig(
  search?: string
): GpuPreviewCadenceExperimentConfig {
  if (import.meta.env.MODE !== 'test-e2e') {
    return {
      armed: false,
      activation: 'none',
      directPresentation: false,
      buildOptIn: false,
      disabledReason: 'non-e2e-build',
    };
  }
  const directPresentation = resolveDirectWebGpuPresentation(search);
  const buildOptIn = import.meta.env['VITE_SNIPTALE_GPU_PREVIEW_CADENCE_EXPERIMENT'] === '1';
  const rawSearch = search ?? (typeof window !== 'undefined' ? window.location?.search : undefined);
  let queryFlag: string | null = null;
  if (rawSearch) {
    try {
      queryFlag = new URLSearchParams(rawSearch).get('gpuPreviewCadenceExperiment');
    } catch {
      queryFlag = null;
    }
  }
  if (queryFlag === '0') {
    return {
      armed: false,
      activation: 'query',
      directPresentation,
      buildOptIn,
      disabledReason: 'query-disabled',
    };
  }
  if (queryFlag === '1') {
    return {
      armed: true,
      activation: 'query',
      directPresentation,
      buildOptIn,
    };
  }
  if (buildOptIn) {
    if (directPresentation) {
      return {
        armed: true,
        activation: 'build-env',
        directPresentation: true,
        buildOptIn: true,
      };
    }
    return {
      armed: false,
      activation: 'none',
      directPresentation: false,
      buildOptIn: true,
      disabledReason: 'non-direct-presentation',
    };
  }
  return {
    armed: false,
    activation: 'none',
    directPresentation,
    buildOptIn: false,
    disabledReason: 'not-enabled',
  };
}

export function resolveGpuPreviewCadenceExperiment(search?: string): boolean {
  return resolveGpuPreviewCadenceExperimentConfig(search).armed;
}

/** The Gallery override remains available for isolated diagnostic builds. */
export function resolveGalleryPreviewRollout() {
  return resolvePreparedPreviewRollout(import.meta.env['VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW']);
}
