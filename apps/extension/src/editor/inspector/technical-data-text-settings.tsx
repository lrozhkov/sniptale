import { Type } from 'lucide-react';
import { useRef } from 'react';
import {
  DEFAULT_DRAWING_COLORS,
  DRAWING_TEXT_FONT_FAMILIES,
  DRAWING_TEXT_SIZES,
  resolveDrawingTextFontFamily,
  type DrawingFontFamily,
} from '../../features/drawing/public';
import { translate } from '../../platform/i18n';
import { SegmentedRow } from '../../ui/compact-inspector-controls';
import { DrawingColorOptions, DrawingTextBackgroundOptions } from '../../ui/drawing-tools/options';
import { useEditorStore } from '../state/useEditorStore';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';

const fontLabels: Record<DrawingFontFamily, Parameters<typeof translate>[0]> = {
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

  return (
    <div
      ref={boundaryRef}
      className={quietPickerClassName}
      data-ui="editor.technical-data.text-settings"
    >
      <InspectorParameterRow
        label={translate('editor.compact.font')}
        dataUi="editor.technical-data.font-row"
      >
        <SegmentedRow<DrawingFontFamily>
          ariaLabel={translate('editor.compact.font')}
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
