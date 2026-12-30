import type { ReactNode } from 'react';
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  defaultInterfacePalette,
  parseInterfacePalette,
  type PaletteProfile,
} from '../../contracts/settings/interface-palette';
import {
  paletteIssues,
  resolvePalette,
  type PaletteFamily,
  type PaletteColors,
} from '../../contracts/settings/palette-colors';
import {
  applyScopedThemePreview,
  getStoredThemePreference,
  resolveAppTheme,
  type AppTheme,
} from '../../ui/theme';

export interface PalettePreview {
  profile: PaletteProfile;
  colors: PaletteColors;
  select: (family: PaletteFamily) => void;
  setAccent: (accent: string | null) => void;
}

function scaleEntries(mode: AppTheme, profile: PaletteProfile) {
  const colors = resolvePalette(mode, profile.selected, profile.overrides[profile.selected]);
  const entries = Object.entries(colors).map<[string, string]>(([role, hex]) => [
    '--sniptale-palette-' +
      mode +
      '-' +
      role.replace(/[A-Z]/gu, (letter) => '-' + letter.toLowerCase()),
    hex,
  ]);
  return { colors, entries };
}

interface DesignSystemThemeContextValue {
  palette: PalettePreview;
  previewTheme: AppTheme;
  setPreviewTheme: (theme: AppTheme) => void;
}

const DesignSystemThemeContext = createContext<DesignSystemThemeContextValue | null>(null);

export function DesignSystemThemeSurface({ children }: { children: ReactNode }) {
  const [previewTheme, setPreviewTheme] = useState<AppTheme>(() => {
    const storedPreference = getStoredThemePreference() ?? 'system';
    return resolveAppTheme(storedPreference);
  });
  const [profiles, setProfiles] = useState(defaultInterfacePalette);
  const scales = useMemo(
    () => ({
      light: scaleEntries('light', profiles.light),
      dark: scaleEntries('dark', profiles.dark),
    }),
    [profiles]
  );
  const surfaceRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!surfaceRef.current) {
      return;
    }

    applyScopedThemePreview(previewTheme, surfaceRef.current);
  }, [previewTheme]);

  const contextValue = useMemo<DesignSystemThemeContextValue>(
    () => ({
      previewTheme,
      setPreviewTheme,
      palette: {
        profile: profiles[previewTheme],
        colors: scales[previewTheme].colors,
        select: (family) =>
          setProfiles((current) => ({
            ...current,
            [previewTheme]: { ...current[previewTheme], selected: family },
          })),
        setAccent: (accent) =>
          setProfiles((current) => {
            const profile = current[previewTheme];
            const { selected, overrides } = profile;
            const patch = { ...overrides[selected] };
            if (accent === null) delete patch.accent;
            else patch.accent = accent;
            const candidate = parseInterfacePalette({
              ...current,
              [previewTheme]: { selected, overrides: { ...overrides, [selected]: patch } },
            });
            if (!candidate) return current;
            // Catalog samples always meet the strict standard, including local edits.
            const colors = resolvePalette(
              previewTheme,
              selected,
              candidate[previewTheme].overrides[selected]
            );
            return paletteIssues(previewTheme, colors).length ? current : candidate;
          }),
      },
    }),
    [previewTheme, profiles, scales]
  );

  return (
    <DesignSystemThemeContext.Provider value={contextValue}>
      <div
        ref={surfaceRef}
        data-ui="design-system.theme-surface"
        data-theme={previewTheme}
        data-palette={profiles[previewTheme].selected}
        data-sniptale-portal-scope=""
        style={{
          ...Object.fromEntries([...scales.dark.entries, ...scales.light.entries]),
          colorScheme: previewTheme,
        }}
        className="min-h-screen bg-[var(--sniptale-color-surface-canvas)] text-[var(--sniptale-color-text-primary)]"
      >
        {children}
      </div>
    </DesignSystemThemeContext.Provider>
  );
}

export function useDesignSystemThemeSurface(): DesignSystemThemeContextValue {
  const context = useContext(DesignSystemThemeContext);
  if (!context) {
    throw new Error('useDesignSystemThemeSurface must be used within DesignSystemThemeSurface');
  }

  return context;
}
