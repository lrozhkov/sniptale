import { ArrowLeft, FolderOpen, Film, Image, Grid3X3, Grid2X2, Square } from 'lucide-react';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { MediaSearchTools, type MediaControls } from './media-browser';
import { NativeDrawer } from '@sniptale/ui/product-modal/native-drawer';
import { SearchField } from '../../ui/compact-inspector-controls';
import { translate } from '../../platform/i18n';
import { ReviewButton } from './controls';
import { PresetDrawerHeaderActions, ReviewPresetDrawerOverlay } from './preset-drawer';
import { formatTime } from '../library-preview/time-format';
import { ReviewInspectorSectionNavigation } from './inspector-section-navigation';
import './sequence-library.css';

/** Duration remains readable on top of either light or dark thumbnails. */
export function MediaDuration({ seconds }: { seconds: number | null | undefined }) {
  if (!seconds || seconds < 0 || !Number.isFinite(seconds)) return null;
  return <span className="review-media-duration">{formatTime(seconds)}</span>;
}

type Props = {
  title: string;
  count?: number | undefined;
  anchor: HTMLElement | null;
  standalone?: string | undefined;
  searchLabel: string;
  controls: MediaControls;
  types?: { images: boolean; change(images: boolean): void } | undefined;
  query: string;
  onQuery(query: string): void;
  viewId: string;
  onViewChange(id: string): void;
  options: { value: string; label: string; group?: string }[];
  onClose(): void;
  onBack?: (() => void) | undefined;
  confirming?: boolean | undefined;
  busy: boolean;
  onUpload?: (() => void) | undefined;
  notice?: ReactNode;
  children: ReactNode;
  step?: ReactNode;
  choosePreview?: (() => void) | undefined;
};

