import { act, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { vi } from 'vitest';
import { InspectorLayout } from '../../../../../ui/compact-inspector-controls/layout';
import { createProjectWithMediaTrack } from '../../../../project/state/clip-property/content.test-support';
import { createVideoEditorProjectTestStore } from '../../../../project/state/test-store.test-support';
import type { SourceCursor } from './source-cursor';

export function mountSourceInspector(Panel: ComponentType<Parameters<typeof SourceCursor>[0]>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const store = createVideoEditorProjectTestStore();
  store.getState().setProject(createProjectWithMediaTrack());
  const project = () => store.getState().project!;
  const clip = () => project().clips.find((c) => c.type === 'VIDEO')!;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  let currentTime = 0;
  let locked = false;
  function show(time = currentTime, disabled = locked) {
    currentTime = time;
    locked = disabled;
    act(() =>
      root.render(
        <InspectorLayout>
          <Panel
            project={project()}
            clip={clip()}
            currentTime={time}
            locked={disabled}
            onEditMediaClip={store.getState().editMediaClip}
          />
        </InspectorLayout>
      )
    );
  }
  function click(label: string, index = 0) {
    const button = [...host.querySelectorAll('button')].filter(
      (el) => el.textContent === label || el.getAttribute('aria-label') === label
    )[index];
    if (!button) throw new Error('Missing ' + label + ' in ' + host.textContent);
    act(() => button.click());
    show();
  }
  show();
  return {
    project,
    clip,
    host,
    show,
    click,
    dispose() {
      act(() => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    },
  };
}
