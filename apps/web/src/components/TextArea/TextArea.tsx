import { cx } from '../../utils/classNames';
import type { TextAreaProps } from './types';
import './TextArea.css';

export const TextArea = ({
  invalid = false,
  resize = 'vertical',
  mono = false,
  className,
  'aria-invalid': ariaInvalid,
  ...rest
}: TextAreaProps) => (
  <textarea
    {...rest}
    className={cx(
      'text-area',
      `text-area--resize-${resize}`,
      invalid && 'text-area--invalid',
      mono && 'text-area--mono',
      className,
    )}
    aria-invalid={invalid || ariaInvalid || undefined}
  />
);
