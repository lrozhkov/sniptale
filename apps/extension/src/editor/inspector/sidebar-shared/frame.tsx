import React from 'react';
import { Link2 } from 'lucide-react';
import type { EditorFrameSettings } from '../../../features/editor/document/types';
import { translate } from '../../../platform/i18n';
import { DimensionLink } from '../../../ui/compact-inspector-controls/linked-dimensions';
import { OptionRow } from '../../../ui/compact-inspector-controls/row-controls';

export function getAspectRatio(width: number, height: number): number | null {
  if (width <= 0 || height <= 0) {
    return null;
  }

  return width / height;
}

export function updateLockedDraft(
  current: { width: number; height: number },
  field: 'width' | 'height',
  nextValue: number,
  keepAspect: boolean,
  aspectRatio: number | null
): { width: number; height: number } {
  const safeValue = Math.max(1, Math.round(nextValue));
  if (!keepAspect || !aspectRatio || aspectRatio <= 0) {
    return { ...current, [field]: safeValue };
  }

  if (field === 'width') {
    return { width: safeValue, height: Math.max(1, Math.round(safeValue / aspectRatio)) };
  }

  return { width: Math.max(1, Math.round(safeValue * aspectRatio)), height: safeValue };
}

export function getFramePaddingSummary(frame: EditorFrameSettings): string {
  return [frame.paddingTop, frame.paddingRight, frame.paddingBottom, frame.paddingLeft].join(' / ');
}

type AspectToggleProps = {
  checked: boolean;
  compact?: boolean;
  onClick: () => void;
};

function CompactAspectToggle({ checked, onClick }: AspectToggleProps) {
  return (
    <DimensionLink
      locked={checked}
      lockLabel={translate('editor.compact.keepAspectRatio')}
      lockDataUi="editor.size-controls.aspect-toggle"
      onToggleLock={onClick}
    />
  );
}

function FullAspectToggle({ checked, onClick }: AspectToggleProps) {
  return (
    <OptionRow
      active={checked}
      label={translate('editor.compact.keepAspectRatio')}
      icon={<Link2 size={16} aria-hidden />}
      value={translate(checked ? 'editor.compact.linked' : 'editor.compact.unlocked')}
      onToggle={onClick}
    />
  );
}

export const AspectToggle: React.FC<AspectToggleProps> = (props) =>
  props.compact ? <CompactAspectToggle {...props} /> : <FullAspectToggle {...props} />;
