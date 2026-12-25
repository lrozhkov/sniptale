import { SegmentedRow, TextField } from '../../ui/compact-inspector-controls';
import { useEffect, useState, type ReactNode } from 'react';
import { type WindowHeader } from '@sniptale/runtime-contracts/window-header';
import { translate, useAppLocale } from '../../platform/i18n';
import { useWindowHeaderEditing, type WindowHeaderSettingsProps } from './editing';
import { WindowHeaderIconControls } from './icon-controls';
import { useInspectorLayout } from '../../ui/compact-inspector-controls/layout';

const WINDOW_HEADER_PLATFORMS = [
  { id: 'windows', labelKey: 'windowHeader.windows' },
  { id: 'macos', labelKey: 'windowHeader.macos' },
  { id: 'linux', labelKey: 'windowHeader.linux' },
] as const;

const WINDOW_HEADER_PLATFORM_SELECTED_CLASS = [
  'border-[color-mix(in_srgb,var(--sniptale-color-accent)_68%,var(--sniptale-color-field-border))]',
  'bg-[color-mix(in_srgb,var(--sniptale-color-accent)_12%,var(--sniptale-color-surface-panel))]',
  'font-medium text-[var(--sniptale-color-accent)]',
].join(' ');

function WindowPlatformPreview(props: {
  platform: WindowHeader['style'];
  theme: WindowHeader['theme'];
}) {
  const tone =
    props.theme === 'dark' ? 'bg-[#373945] text-[#e3e5ee]' : 'bg-[#e1e4eb] text-[#545665]';
  const align = props.platform === 'macos' ? 'justify-start' : 'justify-end';
  return (
    <span
      data-platform={props.platform}
      data-tone={props.theme}
      aria-hidden="true"
      className={`flex h-[18px] w-full items-center gap-1 rounded-t-[4px] px-1.5 ${align} ${tone}`}
    >
      {props.platform === 'windows' ? (
        <>
          <i className="block h-[1px] w-[5px] border-t border-current" />
          <i className="block h-[5px] w-[5px] border border-current" />
          <i className="block h-[5px] w-[5px] border border-current" />
        </>
      ) : props.platform === 'macos' ? (
        <>
          <i className="block h-[5px] w-[5px] rounded-full bg-current" />
          <i className="block h-[5px] w-[5px] rounded-full bg-current" />
          <i className="block h-[5px] w-[5px] rounded-full bg-current" />
        </>
      ) : (
        <i className="block h-[5px] w-[5px] rounded-full bg-current" />
      )}
    </span>
  );
}

