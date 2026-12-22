import { AlertCircle } from 'lucide-react';
import { useId } from 'react';
import { cx } from '../../utils/classNames';
import type { FormFieldControlProps, FormFieldProps } from './types';
import './FormField.css';

export const FormField = ({
  label,
  id,
  hint,
  error,
  required = false,
  hideLabel = false,
  children,
  className,
}: FormFieldProps) => {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const hintId = `${controlId}-hint`;
  const errorId = `${controlId}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;

  const control: FormFieldControlProps = {
    id: controlId,
    'aria-describedby': describedBy,
    'aria-invalid': error ? true : undefined,
    required: required || undefined,
  };

  return (
    <div className={cx('form-field', error && 'form-field--invalid', className)}>
      <label htmlFor={controlId} className={hideLabel ? 'sr-only' : 'form-field__label'}>
        {label}
        {required && (
          <span className="form-field__required" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {typeof children === 'function' ? children(control) : children}
      {hint && !error && (
        <p id={hintId} className="form-field__hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="form-field__error">
          <AlertCircle className="form-field__error-icon" aria-hidden="true" />
          {error}
        </p>
      )}
    </div>
  );
};
