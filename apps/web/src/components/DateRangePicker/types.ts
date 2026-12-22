import type { Size } from '../../types';

export interface DateRangeValue {
  /** Native input value ('' = open bound). */
  from: string;
  to: string;
}

export interface DateRangePickerProps {
  value: DateRangeValue;
  onChange: (value: DateRangeValue) => void;
  /** Native input type; values follow its format (YYYY-MM-DD or YYYY-MM-DDTHH:mm). */
  type?: 'date' | 'datetime-local';
  fromLabel?: string;
  toLabel?: string;
  /** Group label for assistive tech. */
  legend: string;
  min?: string;
  max?: string;
  size?: Size;
  disabled?: boolean;
  hint?: string;
  className?: string;
}
