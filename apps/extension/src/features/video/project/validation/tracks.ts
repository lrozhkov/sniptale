import { isAudioMixMode } from '../types/layout';
import { parseAudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import {
  isBoolean,
  isBoundedNumber,
  isBoundedArray,
  isEnumValue,
  isFiniteNumber,
  isRecord,
  isString,
} from './primitives';
import { VideoProjectTrackRole, VideoTrackKind } from '../types/index';

function isLogicalLane(value: unknown): value is { id: string } {
  return isRecord(value) && isString(value['id']);
}

export function isVideoProjectTrack(value: unknown): boolean {
  return (
    isRecord(value) &&
    isString(value['id']) &&
    isString(value['name']) &&
    isFiniteNumber(value['order']) &&
    (value['effectsBypassed'] === undefined || isBoolean(value['effectsBypassed'])) &&
    isBoolean(value['visible']) &&
    isBoolean(value['locked']) &&
    isEnumValue(value['kind'], VideoTrackKind) &&
    (value['audioProcessing'] === undefined ||
      (value['kind'] === VideoTrackKind.AUDIO &&
        parseAudioProcessing(value['audioProcessing']) !== null)) &&
    (value['audioMode'] === undefined ||
      (value['kind'] === VideoTrackKind.AUDIO && isAudioMixMode(value['audioMode']))) &&
    (value['audioVolume'] === undefined ||
      (value['kind'] === VideoTrackKind.AUDIO && isBoundedNumber(value['audioVolume'], 0, 2))) &&
    (value['role'] === undefined ||
      (value['kind'] === VideoTrackKind.PRIMARY &&
        isEnumValue(value['role'], VideoProjectTrackRole))) &&
    (value['isRoot'] === undefined || isBoolean(value['isRoot'])) &&
    (value['logicalLanes'] === undefined || isBoundedArray(value['logicalLanes'], isLogicalLane))
  );
}
