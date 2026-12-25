import { useState } from 'react';
import type { AppLocale } from '../../../platform/i18n';
import { getSharedPreviewCopy } from '../support/common';
import { ContentSizeTooltip } from '@sniptale/ui/content-size-tooltip';
import type { ContentSizeTooltipProps } from '@sniptale/ui/content-size-tooltip/types';
import {
  DesignSystemFloatingPreviewFrame,
  designSystemPreview,
  type DesignSystemVariantPreview,
} from '../support/provider';

function SizeExample({ locale }: { locale: AppLocale }) {
  const copy = getSharedPreviewCopy(locale);
  const [saved, save] = useState({ width: 640, height: 360, ratio: 640 / 360 });
  const [size, setSize] = useState(saved);
  const resize = (axis: 'width' | 'height', proposal: number | ((before: number) => number)) =>
    setSize((previous) => {
      const value = typeof proposal === 'number' ? proposal : proposal(previous[axis]);
      const { ratio } = previous;
      const horizontal = axis === 'width';
      const limit = horizontal ? 1920 : 1080;
      if (!ratio) return { ...previous, [axis]: Math.min(limit, Math.max(80, value)) };
      const width = Math.max(
        80,
        80 * ratio,
        Math.min(1920, 1080 * ratio, horizontal ? value : value * ratio)
      );
      return { width: Math.round(width), height: Math.round(width / ratio), ratio };
    });
  const props: ContentSizeTooltipProps = {
    copy: {
      widthField: copy.widthField,
      heightField: copy.heightField,
      decreaseWidth: copy.decreaseWidth,
      increaseWidth: copy.increaseWidth,
      decreaseHeight: copy.decreaseHeight,
      increaseHeight: copy.increaseHeight,
      keepAspectRatio: copy.keepAspectRatio,
      cancel: copy.close,
      confirm: copy.apply,
    },
    heightMax: 1080,
    heightMin: 80,
    heightValue: size.height,
    widthValue: size.width,
    widthMax: 1920,
    widthMin: 80,
    maintainAspectRatio: Boolean(size.ratio),
    position: { x: 0, y: 0 },
    onToggleAspectRatio: () =>
      setSize((current) => ({
        ...current,
        ratio: current.ratio ? 0 : current.width / current.height,
      })),
    onCancel: () => setSize(saved),
    onConfirm: () => save(size),
    onWidthChangeRaw: (value) => resize('width', value),
    onWidthChangeCommit: (value) => resize('width', value),
    onHeightChangeRaw: (value) => resize('height', value),
    onHeightChangeCommit: (value) => resize('height', value),
    onWidthDecrease: () => resize('width', (before) => before - 1),
    onWidthIncrease: () => resize('width', (before) => before + 1),
    onHeightDecrease: () => resize('height', (before) => before - 1),
    onHeightIncrease: () => resize('height', (before) => before + 1),
  };
  return <ContentSizeTooltip {...props} />;
}

export function buildContentSizeTooltipSharedPreviews(
  locale: AppLocale
): DesignSystemVariantPreview[] {
  return [
    designSystemPreview(
      'shared.ui.content-size-tooltip',
      'floating',
      <DesignSystemFloatingPreviewFrame minHeight={124}>
        <SizeExample locale={locale} />
      </DesignSystemFloatingPreviewFrame>
    ),
  ];
}
