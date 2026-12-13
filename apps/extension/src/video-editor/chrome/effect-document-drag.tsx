import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  VideoEditorEffectDocumentDragPayload,
  VideoEditorEffectApplicationTarget,
} from '../contracts/effect-document-drag';

const toolMime = 'application/x-sniptale-video-tool';
type ToolTarget = Extract<
  VideoEditorEffectApplicationTarget,
  { kind: 'clip' | 'junction' | 'transition' }
>;
interface ToolAction {
  apply: () => void;
  interval?: { startTime: number; duration: number };
}
export interface ToolDrag {
  kind: 'clipTool' | 'cutTool';
  resolve(target: ToolTarget, time: number): ToolAction | null;
  drop(event: React.DragEvent, target: ToolTarget, time: number): void;
}
type Drag = (VideoEditorEffectDocumentDragPayload & { duration: number }) | ToolDrag;

export function useCatalogToolDrag<T>(
  kind: ToolDrag['kind'],
  resolve: (tool: T, target: ToolTarget, time: number) => ToolAction | null
) {
  const session = useEffectDocumentDrag();
  const current = useRef<typeof resolve | null>(null);
  useLayoutEffect(() => {
    current.current = resolve;
    return () => {
      current.current = null;
    };
  }, [resolve]);
  return (tool: T) => ({
    draggable: true,
    onDragStart(event: React.DragEvent) {
      const token = crypto.randomUUID();
      event.dataTransfer.setData(toolMime, token);
      event.dataTransfer.effectAllowed = 'copy';
      session.start({
        kind,
        resolve: (target, time) => current.current?.(tool, target, time) ?? null,
        drop(event, target, time) {
          if (event.dataTransfer.getData(toolMime) !== token) return;
          session.end();
          current.current?.(tool, target, time)?.apply();
        },
      });
    },
  });
}
const Context = createContext<{ drag: Drag | null; start(value: Drag): void; end(): void }>({
  drag: null,
  start: () => undefined,
  end: () => undefined,
});

/** One disposable drag session shared by the source catalog and timeline placement preview. */
export function EffectDocumentDragProvider({ children }: { children: ReactNode }) {
  const [drag, setDrag] = useState<Drag | null>(null);
  useEffect(() => {
    const end = () => setDrag(null);
    window.addEventListener('dragend', end, true);
    return () => window.removeEventListener('dragend', end, true);
  }, []);
  return (
    <Context.Provider value={{ drag, start: setDrag, end: () => setDrag(null) }}>
      {children}
    </Context.Provider>
  );
}
export function useEffectDocumentDrag() {
  return useContext(Context);
}
