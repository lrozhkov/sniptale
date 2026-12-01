export const EFFECT_RUNTIME_WORKER_REQUEST_KEYS = [
  'assetSelectionRef',
  'controls',
  'documentRef',
  'duration',
  'effectInstanceId',
  'fps',
  'frameIndex',
  'height',
  'inputFrames',
  'progress',
  'protocolVersion',
  'renderHeight',
  'renderWidth',
  'requestId',
  'sequenceId',
  'snapshotId',
  'time',
  'type',
  'width',
] as const;

export const EFFECT_RUNTIME_WORKER_REQUEST_KEYS_WITH_SCENE_SCALE = [
  ...EFFECT_RUNTIME_WORKER_REQUEST_KEYS,
  'sceneScale',
] as const;
