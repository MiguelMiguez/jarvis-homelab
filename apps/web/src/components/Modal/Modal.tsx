import { X } from 'lucide-react';
import { useEffect, useId, useRef, type MouseEvent, type SyntheticEvent } from 'react';
import { cx } from '../../utils/classNames';
import { IconButton } from '../IconButton';
import type { ModalProps } from './types';
import './Modal.css';

/**
 * Native <dialog> opened with showModal(): focus trap, Esc handling, inert background and
 * top-layer stacking come from the browser. Content mounts only while open (fresh state).
 * Mark a descendant with `data-autofocus` to give it initial focus.
 */
export const Modal = ({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  dismissible = true,
  closeOnBackdrop = true,
  closeLabel = 'Cerrar',
  tone = 'default',
  icon,
  className,
}: ModalProps) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // Initial focus: first descendant marked data-autofocus (else the browser's default).
      dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const handleCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    if (dismissible) onClose();
  };

  const handleBackdropClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget && closeOnBackdrop && dismissible) onClose();
  };

  return (
    // Backdrop click is a pointer convenience; keyboard users close with Esc (native `cancel`)
    // or the close button, so no key handler is needed here.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={dialogRef}
      className={cx('modal', `modal--${size}`, `modal--${tone}`, className)}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onCancel={handleCancel}
      onClick={handleBackdropClick}
    >
      {open && (
        <div className="modal__panel">
          <header className="modal__header">
            {icon && (
              <span className="modal__icon" aria-hidden="true">
                {icon}
              </span>
            )}
            <div className="modal__heading">
              <h2 id={titleId} className="modal__title">
                {title}
              </h2>
              {description && (
                <div id={descriptionId} className="modal__description">
                  {description}
                </div>
              )}
            </div>
            {dismissible && <IconButton icon={X} label={closeLabel} size="sm" onClick={onClose} />}
          </header>
          {children && <div className="modal__body">{children}</div>}
          {footer && <footer className="modal__footer">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
};
