import type { ChatMessage } from '../ai/llm.types.js';
import type { MessageRole } from '../generated/prisma/client.js';
import type { PersonalPromptContext } from '../profile/profile.service.js';
import { formatLocalDateTime } from '../profile/locale.js';

/**
 * Persona only. It is NOT a security control (security-model.md): permissions, tools and
 * data egress are enforced in code, whatever the model is told or tricked into saying.
 */
export const SYSTEM_PROMPT = [
  'Sos JARVIS, el asistente del homelab de la casa.',
  'Respondé en el idioma del usuario, de forma breve y precisa.',
  'Honestidad estricta: si no sabés algo, si no ejecutaste una herramienta o si devolvió error o datos vacíos, decilo explícitamente.',
  'Nunca inventes estados del servidor, de la casa, de juegos ni de películas o series, ni afirmes haber ejecutado una acción que no ocurrió.',
].join(' ');

const TOOL_DISCIPLINE = [
  'Reglas de herramientas:',
  '1) Invocalas de forma nativa; nunca escribas llamadas a herramientas ni bloques JSON de invocación como texto en tu respuesta.',
  '2) Nunca inventes identificadores (IDs numéricos, nombres de entidad, de servicio o rutas): consultá primero con la herramienta de lectura o búsqueda correspondiente para obtener el valor real antes de ejecutar o proponer una acción.',
  '3) Basá tu respuesta únicamente en los datos devueltos por las herramientas; nunca simules ni des por completada una acción pendiente o fallida.',
  '4) Si una acción requiere aprobación humana (L2), indicá con precisión qué acción y argumentos propusiste y avisá que queda pendiente en Aprobaciones.',
].join(' ');

/** Max messages and characters of history sent to the model (fits ~16k-token contexts). */
export const HISTORY_MAX_MESSAGES = 40;
export const HISTORY_MAX_CHARS = 24_000;

export interface StoredMessage {
  role: MessageRole;
  content: string;
}

/** Which tool sentence the system prompt gets; derived from the tools actually sent to the model. */
export interface PromptToolInfo {
  hasTools: boolean;
  /** Memory/reminder (personal) tools are included: only ever true for local providers. */
  hasPersonalTools: boolean;
}

const NO_TOOLS: PromptToolInfo = { hasTools: false, hasPersonalTools: false };

export function buildSystemPrompt(personal?: PersonalPromptContext, tools: PromptToolInfo = NO_TOOLS): string {
  const sections: string[] = [SYSTEM_PROMPT];

  if (tools.hasPersonalTools) {
    sections.push(
      [
        'Tenés herramientas disponibles para consultar y operar el homelab: estado del servidor, búsqueda web privada, fecha/hora actual, recuerdos y recordatorios del usuario, domótica y TV (Home Assistant), biblioteca y descargas multimedia (Jellyfin, Radarr, Sonarr), administración controlada del host y Gaming Mode (usá media.search antes de media.request, home.list_entities antes de consultar/controlar dispositivos y gaming.status para verificar el estado de juego).',
        TOOL_DISCIPLINE,
      ].join(' '),
    );
  } else if (tools.hasTools) {
    sections.push(
      [
        'Tenés herramientas disponibles para consultar el estado del servidor.',
        TOOL_DISCIPLINE,
      ].join(' '),
    );
  }

  if (personal) {
    const lines: string[] = [];
    const nowFormatted = formatLocalDateTime(new Date(), personal.locale, personal.timezone, {
      dateStyle: 'full',
      timeStyle: 'short',
    });

    lines.push(`Usuario: ${personal.displayName} | Zona horaria: ${personal.timezone} | Fecha/hora local: ${nowFormatted}`);
    if (personal.bio.trim()) lines.push(`Sobre el usuario:\n${personal.bio.trim()}`);
    if (personal.routines.trim()) lines.push(`Rutinas diarias:\n${personal.routines.trim()}`);
    if (personal.preferences.trim()) lines.push(`Preferencias:\n${personal.preferences.trim()}`);
    if (personal.memories.length > 0) {
      lines.push(
        `Recuerdos guardados:\n${personal.memories.map((m) => `- [${m.category}] (${m.id}) ${m.content}`).join('\n')}`,
      );
    }
    if (personal.pendingReminders.length > 0) {
      lines.push(
        `Recordatorios pendientes:\n${personal.pendingReminders.map((r) => `- (${r.id}) ${r.title} — ${r.dueAt}`).join('\n')}`,
      );
    }
    sections.push(`--- Contexto personal (solo local) ---\n${lines.join('\n\n')}`);
  }

  return sections.join('\n\n');
}

/**
 * Builds the prompt: system persona (+ optional local personal context) + the most recent
 * history that fits the budget + the new user message. Oldest messages are dropped first;
 * the new message is always included.
 */
export function buildContext(
  history: StoredMessage[],
  newUserMessage: string,
  personal?: PersonalPromptContext,
  tools: PromptToolInfo = NO_TOOLS,
): ChatMessage[] {
  const relevant = history
    .filter((m): m is StoredMessage & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant')
    .slice(-HISTORY_MAX_MESSAGES);

  let budget = HISTORY_MAX_CHARS - newUserMessage.length;
  const kept: ChatMessage[] = [];
  for (let i = relevant.length - 1; i >= 0; i--) {
    const message = relevant[i]!;
    if (message.content.length > budget) break;
    budget -= message.content.length;
    kept.unshift({ role: message.role, content: message.content });
  }

  return [
    { role: 'system', content: buildSystemPrompt(personal, tools) },
    ...kept,
    { role: 'user', content: newUserMessage },
  ];
}

export function titleFrom(content: string): string {
  const line = content.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}
