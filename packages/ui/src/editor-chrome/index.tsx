import React, { useContext } from 'react';
import { CommandPressScope, useCommandPress } from '../control-language/press';
import { ArrowLeft, BookOpen } from 'lucide-react';
import { AnnotatableImageToolbar } from '../annotatable-image-surface';
import { DISABLED_EDITOR_ICON_HOVER_CLASS_NAME } from './styles.constants';

function joinClassNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

const EDITOR_FIELD_BORDER_CLASS_NAME = 'border-[color:var(--sniptale-control-edge)]';
const EDITOR_ICON_BUTTON_BASE_CLASS_NAME = [
  'inline-flex shrink-0 items-center justify-center border outline-none',
  'font-[family-name:var(--sniptale-font-interface)]',
  'cursor-pointer',
  'transition-[background-color,border-color,color,opacity,transform,translate] duration-150',
  'focus-visible:border-[color:var(--sniptale-control-focus-edge)]',
  'focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2',
  'focus-visible:outline-[color:var(--sniptale-color-focus-ring)]',
  'data-[focus-restoration=pointer]:focus-visible:outline-none',
  'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0',
].join(' ');
const EDITOR_ICON_BUTTON_IDLE_CLASS_NAME = [
  'border-transparent bg-transparent',
  'text-[var(--sniptale-color-text-secondary)] active:translate-y-px',
].join(' ');
const EDITOR_ICON_BUTTON_DEFAULT_TONE_CLASS_NAME = [
  'hover:border-[color:var(--sniptale-control-edge)]',
  'hover:text-[var(--sniptale-color-text-primary)]',
].join(' ');
const EDITOR_ICON_BUTTON_DANGER_TONE_CLASS_NAME = [
  'hover:border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_22%,var(--sniptale-control-edge)_78%)]',
  'hover:text-[var(--sniptale-color-danger)]',
].join(' ');
const EDITOR_ICON_BUTTON_ACTIVE_CLASS_NAME = [
  'border-[color:color-mix(in_srgb,var(--sniptale-color-accent)_34%,var(--sniptale-control-edge)_66%)]',
  'text-[var(--sniptale-color-accent)]',
  'hover:border-[color:color-mix(in_srgb,var(--sniptale-color-accent)_42%,var(--sniptale-control-edge)_58%)]',
  'hover:text-[var(--sniptale-color-accent-emphasis)]',
].join(' ');
export const EDITOR_TOOLBAR_SECTION_CLASS_NAME =
  'flex min-w-0 shrink-0 flex-wrap items-center gap-1.5 px-0.5 sm:flex-nowrap sm:px-1.5';
const EDITOR_TOOLBAR_DIVIDER_CLASS_NAME = 'mx-2.5 hidden h-8 lg:block';

const IMAGE_EDITOR_EDIT_PATH = [
  'm4 15 4-4c.928-.893 2.072-.893 3 0l3 3 1-1c.31-.298.644-.497.987-.596',
  'm2.433 3.206a2.1 2.1 0 0 1 2.97 2.97L18 22h-3v-3l3.42-3.39Z',
].join(' ');

export function ImageEditorIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      data-ui="popup.image-editor-icon"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <path d="M15 8h.01M11 20H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v4" />
      <path d={IMAGE_EDITOR_EDIT_PATH} />
    </svg>
  );
}

export function ScenarioEditorIcon({ className }: { className?: string }) {
  return <BookOpen aria-hidden="true" className={className} />;
}

export function EditorToolbarShell({
  children,
  className,
}: React.PropsWithChildren<{ className?: string }>) {
  return (
    <AnnotatableImageToolbar
      className={joinClassNames(
        'shrink-0 items-stretch gap-0 rounded-none border-x-0 border-t-0',
        className
      )}
    >
      {children}
    </AnnotatableImageToolbar>
  );
}

export function EditorToolbarDivider({ className }: { className?: string }) {
  return <EditorDivider className={joinClassNames(EDITOR_TOOLBAR_DIVIDER_CLASS_NAME, className)} />;
}

export function EditorToolbarSection({
  children,
  className,
  dataUi,
}: React.PropsWithChildren<{ className?: string; dataUi?: string }>) {
  return (
    <div
      className={joinClassNames(EDITOR_TOOLBAR_SECTION_CLASS_NAME, className)}
      {...(dataUi === undefined ? {} : { 'data-ui': dataUi })}
    >
      {children}
    </div>
  );
}

export function EditorDivider({
  vertical = true,
  className,
}: {
  vertical?: boolean;
  className?: string;
}) {
  return (
    <div
      className={joinClassNames(
        vertical ? 'h-full w-px min-h-4' : 'h-px w-full',
        'bg-[color:color-mix(in_srgb,var(--sniptale-control-edge)_80%,transparent)]',
        className
      )}
    />
  );
}

export const EditorIconButton = React.forwardRef<
  HTMLButtonElement,
  {
    title: string;
    onClick?: () => void;
    onMouseDown?: React.MouseEventHandler<HTMLButtonElement>;
    children: React.ReactNode;
    active?: boolean;
    variant?: 'tool' | 'utility' | 'property' | 'back';
    density?: 'compact';
    'aria-label'?: string;
    'aria-keyshortcuts'?: string | undefined;
    'data-hint-description'?: string | undefined;
    'data-hint-gesture'?: string | undefined;
    'data-hint-gesture-label'?: string | undefined;
    'aria-busy'?: React.AriaAttributes['aria-busy'];
    danger?: boolean;
    disabled?: boolean;
    className?: string;
    'data-ui'?: string;
    'aria-pressed'?: React.AriaAttributes['aria-pressed'];
  }
