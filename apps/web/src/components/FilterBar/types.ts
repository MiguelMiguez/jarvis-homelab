import type { ReactNode } from 'react';

export interface FilterBarProps {
  /** Filter controls (FormField + Input/Select/DateRangePicker...). */
  children: ReactNode;
  /** Accessible name of the search form. */
  ariaLabel: string;
  /** When set, renders an "apply" submit button and calls this on submit/Enter. */
  onApply?: () => void;
  onReset?: () => void;
  applyLabel?: string;
  resetLabel?: string;
  /** Extra right-aligned actions (refresh button...). */
  actions?: ReactNode;
  disabled?: boolean;
  className?: string;
}
