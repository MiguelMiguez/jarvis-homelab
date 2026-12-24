import { useCallback, useEffect, useRef, useState } from 'react';
import { writeToClipboard } from '../utils/clipboard';
import { useNotification } from './useNotification';

export const CLIPBOARD_FEEDBACK_MS = 2000;
const DEFAULT_ERROR_MESSAGE = 'No se pudo copiar al portapapeles. Seleccioná el texto y copialo a mano.';

export interface UseClipboardOptions {
  /** How long `copied` stays true after a successful copy. */
  resetMs?: number;
  /** Toast shown when copying fails. */
  errorMessage?: string;
}

export interface UseClipboardResult {
  /** True for `resetMs` after the last successful copy (drives "Copiado" feedback). */
  copied: boolean;
  /** Copies `text`; resolves true on success. Failures are notified via toast. */
  copy: (text: string) => Promise<boolean>;
}

/** Clipboard copy with transient success state and error notification. */
export function useClipboard({
  resetMs = CLIPBOARD_FEEDBACK_MS,
  errorMessage = DEFAULT_ERROR_MESSAGE,
}: UseClipboardOptions = {}): UseClipboardResult {
  const { error } = useNotification();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  const copy = useCallback(
    async (text: string) => {
      const ok = await writeToClipboard(text);
      if (!mounted.current) return ok;
      if (timer.current !== null) window.clearTimeout(timer.current);
      if (!ok) {
        setCopied(false);
        error(errorMessage);
        return false;
      }
      setCopied(true);
      timer.current = window.setTimeout(() => {
        timer.current = null;
        setCopied(false);
      }, resetMs);
      return true;
    },
    [error, errorMessage, resetMs],
  );

  return { copied, copy };
}
