import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, Star } from 'lucide-react';
import { FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE } from '@sniptale/ui/floating-interactions/ownership';
import { useFloatingSurfaceWheelContainment } from '@sniptale/ui/floating-interactions/wheel';
import { SearchField } from '../compact-inspector-controls/row-controls';
import { resolvePortalTheme, resolveThemeSafePortalTarget } from '@sniptale/ui/theme/safe-portal';
import {
  bindFloatingInteractionPositionListeners,
  mergeFloatingInteractionLayerStyle,
  resolveToolbarSurfacePlacement,
  TOOLBAR_SURFACE_GAP_PX,
} from '@sniptale/ui/floating-interactions/placement';
import { isFloatingCompositionKey } from '@sniptale/ui/floating-interactions/dismissal';
import { translate } from '../../platform/i18n';
import { openSettingsPage } from '../../platform/navigation/extension-pages';
import {
  catalog,
  selectFont,
  setFavorite,
  identifies,
  type FontEntry,
  type FontStyle,
} from '../../workflows/fonts/catalog';
import { fontRows } from './model';
import { previewFontWeight, requestedFontWeight, type FontWeightChoice } from './emphasis';
import { FontSample } from './sample';
import type { LibraryFont } from '@sniptale/runtime-contracts/validation/text';

export type FontChange = (id: LibraryFont, info: FontStyle) => void;

function position(anchor: HTMLElement, vertical: boolean) {
  const box = anchor.getBoundingClientRect();
  const view = anchor.ownerDocument.defaultView!;
  const viewport = { width: view.innerWidth, height: view.innerHeight };
  const width = Math.min(272, Math.max(0, viewport.width - 16));
  const height = 325;
  const above =
    !vertical &&
    box.bottom + height + 8 + TOOLBAR_SURFACE_GAP_PX > viewport.height &&
    box.top > viewport.height - box.bottom;
  const placement = resolveToolbarSurfacePlacement({
    viewport,
    width,
    height,
    anchor: box,
    toolbar: box,
    placement: vertical ? 'side' : above ? 'up' : 'down',
  });
  return mergeFloatingInteractionLayerStyle({
    position: 'fixed',
    ...placement,
    width: Math.min(width, placement.maxWidth),
    maxHeight: Math.min(height, placement.maxHeight),
    ...(above ? { top: 'auto', bottom: viewport.height - box.top + TOOLBAR_SURFACE_GAP_PX } : {}),
  });
}

interface MenuProps {
  id: string;
  anchor: HTMLElement;
  portable: boolean;
  vertical: boolean;
  value: string;
  weight: FontWeightChoice;
  italic: boolean;
  text: string;
  close(focus?: boolean): void;
  onChange: FontChange;
}

