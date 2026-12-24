import { projectPresetCollectionFlags, dispatchPresetCollectionAction } from '../preset-collection';
import { movePresetOrder } from '../preset-order';
import { useState } from 'react';
import { SettingsCollectionDeleteDialog } from '../../../../section-surface/collection';
import { serializePaintToCss } from '@sniptale/foundation/paint';
import { translate } from '../../../../../platform/i18n';
import { projectCanonicalSurfaceCss } from '../../../../../features/highlighter/surface-style/surface-css';
import { useSurfaceStylePresetCatalog } from '../../../../../composition/surface-style-preset-resources/use-surface-style-preset-catalog';
import type { ManagedSurfaceStylePreset } from '../../../../../composition/persistence/surface-style-presets';
import {
  SettingsCollection,
  settingsSectionClassName,
  type SettingsCollectionAction,
  type SettingsCollectionItem,
  type SettingsCollectionMoveIntent,
} from '../../../../section-surface';
import { SurfaceStylePresetEditor } from './editor';

export function SurfaceStylePresetsSettings() {
  const resources = useSurfaceStylePresetCatalog();
  const [editor, setEditor] = useState<ManagedSurfaceStylePreset | 'new' | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const catalog = resources.catalog;
  const presets = resources.presets;
  const items: readonly SettingsCollectionItem[] = presets.map((preset) => ({
    id: preset.id,
    title: preset.name,
    meta: preset.style.surfaceCss
      ? translate('settings.editor.surfaceStyles.cssEnabled')
      : translate('settings.editor.surfaceStyles.paintOnly'),
    previewVariant: 'image' as const,
    preview: (
      <span
        className="h-full w-full"
        style={{
          background: serializePaintToCss(preset.style.fillPaint),
          ...(projectCanonicalSurfaceCss(preset.style.surfaceCss) ?? {}),
        }}
      />
    ),
    ...projectPresetCollectionFlags(preset),
  }));
  const onAction = (action: SettingsCollectionAction) => {
    if (action.type === 'delete') {
      const target = presets.find((preset) => preset.id === action.itemId);
      if (target) setDeleting({ id: target.id, name: target.name });
      return;
    }
    dispatchPresetCollectionAction(presets, action, setEditor, resources.actions);
  };
  return (
    <section className={settingsSectionClassName} data-ui="settings.editor-resources.surfaces">
      <SettingsCollection
        addAction={{
          label: translate('settings.editor.surfaceStyles.add'),
          onInvoke: () => setEditor('new'),
        }}
        ariaLabel={translate('settings.editor.surfaceStyles.title')}
        items={items}
        onAction={onAction}
        onMove={(intent: SettingsCollectionMoveIntent) => {
          const ids = movePresetOrder(presets, intent);
          if (!ids) return;
          return resources.actions.onReorderAll(ids);
        }}
        state={catalog ? 'ready' : 'loading'}
      />
      <SurfaceStylePresetEditor
        onClose={() => setEditor(null)}
        onSave={(name, style) =>
          editor === 'new'
            ? resources.actions.onCreate(name, style)
            : resources.actions.onEdit(editor!.id, name, style)
        }
        open={editor !== null}
        preset={editor === 'new' ? null : editor}
      />
      <SettingsCollectionDeleteDialog
        name={deleting?.name}
        isLoading={deletingBusy}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting || deletingBusy) return;
          setDeletingBusy(true);
          try {
            const deleted = await resources.actions.onDelete(deleting.id);
            if (deleted !== false) setDeleting(null);
          } finally {
            setDeletingBusy(false);
          }
        }}
      />
    </section>
  );
}
