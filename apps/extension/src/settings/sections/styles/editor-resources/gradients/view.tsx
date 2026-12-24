import { projectPresetCollectionFlags, dispatchPresetCollectionAction } from '../preset-collection';
import { movePresetOrder } from '../preset-order';
import { useState } from 'react';
import { SettingsCollectionDeleteDialog } from '../../../../section-surface/collection';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { DEFAULT_DRAWING_COLORS } from '../../../../../features/drawing/public';
import { serializePaintToCss } from '@sniptale/foundation/paint';
import { translate } from '../../../../../platform/i18n';
import { useGradientPresetCatalog } from '../../../../../composition/gradient-preset-resources/use-gradient-preset-catalog';
import type { StoredGradientPreset } from '../../../../../composition/persistence/gradient-presets';
import {
  SettingsCollection,
  settingsSectionClassName,
  type SettingsCollectionAction,
  type SettingsCollectionItem,
  type SettingsCollectionMoveIntent,
} from '../../../../section-surface';
import { GradientPresetEditor } from './editor';

export function GradientPresetsSettings() {
  const resources = useGradientPresetCatalog('highlighter-frame-fill');
  const [editor, setEditor] = useState<StoredGradientPreset | 'new' | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const items: readonly SettingsCollectionItem[] = resources.presets.map((preset) => ({
    id: preset.id,
    title: preset.name,
    meta: translate(`settings.editor.gradients.types.${preset.gradient.type}` as const),
    previewVariant: 'image' as const,
    preview: (
      <span
        className="h-full w-full"
        style={{
          backgroundImage: serializePaintToCss({ kind: 'gradient', gradient: preset.gradient }),
        }}
      />
    ),
    ...projectPresetCollectionFlags(preset),
  }));
  const onAction = (action: SettingsCollectionAction) => {
    if (action.type === 'delete') {
      const target = resources.presets.find((preset) => preset.id === action.itemId);
      if (target) setDeleting({ id: target.id, name: target.name });
      return;
    }
    dispatchPresetCollectionAction(resources.presets, action, setEditor, resources.actions);
  };
  return (
    <section className={settingsSectionClassName} data-ui="settings.editor-resources.gradients">
      <SettingsCollection
        addAction={{
          label: translate('settings.editor.gradients.add'),
          onInvoke: () => setEditor('new'),
        }}
        ariaLabel={translate('settings.editor.gradients.title')}
        items={items}
        onAction={onAction}
        onMove={(intent: SettingsCollectionMoveIntent) => {
          const ids = movePresetOrder(resources.presets, intent);
          if (!ids) return;
          return resources.actions.onReorder(ids);
        }}
        emptyState={translate('settings.editor.gradients.empty')}
        errorState={
          <div className="flex flex-col items-center gap-2">
            <p className="text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]">
              {translate('highlighter.paintPicker.loadError')}
            </p>
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              onClick={() => void resources.reload()}
            >
              {translate('common.actions.retry')}
            </ProductActionButton>
          </div>
        }
        state={resources.status}
      />
      <GradientPresetEditor
        resources={resources}
        palette={DEFAULT_DRAWING_COLORS}
        onClose={() => setEditor(null)}
        onSave={(name, gradient) =>
          editor === 'new'
            ? resources.actions.onSave(name, gradient)
            : resources.actions.onEdit(editor!.id, name, gradient)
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
