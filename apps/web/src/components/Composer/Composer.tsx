import { SendHorizontal, Square, X } from 'lucide-react';
import { useId, type FormEvent, type KeyboardEvent } from 'react';
import { cx } from '../../utils/classNames';
import { IconButton } from '../IconButton';
import { ComposerSettings } from './ComposerSettings';
import type { ComposerProps } from './types';
import './Composer.css';

/** Remaining characters below which the counter is shown. */
const COUNTER_THRESHOLD = 500;

/** Message input: Enter sends, Shift+Enter inserts a newline; IME composition is respected. */
export const Composer = ({
  value,
  onChange,
  onSubmit,
  onCancel,
  busy = false,
  disabled = false,
  label,
  placeholder,
  maxLength,
  submitLabel = 'Enviar',
  cancelLabel = 'Detener respuesta',
  leadingActions,
  attachment,
  onPaste,
  settings,
  hint = 'Enter para enviar · Shift+Enter para nueva línea',
  className,
}: ComposerProps) => {
  const inputId = useId();
  const hintId = useId();
  const canSubmit = !busy && !disabled && (value.trim().length > 0 || Boolean(attachment));
  const remaining = maxLength !== undefined ? maxLength - value.length : null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canSubmit) onSubmit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSubmit) onSubmit();
    }
  };

  return (
    <form className={cx('composer', disabled && 'composer--disabled', className)} onSubmit={handleSubmit}>
      {attachment && (
        <div className="composer__attachment">
          <img className="composer__attachment-img" src={attachment.previewUrl} alt={attachment.label} />
          <span className="composer__attachment-label">{attachment.label}</span>
          <IconButton icon={X} label="Quitar imagen" size="sm" onClick={attachment.onRemove} />
        </div>
      )}
      <div className="composer__box">
        {leadingActions && leadingActions.length > 0 && (
          <div className="composer__leading">
            {leadingActions.map(({ id, ...action }) => (
              <IconButton key={id} {...action} />
            ))}
          </div>
        )}
        <label htmlFor={inputId} className="sr-only">
          {label}
        </label>
        <textarea
          id={inputId}
          className="composer__input"
          value={value}
          rows={1}
          placeholder={placeholder}
          maxLength={maxLength}
          disabled={disabled}
          aria-describedby={hintId}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={onPaste}
        />
        {busy && onCancel ? (
          <IconButton icon={Square} label={cancelLabel} variant="danger" onClick={onCancel} />
        ) : (
          <IconButton icon={SendHorizontal} label={submitLabel} variant="primary" type="submit" disabled={!canSubmit} />
        )}
      </div>
      <div className="composer__meta">
        <p id={hintId} className="composer__hint">
          {hint}
        </p>
        {remaining !== null && remaining <= COUNTER_THRESHOLD && (
          <p className={cx('composer__counter', remaining <= 0 && 'composer__counter--limit')} aria-live="polite">
            {remaining} caracteres restantes
          </p>
        )}
      </div>
      {settings && <ComposerSettings settings={settings} />}
    </form>
  );
};
