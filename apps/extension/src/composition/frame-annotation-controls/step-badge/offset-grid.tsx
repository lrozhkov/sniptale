import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';

import {
  ProductGlassArrowGrid,
  ProductGlassDimMarker,
  ProductGlassIconButton,
} from '@sniptale/ui/product-glass-controls';
import { translate } from '../../../platform/i18n';

const COMPACT_OFFSET_BUTTON_STYLE = { height: 26, width: 26 } as const;
const COMPACT_OFFSET_GRID_STYLE = {
  gap: 3,
  gridTemplateColumns: 'repeat(3, 26px)',
  gridTemplateRows: 'repeat(3, 26px)',
} as const;

export function StepBadgePopoverOffsetGrid(props: {
  onOffsetToggle: (direction: 'up' | 'down' | 'left' | 'right') => void;
  selectedOffsets: string[];
}) {
  return (
    <ProductGlassArrowGrid style={COMPACT_OFFSET_GRID_STYLE}>
      <span />
      <ProductGlassIconButton
        onClick={() => props.onOffsetToggle('up')}
        style={COMPACT_OFFSET_BUTTON_STYLE}
        title={translate('content.stepBadge.offsetUp')}
        active={props.selectedOffsets.includes('up')}
      >
        <ArrowUp size={13} />
      </ProductGlassIconButton>
      <span />
      <ProductGlassIconButton
        onClick={() => props.onOffsetToggle('left')}
        style={COMPACT_OFFSET_BUTTON_STYLE}
        title={translate('content.stepBadge.offsetLeft')}
        active={props.selectedOffsets.includes('left')}
      >
        <ArrowLeft size={13} />
      </ProductGlassIconButton>
      <ProductGlassDimMarker className="sniptale-step-badge-dim-marker">±</ProductGlassDimMarker>
      <ProductGlassIconButton
        onClick={() => props.onOffsetToggle('right')}
        style={COMPACT_OFFSET_BUTTON_STYLE}
        title={translate('content.stepBadge.offsetRight')}
        active={props.selectedOffsets.includes('right')}
      >
        <ArrowRight size={13} />
      </ProductGlassIconButton>
      <span />
      <ProductGlassIconButton
        onClick={() => props.onOffsetToggle('down')}
        style={COMPACT_OFFSET_BUTTON_STYLE}
        title={translate('content.stepBadge.offsetDown')}
        active={props.selectedOffsets.includes('down')}
      >
        <ArrowDown size={13} />
      </ProductGlassIconButton>
      <span />
    </ProductGlassArrowGrid>
  );
}
