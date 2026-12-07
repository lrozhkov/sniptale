import { useEffect, useMemo, useState } from 'react';
import { projectBorderPresetToAppliedSettings } from '@sniptale/runtime-contracts/highlighter/border-preset';
import { getRepresentativeColor } from '@sniptale/foundation/paint';
import type { HighlighterSettings } from '../../../../features/highlighter/contracts';
import {
  getCalloutFrameColors,
  type CalloutFrameColors,
} from '../../../../features/highlighter/callout-color-bindings';
import { resolveEnabledBorderPreset } from '../../../../features/highlighter/presets/enabled-catalog';
import { DEFAULT_HIGHLIGHTER_SETTINGS } from '../../../../features/highlighter/style/defaults';
import {
  getLoadedHighlighterSettingsSnapshot,
  loadHighlighterSettings,
  subscribeToHighlighterSettings,
} from '../../../../composition/persistence/highlighter';

interface DefaultAnnotationFramePreviewContext {
  calloutFrameColors: CalloutFrameColors;
  stepBadgeFrame: {
    borderColor: string;
    borderWidth: number;
    fillColor?: string;
  };
}

function derivePreviewContext(settings: HighlighterSettings): DefaultAnnotationFramePreviewContext {
  const preset = resolveEnabledBorderPreset(settings, settings.defaultBorderPresetId);
  const borderSettings = projectBorderPresetToAppliedSettings(preset);
  const fillColor = borderSettings.fillPaint
    ? getRepresentativeColor(borderSettings.fillPaint)
    : undefined;
  return {
    calloutFrameColors: getCalloutFrameColors(borderSettings),
    stepBadgeFrame: {
      borderColor: borderSettings.color,
      borderWidth: borderSettings.width,
      ...(fillColor ? { fillColor } : {}),
    },
  };
}

export function useDefaultAnnotationFramePreviewContext(): DefaultAnnotationFramePreviewContext {
  const [settings, setSettings] = useState<HighlighterSettings>(
    () => getLoadedHighlighterSettingsSnapshot() ?? DEFAULT_HIGHLIGHTER_SETTINGS
  );

  useEffect(() => {
    let active = true;
    void loadHighlighterSettings()
      .then((loaded) => {
        if (active) setSettings(loaded);
      })
      .catch(() => undefined);
    const unsubscribe = subscribeToHighlighterSettings((next) => {
      if (active) setSettings(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return useMemo(() => derivePreviewContext(settings), [settings]);
}
