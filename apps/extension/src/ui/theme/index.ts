export type { AppTheme, AppThemePreference } from '@sniptale/ui/theme/types';
export type { AppThemeSnapshot } from './preference-service';
export { paletteStyle, resolveAppTheme } from './paint-hint';
export {
  applyScopedThemePreview,
  getAppThemeSnapshot,
  getStoredThemePreference,
  initializeAppTheme,
  initializeExtensionPageTheme,
  refreshAppTheme,
  setAppThemePreference,
  showStandardPagePalette,
  standardPaletteScope,
  subscribeAppTheme,
} from './runtime';
