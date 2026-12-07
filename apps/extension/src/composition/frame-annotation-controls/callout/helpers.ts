import type { CalloutSettings } from '@sniptale/runtime-contracts/highlighter/callout';

import { normalizeCalloutSettings as normalizeCalloutModel } from '../../../features/highlighter/frame-annotation/callout/model';
import { SETTINGS_POPOVER_HEIGHT, SETTINGS_POPOVER_WIDTH } from '../popover/surface';

export const POPOVER_WIDTH = SETTINGS_POPOVER_WIDTH;
export const POPOVER_HEIGHT = SETTINGS_POPOVER_HEIGHT;

export function normalizeCalloutSettings(settings?: CalloutSettings): CalloutSettings {
  return normalizeCalloutModel(settings);
}
