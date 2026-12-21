// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SpeechTranscriptionModelField } from './speech-profile';

vi.mock('../../features/ai/model-selector', () => ({
  AIModelSelector: (props: {
    loading?: boolean;
    selectedModelId: string | null;
    onSelect(id: string | null): void;
  }) => (
    <div data-loading={String(Boolean(props.loading))}>
      <span>{props.selectedModelId}</span>
      <button onClick={() => props.onSelect('model')}>Choose configured model</button>
      <button onClick={() => props.onSelect(null)}>Clear configured model</button>
    </div>
  ),
}));

it('keeps the transcription selector through loading, failure and selection changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const select = vi.fn();
  const speech: ComponentProps<typeof SpeechTranscriptionModelField>['speech'] = {
    catalogs: null,
    configurationFailed: false,
    modelId: '',
    setModelId: select,
  };
  const render = () =>
    act(async () => {
      root.render(<SpeechTranscriptionModelField speech={speech} />);
    });
  const click = (text: string) =>
    act(async () => {
      const button = Array.from(host.querySelectorAll('button')).find(
        (node) => node.textContent === text
      );
      if (!button) throw new Error('Missing model action');
      button.click();
    });
  try {
    await render();
    expect(host.querySelector('[data-loading]')?.getAttribute('data-loading')).toBe('true');
    speech.configurationFailed = true;
    await render();
    expect(host.querySelector('[data-loading]')?.getAttribute('data-loading')).toBe('false');
    speech.configurationFailed = false;
    speech.catalogs = {
      transcription: {
        models: [
          { id: 'model', modelCode: 'fixture', displayName: 'Model', providerId: 'provider' },
        ],
        providers: [],
      },
    };
    await render();
    expect(host.querySelector('[data-loading]')?.getAttribute('data-loading')).toBe('false');
    await click('Choose configured model');
    expect(select).toHaveBeenLastCalledWith('model');
    await click('Clear configured model');
    expect(select).toHaveBeenLastCalledWith('');
    await act(async () =>
      root.render(<SpeechTranscriptionModelField speech={{ ...speech, modelId: 'model' }} />)
    );
    expect(host.textContent).toContain('model');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
