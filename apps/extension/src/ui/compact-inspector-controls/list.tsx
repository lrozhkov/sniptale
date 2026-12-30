import type React from 'react';
import { DiamondPlus, Plus } from 'lucide-react';
import { cx } from './shared';

/** A single size and stroke for creation commands, including their icon-only form. */
export function InspectorAddIcon({ keyframe = false }: { keyframe?: boolean }) {
  const Icon = keyframe ? DiamondPlus : Plus;
  return <Icon size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />;
}

export interface PresetListItem {
  id: string;
  label: string;
  preview?: React.ReactNode;
  selected?: boolean;
  system?: boolean;
  supplement?: React.ReactNode;
  onApply: () => void;
}

export interface PresetListGroup {
  id: string;
  label: string;
  templates: readonly PresetListItem[];
}

export function PresetRow({ item }: { item: PresetListItem }) {
  return (
    <button
      type="button"
      aria-pressed={item.selected}
      title={item.label}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        item.onApply();
      }}
      {...(item.system === undefined ? {} : { 'data-preset-system': String(item.system) })}
      data-ui="shared.ui.compact-inspector.preset-row"
      data-editor-template-card={item.id}
      data-preset-row={item.id}
      className={cx(
        'flex min-h-[var(--sniptale-control-height)] w-full items-center gap-2.5',
        'rounded-[var(--sniptale-control-radius)] border px-2.5 py-1.5 text-left',
        'font-[family-name:var(--sniptale-font-interface)] transition',
        'border-[color:var(--sniptale-control-edge)]',
        'bg-[color:var(--sniptale-color-field)]',
        'hover:border-[color:var(--sniptale-control-focus-edge)]',
        'hover:bg-[color:var(--sniptale-color-field-hover)]',
        item.selected &&
          'border-[color:var(--sniptale-control-focus-edge)] bg-[color:var(--sniptale-color-field-selected)]'
      )}
    >
      {item.preview ? (
        <span
          className={cx(
            'flex h-4 w-12 shrink-0 items-center justify-center',
            item.selected
              ? 'text-[color:var(--sniptale-color-accent)]'
              : 'text-[color:var(--sniptale-color-text-secondary)]'
          )}
        >
          {item.preview}
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span
          className={cx(
            'block truncate text-[13px] leading-[18px]',
            item.selected
              ? 'font-medium text-[color:var(--sniptale-color-accent)]'
              : 'font-normal text-[color:var(--sniptale-color-text-primary)]'
          )}
        >
          {item.label}
        </span>
        {item.supplement}
      </span>
    </button>
  );
}

export function PresetGroup({ group }: { group: PresetListGroup }) {
  if (group.templates.length === 0) {
    return null;
  }

  return (
    <section className="space-y-1.5" data-ui="shared.ui.compact-inspector.preset-group">
      <div className="flex items-center justify-between gap-3 px-1">
        <span
          className="font-[family-name:var(--sniptale-font-interface)] text-[12px] font-medium leading-4
          text-[color:var(--sniptale-color-text-secondary)]"
        >
          {group.label}
        </span>
        <span
          className="font-[family-name:var(--sniptale-font-interface)] text-[12px] font-medium tabular-nums
          text-[color:var(--sniptale-color-text-muted)]"
        >
          {group.templates.length}
        </span>
      </div>
      <div className="space-y-1.5">
        {group.templates.map((item) => (
          <PresetRow key={item.id} item={item} />
        ))}
      </div>
    </section>
  );
}

export function PresetList(props: {
  emptyLabel: React.ReactNode;
  groups: readonly PresetListGroup[];
  saveDisabled?: boolean | undefined;
  saveLabel?: React.ReactNode;
  onSave?: () => void;
}) {
  const nonEmptyGroups = props.groups.filter((group) => group.templates.length > 0);

  return (
    <div className="space-y-3" data-ui="shared.ui.compact-inspector.preset-list">
      {nonEmptyGroups.length > 0 ? (
        nonEmptyGroups.map((group) => <PresetGroup key={group.id} group={group} />)
      ) : (
        <EmptyState>{props.emptyLabel}</EmptyState>
      )}
      {props.onSave && props.saveLabel ? (
        <FileActionRow
          disabled={props.saveDisabled}
          icon={<InspectorAddIcon />}
          onClick={props.onSave}
        >
          {props.saveLabel}
        </FileActionRow>
      ) : null}
    </div>
  );
}

export interface FileActionRowProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
  icon?: React.ReactNode;
}

export function FileActionRow({
  children,
  className,
  icon,
  type,
  ...buttonProps
}: FileActionRowProps) {
  return (
    <button
      type={type ?? 'button'}
      {...buttonProps}
      className={cx(
        'flex min-h-[var(--sniptale-control-height)] w-full items-center justify-center gap-2',
        'rounded-[var(--sniptale-control-radius)] border px-3',
        'font-[family-name:var(--sniptale-font-interface)] text-[13px] font-medium leading-[18px] transition',
        'border-[color:var(--sniptale-control-edge)]',
        'bg-[color:var(--sniptale-color-field)]',
        'text-[color:var(--sniptale-color-text-primary)]',
        'hover:border-[color:var(--sniptale-control-focus-edge)]',
        'hover:bg-[color:var(--sniptale-color-field-hover)]',
        buttonProps.disabled && 'cursor-not-allowed opacity-55',
        className
      )}
    >
      {icon}
      {children}
    </button>
  );
}

export function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <div
      className={cx(
        'rounded-[var(--sniptale-radius-md)] border border-dashed px-3 py-4 text-center',
        'font-[family-name:var(--sniptale-font-interface)] text-[12px] font-medium',
        'border-[color:var(--sniptale-control-edge)]',
        'text-[color:var(--sniptale-color-text-muted)]'
      )}
    >
      {children}
    </div>
  );
}
