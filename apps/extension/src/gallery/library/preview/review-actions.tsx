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
  primary?: boolean;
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
        data-command-surface={props.primary ? 'field' : undefined}
        className={
          props.primary
            ? 'h-8 w-8 shrink-0 !p-0'
            : 'h-8 w-8 shrink-0 !p-0 text-[var(--sniptale-color-text-secondary)] ' +
              'hover:text-[var(--sniptale-color-text-primary)]'
        }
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
  const primary = !name && !create;
  const { openTab, status } = useReviewTab(id, create);
  return (
    <>
      <ReviewActionPair
        openTab={openTab}
        pending={status === 'pending'}
        name={name}
        primary={primary}
      >
        <ProductActionButton
          compact
          tone={primary ? 'primary' : 'secondary'}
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
          aria-busy={status === 'pending'}
          title={name}
          onClick={() => onOpen(id)}
        >
          <Clapperboard className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className={name ? 'min-w-0 flex-1' : 'min-w-0'}>
            <span className="block truncate">
              {name ??
                translate(
                  create ? 'videoEditor.app.newProjectAction' : 'gallery.preview.openReview'
                )}
            </span>
            {detail && (
              <span className="block text-xs text-[var(--sniptale-color-text-secondary)]">
                {detail}
              </span>
            )}
          </span>
        </ProductActionButton>
      </ReviewActionPair>
      {status === 'failed' ? (
        <p role="alert" className="px-1 text-xs text-[var(--sniptale-color-danger)]">
          {translate('gallery.preview.reviewTabFailed')}
        </p>
      ) : null}
    </>
  );
}

function useReviewTab(id: string, create: boolean) {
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
  return { openTab, status };
}

export function ReviewTabShortcut({ id }: { id: string }) {
  const { openTab, status } = useReviewTab(id, false);
  if (!canOpenReviewTab()) return null;
  const label = translate('gallery.preview.reviewNewTab');
  return (
    <div className="relative">
      <ProductActionButton
        type="button"
        compact
        tone="secondary"
        data-ui="gallery.videoReview.newTab"
        aria-label={label}
        title={label}
        aria-busy={status === 'pending'}
        aria-disabled={status === 'pending'}
        className="!size-7 !rounded-[4px] !bg-[var(--sniptale-color-surface-panel)] !p-0 shadow-sm
          hover:!bg-[var(--sniptale-color-surface-hover)]"
        onClick={(event) => {
          event.stopPropagation();
          void openTab();
        }}
      >
        <ArrowUpRight size={16} aria-hidden="true" />
      </ProductActionButton>
      {status === 'failed' && (
        <span
          role="alert"
          className="absolute right-0 top-full z-10 mt-1 w-40 rounded p-1 text-xs
          bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-danger)]"
        >
          {translate('gallery.preview.reviewTabFailed')}
        </span>
      )}
    </div>
  );
}
