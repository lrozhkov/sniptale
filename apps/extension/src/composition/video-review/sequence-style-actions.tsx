import { sameSequenceLayout } from './use-sequence';
import { useContext, useState } from 'react';
import { SplitSquareHorizontal, SquareDashed } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import {
  ProductModal,
  ProductModalBody,
  ProductModalFooter,
  ProductModalHeader,
} from '@sniptale/ui/product-modal';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../library-preview/time-format';
import type { ReviewCommandContext } from './command-context';
import { ReviewButton, reviewTextButtonClassName } from './controls';
import { SequenceControlsContext } from './sequence-controls';

type Section = { start: number; end: number };

function replaceSection(
  style: Section,
  range: Section | null | undefined,
  time: number | null | undefined
): Section | null {
  const start = Math.max(style.start, range?.start ?? time ?? style.start);
  const end = Math.min(style.end, range?.end ?? style.end);
  return start < end && (start > style.start || end < style.end) ? { start, end } : null;
}

export function SequenceStyleActions({
  id,
  select,
  disabled,
}: {
  id: string;
  select: (id: string) => void;
  disabled: boolean;
}) {
  const controls = useContext(SequenceControlsContext);
  const [dialog, setDialog] = useState<{
    section: Section;
    context: ReviewCommandContext;
    anchor: HTMLButtonElement;
  } | null>(null);
  const track = controls?.track;
  const style = track?.styles.find((item) => item.id === id);
  if (!controls || !track || !style) return null;
  const split = translate('gallery.videoReview.sequenceSplitStyle');
  const replace = translate('gallery.videoReview.sequenceReplaceStyle');
  const blocked = disabled || controls.blocked || track.locked;
  const inside = (time: number) => style.start < time && time < style.end;
  const section = replaceSection(style, controls.range, controls.time);
  const close = () => {
    const anchor = dialog?.anchor;
    const editor = anchor?.closest<HTMLElement>('[data-ui="gallery.videoReview.dialog"]');
    setDialog(null);
    if (!anchor || !editor) return;
    const doc = anchor.ownerDocument;
    doc.defaultView?.requestAnimationFrame(() => {
      if (!editor.isConnected || (doc.activeElement !== doc.body && doc.activeElement !== editor))
        return;
      const fallback = editor.querySelector<HTMLElement>(
        '[data-ui="gallery.videoReview.timePlane"]'
      );
      (anchor.isConnected && !anchor.disabled ? anchor : fallback)?.focus({ preventScroll: true });
    });
  };
  function open(anchor: HTMLButtonElement) {
    const context = controls?.commands.capture();
    if (!context || !style) return;
    const range =
      context.playbackRange?.result ??
      context.playbackRange ??
      (context.timelineSelection.kind === 'range' ? context.timelineSelection : null);
    const next = replaceSection(style, range, context.position.resultTime);
    if (next) setDialog({ context, section: next, anchor });
  }
  return (
    <>
      <ReviewButton
        label={split}
        disabled={blocked || !inside(controls.time)}
        className={`${reviewTextButtonClassName} !w-full justify-start`}
        onClick={() => {
          const time = controls.commands.capture()?.position.resultTime;
          if (time != null && inside(time))
            controls.apply({ kind: 'split-style', trackId: track.id, styleId: id, time });
        }}
      >
        <SplitSquareHorizontal size={16} aria-hidden="true" />
        <span>{split}</span>
      </ReviewButton>
      <ReviewButton
        label={replace}
        disabled={blocked || !section}
        className={`${reviewTextButtonClassName} !w-full justify-start`}
        onClick={(event) => open(event.currentTarget)}
      >
        <SquareDashed size={16} aria-hidden="true" />
        <span>{replace}</span>
      </ReviewButton>
      {dialog ? (
        <ProductModal
          onClose={close}
          width="min(420px, calc(100vw - 32px))"
          maxHeight="calc(100dvh - 24px)"
          dialogClassName="sniptale-compact-workspace flex min-h-0 flex-col overflow-hidden"
        >
          <ProductModalHeader compact title={replace} />
          <ProductModalBody compact className="overflow-y-auto text-sm">
            {translate('gallery.videoReview.sequenceReplaceStyleRange').replace(
              '{range}',
              formatPreciseTime(dialog.section.start) + '–' + formatPreciseTime(dialog.section.end)
            )}
          </ProductModalBody>
          <ProductModalFooter compact>
            <ProductActionButton tone="secondary" onClick={close}>
              {translate('gallery.videoReview.startBack')}
            </ProductActionButton>
            <ProductActionButton
              disabled={
                blocked || !sameSequenceLayout(dialog.context.document.sequence, controls.sequence)
              }
              onClick={() => {
                const selected = crypto.randomUUID();
                controls.apply(
                  {
                    kind: 'style',
                    trackId: track.id,
                    style: { id: selected, ...dialog.section, appearance: {} },
                    replace: true,
                  },
                  () => select(selected)
                );
                close();
              }}
            >
              {translate('gallery.videoReview.sequenceSeparateStyle')}
            </ProductActionButton>
          </ProductModalFooter>
        </ProductModal>
      ) : null}
    </>
  );
}
