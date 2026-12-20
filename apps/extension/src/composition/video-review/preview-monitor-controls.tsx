import { memo, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Box,
  Camera,
  Captions,
  Check,
  ChevronDown,
  Columns2,
  Film,
  Layers,
  MousePointer2,
  Palette,
  RotateCcw,
  Scan,
  Search,
  Shapes,
  Stamp,
  type LucideIcon,
} from 'lucide-react';
import { isComposedEventWithinElement } from '@sniptale/ui/dom-events';
import { useGlassSelectLayout } from '@sniptale/ui/glass-select/layout';
import { ProductDropdownMenu } from '@sniptale/ui/product-menus/dropdown';
import {
  resolveThemeSafePortalTarget,
  useResolvedPortalTheme,
} from '@sniptale/ui/theme/safe-portal';
import { translate } from '../../platform/i18n';
import {
  originalView,
  PreviewMonitorContext,
  resultView,
  type MonitorEffect,
} from './preview-monitor';

const button =
  'flex h-8 items-center justify-center gap-1.5 px-2 ' +
  'hover:bg-[var(--sniptale-color-surface-hover)] disabled:opacity-40';
const panel =
  'rounded-[var(--sniptale-radius-sm)] border border-solid border-[var(--sniptale-color-border-strong)] ' +
  'bg-[var(--sniptale-color-surface-panel)] text-[var(--sniptale-color-text-primary)]';
const heading =
  'flex h-7 items-center justify-between px-2 text-[11px] font-medium text-[var(--sniptale-color-text-secondary)]';

type MonitorProps = { inset: boolean; disabled: boolean; fullscreen: boolean };

function Option(props: {
  icon: LucideIcon;
  label: string;
  checked: boolean;
  source?: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      className={button + ' w-full rounded-[var(--sniptale-radius-sm)] text-left'}
      aria-pressed={props.checked}
      onClick={props.onClick}
    >
      <props.icon size={15} aria-hidden />
      <span className="min-w-0 flex-1 truncate text-left">{props.label}</span>
      {props.checked && (
        <Check
          size={15}
          strokeWidth={2.25}
          aria-hidden
          className={props.source ? '!text-[var(--sniptale-color-accent)]' : ''}
        />
      )}
    </button>
  );
}

