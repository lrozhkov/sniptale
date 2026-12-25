import { useState } from 'react';
import { Group } from 'fabric';
import { EmptyState } from '../../../ui/compact-inspector-controls';
import { InspectorDisclosureView } from '../../../ui/compact-inspector-controls/disclosure';
import { useEditorController } from '../../application/controller-context';
import { useEditorStore } from '../../state/useEditorStore';
import { getEditorVectorDefinition } from '../../objects/vector-elements/runtime';
import type { EditorVectorDefinition } from '../../../features/editor/document/vector-element';
import { EditorVectorSourceNotice, editorElementsMessage as message } from './catalog';

export function EditorDocumentVectorSources() {
  const controller = useEditorController();
  const [open, setOpen] = useState(false);
  useEditorStore((editor) => editor.layers);
  useEditorStore((editor) => editor.history.index);
  const used = new Map<string, EditorVectorDefinition>();
  function collect(group: Group): void {
    const definition = getEditorVectorDefinition(group);
    if (definition) used.set(definition.id, definition);
    else for (const child of group.getObjects()) if (child instanceof Group) collect(child);
  }
  for (const object of controller.canvas?.getObjects() ?? [])
    if (object instanceof Group) collect(object);
  return (
    <InspectorDisclosureView
      dataUi="editor.elements.used-sources"
      label={message('usedSources')}
      open={open}
      onOpenChange={setOpen}
      bodyClassName="space-y-3"
    >
      {used.size ? (
        [...used.values()].map((definition) => (
          <EditorVectorSourceNotice
            key={definition.id}
            provenance={definition.provenance}
            name={definition.provenance.name ?? message('localElement')}
          />
        ))
      ) : (
        <EmptyState>{message('noUsedSources')}</EmptyState>
      )}
    </InspectorDisclosureView>
  );
}
