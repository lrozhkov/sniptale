import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { parseWindowHeaderPresentation } from '@sniptale/runtime-contracts/window-header';
import { parseSourceImageFilterStack } from '../../../image-filters/contract';
import { parseQuickEditSourceStyleTransition } from '../../review/advanced/source-style-transitions';
import type { VideoSourceStyle } from '../types/model';
export type { VideoSourceStyle } from '../types/model';
import type { VideoProjectVideoClip } from '../types';
import {
  isBoundedNumber,
  isBoundedString,
  MAX_VIDEO_PROJECT_DURATION_SECONDS,
} from '../validation/primitives';
import { parseSceneBackgroundSettings } from './background-settings';

const fields = new Set([
  'id',
  'start',
  'end',
  'disabled',
  'background',
  'windowHeader',
  'sourceFilters',
  'enter',
  'exit',
]);

export function validVideoSourceStyles(
  value: unknown,
  validLayout: (layout: unknown) => boolean
): value is VideoSourceStyle[] {
  if (!Array.isArray(value) || !value.length || value.length > 512) return false;
  let previous = 0;
  for (const style of value) {
    if (
      !isRecord(style) ||
      Object.keys(style).some((key) => !fields.has(key)) ||
      typeof style['id'] !== 'string' ||
      !style['id'].trim() ||
      !isBoundedString(style['id'], 256) ||
      !isBoundedNumber(style['start'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) ||
      !isBoundedNumber(style['end'], 0, MAX_VIDEO_PROJECT_DURATION_SECONDS) ||
      style['start'] < previous - 1e-7 ||
      style['end'] <= style['start'] ||
      (style['disabled'] !== undefined && style['disabled'] !== true) ||
      (style['windowHeader'] != null && !parseWindowHeaderPresentation(style['windowHeader'])) ||
      (style['sourceFilters'] != null && !parseSourceImageFilterStack(style['sourceFilters'])) ||
      (style['enter'] !== undefined && !parseQuickEditSourceStyleTransition(style['enter'])) ||
      (style['exit'] !== undefined && !parseQuickEditSourceStyleTransition(style['exit']))
    )
      return false;
    const background = style['background'];
    if (
      background !== undefined &&
      (!isRecord(background) ||
        Object.keys(background).length !== 2 ||
        !validLayout(background['layout']) ||
        !parseSceneBackgroundSettings(background['fill']))
    )
      return false;
    previous = style['end'];
  }
  return true;
}

export function videoSourceStyleImageIds(clip: VideoProjectVideoClip) {
  const styles = [
    ...(clip.sourceStyles ?? []),
    ...(clip.disabledFreezes?.flatMap((hold) => hold.sourceStyles ?? []) ?? []),
  ];
  const ids = new Set<string>();
  for (const { background } of styles) {
    const fill = background?.fill;
    if (fill?.kind === 'image') ids.add(fill.assetId);
    if (fill?.remembered?.image) ids.add(fill.remembered.image.assetId);
  }
  return ids;
}
