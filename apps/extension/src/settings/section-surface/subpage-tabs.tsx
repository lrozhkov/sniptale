import {
  createContext,
  useContext,
  useId,
  useMemo,
  type ButtonHTMLAttributes,
  type ComponentType,
  type Ref,
} from 'react';
import { useCommandPress } from '@sniptale/ui/control-language/press';
import { InspectorSectionTabs } from '../../ui/inspector-section-tabs';
import './subpage-tabs.css';

const SettingsSubpageTabsDisabledContext = createContext(false);

function EmptyTabIcon() {
  return null;
}

function SettingsSubpageTabButton({
  label,
  className,
  children,
  disabled: buttonDisabled,
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  const groupDisabled = useContext(SettingsSubpageTabsDisabledContext);
  const disabled = Boolean(groupDisabled || buttonDisabled);
  const active = props['aria-selected'] === true || props['aria-selected'] === 'true';
  const press = useCommandPress({ ...props, disabled, onClick });

  return (
    <button
      {...props}
      {...press.props}
      type="button"
      title={undefined}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      disabled={disabled}
      className={`review-command sniptale-settings-subpage-tab ${className ?? ''}`}
      data-command-press=""
      data-pressing={press.pressed ? 'true' : undefined}
    >
      <span className="review-command-content sniptale-command-content">{children}</span>
    </button>
  );
}

/** Reuses Gallery Video Review's top track section switcher (`InspectorSectionTabs` `track` variant). */
export function SettingsSubpageTabs(props: {
  activeId: string;
  ariaLabel: string;
  disabled?: boolean;
  items: readonly { id: string; label: string; icon?: ComponentType<{ size?: number }> }[];
  navRef?: Ref<HTMLElement>;
  onChange?: ((id: string) => void) | undefined;
  placement?: 'inline' | 'sticky';
}) {
  const id = useId();
  const sticky = props.placement !== 'inline';
  const tabItems = useMemo(
    () =>
      props.items.map((item) => ({
        id: item.id,
        label: item.label,
        icon: item.icon ?? EmptyTabIcon,
      })),
    [props.items]
  );

  return (
    <SettingsSubpageTabsDisabledContext value={Boolean(props.disabled)}>
      <nav
        ref={props.navRef}
        aria-label={props.ariaLabel}
        data-ui="settings.subpage-tabs"
        data-sticky={sticky ? 'true' : undefined}
        className={[
          'sniptale-settings-subpage-tabs flex flex-nowrap overflow-x-auto',
          sticky
            ? [
                'sticky top-0 z-20 border-b border-[var(--sniptale-color-border-soft)] py-2',
                '-mt-[var(--settings-scroll-inset-top,0px)]',
                '-mx-[var(--settings-scroll-inset-x,0px)]',
                'px-[var(--settings-scroll-inset-x,0px)]',
              ].join(' ')
            : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={
          sticky
            ? {
                backgroundColor: 'var(--sniptale-color-surface-canvas)',
                backgroundImage:
                  'linear-gradient(var(--sniptale-color-surface-panel), var(--sniptale-color-surface-panel))',
              }
            : undefined
        }
      >
        <InspectorSectionTabs
          Button={SettingsSubpageTabButton}
          dataUi="settings.subpage-tabs.bar"
          id={id}
          value={props.activeId}
          items={tabItems}
          label={props.ariaLabel}
          variant="track"
          requireFullTrackLabels
          onChange={(next) => {
            if (!props.disabled) props.onChange?.(next);
          }}
        />
      </nav>
    </SettingsSubpageTabsDisabledContext>
  );
}
