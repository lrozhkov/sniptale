import { useState } from 'react';
import { Sun } from 'lucide-react';
import './appearance-panel.css';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ReviewInspectorDetailDrawer } from '../../../ui/preset-drawer/drawer';
import { InspectorSurface } from '../../../ui/compact-inspector-controls/layout';
import { SegmentedRow } from '../../../ui/compact-inspector-controls';
import { translate } from '../../../platform/i18n';
import { NumericRow, ColorField } from '../../chrome/ui';
import type { EditorVectorDefinition } from '../../../features/editor/document/vector-element';
import {
  createEditorIconAppearance,
  getEditorVectorPresentation,
  type EditorIconAppearance,
} from './presentation';

const message = (
  key: keyof (typeof import('../../../platform/i18n/catalogs/en.json'))['editor']['elements']
) => translate(`editor.elements.${key}`);

function AppearanceParameters({
  draft,
  definition,
  patch,
  onPreset,
}: {
  draft: EditorIconAppearance;
  definition: EditorVectorDefinition | undefined;
  patch(value: Partial<EditorIconAppearance>): void;
  onPreset(value: EditorIconAppearance): void;
}) {
  const isPreset = (dark: boolean) => {
    const preset = createEditorIconAppearance(dark);
    return (
      draft.background === preset.background &&
      draft.ink === preset.ink &&
      draft.opacity === preset.opacity &&
      draft.strokeScale === preset.strokeScale &&
      Object.keys(draft.colors).length === 0
    );
  };
  const colors = definition?.slots ?? [];
  const presentation = definition ? getEditorVectorPresentation(definition, draft) : null;
  return (
    <div className="min-w-0 space-y-3">
      <div className="editor-elements-appearance-preview-controls">
        <SegmentedRow
          ariaLabel={message('appearance')}
          columns={2}
          value={isPreset(false) ? 'light' : isPreset(true) ? 'dark' : ''}
          options={[
            { value: 'light', label: message('lightPreset') },
            { value: 'dark', label: message('darkPreset') },
          ]}
          onChange={(preset) => onPreset(createEditorIconAppearance(preset === 'dark'))}
        />
        <div
          data-ui="editor.elements.appearance-preview"
          className={[
            'editor-elements-appearance-preview flex h-24 items-center justify-center rounded-[4px] border',
            'border-[var(--sniptale-color-border-soft)]',
          ].join(' ')}
          style={{ backgroundColor: draft.background }}
        >
          {presentation ? (
            <img src={presentation.previewUrl} alt="" className="h-16 w-16 object-contain" />
          ) : (
            <Sun
              aria-hidden="true"
              size={36}
              style={{
                color: draft.ink,
                opacity: draft.opacity,
                strokeWidth: 2 * draft.strokeScale,
              }}
            />
          )}
        </div>
      </div>
      <InspectorSurface
        className="sniptale-parameter-stack"
        onKeyDown={(event) => {
          const owner = event.currentTarget.ownerDocument;
          if (
            event.key === 'Enter' &&
            event.defaultPrevented &&
            event.target instanceof HTMLInputElement &&
            owner.activeElement === owner.body
          ) {
            event.currentTarget
              .closest('[data-ui="editor.elements.appearance"]')
              ?.querySelector<HTMLButtonElement>('[data-ui="editor.elements.appearance-apply"]')
              ?.focus({ preventScroll: true });
          }
        }}
      >
        <ColorField
          label={message('previewBackground')}
          title={message('previewBackground')}
          triggerVariant="value"
          value={draft.background}
          allowTransparent={false}
          paletteInPicker
          onChange={(background) => patch({ background })}
        />
        <ColorField
          label={message('iconInk')}
          title={message('iconInk')}
          triggerVariant="value"
          value={draft.ink}
          allowTransparent={false}
          paletteInPicker
          onChange={(ink) => patch({ ink })}
        />
        {colors.length > 1
          ? colors.map((slot, index) => (
              <ColorField
                key={slot.id}
                label={message('paletteSlot').replace('{index}', String(index + 1))}
                title={message('paletteSlot').replace('{index}', String(index + 1))}
                triggerVariant="value"
                value={
                  draft.colors[slot.originalColor] ??
                  presentation?.colors[slot.id] ??
                  slot.originalColor
                }
                allowTransparent={false}
                paletteInPicker
                onChange={(color) =>
                  patch({ colors: { ...draft.colors, [slot.originalColor]: color } })
                }
              />
            ))
          : null}
        <NumericRow
          appearance="plain"
          rangePresentation="field"
          label={message('opacity')}
          value={draft.opacity * 100}
          min={0}
          max={100}
          precision={0}
          unit="%"
          enterBehavior="blur"
          scrub={{ min: 0, max: 100, step: 1 }}
          onPreviewValue={(value) => patch({ opacity: value / 100 })}
          onCommitValue={(value) => patch({ opacity: value / 100 })}
        />
        <NumericRow
          appearance="plain"
          label={message('strokeScale')}
          disabled={Boolean(definition && !definition.capabilities.strokeScale)}
          value={draft.strokeScale}
          min={0.01}
          max={100}
          precision={2}
          step={0.1}
          unit="x"
          enterBehavior="blur"
          onPreviewValue={(strokeScale) => patch({ strokeScale })}
          onCommitValue={(strokeScale) => patch({ strokeScale })}
        />
      </InspectorSurface>
    </div>
  );
}

/** A disposable appearance draft never changes artwork or document history before Apply. */
export function EditorIconAppearancePanel(props: {
  restoreFocus(): HTMLElement | null;
  value: EditorIconAppearance;
  definition: EditorVectorDefinition | undefined;
  onApply(value: EditorIconAppearance): void;
  onClose(): void;
}) {
  const [draft, setDraft] = useState(props.value);
  const patch = (value: Partial<EditorIconAppearance>) =>
    setDraft((previous) => ({ ...previous, ...value }));
  return (
    <ReviewInspectorDetailDrawer
      role="dialog"
      title={message('appearance')}
      backLabel={message('backToIcons')}
      dataUi="editor.elements.appearance"
      onBack={props.onClose}
      onRelease={props.onClose}
      restoreFocus={props.restoreFocus}
      restoreOnRemoval
      footer={
        <>
          <ProductActionButton compact tone="secondary" onClick={props.onClose}>
            {message('cancel')}
          </ProductActionButton>
          <ProductActionButton
            compact
            tone="primary"
            data-ui="editor.elements.appearance-apply"
            className="review-preset-footer-apply"
            onClick={() => props.onApply(draft)}
          >
            {message('applyAppearance')}
          </ProductActionButton>
        </>
      }
    >
      <AppearanceParameters
        draft={draft}
        definition={props.definition}
        patch={patch}
        onPreset={setDraft}
      />
    </ReviewInspectorDetailDrawer>
  );
}
