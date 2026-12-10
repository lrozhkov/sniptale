import type { ComponentProps } from 'react';
import { ColorField } from './compact-inspector-controls';
import { WORKSPACE_COLOR_PALETTE } from './workspace-color-palettes';

/** Color properties use the same swatch, picker placement and palette across editors. */
export function WorkspaceColorField(
  props: Omit<ComponentProps<typeof ColorField>, 'triggerVariant' | 'floatingPlacement' | 'palette'>
) {
  return (
    <ColorField
      {...props}
      triggerVariant="swatch"
      floatingPlacement="side"
      palette={WORKSPACE_COLOR_PALETTE}
    />
  );
}
