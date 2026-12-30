import { createLucideIcon, type LucideIconNode } from 'lucide-react';
import {
  irisGuidesToursNodes,
  irisImageEditorNodes,
  irisLibraryNodes,
  irisVideoEditorNodes,
} from './application-icon-nodes';

function applicationIcon(name: string, nodes: LucideIconNode[]) {
  return createLucideIcon(
    name,
    nodes.map(([tag, attrs], index) => [tag, { ...attrs, key: index }])
  );
}

export const IrisLibrary = applicationIcon('IrisLibrary', irisLibraryNodes);
export const IrisImageEditor = applicationIcon('IrisImageEditor', irisImageEditorNodes);
export const IrisVideoEditor = applicationIcon('IrisVideoEditor', irisVideoEditorNodes);
export const IrisGuidesTours = applicationIcon('IrisGuidesTours', irisGuidesToursNodes);