>(function EditorIconButton(
  {
    title,
    onClick,
    onMouseDown,
    children,
    active,
    variant = 'tool',
    density,
    'aria-label': ariaLabel,
    'aria-keyshortcuts': ariaKeyShortcuts,
    'data-hint-description': hintDescription,
    'data-hint-gesture': hintGesture,
    'data-hint-gesture-label': hintGestureLabel,
    'aria-busy': ariaBusy,
    danger,
    disabled,
    className,
    'data-ui': dataUi,
    'aria-pressed': ariaPressed,
  },
  ref
) {
  const scoped = useContext(CommandPressScope);
  const press = useCommandPress({ enabled: scoped, disabled, onClick });
  const buttonClassName = getEditorIconButtonClassName({
    scoped,
    compact: density === 'compact',
    property: variant === 'property' || variant === 'back',
    ...(active === undefined ? {} : { active }),
    ...(className === undefined ? {} : { className }),
    ...(danger === undefined ? {} : { danger }),
    ...(disabled === undefined ? {} : { disabled }),
  });

  return (
    <button
      ref={ref}
      type="button"
      title={title}
      aria-label={ariaLabel ?? title}
      aria-keyshortcuts={ariaKeyShortcuts}
      data-hint-description={hintDescription}
      data-hint-gesture={hintGesture}
      data-hint-gesture-label={hintGestureLabel}
      aria-busy={ariaBusy}
      aria-pressed={ariaPressed}
      onMouseDown={onMouseDown}
      {...press.props}
      data-command-press={scoped ? '' : undefined}
      data-pressing={press.pressed ? 'true' : undefined}
      data-command-chrome={scoped && variant === 'utility' ? 'true' : undefined}
      data-command-property={scoped && variant === 'property' ? 'true' : undefined}
      data-command-icon={scoped ? variant : undefined}
      disabled={disabled}
      data-active={active ? 'true' : 'false'}
      {...(dataUi === undefined ? {} : { 'data-ui': dataUi })}
      className={buttonClassName}
    >
      {scoped ? <span className="sniptale-command-content">{children}</span> : children}
    </button>
  );
});

function getEditorIconButtonClassName(props: {
  scoped?: boolean;
  compact?: boolean;
  property?: boolean;
  active?: boolean;
  className?: string;
  danger?: boolean;
  disabled?: boolean;
}) {
  return joinClassNames(
    EDITOR_ICON_BUTTON_BASE_CLASS_NAME,
    'rounded-[var(--sniptale-control-radius)]',
    props.compact
      ? 'size-[26px]'
      : props.scoped
        ? 'h-[var(--sniptale-control-height)] w-[var(--sniptale-control-height)]'
        : 'h-9 w-9',
    props.active ? '' : EDITOR_ICON_BUTTON_IDLE_CLASS_NAME,
    props.property
      ? [
          'border-transparent hover:border-transparent hover:bg-[var(--sniptale-color-surface-hover)]',
          'hover:text-[var(--sniptale-color-text-primary)]',
          props.active &&
            'bg-[var(--sniptale-color-surface-hover)] text-[var(--sniptale-color-text-primary)]',
        ]
          .filter(Boolean)
          .join(' ')
      : props.active
        ? EDITOR_ICON_BUTTON_ACTIVE_CLASS_NAME
        : props.danger
          ? EDITOR_ICON_BUTTON_DANGER_TONE_CLASS_NAME
          : EDITOR_ICON_BUTTON_DEFAULT_TONE_CLASS_NAME,
    props.disabled &&
      [
        'cursor-default opacity-55',
        DISABLED_EDITOR_ICON_HOVER_CLASS_NAME,
        'hover:border-[color:var(--sniptale-control-edge)]',
        'hover:text-[var(--sniptale-color-text-secondary)]',
        'active:translate-y-0',
      ].join(' '),
    props.className
  );
}

export const EditorBackButton = React.forwardRef<
  HTMLButtonElement,
  {
    label: string;
    onBack(): void;
    disabled?: boolean;
    showLabel?: boolean;
    className?: string;
    'data-ui'?: string;
  }
>(function EditorBackButton({ label, onBack, showLabel, className, ...props }, ref) {
  return (
    <EditorIconButton
      {...props}
      ref={ref}
      title={label}
      onClick={onBack}
      variant="back"
      className={joinClassNames('h-8!', showLabel ? 'w-auto! gap-2 px-2' : 'w-8!', className)}
    >
      <ArrowLeft size={16} aria-hidden="true" />
      {showLabel ? label : null}
    </EditorIconButton>
  );
});

export function ValueBadge({
  children,
  className,
  title,
}: {
  children: React.ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={joinClassNames(
        [
          'inline-flex items-center rounded-[var(--sniptale-control-radius)] border',
          'bg-[var(--sniptale-color-field)]',
          EDITOR_FIELD_BORDER_CLASS_NAME,
          'px-2 py-1 [font:var(--sniptale-control-value-font)] tabular-nums',
          'text-[var(--sniptale-color-text-secondary)]',
        ].join(' '),
        className
      )}
    >
      {children}
    </span>
  );
}