export const PreviewMonitorControls = memo(function PreviewMonitorControls(props: MonitorProps) {
  const controls = useContext(PreviewMonitorContext);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const visible = open && !props.disabled && !props.fullscreen && !!controls;
  const theme = useResolvedPortalTheme(root.current);
  const { portalStyle } = useGlassSelectLayout({
    portal: true,
    isOpen: visible,
    containerRef: root,
    menuRef: menu,
    menuWidth: 244,
  });
  useLayoutEffect(() => {
    if (visible) {
      const selected = menu.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
      selected?.focus({ preventScroll: true });
      selected?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [visible]);
  useEffect(() => {
    if (!visible) {
      setOpen(false);
      setQuery('');
      return;
    }
    function outside(event: Event) {
      if (
        !isComposedEventWithinElement(event, root.current) &&
        !isComposedEventWithinElement(event, menu.current)
      )
        setOpen(false);
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  }, [visible]);

  if (!controls) return null;
  const { sequence, view, target, select } = controls;
  const current = view ?? resultView;
  const label = translate('gallery.videoReview.monitorOptions');
  const original = translate('gallery.videoReview.monitorOriginal');
  const slots = new Map(sequence?.composition?.slots?.map((id, i) => [id, i + 1]));
  const tracks = sequence?.tracks.map((track, i) => {
    const slot = slots.get(track.id);
    const name = slot
      ? translate('gallery.videoReview.fragmentSlot').replace('{number}', String(slot))
      : (track.name ??
        translate('gallery.videoReview.sequenceTrack').replace('{number}', String(i + 1)));
    return { id: track.id, name };
  }) ?? [{ id: '', name: original }];
  const effects: [MonitorEffect, LucideIcon, string][] = [
    ['framing', Scan, translate('gallery.videoReview.zoomTrack')],
    ['spatial', Box, translate('gallery.videoReview.focus3d')],
    ['style', Palette, translate('gallery.videoReview.overlayStyle')],
    ['graphics', Shapes, translate('gallery.videoReview.annotationEffects')],
    ['actions', MousePointer2, translate('gallery.videoReview.monitorActions')],
    ['captions', Captions, translate('gallery.videoReview.textTrack')],
  ];
  if (controls.webcam) effects.push(['webcam', Camera, translate('gallery.videoReview.webcam')]);
  if (controls.watermark)
    effects.push(['watermark', Stamp, translate('gallery.videoReview.watermark')]);
  const defaults = current.trackId === null ? resultView : originalView(current.trackId);
  const changed = effects.some(([key]) => current[key] !== defaults[key]);
  const name =
    target.trackId === null
      ? translate('gallery.videoReview.monitorCustom')
      : (tracks.find((track) => track.id === target.trackId)?.name ?? original);
  const enabled = effects.filter(([key]) => target[key]).map(([, , text]) => text);
  const description =
    name + ' · ' + (enabled.join(', ') || translate('gallery.videoReview.monitorClean'));
  const hint = view
    ? translate('gallery.videoReview.monitorResult')
    : translate('gallery.videoReview.monitorShow').replace('{name}', description);
  const search = query.trim().toLocaleLowerCase();
  const matches =
    !visible || !search || tracks.length <= 5
      ? tracks
      : tracks.filter(({ name }) => name.toLocaleLowerCase().includes(search));
  if (props.fullscreen)
    return view ? (
      <span
        className={
          panel +
          ' pointer-events-none absolute left-2 top-2 z-20 max-w-48 truncate px-2 py-1 text-xs'
        }
      >
        {name}
      </span>
    ) : null;
  return (
    <div
      ref={root}
      className={
        panel +
        ' absolute top-2 z-30 flex items-center overflow-hidden text-xs ' +
        (props.inset ? 'left-12' : 'left-2')
      }
      onKeyDown={(event) => {
        if (!visible) return;
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const items = Array.from(
            menu.current?.querySelectorAll<HTMLElement>('button:enabled,input') ?? []
          );
          const index = items.indexOf(event.target as HTMLElement);
          items[
            (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
          ]?.focus();
        }
      }}
    >
      <button
        type="button"
        className={button}
        disabled={props.disabled}
        aria-label={hint}
        title={hint}
        aria-pressed={!!view}
        onClick={() => {
          select(view ? resultView : target);
          setOpen(false);
        }}
      >
        <Columns2 size={16} aria-hidden />
        {view && <span className="max-w-32 truncate">{name}</span>}
      </button>
      <span className="h-4 w-px bg-[var(--sniptale-color-border-soft)]" />
      <button
        ref={trigger}
        type="button"
        className={button + ' !px-1'}
        aria-label={label}
        title={label}
        aria-expanded={visible}
        aria-haspopup="dialog"
        disabled={props.disabled}
        onClick={() => setOpen(!open)}
      >
        <ChevronDown size={14} aria-hidden />
      </button>
      {visible &&
        createPortal(
          <div
            ref={menu}
            onPointerDown={(event) => {
              // Keep focus inside the portal when pressing a heading, divider or padding.
              if (event.button !== 0 || !(event.target instanceof Element)) return;
              if (!event.target.closest('button, input, label')) event.preventDefault();
            }}
            data-floating-ui-root="true"
            data-theme={theme ?? undefined}
            style={{ ...portalStyle, colorScheme: theme ?? undefined }}
          >
            <ProductDropdownMenu
              className="review-utility-menu"
              role="dialog"
              aria-label={label}
              style={{
                position: 'relative',
                top: 'auto',
                width: '100%',
                maxHeight: 'calc(100vh - 88px)',
                overflowY: 'auto',
              }}
            >
              <div className={heading}>{translate('gallery.videoReview.monitorSource')}</div>
              <Option
                icon={Layers}
                label={translate('gallery.videoReview.monitorMix')}
                checked={current.trackId === null}
                source
                onClick={() => {
                  if (current.trackId !== null) select(resultView);
                }}
              />
              {tracks.length > 5 && (
                <label className="m-1 flex items-center gap-2 rounded bg-[var(--sniptale-color-surface-hover)] px-2">
                  <Search size={14} aria-hidden />
                  <input
                    type="search"
                    className="h-7 min-w-0 flex-1 bg-transparent text-xs"
                    aria-label={translate('gallery.videoReview.monitorSearch')}
                    placeholder={translate('gallery.videoReview.monitorSearch')}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
              )}
              <div className="max-h-28 overflow-y-auto overscroll-contain">
                {!matches.length && (
                  <div className="p-2 text-xs">{translate('gallery.videoReview.monitorEmpty')}</div>
                )}
                {matches.map(({ id, name }) => (
                  <Option
                    key={id}
                    icon={Film}
                    label={name}
                    checked={current.trackId === id}
                    source
                    onClick={() =>
                      select(
                        current.trackId === null ? originalView(id) : { ...current, trackId: id }
                      )
                    }
                  />
                ))}
              </div>
              <div className="mx-2 my-1 h-px bg-[var(--sniptale-color-border-soft)]" />
              <div className={heading}>
                {translate('gallery.videoReview.monitorEffects')}
                {changed && (
                  <button
                    type="button"
                    className="flex items-center gap-1 hover:text-[var(--sniptale-color-text-primary)]"
                    onClick={() => {
                      select(defaults);
                      menu.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
                    }}
                  >
                    <RotateCcw size={12} aria-hidden />
                    {translate('gallery.videoReview.monitorReset')}
                  </button>
                )}
              </div>
              {effects.map(([key, icon, text]) => (
                <Option
                  key={key}
                  icon={icon}
                  label={text}
                  checked={current[key]}
                  onClick={() => select({ ...current, [key]: !current[key] })}
                />
              ))}
            </ProductDropdownMenu>
          </div>,
          resolveThemeSafePortalTarget(root.current)
        )}
    </div>
  );
});
