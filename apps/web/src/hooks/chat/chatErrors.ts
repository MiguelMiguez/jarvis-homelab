import type { ErrorMessageOverrides } from '../../utils/errors';

/** User-facing messages for chat refusals (LlmError codes + HTTP statuses of the chat API). */
export const CHAT_ERROR_MESSAGES: ErrorMessageOverrides = {
  byCode: {
    sensitive_data_blocked: 'Esta conversación es sensible: solo puede usar proveedores locales.',
    budget_exceeded: 'Se alcanzó el presupuesto mensual del proveedor en la nube.',
    rate_limited: 'Demasiadas solicitudes. Esperá un momento y volvé a intentar.',
    busy: 'El modelo está ocupado con otra respuesta. Intentá de nuevo en unos segundos.',
    unavailable: 'El proveedor de IA no está disponible.',
    timeout: 'El proveedor tardó demasiado en responder.',
    provider_not_available: 'El proveedor elegido no está habilitado.',
    model_not_found: 'El modelo elegido no existe en el proveedor.',
    provider_error: 'El proveedor devolvió un error.',
    auth: 'El proveedor rechazó las credenciales configuradas.',
  },
  byStatus: {
    404: 'La conversación no existe.',
    409: 'La conversación está archivada o ya hay una respuesta en curso.',
  },
  fallback: 'No se pudo enviar el mensaje.',
};
