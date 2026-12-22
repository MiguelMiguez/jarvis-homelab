import type { LucideIcon } from 'lucide-react';
import type { SelectOption } from '../Select';

/**
 * Horizontal footprint of a field inside the wrapping row:
 * - `sm` / `md`: fixed basis (category select, date picker...), full row on small screens.
 * - `fill`: grows to share the row with other `fill` fields.
 * - `full`: always takes the whole row (long text areas).
 */
export type DynamicFormFieldWidth = 'sm' | 'md' | 'fill' | 'full';

/** `stacked`: actions on their own row below the fields. `inline`: actions at the end of the fields row. */
export type DynamicFormLayout = 'stacked' | 'inline';

export type DynamicFormInputType = 'text' | 'search' | 'email' | 'url' | 'date' | 'time' | 'datetime-local';

interface DynamicFormFieldBase {
  /** Stable key; also the control `name`. */
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  /** Error text; marks the control invalid. */
  error?: string | null;
  required?: boolean;
  disabled?: boolean;
  width?: DynamicFormFieldWidth;
}

export interface DynamicFormInputField extends DynamicFormFieldBase {
  kind: 'input';
  type?: DynamicFormInputType;
  placeholder?: string;
  maxLength?: number;
  autoComplete?: string;
  spellCheck?: boolean;
}

export interface DynamicFormTextAreaField extends DynamicFormFieldBase {
  kind: 'textarea';
  rows?: number;
  placeholder?: string;
  maxLength?: number;
}

export interface DynamicFormSelectField extends DynamicFormFieldBase {
  kind: 'select';
  options: readonly SelectOption[];
  /** Disabled empty first option. */
  placeholder?: string;
}

export type DynamicFormField = DynamicFormInputField | DynamicFormTextAreaField | DynamicFormSelectField;

export interface DynamicFormSubmit {
  label: string;
  icon?: LucideIcon;
  /** Spinner + disabled while the submit is in flight. */
  loading?: boolean;
  disabled?: boolean;
}

export interface DynamicFormProps {
  /** Accessible name of the form. */
  ariaLabel: string;
  fields: readonly DynamicFormField[];
  submit: DynamicFormSubmit;
  /** Called on submit/Enter (default prevented; skipped while loading or disabled). */
  onSubmit: () => void;
  layout?: DynamicFormLayout;
  className?: string;
}
