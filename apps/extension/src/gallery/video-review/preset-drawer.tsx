import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Plus } from 'lucide-react';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import { translate } from '../../platform/i18n';
import { ReviewPresetDrawerList, type ReviewPresetOption } from './preset-drawer-list';
import './preset-drawer.css';

type Slot = {
  target: HTMLDivElement | null;
  active: symbol | null;
  open(owner: symbol): void;
  close(owner: symbol): void;
};
const DrawerSlot = createContext<Slot | null>(null);

/** Keep placement, inert state, and selection changes within the Gallery inspector. */
export function ReviewPresetDrawerHost(props: { children: ReactNode; scope: string }) {
  const [target, setTarget] = useState<HTMLDivElement | null>(null);
  const [session, setSession] = useState<{ scope: string; owner: symbol } | null>(null);
  const active = session?.scope === props.scope ? session.owner : null;
  const open = useCallback(
    (owner: symbol) => setSession({ owner, scope: props.scope }),
    [props.scope]
  );
  const close = useCallback((owner: symbol) => {
    setSession((current) => (current?.owner === owner ? null : current));
  }, []);
  useLayoutEffect(() => {
    setSession((current) => (current?.scope === props.scope ? current : null));
  }, [props.scope]);
  const slot = useMemo<Slot>(
    () => ({
      target,
      active,
      open,
      close,
    }),
    [active, close, open, target]
  );

  return (
    <DrawerSlot value={slot}>
      <div className="contents" inert={active !== null}>
        {props.children}
      </div>
      <div className="review-preset-host" ref={setTarget} />
    </DrawerSlot>
  );
}

/** Keep drafts local. The caller remains responsible for the accepted edit and any recovery. */
export function ReviewPresetField<T extends ReviewPresetOption>(props: {
  label: string;
  title?: string;
  value: string | null;
  options: readonly T[];
  onChange(option: T): void;
  renderPreview(option: T, playing: boolean): ReactNode;
  PreviewProvider?: ComponentType<{ children: ReactNode }>;
  action?: boolean;
  reapply?: boolean;
  accessories?: {
    render(option: T): ReactNode;
    notice?: string | null;
    footerStart?: ReactNode;
    stop(): void;
  };
  disabled?: boolean | undefined;
}) {
  const slot = useContext(DrawerSlot);
  const valueId = useId();
  const owner = useRef(Symbol());
  const trigger = useRef<HTMLButtonElement>(null);
  const applying = useRef(false);
  const restore = useRef(false);
  const chosen = useRef(false);
  const [draft, setDraft] = useState(props.value);
  const [localOpen, setLocalOpen] = useState(false);
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(() => new Set());
  const open = slot ? slot.active === owner.current : localOpen;
  const closeSlot = slot?.close;
  const stop = props.accessories?.stop;
  useLayoutEffect(() => {
    if (!open) stop?.();
  }, [open, stop]);
  // Release only this trigger's lease if its selection or section unmounts.
  useLayoutEffect(() => {
    const id = owner.current;
    return () => closeSlot?.(id);
  }, [closeSlot]);
  useLayoutEffect(() => {
    if (!open && restore.current && trigger.current && !trigger.current.disabled) {
      restore.current = false;
      trigger.current.focus({ preventScroll: true });
    }
  }, [open, props.disabled]);

  const close = () => {
    restore.current = true;
    if (slot) slot.close(owner.current);
    else setLocalOpen(false);
  };
  const apply = (value: string | null) => {
    if (applying.current || !open) return;
    applying.current = true;
    const option = props.options.find((item) => item.value === value && !item.disabled);
    close();
    if (
      !props.disabled &&
      option &&
      (option.value !== props.value || (props.reapply && chosen.current))
    )
      props.onChange(option);
  };
  const accepted = props.options.find((option) => option.value === props.value);
  const button = (
    <button
      ref={trigger}
      type="button"
      className="review-preset-trigger"
      data-local-space-activation="true"
      aria-label={props.label}
      aria-describedby={accepted && !props.action ? valueId : undefined}
      title={accepted?.label}
      aria-expanded={open}
      disabled={props.disabled || !props.options.some((option) => !option.disabled)}
      onClick={() => {
        applying.current = false;
        chosen.current = false;
        setDraft(props.value);
        if (slot) slot.open(owner.current);
        else setLocalOpen(true);
      }}
    >
      {props.action ? <Plus size={15} aria-hidden /> : null}
      <span id={valueId}>
        {props.action
          ? props.label
          : (accepted?.label ?? translate('gallery.videoReview.presetDrawerChoose'))}
      </span>
      <ChevronRight size={16} aria-hidden />
    </button>
  );
  const content = open ? (
    <ReviewPresetDrawerList
      title={props.title ?? props.label}
      options={props.options}
      draft={draft}
      onChoose={(value) => {
        if (value !== draft) stop?.();
        chosen.current = true;
        setDraft(value);
      }}
      onApply={apply}
      onCancel={close}
      renderPreview={props.renderPreview}
      {...(props.accessories ? { accessories: props.accessories } : {})}
      favorites={favorites}
      onFavorite={(value) =>
        setFavorites((previous) => {
          const next = new Set(previous);
          if (next.has(value)) next.delete(value);
          else next.add(value);
          return next;
        })
      }
    />
  ) : null;
  const Provider = props.PreviewProvider;
  const drawer = content && (Provider ? <Provider>{content}</Provider> : content);
  return (
    <>
      {props.action ? (
        <div className="review-preset-add">{button}</div>
      ) : (
        <InspectorParameterRow label={props.label} onActivate={() => trigger.current?.click()}>
          {button}
        </InspectorParameterRow>
      )}
      {drawer && (slot?.target ? createPortal(drawer, slot.target) : drawer)}
    </>
  );
}
