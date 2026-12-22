import { AlertTriangle, HelpCircle } from 'lucide-react';
import { Button } from '../Button';
import { Modal } from '../Modal';
import type { ConfirmDialogProps } from './types';
import './ConfirmDialog.css';

export const ConfirmDialog = ({
  open,
  title,
  message,
  children,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  variant = 'default',
  loading = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) => {
  const Icon = variant === 'danger' ? AlertTriangle : HelpCircle;

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      description={message}
      size="sm"
      tone={variant}
      icon={<Icon />}
      dismissible={!loading}
      className="confirm-dialog"
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={variant === 'danger' ? 'danger' : 'primary'}
            onClick={onConfirm}
            loading={loading}
            disabled={confirmDisabled}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
};
