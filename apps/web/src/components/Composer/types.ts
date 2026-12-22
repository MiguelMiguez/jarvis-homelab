import type { ReactNode } from 'react';

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  /** Enter (without Shift) or the send button. */
  onSubmit: () => void;
  /** While `busy`, the send button becomes a stop button calling this. */
  onCancel?: () => void;
  /** A reply is in progress. */
  busy?: boolean;
  disabled?: boolean;
  /** Accessible label of the textarea. */
  label: string;
  placeholder?: string;
  maxLength?: number;
  submitLabel?: string;
  cancelLabel?: string;
  /** Left-side controls (voice button...). */
  leading?: ReactNode;
  /** Row under the input (model selectors, hints). */
  footer?: ReactNode;
  hint?: string;
  className?: string;
}
