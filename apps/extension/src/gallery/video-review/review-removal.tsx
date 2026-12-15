import {
  createContext,
  useContext,
  useCallback,
  useState,
  useRef,
  useLayoutEffect,
  type ReactNode,
} from 'react';
import { ProductConfirmDialog } from '@sniptale/ui/product-feedback/confirm-dialog';
import { equalAdvancedContentValue } from '../../features/video/review/document';
import { translate } from '../../platform/i18n';
import { formatPreciseTime } from '../../composition/library-preview/time-format';
import type { ReviewDocument, ReviewSelection } from '../../features/video/review/types';
import { reviewFocusLabel } from './track-items';
import { quickEditFocusType } from '../../features/video/review/advanced/focus-layout';

type Content = ReviewDocument['advancedContent'];
type Request = (
  selections: readonly ReviewSelection[],
  perform: (valid: () => boolean) => void
) => boolean;
const Removal = createContext<Request>((_, perform) => {
  perform(() => true);
  return true;
});

export function useReviewRemoval() {
  return useContext(Removal);
}

function reviewRemovalDependents(content: Content, selections: readonly ReviewSelection[]) {
  const graphics = new Set<string>(),
    shots = new Set<string>(),
    links = new Set<string>();
  for (const selection of selections) {
    if (selection.kind === 'annotation-effect') graphics.add(selection.id);
    if (selection.kind === 'zoom') shots.add(selection.id);
    if (selection.kind === 'zoom-link') links.add(selection.id);
  }
  const titles = graphics.size
    ? (content.annotationEffects?.textClips?.filter(
        (c) => c.parent && graphics.has(c.parent.id) && !graphics.has(c.id)
      ) ?? [])
    : [];
  const cameras = shots.size
    ? content.zoom.regions.filter(
        (r) => r.linkTo && shots.has(r.linkTo) && !shots.has(r.id) && !links.has(r.id)
      )
    : [];
  return { titles, cameras };
}

type Source = { read?: () => Content; check?: () => void };
const RemovalSource = createContext<Source | null>(null);

/** Include edits that the advanced content writer has not published yet. */
export function useReviewRemovalSource(read: () => Content) {
  const source = useContext(RemovalSource);
  useLayoutEffect(() => {
    if (!source) return;
    source.read = read;
    return () => {
      delete source.read;
    };
  }, [read, source]);
  useLayoutEffect(() => {
    source?.check?.();
  });
}

type Pending = {
  valid: () => boolean;
  perform: Parameters<Request>[1];
  items: ReturnType<typeof reviewRemovalDependents>;
};

export function ReviewRemovalProvider({
  session,
  children,
}: {
  session: {
    getSnapshot(): { document: ReviewDocument };
    subscribe(listener: () => void): () => void;
  };
  children: ReactNode;
}) {
  const source = useRef<Source>({}).current;
  const [pending, setPending] = useState<Pending | null>(null);
  useLayoutEffect(() => {
    if (!pending) return;
    const check = () => {
      if (!pending.valid()) setPending(null);
    };
    source.check = check;
    const stop = session.subscribe(check);
    check();
    return () => {
      delete source.check;
      stop();
    };
  }, [pending, source, session]);
  const request = useCallback<Request>(
    (selection, perform) => {
      const { document } = session.getSnapshot();
      const content = source.read?.() ?? document.advancedContent;
      const items = reviewRemovalDependents(content, selection);
      if (!items.titles.length && !items.cameras.length) {
        perform(() => {
          const latest = reviewRemovalDependents(
            source.read?.() ?? session.getSnapshot().document.advancedContent,
            selection
          );
          return !latest.titles.length && !latest.cameras.length;
        });
        return true;
      }
      // Publishing the exact draft shown to the user is not a competing edit.
      let accepted = document;
      const valid = () => {
        const next = session.getSnapshot().document;
        if (!equalAdvancedContentValue(source.read?.() ?? next.advancedContent, content))
          return false;
        if (next === accepted) return true;
        if (
          accepted !== document ||
          document.advancedContent === content ||
          !equalAdvancedContentValue(next, { ...document, advancedContent: content })
        )
          return false;
        accepted = next;
        return true;
      };
      setPending({ valid, perform, items });
      return false;
    },
    [session, source]
  );
  return (
    <RemovalSource.Provider value={source}>
      <Removal.Provider value={request}>
        {children}
        {pending && (
          <ProductConfirmDialog
            dialogClassName="sniptale-compact-workspace"
            title={translate('gallery.videoReview.unlinkTitle')}
            message={
              <>
                {translate('gallery.videoReview.unlinkMessage')}
                {pending.items.titles.map((t) => (
                  <span className="block truncate" key={'title:' + t.id}>
                    {formatPreciseTime(t.start).slice(0, -2)} ·{' '}
                    {t.text.trim() || translate('gallery.videoReview.annotationText')}
                  </span>
                ))}
                {pending.items.cameras.map((r) => (
                  <span className="block" key={'camera:' + r.id}>
                    {formatPreciseTime(r.start).slice(0, -2)} ·{' '}
                    {reviewFocusLabel(quickEditFocusType(r))}
                  </span>
                ))}
              </>
            }
            confirmText={translate('gallery.videoReview.unlinkConfirm')}
            cancelText={translate('common.actions.cancel')}
            onCancel={() => setPending(null)}
            onConfirm={() => {
              const valid = pending.valid;
              setPending(null);
              if (valid()) pending.perform(valid);
            }}
          />
        )}
      </Removal.Provider>
    </RemovalSource.Provider>
  );
}
