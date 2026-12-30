import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw } from 'lucide-react';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { translate } from '../../platform/i18n';
import { ReviewButton } from './controls';
import { ReviewHistoryResetChoices } from './history-reset-choices';
import type { ReviewSequence } from '../../features/video/review/montage/model';
import { ReviewOriginalChoices } from './project-sources';
import { isSequenceVideo } from '../../features/video/review/source-identity';

/** Choice, confirmation and submission share one disposable UI owner. */
export function ReviewResetControl(props: {
  busy: boolean;
  cursor: number;
  autosaveEnabled: boolean;
  onStart(): Promise<unknown>;
  sequence?: ReviewSequence | undefined;
  onReset(sourceId?: string): Promise<unknown>;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [picked, setPicked] = useState<string>();
  const sources = props.sequence?.sources.filter(isSequenceVideo);
  const selected = sources?.length === 1 ? sources[0] : sources?.find((item) => item.id === picked);
  const submitting = useRef(false);
  const [returnToOriginal, setReturnToOriginal] = useState(false);
  const target = anchor?.closest('dialog') ?? anchor?.parentElement;
  const close = () => {
    if (!submitting.current) {
      setAnchor(null);
      setConfirming(false);
    }
  };
  const submit = async (action: () => Promise<unknown>) => {
    if (submitting.current || props.busy) return;
    submitting.current = true;
    setPending(true);
    try {
      if ((await action()) !== false) {
        setAnchor(null);
        setConfirming(false);
      }
    } finally {
      submitting.current = false;
      setPending(false);
    }
  };
  return (
    <>
      <ReviewButton
        label={translate('gallery.videoReview.historyReset')}
        className="w-full justify-start [&>span]:gap-2"
        disabled={props.busy}
        aria-haspopup="dialog"
        aria-expanded={anchor !== null}
        onClick={(event) => {
          setReturnToOriginal(false);
          if (anchor) close();
          else setAnchor(event.currentTarget);
        }}
      >
        <RotateCcw size={16} aria-hidden="true" />
        {translate('gallery.videoReview.historyReset')}
      </ReviewButton>
      {anchor && target && !confirming ? (
        <ReviewHistoryResetChoices
          anchor={anchor}
          target={target}
          canStart={props.cursor > 0}
          focusOriginal={returnToOriginal}
          pending={pending || props.busy}
          onClose={close}
          onStart={() => void submit(props.onStart)}
          onOriginal={() => {
            setPicked(undefined);
            setConfirming(true);
          }}
        />
      ) : null}
      {anchor && target && confirming
        ? createPortal(
            <div onKeyDown={(event) => event.stopPropagation()}>
              <ProductConfirmDialog
                dialogClassName="sniptale-compact-workspace"
                title={translate('gallery.videoReview.resetOriginal')}
                message={
                  <>
                    {translate('gallery.videoReview.resetOriginalWarning')}
                    {sources && (
                      <ReviewOriginalChoices
                        sources={sources}
                        selected={selected?.id}
                        disabled={pending || props.busy}
                        onSelect={setPicked}
                      />
                    )}
                    {!props.autosaveEnabled ? (
                      <span className="mt-2 block">
                        {translate('gallery.videoReview.resetOriginalLocalWarning')}
                      </span>
                    ) : null}
                  </>
                }
                confirmText={translate('gallery.videoReview.resetOriginal')}
                cancelText={translate('gallery.videoReview.resetCancel')}
                onCancel={() => {
                  if (!submitting.current) {
                    setReturnToOriginal(true);
                    setConfirming(false);
                  }
                }}
                confirmDisabled={pending || props.busy || (!!sources && !selected)}
                onConfirm={() =>
                  submit(() => (selected ? props.onReset(selected.id) : props.onReset()))
                }
              />
            </div>,
            target
          )
        : null}
    </>
  );
}
