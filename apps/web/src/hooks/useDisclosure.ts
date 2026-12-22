import { useCallback, useState } from 'react';

/** Open/closed UI state for disclosures (collapsible panels, menus). */
export function useDisclosure(initialOpen = false) {
  const [open, setOpen] = useState(initialOpen);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const close = useCallback(() => setOpen(false), []);
  return { open, toggle, close, setOpen };
}
