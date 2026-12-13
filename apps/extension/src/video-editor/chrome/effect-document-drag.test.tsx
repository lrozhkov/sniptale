// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  EffectDocumentDragProvider,
  useCatalogToolDrag,
  useEffectDocumentDrag,
} from './effect-document-drag';

function Catalog({ apply, locked }: { apply: () => void; locked: boolean }) {
  const source = useCatalogToolDrag<string>('clipTool', (tool, target, time) =>
    !locked && tool === 'zoom' && target.kind === 'clip' && target.clipId === 'video' && time === 2
      ? { apply }
      : null
  );
  return (
    <button type="button" {...source('zoom')}>
      Zoom
    </button>
  );
}

function Destination() {
  const { drag } = useEffectDocumentDrag();
  const target = { kind: 'clip' as const, clipId: 'video' };
  const tool = drag?.kind === 'clipTool' ? drag : null;
  return <div onDrop={(event) => tool?.drop(event, target, 2)}>{tool ? 'active' : 'idle'}</div>;
}

it('only commits a local drag while its source and target are available', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const apply = vi.fn();
  const render = (state: 'ready' | 'locked' | 'closed') =>
    act(() =>
      root.render(
        <EffectDocumentDragProvider>
          {state !== 'closed' && <Catalog locked={state === 'locked'} apply={apply} />}
          <Destination />
        </EffectDocumentDragProvider>
      )
    );
  const send = (type: 'dragstart' | 'drop', data = new Map<string, string>()) => {
    const node = host.querySelector(type === 'drop' ? 'div' : 'button')!;
    const event = new Event(type, { bubbles: true });
    Object.defineProperty(event, 'dataTransfer', {
      value: {
        setData: (name: string, value: string) => data.set(name, value),
        getData: (name: string) => data.get(name) ?? '',
      },
    });
    act(() => {
      node.dispatchEvent(event);
    });
    return data;
  };
  try {
    render('ready');
    const canceled = send('dragstart');
    expect(host.textContent).toContain('active');
    act(() => {
      window.dispatchEvent(new Event('dragend'));
    });
    expect(host.textContent).toContain('idle');
    const blocked = send('dragstart');
    render('locked');
    send('drop', blocked);
    render('ready');
    const stale = send('dragstart');
    render('closed');
    send('drop', stale);
    render('ready');
    const current = send('dragstart');
    send('drop', canceled);
    send('drop');
    expect(apply).not.toHaveBeenCalled();
    send('drop', current);
    expect(host.textContent).toContain('idle');
    send('drop', current);
    expect(apply).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
