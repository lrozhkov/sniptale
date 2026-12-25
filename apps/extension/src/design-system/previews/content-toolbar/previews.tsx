import { useState } from 'react';
import { MoveHorizontal, MousePointer2, Highlighter, RotateCcw, X } from 'lucide-react';

import {
  DesignSystemFloatingPreviewFrame,
  designSystemPreview,
  type DesignSystemVariantPreview,
} from '../support/provider';
import {
  ContentToolbarButton,
  ContentToolbarDivider,
  ContentToolbarDragHandle,
  ContentToolbarGroup,
  ContentToolbarShell,
  ContentToolbarSpacer,
} from '@sniptale/ui/content-toolbar';

const TOOLBAR_PREVIEW_STYLE = {
  position: 'relative',
  top: 'auto',
  left: 'auto',
} as const;

interface ToolbarPreviewCopy {
  close: string;
  cursor: string;
  highlight: string;
  reset: string;
}

function Toolbar({ copy }: { copy: ToolbarPreviewCopy }) {
  const [highlight, setHighlight] = useState(true);
  const [open, setOpen] = useState(true);
  const [offset, setOffset] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  if (!open)
    return (
      <ContentToolbarButton title={copy.highlight} onClick={() => setOpen(true)}>
        <Highlighter size={16} />
      </ContentToolbarButton>
    );
  return (
    <ContentToolbarShell
      keyboardNavigation
      dragging={drag !== null}
      data-display-mode="horizontal"
      className="sniptale-content-toolbar-adopted"
      style={{ ...TOOLBAR_PREVIEW_STYLE, width: 'min(100%, 256px)', left: offset }}
    >
      <ContentToolbarDragHandle
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrag(event.clientX - offset);
        }}
        onPointerMove={(event) => {
          const bar = event.currentTarget.parentElement;
          if (drag === null || !bar?.parentElement) return;
          const limit = Math.max(0, (bar.parentElement.clientWidth - bar.offsetWidth) / 2);
          setOffset(Math.max(-limit, Math.min(limit, event.clientX - drag)));
        }}
        onLostPointerCapture={() => setDrag(null)}
      >
        <MoveHorizontal size={16} />
      </ContentToolbarDragHandle>
      <ContentToolbarGroup>
        <ContentToolbarButton
          title={copy.cursor}
          aria-pressed={!highlight}
          onClick={() => setHighlight(false)}
        >
          <MousePointer2 size={16} />
        </ContentToolbarButton>
        <ContentToolbarButton
          title={copy.highlight}
          aria-pressed={highlight}
          onClick={() => setHighlight(true)}
        >
          <Highlighter size={16} />
        </ContentToolbarButton>
      </ContentToolbarGroup>
      <ContentToolbarDivider />
      <ContentToolbarButton
        tone="danger"
        title={copy.reset}
        onClick={() => {
          setHighlight(false);
          setOffset(0);
        }}
      >
        <RotateCcw size={16} />
      </ContentToolbarButton>
      <ContentToolbarSpacer />
      <ContentToolbarButton
        tone="close"
        title={copy.close}
        onClick={() => {
          setOffset(0);
          setOpen(false);
        }}
      >
        <X size={16} />
      </ContentToolbarButton>
    </ContentToolbarShell>
  );
}

export function buildToolbarShellPreview(copy: ToolbarPreviewCopy): DesignSystemVariantPreview {
  return designSystemPreview(
    'shared.ui.content-toolbar',
    'shell',
    <DesignSystemFloatingPreviewFrame minHeight={120}>
      <Toolbar copy={copy} />
    </DesignSystemFloatingPreviewFrame>
  );
}
