import type { ReactNode } from 'react';

/** A11y wiring FormField hands to its control (spread onto Input/Select/TextArea). */
export interface FormFieldControlProps {
  id: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  required?: boolean;
}

export interface FormFieldProps {
  label: string;
  /** Control id; generated when omitted. */
  id?: string;
  hint?: ReactNode;
  /** Error text; also marks the control invalid. */
  error?: string | null;
  required?: boolean;
  hideLabel?: boolean;
  /** Plain node (wire `id` yourself) or render function receiving the a11y props. */
  children: ReactNode | ((control: FormFieldControlProps) => ReactNode);
  className?: string;
}
