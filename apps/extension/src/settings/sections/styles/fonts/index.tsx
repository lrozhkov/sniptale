import { useCallback, useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ProductInput } from '@sniptale/ui/product-form-controls';
import {
  SettingsGroup,
  settingsSectionClassName,
  SettingsSectionHeaderActions,
} from '../../../section-surface';
import { translate, useAppLocale } from '../../../../platform/i18n';
import {
  availableFiles,
  bundledFonts,
  requestSystemAccess,
  systemAccessState,
} from '../../../../workflows/fonts/catalog';
import { beginFontImport } from '../../../../workflows/fonts/import';
import { FontSample } from '../../../../ui/font-field/sample';
import { FontFileRow } from './file';
import './styles.css';

type Result = {
  name: string;
  status: Awaited<ReturnType<ReturnType<typeof beginFontImport>>>;
  retry?: File;
};

function SystemAccess() {
  const [state, setState] = useState<Awaited<ReturnType<typeof systemAccessState>>>();
  useEffect(() => {
    const refresh = () => {
      void systemAccessState().then(setState);
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  const message =
    state === 'unavailable' ? 'fonts.noApi' : state ? (`fonts.${state}` as const) : 'fonts.loading';
  return (
    <SettingsGroup title={translate('fonts.system')}>
      <div className="settings-font-access">
        <p role="status">{translate(message)}</p>
        {(state === 'prompt' || state === 'denied') && (
          <ProductActionButton
            tone="secondary"
            compact
            type="button"
            onClick={() => void requestSystemAccess().then(setState)}
          >
            {translate('fonts.request')}
          </ProductActionButton>
        )}
      </div>
    </SettingsGroup>
  );
}

export function FontsSection() {
  useAppLocale();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const [failed, setFailed] = useState(false);
  const [files, setFiles] = useState<Awaited<ReturnType<typeof availableFiles>>>([]);
  const [search, setSearch] = useState('');
  const refresh = useCallback(async () => {
    try {
      setFiles(await availableFiles());
      setReady(true);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  const add = async (batch: File[]) => {
    if (busy || !batch.length) return;
    const uploadFont = beginFontImport();
    setBusy(true);
    setResults([]);
    try {
      for (const file of batch) {
        const status = await uploadFont(file);
        if (status === 'cancelled') {
          setResults([{ name: file.name, status }]);
          break;
        }
        setResults((previous) => [
          ...previous,
          { name: file.name, status, ...(status === 'failed' ? { retry: file } : {}) },
        ]);
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  };
  const filter = search.trim().toLocaleLowerCase();
  const rows = files
    .filter((file) =>
      [file.family, file.style, file.fullName].some((name) =>
        name.toLocaleLowerCase().includes(filter)
      )
    )
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
  return (
    <section
      className={settingsSectionClassName + ' settings-font-library'}
      data-ui="settings.fonts"
    >
      <SettingsSectionHeaderActions>
        <ProductActionButton
          type="button"
          compact
          disabled={!ready || busy}
          onClick={() => input.current?.click()}
          data-ui="font-add"
        >
          <Plus size={16} aria-hidden />
          {translate('fonts.add')}
        </ProductActionButton>
      </SettingsSectionHeaderActions>
      <input
        ref={input}
        hidden
        multiple
        type="file"
        accept=".ttf,.otf,.woff,.woff2"
        data-ui="font-upload"
        aria-label={translate('fonts.add')}
        onChange={(event) => {
          const batch = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          void add(batch);
        }}
      />
      <SettingsGroup
        title={translate('fonts.personal')}
        description={translate('fonts.uploadHint')}
      >
        {failed && (
          <div role="alert">
            {translate('fonts.downloadError')}
            <ProductActionButton
              compact
              tone="secondary"
              type="button"
              onClick={() => void refresh()}
            >
              {translate('fonts.retry')}
            </ProductActionButton>
          </div>
        )}
        {results.length > 0 && (
          <div aria-live="polite">
            {results.map(({ name, status, retry }, index) => (
              <div
                className="settings-font-result"
                key={index}
                data-error={['invalid', 'tooLarge', 'failed'].includes(status)}
              >
                <span>
                  {name} · {translate(`fonts.${status}`)}
                </span>
                {retry && (
                  <ProductActionButton
                    compact
                    tone="secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => void add([retry])}
                  >
                    {translate('fonts.retry')}
                  </ProductActionButton>
                )}
              </div>
            ))}
          </div>
        )}
        {!!files.length && (
          <ProductInput
            type="search"
            aria-label={translate('fonts.search')}
            value={search}
            placeholder={translate('fonts.search')}
            onChange={(event) => setSearch(event.currentTarget.value)}
          />
        )}
        {rows.map((file) => (
          <FontFileRow key={file.incarnation} file={file} reload={refresh} />
        ))}
        {!rows.length && !!files.length && <p role="status">{translate('fonts.empty')}</p>}
      </SettingsGroup>
      <SystemAccess />
      <SettingsGroup title={translate('fonts.builtin')}>
        {bundledFonts.map((font) => (
          <div className="settings-font-item" key={font.id}>
            <FontSample font={font} label={font.family} text={translate('fonts.preview')} />
            <span className="settings-font-status">{translate('fonts.portable')}</span>
          </div>
        ))}
      </SettingsGroup>
    </section>
  );
}