/** Shared controls for explicit window-header edits in image and video editors. */
export function WindowHeaderSettings({
  header,
  rememberedHeader,
  onChange,
  disabled = false,
  allowNone = true,
  titleField,
  addressField,
  faviconControls,
  renderGroup,
}: WindowHeaderSettingsProps & {
  titleField?: ReactNode;
  addressField?: ReactNode;
  faviconControls?: ReactNode;
  renderGroup?: (kind: 'appearance' | 'content', children: ReactNode) => ReactNode;
}) {
  useAppLocale();
  const inspector = useInspectorLayout();
  const editing = useWindowHeaderEditing({ header, rememberedHeader, onChange, disabled });
  const iconControls =
    faviconControls ??
    (header?.kind === 'browser' ? (
      <WindowHeaderIconControls
        header={header}
        busy={editing.busy}
        onWebsite={editing.toggleFavicon}
        onClearFile={editing.clearFile}
        onFile={editing.loadFile}
      />
    ) : null);
  return (
    <fieldset
      disabled={disabled}
      className={inspector ? 'sniptale-parameter-stack' : 'min-w-0 space-y-3'}
      data-ui="window-header-settings"
    >
      <HeaderSegments<'none' | WindowHeader['kind']>
        label={translate('windowHeader.type')}
        hideLabel
        value={header?.kind ?? 'none'}
        options={[
          ...(allowNone ? [{ id: 'none' as const, label: translate('windowHeader.none') }] : []),
          { id: 'browser', label: translate('windowHeader.browser') },
          { id: 'application', label: translate('windowHeader.application') },
        ]}
        onChange={editing.changeKind}
      />
      {header ? (
        <>
          <HeaderGroup
            render={renderGroup ? (children) => renderGroup('appearance', children) : undefined}
          >
            <div
              className="grid min-w-0 grid-cols-3 gap-1.5"
              role="group"
              aria-label={translate('windowHeader.style')}
            >
              {WINDOW_HEADER_PLATFORMS.map((platform) => {
                const selected = header.style === platform.id;
                return (
                  <button
                    key={platform.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => editing.patch({ style: platform.id })}
                    className={[
                      'grid min-w-0 gap-1 rounded-[var(--sniptale-editor-radius,6px)] border p-[5px]',
                      'text-center text-[12px] leading-4',
                      'motion-safe:transition-colors motion-safe:duration-150',
                      selected
                        ? WINDOW_HEADER_PLATFORM_SELECTED_CLASS
                        : [
                            'border-[var(--sniptale-color-field-border)]',
                            'bg-[var(--sniptale-color-field)]',
                            'text-[var(--sniptale-color-text-secondary)]',
                            'enabled:cursor-pointer enabled:hover:border-[var(--sniptale-color-field-focus)]',
                            'enabled:hover:text-[var(--sniptale-color-text-primary)]',
                          ].join(' '),
                    ].join(' ')}
                  >
                    <WindowPlatformPreview platform={platform.id} theme={header.theme} />
                    <span className="truncate">{translate(platform.labelKey)}</span>
                  </button>
                );
              })}
            </div>
            <HeaderSegments
              label={translate('windowHeader.theme')}
              value={header.theme}
              options={[
                { id: 'light', label: translate('windowHeader.light') },
                { id: 'dark', label: translate('windowHeader.dark') },
              ]}
              onChange={(theme) => editing.patch({ theme })}
            />
          </HeaderGroup>
          <HeaderGroup
            render={renderGroup ? (children) => renderGroup('content', children) : undefined}
          >
            {titleField ?? (
              <HeaderTextField
                label={translate(
                  header.kind === 'browser' ? 'windowHeader.tabTitle' : 'windowHeader.windowTitle'
                )}
                value={header.title}
                placeholder={translate(
                  header.kind === 'browser'
                    ? 'windowHeader.tabTitlePlaceholder'
                    : 'windowHeader.windowTitlePlaceholder'
                )}
                maxLength={512}
                onCommit={(title) => editing.patch({ title })}
              />
            )}
            {header.kind === 'browser' ? (
              <div className={inspector ? 'min-w-0' : 'flex min-w-0 items-end gap-1.5'}>
                {addressField ?? (
                  <HeaderTextField
                    label={translate('windowHeader.address')}
                    value={header.url}
                    maxLength={2048}
                    placeholder="example.com"
                    onCommit={editing.changeAddress}
                    trailingActions={inspector ? iconControls : undefined}
                  />
                )}
                {inspector && !addressField ? null : iconControls}
              </div>
            ) : null}
          </HeaderGroup>
        </>
      ) : null}
      {editing.error ? (
        <p role="alert" className="text-xs text-[color:var(--sniptale-color-danger)]">
          {editing.error}
        </p>
      ) : null}
    </fieldset>
  );
}

function HeaderSegments<T extends string>({
  label,
  value,
  options,
  onChange,
  hideLabel = false,
}: {
  hideLabel?: boolean;
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const inspector = useInspectorLayout();
  if (inspector)
    return (
      <SegmentedRow
        label={hideLabel ? undefined : label}
        columns={options.length === 2 ? 2 : 3}
        ariaLabel={label}
        value={value}
        options={options.map((option) => ({ value: option.id, label: option.label }))}
        onChange={onChange}
      />
    );
  return (
    <div className="min-w-0 space-y-1.5">
      <span
        hidden={hideLabel}
        className={[
          'text-[length:var(--sniptale-compact-font-size,12px)] font-semibold',
          'text-[color:var(--sniptale-color-text-secondary)]',
        ].join(' ')}
      >
        {label}
      </span>
      <SegmentedRow
        columns={options.length === 2 ? 2 : 3}
        ariaLabel={label}
        value={value}
        options={options.map((option) => ({ value: option.id, label: option.label }))}
        onChange={onChange}
      />
    </div>
  );
}

/** A field owns its disposable draft; expensive artwork updates only on completion. */
function HeaderTextField({
  label,
  value,
  maxLength,
  placeholder,
  trailingActions,
  onCommit,
}: {
  label: string;
  value: string;
  maxLength: number;
  placeholder?: string;
  trailingActions?: ReactNode;
  onCommit: (value: string) => void | Promise<void>;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <TextField
      label={label}
      value={draft}
      maxLength={maxLength}
      placeholder={placeholder}
      trailingActions={trailingActions}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => {
        const next = event.target.value.slice(0, maxLength).replace(/[\uD800-\uDFFF]/gu, '');
        if (next !== value) void onCommit(next);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.currentTarget.value = value;
          setDraft(value);
          event.currentTarget.blur();
        } else if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function HeaderGroup(props: {
  children: ReactNode;
  render?: ((children: ReactNode) => ReactNode) | undefined;
}) {
  return <>{props.render ? props.render(props.children) : props.children}</>;
}
