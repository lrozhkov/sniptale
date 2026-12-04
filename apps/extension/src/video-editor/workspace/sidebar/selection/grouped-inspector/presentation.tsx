import { createContext, useContext } from 'react';
import { useWorkspaceInspectorSectionMemory } from '../../../../../ui/workspace-inspector-memory';

export { InspectorSectionMemoryProvider } from '../../../../../ui/workspace-inspector-memory';

export const InspectorSelectionFamilyContext = createContext('scene');

export function useInspectorSectionMemory(targetFamily?: string) {
  const currentFamily = useContext(InspectorSelectionFamilyContext);
  const family = targetFamily ?? currentFamily;
  return { family, ...useWorkspaceInspectorSectionMemory(family) };
}
