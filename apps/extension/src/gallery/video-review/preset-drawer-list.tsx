import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { ArrowLeft, Check, Filter, Star } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { SegmentedSwitch } from '@sniptale/ui/segmented-switch';
import { SearchField } from '../../ui/compact-inspector-controls';
import { translate, useAppLocale } from '../../platform/i18n';

export type ReviewPresetOption = {
  value: string;
  label: string;
  keywords?: string;
  categories?: readonly string[];
  disabled?: boolean;
};

const pageSize = 12;
const comparable = (value: string, locale: string) =>
  value.toLocaleLowerCase(locale).replaceAll('ё', 'е').replace(/[-_]+/g, ' ').trim();

type Props<T extends ReviewPresetOption> = {
  title: string;
  options: readonly T[];
  draft: string | null;
  layout?: 'list' | undefined;
  canApply: boolean;
  onChoose(value: string): void;
  onApply(value: string | null): void;
  onCancel(): void;
  renderPreview(option: T, playing: boolean): ReactNode;
  accessories?: { render(option: T): ReactNode; notice?: string | null; footerStart?: ReactNode };
  favorites: ReadonlySet<string>;
  onFavorite(value: string): void;
};

function usePreviewTarget() {
  const [playing, setPlaying] = useState<string | null>(null);
  const candidate = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const stop = (value?: string) => {
    if (value !== undefined && candidate.current !== value) return;
    window.clearTimeout(timer.current);
    candidate.current = null;
    setPlaying(null);
  };
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const halt = () => {
      if (document.hidden || reduced?.matches) stop();
    };
    const blur = () => stop();
    reduced?.addEventListener('change', halt);
    document.addEventListener('visibilitychange', halt);
    window.addEventListener('blur', blur);
    return () => {
      window.clearTimeout(timer.current);
      reduced?.removeEventListener('change', halt);
      document.removeEventListener('visibilitychange', halt);
      window.removeEventListener('blur', blur);
    };
  }, []);
  const start = (value: string, delay: number) => {
    if (document.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    stop();
    candidate.current = value;
    timer.current = window.setTimeout(() => setPlaying(value), delay);
  };
  return { playing, start, stop };
}

function PresetCard<T extends ReviewPresetOption>(props: {
  option: T;
  selected: boolean;
  favorite: boolean;
  preview: ReactNode;
  accessory?: ReactNode;
  motion: ReturnType<typeof usePreviewTarget>;
  choose(): void;
  apply(): void;
  toggleFavorite(): void;
}) {
  const { option, motion } = props;
  const title = translate(
    props.favorite
      ? 'gallery.videoReview.presetDrawerUnfavorite'
      : 'gallery.videoReview.presetDrawerFavorite'
  );
  return (
    <div className="review-preset-item">
      <button
        type="button"
        className="review-preset-card"
        data-preset-value={option.value}
        data-popup-hint={option.label}
        aria-pressed={props.selected}
        disabled={option.disabled}
        onPointerEnter={(event) => {
          if (!option.disabled && event.pointerType === 'mouse') motion.start(option.value, 165);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') motion.stop(option.value);
        }}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) motion.start(option.value, 200);
        }}
        onBlur={() => motion.stop(option.value)}
        onClick={(event) => {
          props.choose();
          if (
            event.nativeEvent instanceof PointerEvent &&
            event.nativeEvent.pointerType === 'touch'
          )
            motion.start(option.value, 0);
        }}
        onDoubleClick={props.apply}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          props.apply();
        }}
      >
        {props.preview}
        {props.selected ? (
          <span className="review-preset-check">
            <Check size={12} aria-hidden />
          </span>
        ) : null}
        <span className="review-preset-card-label">{option.label}</span>
      </button>
      {!option.disabled ? (
        <button
          aria-label={title.replace('{name}', () => option.label)}
          aria-pressed={props.favorite}
          className="review-preset-star"
          type="button"
          onClick={props.toggleFavorite}
        >
          <Star size={13} fill={props.favorite ? 'currentColor' : 'none'} aria-hidden />
        </button>
      ) : null}
      {props.accessory}
    </div>
  );
}

