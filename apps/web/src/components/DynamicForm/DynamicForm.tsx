import type { FormEvent } from 'react';
import { cx } from '../../utils/classNames';
import { Button } from '../Button';
import { FormField, type FormFieldControlProps } from '../FormField';
import { Input } from '../Input';
import { Select } from '../Select';
import { TextArea } from '../TextArea';
import type { DynamicFormField, DynamicFormProps } from './types';
import './DynamicForm.css';

function renderControl(field: DynamicFormField, control: FormFieldControlProps) {
  const common = {
    ...control,
    name: field.id,
    value: field.value,
    disabled: field.disabled,
    invalid: Boolean(field.error),
  };

  switch (field.kind) {
    case 'textarea':
      return (
        <TextArea
          {...common}
          rows={field.rows}
          placeholder={field.placeholder}
          maxLength={field.maxLength}
          onChange={(event) => field.onChange(event.target.value)}
        />
      );
    case 'select':
      return (
        <Select
          {...common}
          options={field.options}
          placeholder={field.placeholder}
          onChange={(event) => field.onChange(event.target.value)}
        />
      );
    case 'input':
      return (
        <Input
          {...common}
          type={field.type ?? 'text'}
          placeholder={field.placeholder}
          maxLength={field.maxLength}
          autoComplete={field.autoComplete}
          spellCheck={field.spellCheck}
          onChange={(event) => field.onChange(event.target.value)}
        />
      );
  }
}

/**
 * Data-driven form: fields (FormField + Input/TextArea/Select) and the submit button are described
 * by props, so pages never hand-build <form> markup. Validation stays in the caller (`error`).
 */
export const DynamicForm = ({ ariaLabel, fields, submit, onSubmit, layout = 'stacked', className }: DynamicFormProps) => {
  const blocked = Boolean(submit.loading || submit.disabled);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!blocked) onSubmit();
  };

  return (
    <form className={cx('dynamic-form', `dynamic-form--${layout}`, className)} aria-label={ariaLabel} onSubmit={handleSubmit} noValidate>
      <div className="dynamic-form__fields">
        {fields.map((field) => (
          <FormField
            key={field.id}
            label={field.label}
            hint={field.hint}
            error={field.error}
            required={field.required}
            className={cx('dynamic-form__field', `dynamic-form__field--${field.width ?? 'fill'}`)}
          >
            {(control) => renderControl(field, control)}
          </FormField>
        ))}
      </div>
      <div className="dynamic-form__actions">
        <Button type="submit" icon={submit.icon} loading={submit.loading} disabled={submit.disabled}>
          {submit.label}
        </Button>
      </div>
    </form>
  );
};
