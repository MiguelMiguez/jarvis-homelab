import { useCallback, useState } from 'react';
import type { InvokeResult, Tool, ToolInvocation } from '../../interfaces';
import { getInvocation, invokeTool, listInvocations, listTools } from '../../services/tools.service';
import { emitAppEvent } from '../../utils/appEvents';
import { getErrorMessage } from '../../utils/errors';
import { useAsyncResource } from '../useAsyncResource';
import { useCursorTable } from '../useCursorTable';
import { useNotification } from '../useNotification';
import { isReauthCancelled, useReauthFlow } from '../useReauthFlow';

export function useTools() {
  return useAsyncResource<Tool[]>((signal) => listTools({ signal }), 'tools', 'No se pudo cargar el catálogo de herramientas');
}

export interface InvocationFilters {
  /** Admin only: every user's invocations. */
  all: boolean;
}

/** Invocation history (newest first) with cursor pagination. */
export function useToolInvocations() {
  return useCursorTable<ToolInvocation, InvocationFilters>(
    ({ cursor, limit, filters }, signal) => listInvocations({ cursor, limit, all: filters.all }, { signal }),
    { initialFilters: { all: false }, pageSize: 25 },
  );
}

export function useToolInvocation(id: string | null) {
  return useAsyncResource<ToolInvocation>(
    (signal) => getInvocation(id ?? '', { signal }),
    id,
    'No se pudo cargar la invocación',
  );
}

const INVOKE_ERRORS = {
  byCode: {
    invalid_arguments: 'Los argumentos no son válidos para esta herramienta.',
    tool_not_found: 'La herramienta no existe o no está disponible para tu rol.',
    forbidden: 'Tu rol no puede ejecutar esta herramienta.',
    timeout: 'La herramienta tardó demasiado.',
    execution_failed: 'La herramienta falló al ejecutarse.',
    result_too_large: 'El resultado es demasiado grande.',
    rate_limited: 'Demasiadas ejecuciones. Esperá un momento.',
  },
  fallback: 'No se pudo ejecutar la herramienta.',
};

/**
 * Invokes a tool. L0/L1 return the result; L2 are only queued (pending_approval). Wrapped in the
 * step-up flow in case the API requires recent authentication.
 */
export function useInvokeTool(onInvoked: () => void) {
  const notification = useNotification();
  const { runWithReauth, dialog } = useReauthFlow();
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<InvokeResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const invoke = useCallback(
    async (tool: Tool, args: Record<string, unknown>) => {
      setRunning(true);
      setError(null);
      setResult(null);
      try {
        const response = await runWithReauth(() => invokeTool(tool.id, args));
        setResult(response);
        if (response.status === 'pending_approval') {
          notification.info('La acción quedó pendiente de aprobación de un administrador.', {
            title: `${tool.id} · aprobación requerida`,
          });
          emitAppEvent('approvals:changed');
        } else {
          notification.success('Herramienta ejecutada.', { title: tool.id });
        }
        emitAppEvent('tools:invoked');
        onInvoked();
        return response;
      } catch (reason) {
        if (!isReauthCancelled(reason)) setError(getErrorMessage(reason, INVOKE_ERRORS));
        return null;
      } finally {
        setRunning(false);
      }
    },
    [runWithReauth, notification, onInvoked],
  );

  const reset = useCallback(() => {
    setResult(null);
    setError(null);
  }, []);

  return { invoke, running, result, error, reset, reauthDialog: dialog };
}