export function FontMenu(props: MenuProps) {
  const { id, anchor, vertical, portable, value, italic, close } = props;
  const weight = requestedFontWeight(props.weight);
  const [style, setStyle] = useState(() => position(anchor, vertical));
  const [entries, setEntries] = useState<FontEntry[]>();
  const [query, setQuery] = useState('');
  const [stars, setStars] = useState<string[]>([]);
  const [order, setOrder] = useState<string[]>([]);
  const [active, setActive] = useState(-1);
  const [starCell, setStarCell] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const revision = useRef(0);
  const invalidate = useCallback(() => {
    revision.current++;
  }, []);
  const menuRef = useFloatingSurfaceWheelContainment(root);
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    const dispose = bindFloatingInteractionPositionListeners(anchor, () =>
      setStyle(position(anchor, vertical))
    );
    return () => {
      invalidate();
      dispose?.();
    };
  }, [anchor, vertical, invalidate]);

  useEffect(() => {
    let current = true;
    const refresh = () => {
      void catalog(portable)
        .then((data) => {
          if (!current) return;
          setEntries(data.entries);
          setStars(data.stars);
          setOrder(data.stars);
        })
        .catch(() => {
          if (current) setError(translate('fonts.downloadError'));
        });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      current = false;
      window.removeEventListener('focus', refresh);
    };
  }, [portable]);

  useEffect(() => {
    const outside = (event: Event) => {
      const path = event.composedPath();
      if (root.current && !path.includes(root.current) && !path.includes(anchor)) close(false);
    };
    const doc = anchor.ownerDocument;
    doc.addEventListener('pointerdown', outside, true);
    doc.addEventListener('focusin', outside, true);
    return () => {
      doc.removeEventListener('pointerdown', outside, true);
      doc.removeEventListener('focusin', outside, true);
    };
  }, [anchor, close]);

  const rows = useMemo(
    () => fontRows(entries ?? [], order, query, value, weight, italic),
    [entries, order, query, value, weight, italic]
  );
  const index =
    active < 0
      ? rows[0]?.pinned
        ? 0
        : Math.max(
            0,
            rows.findIndex((row) => identifies(row.font, value))
          )
      : Math.min(active, rows.length - 1);
  useLayoutEffect(() => {
    list.current?.children[index]?.scrollIntoView?.({ block: 'nearest' });
  }, [index, rows]);

  const search = (term: string) => {
    invalidate();
    setQuery(term);
    setOrder(stars);
    setActive(-1);
    setStarCell(false);
    setError('');
  };
  const choose = async (font: FontEntry) => {
    const request = ++revision.current;
    try {
      const { id, info } = await selectFont(font, portable);
      if (request !== revision.current) return;
      close();
      props.onChange(id, info);
    } catch {
      if (request === revision.current) setError(translate('fonts.unavailable'));
    }
  };
  const favorite = async (font: FontEntry) => {
    const members = rows.find((row) => row.font === font)?.members ?? [font];
    const previous = stars.find((key) => members.some((item) => identifies(item, key)));
    try {
      const key = await setFavorite(font, previous);
      setStars((other) =>
        previous ? other.filter((id) => id !== key) : [...new Set([...other, key])]
      );
    } catch {
      setError(translate('fonts.failed'));
    }
  };
  const navigate = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (isFloatingCompositionKey(event.nativeEvent)) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Tab') {
      close();
      return;
    }
    if (!rows.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index + (event.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length);
    } else if (active >= 0 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      setStarCell(event.key === 'ArrowRight');
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const row = rows[index];
      if (row) void (starCell ? favorite : choose)(row.font);
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      className="sniptale-select-menu-surface sniptale-inspector-select-menu sniptale-font-menu"
      style={style}
      data-ui="font-menu"
      data-searchable=""
      data-floating-ui-root="true"
      data-sniptale-activation-bridge="defer"
      {...{ [FLOATING_INTERACTION_OWNED_BY_ATTRIBUTE]: id }}
      data-theme={resolvePortalTheme(anchor) ?? undefined}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <SearchField
        inputRef={input}
        inputProps={{
          'data-ui': 'font-search',
          role: 'combobox',
          'aria-haspopup': 'grid',
          'aria-autocomplete': 'list',
          'aria-expanded': true,
          'aria-controls': id,
          'aria-activedescendant': rows[index]
            ? id + '-' + index + '-' + Number(starCell)
            : undefined,
        }}
        label={translate('fonts.search')}
        clearLabel={translate('fonts.clear')}
        placeholder={translate('fonts.search')}
        disableTextAssistance
        value={query}
        onChange={search}
        onKeyDown={navigate}
      />
      {error && <div role="alert">{error}</div>}
      <div
        ref={list}
        role="grid"
        id={id}
        aria-label={translate('fonts.title')}
        className="font-list"
      >
        {rows.map(({ font, label, key, members }, i) => {
          const selected = identifies(font, value);
          const pinned = stars.some((star) => members.some((item) => identifies(item, star)));
          const action = translate(pinned ? 'fonts.unstar' : 'fonts.star');
          const adjusted = previewFontWeight(props.weight, font);
          const hint =
            adjusted !== weight
              ? label + ' · ' + translate('fonts.weight') + ' ' + adjusted
              : label;
          return (
            <div
              key={key}
              role="row"
              data-active={index === i && active >= 0}
              aria-selected={selected}
              onMouseDown={(event) => event.preventDefault()}
            >
              <div role="gridcell" id={id + '-' + i + '-0'}>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={hint}
                  data-ui="font-option"
                  data-font-id={key}
                  title={hint}
                  onClick={() => void choose(font)}
                >
                  <FontSample
                    font={font}
                    label={label}
                    hint={hint}
                    text={props.text}
                    weight={adjusted}
                  />
                  <span className="font-current">
                    {selected && <Check size={15} aria-hidden />}
                  </span>
                </button>
              </div>
              <div role="gridcell" id={id + '-' + i + '-1'}>
                <button
                  type="button"
                  tabIndex={-1}
                  className="font-star"
                  data-ui="font-star"
                  data-active={index === i && starCell}
                  aria-pressed={pinned}
                  aria-label={action + ' · ' + label}
                  title={action}
                  onClick={() => void favorite(font)}
                >
                  <Star size={15} fill={pinned ? 'currentColor' : 'none'} aria-hidden />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {!entries ? (
        <div role="status">{translate('fonts.loading')}</div>
      ) : (
        !rows.length && (
          <div className="font-empty">
            <span role="status">{translate('fonts.empty')}</span>
            <button
              type="button"
              onClick={() => void openSettingsPage({ route: { section: 'fonts' } })}
            >
              {translate('fonts.settings')}
            </button>
          </div>
        )
      )}
    </div>,
    resolveThemeSafePortalTarget(anchor)
  );
}
