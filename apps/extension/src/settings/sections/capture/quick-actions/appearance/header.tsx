import { useEffect, useRef, useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { QuickActionAppearance } from '../../../../../contracts/quick-action-appearance';
import { WindowHeaderSettings } from '../../../../../workflows/browser-frame/settings';
import { WindowHeaderScaleField } from '../../../../../workflows/browser-frame/scale-field';
import {
  importWindowHeaderIcon,
  WINDOW_HEADER_ICON_ACCEPT,
} from '../../../../../workflows/browser-frame/local-icon';
import { SelectField, TextField, ToggleField } from '../../../../../ui/compact-inspector-controls';
import { translate } from '../../../../../platform/i18n';
import { SettingsGroup } from '../../../../section-surface';
import { settingsErrorClassName } from '../../../../section-surface/classes';

type AppearanceSettingsProps = {
  value: QuickActionAppearance;
  onChange(value: QuickActionAppearance): void;
};

function useUploadedQuickActionIcon(props: AppearanceSettingsProps) {
  const latest = useRef(props);
  latest.current = props;
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setError(false);
  }, [props.value.faviconMode, props.value.header?.kind, props.value.header?.faviconEnabled]);
  const upload = async (file: File) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError(false);
    try {
      const icon = await importWindowHeaderIcon(file, controller.signal);
      controller.signal.throwIfAborted();
      if (!icon) throw new Error('Icon is unavailable');
      const current = latest.current;
      if (current.value.header?.kind !== 'browser' || current.value.faviconMode !== 'upload')
        return;
      current.onChange({
        ...current.value,
        header: {
          ...current.value.header,
          faviconEnabled: true,
          faviconSource: 'file',
          faviconDataUrl: icon,
        },
      });
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (request.current === controller && !controller.signal.aborted) {
        request.current = null;
        setBusy(false);
      }
    }
  };
  return { input, busy, error, upload };
}

function QuickActionFaviconSettings(props: AppearanceSettingsProps) {
  const { input, busy, error, upload } = useUploadedQuickActionIcon(props);
  const update = (patch: Partial<QuickActionAppearance>) =>
    props.onChange({ ...props.value, ...patch });
  const header = props.value.header;
  const clearIcon = (enabled: boolean) => {
    if (!header) return;
    const { faviconDataUrl: _icon, faviconSource: _source, ...rest } = header;
    update({ header: { ...rest, faviconEnabled: enabled } });
  };
  if (!header || header.kind !== 'browser') return null;
  return (
    <>
      <ToggleField
        label={translate('settings.quickActions.appearanceIconEnabled')}
        presentation="segments"
        value={header.faviconEnabled}
        onChange={clearIcon}
      />
      {header.faviconEnabled ? (
        <>
          <SelectField
            label={translate('settings.quickActions.appearanceIconSource')}
            value={props.value.faviconMode}
            options={[
              { value: 'page', label: translate('settings.quickActions.appearanceIconPage') },
              {
                value: 'upload',
                label: translate('settings.quickActions.appearanceIconUpload'),
              },
              {
                value: 'website',
                label: translate('settings.quickActions.appearanceIconWebsite'),
              },
            ]}
            onChange={(faviconMode) => {
              const { faviconDataUrl: _icon, faviconSource: _source, ...rest } = header;
              update({ faviconMode, header: rest });
            }}
          />
          {props.value.faviconMode === 'website' ? (
            <TextField
              label={translate('settings.quickActions.appearanceIconWebsiteAddress')}
              value={props.value.faviconWebsite}
              maxLength={2048}
              onChange={(event) => update({ faviconWebsite: event.target.value })}
            />
          ) : null}
          {props.value.faviconMode === 'upload' ? (
            <div className="flex items-center gap-2 px-2">
              <input
                ref={input}
                type="file"
                accept={WINDOW_HEADER_ICON_ACCEPT}
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void upload(file);
                }}
              />
              <ProductActionButton
                compact
                tone="secondary"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                {translate('settings.quickActions.appearanceUploadIcon')}
              </ProductActionButton>
              {header.faviconDataUrl ? (
                <img
                  src={header.faviconDataUrl}
                  width={24}
                  height={24}
                  alt=""
                  className="shrink-0 rounded-[4px]"
                />
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
      {error ? (
        <p role="alert" className={settingsErrorClassName}>
          {translate('windowHeader.fileUnavailable')}
        </p>
      ) : null}
    </>
  );
}

export function QuickActionHeaderSettings(props: AppearanceSettingsProps) {
  const update = (patch: Partial<QuickActionAppearance>) =>
    props.onChange({ ...props.value, ...patch });
  const sourceOptions = [
    { value: 'page' as const, label: translate('settings.quickActions.appearancePageSource') },
    { value: 'static' as const, label: translate('settings.quickActions.appearanceStaticSource') },
  ];
  const header = props.value.header;
  const usesPageData =
    props.value.titleSource === 'page' ||
    (header?.kind === 'browser' &&
      (props.value.addressSource === 'page' ||
        (header.faviconEnabled && props.value.faviconMode === 'page')));
  return (
    <div className="space-y-3">
      <WindowHeaderSettings
        header={header ?? undefined}
        onChange={(next) =>
          update({
            header: next
              ? {
                  ...next,
                  ...(header?.scaleMode === undefined ? {} : { scaleMode: header.scaleMode }),
                }
              : null,
          })
        }
        renderGroup={(kind, children) =>
          kind === 'appearance' ? (
            <SettingsGroup title={translate('windowHeader.appearance')}>
              {children}
              {header ? (
                <WindowHeaderScaleField
                  value={header.scaleMode}
                  onChange={(scaleMode) => update({ header: { ...header, scaleMode } })}
                />
              ) : null}
            </SettingsGroup>
          ) : (
            <SettingsGroup title={translate('windowHeader.content')}>
              {children}
              {header?.kind === 'browser' ? <QuickActionFaviconSettings {...props} /> : null}
              {usesPageData ? (
                <p className="px-2 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
                  {translate('settings.quickActions.appearanceSourcesHint')}
                </p>
              ) : null}
            </SettingsGroup>
          )
        }
        titleField={
          <div className="sniptale-parameter-stack min-w-0">
            <SelectField
              label={translate('settings.quickActions.appearanceTitleSource')}
              value={props.value.titleSource}
              options={sourceOptions}
              onChange={(titleSource) => update({ titleSource })}
            />
            {props.value.titleSource === 'static' && header ? (
              <TextField
                label={translate(
                  header.kind === 'browser' ? 'windowHeader.tabTitle' : 'windowHeader.windowTitle'
                )}
                value={header.title}
                maxLength={512}
                onChange={(event) => update({ header: { ...header, title: event.target.value } })}
              />
            ) : null}
          </div>
        }
        addressField={
          <div className="sniptale-parameter-stack min-w-0 flex-1">
            <SelectField
              label={translate('settings.quickActions.appearanceAddressSource')}
              value={props.value.addressSource}
              options={sourceOptions}
              onChange={(addressSource) => update({ addressSource })}
            />
            {props.value.addressSource === 'static' && header ? (
              <TextField
                label={translate('windowHeader.address')}
                value={header.url}
                maxLength={2048}
                onChange={(event) => update({ header: { ...header, url: event.target.value } })}
              />
            ) : null}
          </div>
        }
        faviconControls={<></>}
      />
    </div>
  );
}