/** Keep the listing mounted behind confirmation so Back retains the search and scroll. */
export function ReviewSequenceLibrary(props: Props) {
  function back() {
    if (props.confirming) return;
    if (props.step) props.onBack?.();
    else props.onClose();
  }
  if (props.standalone) {
    return (
      <NativeDrawer
        compactRight
        containKeys
        anchor={props.anchor}
        title={props.title}
        dataUi={props.standalone}
        onClose={back}
      >
        <section
          className={[
            'sniptale-compact-workspace review-preset-drawer review-media-drawer',
            'min-h-0 flex-1 overflow-hidden',
          ].join(' ')}
        >
          <SequenceLibraryBody {...props} back={back} />
        </section>
      </NativeDrawer>
    );
  }
  return (
    <ReviewPresetDrawerOverlay
      restoreOnRemoval
      restoreFocus={() => props.anchor}
      onRelease={props.onClose}
    >
      {({ containerRef, onBlur }) => (
        <section
          ref={containerRef}
          className="review-preset-drawer review-media-drawer min-h-0 overflow-hidden"
          aria-label={props.title}
          data-ui="gallery.videoReview.sequenceLibrary"
          onBlur={onBlur}
          onKeyDown={(event) => {
            if (
              event.key !== 'Escape' ||
              event.defaultPrevented ||
              event.nativeEvent.isComposing ||
              !(event.target instanceof Node) ||
              !event.currentTarget.contains(event.target)
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            back();
          }}
        >
          <SequenceLibraryBody {...props} back={back} />
        </section>
      )}
    </ReviewPresetDrawerOverlay>
  );
}

function SequenceLibraryBody(props: Props & { back(): void }) {
  const search = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const selected = !!props.step;
  const tabs = useId();
  const kind = props.types?.images ? 'image' : 'video';
  const [size, setSize] = useState(122);
  const sizes = [
    { width: 92, icon: Grid3X3, label: translate('gallery.app.viewModeCompactGrid') },
    { width: 122, icon: Grid2X2, label: translate('gallery.videoReview.mediaStandardGrid') },
    { width: 216, icon: Square, label: translate('gallery.app.viewModeLargeGrid') },
  ];
  useLayoutEffect(() => {
    (selected ? back.current : search.current)?.focus({ preventScroll: true });
  }, [selected]);
  useLayoutEffect(() => {
    const grid = results.current?.querySelector('[data-ui="library-materials-list"]');
    if (grid) grid.scrollTop = 0;
  }, [props.query, props.searchLabel, props.viewId, props.controls.filters, props.controls.sort]);
  const backLabel = translate('gallery.videoReview.startBack');
  const uploadLabel = translate('gallery.videoReview.musicUpload');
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
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold" title={props.title}>
          {props.title}
        </h2>
        {!selected && props.count !== undefined && (
          <span className="review-preset-count" aria-live="polite">
            {props.count}
          </span>
        )}
        {!selected && (
          <div
            className="review-media-sizes"
            role="group"
            aria-label={translate('gallery.app.viewModeLabel')}
          >
            {sizes.map(({ width, icon: Icon, label }) => (
              <ContentToolbarButton
                key={width}
                type="button"
                size="compact"
                tone="utility"
                className="review-media-size-btn"
                aria-label={label}
                aria-pressed={size === width}
                title={label}
                onClick={() => setSize(width)}
              >
                <Icon size={15} aria-hidden />
              </ContentToolbarButton>
            ))}
          </div>
        )}
        {!props.standalone && <PresetDrawerHeaderActions />}
      </header>
      <div className={selected ? 'hidden' : 'contents'} inert={selected}>
        <div className="review-preset-chrome review-media-chrome">
          {props.types && (
            <div className="review-media-types" inert={props.busy}>
              <ReviewInspectorSectionNavigation
                variant="track"
                id={tabs}
                value={kind}
                label={translate('gallery.app.listColumnType')}
                items={[
                  {
                    id: 'video',
                    label: translate('gallery.videoReview.presentationLibraryVideos'),
                    icon: Film,
                  },
                  {
                    id: 'image',
                    label: translate('gallery.videoReview.presentationLibraryImages'),
                    icon: Image,
                  },
                ]}
                onChange={(value) => props.types?.change(value === 'image')}
              />
            </div>
          )}
          <MediaSearchTools {...props}>
            <SearchField
              dataUi="gallery.videoReview.presentationLibrary.search"
              label={props.searchLabel}
              placeholder={props.searchLabel}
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
          </MediaSearchTools>
        </div>
        {props.notice}
        {props.types && (
          <div hidden role="tabpanel" id={tabs + '-' + (kind === 'image' ? 'video' : 'image')} />
        )}
        <div
          ref={results}
          className="review-media-results"
          data-inspector-layout="collection"
          aria-busy={props.busy}
          {...(props.types && {
            role: 'tabpanel',
            id: tabs + '-' + kind,
            'aria-labelledby': tabs + '-' + kind + '-tab',
          })}
          style={{ '--review-media-width': size + 'px' } as React.CSSProperties}
        >
          {props.children}
        </div>
        {props.onUpload && (
          <footer className="review-preset-footer flex-col">
            <ReviewButton
              label={uploadLabel}
              title={uploadLabel}
              className={
                'review-preset-audio-reference w-full gap-1.5 ' +
                '!border !border-solid !border-[var(--sniptale-color-field-border)] ' +
                '!bg-[var(--sniptale-color-field)] !px-2.5 !text-[var(--sniptale-color-text-primary)] ' +
                'enabled:hover:!border-[var(--sniptale-color-field-focus)] ' +
                'enabled:hover:!bg-[var(--sniptale-color-surface-hover)] [&_svg]:shrink-0'
              }
              disabled={props.busy}
              onClick={props.onUpload}
            >
              <FolderOpen size={15} aria-hidden />
              <span className="review-preset-audio-reference-label">{uploadLabel}</span>
            </ReviewButton>
          </footer>
        )}
      </div>
      {props.step}
      {props.step && props.choosePreview && (
        <footer className="review-preset-footer">
          <ReviewButton
            label={translate('common.actions.cancel')}
            className={
              '!border !border-solid !border-[var(--sniptale-color-field-border)] ' +
              '!bg-[var(--sniptale-color-surface-panel)] !px-2.5 !text-[var(--sniptale-color-text-primary)] ' +
              'enabled:hover:!bg-[var(--sniptale-color-surface-hover)]'
            }
            disabled={props.confirming}
            onClick={props.back}
          />
          <ReviewButton
            label={translate('gallery.videoReview.mediaChoose')}
            className={
              'review-preset-footer-apply !bg-[var(--sniptale-color-accent)] !px-3 ' +
              '!text-[var(--sniptale-color-text-inverse)] enabled:hover:!opacity-90'
            }
            disabled={props.busy}
            onClick={props.choosePreview}
          />
        </footer>
      )}
    </>
  );
}
