import type { ErrorMessageOverrides } from '../../utils/errors';
import { CANCELLED_ERROR_CODE, INTERRUPTED_ERROR_CODE } from '../../interfaces';

/** Refusal codes of POST …/messages added with background generation (ADR-0025). */
export const GENERATION_IN_PROGRESS_CODE = 'generation_in_progress';
export const TOO_MANY_GENERATIONS_CODE = 'too_many_generations';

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
    [GENERATION_IN_PROGRESS_CODE]:
      'JARVIS todavía está respondiendo en esta conversación. Esperá a que termine o detené la respuesta.',
    [TOO_MANY_GENERATIONS_CODE]:
      'Ya hay 3 respuestas generándose en otras conversaciones. Esperá a que termine alguna o detenela.',
    conversation_archived: 'La conversación está archivada: restaurala para seguir escribiendo.',
    [CANCELLED_ERROR_CODE]: 'Respuesta cancelada.',
    [INTERRUPTED_ERROR_CODE]: 'Respuesta interrumpida por reinicio del servidor',
  },
  byStatus: {
    404: 'La conversación no existe.',
    409: 'La conversación está archivada o ya hay una respuesta en curso.',
  },
  fallback: 'No se pudo enviar el mensaje.',
};

/** Shown when the reply stream dropped and could not be reattached. */
export const STREAM_LOST_MESSAGE =
  'Se perdió la conexión con la respuesta. Volvé a abrir la conversación para ver cómo terminó.';

/** Text for a stored reply that ended with error/cancelled (code from MessageDto.errorCode). */
export function chatErrorText(code: string | null | undefined, fallbackMessage?: string | null): string {
  return (code ? CHAT_ERROR_MESSAGES.byCode?.[code] : undefined) ?? fallbackMessage ?? 'Error al generar la respuesta.';
}
