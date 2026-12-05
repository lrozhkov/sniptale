import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import type { Gradient } from '@sniptale/foundation/paint';
import { getGradientPresetDisplayName } from '../../features/highlighter/gradient-presets/display-name';
import { translate, useAppLocale } from '../../platform/i18n';
import {
  addGradientPreset,
  deleteGradientPreset,
  loadGradientPresetCatalog,
  subscribeToGradientPresetCatalog,
  toggleGradientPresetFavoriteForSurface,
  toggleGradientPresetEnabled,
  setDefaultGradientPresetForSurface,
  resetGradientPreset,
  reorderGradientPresetCatalog,
  renameGradientPreset,
  updateGradientPreset,
  type GradientPresetCatalog,
  type GradientPresetMutationOutcome,
  type GradientPresetSurface,
} from '../persistence/gradient-presets';

export const createGradientPresetId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? `gradient-${crypto.randomUUID()}`
    : `gradient-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function useGradientPresetCatalog(surface: GradientPresetSurface) {
  const locale = useAppLocale();
  const [catalog, setCatalog] = useState<GradientPresetCatalog | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const activeRef = useRef(true);
  const publicationGenerationRef = useRef(0);
  const reload = useCallback(async () => {
    const generation = ++publicationGenerationRef.current;
    setStatus((current) => (current === 'ready' ? current : 'loading'));
    try {
      const next = await loadGradientPresetCatalog();
      if (activeRef.current && generation === publicationGenerationRef.current) {
        setCatalog(next);
        setStatus('ready');
      }
    } catch {
      if (activeRef.current && generation === publicationGenerationRef.current) {
        setStatus((current) => (current === 'ready' ? current : 'error'));
        showToast(translate('highlighter.paintPicker.loadError'), 'error');
      }
    }
  }, []);
  useEffect(() => {
    activeRef.current = true;
    void reload();
    const unsubscribe = subscribeToGradientPresetCatalog((next) => {
      publicationGenerationRef.current += 1;
      if (activeRef.current) {
        setCatalog(next);
        setStatus('ready');
      }
    });
    return () => {
      activeRef.current = false;
      unsubscribe();
    };
  }, [reload]);
  const run = useCallback(
    async (operation: () => Promise<GradientPresetMutationOutcome>): Promise<boolean> => {
      try {
        const outcome = await operation();
        if (outcome === 'rejected') {
          showToast(translate('highlighter.paintPicker.saveError'), 'error');
          return false;
        }
        const generation = ++publicationGenerationRef.current;
        try {
          const next = await loadGradientPresetCatalog();
          if (activeRef.current && generation === publicationGenerationRef.current)
            setCatalog(next);
        } catch {
          // The mutation is accepted. A failed refresh must not invite a duplicate save.
          if (activeRef.current) showToast(translate('highlighter.paintPicker.loadError'), 'error');
        }
        return true;
      } catch {
        showToast(translate('highlighter.paintPicker.saveError'), 'error');
        return false;
      }
    },
    []
  );
  return useMemo(
    () => ({
      status,
      reload,
      presets: (catalog?.presets ?? []).map((preset) => ({
        ...preset,
        name: getGradientPresetDisplayName(preset, locale),
        favorite: catalog?.favoriteIdsBySurface[surface]?.includes(preset.id) ?? false,
        isDefault: catalog?.defaultPresetIdBySurface[surface] === preset.id,
      })),
      actions: {
        onSave: (name: string, gradient: Gradient, id = createGradientPresetId()) =>
          run(() =>
            addGradientPreset({
              customized: false,
              enabled: true,
              id,
              name,
              order: catalog?.presets.length ?? 0,
              origin: 'user',
              gradient,
            })
          ),
        onUpdate: (id: string, gradient: Gradient) => run(() => updateGradientPreset(id, gradient)),
        onEdit: (id: string, name: string, gradient: Gradient) =>
          run(() => updateGradientPreset(id, gradient, name)),
        onDelete: (id: string) => run(() => deleteGradientPreset(id)),
        onToggleFavorite: (id: string) =>
          run(() => toggleGradientPresetFavoriteForSurface(surface, id)),
        onToggleEnabled: (id: string) => run(() => toggleGradientPresetEnabled(id)),
        onSetDefault: (id: string) => run(() => setDefaultGradientPresetForSurface(surface, id)),
        onResetPreset: (id: string) => run(() => resetGradientPreset(id)),
        onReorder: (ids: readonly string[]) => run(() => reorderGradientPresetCatalog(ids)),
        onRename: (id: string, name: string) => run(() => renameGradientPreset(id, name)),
      },
    }),
    [catalog, locale, reload, run, status, surface]
  );
}

export type GradientTemplateResources = ReturnType<typeof useGradientPresetCatalog>;
