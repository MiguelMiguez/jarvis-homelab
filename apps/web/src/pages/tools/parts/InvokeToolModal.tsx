import { Play, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { Banner } from '../../../components/Banner';
import { Button } from '../../../components/Button';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { FormField } from '../../../components/FormField';
import { JsonViewer } from '../../../components/JsonViewer';
import { KeyValueList } from '../../../components/KeyValueList';
import { Modal } from '../../../components/Modal';
import { StatusBadge } from '../../../components/StatusBadge';
import { TextArea } from '../../../components/TextArea';
import type { InvokeResult, Tool } from '../../../interfaces';
import { formatDateTime, formatRelative, shortId } from '../../../utils/format';
import { parseJsonObject } from '../../../utils/json';
import { RISK_BADGE } from '../../../utils/labels';

interface InvokeToolModalProps {
  tool: Tool | null;
  running: boolean;
  result: InvokeResult | null;
  error: string | null;
  onInvoke: (tool: Tool, args: Record<string, unknown>) => void;
  onClose: () => void;
}

interface InvokeFormProps extends Omit<InvokeToolModalProps, 'tool'> {
  tool: Tool;
}

/** Mounted per opened tool, so arguments and confirmation state start fresh. */
const InvokeForm = ({ tool, running, result, error, onInvoke, onClose }: InvokeFormProps) => {
  const [argsText, setArgsText] = useState('{}');
  const [parseError, setParseError] = useState<string | null>(null);
  const [pendingArgs, setPendingArgs] = useState<Record<string, unknown> | null>(null);
  const required = tool.parameters.required ?? [];
  const hasParameters = Object.keys(tool.parameters.properties ?? {}).length > 0;
  const risk = RISK_BADGE[tool.riskLevel];
  const needsConfirmation = tool.riskLevel !== 'L0';

  const submit = () => {
    const parsed = parseJsonObject(argsText);
    if (!parsed.ok) {
      setParseError(parsed.error);
      return;
    }
    if (needsConfirmation) setPendingArgs(parsed.value);
    else onInvoke(tool, parsed.value);
  };

  return (
    <>
      <div className="tools-page__invoke">
        <KeyValueList
          dense
          columns={3}
          items={[
            { label: 'Riesgo', value: <StatusBadge size="sm" label={risk.label} variant={risk.variant} /> },
            { label: 'Categoría', value: tool.category === 'read' ? 'Lectura' : 'Escritura' },
            { label: 'Roles', value: tool.requiredRoles.join(', ') },
          ]}
        />
        {tool.riskLevel === 'L2' && (
          <Banner variant="warning" icon={ShieldAlert} title="Acción operativa (L2)">
            No se ejecuta ahora: queda pendiente hasta que un administrador la apruebe con re-autenticación.
          </Banner>
        )}
        {hasParameters && <JsonViewer title="Parámetros (JSON Schema)" label="Esquema de parámetros" value={tool.parameters} maxHeight="sm" />}
        {hasParameters && (
          <FormField
            label="Argumentos (JSON)"
            hint={required.length > 0 ? `Obligatorios: ${required.join(', ')}` : 'Sin argumentos obligatorios'}
            error={parseError}
          >
            {(control) => (
              <TextArea
                {...control}
                mono
                rows={6}
                value={argsText}
                spellCheck={false}
                onChange={(event) => {
                  setArgsText(event.target.value);
                  setParseError(null);
                }}
              />
            )}
          </FormField>
        )}
        {error && <Banner variant="danger" title="No se ejecutó">{error}</Banner>}
        {result?.status === 'succeeded' && (
          <>
            <Banner variant="success" title="Ejecutada">Invocación {shortId(result.invocationId)}.</Banner>
            <JsonViewer title="Resultado" label="Resultado de la herramienta" value={result.result} />
          </>
        )}
        {result?.status === 'pending_approval' && (
          <Banner variant="warning" title="Pendiente de aprobación">
            Aprobación {shortId(result.approvalId)}, vence {formatRelative(result.expiresAt)} ({formatDateTime(result.expiresAt)}).
          </Banner>
        )}
      </div>
      <div className="tools-page__invoke-actions">
        <Button variant="ghost" onClick={onClose} disabled={running}>
          Cerrar
        </Button>
        <Button icon={Play} onClick={submit} loading={running}>
          {tool.riskLevel === 'L2' ? 'Solicitar ejecución' : 'Ejecutar'}
        </Button>
      </div>

      <ConfirmDialog
        open={pendingArgs !== null}
        title={`Confirmar ${tool.id}`}
        message={
          tool.riskLevel === 'L2'
            ? 'Se creará una solicitud de aprobación. Nada se ejecuta hasta que un administrador la apruebe.'
            : 'Esta herramienta realiza un cambio (L1). ¿Ejecutarla con estos argumentos?'
        }
        confirmLabel={tool.riskLevel === 'L2' ? 'Solicitar' : 'Ejecutar'}
        variant={tool.riskLevel === 'L2' ? 'danger' : 'default'}
        onCancel={() => setPendingArgs(null)}
        onConfirm={() => {
          if (pendingArgs) onInvoke(tool, pendingArgs);
          setPendingArgs(null);
        }}
      >
        <JsonViewer label="Argumentos a enviar" value={pendingArgs ?? {}} maxHeight="sm" />
      </ConfirmDialog>
    </>
  );
};

export const InvokeToolModal = ({ tool, ...rest }: InvokeToolModalProps) => (
  <Modal
    open={tool !== null}
    onClose={rest.onClose}
    title={tool ? `Ejecutar ${tool.id}` : 'Ejecutar herramienta'}
    description={tool?.description}
    size="lg"
    dismissible={!rest.running}
  >
    {tool && <InvokeForm key={tool.id} tool={tool} {...rest} />}
  </Modal>
);
