export const EFFECT_V1_INTEGRATION_OWNER_MAPPINGS = [
  {
    exclusive: true,
    owner: 'effect-v1-backup-v6-inventory',
    productionFile: 'apps/extension/src/workflows/media-hub-backup/v6/inventory/effect-bundles.ts',
    reason:
      'Source-only visual archive inventory has exact source, preference and atomic snapshot proof.',
    testFiles: [
      'apps/extension/src/workflows/media-hub-backup/v6/inventory/effect-bundles.test.ts',
    ],
  },
  {
    exclusive: true,
    owner: 'effect-v1-backup-v6-codec',
    productionFile: 'apps/extension/src/workflows/media-hub-backup/v6/root-codecs/effect-bundle.ts',
    reason: 'EffectV1 portable metadata parsing has direct strict codec proof.',
    testFiles: [
      'apps/extension/src/workflows/media-hub-backup/v6/root-codecs/effect-bundle.test.ts',
    ],
  },
  {
    exclusive: true,
    owner: 'effect-v1-backup-v6-publication',
    productionFile:
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/effect-bundle.ts',
    reason:
      'Source-only resources, separate preferences and publication receipt share one native transaction.',
    testFiles: [
      'apps/extension/src/workflows/media-hub-backup/v6/root-publication/effect-bundle.test.ts',
    ],
  },
  {
    exclusive: true,
    owner: 'effect-v1-project-hydration',
    productionFile: 'apps/extension/src/features/video/project/hydration/index.ts',
    reason: 'EffectV1 snapshot and instance hydration defaults and preservation have direct proof.',
    testFiles: ['apps/extension/src/features/video/project/hydration/effect-instances.test.ts'],
  },
  {
    exclusive: true,
    owner: 'effect-v1-project-duration-reconciliation',
    productionFile: 'apps/extension/src/features/video/project/timeline/basics.ts',
    reason:
      'Direct timeline suites prove predicates, linked clips, transitions, duration and EffectV1 reconciliation.',
    testFiles: [
      'apps/extension/src/features/video/project/timeline/basics.test.ts',
      'apps/extension/src/features/video/project/timeline/basics.predicates.test.ts',
      'apps/extension/src/features/video/project/timeline/basics.transitions.test.ts',
      'apps/extension/src/features/video/project/timeline/basics.waveforms.test.ts',
      'apps/extension/src/features/video/project/effect-instance/reconcile.test.ts',
    ],
  },
  {
    exclusive: true,
    owner: 'effect-v1-project-meta',
    productionFile: 'apps/extension/src/features/video/project/timeline/meta.ts',
    reason: 'The relocated project metadata owner has direct default and metadata proof.',
    testFiles: [
      'apps/extension/src/features/video/project/timeline/project-meta.defaults.test.ts',
      'apps/extension/src/features/video/project/timeline/project-meta.test.ts',
    ],
  },
  {
    exclusive: true,
    owner: 'effect-v1-layer-camera-lock',
    productionFile: 'apps/extension/src/features/video/composition/motion/layer-camera.ts',
    reason: 'Effect host layers follow the same viewport-lock authority with direct layer proof.',
    testFiles: ['apps/extension/src/features/video/composition/motion/layer-camera.test.ts'],
  },
  {
    exclusive: true,
    owner: 'effect-v1-legacy-media-sync',
    productionFile: 'apps/extension/src/composition/persistence/media-library/index.legacy-sync.ts',
    reason:
      'Legacy media synchronization consumes only typed ready projects and is covered by its ' +
      'library integration suite.',
    testFiles: ['apps/extension/src/composition/persistence/media-library/index.library.test.ts'],
  },
  {
    exclusive: true,
    owner: 'effect-v1-overlay-draw',
    productionFile: 'apps/extension/src/features/video/composition/draw/overlays.ts',
    reason: 'Overlay tests cover text drawing independently of legacy animation state.',
    testFiles: ['apps/extension/src/features/video/composition/draw/overlays.test.ts'],
  },
  {
    exclusive: true,
    owner: 'effect-v1-visual-layer-draw',
    productionFile: 'apps/extension/src/features/video/composition/draw/visual.ts',
    reason:
      'Visual composition dispatch and EffectV1 bitmap drawing have direct visual and effect-runtime proof.',
    testFiles: [
      'apps/extension/src/features/video/composition/draw/effect-runtime.test.ts',
      'apps/extension/src/features/video/composition/draw/visual.test.ts',
    ],
  },

  {
    exclusive: true,
    owner: 'effect-v1-review-annotation-scene',
    productionFile: 'apps/extension/src/workflows/video-review/annotation-scene.ts',
    reason:
      'The annotation scene contract is exercised by planning, capture, Canvas and GPU preview.',
    testFiles: [
      'apps/extension/src/workflows/video-review/annotation-renderer.test.ts',
      'apps/extension/src/workflows/video-review/preview-scene.test.ts',
      'apps/extension/src/workflows/video-review/render-preview.test.ts',
      'apps/extension/src/workflows/video-review/gpu-preview-annotations.test.ts',
    ],
  },
  {
    owner: 'effect-v1-project-persistence-contracts',
    productionFile: 'apps/extension/src/composition/persistence/projects/contracts.ts',
    reason: 'EffectV1 project persistence contracts have exact read and write proof.',
    testFiles: [
      'apps/extension/src/composition/persistence/projects/index.read-guards.test.ts',
      'apps/extension/src/composition/persistence/projects/index.save.test.ts',
      'apps/extension/src/composition/persistence/projects/index.test.ts',
    ],
  },
  {
    owner: 'effect-v1-project-persistence-exports',
    productionFile: 'apps/extension/src/composition/persistence/projects/index.exports.ts',
    reason: 'The EffectV1 persistence facade export set has exact contract proof.',
    testFiles: ['apps/extension/src/composition/persistence/projects/index.exports.test.ts'],
  },
  {
    owner: 'effect-v1-project-persistence-mutations',
    productionFile: 'apps/extension/src/composition/persistence/projects/index-mutations.ts',
    reason: 'EffectV1 persistence mutations have exact save and stale-write proof.',
    testFiles: [
      'apps/extension/src/composition/persistence/projects/index.save.test.ts',
      'apps/extension/src/composition/persistence/projects/index.stale-save.test.ts',
      'apps/extension/src/composition/persistence/projects/index.test.ts',
    ],
  },
  {
    owner: 'effect-v1-project-persistence-facade',
    productionFile: 'apps/extension/src/composition/persistence/projects/index.ts',
    reason: 'EffectV1 ready/read/write facade behavior has exact persistence proof.',
    testFiles: [
      'apps/extension/src/composition/persistence/projects/index.read-guards.test.ts',
      'apps/extension/src/composition/persistence/projects/index.save.test.ts',
      'apps/extension/src/composition/persistence/projects/index.stale-save.test.ts',
      'apps/extension/src/composition/persistence/projects/index.test.ts',
    ],
  },
];
