import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type ComponentType,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Image, Plus } from 'lucide-react';
import { translate } from '../../platform/i18n';
import { ReviewPresetDrawerList, type ReviewPresetOption } from './preset-drawer-list';
import './preset-drawer.css';

type Slot = {
  target: HTMLDivElement | null;
  active: symbol | null;
  open(owner: symbol): void;
  close(owner: symbol): void;
  setScope(scope: string): void;
  setTarget(target: HTMLDivElement | null): void;
};
const DrawerSlot = createContext<Slot | null>(null);

/** One editor-wide lease for drawer triggers in both the inspector and the timeline toolbar. */
export function ReviewPresetDrawerProvider({ children }: { children: ReactNode }) {
  const [target, setNode] = useState<HTMLDivElement | null>(null);
  const [active, setActive] = useState<symbol | null>(null);
  const scope = useRef<string | undefined>(undefined);
  const open = useCallback((owner: symbol) => setActive(owner), []);
  const close = useCallback((owner: symbol) => {
    setActive((current) => (current === owner ? null : current));
  }, []);
  const setScope = useCallback((next: string) => {
    if (next === scope.current) return;
    scope.current = next;
    setActive(null);
  }, []);
  const setTarget = useCallback((node: HTMLDivElement | null) => {
    setNode(node);
    if (!node) setActive(null);
  }, []);
  const slot = useMemo<Slot>(
    () => ({ target, active, open, close, setScope, setTarget }),
    [active, close, open, setScope, setTarget, target]
  );
  return <DrawerSlot value={slot}>{children}</DrawerSlot>;
}

/** Only the inspector contents become inert while its curtain is open. */
export function ReviewPresetDrawerHost(props: { children: ReactNode; scope: string }) {
  const slot = useContext(DrawerSlot);
  const setScope = slot?.setScope;
  useLayoutEffect(() => setScope?.(props.scope), [props.scope, setScope]);
  if (!slot)
    return (
      <ReviewPresetDrawerProvider>
        <ReviewPresetDrawerHost {...props} />
      </ReviewPresetDrawerProvider>
    );
  return (
    <>
      <div className="contents" inert={slot.active !== null}>
        {props.children}
      </div>
      <div className="review-preset-host" ref={slot.setTarget} />
    </>
  );
}

type TriggerProps = Pick<
  ComponentPropsWithRef<'button'>,
  'ref' | 'disabled' | 'onClick' | 'aria-expanded'
> & { 'data-local-space-activation': 'true' };

/** Keep drafts local. The caller remains responsible for the accepted edit and any recovery. */
export function ReviewPresetField<T extends ReviewPresetOption>(props: {
  label: string;
  title?: string;
  value: string | null;
  options: readonly T[];
  onChange(option: T): void;
  renderPreview(option: T, playing: boolean): ReactNode;
  renderTriggerPreview?(option: T | undefined): ReactNode;
  renderTrigger?(trigger: TriggerProps): ReactNode;
  onOpen?(anchor: HTMLButtonElement): void;
  onDismiss?: (() => void) | undefined;
  cancellation?: RefObject<(() => void) | null> | undefined;
  PreviewProvider?: ComponentType<{ children: ReactNode }>;
  action?: boolean;
  layout?: 'list';
  reapply?: boolean;
  accessories?: {
    render(option: T): ReactNode;
    notice?: string | null;
    footerStart?: ReactNode;
    stop(): void;
    release?(): void;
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
  const release = props.accessories?.release ?? stop;
  const { cancellation, onDismiss } = props;
  useLayoutEffect(() => {
    if (!open) release?.();
  }, [open, release]);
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
  useLayoutEffect(() => {
    if (!open) return;
    if (cancellation) {
      const id = owner.current;
      cancellation.current = () => {
        if (closeSlot) closeSlot(id);
        else setLocalOpen(false);
      };
    }
    return () => {
      if (cancellation) cancellation.current = null;
      if (!applying.current) onDismiss?.();
    };
  }, [open, cancellation, closeSlot, onDismiss]);

  const close = (returnFocus: boolean) => {
    restore.current = returnFocus;
    if (slot) slot.close(owner.current);
    else setLocalOpen(false);
  };
  const apply = (value: string | null) => {
    if (applying.current || !open) return;
    const option = props.options.find((item) => item.value === value && !item.disabled);
    if (
      !option ||
      props.disabled ||
      (option.value === props.value && !(props.reapply && chosen.current))
    ) {
      close(true);
      return;
    }
    applying.current = true;
    close(!props.renderTrigger);
    props.onChange(option);
  };
  const accepted = props.options.find((option) => option.value === props.value);
  const triggerProps: TriggerProps = {
    ref: trigger,
    'data-local-space-activation': 'true',
    'aria-expanded': open,
    disabled: props.disabled || !props.options.some((option) => !option.disabled),
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (open) {
        close(true);
        return;
      }
      props.onOpen?.(event.currentTarget);
      applying.current = false;
      chosen.current = false;
      setDraft(props.value);
      if (slot) slot.open(owner.current);
      else setLocalOpen(true);
    },
  };
  const button = props.renderTrigger ? (
    props.renderTrigger(triggerProps)
  ) : (
    <button
      {...triggerProps}
      type="button"
      className={
        props.action
          ? 'review-preset-trigger'
          : 'review-preset-trigger review-preset-trigger-preview'
      }
      aria-label={props.label}
      aria-describedby={accepted && !props.action ? valueId : undefined}
      title={accepted?.label}
    >
      {props.action ? (
        <>
          <Plus size={15} aria-hidden />
          <span>{props.label}</span>
        </>
      ) : (
        <>
          <span className="review-preset-trigger-frame" aria-hidden>
            {props.renderTriggerPreview ? (
              props.renderTriggerPreview(accepted)
            ) : accepted ? (
              props.renderPreview(accepted, false)
            ) : (
              <Image size={20} />
            )}
          </span>
          <span className="review-preset-trigger-caption">
            <span className="review-preset-trigger-label">{props.label}</span>
            <span className="review-preset-trigger-value" id={valueId}>
              {accepted?.label ?? translate('gallery.videoReview.presetDrawerChoose')}
            </span>
          </span>
        </>
      )}
      <ChevronRight size={16} aria-hidden />
    </button>
  );
  const content = open ? (
    <ReviewPresetDrawerList
      title={props.title ?? props.label}
      options={props.options}
      draft={draft}
      layout={props.layout}
      canApply={
        !props.disabled &&
        props.options.some((option) => option.value === draft && !option.disabled)
      }
      onChoose={(value) => {
        if (value !== draft) stop?.();
        chosen.current = true;
        setDraft(value);
      }}
      onApply={apply}
      onCancel={() => close(true)}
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
  const drawer =
    content && (Provider && props.renderTrigger ? <Provider>{content}</Provider> : content);
  const field = (
    <>
      {props.renderTrigger ? button : <div className="review-preset-field">{button}</div>}
      {drawer && (slot?.target ? createPortal(drawer, slot.target) : drawer)}
    </>
  );
  return Provider && !props.renderTrigger ? <Provider>{field}</Provider> : field;
}
