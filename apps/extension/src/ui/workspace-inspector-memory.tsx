import { createContext, useContext, useRef, type PropsWithChildren } from 'react';

type RememberedSection = { id: string; focus: boolean };
const SectionMemory = createContext<Map<string, RememberedSection> | null>(null);

/** Keep the last parameter group available when a workspace temporarily replaces its inspector. */
export function InspectorSectionMemoryProvider({ children }: PropsWithChildren) {
  const memory = useRef(new Map<string, RememberedSection>());
  return <SectionMemory value={memory.current}>{children}</SectionMemory>;
}

export function useWorkspaceInspectorSectionMemory(family: string | undefined) {
  const memory = useContext(SectionMemory);
  const entry = family === undefined ? undefined : memory?.get(family);
  return {
    remembered: entry?.id,
    remember: (id: string) => {
      if (family !== undefined) memory?.set(family, { id, focus: false });
    },
    requestReturn: (id: string) => {
      if (family !== undefined) memory?.set(family, { id, focus: true });
    },
    returnFocusIntent:
      family !== undefined && entry?.focus
        ? { groupId: entry.id, token: `return:${family}:${entry.id}` }
        : null,
    consumeReturn: () => {
      if (family !== undefined && entry?.focus && memory?.get(family) === entry)
        memory.set(family, { ...entry, focus: false });
    },
  };
}
