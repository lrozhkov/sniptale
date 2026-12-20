import { ArrowLeft } from 'lucide-react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { SearchField } from '../../ui/compact-inspector-controls';
import { translate } from '../../platform/i18n';
import { ReviewPresetDrawerOverlay } from './preset-drawer';

type Props = {
  title: string;
  anchor: HTMLElement | null;
  query: string;
  onQuery(query: string): void;
  viewId: string;
  onViewChange(id: string): void;
  options: { value: string; label: string; group?: string }[];
  microphone?: boolean | undefined;
  onClose(): void;
  onBack?: (() => void) | undefined;
  confirming?: boolean | undefined;
  children: ReactNode;
  step: ReactNode;
};

/** Keep the listing mounted behind the confirmation so Back retains the search and scroll. */
export function ReviewSequenceLibrary(props: Props) {
  return (
    <ReviewPresetDrawerOverlay restoreFocus={() => props.anchor} onRelease={props.onClose}>
      {({ containerRef, markRestoreFocus, onBlur }) => {
        function back() {
          if (props.step) props.onBack?.();
          else {
            markRestoreFocus();
            props.onClose();
          }
        }
        return (
          <section
            ref={containerRef}
            className="review-preset-drawer min-h-0 overflow-hidden"
            aria-label={props.title}
            data-ui="gallery.videoReview.sequenceLibrary"
            onBlur={onBlur}
            onKeyDown={(event) => {
              if (
                event.defaultPrevented ||
                event.nativeEvent.isComposing ||
                !(event.target instanceof Node) ||
                !event.currentTarget.contains(event.target)
              )
                return;
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                back();
              }
            }}
          >
            <SequenceLibraryBody {...props} back={back} />
          </section>
        );
      }}
    </ReviewPresetDrawerOverlay>
  );
}

function SequenceLibraryBody(props: Props & { back(): void }) {
  const search = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const selected = !!props.step;
  useLayoutEffect(() => {
    (selected ? back.current : search.current)?.focus({ preventScroll: true });
  }, [selected]);
  const backLabel = translate('gallery.videoReview.startBack');
  const label = translate(
    props.microphone
      ? 'gallery.videoReview.musicSearch'
      : 'gallery.videoReview.presentationSearchVideo'
  );
  return (
    <>
      <header className="review-preset-header">
        <ContentToolbarButton
          tone="utility"
          size="compact"
          type="button"
          className="review-preset-apply"
          ref={back}
          aria-label={backLabel}
          title={backLabel}
          onClick={props.back}
          disabled={props.confirming}
        >
          <ArrowLeft size={16} aria-hidden />
        </ContentToolbarButton>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{props.title}</h2>
      </header>
      <div className={selected ? 'hidden' : 'contents'} inert={selected}>
        <div className="review-preset-chrome">
          <div className="review-preset-tools">
            <SearchField
              dataUi="gallery.videoReview.presentationLibrary.search"
              label={label}
              placeholder={label}
              value={props.query}
              inputRef={search}
              disableTextAssistance
              onChange={props.onQuery}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown' || event.nativeEvent.isComposing) return;
                const first = results.current?.querySelector<HTMLButtonElement>('button:enabled');
                if (!first) return;
                event.preventDefault();
                first.focus();
              }}
            />
          </div>
          {props.options.length > 1 ? (
            <div className="review-preset-tools">
              <ProductSelect
                dataUi="gallery.videoReview.presentationLibrary.filter"
                aria-label={translate('settings.editor.backgrounds.filter')}
                controlSize="sm"
                options={props.options}
                value={props.viewId}
                onChange={props.onViewChange}
              />
            </div>
          ) : null}
        </div>
        <div ref={results} className="flex min-h-0 flex-1 [&>div]:p-2">
          {props.children}
        </div>
      </div>
      {props.step}
    </>
  );
}