/** One search and navigation model serves each Gallery inspector catalog. */
export function ReviewPresetDrawerList<T extends ReviewPresetOption>(props: Props<T>) {
  const locale = useAppLocale();
  const titleId = useId();
  const categoriesId = useId();
  const input = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const tail = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [showCategories, setShowCategories] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const motion = usePreviewTarget();
  const categories = [...new Set(props.options.flatMap((option) => option.categories ?? []))];
  const hasCategories = categories.length > 1;
  const terms = comparable(query, locale).split(/\s+/).filter(Boolean);
  const results = props.options.filter((option) => {
    if (favoritesOnly && !props.favorites.has(option.value)) return false;
    if (category && !option.categories?.includes(category)) return false;
    const text = comparable(
      [option.label, option.keywords, ...(option.categories ?? [])].join(' '),
      locale
    );
    return terms.every((term) => text.includes(term));
  });
  const total = results.length;
  const visible = results.slice(0, limit);
  const hasMore = visible.length < total;
  const choices = () => [
    ...(scroll.current?.querySelectorAll<HTMLButtonElement>('.review-preset-card') ?? []),
  ];
  const refresh = () => {
    pendingFocus.current = null;
    setLimit(pageSize);
    motion.stop();
    if (scroll.current) scroll.current.scrollTop = 0;
  };
  useLayoutEffect(() => input.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    if (!hasMore || !scroll.current || !tail.current || typeof IntersectionObserver === 'undefined')
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting))
          setLimit((old) => Math.min(total, old + pageSize));
      },
      { root: scroll.current, rootMargin: '0px 0px 80px' }
    );
    observer.observe(tail.current);
    return () => observer.disconnect();
  }, [hasMore, total, visible.length]);
  useLayoutEffect(() => {
    const index = visible.findIndex((option) => option.value === pendingFocus.current);
    if (index < 0) return;
    pendingFocus.current = null;
    choices()[index]?.focus();
  }, [visible]);

  const navigate = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      props.onCancel();
      return;
    }
    const buttons = choices();
    if (event.target === input.current && event.key === 'ArrowDown') {
      event.preventDefault();
      buttons.find((button) => !button.disabled)?.focus();
      return;
    }
    const index = buttons.findIndex((button) => button === event.target);
    if (index < 0) return;
    const grid = buttons[index]?.closest('.review-preset-grid');
    const columns = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      ArrowDown: columns,
    };
    const step = steps[event.key];
    if (step === undefined) return;
    let next = index + step;
    while (next >= 0 && next < total && results[next]?.disabled) next += Math.sign(step);
    const option = results[next];
    if (!option) return;
    event.preventDefault();
    event.stopPropagation();
    const button = buttons[next];
    if (button) button.focus();
    else {
      pendingFocus.current = option.value;
      setLimit(Math.min(total, Math.max(limit + pageSize, next + 1)));
    }
  };

  return (
    <section
      className="review-preset-drawer"
      data-layout={props.accessories ? 'list' : props.layout}
      data-audio={props.accessories ? '' : undefined}
      aria-labelledby={titleId}
      data-ui="gallery.videoReview.presetDrawer"
      onKeyDown={navigate}
    >
      <header className="review-preset-header">
        <ContentToolbarButton
          type="button"
          tone="utility"
          size="compact"
          className="review-preset-apply"
          aria-label={translate('gallery.videoReview.presetDrawerApply')}
          title={translate('gallery.videoReview.presetDrawerApply')}
          disabled={!props.canApply}
          onClick={() => props.onApply(props.draft)}
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </ContentToolbarButton>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="truncate text-sm font-semibold" data-popup-hint={props.title}>
            {props.title}
          </h2>
        </div>
        <span className="review-preset-count" aria-live="polite">
          {hasMore
            ? translate('gallery.videoReview.presetDrawerCount')
                .replace('{visible}', visible.length.toLocaleString(locale))
                .replace('{total}', total.toLocaleString(locale))
            : total.toLocaleString(locale)}
        </span>
      </header>
      <div className="review-preset-chrome">
        <div className="review-preset-tools">
          <SearchField
            label={translate('gallery.videoReview.presetDrawerSearch')}
            placeholder={translate('gallery.videoReview.presetDrawerSearch')}
            disableTextAssistance
            value={query}
            inputRef={input}
            onChange={(value) => {
              setQuery(value);
              refresh();
            }}
          />
          {hasCategories ? (
            <button
              type="button"
              className="review-preset-tool"
              aria-label={translate('gallery.videoReview.presetDrawerCategories')}
              title={translate('gallery.videoReview.presetDrawerCategories')}
              aria-controls={categoriesId}
              aria-expanded={showCategories}
              data-filtered={category !== '' || undefined}
              disabled={favoritesOnly}
              onClick={() => setShowCategories(!showCategories)}
            >
              <Filter size={15} aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            className="review-preset-tool"
            aria-label={translate('gallery.videoReview.presetDrawerFavorites')}
            aria-pressed={favoritesOnly}
            title={translate('gallery.videoReview.presetDrawerFavorites')}
            onClick={() => {
              if (!favoritesOnly) {
                setShowCategories(false);
                setCategory('');
              }
              setFavoritesOnly(!favoritesOnly);
              refresh();
            }}
          >
            <Star size={15} fill={favoritesOnly ? 'currentColor' : 'none'} aria-hidden />
          </button>
        </div>
        {hasCategories ? (
          <div id={categoriesId} className="review-preset-categories" hidden={!showCategories}>
            <SegmentedSwitch
              activeId={category}
              onChange={(value) => {
                setCategory(value);
                refresh();
              }}
              appearance="neutral"
              density="compact"
              wrap
              ariaLabel={translate('gallery.videoReview.presetDrawerCategories')}
              options={[
                { id: '', label: translate('gallery.videoReview.presetDrawerAll') },
                ...categories.map((id) => ({ id, label: id })),
              ]}
            />
          </div>
        ) : null}
        {props.accessories?.notice ? (
          <p className="review-preset-notice" role="status">
            {props.accessories.notice}
          </p>
        ) : null}
      </div>
      <div ref={scroll} className="review-preset-scroll">
        {visible.length ? (
          <div className="review-preset-grid">
            {visible.map((option) => (
              <PresetCard
                key={option.value}
                option={option}
                selected={props.draft === option.value}
                favorite={props.favorites.has(option.value)}
                preview={props.renderPreview(option, motion.playing === option.value)}
                accessory={props.accessories?.render(option)}
                motion={motion}
                choose={() => props.onChoose(option.value)}
                apply={() => props.onApply(option.value)}
                toggleFavorite={() => {
                  props.onFavorite(option.value);
                  if (favoritesOnly) input.current?.focus();
                }}
              />
            ))}
          </div>
        ) : (
          <p>{translate('gallery.videoReview.presetDrawerNoResults')}</p>
        )}
        {hasMore ? <div ref={tail} className="review-preset-tail" aria-hidden /> : null}
      </div>
      <footer className="review-preset-footer">
        {props.accessories?.footerStart}
        <button type="button" onClick={props.onCancel}>
          {translate('common.actions.cancel')}
        </button>
        <button
          type="button"
          className="review-preset-footer-apply"
          disabled={!props.canApply}
          onClick={() => props.onApply(props.draft)}
        >
          {translate('gallery.videoReview.presetDrawerApply')}
        </button>
      </footer>
    </section>
  );
}
