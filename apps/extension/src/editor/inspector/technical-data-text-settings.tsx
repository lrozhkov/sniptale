import { Type } from 'lucide-react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import {
  DEFAULT_DRAWING_COLORS,
  DRAWING_TEXT_FONT_FAMILIES,
  DRAWING_TEXT_SIZES,
  resolveDrawingTextFontFamily,
  type DrawingFontFamily,
} from '../../features/drawing/public';
import { translate } from '../../platform/i18n';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { FontField } from '../../ui/font-field';
import { DrawingColorOptions, DrawingTextBackgroundOptions } from '../../ui/drawing-tools/options';
import { useEditorStore } from '../state/useEditorStore';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';

const fontLabels: Record<
  (typeof DRAWING_TEXT_FONT_FAMILIES)[number],
  Parameters<typeof translate>[0]
> = {
  sans: 'content.toolbar.drawingTextFontSans',
  serif: 'content.toolbar.drawingTextFontSerif',
  mono: 'content.toolbar.drawingTextFontMono',
  handwritten: 'content.toolbar.drawingTextFontHandwritten',
};

const fontPreview = 'Aa';
const quietPickerClassName = [
  'sniptale-parameter-stack pb-1',
  "[&_[data-ui='shared.ui.color-selector.trigger']]:!border-transparent",
  "[&_[data-ui='shared.ui.color-selector.trigger']]:!shadow-none",
].join(' ');
const compactBackgroundPalette = [
  "[&_[data-ui='content.toolbar.drawing-options.quick-colors']]:!w-[88px]",
  "[&_[data-ui='content.toolbar.drawing-options.quick-colors']]:!gap-0.5",
].join(' ');

export function EditorTechnicalDataTextSettings() {
  const boundaryRef = useRef<HTMLDivElement>(null);
  const settings = useEditorStore((state) => state.technicalDataTextSettings);
  const updateSettings = useEditorStore((state) => state.updateTechnicalDataTextSettings);
  const [nameSlot, setNameSlot] = useState<HTMLSpanElement | null>(null);
  const custom = isLibraryFont(settings.fontFamily);
  const label = translate('editor.compact.font');

  return (
    <div
      ref={boundaryRef}
      className={quietPickerClassName}
      data-ui="editor.technical-data.text-settings"
    >
      <InspectorParameterRow
        label={label}
        labelAccessory={custom ? <span ref={setNameSlot} className="inline-flex" /> : null}
        dataUi="editor.technical-data.font-row"
      >
        <FontField
          editor="image"
          value={settings.fontFamily}
          text=""
          label={label}
          onChange={(fontFamily) => updateSettings({ fontFamily })}
        >
          {(name) => (
            <>
              {custom &&
                nameSlot &&
                createPortal(
                  <span className="max-w-14 truncate" title={name}>
                    {name}
                  </span>,
                  nameSlot
                )}
              <SegmentedRow<DrawingFontFamily>
                ariaLabel={custom ? `${label} · ${name}` : label}
                columns={4}
                value={settings.fontFamily}
                onChange={(fontFamily) => updateSettings({ fontFamily })}
                options={DRAWING_TEXT_FONT_FAMILIES.map((fontFamily) => ({
                  value: fontFamily,
                  label: translate(fontLabels[fontFamily]),
                  icon: (
                    <span
                      aria-hidden="true"
                      style={{ fontFamily: resolveDrawingTextFontFamily(fontFamily) }}
                    >
                      {fontPreview}
                    </span>
                  ),
                }))}
              />
            </>
          )}
        </FontField>
      </InspectorParameterRow>
      <InspectorParameterRow
        label={translate('content.toolbar.drawingTextSize')}
        dataUi="editor.technical-data.size-row"
      >
        <SegmentedRow
          ariaLabel={translate('content.toolbar.drawingTextSize')}
          columns={3}
          value={String(settings.fontSize)}
          onChange={(value) => updateSettings({ fontSize: Number(value) })}
          options={DRAWING_TEXT_SIZES.map((fontSize) => ({
            value: String(fontSize),
            label: String(fontSize),
            description: `${fontSize}px`,
          }))}
        />
      </InspectorParameterRow>
      <InspectorParameterRow label={translate('content.toolbar.drawingTextColor')}>
        <DrawingColorOptions
          colors={DEFAULT_DRAWING_COLORS}
          floatingBoundaryRef={boundaryRef}
          floatingPlacement="auto"
          label={translate('content.toolbar.drawingTextColor')}
          value={settings.color}
          onSelect={(color) => updateSettings({ color })}
          icon={Type}
        />
      </InspectorParameterRow>
      <InspectorParameterRow
        label={translate('editor.compact.technicalDataBackground')}
        className={compactBackgroundPalette}
      >
        <DrawingTextBackgroundOptions
          colors={DEFAULT_DRAWING_COLORS}
          floatingBoundaryRef={boundaryRef}
          floatingPlacement="auto"
          value={settings.backgroundColor}
          vertical={false}
          onChange={(backgroundColor) => updateSettings({ backgroundColor })}
        />
      </InspectorParameterRow>
    </div>
  );
}
