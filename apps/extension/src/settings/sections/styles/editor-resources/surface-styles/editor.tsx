import { ResourcePresetNameField } from '../preset-name-field';
import { useEffect, useId, useRef, useState } from 'react';
import { ProductModalBody, ProductModalFooter } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { SurfaceStyle } from '@sniptale/runtime-contracts/highlighter/surface-style';
import { translate } from '../../../../../platform/i18n';
import { CompactPaintSelector } from '../../../../../ui/paint-selector';
import { canonicalizeSurfaceCss } from '../../../../../features/highlighter/surface-style/surface-css';
import type { ManagedSurfaceStylePreset } from '../../../../../composition/persistence/surface-style-presets';
import { SettingsEditorDialog } from '../../../../section-surface';
import { SettingsDraftTextarea } from '../../../../section-surface/draft-textarea';

export function SurfaceStylePresetEditor(props: {
  onClose(): void;
  onSave(name: string, style: SurfaceStyle): Promise<boolean>;
  open: boolean;
  preset: ManagedSurfaceStylePreset | null;
}) {
  const [name, setName] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const [style, setStyle] = useState<SurfaceStyle | null>(null);
  const [initialSnapshot, setInitialSnapshot] = useState<{
    name: string;
    styleJson: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const cssErrorId = useId();
  const cssLabel = translate('content.callout.surfaceStyle.advancedCss');
  useEffect(() => {
    if (!props.open) return;
    const nextName = props.preset?.name ?? '';
    const nextStyle: SurfaceStyle = props.preset
      ? structuredClone(props.preset.style)
      : { fillPaint: { kind: 'solid', color: '#ffffffff' }, surfaceCss: '' };
    setName(nextName);
    setStyle(nextStyle);
    setInitialSnapshot({ name: nextName, styleJson: JSON.stringify(nextStyle) });
  }, [props.open, props.preset]);
  if (!style) return null;
  const hasUnsavedChanges =
    initialSnapshot !== null &&
    (name !== initialSnapshot.name || JSON.stringify(style) !== initialSnapshot.styleJson);
  const canonicalCss = canonicalizeSurfaceCss(style.surfaceCss);
  const save = async () => {
    if (!name.trim() || canonicalCss === null || saving) return;
    setSaving(true);
    try {
      const saved = await props.onSave(name.trim(), { ...style, surfaceCss: canonicalCss });
      if (saved) props.onClose();
    } catch {
      return;
    } finally {
      setSaving(false);
    }
  };
  return (
    <SettingsEditorDialog
      isOpen={props.open}
      onClose={props.onClose}
      closeDisabled={saving}
      hasUnsavedChanges={hasUnsavedChanges}
      width="480px"
      title={translate(
        props.preset
          ? 'settings.editor.surfaceStyles.editTitle'
          : 'settings.editor.surfaceStyles.addTitle'
      )}
    >
      {({ requestClose }) => (
        <>
          <ProductModalBody compact>
            <div className="grid gap-3">
              <ResourcePresetNameField
                inputRef={nameRef}
                value={name}
                disabled={saving}
                onChange={setName}
              />
              <div className="[&_.sniptale-parameter-row]:!px-0">
                <CompactPaintSelector
                  disabled={saving}
                  label={translate('content.callout.surfaceStyle.paint')}
                  onChange={(fillPaint) => setStyle((current) => ({ ...current!, fillPaint }))}
                  title={translate('content.callout.surfaceStyle.paint')}
                  value={style.fillPaint}
                />
              </div>
              <div
                className={[
                  'grid gap-1 text-[13px] leading-[18px] font-medium',
                  'text-[var(--sniptale-color-text-secondary)]',
                ].join(' ')}
              >
                <span>{cssLabel}</span>
                <SettingsDraftTextarea
                  label={cssLabel}
                  disabled={saving}
                  invalid={canonicalCss === null}
                  aria-invalid={canonicalCss === null}
                  aria-describedby={canonicalCss === null ? cssErrorId : undefined}
                  maxLength={4000}
                  placeholder={cssLabel}
                  onChange={(event) =>
                    setStyle((current) => ({ ...current!, surfaceCss: event.target.value }))
                  }
                  rows={7}
                  value={style.surfaceCss}
                />
              </div>
              {canonicalCss === null ? (
                <p
                  id={cssErrorId}
                  role="alert"
                  className="text-xs text-[var(--sniptale-color-danger)]"
                >
                  {translate('content.callout.surfaceStyle.cssInvalid')}
                </p>
              ) : null}
            </div>
          </ProductModalBody>
          <ProductModalFooter compact>
            <ProductActionButton compact disabled={saving} onClick={requestClose} tone="secondary">
              {translate('common.actions.cancel')}
            </ProductActionButton>
            <ProductActionButton
              compact
              disabled={saving || !name.trim() || canonicalCss === null}
              onClick={() => void save()}
              tone="primary"
            >
              {translate('common.actions.save')}
            </ProductActionButton>
          </ProductModalFooter>
        </>
      )}
    </SettingsEditorDialog>
  );
}
