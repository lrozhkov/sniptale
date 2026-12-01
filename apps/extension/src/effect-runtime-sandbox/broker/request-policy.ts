export const EFFECT_RUNTIME_MESSAGE_KEYS = [
  'assetSelectionRef',
  'controls',
  'documentRef',
  'duration',
  'effectInstanceId',
  'fps',
  'frameIndex',
  'height',
  'inputFrames',
  'kind',
  'progress',
  'protocolVersion',
  'renderHeight',
  'renderWidth',
  'requestId',
  'sequenceId',
  'snapshotId',
  'time',
  'width',
] as const;

export const EFFECT_RUNTIME_MESSAGE_KEYS_WITH_SCENE_SCALE = [
  ...EFFECT_RUNTIME_MESSAGE_KEYS,
  'sceneScale',
] as const;
