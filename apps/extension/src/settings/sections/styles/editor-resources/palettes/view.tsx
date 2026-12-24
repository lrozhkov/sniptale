import { ProductInput } from '@sniptale/ui/product-form-controls';
import { useEffect, useId, useRef, useState } from 'react';
import { colorIdentity, getCssColorName } from '../../../../../ui/color-selector/catalog-model';
import { translate } from '../../../../../platform/i18n';
import { CompactSegmentedSelector } from '../../../../../ui/compact-inspector-controls/control-renderers';
import { InspectorFieldClear } from '../../../../../ui/compact-inspector-controls/text-field';
import {
  SettingsCollection,
  type SettingsCollectionItem,
  type SettingsCollectionMoveIntent,
} from '../../../../section-surface';
import { usePalettesController } from './controller';
import { EDITOR_PALETTE_KEYS, getEditorPaletteLabel } from './families';
import { CompactColorSelector } from '../../../../../ui/color-selector';
import { usePalettePresentation } from './presentation';
import type { PaletteSettingsKey } from './types';

export function PalettesSettings() {
  const state = usePalettesController();
  const presentation = usePalettePresentation(state.key, state.colors);
  const paletteLabel = getEditorPaletteLabel(state.key);
  const items: readonly SettingsCollectionItem[] = state.colors.map((color, index) => {
    const colorLabel = `${paletteLabel}, ${String(index + 1)}`;
    return {
      id: presentation.ids[index]!,
      title: (
        <div className="flex w-full min-w-0 items-center gap-2">
          <div className="w-6 shrink-0">
            <CompactColorSelector
              label={colorLabel}
              onChange={(value) => {
                presentation.clearPlan();
                void state.changeColor(index, value);
              }}
              pickerOnly
              title={colorLabel}
              value={color}
            />
          </div>
          <div className="min-w-0 max-w-[320px] flex-1">
            <PaletteNameEditor
              key={colorIdentity(color)}
              color={color}
              name={state.names?.[colorIdentity(color) ?? ''] ?? ''}
              onSave={(name) => state.renameColor(color, name)}
            />
          </div>
        </div>
      ),
      capabilities: { reorder: true },
    };
  });
  const parseIndex = (id: string | null) => {
    if (id === null) return null;
    const value = presentation.ids.indexOf(id);
    return value >= 0 ? value : null;
  };
  const onMove = (intent: SettingsCollectionMoveIntent) => {
    const itemIndex = parseIndex(intent.itemId);
    if (itemIndex === null) return;
    const beforeIndex = parseIndex(intent.beforeItemId);
    presentation.prepareMove(itemIndex, beforeIndex);
    return state.moveColor(itemIndex, beforeIndex);
  };

  return (
    <section
      className={[
        'space-y-3',
        '[&_[data-settings-collection-item]]:min-h-11',
        '[&_[data-settings-collection-item]]:gap-2',
        '[&_[data-settings-collection-item]]:px-2.5',
        '[&_[data-settings-collection-item]]:py-1.5',
        '[&_[data-settings-collection-item]_.truncate]:overflow-visible',
      ].join(' ')}
      data-ui="settings.editor-resources.palettes"
    >
      <div className="space-y-2">
        <div className="w-full max-w-[360px]">
          <CompactSegmentedSelector<PaletteSettingsKey>
            ariaLabel={translate('settings.editor.paletteTitle')}
            columns={2}
            value={state.key}
            options={EDITOR_PALETTE_KEYS.map((key) => ({
              value: key,
              label: getEditorPaletteLabel(key),
            }))}
            onChange={(key) => state.setKey(key)}
          />
        </div>
        <p className="max-w-[68ch] text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
          {state.key === 'drawing'
            ? translate('settings.editor.drawingQuickColorsDescription')
            : translate('settings.editor.paletteDescription')}
        </p>
      </div>
      <SettingsCollection
        ariaLabel={translate('settings.editor.paletteTitle')}
        items={items}
        onAction={() => undefined}
        onMove={onMove}
      />
    </section>
  );
}

function PaletteNameEditor(props: {
  color: string;
  name: string;
  onSave: (name: string) => Promise<boolean>;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const errorId = useId();
  const [draft, setDraft] = useState(props.name);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    setDraft(props.name);
    setFailed(false);
  }, [props.color, props.name]);
  const save = async () => {
    if (pending.current || draft.trim() === props.name) return;
    pending.current = true;
    setBusy(true);
    try {
      setFailed(!(await props.onSave(draft.trim())));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const fieldLabel = `${translate('shared.ui.colorCatalogName')}: ${props.color}`;
  return (
    <div className="grid gap-1">
      <div className="sniptale-text-value" data-framed="">
        <ProductInput
          ref={inputRef}
          className="w-full"
          type="text"
          maxLength={80}
          value={draft}
          disabled={busy}
          invalid={failed}
          aria-invalid={failed || undefined}
          aria-describedby={failed ? errorId : undefined}
          aria-label={fieldLabel}
          placeholder={getCssColorName(props.color) ?? translate('shared.ui.colorCatalogName')}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            setFailed(false);
          }}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              void save();
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              setDraft(props.name);
              setFailed(false);
            }
          }}
        />
        {!busy && draft ? <InspectorFieldClear label={fieldLabel} target={inputRef} /> : null}
      </div>
      {failed ? (
        <span
          id={errorId}
          role="alert"
          className="text-[12px] leading-4 text-[var(--sniptale-color-danger)] whitespace-normal"
        >
          {translate('settings.editor.paletteSaveError')}
        </span>
      ) : null}
    </div>
  );
}
