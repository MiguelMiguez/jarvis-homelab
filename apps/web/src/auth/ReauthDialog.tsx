import { KeyRound } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { Button } from '../components/Button';
import { FormField } from '../components/FormField';
import { Input } from '../components/Input';
import { Modal } from '../components/Modal';
import type { ReauthDialogState } from '../hooks/useReauthFlow';
import './ReauthDialog.css';

export interface ReauthDialogProps extends ReauthDialogState {
  title?: string;
  description?: string;
}

interface ReauthFormProps {
  formId: string;
  submitting: boolean;
  totpRequired: boolean;
  error: string | null;
  onSubmit: (password: string, totpCode?: string) => void;
}

/** Mounted only while the dialog is open, so credentials never outlive the dialog. */
const ReauthForm = ({ formId, submitting, totpRequired, error, onSubmit }: ReauthFormProps) => {
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!password) return;
    if (totpRequired && !totpCode.trim()) return;
    onSubmit(password, totpCode.trim() || undefined);
  };

  return (
    <form id={formId} className="reauth-dialog__form" onSubmit={handleSubmit} noValidate>
      <FormField label="Contraseña" error={!totpRequired ? error : undefined} required>
        {(control) => (
          <Input
            {...control}
            type="password"
            autoComplete="current-password"
            data-autofocus
            value={password}
            disabled={submitting}
            onChange={(event) => setPassword(event.target.value)}
          />
        )}
      </FormField>
      {totpRequired && (
        <FormField label="Código 2FA / recuperación" error={error} required>
          {(control) => (
            <Input
              {...control}
              type="text"
              autoComplete="one-time-code"
              maxLength={32}
              placeholder="123456"
              value={totpCode}
              disabled={submitting}
              onChange={(event) => setTotpCode(event.target.value)}
            />
          )}
        </FormField>
      )}
    </form>
  );
};

/** Step-up dialog for L2 actions (RecentAuthGuard). Driven by useReauthFlow(). */
export const ReauthDialog = ({
  open,
  submitting,
  totpRequired,
  error,
  onSubmit,
  onCancel,
  title = 'Confirmá tu identidad',
  description = 'Esta acción requiere que vuelvas a ingresar tu contraseña. La confirmación vale por 5 minutos.',
}: ReauthDialogProps) => {
  const formId = useId();

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      description={description}
      size="sm"
      icon={<KeyRound />}
      dismissible={!submitting}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={submitting}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={submitting}>
            Confirmar
          </Button>
        </>
      }
    >
      <ReauthForm
        formId={formId}
        submitting={submitting}
        totpRequired={totpRequired}
        error={error}
        onSubmit={onSubmit}
      />
    </Modal>
  );
};
