import { useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, Clapperboard } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { translate } from '../../../platform/i18n';
import { openVideoEditorPage } from '../../../platform/navigation/extension-pages';
import { canOpenReviewTab } from '../review-target';

/** Keep the tab action beside its destination, including when a name wraps. */
export function ReviewActionPair(props: {
  children: ReactNode;
  openTab?: (() => Promise<void>) | undefined;
  pending: boolean;
  name?: string | undefined;
}) {
  if (!props.openTab || !canOpenReviewTab()) return props.children;
  const title = translate('gallery.preview.reviewNewTab');
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_32px] items-center gap-1">
      {props.children}
      <ProductActionButton
        compact
        tone="secondary"
        type="button"
        title={title}
        aria-label={props.name ? title + ' · ' + props.name : title}
        data-ui="gallery.videoReview.newTab"
        className="h-8 w-8 !p-0"
        disabled={props.pending}
        onClick={() => void props.openTab?.()}
      >
        <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
      </ProductActionButton>
    </div>
  );
}

export function ReviewProjectActions({
  id,
  name,
  detail,
  create = false,
  onOpen,
}: {
  id: string;
  name?: string;
  detail?: string | undefined;
  create?: boolean;
  onOpen: (projectId: string) => void;
}) {
  const opening = useRef(false);
  const [status, setStatus] = useState<'idle' | 'pending' | 'failed'>('idle');
  async function openTab() {
    if (opening.current) return;
    opening.current = true;
    setStatus('pending');
    try {
      await openVideoEditorPage(create ? { kind: 'media', id } : { kind: 'workspace', id });
      setStatus('idle');
    } catch {
      setStatus('failed');
    } finally {
      opening.current = false;
    }
  }
  return (
    <>
      <ReviewActionPair openTab={openTab} pending={status === 'pending'} name={name}>
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          className={name ? 'gallery-preview-related' : 'gallery-preview-action'}
          data-ui={
            create
              ? 'gallery.videoReview.newFromOriginal'
              : name
                ? 'gallery.videoReview.related'
                : 'gallery.videoReview.enter'
          }
          disabled={status === 'pending'}
          title={name}
          onClick={() => onOpen(id)}
        >
          <Clapperboard className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block truncate">
              {name ??
                translate(
                  create ? 'videoEditor.app.newProjectAction' : 'gallery.preview.openReview'
                )}
            </span>
            {detail && <span className="block text-xs">{detail}</span>}
          </span>
        </ProductActionButton>
      </ReviewActionPair>
      {status === 'failed' ? (
        <p role="alert">{translate('gallery.preview.reviewTabFailed')}</p>
      ) : null}
    </>
  );
}
