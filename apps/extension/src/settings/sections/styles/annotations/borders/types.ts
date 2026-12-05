import type { HighlighterSettings } from '../../../../../features/highlighter/contracts';
import type { HighlighterPresetController } from './useHighlighterSection';

export interface HighlighterSectionContentProps {
  presets: HighlighterPresetController;
  settings: HighlighterSettings;
}

export type HighlighterPresetsProps = Pick<HighlighterSectionContentProps, 'presets' | 'settings'>;
