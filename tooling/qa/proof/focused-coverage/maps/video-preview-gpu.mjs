export const VIDEO_PREVIEW_GPU_OWNER_MAPPINGS = [
  {
    owner: 'shared-gpu-plan-normalization',
    productionFile: 'apps/extension/src/features/video/composition/canvas/gpu-preview-plan.ts',
    reason:
      'Graph admission and normalization preserve source coverage before GPU resource mutation.',
    testFiles: [
      'apps/extension/src/features/video/composition/canvas/gpu-preview-plan.test.ts',
      'apps/extension/src/features/video/composition/canvas/gpu-preview.test.ts',
      'apps/extension/src/features/video/composition/canvas/gpu-preview-dag.test.ts',
      'apps/extension/src/features/video/composition/canvas/gpu-preview-presentation.test.ts',
    ],
  },
  {
    owner: 'shared-gpu-destination-admission',
    productionFile: 'apps/extension/src/features/video/composition/canvas/gpu-preview.ts',
    allowCrossOwner: true,
    reason: 'Canvas and Review GPU tests cover surface admission and retained endpoint ownership.',
    testFiles: [
      'apps/extension/src/features/video/composition/canvas/gpu-preview.test.ts',
      'apps/extension/src/features/video/composition/canvas/gpu-preview-dag.test.ts',
      'apps/extension/src/features/video/composition/canvas/gpu-preview-presentation.test.ts',
      'apps/extension/src/features/video/composition/canvas/bookend-preview-gpu.test.ts',
      'apps/extension/src/workflows/video-review/gpu-preview.test.ts',
      'apps/extension/src/workflows/video-review/gpu-preview-annotations.test.ts',
    ],
  },
  {
    owner: 'shared-composition-endpoint-leases',
    productionFile: 'apps/extension/src/features/video/composition/canvas/join-endpoints.ts',
    allowCrossOwner: true,
    reason: 'Retained endpoint lifetime shares the Canvas transaction used by review and export.',
    testFiles: [
      'apps/extension/src/features/video/composition/canvas/join-endpoints.test.ts',
      'apps/extension/src/workflows/video-review/presentation-render.test.ts',
    ],
  },
];
