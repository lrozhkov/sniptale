import { DEFAULT_COLOR_PENDING } from '@sniptale/ui/default-colors/constants';
import { badgePalette } from './colors';

export function pendingCaption(title: string) {
  return {
    text: '...',
    title,
    background: DEFAULT_COLOR_PENDING,
    foreground: badgePalette.onAccent,
  };
}
