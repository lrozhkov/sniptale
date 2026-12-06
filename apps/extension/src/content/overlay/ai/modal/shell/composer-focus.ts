import { useState } from 'react';
import { getActiveContentFocusOwner } from '../../../toolbar/state/menu-focus';

/** A text field only needs the extra focus indicator when entered by keyboard navigation. */
export function useAIComposerKeyboardFocus() {
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  return {
    keyboardFocus,
    onFocus: () => setKeyboardFocus(getActiveContentFocusOwner()?.isKeyboardNavigation() ?? false),
    clear: () => setKeyboardFocus(false),
  };
}
