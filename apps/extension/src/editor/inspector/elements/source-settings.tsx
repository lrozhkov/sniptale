import { useEffect, useRef, useState } from 'react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { CheckboxField } from '../../../ui/compact-inspector-controls';
import { TextField } from '../../chrome/ui';
import {
  useEditorVectorLibrarySession,
  useEditorVectorLibrarySnapshot,
} from '../../application/vector-elements/context';
import { editorElementsMessage as message } from './catalog';

export function EditorElementsSourceSettings() {
  const session = useEditorVectorLibrarySession(),
    state = useEditorVectorLibrarySnapshot();
  const [baseUrl, setBaseUrl] = useState(state.settings?.baseUrl ?? 'https://api.iconify.design/');
  const sourceEdited = useRef(false);
  useEffect(() => {
    if (!sourceEdited.current && state.settings) setBaseUrl(state.settings.baseUrl);
  }, [state.settings]);
  const [consent, setConsent] = useState(false);
  return (
    <section className="space-y-2">
      <TextField
        label={message('source')}
        value={baseUrl}
        onChange={(event) => {
          sourceEdited.current = true;
          setBaseUrl(event.target.value);
        }}
        disabled={state.busy}
        data-ui="editor.elements.source-url"
      />
      <p className="leading-5 text-[var(--sniptale-color-text-secondary)]">
        {message('networkDisclosure')}
      </p>
      <label className="flex items-start gap-2 leading-5">
        <CheckboxField
          standalone
          label={message('consent')}
          value={consent}
          onChange={setConsent}
          disabled={state.busy}
          dataUi="editor.elements.consent"
        />
        <span>{message('consent')}</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <ProductActionButton
          tone="secondary"
          compact
          type="button"
          disabled={!consent || state.busy || !state.settings}
          onClick={() => void session.enableSource(baseUrl, consent)}
          data-ui="editor.elements.enable-network"
        >
          {message('enable')}
        </ProductActionButton>
        {state.settings?.networkEnabled ? (
          <ProductActionButton
            tone="secondary"
            compact
            type="button"
            disabled={state.busy}
            onClick={() => void session.saveSettings({ networkEnabled: false })}
          >
            {message('disable')}
          </ProductActionButton>
        ) : null}
        <ProductActionButton
          tone="secondary"
          compact
          type="button"
          disabled={!state.settings?.networkEnabled || state.busy}
          onClick={() => void session.checkConnection()}
          data-ui="editor.elements.check-source"
        >
          {message('testConnection')}
        </ProductActionButton>
      </div>
      {state.connected ? <p role="status">{message('connected')}</p> : null}
    </section>
  );
}
