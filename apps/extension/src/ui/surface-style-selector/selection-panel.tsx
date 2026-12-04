import { SegmentedRow } from '../compact-inspector-controls';
import { useRef, useState } from 'react';
import type { SurfaceStyle } from '@sniptale/runtime-contracts/highlighter/surface-style';
import { translate } from '../../platform/i18n';
import { CompactPaintSelector } from '../paint-selector';
import type { useSurfaceStyleSelectorController } from './controller';
import { SurfaceStylePresetGrid } from './preset-grid';
import type { SurfaceStyleSelectorProps } from './types';

type SurfaceStyleSelectorController = ReturnType<typeof useSurfaceStyleSelectorController>;
export function SurfaceStyleSelectionPanel(props: {
  controller: SurfaceStyleSelectorController;
  selector: SurfaceStyleSelectorProps;
}) {
  const { controller, selector } = props;
  const [mode, setMode] = useState<'color' | 'surface'>(() =>
    controller.state.active ? 'surface' : 'color'
  );
  const paintStartRef = useRef<SurfaceStyle | null>(null);

  return (
    <>
      <div className="min-w-0">
        <SegmentedRow
          value={mode}
          ariaLabel={translate('content.callout.surfaceStyle.backgroundType')}
          columns={2}
          options={[
            { value: 'color', label: translate('content.callout.surfaceStyle.color') },
            { value: 'surface', label: translate('content.callout.surfaceStyle.surface') },
          ]}
          onChange={setMode}
        />
      </div>
      <div className="min-w-0">
        {mode === 'color' ? (
          <CompactPaintSelector
            label={translate('content.callout.surfaceStyle.color')}
            palette={selector.palette ?? []}
            title={translate('content.callout.surfaceStyle.color')}
            value={controller.state.draft.fillPaint}
            onOpenChange={(open) => {
              if (open) paintStartRef.current = structuredClone(selector.value);
              else paintStartRef.current = null;
            }}
            onPreviewChange={(fillPaint) => {
              selector.onChange({ fillPaint, surfaceCss: '' });
            }}
            onPreviewReset={() => {
              if (paintStartRef.current) selector.onChange(paintStartRef.current);
            }}
            onChange={(fillPaint) => {
              selector.onChange({ fillPaint, surfaceCss: '' });
            }}
          />
        ) : (
          <SurfaceStylePresetGrid
            actions={selector.actions}
            draft={controller.state.draft}
            name={controller.state.name}
            selectionOnly
            onDraftChange={(surface) => {
              selector.onChange(surface);
            }}
            presets={selector.presets}
          />
        )}
      </div>
    </>
  );
}
